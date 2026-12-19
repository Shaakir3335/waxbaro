import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import {
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  type User,
} from 'firebase/auth';
import { deleteField, doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db, googleProvider } from '../lib/firebase/config';
import { handleFirestoreError, OperationType } from '../lib/firebase/errors';
import { sanitizeImageUrl } from '../lib/validations/schemas';
import { syncInstructorNameOnCourses } from '../services/lmsService';
import type { UserProfile, UserRole } from '../types/lms';

interface AuthContextValue {
  firebaseUser: User | null;
  profile: UserProfile | null;
  authReady: boolean;
  isEmailVerified: boolean;
  hasAdminClaim: boolean;
  hasInstructorClaim: boolean;
  loginWithGoogle: () => Promise<UserProfile>;
  loginWithEmail: (email: string, password: string) => Promise<UserProfile>;
  registerWithEmail: (fullName: string, email: string, password: string) => Promise<UserProfile>;
  logout: () => Promise<void>;
  resendVerificationEmail: () => Promise<void>;
  refreshUserSession: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
  updateOwnProfile: (data: {
    fullName: string;
    headline?: string;
    biography?: string;
    expertise?: string;
    photoURL?: string;
    logoUrl?: string;
    signatureUrl?: string;
  }) => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

const inFlightSync = new Map<string, Promise<UserProfile>>();
let registrationInFlight = false;

async function resolveClaimRole(user: User, forceRefresh = false): Promise<UserRole> {
  try {
    const tokenResult = await user.getIdTokenResult(forceRefresh);
    if (tokenResult.claims.admin === true || tokenResult.claims.role === 'admin') {
      return 'admin';
    }
    if (tokenResult.claims.role === 'instructor') {
      return 'instructor';
    }
  } catch {
    // Fallback to stored role
  }
  return 'student';
}

async function performSyncUserProfile(user: User, fallbackName?: string): Promise<UserProfile> {
  const userRef = doc(db, 'users', user.uid);
  const publicRef = doc(db, 'publicProfiles', user.uid);

  let snap;
  try {
    snap = await getDoc(userRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
  }

  const claimRole = await resolveClaimRole(user);

  if (!snap.exists()) {
    const rawName = (fallbackName || user.displayName || user.email?.split('@')[0] || 'Learner').trim();
    const cleanName = (rawName.length >= 2 ? rawName : 'Waxbaro Learner').slice(0, 120);
    const initialRole: UserRole = claimRole === 'admin' ? 'admin' : 'student';
    const safePhoto = user.photoURL && user.photoURL.length <= 500 ? user.photoURL : undefined;

    const newProfile: Record<string, unknown> = {
      uid: user.uid,
      fullName: cleanName,
      email: (user.email || '').trim(),
      role: initialRole,
      status: 'active',
      createdAt: serverTimestamp(),
    };
    if (safePhoto) newProfile.photoURL = safePhoto;

    try {
      await setDoc(userRef, newProfile);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `users/${user.uid}`);
    }

    try {
      const pubSnap = await getDoc(publicRef);
      if (!pubSnap.exists()) {
        const publicData: Record<string, unknown> = {
          uid: user.uid,
          fullName: cleanName,
          role: initialRole,
          updatedAt: serverTimestamp(),
        };
        if (safePhoto) publicData.photoURL = safePhoto;
        await setDoc(publicRef, publicData);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `publicProfiles/${user.uid}`);
    }

    try {
      const createdSnap = await getDoc(userRef);
      if (createdSnap.exists()) return createdSnap.data() as UserProfile;
    } catch (err) {
      handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
    }
    return {
      uid: user.uid,
      fullName: cleanName,
      email: (user.email || '').trim(),
      ...(safePhoto ? { photoURL: safePhoto } : {}),
      role: initialRole,
      status: 'active',
      createdAt: new Date().toISOString(),
    };
  }

  const existing = snap.data() as UserProfile;
  if (claimRole === 'admin' && existing.role !== 'admin') {
    return { ...existing, role: 'admin' };
  }
  if (claimRole === 'instructor' && existing.role === 'student') {
    return { ...existing, role: 'instructor' };
  }
  return existing;
}

async function syncUserProfile(user: User, fallbackName?: string): Promise<UserProfile> {
  const existingPromise = inFlightSync.get(user.uid);
  if (existingPromise) {
    return existingPromise;
  }
  const promise = performSyncUserProfile(user, fallbackName).finally(() => {
    inFlightSync.delete(user.uid);
  });
  inFlightSync.set(user.uid, promise);
  return promise;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [hasAdminClaim, setHasAdminClaim] = useState(false);
  const [hasInstructorClaim, setHasInstructorClaim] = useState(false);

  const loadProfile = useCallback(async (user: User | null, fallbackName?: string, forceClaims = false) => {
    if (!user) {
      setProfile(null);
      setHasAdminClaim(false);
      setHasInstructorClaim(false);
      return null;
    }
    try {
      const tokenResult = await user.getIdTokenResult(forceClaims);
      if (tokenResult.claims.suspended === true) {
        await signOut(auth);
        setFirebaseUser(null);
        setProfile(null);
        setHasAdminClaim(false);
        setHasInstructorClaim(false);
        return null;
      }
      const [p, claimRole] = await Promise.all([
        syncUserProfile(user, fallbackName),
        resolveClaimRole(user, false),
      ]);
      if (p.status === 'suspended') {
        await signOut(auth);
        setFirebaseUser(null);
        setProfile(null);
        setHasAdminClaim(false);
        setHasInstructorClaim(false);
        return null;
      }
      if (auth.currentUser?.uid !== user.uid) {
        return null;
      }
      setHasAdminClaim(claimRole === 'admin');
      setHasInstructorClaim(claimRole === 'instructor' || claimRole === 'admin');
      setProfile(p);
      return p;
    } catch (err) {
      console.error('Failed to sync profile:', err);
      // If token refresh fails because the account was disabled or revoked, clear local session
      await user.getIdToken(true).catch(async () => {
        await signOut(auth).catch(() => {});
        setFirebaseUser(null);
      });
      setHasAdminClaim(false);
      setHasInstructorClaim(false);
      setProfile(null);
      return null;
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, async (user) => {
      if (user) {
        if (!registrationInFlight) {
          const synced = await loadProfile(user);
          if (synced && auth.currentUser?.uid === user.uid) {
            setFirebaseUser(user);
          } else {
            setFirebaseUser(null);
          }
        }
      } else {
        setFirebaseUser(null);
        setProfile(null);
        setHasAdminClaim(false);
        setHasInstructorClaim(false);
      }
      setAuthReady(true);
    });
    return unsubscribe;
  }, [loadProfile]);

  const loginWithGoogle = useCallback(async () => {
    const cred = await signInWithPopup(auth, googleProvider);
    const tokenResult = await cred.user.getIdTokenResult();
    if (tokenResult.claims.suspended === true) {
      await signOut(auth);
      throw new Error('Your account has been suspended. Please contact support.');
    }
    const [p, claimRole] = await Promise.all([
      syncUserProfile(cred.user),
      resolveClaimRole(cred.user),
    ]);
    if (p.status === 'suspended') {
      await signOut(auth);
      throw new Error('Your account has been suspended. Please contact support.');
    }
    setFirebaseUser(cred.user);
    setHasAdminClaim(claimRole === 'admin');
    setHasInstructorClaim(claimRole === 'instructor' || claimRole === 'admin');
    setProfile(p);
    return p;
  }, []);

  const loginWithEmail = useCallback(async (email: string, password: string) => {
    const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
    const tokenResult = await cred.user.getIdTokenResult();
    if (tokenResult.claims.suspended === true) {
      await signOut(auth);
      throw new Error('Your account has been suspended. Please contact support.');
    }
    const [p, claimRole] = await Promise.all([
      syncUserProfile(cred.user),
      resolveClaimRole(cred.user),
    ]);
    if (p.status === 'suspended') {
      await signOut(auth);
      throw new Error('Your account has been suspended. Please contact support.');
    }
    setFirebaseUser(cred.user);
    setHasAdminClaim(claimRole === 'admin');
    setHasInstructorClaim(claimRole === 'instructor' || claimRole === 'admin');
    setProfile(p);
    return p;
  }, []);

  const registerWithEmail = useCallback(async (fullName: string, email: string, password: string) => {
    registrationInFlight = true;
    try {
      const cred = await createUserWithEmailAndPassword(auth, email.trim(), password);
      await updateProfile(cred.user, { displayName: fullName.trim() });
      await sendEmailVerification(cred.user);
      const [p, claimRole] = await Promise.all([
        syncUserProfile(cred.user, fullName.trim()),
        resolveClaimRole(cred.user),
      ]);
      setFirebaseUser(cred.user);
      setHasAdminClaim(claimRole === 'admin');
      setHasInstructorClaim(claimRole === 'instructor' || claimRole === 'admin');
      setProfile(p);
      return p;
    } finally {
      registrationInFlight = false;
    }
  }, []);

  const logout = useCallback(async () => {
    setFirebaseUser(null);
    setProfile(null);
    setHasAdminClaim(false);
    setHasInstructorClaim(false);
    await signOut(auth);
  }, []);

  const resendVerificationEmail = useCallback(async () => {
    if (!auth.currentUser) throw new Error('Not signed in.');
    await sendEmailVerification(auth.currentUser);
  }, []);

  const refreshUserSession = useCallback(async () => {
    if (!auth.currentUser) return;
    await auth.currentUser.reload();
    await auth.currentUser.getIdToken(true);
    setFirebaseUser(auth.currentUser);
    await loadProfile(auth.currentUser, undefined, true);
  }, [loadProfile]);

  const requestPasswordReset = useCallback(async (email: string) => {
    await sendPasswordResetEmail(auth, email.trim());
  }, []);

  const updateOwnProfile = useCallback(
    async (data: {
      fullName: string;
      headline?: string;
      biography?: string;
      expertise?: string;
      photoURL?: string;
      logoUrl?: string;
      signatureUrl?: string;
    }) => {
      if (!auth.currentUser || !profile) throw new Error('Sign in required.');
      const uid = auth.currentUser.uid;
      const cleanName = data.fullName.trim();
      const userUpdate: Record<string, unknown> = {
        fullName: cleanName,
      };
      const publicUpdate: Record<string, unknown> = {
        fullName: cleanName,
        updatedAt: serverTimestamp(),
      };
      const nextStatePatch: Partial<UserProfile> = {
        fullName: cleanName,
      };

      if (data.headline !== undefined) {
        const cleanHeadline = data.headline.trim();
        userUpdate.headline = cleanHeadline;
        publicUpdate.headline = cleanHeadline;
        nextStatePatch.headline = cleanHeadline;
      }
      if (data.biography !== undefined) {
        const cleanBio = data.biography.trim();
        userUpdate.biography = cleanBio;
        publicUpdate.biography = cleanBio;
        nextStatePatch.biography = cleanBio;
      }
      if (data.expertise !== undefined) {
        publicUpdate.expertise = data.expertise.trim();
      }

      let removedPhoto = false;
      if (data.photoURL !== undefined) {
        const trimmedPhoto = data.photoURL.trim();
        if (!trimmedPhoto) {
          userUpdate.photoURL = deleteField();
          publicUpdate.photoURL = deleteField();
          removedPhoto = true;
        } else {
          const safePhoto = sanitizeImageUrl(trimmedPhoto);
          if (!safePhoto) {
            throw new Error('Please provide a valid HTTPS image URL or upload a PNG/JPEG/WebP image.');
          }
          userUpdate.photoURL = safePhoto;
          publicUpdate.photoURL = safePhoto;
          nextStatePatch.photoURL = safePhoto;
        }
      }

      let removedLogo = false;
      if (data.logoUrl !== undefined) {
        const trimmedLogo = data.logoUrl.trim();
        if (!trimmedLogo) {
          userUpdate.logoUrl = deleteField();
          publicUpdate.logoUrl = deleteField();
          removedLogo = true;
        } else {
          const safeLogo = sanitizeImageUrl(trimmedLogo);
          if (!safeLogo) {
            throw new Error('Please provide a valid HTTPS logo URL or upload a PNG/JPEG/WebP image.');
          }
          userUpdate.logoUrl = safeLogo;
          publicUpdate.logoUrl = safeLogo;
          nextStatePatch.logoUrl = safeLogo;
        }
      }

      let removedSignature = false;
      if (data.signatureUrl !== undefined) {
        const trimmedSig = data.signatureUrl.trim();
        if (!trimmedSig) {
          userUpdate.signatureUrl = deleteField();
          removedSignature = true;
        } else {
          const safeSig = sanitizeImageUrl(trimmedSig);
          if (!safeSig) {
            throw new Error('Please provide a valid signature image or draw your signature.');
          }
          userUpdate.signatureUrl = safeSig;
          nextStatePatch.signatureUrl = safeSig;
        }
      }

      try {
        await updateDoc(doc(db, 'users', uid), userUpdate);

        const publicRef = doc(db, 'publicProfiles', uid);
        const publicSnap = await getDoc(publicRef);
        if (publicSnap.exists()) {
          await updateDoc(publicRef, publicUpdate);
        } else {
          const initialPublic: Record<string, unknown> = {
            uid,
            fullName: cleanName,
            role: profile.role,
            updatedAt: serverTimestamp(),
          };
          if (nextStatePatch.headline !== undefined) initialPublic.headline = nextStatePatch.headline;
          if (nextStatePatch.biography !== undefined) initialPublic.biography = nextStatePatch.biography;
          if (data.expertise !== undefined && data.expertise.trim()) {
            initialPublic.expertise = data.expertise.trim();
          }
          if (nextStatePatch.photoURL) initialPublic.photoURL = nextStatePatch.photoURL;
          if (nextStatePatch.logoUrl) initialPublic.logoUrl = nextStatePatch.logoUrl;
          await setDoc(publicRef, initialPublic);
        }

        // Sync Firebase Auth displayName and short HTTPS photoURL if applicable (Firebase Auth rejects huge data URIs)
        const authPatch: { displayName?: string; photoURL?: string | null } = {};
        if (cleanName && cleanName !== auth.currentUser.displayName) {
          authPatch.displayName = cleanName;
        }
        if (removedPhoto) {
          authPatch.photoURL = '';
        } else if (
          nextStatePatch.photoURL &&
          nextStatePatch.photoURL.startsWith('http') &&
          nextStatePatch.photoURL.length <= 500
        ) {
          authPatch.photoURL = nextStatePatch.photoURL;
        }
        if (Object.keys(authPatch).length > 0) {
          await updateProfile(auth.currentUser, authPatch).catch(() => {});
        }

        setProfile((prev) => {
          if (!prev) return prev;
          const merged: UserProfile = { ...prev, ...nextStatePatch };
          if (removedPhoto) delete merged.photoURL;
          if (removedLogo) delete merged.logoUrl;
          if (removedSignature) delete merged.signatureUrl;
          return merged;
        });

        if (cleanName !== profile.fullName) {
          await syncInstructorNameOnCourses(uid, cleanName).catch((err) => {
            console.warn('Could not sync instructor name to courses:', err);
          });
        }
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${uid}`);
      }
    },
    [profile]
  );

  return (
    <AuthContext.Provider
      value={{
        firebaseUser,
        profile,
        authReady,
        isEmailVerified: Boolean(firebaseUser?.emailVerified),
        hasAdminClaim,
        hasInstructorClaim,
        loginWithGoogle,
        loginWithEmail,
        registerWithEmail,
        logout,
        resendVerificationEmail,
        refreshUserSession,
        requestPasswordReset,
        updateOwnProfile,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
