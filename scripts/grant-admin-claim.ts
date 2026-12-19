import dotenv from 'dotenv';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';

dotenv.config();

const projectId = process.env.FIREBASE_PROJECT_ID?.trim() || 'waxbaro';
const firestoreDatabaseId = process.env.FIRESTORE_DATABASE_ID?.trim() || '(default)';
if (projectId && !process.env.GOOGLE_CLOUD_QUOTA_PROJECT && !process.env.FIREBASE_AUTH_EMULATOR_HOST) {
  process.env.GOOGLE_CLOUD_QUOTA_PROJECT = projectId;
}
const app = getApps().length ? getApp() : initializeApp({ projectId });
const auth = getAuth(app);
const db =
  firestoreDatabaseId && firestoreDatabaseId !== '(default)'
    ? getFirestore(app, firestoreDatabaseId)
    : getFirestore(app);

async function migrateExistingClaims() {
  const adminSnap = await db.collection('admins').get();
  const userAdminSnap = await db.collection('users').where('role', '==', 'admin').get();
  const targets = new Map<string, string | undefined>();

  for (const docSnap of adminSnap.docs) {
    const data = docSnap.data();
    targets.set(docSnap.id, typeof data.email === 'string' ? data.email : undefined);
  }
  for (const docSnap of userAdminSnap.docs) {
    const data = docSnap.data();
    targets.set(docSnap.id, typeof data.email === 'string' ? data.email : undefined);
  }

  if (targets.size === 0) {
    console.log('No existing admin records found in Firestore.');
  } else {
    for (const [uid] of targets.entries()) {
      const userRecord = await auth.getUser(uid);
      const existingClaims = userRecord.customClaims || {};
      await auth.setCustomUserClaims(uid, { ...existingClaims, role: 'admin', admin: true });
      await db.collection('users').doc(uid).set({ role: 'admin' }, { merge: true });
      await db.collection('publicProfiles').doc(uid).set(
        { role: 'admin', updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
      await db.collection('admins').doc(uid).set(
        {
          uid,
          email: userRecord.email || '',
          grantedAt: FieldValue.serverTimestamp(),
        },
        { merge: true }
      );
      console.log(`Granted admin custom claim to uid=${uid} (${userRecord.email || 'no-email'})`);
    }
  }

  const instructorSnap = await db.collection('users').where('role', '==', 'instructor').get();
  if (instructorSnap.empty) {
    console.log('No existing instructor records found in Firestore.');
    return;
  }

  for (const docSnap of instructorSnap.docs) {
    const uid = docSnap.id;
    if (targets.has(uid)) continue;
    const userRecord = await auth.getUser(uid);
    const existingClaims = userRecord.customClaims || {};
    if (existingClaims.admin === true || existingClaims.role === 'admin') continue;
    await auth.setCustomUserClaims(uid, { ...existingClaims, role: 'instructor', admin: false });
    console.log(`Granted instructor custom claim to uid=${uid} (${userRecord.email || 'no-email'})`);
  }
}

async function grantByIdentifier(identifier: string) {
  const trimmed = identifier.trim();
  const userRecord = trimmed.includes('@')
    ? await auth.getUserByEmail(trimmed)
    : await auth.getUser(trimmed);

  const existingClaims = userRecord.customClaims || {};
  await auth.setCustomUserClaims(userRecord.uid, { ...existingClaims, role: 'admin', admin: true });

  await db.collection('users').doc(userRecord.uid).set(
    {
      uid: userRecord.uid,
      email: userRecord.email || '',
      role: 'admin',
      status: 'active',
    },
    { merge: true }
  );
  await db.collection('publicProfiles').doc(userRecord.uid).set(
    {
      uid: userRecord.uid,
      fullName: userRecord.displayName || 'Waxbaro Administrator',
      role: 'admin',
      updatedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );
  await db.collection('admins').doc(userRecord.uid).set(
    {
      uid: userRecord.uid,
      email: userRecord.email || '',
      grantedAt: FieldValue.serverTimestamp(),
    },
    { merge: true }
  );

  console.log(`Granted admin custom claim to uid=${userRecord.uid} (${userRecord.email || 'no-email'})`);
}

async function main() {
  const arg = process.argv[2];
  if (arg === '--migrate-existing') {
    await migrateExistingClaims();
    return;
  }
  if (!arg) {
    console.error('Usage:\n  npx tsx scripts/grant-admin-claim.ts --migrate-existing\n  npx tsx scripts/grant-admin-claim.ts <email-or-uid>');
    process.exit(1);
  }
  await grantByIdentifier(arg);
}

main().catch((err) => {
  console.error('Admin claim migration failed:', err);
  process.exit(1);
});
