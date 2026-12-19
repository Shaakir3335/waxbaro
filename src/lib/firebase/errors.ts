import { auth } from './config';

export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid ?? null,
      email: auth.currentUser?.email ?? null,
      emailVerified: auth.currentUser?.emailVerified ?? null,
      isAnonymous: auth.currentUser?.isAnonymous ?? null,
      tenantId: auth.currentUser?.tenantId ?? null,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) ?? [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  'auth/invalid-credential': 'Incorrect email or password. Please check your credentials and try again.',
  'auth/invalid-login-credentials': 'Incorrect email or password. Please check your credentials and try again.',
  'auth/wrong-password': 'Incorrect email or password. Please check your credentials and try again.',
  'auth/user-not-found': 'Incorrect email or password. Please check your credentials and try again.',
  'auth/invalid-email': 'Please enter a valid email address.',
  'auth/user-disabled': 'This account has been disabled. Please contact support for help.',
  'auth/too-many-requests': 'Too many failed attempts. Please wait a few minutes or reset your password.',
  'auth/email-already-in-use': 'An account with this email already exists. Please sign in instead.',
  'auth/weak-password':
    'Please choose a stronger password (at least 8 characters with uppercase, lowercase, a number, and a special character).',
  'auth/network-request-failed': 'Network error. Check your internet connection and try again.',
  'auth/popup-closed-by-user': 'Google sign-in was cancelled. Please try again.',
  'auth/cancelled-popup-request': 'Google sign-in was cancelled. Please try again.',
  'auth/popup-blocked': 'Sign-in popup was blocked by your browser. Allow popups and try again.',
  'auth/operation-not-allowed': 'This sign-in method is currently unavailable.',
  'auth/requires-recent-login': 'For your security, please sign in again before continuing.',
  'auth/expired-action-code': 'This verification or reset link has expired. Please request a new one.',
  'auth/invalid-action-code': 'This verification or reset link is invalid or has already been used.',
};

function mapFirebaseErrorCode(code: string): string | null {
  const normalized = code.trim().toLowerCase();
  if (AUTH_ERROR_MESSAGES[normalized]) {
    return AUTH_ERROR_MESSAGES[normalized];
  }
  if (normalized.startsWith('auth/')) {
    return 'Unable to complete sign in right now. Please check your details and try again.';
  }
  return null;
}

export function parseFriendlyError(error: unknown): string {
  if (error && typeof error === 'object' && 'code' in error && typeof (error as { code?: unknown }).code === 'string') {
    const mappedByCode = mapFirebaseErrorCode((error as { code: string }).code);
    if (mappedByCode) return mappedByCode;
  }

  if (error instanceof Error) {
    try {
      const parsed = JSON.parse(error.message) as FirestoreErrorInfo;
      if (parsed?.error) {
        if (parsed.error.includes('Missing or insufficient permissions')) {
          return 'You do not have permission for this action, or your email address is not yet verified.';
        }
        return parsed.error;
      }
    } catch {
      // Plain error message
    }

    const codeMatch = error.message.match(/\((auth\/[a-z0-9-]+)\)/i);
    if (codeMatch?.[1]) {
      const mapped = mapFirebaseErrorCode(codeMatch[1]);
      if (mapped) return mapped;
    }

    if (/^\s*Firebase:\s*Error/i.test(error.message)) {
      return 'Unable to complete your request. Please verify your details and try again.';
    }

    return error.message;
  }
  return 'An unexpected error occurred.';
}
