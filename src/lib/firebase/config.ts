import { initializeApp } from 'firebase/app';
import {
  initializeAppCheck,
  getToken as getAppCheckToken,
  ReCaptchaEnterpriseProvider,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import { connectAuthEmulator, getAuth, GoogleAuthProvider } from 'firebase/auth';
import { connectFirestoreEmulator, doc, getDocFromServer, getFirestore } from 'firebase/firestore';
import { connectStorageEmulator, getStorage } from 'firebase/storage';

const env = (typeof import.meta !== 'undefined' && (import.meta as { env?: Record<string, string | undefined> }).env) || {};

const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY?.trim() || 'AIzaSyArF6TKVXUb_A2926n05a4PVkuncaUdqRU',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN?.trim() || 'waxbaro.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID?.trim() || 'waxbaro',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET?.trim() || 'waxbaro.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID?.trim() || '716285726317',
  appId: env.VITE_FIREBASE_APP_ID?.trim() || '1:716285726317:web:bf7b89461b1d734dca3964',
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID?.trim() || 'G-C8C15M36D8',
};

const configuredDatabaseId = env.VITE_FIRESTORE_DATABASE_ID?.trim();
const app = initializeApp(firebaseConfig);

export const db =
  configuredDatabaseId && configuredDatabaseId !== '(default)'
    ? getFirestore(app, configuredDatabaseId)
    : getFirestore(app);
export const auth = getAuth(app);
export const storage = getStorage(app);
export const googleProvider = new GoogleAuthProvider();

if (typeof window !== 'undefined' && env.VITE_USE_FIREBASE_EMULATORS === 'true') {
  const host = env.VITE_FIREBASE_EMULATOR_HOST || '127.0.0.1';
  connectAuthEmulator(auth, `http://${host}:9099`, { disableWarnings: true });
  connectFirestoreEmulator(db, host, 8080);
  connectStorageEmulator(storage, host, 9199);
}

let appCheckInstance: AppCheck | null = null;

if (typeof window !== 'undefined') {
  const siteKey = (env.VITE_FIREBASE_APPCHECK_SITE_KEY || '').trim();
  const debugToken = (env.VITE_FIREBASE_APPCHECK_DEBUG_TOKEN || '').trim();
  if (debugToken && typeof self !== 'undefined') {
    (self as unknown as Record<string, unknown>).FIREBASE_APPCHECK_DEBUG_TOKEN =
      debugToken === 'true' ? true : debugToken;
  }
  if (siteKey) {
    const providerType = (env.VITE_FIREBASE_APPCHECK_PROVIDER || 'enterprise').trim().toLowerCase();
    const provider =
      providerType === 'v3'
        ? new ReCaptchaV3Provider(siteKey)
        : new ReCaptchaEnterpriseProvider(siteKey);
    appCheckInstance = initializeAppCheck(app, {
      provider,
      isTokenAutoRefreshEnabled: true,
    });
  }
}

export function isAppCheckEnabled(): boolean {
  return appCheckInstance !== null;
}

export async function getAppCheckTokenHeader(): Promise<Record<string, string>> {
  if (!appCheckInstance) return {};
  try {
    const result = await getAppCheckToken(appCheckInstance, false);
    return result.token ? { 'X-Firebase-AppCheck': result.token } : {};
  } catch {
    return {};
  }
}

export async function testFirestoreConnection(): Promise<boolean> {
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return true;
  } catch (error) {
    if (error instanceof Error && error.message.includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
    }
    return false;
  }
}
