import crypto from 'crypto';
import path from 'path';
import { fileURLToPath } from 'url';
import express, { type Request, type Response, type NextFunction } from 'express';
import dotenv from 'dotenv';
import { cert, getApp, getApps, initializeApp, type App, type ServiceAccount } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { FieldValue, getFirestore, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import nodemailer from 'nodemailer';
import { createServer as createViteServer } from 'vite';
import {
  detectPayloadThreat,
  detectStringThreat,
  maskIpAddress,
  parseDeviceInfo,
  sanitizeThreatSnippet,
} from './src/lib/security/threatDetector';
import { isValidSubmissionFilePath } from './src/lib/validations/schemas';
import type {
  SecurityAttemptEvent,
  SecurityBlockRule,
  SecurityThreatSeverity,
  SecurityThreatType,
} from './src/types/lms';

dotenv.config();

const PROJECT_ID_RE = /^[a-z0-9-]{4,64}$/;
const FIRESTORE_DATABASE_ID_RE = /^(\(default\)|[a-z0-9-]{4,63})$/;
const STORAGE_BUCKET_RE = /^[a-z0-9._-]{3,128}$/;
const MIN_PRODUCTION_QUIZ_SECRET_LENGTH = 32;
const MIN_DEV_QUIZ_SECRET_LENGTH = 16;
const MAX_PLAYBACK_RATE = 2.0;
const MAX_HEARTBEAT_CREDIT_SECONDS = 30;
const MAX_SUBMISSION_BYTES = 25 * 1024 * 1024;
const MAX_FIRESTORE_SUBMISSION_BYTES = 500 * 1024;
const STRICT_BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const ALLOWED_SUBMISSION_CONTENT_TYPES = new Set([
  'application/pdf',
  'application/zip',
  'text/plain',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

function sanitizeSubmissionFileName(raw: unknown): string {
  const fallback = 'submission';
  if (typeof raw !== 'string') return fallback;
  const base = path.posix.basename(raw.replace(/\\/g, '/')).replace(/[^a-zA-Z0-9._-]/g, '_');
  const trimmed = base.replace(/^\.+/, '').slice(0, 100);
  return trimmed || fallback;
}

// Development-only ephemeral fallback key; production startup forbids falling back to an ephemeral key.
const ephemeralDevSealKey = crypto.randomBytes(32);
let devFallbackWarned = false;
let appCheckProdWarned = false;

export interface ValidatedRuntimeConfig {
  isProduction: boolean;
  firebaseProjectId: string;
  firestoreDatabaseId: string;
  storageBucket: string;
  serviceAccount: ServiceAccount | null;
  quizSealKey: Buffer;
  usingEphemeralQuizKey: boolean;
  enforceAppCheck: boolean;
  allowedOrigins: string[];
  trustProxyHops: number;
  stripeWebhookSecret: string;
  port: number;
}

function getAdminDb(adminApp: App, firestoreDatabaseId: string): Firestore {
  return firestoreDatabaseId && firestoreDatabaseId !== '(default)'
    ? getFirestore(adminApp, firestoreDatabaseId)
    : getFirestore(adminApp);
}

function normalizeOriginEntry(raw: string, varName: string): string {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === '*') {
    throw new Error(`${varName} must not contain empty values or wildcard "*".`);
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`${varName} contains an invalid origin URL.`);
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error(`${varName} entries must use http:// or https:// protocol.`);
  }
  return parsed.origin;
}

function parseOriginList(raw: string | undefined, varName: string): string[] {
  if (!raw || !raw.trim()) return [];
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean)
    .map((item) => normalizeOriginEntry(item, varName));
}

export function parseAndValidateServiceAccount(rawJson: string, expectedProjectId: string): ServiceAccount {
  const trimmed = rawJson.trim();
  if (!trimmed) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is empty.');
  }

  let jsonText = trimmed;
  if (!trimmed.startsWith('{')) {
    try {
      jsonText = Buffer.from(trimmed, 'base64').toString('utf8').trim();
    } catch {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON could not be decoded.');
    }
    if (!jsonText.startsWith('{')) {
      throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON or base64-encoded JSON.');
    }
  }

  let parsedUnknown: unknown;
  try {
    parsedUnknown = JSON.parse(jsonText);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is malformed and could not be parsed as JSON.');
  }

  if (!parsedUnknown || typeof parsedUnknown !== 'object' || Array.isArray(parsedUnknown)) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must be a JSON object.');
  }

  const parsed = parsedUnknown as Record<string, unknown>;
  if (parsed.type !== undefined && parsed.type !== 'service_account') {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON must have type "service_account".');
  }

  const rawProjectId =
    typeof parsed.project_id === 'string'
      ? parsed.project_id.trim()
      : typeof parsed.projectId === 'string'
        ? parsed.projectId.trim()
        : '';
  if (!rawProjectId || !PROJECT_ID_RE.test(rawProjectId)) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing a valid project_id.');
  }
  if (rawProjectId !== expectedProjectId) {
    throw new Error(
      `FIREBASE_SERVICE_ACCOUNT_JSON project_id ("${rawProjectId}") does not match FIREBASE_PROJECT_ID ("${expectedProjectId}").`
    );
  }

  const rawClientEmail =
    typeof parsed.client_email === 'string'
      ? parsed.client_email.trim()
      : typeof parsed.clientEmail === 'string'
        ? parsed.clientEmail.trim()
        : '';
  if (!rawClientEmail || !rawClientEmail.includes('@')) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing a valid client_email.');
  }

  const rawPrivateKey =
    typeof parsed.private_key === 'string'
      ? parsed.private_key
      : typeof parsed.privateKey === 'string'
        ? parsed.privateKey
        : '';
  const normalizedPrivateKey = rawPrivateKey.replace(/\\n/g, '\n').trim();
  if (
    !normalizedPrivateKey ||
    !normalizedPrivateKey.includes('-----BEGIN ') ||
    !normalizedPrivateKey.includes('PRIVATE KEY-----')
  ) {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing a valid PEM private_key.');
  }

  try {
    crypto.createPrivateKey(normalizedPrivateKey);
  } catch {
    throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON contains an invalid or corrupted private_key.');
  }

  return {
    projectId: rawProjectId,
    clientEmail: rawClientEmail,
    privateKey: normalizedPrivateKey,
  };
}

export function resolveQuizSealKey(
  rawSecret: string | undefined,
  isProduction: boolean
): { key: Buffer; isEphemeral: boolean } {
  const trimmed = rawSecret?.trim() || '';

  if (isProduction) {
    if (!trimmed) {
      throw new Error('Missing required production environment variable: QUIZ_SEAL_SECRET.');
    }
    if (/^(MY_QUIZ_SEAL_SECRET|changeme|placeholder|default)$/i.test(trimmed)) {
      throw new Error('QUIZ_SEAL_SECRET must not use a placeholder value in production.');
    }
    if (trimmed.length < MIN_PRODUCTION_QUIZ_SECRET_LENGTH) {
      throw new Error(
        `QUIZ_SEAL_SECRET must be at least ${MIN_PRODUCTION_QUIZ_SECRET_LENGTH} characters long in production.`
      );
    }
    return {
      key: crypto.createHash('sha256').update(trimmed).digest(),
      isEphemeral: false,
    };
  }

  if (trimmed.length >= MIN_DEV_QUIZ_SECRET_LENGTH) {
    return {
      key: crypto.createHash('sha256').update(trimmed).digest(),
      isEphemeral: false,
    };
  }

  return {
    key: ephemeralDevSealKey,
    isEphemeral: true,
  };
}

export function validateRuntimeConfig(env: NodeJS.ProcessEnv = process.env): ValidatedRuntimeConfig {
  const isProduction = env.NODE_ENV === 'production';
  const rawProjectId = env.FIREBASE_PROJECT_ID?.trim() || '';

  if (isProduction) {
    if (!rawProjectId) {
      throw new Error('Missing required production environment variable: FIREBASE_PROJECT_ID.');
    }
    if (!PROJECT_ID_RE.test(rawProjectId)) {
      throw new Error('FIREBASE_PROJECT_ID is malformed.');
    }
  }

  const firebaseProjectId = rawProjectId || 'waxbaro';
  if (!PROJECT_ID_RE.test(firebaseProjectId)) {
    throw new Error('FIREBASE_PROJECT_ID is malformed.');
  }

  const expectedProjectId = env.EXPECTED_FIREBASE_PROJECT_ID?.trim() || '';
  if (expectedProjectId && expectedProjectId !== firebaseProjectId) {
    throw new Error(
      `FIREBASE_PROJECT_ID ("${firebaseProjectId}") does not match EXPECTED_FIREBASE_PROJECT_ID ("${expectedProjectId}").`
    );
  }

  const viteProjectId = env.VITE_FIREBASE_PROJECT_ID?.trim() || '';
  if (viteProjectId && viteProjectId !== firebaseProjectId) {
    throw new Error(
      `FIREBASE_PROJECT_ID ("${firebaseProjectId}") does not match VITE_FIREBASE_PROJECT_ID ("${viteProjectId}").`
    );
  }

  const rawDatabaseId = env.FIRESTORE_DATABASE_ID?.trim() || '';
  const firestoreDatabaseId = rawDatabaseId || '(default)';
  if (!FIRESTORE_DATABASE_ID_RE.test(firestoreDatabaseId)) {
    throw new Error('FIRESTORE_DATABASE_ID must be "(default)" or a valid named database ID (4-63 lowercase letters, numbers, hyphens).');
  }

  const viteDatabaseId = env.VITE_FIRESTORE_DATABASE_ID?.trim() || '';
  if (viteDatabaseId && viteDatabaseId !== firestoreDatabaseId) {
    throw new Error(
      `FIRESTORE_DATABASE_ID ("${firestoreDatabaseId}") does not match VITE_FIRESTORE_DATABASE_ID ("${viteDatabaseId}").`
    );
  }

  const rawStorageBucket = env.FIREBASE_STORAGE_BUCKET?.trim() || '';
  const storageBucket = rawStorageBucket || `${firebaseProjectId}.firebasestorage.app`;
  if (!STORAGE_BUCKET_RE.test(storageBucket)) {
    throw new Error('FIREBASE_STORAGE_BUCKET is malformed.');
  }

  const rawServiceAccount = env.FIREBASE_SERVICE_ACCOUNT_JSON?.trim() || '';
  let serviceAccount: ServiceAccount | null = null;

  if (isProduction) {
    if (!rawServiceAccount) {
      throw new Error('Missing required production environment variable: FIREBASE_SERVICE_ACCOUNT_JSON.');
    }
    serviceAccount = parseAndValidateServiceAccount(rawServiceAccount, firebaseProjectId);
  } else if (rawServiceAccount) {
    serviceAccount = parseAndValidateServiceAccount(rawServiceAccount, firebaseProjectId);
  }

  const quizSeal = resolveQuizSealKey(env.QUIZ_SEAL_SECRET, isProduction);
  if (!isProduction && quizSeal.isEphemeral && !devFallbackWarned && env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT) {
    devFallbackWarned = true;
    console.warn(
      '[dev] QUIZ_SEAL_SECRET is not set; using an ephemeral in-memory key for development only. Encrypted quiz keys will not persist across restarts.'
    );
  }

  const allowedOriginSet = new Set<string>();
  const appUrlRaw = env.APP_URL?.trim();
  if (appUrlRaw && appUrlRaw !== 'MY_APP_URL') {
    let parsedUrl: URL;
    try {
      parsedUrl = new URL(appUrlRaw);
    } catch {
      throw new Error('APP_URL must be a valid http:// or https:// URL.');
    }
    if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
      throw new Error('APP_URL must use http: or https: protocol.');
    }
    allowedOriginSet.add(parsedUrl.origin);
  }

  for (const origin of parseOriginList(env.CORS_ALLOWED_ORIGINS, 'CORS_ALLOWED_ORIGINS')) {
    allowedOriginSet.add(origin);
  }

  if (!isProduction) {
    const devOrigins = env.DEV_CORS_ORIGINS?.trim()
      ? parseOriginList(env.DEV_CORS_ORIGINS, 'DEV_CORS_ORIGINS')
      : [
          'http://localhost:3000',
          'http://127.0.0.1:3000',
          'http://localhost:5173',
          'http://127.0.0.1:5173',
        ];
    for (const origin of devOrigins) {
      allowedOriginSet.add(origin);
    }
  }

  const rawPort = env.PORT?.trim();
  let port = 3000;
  if (rawPort) {
    const parsedPort = Number(rawPort);
    if (!Number.isInteger(parsedPort) || parsedPort < 1 || parsedPort > 65535) {
      throw new Error('PORT must be an integer between 1 and 65535.');
    }
    port = parsedPort;
  }

  const rawTrustProxyHops = env.TRUST_PROXY_HOPS?.trim();
  let trustProxyHops = isProduction ? 1 : 0;
  if (rawTrustProxyHops !== undefined && rawTrustProxyHops !== '') {
    const parsedHops = Number(rawTrustProxyHops);
    if (!Number.isInteger(parsedHops) || parsedHops < 0 || parsedHops > 10) {
      throw new Error('TRUST_PROXY_HOPS must be an integer between 0 and 10.');
    }
    trustProxyHops = parsedHops;
  }

  const enforceAppCheck = env.ENFORCE_APP_CHECK === 'true';
  if (isProduction && !enforceAppCheck && !appCheckProdWarned && env.NODE_ENV !== 'test' && !process.env.NODE_TEST_CONTEXT) {
    appCheckProdWarned = true;
    console.warn(
      '[security] ENFORCE_APP_CHECK is false in production. API endpoints are NOT protected by App Check until site keys and Firebase Console enforcement are configured.'
    );
  }

  return {
    isProduction,
    firebaseProjectId,
    firestoreDatabaseId,
    storageBucket,
    serviceAccount,
    quizSealKey: quizSeal.key,
    usingEphemeralQuizKey: quizSeal.isEphemeral,
    enforceAppCheck,
    allowedOrigins: Array.from(allowedOriginSet),
    trustProxyHops,
    stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET?.trim() || '',
    port,
  };
}

function resolveFirebaseAdminApp(
  config: ValidatedRuntimeConfig,
  env: NodeJS.ProcessEnv,
  appName?: string
): App | null {
  const existing = appName
    ? getApps().find((a) => a.name === appName)
    : getApps().find((a) => a.name === '[DEFAULT]');

  if (config.isProduction) {
    if (!config.serviceAccount) {
      throw new Error('Production startup aborted: validated Firebase Admin service account credentials are required.');
    }
    if (existing) {
      return existing;
    }
    try {
      const credential = cert(config.serviceAccount);
      const appOpts = { credential, projectId: config.firebaseProjectId, storageBucket: config.storageBucket };
      return appName ? initializeApp(appOpts, appName) : initializeApp(appOpts);
    } catch {
      throw new Error('Failed to initialize Firebase Admin SDK with the provided service account credentials.');
    }
  }

  if (existing) {
    return existing;
  }

  if (config.serviceAccount) {
    try {
      const credential = cert(config.serviceAccount);
      const appOpts = { credential, projectId: config.firebaseProjectId, storageBucket: config.storageBucket };
      return appName ? initializeApp(appOpts, appName) : initializeApp(appOpts);
    } catch {
      throw new Error('Failed to initialize Firebase Admin SDK with the provided service account credentials.');
    }
  }

  if (
    config.firebaseProjectId &&
    !env.GOOGLE_CLOUD_QUOTA_PROJECT &&
    !env.FIREBASE_AUTH_EMULATOR_HOST &&
    !env.FIRESTORE_EMULATOR_HOST
  ) {
    process.env.GOOGLE_CLOUD_QUOTA_PROJECT = config.firebaseProjectId;
  }

  return appName
    ? initializeApp({ projectId: config.firebaseProjectId, storageBucket: config.storageBucket }, appName)
    : initializeApp({ projectId: config.firebaseProjectId, storageBucket: config.storageBucket });
}

export function sealAnswerPayload(
  payload: { questionId: string; correctAnswer: string; points: number },
  sealKey: Buffer
): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', sealKey, iv);
  const plaintext = JSON.stringify(payload);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([iv, tag, encrypted]).toString('base64url');
}

export function unsealAnswerPayload(
  token: string,
  sealKey: Buffer
): { questionId: string; correctAnswer: string; points: number } | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const encrypted = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', sealKey, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    return JSON.parse(decrypted);
  } catch {
    return null;
  }
}

export interface AuthedRequest extends Request {
  user?: DecodedIdToken;
}

function isAdminClaim(user?: DecodedIdToken): boolean {
  if (!user) return false;
  return user.admin === true || user.role === 'admin';
}

function isInstructorClaim(user?: DecodedIdToken): boolean {
  if (!user) return false;
  return user.role === 'instructor' || isAdminClaim(user);
}

function handleAdminBackendError(res: Response, err: unknown, fallback: string) {
  const code = (err as { code?: unknown })?.code;
  const message = err instanceof Error ? err.message : '';
  const lowerMessage = message.toLowerCase();
  if (
    code === 7 ||
    code === 'auth/internal-error' ||
    code === 'auth/insufficient-permission' ||
    message.includes('PERMISSION_DENIED') ||
    message.includes('Could not load the default credentials') ||
    message.includes('identitytoolkit.googleapis.com') ||
    lowerMessage.includes('does not have permission')
  ) {
    res.status(503).json({
      error: 'Server-side Firebase Admin access is not authorized for this environment yet. Grant datastore/auth IAM permissions or use Firebase Emulators.',
    });
    return;
  }
  console.error(fallback, err);
  res.status(500).json({ error: fallback });
}

function createRequireFirebaseAuth(
  adminApp: App | null,
  firestoreDatabaseId: string,
  isProduction: boolean,
  firebaseDeps?: FirebaseAdminDeps
) {
  return async (req: AuthedRequest, res: Response, next: NextFunction) => {
    const reportSec = res.locals.recordSecurityEvent as ((input: Partial<SecurityAttemptEvent> & { threatType: SecurityThreatType; severity: SecurityThreatSeverity; indicator: string; actionTaken: string; status?: 'blocked' | 'detected' | 'resolved' }) => void) | undefined;
    const verifyIdToken = firebaseDeps?.verifyIdToken
      ? firebaseDeps.verifyIdToken
      : adminApp
        ? (token: string, checkRevoked = true) => getAuth(adminApp).verifyIdToken(token, checkRevoked)
        : null;

    if (!verifyIdToken) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      if (req.originalUrl.startsWith('/api/admin')) {
        reportSec?.({
          threatType: 'unauthorized_admin_probe',
          severity: 'medium',
          status: 'blocked',
          actionTaken: 'Blocked Unauthenticated Admin Request (401)',
          indicator: 'Missing Bearer authentication header on admin endpoint',
        });
      }
      res.status(401).json({ error: 'Authentication token is required.' });
      return;
    }
    const token = authHeader.slice('Bearer '.length).trim();
    if (!token || token.length > 8192) {
      reportSec?.({
        threatType: 'invalid_token',
        severity: 'high',
        status: 'blocked',
        actionTaken: 'Rejected Malformed Bearer Token (401)',
        indicator: token.length > 8192 ? 'Oversized Bearer token (>8KB)' : 'Empty Bearer token',
      });
      res.status(401).json({ error: 'Invalid authentication token.' });
      return;
    }
    try {
      const decoded = await verifyIdToken(token, true);
      if (decoded.suspended === true) {
        reportSec?.({
          threatType: 'unauthorized_admin_probe',
          severity: 'medium',
          status: 'blocked',
          actionTaken: 'Blocked Suspended User Session (403)',
          indicator: 'Suspended custom claim blocked API access',
          attemptedEmail: decoded.email,
          actorUid: decoded.uid,
        });
        res.status(403).json({ error: 'Your account has been suspended.' });
        return;
      }

      if (firebaseDeps?.getUserStatus) {
        const currentStatus = await firebaseDeps.getUserStatus(decoded.uid);
        if (currentStatus === 'suspended') {
          reportSec?.({
            threatType: 'unauthorized_admin_probe',
            severity: 'medium',
            status: 'blocked',
            actionTaken: 'Blocked Suspended Account (403)',
            indicator: 'Suspended account profile status blocked API access',
            attemptedEmail: decoded.email,
            actorUid: decoded.uid,
          });
          res.status(403).json({ error: 'Your account has been suspended.' });
          return;
        }
      } else if (adminApp) {
        try {
          const userSnap = await getAdminDb(adminApp, firestoreDatabaseId).collection('users').doc(decoded.uid).get();
          const userStatus = userSnap.exists ? (userSnap.data() as { status?: string }).status : undefined;
          if (userStatus === 'suspended') {
            reportSec?.({
              threatType: 'unauthorized_admin_probe',
              severity: 'medium',
              status: 'blocked',
              actionTaken: 'Blocked Suspended Account (403)',
              indicator: 'Suspended Firestore profile blocked API access',
              attemptedEmail: decoded.email,
              actorUid: decoded.uid,
            });
            res.status(403).json({ error: 'Your account has been suspended.' });
            return;
          }
        } catch (statusErr) {
          if (isProduction) {
            handleAdminBackendError(res, statusErr, 'Unable to verify account status.');
            return;
          }
          // Non-production local dev continues when Firestore IAM is unavailable
        }
      }

      if (!decoded.email_verified) {
        reportSec?.({
          threatType: 'invalid_token',
          severity: 'low',
          status: 'blocked',
          actionTaken: 'Blocked Unverified Email Session (403)',
          indicator: 'Firebase ID token lacks verified email claim',
          attemptedEmail: decoded.email,
          actorUid: decoded.uid,
        });
        res.status(403).json({ error: 'Verified email address is required.' });
        return;
      }
      req.user = decoded;
      next();
    } catch (err) {
      const errCode = (err as { code?: unknown })?.code;
      if (errCode === 'auth/user-disabled') {
        reportSec?.({
          threatType: 'unauthorized_admin_probe',
          severity: 'medium',
          status: 'blocked',
          actionTaken: 'Rejected Disabled Account Session (403)',
          indicator: 'Disabled Firebase Auth user attempted API request',
        });
        res.status(403).json({ error: 'Your account has been suspended or disabled.' });
        return;
      }
      const isRevoked = errCode === 'auth/id-token-revoked';
      reportSec?.({
        threatType: 'invalid_token',
        severity: 'high',
        status: 'blocked',
        actionTaken: isRevoked ? 'Rejected Revoked ID Token (401)' : 'Rejected Invalid / Expired ID Token (401)',
        indicator: isRevoked
          ? 'Revoked Firebase ID token rejected by checkRevoked verification'
          : 'Failed Firebase ID token signature or expiration check',
      });
      res.status(401).json({
        error: isRevoked
          ? 'Session has been revoked. Please sign in again.'
          : 'Invalid or expired authentication token.',
      });
    }
  };
}

function requireInstructorOrAdminClaim(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isInstructorClaim(req.user)) {
    const reportSec = res.locals.recordSecurityEvent as ((input: Partial<SecurityAttemptEvent> & { threatType: SecurityThreatType; severity: SecurityThreatSeverity; indicator: string; actionTaken: string; status?: 'blocked' | 'detected' | 'resolved' }) => void) | undefined;
    reportSec?.({
      threatType: 'unauthorized_admin_probe',
      severity: 'high',
      status: 'blocked',
      actionTaken: 'Blocked Unauthorized Staff Access (403)',
      indicator: 'Non-instructor account attempted instructor-only route',
      attemptedEmail: req.user?.email,
      actorUid: req.user?.uid,
      actorRole: typeof req.user?.role === 'string' ? req.user.role : 'student',
    });
    res.status(403).json({ error: 'Instructor or administrator privileges are required.' });
    return;
  }
  next();
}

function requireAdminClaim(req: AuthedRequest, res: Response, next: NextFunction) {
  if (!isAdminClaim(req.user)) {
    const reportSec = res.locals.recordSecurityEvent as ((input: Partial<SecurityAttemptEvent> & { threatType: SecurityThreatType; severity: SecurityThreatSeverity; indicator: string; actionTaken: string; status?: 'blocked' | 'detected' | 'resolved' }) => void) | undefined;
    reportSec?.({
      threatType: 'unauthorized_admin_probe',
      severity: 'critical',
      status: 'blocked',
      actionTaken: 'Blocked Unauthorized Admin Escalation (403)',
      indicator: 'Non-admin user attempted privileged administrator endpoint',
      attemptedEmail: req.user?.email,
      actorUid: req.user?.uid,
      actorRole: typeof req.user?.role === 'string' ? req.user.role : 'student',
    });
    res.status(403).json({ error: 'Administrator privileges are required.' });
    return;
  }
  next();
}

function createAppCheckMiddleware(enforced: boolean, adminApp: App | null, firebaseDeps?: FirebaseAdminDeps) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const reportSec = res.locals.recordSecurityEvent as ((input: Partial<SecurityAttemptEvent> & { threatType: SecurityThreatType; severity: SecurityThreatSeverity; indicator: string; actionTaken: string; status?: 'blocked' | 'detected' | 'resolved' }) => void) | undefined;
    const verifyAppCheck = firebaseDeps?.verifyAppCheckToken
      ? firebaseDeps.verifyAppCheckToken
      : adminApp
        ? (token: string) => getAppCheck(adminApp).verifyToken(token)
        : null;
    const appCheckToken = req.header('X-Firebase-AppCheck');
    if (!enforced) {
      if (!appCheckToken) {
        next();
        return;
      }
      if (!verifyAppCheck) {
        reportSec?.({
          threatType: 'invalid_token',
          severity: 'high',
          status: 'blocked',
          actionTaken: 'Rejected App Check Header (401)',
          indicator: 'Invalid X-Firebase-AppCheck header supplied',
        });
        res.status(401).json({ error: 'Invalid App Check token.' });
        return;
      }
      try {
        await verifyAppCheck(appCheckToken);
        next();
      } catch {
        reportSec?.({
          threatType: 'invalid_token',
          severity: 'high',
          status: 'blocked',
          actionTaken: 'Rejected Forged App Check Token (401)',
          indicator: 'App Check token verification failed',
        });
        res.status(401).json({ error: 'Invalid Firebase App Check token.' });
      }
      return;
    }

    if (!verifyAppCheck || !appCheckToken || appCheckToken.length > 4096) {
      reportSec?.({
        threatType: 'invalid_token',
        severity: 'high',
        status: 'blocked',
        actionTaken: 'Blocked Missing App Check Token (401)',
        indicator: 'Strict App Check enforcement rejected missing/oversized token',
      });
      res.status(401).json({ error: 'Valid Firebase App Check token is required.' });
      return;
    }
    try {
      await verifyAppCheck(appCheckToken);
      next();
    } catch {
      reportSec?.({
        threatType: 'invalid_token',
        severity: 'high',
        status: 'blocked',
        actionTaken: 'Blocked Expired / Forged App Check Token (401)',
        indicator: 'Strict App Check verification failed',
      });
      res.status(401).json({ error: 'Invalid or expired Firebase App Check token.' });
    }
  };
}

function normalizeAnswer(val: unknown): string {
  if (Array.isArray(val)) {
    return val
      .map((item) => String(item).trim().toLowerCase())
      .filter(Boolean)
      .sort()
      .join('||');
  }
  return String(val ?? '').trim().toLowerCase();
}

// NOTE: In-memory per-process rate limiter; for multi-instance production deployments replace with a shared store (e.g. Redis/Upstash).
function createRateLimiter(windowMs: number, maxRequests: number) {
  const hits = new Map<string, number[]>();
  return (req: Request, res: Response, next: NextFunction) => {
    const uid = (req as AuthedRequest).user?.uid;
    const ipKey = req.ip || req.socket.remoteAddress || 'unknown';
    const key = uid ? `u:${uid}:${ipKey}` : `ip:${ipKey}`;
    const now = Date.now();
    const cutoff = now - windowMs;
    if (hits.size > 5000) {
      for (const [entryKey, timestamps] of hits.entries()) {
        if (!timestamps.some((ts) => ts > cutoff)) {
          hits.delete(entryKey);
        }
      }
    }
    const recent = (hits.get(key) || []).filter((ts) => ts > cutoff);
    if (recent.length >= maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((recent[0] + windowMs - now) / 1000));
      const reportSec = res.locals.recordSecurityEvent as ((input: Partial<SecurityAttemptEvent> & { threatType: SecurityThreatType; severity: SecurityThreatSeverity; indicator: string; actionTaken: string; status?: 'blocked' | 'detected' | 'resolved' }) => void) | undefined;
      reportSec?.({
        threatType: 'rate_limit_exceeded',
        severity: 'medium',
        status: 'blocked',
        actionTaken: `Rate Limited (429 · Retry ${retryAfterSec}s)`,
        indicator: `Exceeded ${maxRequests} requests within ${Math.round(windowMs / 1000)}s window`,
      });
      res.setHeader('Retry-After', String(retryAfterSec));
      res.status(429).json({ error: 'Too many requests. Please try again later.' });
      return;
    }
    recent.push(now);
    hits.set(key, recent);
    next();
  };
}

function generateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(6).toString('hex')}`;
}

function toIsoDate(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (val && typeof val === 'object' && 'toDate' in val && typeof (val as { toDate: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return new Date().toISOString();
}

const ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

export interface LessonProgressRecordInput {
  progressId: string;
  studentId: string;
  courseId: string;
  lessonId: string;
  instructorId?: string;
  completed: boolean;
  lastPosition: number;
  watchedPercent: number;
  watchedSeconds?: number;
  sessionStartedAtMs?: number;
  lastHeartbeatAtMs?: number;
  updatedAtMs: number;
}

export interface FirebaseAdminDeps {
  verifyIdToken?: (token: string, checkRevoked?: boolean) => Promise<DecodedIdToken>;
  verifyAppCheckToken?: (token: string) => Promise<unknown>;
  loadSecurityBlocks?: () => Promise<SecurityBlockRule[]>;
  persistSecurityEvent?: (event: SecurityAttemptEvent) => Promise<void>;
  getUserStatus?: (uid: string) => Promise<string | null>;
  adminAuthActions?: {
    getUser: (uid: string) => Promise<{ email?: string; customClaims?: Record<string, unknown>; disabled?: boolean }>;
    setCustomUserClaims: (uid: string, claims: Record<string, unknown>) => Promise<void>;
    updateUser: (uid: string, properties: { disabled?: boolean }) => Promise<void>;
    revokeRefreshTokens: (uid: string) => Promise<void>;
    writeUserRoleState?: (params: {
      uid: string;
      role: 'student' | 'instructor' | 'admin';
      status?: 'active' | 'suspended' | 'pending';
      email?: string;
      actorUid: string;
    }) => Promise<void>;
  };
  lessonProgressDeps?: {
    isEnrolledOrStaff: (uid: string, courseId: string) => Promise<{ allowed: boolean; instructorId?: string }>;
    getLesson: (courseId: string, lessonId: string) => Promise<{
      completionRule?: 'manual' | 'watch_80';
      durationSeconds?: number;
      title?: string;
    } | null>;
    getProgress: (progressId: string) => Promise<LessonProgressRecordInput | null>;
    saveProgress: (record: LessonProgressRecordInput) => Promise<void>;
  };
  certificateDeps?: {
    getCourseData: (courseId: string) => Promise<{
      course: {
        courseId: string;
        title: string;
        instructorId: string;
        instructorName: string;
        certificateEnabled?: boolean;
        certificateTemplate?: 'classic' | 'teal' | 'minimal';
        certificateSubtitle?: string;
        certificateLogoUrl?: string;
        instructorSignatureUrl?: string;
      } | null;
      enrollmentStatus: string | null;
      existingCert: Record<string, unknown> | null;
      studentName: string;
      lessons: Array<{ lessonId: string; title?: string; completionRule?: 'manual' | 'watch_80' }>;
      progress: Array<{ lessonId: string; completed: boolean; watchedPercent?: number }>;
      quizzes: Array<{ quizId: string; title?: string; hasQuestions: boolean }>;
      attempts: Array<{ quizId: string; status: string }>;
      assignments: Array<{ assignmentId: string; title?: string; requiresApproval?: boolean; passingGrade?: number }>;
      submissions: Array<{ assignmentId: string; status: string; grade?: number; filePath: string }>;
      saveCertificate: (cert: Record<string, unknown>) => Promise<void>;
    }>;
  };
  storageDeps?: {
    getObjectMetadata: (filePath: string) => Promise<{
      exists: boolean;
      size: number;
      contentType: string;
    }>;
  };
  submissionFileDeps?: {
    getAssignmentMeta: (courseId: string, assignmentId: string) => Promise<{
      courseExists: boolean;
      assignmentExists: boolean;
      instructorId: string | null;
    }>;
    isEnrolledOrStaff: (uid: string, courseId: string, instructorId: string | null, isAdmin: boolean) => Promise<boolean>;
    saveSubmissionFile: (params: {
      submissionFile: {
        submissionId: string;
        courseId: string;
        assignmentId: string;
        studentId: string;
        instructorId: string | null;
        fileName: string;
        filePath: string;
        contentType: string;
        size: number;
        dataBase64: string;
        uploadedAt: string;
      };
      submission: {
        submissionId: string;
        assignmentId: string;
        courseId: string;
        studentId: string;
        instructorId?: string;
        studentName: string;
        filePath: string;
        notes?: string;
        status: 'submitted';
        submittedAt: string;
      };
    }) => Promise<void>;
    getSubmissionFileById: (submissionId: string) => Promise<{
      submissionId: string;
      courseId: string;
      assignmentId: string;
      studentId: string;
      instructorId: string | null;
      fileName: string;
      filePath: string;
      contentType: string;
      size: number;
      dataBase64: string;
    } | null>;
    existsByFilePath: (params: {
      filePath: string;
      studentId: string;
      courseId: string;
    }) => Promise<boolean>;
    getCourseInstructorId?: (courseId: string) => Promise<string | null>;
  };
  webhookIdempotencyStore?: {
    claimEvent: (
      idempotencyKey: string,
      meta: { provider: string; eventId: string; eventType: string }
    ) => Promise<'claimed' | 'duplicate'>;
  };
  contactStore?: {
    saveMessage: (doc: Record<string, unknown>) => Promise<void>;
  };
  newsletterStore?: {
    saveSubscription: (doc: Record<string, unknown>) => Promise<void>;
  };
  skipAdminInit?: boolean;
}

export interface WaxbaroAppOptions {
  rateLimitWindowMs?: number;
  rateLimitMax?: number;
  emailRateLimitMax?: number;
  enforceAppCheck?: boolean;
  skipVite?: boolean;
  env?: NodeJS.ProcessEnv;
  firebaseAppName?: string;
  firebaseDeps?: FirebaseAdminDeps;
  now?: () => number;
}

export async function createWaxbaroApp(options: WaxbaroAppOptions = {}): Promise<express.Express> {
  const runtimeEnv = options.env ?? process.env;
  const runtimeConfig = validateRuntimeConfig(runtimeEnv);
  const firebaseDeps = options.firebaseDeps;
  const shouldSkipAdminInit = Boolean(!runtimeConfig.isProduction && firebaseDeps?.skipAdminInit);
  const adminApp = shouldSkipAdminInit
    ? null
    : resolveFirebaseAdminApp(runtimeConfig, runtimeEnv, options.firebaseAppName);
  const requireFirebaseAuth = createRequireFirebaseAuth(
    adminApp,
    runtimeConfig.firestoreDatabaseId,
    runtimeConfig.isProduction,
    firebaseDeps
  );
  const getNowMs = options.now ?? (() => Date.now());
  const getDb = () => getAdminDb(adminApp!, runtimeConfig.firestoreDatabaseId);

  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', runtimeConfig.trustProxyHops > 0 ? runtimeConfig.trustProxyHops : false);

  const windowMs = options.rateLimitWindowMs ?? 60_000;
  const maxDefault = options.rateLimitMax ?? 60;
  const quizLimiter = createRateLimiter(windowMs, maxDefault);
  const progressLimiter = createRateLimiter(windowMs, Math.max(maxDefault, 120));
  const checkoutLimiter = createRateLimiter(windowMs, maxDefault);
  const webhookLimiter = createRateLimiter(windowMs, Math.max(maxDefault, 120));
  const emailLimiter = createRateLimiter(windowMs, options.emailRateLimitMax ?? Math.min(maxDefault, 15));
  const certIssueLimiter = createRateLimiter(windowMs, Math.min(maxDefault, 30));
  const verifyLimiter = createRateLimiter(windowMs, Math.min(maxDefault, 40));
  const adminLimiter = createRateLimiter(windowMs, Math.min(maxDefault, 40));
  const securityReportLimiter = createRateLimiter(windowMs, Math.min(maxDefault, 20));
  const contactLimiter = createRateLimiter(windowMs, Math.min(maxDefault, 10));
  const newsletterLimiter = createRateLimiter(windowMs, Math.min(maxDefault, 15));

  const enforceAppCheck = options.enforceAppCheck ?? runtimeConfig.enforceAppCheck;
  const appCheckGuard = createAppCheckMiddleware(enforceAppCheck, adminApp, firebaseDeps);

  const securityEventsBuffer: SecurityAttemptEvent[] = [];
  const blockedIpRules = new Map<string, SecurityBlockRule>();
  const failedLoginWindows = new Map<string, number[]>();
  const processedWebhookEvents = new Set<string>();
  let blocksLoadedFromDb = false;

  // Use Express req.ip (governed by TRUST_PROXY_HOPS) instead of raw spoofable CF-Connecting-IP / X-NF-Client-Connection-IP headers.
  const getRawClientIp = (req: Request): string => {
    return (req.ip || req.socket.remoteAddress || '').trim();
  };

  const computeIpHash = (rawIp: string): string => {
    const normalized = rawIp.replace(/^::ffff:/i, '') || 'unknown';
    return crypto.createHmac('sha256', runtimeConfig.quizSealKey).update(normalized).digest('hex').slice(0, 16);
  };

  const resolveRequestLocation = (req: Request, clientTimezone?: string): { location: string; timezone?: string } => {
    const city = (
      req.header('x-appengine-city') ||
      req.header('cf-ipcity') ||
      req.header('x-vercel-ip-city') ||
      req.header('x-geo-city') ||
      ''
    ).trim();
    const region = (
      req.header('x-appengine-region') ||
      req.header('x-vercel-ip-country-region') ||
      req.header('x-geo-region') ||
      ''
    ).trim();
    const country = (
      req.header('x-appengine-country') ||
      req.header('cf-ipcountry') ||
      req.header('x-vercel-ip-country') ||
      req.header('x-geo-country') ||
      ''
    ).trim();

    const safeTz =
      typeof clientTimezone === 'string' && /^[A-Za-z0-9_/+ -]{2,64}$/.test(clientTimezone.trim())
        ? clientTimezone.trim()
        : undefined;

    const geoParts = [city, region, country && country.toUpperCase() !== 'ZZ' ? country.toUpperCase() : ''].filter(Boolean);
    if (geoParts.length > 0) {
      return { location: geoParts.join(', '), timezone: safeTz };
    }

    const rawIp = getRawClientIp(req).replace(/^::ffff:/i, '');
    if (!rawIp || rawIp === '127.0.0.1' || rawIp === '::1' || rawIp === 'localhost') {
      return {
        location: safeTz ? `Local Preview (${safeTz})` : 'Local Preview',
        timezone: safeTz,
      };
    }

    return {
      location: safeTz ? `Timezone: ${safeTz}` : 'External Network (Geo header unavailable)',
      timezone: safeTz,
    };
  };

  const recordSecurityEventForRequest = (
    req: Request,
    input: Partial<SecurityAttemptEvent> & {
      threatType: SecurityThreatType;
      severity: SecurityThreatSeverity;
      indicator: string;
      actionTaken: string;
      status?: 'blocked' | 'detected' | 'resolved';
    }
  ): SecurityAttemptEvent => {
    const rawIp = getRawClientIp(req);
    const ipHash = input.ipHash || computeIpHash(rawIp);
    const ipMasked = input.ipMasked || maskIpAddress(rawIp);
    const ua = req.header('user-agent') || '';
    const platformHint = req.header('sec-ch-ua-platform') || '';
    const parsedDevice = parseDeviceInfo(ua, platformHint);
    const loc = resolveRequestLocation(req, input.timezone);
    const cleanTargetPath = sanitizeThreatSnippet(input.targetPath || req.originalUrl.split('?')[0] || '/', 160);
    const cleanEmail = input.attemptedEmail ? sanitizeThreatSnippet(input.attemptedEmail, 160) : undefined;
    const nowIso = new Date().toISOString();

    const existingRecent = securityEventsBuffer.find(
      (ev) =>
        ev.ipHash === ipHash &&
        ev.threatType === input.threatType &&
        ev.targetPath === cleanTargetPath &&
        (ev.attemptedEmail || '') === (cleanEmail || '') &&
        ev.status !== 'resolved' &&
        Date.now() - Date.parse(ev.createdAt) < 60_000
    );

    if (existingRecent) {
      existingRecent.attemptCount += 1;
      existingRecent.createdAt = nowIso;
      if (input.payloadSnippet) {
        existingRecent.payloadSnippet = sanitizeThreatSnippet(input.payloadSnippet, 180);
      }
      if (firebaseDeps?.persistSecurityEvent) {
        void firebaseDeps.persistSecurityEvent(existingRecent).catch(() => {});
      } else if (adminApp) {
        getDb()
          .collection('securityEvents')
          .doc(existingRecent.eventId)
          .set(existingRecent, { merge: true })
          .catch(() => {});
      }
      return existingRecent;
    }

    const event: SecurityAttemptEvent = {
      eventId: generateId('sec'),
      threatType: input.threatType,
      severity: input.severity,
      status: input.status ?? 'blocked',
      actionTaken: sanitizeThreatSnippet(input.actionTaken, 96),
      targetPath: cleanTargetPath,
      httpMethod: sanitizeThreatSnippet(input.httpMethod || req.method || 'GET', 12),
      ...(cleanEmail ? { attemptedEmail: cleanEmail } : {}),
      ...(input.actorUid ? { actorUid: sanitizeThreatSnippet(input.actorUid, 128) } : {}),
      ...(input.actorRole ? { actorRole: sanitizeThreatSnippet(input.actorRole, 32) } : {}),
      deviceName: sanitizeThreatSnippet(input.deviceName || parsedDevice.deviceName, 96),
      browser: sanitizeThreatSnippet(input.browser || parsedDevice.browser, 48),
      os: sanitizeThreatSnippet(input.os || parsedDevice.os, 48),
      isAutomated: input.isAutomated ?? parsedDevice.isAutomated,
      ipMasked,
      ipHash,
      location: input.location || loc.location,
      ...(loc.timezone ? { timezone: loc.timezone } : {}),
      indicator: sanitizeThreatSnippet(input.indicator, 140),
      ...(input.payloadSnippet ? { payloadSnippet: sanitizeThreatSnippet(input.payloadSnippet, 180) } : {}),
      attemptCount: 1,
      createdAt: nowIso,
    };

    securityEventsBuffer.unshift(event);
    if (securityEventsBuffer.length > 500) {
      securityEventsBuffer.length = 500;
    }

    if (firebaseDeps?.persistSecurityEvent) {
      void firebaseDeps.persistSecurityEvent(event).catch(() => {});
    } else if (adminApp) {
      getDb()
        .collection('securityEvents')
        .doc(event.eventId)
        .set(event)
        .catch(() => {});
    }
    return event;
  };

  const allowedCorsOrigins = new Set<string>(runtimeConfig.allowedOrigins);

  const isAiStudioPreviewHost = /^https:\/\/ais-(dev|pre)-[a-z0-9-]+\.[a-z0-9-]+\.run\.app$/i.test(
    (runtimeEnv.APP_URL || '').trim()
  );

  app.use((req: Request, res: Response, next: NextFunction) => {
    const isApiRequest = req.path.startsWith('/api');
    const allowPreviewIframe = !isApiRequest && (!runtimeConfig.isProduction || isAiStudioPreviewHost);
    const allowDevInlineScripts = !isApiRequest && !runtimeConfig.isProduction;

    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (!allowPreviewIframe) {
      res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    }
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    const scriptSrc = allowDevInlineScripts
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://www.youtube.com https://s.ytimg.com https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/"
      : "script-src 'self' https://www.youtube.com https://s.ytimg.com https://apis.google.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/";
    const frameAncestors = allowPreviewIframe
      ? "frame-ancestors 'self' https://aistudio.google.com https://*.google.com https://*.run.app"
      : "frame-ancestors 'self'";
    res.setHeader(
      'Content-Security-Policy',
      `default-src 'self'; ${scriptSrc}; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com data:; img-src 'self' data: blob: https:; media-src 'self' blob: https:; frame-src 'self' https://www.youtube.com https://www.youtube-nocookie.com https://*.firebaseapp.com https://accounts.google.com https://www.google.com/recaptcha/ https://recaptcha.google.com/; connect-src 'self' https://*.googleapis.com https://*.firebaseio.com https://*.firebaseapp.com https://*.firebasestorage.app https://identitytoolkit.googleapis.com https://securetoken.googleapis.com https://firestore.googleapis.com https://www.google.com/recaptcha/ wss://*.firebaseio.com; object-src 'none'; base-uri 'self'; ${frameAncestors};`
    );
    res.setHeader('Vary', 'Origin');
    res.locals.recordSecurityEvent = (
      input: Partial<SecurityAttemptEvent> & {
        threatType: SecurityThreatType;
        severity: SecurityThreatSeverity;
        indicator: string;
        actionTaken: string;
        status?: 'blocked' | 'detected' | 'resolved';
      }
    ) => recordSecurityEventForRequest(req, input);
    next();
  });

  // Strict CORS allowlist for all /api/* routes (no wildcard *, rejects untrusted origins)
  app.use('/api', (req: Request, res: Response, next: NextFunction) => {
    const rawOrigin = req.header('Origin');
    if (!rawOrigin) {
      next();
      return;
    }

    const origin = rawOrigin.trim();
    if (!allowedCorsOrigins.has(origin)) {
      recordSecurityEventForRequest(req, {
        threatType: 'suspicious_request',
        severity: 'medium',
        status: 'blocked',
        actionTaken: 'Blocked Untrusted CORS Origin (403)',
        indicator: `Rejected cross-origin request from untrusted origin: ${origin.slice(0, 100)}`,
      });
      res.status(403).json({ error: 'Origin is not allowed by CORS policy.' });
      return;
    }

    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, X-Firebase-AppCheck');
    res.setHeader('Access-Control-Max-Age', '600');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  // Active IP Block Gate & URL/Query Intrusion Detection
  app.use(async (req: Request, res: Response, next: NextFunction) => {
    if (!blocksLoadedFromDb) {
      if (firebaseDeps?.loadSecurityBlocks) {
        blocksLoadedFromDb = true;
        const rules = await firebaseDeps.loadSecurityBlocks().catch(() => []);
        rules.forEach((rule) => {
          if (rule?.ipHash && (!rule.expiresAt || Date.parse(rule.expiresAt) > Date.now())) {
            blockedIpRules.set(rule.ipHash, rule);
          }
        });
      } else if (adminApp) {
        blocksLoadedFromDb = true;
        getDb()
          .collection('securityBlocks')
          .limit(200)
          .get()
          .then((snap) => {
            snap.docs.forEach((docSnap) => {
              const rule = docSnap.data() as SecurityBlockRule;
              if (rule?.ipHash && (!rule.expiresAt || Date.parse(rule.expiresAt) > Date.now())) {
                blockedIpRules.set(rule.ipHash, rule);
              }
            });
          })
          .catch(() => {});
      }
    }

    const rawIp = getRawClientIp(req);
    const ipHash = computeIpHash(rawIp);
    const activeBlock = blockedIpRules.get(ipHash);
    if (
      activeBlock &&
      req.path !== '/api/health' &&
      !req.path.startsWith('/api/admin/security-')
    ) {
      if (!activeBlock.expiresAt || Date.parse(activeBlock.expiresAt) > Date.now()) {
        if (req.path.startsWith('/api/')) {
          recordSecurityEventForRequest(req, {
            threatType: 'suspicious_request',
            severity: 'high',
            status: 'blocked',
            actionTaken: 'Blocked by Active Network Rule (403)',
            indicator: `Blocked network attempted access (${activeBlock.reason})`,
          });
          res.status(403).json({ error: 'Access temporarily restricted due to suspicious activity.' });
          return;
        }
      } else {
        blockedIpRules.delete(ipHash);
      }
    }

    let decodedUrl = req.originalUrl || '';
    try {
      decodedUrl = decodeURIComponent(decodedUrl);
    } catch {
      recordSecurityEventForRequest(req, {
        threatType: 'suspicious_request',
        severity: 'low',
        status: 'detected',
        actionTaken: 'Flagged Malformed URL Encoding',
        indicator: 'Malformed percent-encoded characters in URL',
        payloadSnippet: req.originalUrl,
      });
    }

    const urlThreat = detectStringThreat(decodedUrl);
    if (urlThreat) {
      recordSecurityEventForRequest(req, {
        threatType: urlThreat.threatType,
        severity: urlThreat.severity,
        status: 'blocked',
        actionTaken: 'Blocked Malicious URL / Probe (403)',
        indicator: urlThreat.indicator,
        payloadSnippet: urlThreat.snippet,
      });
      res.status(403).json({ error: 'Request blocked by security policy.' });
      return;
    }

    next();
  });

  app.use('/api/quizzes', appCheckGuard, quizLimiter);
  app.use('/api/lessons', appCheckGuard, progressLimiter);
  app.use('/api/payments/checkout', appCheckGuard, checkoutLimiter);
  app.use('/api/payments/webhook/stripe', webhookLimiter);
  app.use('/api/certificates/send-email', appCheckGuard, emailLimiter);
  app.use('/api/certificates/issue', appCheckGuard, certIssueLimiter);
  app.use('/api/certificates/verify', appCheckGuard, verifyLimiter);
  app.use('/api/admin', appCheckGuard, adminLimiter);

  /**
   * Stripe & PayPal Webhook Fulfillment + Event-ID Idempotency Architecture:
   * - Stripe: Verify HMAC-SHA256 `stripe-signature` + 300s timestamp window, require valid `event.id`,
   *   claim `processedWebhookEvents/stripe_${event.id}` atomically inside a Firestore transaction
   *   before creating any payment/enrollment record, and cross-check `session.amount_total` against
   *   authoritative `courses/{courseId}.price * 100`.
   * - PayPal: Verify `PAYPAL-TRANSMISSION-SIG` via `/v1/notifications/verify-webhook-signature`,
   *   require unique `transmission_id` / `event.id` lock in `processedWebhookEvents/paypal_${event.id}`,
   *   and capture/verify order amount against authoritative `courses/{courseId}.price` on server.
   * Automated payment fulfillment remains disabled until gateway Checkout Session + webhook adapters are enabled.
   */
  app.post(
    '/api/payments/webhook/stripe',
    express.raw({ type: 'application/json' }),
    async (req: Request, res: Response) => {
      const webhookSecret = runtimeConfig.stripeWebhookSecret;
      if (!webhookSecret) {
        res.status(503).json({ error: 'Stripe webhook secret is not configured.' });
        return;
      }
      const sigHeader = req.headers['stripe-signature'];
      if (typeof sigHeader !== 'string') {
        res.status(400).json({ error: 'Missing stripe-signature header.' });
        return;
      }
      const parts: Record<string, string> = {};
      for (const segment of sigHeader.split(',')) {
        const idx = segment.indexOf('=');
        if (idx > 0) {
          parts[segment.slice(0, idx).trim()] = segment.slice(idx + 1).trim();
        }
      }
      const timestamp = parts.t;
      const signature = parts.v1;
      if (!timestamp || !signature || !/^\d+$/.test(timestamp) || !/^[0-9a-f]{64}$/i.test(signature)) {
        res.status(400).json({ error: 'Invalid stripe-signature format.' });
        return;
      }
      const tsSeconds = Number(timestamp);
      const nowSeconds = Math.floor(getNowMs() / 1000);
      if (!Number.isFinite(tsSeconds) || Math.abs(nowSeconds - tsSeconds) > 300) {
        res.status(400).json({ error: 'Stripe webhook timestamp is outside tolerance window.' });
        return;
      }
      const rawBodyStr = Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body || '');
      const signedPayload = `${timestamp}.${rawBodyStr}`;
      const expected = crypto.createHmac('sha256', webhookSecret).update(signedPayload).digest('hex');
      const sigBuf = Buffer.from(signature.toLowerCase(), 'utf8');
      const expBuf = Buffer.from(expected, 'utf8');
      if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
        recordSecurityEventForRequest(req, {
          threatType: 'webhook_tamper',
          severity: 'high',
          status: 'blocked',
          actionTaken: 'Rejected Forged Webhook Signature (400)',
          indicator: 'Stripe HMAC-SHA256 signature verification failed',
        });
        res.status(400).json({ error: 'Webhook signature verification failed.' });
        return;
      }

      let parsedEvent: { id?: unknown; type?: unknown };
      try {
        parsedEvent = JSON.parse(rawBodyStr) as { id?: unknown; type?: unknown };
      } catch {
        res.status(400).json({ error: 'Malformed webhook JSON payload.' });
        return;
      }

      const eventId = typeof parsedEvent.id === 'string' ? parsedEvent.id.trim() : '';
      if (!eventId || !ID_RE.test(eventId)) {
        res.status(400).json({ error: 'Valid Stripe event ID is required for idempotency.' });
        return;
      }

      const idempotencyKey = `stripe_${eventId}`;
      const eventType = typeof parsedEvent.type === 'string' ? parsedEvent.type.slice(0, 120) : 'unknown';

      if (firebaseDeps?.webhookIdempotencyStore) {
        try {
          const outcome = await firebaseDeps.webhookIdempotencyStore.claimEvent(idempotencyKey, {
            provider: 'stripe',
            eventId,
            eventType,
          });
          if (outcome === 'duplicate') {
            res.json({ received: true, duplicate: true, eventId, fulfillmentEnabled: false });
            return;
          }
          res.json({ received: true, duplicate: false, eventId, fulfillmentEnabled: false });
          return;
        } catch {
          res.status(503).json({ error: 'Webhook idempotency verification unavailable. Retry later.' });
          return;
        }
      }

      if (adminApp) {
        try {
          const db = getDb();
          const eventRef = db.collection('processedWebhookEvents').doc(idempotencyKey);
          const isDuplicate = await db.runTransaction(async (tx) => {
            const snap = await tx.get(eventRef);
            if (snap.exists) return true;
            tx.set(eventRef, {
              provider: 'stripe',
              eventId,
              eventType,
              receivedAt: FieldValue.serverTimestamp(),
            });
            return false;
          });
          if (isDuplicate) {
            res.json({ received: true, duplicate: true, eventId, fulfillmentEnabled: false });
            return;
          }
          res.json({ received: true, duplicate: false, eventId, fulfillmentEnabled: false });
          return;
        } catch (err) {
          if (runtimeConfig.isProduction) {
            handleAdminBackendError(res, err, 'Webhook idempotency store unavailable. Retry later.');
            return;
          }
          // Non-production local dev falls back to bounded in-memory set when Firestore IAM is unavailable
        }
      } else if (runtimeConfig.isProduction) {
        res.status(503).json({ error: 'Persistent webhook idempotency store is required in production.' });
        return;
      }

      if (processedWebhookEvents.has(idempotencyKey)) {
        res.json({ received: true, duplicate: true, eventId, fulfillmentEnabled: false });
        return;
      }
      if (processedWebhookEvents.size >= 5000) {
        const oldest = processedWebhookEvents.values().next().value;
        if (oldest) processedWebhookEvents.delete(oldest);
      }
      processedWebhookEvents.add(idempotencyKey);

      res.json({ received: true, duplicate: false, eventId, fulfillmentEnabled: false });
    }
  );

  app.use(express.json({ limit: '3mb' }));

  // Inspect JSON payloads across API routes for injection attempts
  app.use('/api', (req: AuthedRequest, res: Response, next: NextFunction) => {
    if (req.path === '/security/report' || !req.body || typeof req.body !== 'object') {
      next();
      return;
    }
    const threat = detectPayloadThreat(req.body, { allowRichFields: true });
    if (threat) {
      const maybeEmail = typeof (req.body as { email?: unknown }).email === 'string'
        ? (req.body as { email: string }).email
        : undefined;
      recordSecurityEventForRequest(req, {
        threatType: threat.threatType,
        severity: threat.severity,
        status: 'blocked',
        actionTaken: 'Blocked Injection Payload (400)',
        indicator: threat.indicator,
        payloadSnippet: threat.snippet,
        attemptedEmail: req.user?.email || maybeEmail,
        actorUid: req.user?.uid,
      });
      res.status(400).json({ error: 'Potentially unsafe input detected and blocked.' });
      return;
    }
    next();
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      ok: true,
      service: 'waxbaro-lms',
      appCheckEnforced: enforceAppCheck,
    });
  });

  const resolveSafeBaseUrl = (req: Request): string => {
    const envUrl = process.env.APP_URL?.trim();
    if (envUrl) {
      try {
        const parsed = new URL(envUrl);
        if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
          return parsed.origin;
        }
      } catch {
        // Fallback below
      }
    }
    const rawHost = req.get('host') || 'localhost:3000';
    const safeHost = /^[a-zA-Z0-9.-]+(:\d{1,5})?$/.test(rawHost) ? rawHost : 'localhost:3000';
    const proto = req.protocol === 'https' ? 'https' : 'http';
    return `${proto}://${safeHost}`;
  };

  const escapeXml = (val: string) =>
    val
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');

  app.get('/robots.txt', (req: Request, res: Response) => {
    const baseUrl = resolveSafeBaseUrl(req);
    res.type('text/plain').send(
      `User-agent: *\nAllow: /\nDisallow: /student\nDisallow: /instructor\nDisallow: /admin\nDisallow: /learn/\n\nSitemap: ${baseUrl}/sitemap.xml\n`
    );
  });

  app.get('/sitemap.xml', (req: Request, res: Response) => {
    const baseUrl = resolveSafeBaseUrl(req);
    const publicRoutes = [
      { path: '/', priority: '1.0', freq: 'daily' },
      { path: '/about', priority: '0.8', freq: 'monthly' },
      { path: '/courses', priority: '0.9', freq: 'daily' },
      { path: '/categories', priority: '0.7', freq: 'weekly' },
      { path: '/instructors', priority: '0.8', freq: 'weekly' },
      { path: '/blog', priority: '0.9', freq: 'daily' },
      { path: '/contact', priority: '0.7', freq: 'monthly' },
      { path: '/faq', priority: '0.6', freq: 'monthly' },
      { path: '/teach', priority: '0.7', freq: 'monthly' },
      { path: '/verify', priority: '0.6', freq: 'monthly' },
    ];
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${publicRoutes
      .map(
        (r) =>
          `  <url><loc>${escapeXml(`${baseUrl}${r.path}`)}</loc><changefreq>${r.freq}</changefreq><priority>${r.priority}</priority></url>`
      )
      .join('\n')}\n</urlset>\n`;
    res.type('application/xml').send(xml);
  });

  // =========================================================
  // Task 3: Quiz Sealing (Custom Claim + Course Ownership)
  // =========================================================
  app.post(
    '/api/quizzes/seal',
    requireFirebaseAuth,
    requireInstructorOrAdminClaim,
    async (req: AuthedRequest, res: Response) => {
      const { courseId, quizId, questionId, correctAnswer, points } = req.body ?? {};
      if (
        typeof courseId !== 'string' ||
        !ID_RE.test(courseId.trim()) ||
        typeof quizId !== 'string' ||
        !ID_RE.test(quizId.trim()) ||
        typeof questionId !== 'string' ||
        !ID_RE.test(questionId.trim()) ||
        typeof correctAnswer !== 'string' ||
        correctAnswer.trim().length > 1000
      ) {
        res.status(400).json({ error: 'Valid courseId, quizId, questionId, and correctAnswer are required.' });
        return;
      }
      if (points !== undefined && (typeof points !== 'number' || !Number.isInteger(points) || points < 1 || points > 100)) {
        res.status(400).json({ error: 'points must be an integer between 1 and 100.' });
        return;
      }

      if (!adminApp) {
        res.status(503).json({ error: 'Firebase project is not configured.' });
        return;
      }

      const cleanCourseId = courseId.trim();
      const cleanQuizId = quizId.trim();
      const uid = req.user!.uid;

      try {
        const db = getDb();
        const courseSnap = await db.collection('courses').doc(cleanCourseId).get();
        if (!courseSnap.exists) {
          res.status(404).json({ error: 'Course not found.' });
          return;
        }
        const courseData = courseSnap.data() as { instructorId?: string };
        if (!isAdminClaim(req.user) && courseData.instructorId !== uid) {
          res.status(403).json({ error: 'You do not own this course.' });
          return;
        }

        const quizSnap = await db.collection('courses').doc(cleanCourseId).collection('quizzes').doc(cleanQuizId).get();
        if (!quizSnap.exists) {
          res.status(404).json({ error: 'Quiz not found in this course.' });
          return;
        }
        const quizData = quizSnap.data() as { courseId?: string };
        if (quizData.courseId && quizData.courseId !== cleanCourseId) {
          res.status(403).json({ error: 'Quiz does not belong to this course.' });
          return;
        }

        const numericPoints = typeof points === 'number' ? points : 10;
        const sealedKey = sealAnswerPayload(
          {
            questionId: questionId.trim(),
            correctAnswer: correctAnswer.trim(),
            points: numericPoints,
          },
          runtimeConfig.quizSealKey
        );
        res.json({ sealedKey });
      } catch (err) {
        handleAdminBackendError(res, err, 'Failed to verify course ownership for quiz sealing.');
      }
    }
  );

  // =========================================================
  // Task 1: Server-Side Authoritative Quiz Grading
  // =========================================================
  app.post('/api/quizzes/grade', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { courseId, quizId, answers } = req.body ?? {};
    if (
      typeof courseId !== 'string' ||
      !ID_RE.test(courseId.trim()) ||
      typeof quizId !== 'string' ||
      !ID_RE.test(quizId.trim()) ||
      typeof answers !== 'object' ||
      answers === null ||
      Array.isArray(answers)
    ) {
      res.status(400).json({ error: 'Valid courseId, quizId, and answers object are required.' });
      return;
    }

    const answerEntries = Object.entries(answers as Record<string, unknown>);
    if (answerEntries.length > 200) {
      res.status(400).json({ error: 'Too many answer entries provided.' });
      return;
    }
    for (const [key, value] of answerEntries) {
      if (key === '__proto__' || key === 'constructor' || key === 'prototype') {
        res.status(400).json({ error: 'Invalid answer key.' });
        return;
      }
      const isValidScalar = typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean';
      const isValidStringArray =
        Array.isArray(value) && value.length <= 20 && value.every((item) => typeof item === 'string');
      if (value !== undefined && !isValidScalar && !isValidStringArray) {
        res.status(400).json({ error: 'Invalid answer value format.' });
        return;
      }
    }

    if (!adminApp) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    const cleanCourseId = courseId.trim();
    const cleanQuizId = quizId.trim();
    const uid = req.user!.uid;

    try {
      const db = getDb();
      const courseRef = db.collection('courses').doc(cleanCourseId);
      const quizRef = courseRef.collection('quizzes').doc(cleanQuizId);

      const [courseSnap, quizSnap, enrollmentSnap] = await Promise.all([
        courseRef.get(),
        quizRef.get(),
        db.collection('enrollments').doc(`${uid}_${cleanCourseId}`).get(),
      ]);

      if (!courseSnap.exists) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }
      if (!quizSnap.exists) {
        res.status(404).json({ error: 'Quiz not found.' });
        return;
      }

      const courseData = courseSnap.data() as { instructorId?: string; title?: string };
      const quizData = quizSnap.data() as {
        title?: string;
        passingScore?: number;
        maxAttempts?: number;
      };

      const isCourseStaff = isAdminClaim(req.user) || courseData.instructorId === uid;
      const enrollmentStatus = enrollmentSnap.exists
        ? (enrollmentSnap.data() as { status?: string }).status
        : undefined;
      const isEnrolledStudent = enrollmentStatus === 'active' || enrollmentStatus === 'completed';

      if (!isCourseStaff && !isEnrolledStudent) {
        res.status(403).json({ error: 'Course enrollment is required to submit this quiz.' });
        return;
      }

      const maxAttempts = typeof quizData.maxAttempts === 'number' ? quizData.maxAttempts : 50;
      const attemptsSnap = await db
        .collection('quizAttempts')
        .where('studentId', '==', uid)
        .where('quizId', '==', cleanQuizId)
        .get();

      if (!isCourseStaff && attemptsSnap.size >= maxAttempts) {
        res.status(403).json({ error: 'Maximum quiz attempts reached.' });
        return;
      }

      const [questionsSnap, answerKeysSnap] = await Promise.all([
        quizRef.collection('questions').get(),
        quizRef.collection('answerKeys').get(),
      ]);

      const answerKeyMap = new Map<string, string>();
      for (const akDoc of answerKeysSnap.docs) {
        const ak = akDoc.data() as { questionId?: string; correctAnswer?: string };
        if (typeof ak.correctAnswer === 'string') {
          answerKeyMap.set(ak.questionId || akDoc.id, ak.correctAnswer);
        }
      }

      let totalPoints = 0;
      let earnedPoints = 0;
      const breakdown: Array<{ questionId: string; correct: boolean; pointsEarned: number; pointsPossible: number }> = [];

      for (const qDoc of questionsSnap.docs) {
        const q = qDoc.data() as {
          questionId?: string;
          questionType?: string;
          points?: number;
          sealedKey?: string;
        };
        const qId = q.questionId || qDoc.id;
        let expectedAnswer = answerKeyMap.get(qId);
        let possible = typeof q.points === 'number' && q.points >= 1 && q.points <= 100 ? q.points : 10;

        if (expectedAnswer === undefined && typeof q.sealedKey === 'string') {
          const unsealed = unsealAnswerPayload(q.sealedKey, runtimeConfig.quizSealKey);
          if (unsealed && unsealed.questionId === qId) {
            expectedAnswer = unsealed.correctAnswer;
            possible = unsealed.points;
          }
        }

        if (expectedAnswer === undefined) {
          res.status(422).json({
            error: 'Quiz answer key is unavailable on the server. Ask the instructor to re-save the question.',
          });
          return;
        }

        totalPoints += possible;
        const submitted = Object.prototype.hasOwnProperty.call(answers, qId)
          ? (answers as Record<string, unknown>)[qId]
          : undefined;

        let isCorrect = false;
        if (q.questionType === 'multiple_answers') {
          const expectedList = expectedAnswer
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean)
            .sort()
            .join('||');
          isCorrect = normalizeAnswer(submitted) === expectedList;
        } else {
          isCorrect = normalizeAnswer(submitted) === normalizeAnswer(expectedAnswer);
        }

        const pointsEarned = isCorrect ? possible : 0;
        earnedPoints += pointsEarned;
        breakdown.push({
          questionId: qId,
          correct: isCorrect,
          pointsEarned,
          pointsPossible: possible,
        });
      }

      const score = totalPoints > 0 ? Math.round((earnedPoints / totalPoints) * 100) : 0;
      const threshold = typeof quizData.passingScore === 'number' ? quizData.passingScore : 70;
      const passed = score >= threshold;
      const status: 'passed' | 'failed' = passed ? 'passed' : 'failed';

      const attemptId = generateId('attempt');
      const notifId = generateId('notif');
      const attemptDoc: Record<string, unknown> = {
        attemptId,
        quizId: cleanQuizId,
        courseId: cleanCourseId,
        studentId: uid,
        score,
        status,
        submittedAt: FieldValue.serverTimestamp(),
      };
      if (courseData.instructorId) {
        attemptDoc.instructorId = courseData.instructorId;
      }

      const batch = db.batch();
      batch.set(db.collection('quizAttempts').doc(attemptId), attemptDoc);
      batch.set(db.collection('notifications').doc(notifId), {
        notificationId: notifId,
        userId: uid,
        courseId: cleanCourseId,
        title: `Quiz Graded: ${(quizData.title || 'Course Quiz').slice(0, 100)}`,
        message: `You scored ${score}% (${passed ? 'Passed' : 'Not Passed'}).`,
        isRead: false,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      res.json({
        score,
        earnedPoints,
        totalPoints,
        passed,
        status,
        breakdown,
        attempt: {
          attemptId,
          quizId: cleanQuizId,
          courseId: cleanCourseId,
          ...(courseData.instructorId ? { instructorId: courseData.instructorId } : {}),
          studentId: uid,
          score,
          status,
          submittedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to grade quiz on server.');
    }
  });

  app.get('/api/payments/providers', (_req: Request, res: Response) => {
    res.json({
      stripe: {
        label: 'Stripe Card Checkout (Disabled until full integration)',
        configured: false,
        automatedCheckoutEnabled: false,
      },
      paypal: {
        label: 'PayPal Express (Disabled until full integration)',
        configured: false,
        automatedCheckoutEnabled: false,
      },
      mobileMoney: {
        label: 'Somali Mobile Money (EVC Plus / Zaad / Sahal)',
        gatewayConfigured: false,
        manualVerificationSupported: true,
        verificationMode: 'pending_verification',
      },
    });
  });

  app.post('/api/payments/checkout', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { provider, courseId } = req.body ?? {};
    const validProviders = new Set(['stripe', 'paypal', 'evc_plus', 'zaad', 'sahal']);
    if (
      typeof provider !== 'string' ||
      !validProviders.has(provider) ||
      typeof courseId !== 'string' ||
      !ID_RE.test(courseId.trim())
    ) {
      res.status(400).json({ error: 'Valid provider and courseId are required.' });
      return;
    }

    if (provider === 'stripe' || provider === 'paypal') {
      res.status(503).json({
        configured: false,
        automatedCheckoutEnabled: false,
        error:
          'Automated card and PayPal checkout is disabled until full gateway session and verified webhook fulfillment are implemented. Please use Somali Mobile Money manual verification.',
      });
      return;
    }

    if (!adminApp) {
      res.status(503).json({
        configured: false,
        manualVerificationRequired: true,
        error: 'Submit your mobile money transaction reference for administrator verification.',
      });
      return;
    }

    const cleanCourseId = courseId.trim();
    try {
      const courseSnap = await getDb().collection('courses').doc(cleanCourseId).get();
      if (!courseSnap.exists) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }
      const courseData = courseSnap.data() as { price?: number; status?: string };
      if (courseData.status !== 'published') {
        res.status(403).json({ error: 'Payments are only allowed for published courses.' });
        return;
      }
      const authoritativeAmount = Number(courseData.price ?? 0);
      res.json({
        configured: false,
        manualVerificationRequired: true,
        status: 'pending_verification',
        provider,
        courseId: cleanCourseId,
        amount: authoritativeAmount,
        message: 'Manual payment verification required. Automatic enrollment is disabled.',
      });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to resolve authoritative course price.');
    }
  });

  // =========================================================
  // Task 2: Authoritative Lesson Progress & Certificate Issuance
  // =========================================================
  app.post('/api/lessons/progress', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { courseId, lessonId, lastPosition, watchedPercent, completedRequested } = req.body ?? {};
    if (
      typeof courseId !== 'string' ||
      !ID_RE.test(courseId.trim()) ||
      typeof lessonId !== 'string' ||
      !ID_RE.test(lessonId.trim()) ||
      typeof lastPosition !== 'number' ||
      !Number.isFinite(lastPosition) ||
      lastPosition < 0 ||
      lastPosition > 86400 ||
      (watchedPercent !== undefined &&
        (typeof watchedPercent !== 'number' || !Number.isFinite(watchedPercent) || watchedPercent < 0 || watchedPercent > 100))
    ) {
      res.status(400).json({ error: 'Valid courseId, lessonId, lastPosition, and watchedPercent are required.' });
      return;
    }

    if (!adminApp && !firebaseDeps?.lessonProgressDeps) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    const cleanCourseId = courseId.trim();
    const cleanLessonId = lessonId.trim();
    const uid = req.user!.uid;
    const progressId = `${uid}_${cleanLessonId}`;

    try {
      let enrollmentAllowed = false;
      let courseInstructorId: string | undefined;
      let lessonMeta: { completionRule?: 'manual' | 'watch_80'; durationSeconds?: number; title?: string } | null = null;
      let existingProgress: LessonProgressRecordInput | null = null;

      if (firebaseDeps?.lessonProgressDeps) {
        const access = await firebaseDeps.lessonProgressDeps.isEnrolledOrStaff(uid, cleanCourseId);
        enrollmentAllowed = access.allowed;
        courseInstructorId = access.instructorId;
        if (!enrollmentAllowed) {
          res.status(403).json({ error: 'Active course enrollment is required to record lesson progress.' });
          return;
        }
        lessonMeta = await firebaseDeps.lessonProgressDeps.getLesson(cleanCourseId, cleanLessonId);
        if (!lessonMeta) {
          res.status(404).json({ error: 'Lesson not found.' });
          return;
        }
        existingProgress = await firebaseDeps.lessonProgressDeps.getProgress(progressId);
      } else if (adminApp) {
        const db = getDb();
        const courseRef = db.collection('courses').doc(cleanCourseId);
        const progressRef = db.collection('lessonProgress').doc(progressId);
        const nowMsTx = getNowMs();
        const txResult = await db.runTransaction(async (tx) => {
          const [courseSnap, enrollmentSnap, lessonSnap, progressSnap] = await Promise.all([
            tx.get(courseRef),
            tx.get(db.collection('enrollments').doc(`${uid}_${cleanCourseId}`)),
            tx.get(courseRef.collection('lessons').doc(cleanLessonId)),
            tx.get(progressRef),
          ]);
          if (!courseSnap.exists) return { status: 404, error: 'Course not found.' } as const;
          const courseData = courseSnap.data() as { instructorId?: string };
          const instId = courseData.instructorId;
          const enrollStatus = enrollmentSnap.exists ? (enrollmentSnap.data() as { status?: string }).status : undefined;
          const allowed =
            enrollStatus === 'active' ||
            enrollStatus === 'completed' ||
            instId === uid ||
            isAdminClaim(req.user);
          if (!allowed) {
            return { status: 403, error: 'Active course enrollment is required to record lesson progress.' } as const;
          }
          if (!lessonSnap.exists) return { status: 404, error: 'Lesson not found.' } as const;
          const meta = lessonSnap.data() as {
            completionRule?: 'manual' | 'watch_80';
            durationSeconds?: number;
            title?: string;
          };
          let prev: LessonProgressRecordInput | null = null;
          if (progressSnap.exists) {
            const p = progressSnap.data() as {
              completed?: boolean;
              lastPosition?: number;
              watchedPercent?: number;
              watchedSeconds?: number;
              sessionStartedAtMs?: number;
              lastHeartbeatAtMs?: number;
              updatedAt?: unknown;
            };
            const updatedAtMs = p.updatedAt ? Date.parse(toIsoDate(p.updatedAt)) : 0;
            prev = {
              progressId,
              studentId: uid,
              courseId: cleanCourseId,
              lessonId: cleanLessonId,
              instructorId: instId,
              completed: Boolean(p.completed),
              lastPosition: Number(p.lastPosition || 0),
              watchedPercent: Number(p.watchedPercent || 0),
              watchedSeconds: typeof p.watchedSeconds === 'number' && Number.isFinite(p.watchedSeconds) ? Math.max(0, p.watchedSeconds) : 0,
              sessionStartedAtMs: typeof p.sessionStartedAtMs === 'number' && Number.isFinite(p.sessionStartedAtMs) ? p.sessionStartedAtMs : (Number.isNaN(updatedAtMs) ? 0 : updatedAtMs),
              lastHeartbeatAtMs: typeof p.lastHeartbeatAtMs === 'number' && Number.isFinite(p.lastHeartbeatAtMs) ? p.lastHeartbeatAtMs : (Number.isNaN(updatedAtMs) ? 0 : updatedAtMs),
              updatedAtMs: Number.isNaN(updatedAtMs) ? 0 : updatedAtMs,
            };
          }

          if (meta.completionRule === 'watch_80') {
            const rawDur = meta.durationSeconds;
            if (typeof rawDur !== 'number' || !Number.isFinite(rawDur) || rawDur < 1) {
              return {
                status: 422,
                error: 'Lesson duration is missing or invalid; watch_80 completion cannot be verified.',
              } as const;
            }
            const safePos = Math.min(rawDur, Math.max(0, Number(lastPosition)));
            let nextWatchedSeconds = prev?.watchedSeconds ?? 0;
            let sessionStartedAtMs = prev?.sessionStartedAtMs || nowMsTx;
            if (!prev) {
              // New session always starts at 0 server-verified watched seconds
              nextWatchedSeconds = 0;
              sessionStartedAtMs = nowMsTx;
            } else if (!prev.completed) {
              const lastHb = prev.lastHeartbeatAtMs ?? prev.updatedAtMs;
              const elapsedSec = lastHb > 0 && nowMsTx > lastHb ? (nowMsTx - lastHb) / 1000 : 0;
              const maxClockCreditSec = Math.min(MAX_HEARTBEAT_CREDIT_SECONDS, elapsedSec * MAX_PLAYBACK_RATE);
              const positionDelta = safePos - Math.max(0, prev.lastPosition);
              const earnedSec = positionDelta > 0 ? Math.min(positionDelta, maxClockCreditSec) : 0;
              nextWatchedSeconds = Math.min(rawDur, nextWatchedSeconds + earnedSec);
            }
            const computedPct = Math.min(100, Math.floor((nextWatchedSeconds / rawDur) * 100));
            const meetsThreshold =
              nextWatchedSeconds >= rawDur * 0.8 &&
              safePos >= Math.floor(rawDur * 0.7);
            const finalCompleted = Boolean(prev?.completed) || meetsThreshold;

            if (completedRequested === true && !finalCompleted) {
              return {
                status: 403,
                error: 'Watch at least 80% of this video lesson before marking it complete.',
                watchedPercent: computedPct,
              } as const;
            }

            const record: LessonProgressRecordInput = {
              progressId,
              studentId: uid,
              courseId: cleanCourseId,
              lessonId: cleanLessonId,
              ...(instId ? { instructorId: instId } : {}),
              completed: finalCompleted,
              lastPosition: Math.round(safePos * 100) / 100,
              watchedPercent: computedPct,
              watchedSeconds: Math.round(nextWatchedSeconds * 1000) / 1000,
              sessionStartedAtMs,
              lastHeartbeatAtMs: nowMsTx,
              updatedAtMs: nowMsTx,
            };
            tx.set(progressRef, {
              ...record,
              updatedAt: FieldValue.serverTimestamp(),
            });
            return { status: 200, record } as const;
          }

          // Manual completion lesson
          const safeDur = typeof meta.durationSeconds === 'number' && Number.isFinite(meta.durationSeconds) && meta.durationSeconds > 0 ? meta.durationSeconds : 0;
          const safeManualPos = safeDur > 0 ? Math.min(safeDur, Math.max(0, Math.round(lastPosition))) : Math.max(0, Math.round(lastPosition));
          const finalManualCompleted =
            typeof completedRequested === 'boolean'
              ? completedRequested
              : Boolean(prev?.completed);
          const manualPct = finalManualCompleted ? 100 : (prev?.watchedPercent ?? 0);
          const manualRecord: LessonProgressRecordInput = {
            progressId,
            studentId: uid,
            courseId: cleanCourseId,
            lessonId: cleanLessonId,
            ...(instId ? { instructorId: instId } : {}),
            completed: finalManualCompleted,
            lastPosition: safeManualPos,
            watchedPercent: manualPct,
            sessionStartedAtMs: prev?.sessionStartedAtMs || nowMsTx,
            lastHeartbeatAtMs: nowMsTx,
            updatedAtMs: nowMsTx,
          };
          tx.set(progressRef, {
            ...manualRecord,
            updatedAt: FieldValue.serverTimestamp(),
          });
          return { status: 200, record: manualRecord } as const;
        });

        if (txResult.status !== 200) {
          res.status(txResult.status).json({
            error: txResult.error,
            ...('watchedPercent' in txResult ? { watchedPercent: txResult.watchedPercent } : {}),
          });
          return;
        }
        res.json({
          ok: true,
          progress: {
            ...txResult.record,
            updatedAt: new Date(txResult.record.updatedAtMs).toISOString(),
          },
        });
        return;
      }

      // Injectable lessonProgressDeps path (used by isolated security tests)
      const isWatch80 = lessonMeta?.completionRule === 'watch_80';
      const nowMs = getNowMs();

      if (isWatch80) {
        const rawDur = lessonMeta?.durationSeconds;
        if (typeof rawDur !== 'number' || !Number.isFinite(rawDur) || rawDur < 1) {
          res.status(422).json({
            error: 'Lesson duration is missing or invalid; watch_80 completion cannot be verified.',
          });
          return;
        }

        const safeLastPosition = Math.min(rawDur, Math.max(0, Number(lastPosition)));
        let nextWatchedSeconds =
          typeof existingProgress?.watchedSeconds === 'number' && Number.isFinite(existingProgress.watchedSeconds)
            ? Math.max(0, existingProgress.watchedSeconds)
            : 0;
        let sessionStartedAtMs = existingProgress?.sessionStartedAtMs || nowMs;

        if (!existingProgress) {
          nextWatchedSeconds = 0;
          sessionStartedAtMs = nowMs;
        } else if (!existingProgress.completed) {
          const lastHb = existingProgress.lastHeartbeatAtMs ?? existingProgress.updatedAtMs;
          const elapsedSec = lastHb > 0 && nowMs > lastHb ? (nowMs - lastHb) / 1000 : 0;
          const maxClockCreditSec = Math.min(MAX_HEARTBEAT_CREDIT_SECONDS, elapsedSec * MAX_PLAYBACK_RATE);
          const positionDelta = safeLastPosition - Math.max(0, existingProgress.lastPosition);
          const earnedSec = positionDelta > 0 ? Math.min(positionDelta, maxClockCreditSec) : 0;
          nextWatchedSeconds = Math.min(rawDur, nextWatchedSeconds + earnedSec);
        }

        const trustedWatchedPercent = Math.min(100, Math.floor((nextWatchedSeconds / rawDur) * 100));
        const alreadyCompleted = Boolean(existingProgress?.completed);
        const meetsWatch80Threshold =
          nextWatchedSeconds >= rawDur * 0.8 &&
          safeLastPosition >= Math.floor(rawDur * 0.7);
        const finalCompleted = alreadyCompleted || meetsWatch80Threshold;

        if (completedRequested === true && !finalCompleted) {
          res.status(403).json({
            error: 'Watch at least 80% of this video lesson before marking it complete.',
            watchedPercent: trustedWatchedPercent,
          });
          return;
        }

        const record: LessonProgressRecordInput = {
          progressId,
          studentId: uid,
          courseId: cleanCourseId,
          lessonId: cleanLessonId,
          ...(courseInstructorId ? { instructorId: courseInstructorId } : {}),
          completed: finalCompleted,
          lastPosition: Math.round(safeLastPosition * 100) / 100,
          watchedPercent: trustedWatchedPercent,
          watchedSeconds: Math.round(nextWatchedSeconds * 1000) / 1000,
          sessionStartedAtMs,
          lastHeartbeatAtMs: nowMs,
          updatedAtMs: nowMs,
        };

        await firebaseDeps!.lessonProgressDeps!.saveProgress(record);
        res.json({
          ok: true,
          progress: {
            ...record,
            updatedAt: new Date(nowMs).toISOString(),
          },
        });
        return;
      }

      const safeDur = typeof lessonMeta?.durationSeconds === 'number' && Number.isFinite(lessonMeta.durationSeconds) && lessonMeta.durationSeconds > 0 ? lessonMeta.durationSeconds : 0;
      const safeLastPosition = safeDur > 0 ? Math.min(safeDur, Math.max(0, Math.round(lastPosition))) : Math.max(0, Math.round(lastPosition));
      const finalManualCompleted =
        typeof completedRequested === 'boolean'
          ? completedRequested
          : Boolean(existingProgress?.completed);

      const manualRecord: LessonProgressRecordInput = {
        progressId,
        studentId: uid,
        courseId: cleanCourseId,
        lessonId: cleanLessonId,
        ...(courseInstructorId ? { instructorId: courseInstructorId } : {}),
        completed: finalManualCompleted,
        lastPosition: safeLastPosition,
        watchedPercent: finalManualCompleted ? 100 : (existingProgress?.watchedPercent ?? 0),
        sessionStartedAtMs: existingProgress?.sessionStartedAtMs || nowMs,
        lastHeartbeatAtMs: nowMs,
        updatedAtMs: nowMs,
      };

      await firebaseDeps!.lessonProgressDeps!.saveProgress(manualRecord);
      res.json({
        ok: true,
        progress: {
          ...manualRecord,
          updatedAt: new Date(nowMs).toISOString(),
        },
      });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to save verified lesson progress.');
    }
  });

  app.post('/api/submissions/upload', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { courseId, assignmentId, fileName, contentType, dataBase64, notes } = req.body ?? {};
    if (typeof courseId !== 'string' || !ID_RE.test(courseId.trim())) {
      res.status(400).json({ error: 'Valid courseId is required.' });
      return;
    }
    if (typeof assignmentId !== 'string' || !ID_RE.test(assignmentId.trim())) {
      res.status(400).json({ error: 'Valid assignmentId is required.' });
      return;
    }
    const normalizedType =
      typeof contentType === 'string' ? contentType.split(';')[0].trim().toLowerCase() : '';
    if (!ALLOWED_SUBMISSION_CONTENT_TYPES.has(normalizedType)) {
      res.status(400).json({ error: 'Only PDF, DOCX, TXT, and ZIP files are permitted.' });
      return;
    }
    if (typeof dataBase64 !== 'string') {
      res.status(400).json({ error: 'File content is required.' });
      return;
    }
    const cleanBase64 = dataBase64.replace(/\s+/g, '');
    const maxBase64Len = Math.ceil(MAX_FIRESTORE_SUBMISSION_BYTES / 3) * 4 + 4;
    if (
      cleanBase64.length === 0 ||
      cleanBase64.length > maxBase64Len ||
      cleanBase64.length % 4 !== 0 ||
      !STRICT_BASE64_RE.test(cleanBase64)
    ) {
      res.status(400).json({ error: 'Invalid or oversized file encoding (max 500 KB).' });
      return;
    }
    const decoded = Buffer.from(cleanBase64, 'base64');
    if (decoded.length <= 0 || decoded.length > MAX_FIRESTORE_SUBMISSION_BYTES) {
      res.status(400).json({ error: 'Submission file must be between 1 byte and 500 KB.' });
      return;
    }
    const cleanNotes =
      typeof notes === 'string' ? notes.trim().slice(0, 2000) : '';
    if (typeof notes === 'string' && notes.trim().length > 2000) {
      res.status(400).json({ error: 'Notes cannot exceed 2000 characters.' });
      return;
    }

    if (!adminApp && !firebaseDeps?.submissionFileDeps) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    const cleanCourseId = courseId.trim();
    const cleanAssignmentId = assignmentId.trim();
    const uid = req.user!.uid;
    const isAdmin = isAdminClaim(req.user);
    const safeBaseName = sanitizeSubmissionFileName(fileName);
    const nowMs = getNowMs();
    const nowIso = new Date(nowMs).toISOString();

    try {
      let courseExists = false;
      let assignmentExists = false;
      let instructorId: string | null = null;
      let allowed = false;
      let studentName = (req.user!.name || req.user!.email || 'Student').trim().slice(0, 120);

      if (firebaseDeps?.submissionFileDeps) {
        const meta = await firebaseDeps.submissionFileDeps.getAssignmentMeta(cleanCourseId, cleanAssignmentId);
        courseExists = meta.courseExists;
        assignmentExists = meta.assignmentExists;
        instructorId = meta.instructorId;
        if (courseExists && assignmentExists) {
          allowed = await firebaseDeps.submissionFileDeps.isEnrolledOrStaff(uid, cleanCourseId, instructorId, isAdmin);
        }
      } else if (adminApp) {
        const db = getDb();
        const courseRef = db.collection('courses').doc(cleanCourseId);
        const [courseSnap, assignmentSnap, enrollmentSnap, userSnap] = await Promise.all([
          courseRef.get(),
          courseRef.collection('assignments').doc(cleanAssignmentId).get(),
          db.collection('enrollments').doc(`${uid}_${cleanCourseId}`).get(),
          db.collection('users').doc(uid).get(),
        ]);
        courseExists = courseSnap.exists;
        assignmentExists = assignmentSnap.exists;
        if (courseSnap.exists) {
          const courseData = courseSnap.data() as { instructorId?: string };
          instructorId = typeof courseData.instructorId === 'string' && courseData.instructorId.trim()
            ? courseData.instructorId.trim()
            : null;
        }
        const enrollStatus = enrollmentSnap.exists
          ? (enrollmentSnap.data() as { status?: string }).status
          : null;
        allowed =
          isAdmin ||
          (Boolean(instructorId) && instructorId === uid) ||
          enrollStatus === 'active' ||
          enrollStatus === 'completed';
        if (userSnap.exists) {
          const userData = userSnap.data() as { fullName?: string };
          if (userData.fullName?.trim()) {
            studentName = userData.fullName.trim().slice(0, 120);
          }
        }
      }

      if (!courseExists) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }
      if (!assignmentExists) {
        res.status(404).json({ error: 'Assignment not found.' });
        return;
      }
      if (!allowed) {
        res.status(403).json({ error: 'Active course enrollment is required to submit this assignment.' });
        return;
      }

      const submissionId = `sub_${crypto.randomBytes(10).toString('hex')}`;
      const filePath = `submissions/${cleanCourseId}/${cleanAssignmentId}/${uid}/${nowMs}_${safeBaseName}`;
      if (
        !isValidSubmissionFilePath(filePath, {
          courseId: cleanCourseId,
          assignmentId: cleanAssignmentId,
          studentId: uid,
        })
      ) {
        res.status(400).json({ error: 'Generated submission file path is invalid.' });
        return;
      }

      const responseSubmission: {
        submissionId: string;
        assignmentId: string;
        courseId: string;
        studentId: string;
        instructorId?: string;
        studentName: string;
        filePath: string;
        notes?: string;
        status: 'submitted';
        submittedAt: string;
      } = {
        submissionId,
        assignmentId: cleanAssignmentId,
        courseId: cleanCourseId,
        studentId: uid,
        studentName,
        filePath,
        status: 'submitted',
        submittedAt: nowIso,
      };
      if (instructorId) responseSubmission.instructorId = instructorId;
      if (cleanNotes) responseSubmission.notes = cleanNotes;

      if (firebaseDeps?.submissionFileDeps) {
        await firebaseDeps.submissionFileDeps.saveSubmissionFile({
          submissionFile: {
            submissionId,
            courseId: cleanCourseId,
            assignmentId: cleanAssignmentId,
            studentId: uid,
            instructorId,
            fileName: safeBaseName,
            filePath,
            contentType: normalizedType,
            size: decoded.length,
            dataBase64: cleanBase64,
            uploadedAt: nowIso,
          },
          submission: responseSubmission,
        });
      } else if (adminApp) {
        const db = getDb();
        const batch = db.batch();
        const subDoc: Record<string, unknown> = {
          submissionId,
          assignmentId: cleanAssignmentId,
          courseId: cleanCourseId,
          studentId: uid,
          studentName,
          filePath,
          status: 'submitted',
          submittedAt: FieldValue.serverTimestamp(),
        };
        if (instructorId) subDoc.instructorId = instructorId;
        if (cleanNotes) subDoc.notes = cleanNotes;

        batch.set(db.collection('submissionFiles').doc(submissionId), {
          submissionId,
          courseId: cleanCourseId,
          assignmentId: cleanAssignmentId,
          studentId: uid,
          instructorId,
          fileName: safeBaseName,
          filePath,
          contentType: normalizedType,
          size: decoded.length,
          dataBase64: cleanBase64,
          uploadedAt: FieldValue.serverTimestamp(),
        });
        batch.set(db.collection('submissions').doc(submissionId), subDoc);
        await batch.commit();
      }

      res.status(201).json({ submission: responseSubmission });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to upload assignment submission.');
    }
  });

  app.get('/api/submissions/files/:submissionId', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const rawId = typeof req.params.submissionId === 'string' ? req.params.submissionId.trim() : '';
    if (!ID_RE.test(rawId)) {
      res.status(400).json({ error: 'Valid submissionId is required.' });
      return;
    }
    if (!adminApp && !firebaseDeps?.submissionFileDeps) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    const uid = req.user!.uid;
    const isAdmin = isAdminClaim(req.user);

    try {
      let fileRecord: {
        submissionId: string;
        courseId: string;
        assignmentId: string;
        studentId: string;
        instructorId: string | null;
        fileName: string;
        filePath: string;
        contentType: string;
        size: number;
        dataBase64: string;
      } | null = null;

      if (firebaseDeps?.submissionFileDeps) {
        fileRecord = await firebaseDeps.submissionFileDeps.getSubmissionFileById(rawId);
      } else if (adminApp) {
        const snap = await getDb().collection('submissionFiles').doc(rawId).get();
        if (snap.exists) {
          const d = snap.data() as Partial<{
            submissionId: string;
            courseId: string;
            assignmentId: string;
            studentId: string;
            instructorId: string | null;
            fileName: string;
            filePath: string;
            contentType: string;
            size: number;
            dataBase64: string;
          }>;
          fileRecord = {
            submissionId: typeof d.submissionId === 'string' ? d.submissionId : snap.id,
            courseId: typeof d.courseId === 'string' ? d.courseId : '',
            assignmentId: typeof d.assignmentId === 'string' ? d.assignmentId : '',
            studentId: typeof d.studentId === 'string' ? d.studentId : '',
            instructorId: typeof d.instructorId === 'string' && d.instructorId.trim() ? d.instructorId.trim() : null,
            fileName: typeof d.fileName === 'string' ? d.fileName : 'submission',
            filePath: typeof d.filePath === 'string' ? d.filePath : '',
            contentType: typeof d.contentType === 'string' ? d.contentType : 'application/octet-stream',
            size: typeof d.size === 'number' ? d.size : 0,
            dataBase64: typeof d.dataBase64 === 'string' ? d.dataBase64 : '',
          };
        }
      }

      if (!fileRecord) {
        res.status(404).json({ error: 'Submission file not found.' });
        return;
      }

      let authorized =
        isAdmin ||
        fileRecord.studentId === uid ||
        (Boolean(fileRecord.instructorId) && fileRecord.instructorId === uid);

      if (!authorized && fileRecord.courseId) {
        if (firebaseDeps?.submissionFileDeps?.getCourseInstructorId) {
          const currentInst = await firebaseDeps.submissionFileDeps.getCourseInstructorId(fileRecord.courseId);
          authorized = Boolean(currentInst) && currentInst === uid;
        } else if (adminApp) {
          const courseSnap = await getDb().collection('courses').doc(fileRecord.courseId).get();
          if (courseSnap.exists) {
            const cData = courseSnap.data() as { instructorId?: string };
            authorized = Boolean(cData.instructorId) && cData.instructorId === uid;
          }
        }
      }

      if (!authorized) {
        res.status(403).json({ error: 'You do not have permission to download this submission.' });
        return;
      }

      const normalizedType = fileRecord.contentType.split(';')[0].trim().toLowerCase();
      const safeContentType = ALLOWED_SUBMISSION_CONTENT_TYPES.has(normalizedType)
        ? normalizedType
        : 'application/octet-stream';
      const safeDownloadName = sanitizeSubmissionFileName(fileRecord.fileName).replace(/"/g, '');
      const buffer = Buffer.from(fileRecord.dataBase64, 'base64');

      res.setHeader('Content-Type', safeContentType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Content-Disposition', `attachment; filename="${safeDownloadName}"`);
      res.setHeader('Cache-Control', 'private, no-store');
      res.setHeader('Content-Length', String(buffer.length));
      res.status(200).send(buffer);
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to download submission file.');
    }
  });

  app.post('/api/certificates/issue', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const { courseId } = req.body ?? {};
    if (typeof courseId !== 'string' || !ID_RE.test(courseId.trim())) {
      res.status(400).json({ error: 'Valid courseId is required.' });
      return;
    }
    if (!adminApp && !firebaseDeps?.certificateDeps) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    const cleanCourseId = courseId.trim();
    const uid = req.user!.uid;
    const certificateId = `${uid}_${cleanCourseId}`;

    try {
      type CertificateCourseMeta = {
        courseId: string;
        title: string;
        instructorId: string;
        instructorName: string;
        certificateEnabled?: boolean;
        certificateTemplate?: 'classic' | 'teal' | 'minimal';
        certificateSubtitle?: string;
        certificateLogoUrl?: string;
        instructorSignatureUrl?: string;
      };
      let course: CertificateCourseMeta | null = null;
      let enrollmentStatus: string | null = null;
      let existingCert: Record<string, unknown> | null = null;
      let studentName = (req.user!.name || req.user!.email || 'Waxbaro Graduate').trim().slice(0, 120);
      let lessonsList: Array<{ lessonId: string; title?: string; completionRule?: 'manual' | 'watch_80' }> = [];
      let progressList: Array<{ lessonId: string; completed: boolean; watchedPercent?: number }> = [];
      let quizzesList: Array<{ quizId: string; title?: string; hasQuestions: boolean }> = [];
      let attemptsList: Array<{ quizId: string; status: string }> = [];
      let assignmentsList: Array<{ assignmentId: string; title?: string; requiresApproval?: boolean; passingGrade?: number }> = [];
      let submissionsList: Array<{ assignmentId: string; status: string; grade?: number; filePath: string }> = [];

      if (firebaseDeps?.certificateDeps) {
        const snapshot = await firebaseDeps.certificateDeps.getCourseData(cleanCourseId);
        course = snapshot.course;
        enrollmentStatus = snapshot.enrollmentStatus;
        existingCert = snapshot.existingCert;
        studentName = snapshot.studentName.trim().slice(0, 120);
        lessonsList = snapshot.lessons;
        progressList = snapshot.progress;
        quizzesList = snapshot.quizzes;
        attemptsList = snapshot.attempts;
        assignmentsList = snapshot.assignments;
        submissionsList = snapshot.submissions;
      } else if (adminApp) {
        const db = getDb();
        const courseRef = db.collection('courses').doc(cleanCourseId);
        const enrollmentRef = db.collection('enrollments').doc(certificateId);
        const certRef = db.collection('certificates').doc(certificateId);

        const [courseSnap, enrollmentSnap, existingCertSnap, userSnap] = await Promise.all([
          courseRef.get(),
          enrollmentRef.get(),
          certRef.get(),
          db.collection('users').doc(uid).get(),
        ]);

        if (courseSnap.exists) {
          course = courseSnap.data() as CertificateCourseMeta;
        }
        if (enrollmentSnap.exists) {
          enrollmentStatus = (enrollmentSnap.data() as { status?: string }).status ?? null;
        }
        if (existingCertSnap.exists) {
          existingCert = existingCertSnap.data()!;
        }
        const userData = userSnap.exists ? (userSnap.data() as { fullName?: string }) : {};
        studentName = (userData.fullName || req.user!.name || req.user!.email || 'Waxbaro Graduate')
          .trim()
          .slice(0, 120);

        if (course && course.certificateEnabled !== false && (enrollmentStatus === 'active' || enrollmentStatus === 'completed') && !existingCert) {
          const [lessonsSnap, progressSnap, quizzesSnap, attemptsSnap, assignmentsSnap, submissionsSnap] =
            await Promise.all([
              courseRef.collection('lessons').get(),
              db.collection('lessonProgress').where('studentId', '==', uid).where('courseId', '==', cleanCourseId).get(),
              courseRef.collection('quizzes').get(),
              db.collection('quizAttempts').where('studentId', '==', uid).where('courseId', '==', cleanCourseId).get(),
              courseRef.collection('assignments').get(),
              db.collection('submissions').where('studentId', '==', uid).where('courseId', '==', cleanCourseId).get(),
            ]);

          lessonsList = lessonsSnap.docs.map((lDoc) => {
            const d = lDoc.data() as { lessonId?: string; title?: string; completionRule?: 'manual' | 'watch_80' };
            return { lessonId: d.lessonId || lDoc.id, title: d.title, completionRule: d.completionRule };
          });
          progressList = progressSnap.docs.map((pDoc) => {
            const p = pDoc.data() as { lessonId?: string; completed?: boolean; watchedPercent?: number };
            return { lessonId: p.lessonId || '', completed: Boolean(p.completed), watchedPercent: p.watchedPercent };
          });
          quizzesList = await Promise.all(
            quizzesSnap.docs.map(async (qDoc) => {
              const q = qDoc.data() as { quizId?: string; title?: string };
              const qQuestions = await qDoc.ref.collection('questions').limit(1).get();
              return { quizId: q.quizId || qDoc.id, title: q.title, hasQuestions: !qQuestions.empty };
            })
          );
          attemptsList = attemptsSnap.docs.map((aDoc) => {
            const a = aDoc.data() as { quizId?: string; status?: string };
            return { quizId: a.quizId || '', status: a.status || '' };
          });
          assignmentsList = assignmentsSnap.docs.map((asgDoc) => {
            const a = asgDoc.data() as { assignmentId?: string; title?: string; requiresApproval?: boolean; passingGrade?: number };
            return {
              assignmentId: a.assignmentId || asgDoc.id,
              title: a.title,
              requiresApproval: a.requiresApproval,
              passingGrade: a.passingGrade,
            };
          });
          submissionsList = submissionsSnap.docs.map((sDoc) => {
            const s = sDoc.data() as { assignmentId?: string; status?: string; grade?: number; filePath?: string };
            return {
              assignmentId: s.assignmentId || '',
              status: s.status || '',
              grade: s.grade,
              filePath: typeof s.filePath === 'string' ? s.filePath : '',
            };
          });

          if (course.instructorId) {
            const [pubSnap, instUserSnap] = await Promise.all([
              db.collection('publicProfiles').doc(course.instructorId).get(),
              db.collection('users').doc(course.instructorId).get(),
            ]);
            if (pubSnap.exists) {
              const pub = pubSnap.data() as { fullName?: string; logoUrl?: string };
              if (pub.fullName?.trim()) course.instructorName = pub.fullName.trim();
              if (!course.certificateLogoUrl?.trim() && pub.logoUrl?.trim()) course.certificateLogoUrl = pub.logoUrl.trim();
            }
            if (instUserSnap.exists) {
              const instPrivate = instUserSnap.data() as { signatureUrl?: string };
              if (instPrivate.signatureUrl?.trim()) course.instructorSignatureUrl = instPrivate.signatureUrl.trim();
            }
          }
        }
      }

      if (!course) {
        res.status(404).json({ error: 'Course not found.' });
        return;
      }

      if (course.certificateEnabled === false) {
        res.status(403).json({ error: 'Certificates are disabled for this course.' });
        return;
      }

      if (!enrollmentStatus) {
        res.status(403).json({ error: 'Active course enrollment is required before earning a certificate.' });
        return;
      }
      if (enrollmentStatus !== 'active' && enrollmentStatus !== 'completed') {
        res.status(403).json({ error: 'Enrollment is not active for this course.' });
        return;
      }

      if (existingCert) {
        res.json({
          alreadyIssued: true,
          certificate: {
            ...existingCert,
            issuedAt: toIsoDate(existingCert.issuedAt),
          },
        });
        return;
      }

      const progressByLesson = new Map<string, { completed: boolean; watchedPercent?: number }>();
      for (const p of progressList) {
        if (p.lessonId) {
          progressByLesson.set(p.lessonId, { completed: Boolean(p.completed), watchedPercent: p.watchedPercent });
        }
      }

      const missingLessons: string[] = [];
      for (const lesson of lessonsList) {
        const prog = progressByLesson.get(lesson.lessonId);
        const meetsRule =
          Boolean(prog?.completed) &&
          (lesson.completionRule !== 'watch_80' || (prog?.watchedPercent ?? 0) >= 80);
        if (!meetsRule) {
          missingLessons.push(lesson.title || lesson.lessonId);
        }
      }

      const passedQuizzes = new Set<string>();
      for (const att of attemptsList) {
        if (att.status === 'passed' && att.quizId) {
          passedQuizzes.add(att.quizId);
        }
      }

      const unpassedQuizzes: string[] = [];
      for (const quiz of quizzesList) {
        if (quiz.hasQuestions && !passedQuizzes.has(quiz.quizId)) {
          unpassedQuizzes.push(quiz.title || quiz.quizId);
        }
      }

      const submissionsByAssignment = new Map<string, Array<{ status: string; grade?: number; filePath: string }>>();
      for (const sub of submissionsList) {
        if (!sub.assignmentId) continue;
        const list = submissionsByAssignment.get(sub.assignmentId) || [];
        list.push(sub);
        submissionsByAssignment.set(sub.assignmentId, list);
      }

      const verifySubmissionObject = async (filePath: string): Promise<boolean> => {
        if (firebaseDeps?.submissionFileDeps?.existsByFilePath) {
          const inFirestore = await firebaseDeps.submissionFileDeps.existsByFilePath({
            filePath,
            studentId: uid,
            courseId: cleanCourseId,
          });
          if (inFirestore) return true;
        } else if (adminApp) {
          try {
            const snap = await getDb()
              .collection('submissionFiles')
              .where('filePath', '==', filePath)
              .limit(1)
              .get();
            if (!snap.empty) {
              const d = snap.docs[0].data() as {
                studentId?: string;
                courseId?: string;
                size?: number;
                contentType?: string;
              };
              const size = Number(d.size || 0);
              const contentType = typeof d.contentType === 'string'
                ? d.contentType.split(';')[0].trim().toLowerCase()
                : '';
              if (
                d.studentId === uid &&
                d.courseId === cleanCourseId &&
                Number.isFinite(size) &&
                size > 0 &&
                size <= MAX_FIRESTORE_SUBMISSION_BYTES &&
                ALLOWED_SUBMISSION_CONTENT_TYPES.has(contentType)
              ) {
                return true;
              }
            }
          } catch {
            // Fall through to Storage check below
          }
        }
        if (firebaseDeps?.storageDeps) {
          const meta = await firebaseDeps.storageDeps.getObjectMetadata(filePath);
          return (
            meta.exists &&
            meta.size > 0 &&
            meta.size < MAX_SUBMISSION_BYTES &&
            ALLOWED_SUBMISSION_CONTENT_TYPES.has(meta.contentType.split(';')[0].trim().toLowerCase())
          );
        }
        if (!adminApp) return false;
        try {
          const bucket = getStorage(adminApp).bucket(runtimeConfig.storageBucket);
          const file = bucket.file(filePath);
          const [exists] = await file.exists();
          if (!exists) return false;
          const [meta] = await file.getMetadata();
          const size = Number(meta.size || 0);
          const contentType = typeof meta.contentType === 'string'
            ? meta.contentType.split(';')[0].trim().toLowerCase()
            : '';
          return (
            Number.isFinite(size) &&
            size > 0 &&
            size < MAX_SUBMISSION_BYTES &&
            ALLOWED_SUBMISSION_CONTENT_TYPES.has(contentType)
          );
        } catch {
          return false;
        }
      };

      const missingAssignments: string[] = [];
      const pendingApprovalAssignments: string[] = [];
      for (const asg of assignmentsList) {
        const pathValidSubs = (submissionsByAssignment.get(asg.assignmentId) || []).filter((s) =>
          isValidSubmissionFilePath(s.filePath, {
            courseId: cleanCourseId,
            assignmentId: asg.assignmentId,
            studentId: uid,
          })
        );
        const subs: Array<{ status: string; grade?: number; filePath: string }> = [];
        for (const sub of pathValidSubs) {
          if (await verifySubmissionObject(sub.filePath)) {
            subs.push(sub);
          }
        }
        if (subs.length === 0) {
          missingAssignments.push(asg.title || asg.assignmentId);
          continue;
        }
        const approvalRequired = asg.requiresApproval !== false;
        if (approvalRequired) {
          const minPassingGrade = typeof asg.passingGrade === 'number' ? asg.passingGrade : 60;
          const hasPassingGrade = subs.some(
            (s) => s.status === 'graded' && typeof s.grade === 'number' && s.grade >= minPassingGrade
          );
          if (!hasPassingGrade) {
            pendingApprovalAssignments.push(asg.title || asg.assignmentId);
          }
        } else {
          const hasValidSubmit = subs.some((s) => s.status === 'submitted' || s.status === 'graded');
          if (!hasValidSubmit) {
            missingAssignments.push(asg.title || asg.assignmentId);
          }
        }
      }

      if (
        missingLessons.length > 0 ||
        unpassedQuizzes.length > 0 ||
        missingAssignments.length > 0 ||
        pendingApprovalAssignments.length > 0
      ) {
        res.status(403).json({
          error:
            pendingApprovalAssignments.length > 0 &&
            missingLessons.length === 0 &&
            unpassedQuizzes.length === 0 &&
            missingAssignments.length === 0
              ? 'Submitted assignments require a passing grade from your instructor before certificate issuance.'
              : 'Complete all required lessons, pass all course quizzes, and complete graded assignments before earning a certificate.',
          requirements: {
            missingLessons,
            unpassedQuizzes,
            missingAssignments,
            pendingApprovalAssignments,
          },
        });
        return;
      }

      const resolvedInstructorName = course.instructorName;
      const resolvedLogoUrl = course.certificateLogoUrl?.trim() || '';
      const resolvedSignatureUrl = course.instructorSignatureUrl?.trim() || '';

      const randomHex = crypto.randomBytes(4).toString('hex').toUpperCase();
      const verifyHex = crypto.randomBytes(6).toString('hex').toUpperCase();
      const certificateNumber = `WXB-${new Date().getFullYear()}-${randomHex}`;
      const verificationCode = `VER-${verifyHex}`;

      const certRecord: Record<string, unknown> = {
        certificateId,
        studentId: uid,
        studentName,
        courseId: cleanCourseId,
        courseTitle: course.title,
        instructorId: course.instructorId,
        instructorName: resolvedInstructorName,
        certificateNumber,
        verificationCode,
        certificateTemplate: course.certificateTemplate || 'teal',
        issuedAt: FieldValue.serverTimestamp(),
      };
      if (resolvedLogoUrl) certRecord.instructorLogoUrl = resolvedLogoUrl;
      if (resolvedSignatureUrl) certRecord.instructorSignatureUrl = resolvedSignatureUrl;
      if (course.certificateSubtitle?.trim()) certRecord.certificateSubtitle = course.certificateSubtitle.trim();

      if (firebaseDeps?.certificateDeps) {
        const snapshot = await firebaseDeps.certificateDeps.getCourseData(cleanCourseId);
        await snapshot.saveCertificate({
          ...certRecord,
          issuedAt: new Date().toISOString(),
        });
      } else if (adminApp) {
        const db = getDb();
        const courseRef = db.collection('courses').doc(cleanCourseId);
        const enrollmentRef = db.collection('enrollments').doc(certificateId);
        const certRef = db.collection('certificates').doc(certificateId);
        void courseRef;
        const notifId = generateId('notif');
        const auditId = generateId('log');
        const batch = db.batch();
        batch.set(certRef, certRecord);
        if (enrollmentStatus === 'active') {
          batch.update(enrollmentRef, { status: 'completed' });
        }
        batch.set(db.collection('notifications').doc(notifId), {
          notificationId: notifId,
          userId: uid,
          courseId: cleanCourseId,
          title: 'Certificate Issued',
          message: `Your certificate (${certificateNumber}) for "${course.title}" is ready to view and download.`,
          isRead: false,
          createdAt: FieldValue.serverTimestamp(),
        });
        batch.set(db.collection('auditLogs').doc(auditId), {
          logId: auditId,
          actorId: uid,
          action: 'certificate_issued',
          target: certificateId,
          createdAt: FieldValue.serverTimestamp(),
        });
        await batch.commit();
      }

      res.status(201).json({
        alreadyIssued: false,
        certificate: {
          ...certRecord,
          issuedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to verify course completion and issue certificate.');
    }
  });

  // Public certificate verification endpoint (protected by strict input validation & rate limit; hides user UIDs)
  app.get('/api/certificates/verify', async (req: Request, res: Response) => {
    const rawCode = typeof req.query.code === 'string' ? req.query.code.trim() : '';
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(rawCode)) {
      res.status(400).json({ error: 'Valid certificate number or verification code is required.' });
      return;
    }
    if (!adminApp) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    try {
      const db = getDb();
      let snap = await db.collection('certificates').where('verificationCode', '==', rawCode).limit(1).get();
      if (snap.empty) {
        snap = await db.collection('certificates').where('certificateNumber', '==', rawCode).limit(1).get();
      }
      if (snap.empty) {
        res.status(404).json({ error: 'Certificate not found.' });
        return;
      }

      const data = snap.docs[0].data() as {
        certificateId: string;
        studentName: string;
        courseId: string;
        courseTitle: string;
        instructorName: string;
        instructorLogoUrl?: string;
        instructorSignatureUrl?: string;
        certificateNumber: string;
        verificationCode: string;
        certificateTemplate?: 'classic' | 'teal' | 'minimal';
        certificateSubtitle?: string;
        issuedAt: unknown;
      };

      res.json({
        certificate: {
          certificateId: data.certificateId,
          studentName: data.studentName,
          courseId: data.courseId,
          courseTitle: data.courseTitle,
          instructorName: data.instructorName,
          ...(data.instructorLogoUrl ? { instructorLogoUrl: data.instructorLogoUrl } : {}),
          ...(data.instructorSignatureUrl ? { instructorSignatureUrl: data.instructorSignatureUrl } : {}),
          certificateNumber: data.certificateNumber,
          verificationCode: data.verificationCode,
          certificateTemplate: data.certificateTemplate || 'teal',
          ...(data.certificateSubtitle ? { certificateSubtitle: data.certificateSubtitle } : {}),
          issuedAt: toIsoDate(data.issuedAt),
        },
      });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to verify certificate.');
    }
  });

  // Certificate email uses trusted server-stored metadata from Firestore
  app.post('/api/certificates/send-email', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const rawRecipient = req.user?.email?.trim() || '';
    if (!rawRecipient || /[\r\n\u0000-\u001F]/.test(rawRecipient)) {
      res.status(400).json({ error: 'Verified student email address is required to send certificate.' });
      return;
    }
    const recipientEmail = rawRecipient;

    const { courseId, certificateId, pdfBase64 } = req.body ?? {};
    const resolvedCertId =
      typeof certificateId === 'string' && /^[a-zA-Z0-9_-]{3,256}$/.test(certificateId.trim())
        ? certificateId.trim()
        : typeof courseId === 'string' && ID_RE.test(courseId.trim())
        ? `${req.user!.uid}_${courseId.trim()}`
        : '';

    if (!resolvedCertId) {
      res.status(400).json({ error: 'Valid courseId or certificateId is required.' });
      return;
    }
    if (!adminApp) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    let certData: {
      studentId: string;
      studentName: string;
      courseTitle: string;
      instructorName: string;
      certificateNumber: string;
      verificationCode: string;
      issuedAt: unknown;
    };

    try {
      const db = getDb();
      const certSnap = await db.collection('certificates').doc(resolvedCertId).get();
      if (!certSnap.exists) {
        res.status(404).json({ error: 'Issued certificate record not found.' });
        return;
      }
      certData = certSnap.data() as typeof certData;
      if (certData.studentId !== req.user!.uid && !isAdminClaim(req.user)) {
        res.status(403).json({ error: 'You are not authorized to email this certificate.' });
        return;
      }
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to load authoritative certificate metadata.');
      return;
    }

    const escapeHtml = (value: string) =>
      value
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

    const safeStudent = escapeHtml(String(certData.studentName || '').trim().slice(0, 120));
    const safeCourse = escapeHtml(String(certData.courseTitle || '').trim().slice(0, 160));
    const safeInstructor = escapeHtml(String(certData.instructorName || 'Waxbaro Instructor').trim().slice(0, 120));
    const safeCertNum = escapeHtml(String(certData.certificateNumber || '').trim().slice(0, 64));
    const safeAttachmentId = String(certData.certificateNumber || '').replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || 'certificate';
    const safeVerifyCode = escapeHtml(String(certData.verificationCode || '').trim().slice(0, 64));
    const safeDate = escapeHtml(new Date(toIsoDate(certData.issuedAt)).toLocaleDateString());

    const safeVerifyUrl = `${resolveSafeBaseUrl(req)}/verify/${encodeURIComponent(certData.verificationCode)}`;

    const cleanBase64 =
      typeof pdfBase64 === 'string' && /^[A-Za-z0-9+/=]+$/.test(pdfBase64) && pdfBase64.length <= 2_200_000
        ? pdfBase64
        : null;

    const cleanSubjectCourse = String(certData.courseTitle || '').replace(/[\r\n\u0000-\u001F]+/g, ' ').trim().slice(0, 100);
    const subject = `Your Waxbaro Certificate: ${cleanSubjectCourse}`;
    const htmlBody = `
      <div style="font-family: 'Plus Jakarta Sans', Arial, sans-serif; background: #F8FAFC; padding: 32px 16px; color: #0F172A;">
        <div style="max-width: 600px; margin: 0 auto; background: #FFFFFF; border: 1px solid #E2E8F0; border-radius: 12px; overflow: hidden;">
          <div style="background: #064E54; padding: 28px 32px; color: #FFFFFF;">
            <p style="margin: 0; font-size: 12px; letter-spacing: 0.14em; color: #F5B83D; font-weight: 700;">WAXBARO</p>
            <h1 style="margin: 8px 0 0; font-size: 22px; color: #FFFFFF;">Congratulations, ${safeStudent}!</h1>
          </div>
          <div style="padding: 28px 32px; line-height: 1.6; font-size: 14px; color: #334155;">
            <p style="margin-top: 0;">You have successfully completed the course:</p>
            <p style="font-size: 18px; font-weight: 700; color: #0B7A82; margin: 8px 0 18px;">${safeCourse}</p>
            <div style="background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 16px; margin-bottom: 20px; font-size: 13px;">
              <div><strong>Instructor:</strong> ${safeInstructor}</div>
              <div><strong>Date Issued:</strong> ${safeDate}</div>
              <div><strong>Certificate ID:</strong> <span style="font-family: monospace;">${safeCertNum}</span></div>
              <div><strong>Verification Code:</strong> <span style="font-family: monospace;">${safeVerifyCode}</span></div>
            </div>
            <p style="margin: 0 0 16px;"><a href="${escapeHtml(safeVerifyUrl)}" style="display: inline-block; background: #0B7A82; color: #FFFFFF; text-decoration: none; font-weight: 600; padding: 10px 18px; border-radius: 8px;">Verify Certificate Online</a></p>
            <p style="margin-bottom: 0; font-size: 12px; color: #64748B;">${
              cleanBase64
                ? 'Your official PDF certificate is attached to this email.'
                : 'Sign in to your Waxbaro Student Dashboard anytime to download your PDF certificate.'
            }</p>
          </div>
        </div>
      </div>
    `;

    const emailProviderPref = process.env.EMAIL_PROVIDER?.trim().toLowerCase();
    const resendApiKey = process.env.RESEND_API_KEY?.trim();
    const smtpHostEnv = process.env.SMTP_HOST?.trim();
    const smtpService = process.env.SMTP_SERVICE?.trim().toLowerCase();
    const smtpUser = process.env.SMTP_USER?.trim();
    const rawSmtpPass = process.env.SMTP_PASS?.trim();
    const isGmailUser = Boolean(
      smtpService === 'gmail' ||
      (smtpUser && (smtpUser.toLowerCase().endsWith('@gmail.com') || smtpUser.toLowerCase().endsWith('@googlemail.com')))
    );
    const smtpPass = isGmailUser && rawSmtpPass ? rawSmtpPass.replace(/\s+/g, '') : rawSmtpPass;
    const smtpHost = smtpHostEnv || (isGmailUser ? 'smtp.gmail.com' : '');
    const smtpConfigured = Boolean(smtpHost && smtpUser && smtpPass);
    const resendFrom =
      process.env.RESEND_FROM?.trim() ||
      'Waxbaro <onboarding@resend.dev>';
    const smtpFrom =
      process.env.SMTP_FROM?.trim() ||
      (smtpUser ? `Waxbaro <${smtpUser}>` : 'Waxbaro <certificates@waxbaro.edu>');

    const formatSmtpError = (smtpErr: unknown): string => {
      const rawMsg = smtpErr instanceof Error ? smtpErr.message : 'Failed to send via SMTP.';
      const isAuthFailure = /535|Username and Password not accepted|Invalid login|EAUTH|Application-specific password required/i.test(rawMsg);
      if (isAuthFailure) {
        return isAdminClaim(req.user)
          ? 'Gmail SMTP authentication failed. Make sure 2-Step Verification is enabled on your Google account and SMTP_PASS is a 16-character Google App Password (not your regular Gmail password).'
          : 'Automatic email delivery is temporarily unavailable on the server. Use Download PDF Certificate or Open in Email App below.';
      }
      return isAdminClaim(req.user)
        ? `SMTP delivery error: ${rawMsg.slice(0, 220)}`
        : 'Automatic email delivery could not reach the mail server. Use Download PDF Certificate or Open in Email App below.';
    };

    const trySendViaSmtp = async (): Promise<void> => {
      const port = Number(process.env.SMTP_PORT || (isGmailUser && !smtpHostEnv ? 465 : 587));
      const transporter = nodemailer.createTransport({
        host: smtpHost,
        port,
        secure: port === 465,
        auth: {
          user: smtpUser,
          pass: smtpPass,
        },
      });
      await transporter.sendMail({
        from: smtpFrom,
        to: recipientEmail,
        subject,
        html: htmlBody,
        ...(cleanBase64
          ? {
              attachments: [
                {
                  filename: `Waxbaro-Certificate-${safeAttachmentId}.pdf`,
                  content: Buffer.from(cleanBase64, 'base64'),
                  contentType: 'application/pdf',
                },
              ],
            }
          : {}),
      });
    };

    const trySendViaResend = async (): Promise<{ ok: true } | { ok: false; message: string; domainRestricted: boolean }> => {
      const resendPayload: Record<string, unknown> = {
        from: resendFrom,
        to: [recipientEmail],
        subject,
        html: htmlBody,
      };
      if (cleanBase64) {
        resendPayload.attachments = [
          {
            filename: `Waxbaro-Certificate-${safeAttachmentId}.pdf`,
            content: cleanBase64,
          },
        ];
      }
      const apiResp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(resendPayload),
      });
      if (apiResp.ok) {
        return { ok: true };
      }
      const errText = await apiResp.text();
      let cleanMsg = `HTTP ${apiResp.status}`;
      try {
        const parsed = JSON.parse(errText) as { message?: unknown; error?: unknown };
        if (typeof parsed.message === 'string' && parsed.message.trim()) {
          cleanMsg = parsed.message.trim();
        } else if (typeof parsed.error === 'string' && parsed.error.trim()) {
          cleanMsg = parsed.error.trim();
        } else if (errText.trim()) {
          cleanMsg = errText.trim();
        }
      } catch {
        if (errText.trim()) cleanMsg = errText.trim();
      }
      const domainRestricted = /only send testing emails|verify a domain|domain is not verified/i.test(cleanMsg);
      return { ok: false, message: cleanMsg, domainRestricted };
    };

    // Option B (SMTP / Gmail App Password) is preferred whenever configured unless EMAIL_PROVIDER=resend.
    if (smtpConfigured && emailProviderPref !== 'resend') {
      try {
        await trySendViaSmtp();
        res.json({
          sent: true,
          configured: true,
          recipient: recipientEmail,
          message: `Certificate emailed to ${recipientEmail}.`,
        });
        return;
      } catch (smtpErr) {
        res.status(502).json({
          sent: false,
          configured: true,
          recipient: recipientEmail,
          error: formatSmtpError(smtpErr),
        });
        return;
      }
    }

    if (resendApiKey) {
      try {
        const resendResult = await trySendViaResend();
        if (resendResult.ok) {
          res.json({
            sent: true,
            configured: true,
            recipient: recipientEmail,
            message: `Certificate emailed to ${recipientEmail}.`,
          });
          return;
        }

        // Fall back to SMTP if configured whenever Resend rejects (e.g. unverified domain)
        if (smtpConfigured) {
          try {
            await trySendViaSmtp();
            res.json({
              sent: true,
              configured: true,
              recipient: recipientEmail,
              message: `Certificate emailed to ${recipientEmail}.`,
            });
            return;
          } catch (smtpErr) {
            res.status(502).json({
              sent: false,
              configured: true,
              recipient: recipientEmail,
              error: formatSmtpError(smtpErr),
            });
            return;
          }
        }

        const friendlyResendError = resendResult.domainRestricted
          ? isAdminClaim(req.user)
            ? 'Resend testing mode only sends to your own Resend account email. Configure Option B (SMTP_USER + SMTP_PASS with a Gmail App Password) in Secrets—or verify a domain at resend.com/domains—to email all students.'
            : 'Automatic email delivery requires a verified sender domain on the server. Use Download PDF Certificate or Open in Email App below.'
          : `Email provider error: ${resendResult.message.slice(0, 220)}`;

        res.status(502).json({
          sent: false,
          configured: !resendResult.domainRestricted,
          sandboxRestricted: resendResult.domainRestricted,
          recipient: recipientEmail,
          error: friendlyResendError,
        });
        return;
      } catch (err) {
        if (smtpConfigured) {
          try {
            await trySendViaSmtp();
            res.json({
              sent: true,
              configured: true,
              recipient: recipientEmail,
              message: `Certificate emailed to ${recipientEmail}.`,
            });
            return;
          } catch {
            // fall through to 502 error below
          }
        }
        res.status(502).json({
          sent: false,
          configured: true,
          recipient: recipientEmail,
          error: err instanceof Error ? err.message : 'Failed to send via Resend.',
        });
        return;
      }
    }

    res.json({
      sent: false,
      configured: false,
      recipient: recipientEmail,
      message: isAdminClaim(req.user)
        ? 'Certificate issued. Configure SMTP_USER/SMTP_PASS (e.g. Gmail App Password) or a verified RESEND_API_KEY domain in Secrets to enable automatic email delivery.'
        : 'Certificate issued and ready to download below. Automatic email delivery is not enabled on the server yet—use Download PDF Certificate or Open in Email App.',
    });
  });

  // =========================================================
  // Task 4: Secure Admin Role, Suspension & Custom Claims Management
  // =========================================================
  app.post(
    '/api/admin/users/role',
    requireFirebaseAuth,
    requireAdminClaim,
    async (req: AuthedRequest, res: Response) => {
      const { targetUid, role, status } = req.body ?? {};
      const validRoles = new Set(['student', 'instructor', 'admin']);
      const validStatuses = new Set(['active', 'suspended', 'pending']);
      if (
        typeof targetUid !== 'string' ||
        !ID_RE.test(targetUid.trim()) ||
        typeof role !== 'string' ||
        !validRoles.has(role) ||
        (status !== undefined && (typeof status !== 'string' || !validStatuses.has(status)))
      ) {
        res.status(400).json({ error: 'Valid targetUid, role, and optional status are required.' });
        return;
      }
      if (!adminApp && !firebaseDeps?.adminAuthActions) {
        res.status(503).json({ error: 'Firebase project is not configured.' });
        return;
      }

      const cleanTargetUid = targetUid.trim();
      const nextRole = role as 'student' | 'instructor' | 'admin';
      const nextStatus = status as 'active' | 'suspended' | 'pending' | undefined;
      if (cleanTargetUid === req.user!.uid && (nextRole !== 'admin' || nextStatus === 'suspended')) {
        res.status(400).json({ error: 'Administrators cannot demote or suspend their own active admin account.' });
        return;
      }

      try {
        const authActions = firebaseDeps?.adminAuthActions;
        const auth = authActions ? null : getAuth(adminApp!);
        const targetUser = authActions
          ? await authActions.getUser(cleanTargetUid)
          : await auth!.getUser(cleanTargetUid);
        const existingClaims = (targetUser.customClaims || {}) as Record<string, unknown>;
        const previousRole = typeof existingClaims.role === 'string' ? existingClaims.role : undefined;
        const isSuspending = nextStatus === 'suspended';
        const isReactivating = nextStatus === 'active';
        const effectiveSuspendedClaim = isSuspending
          ? true
          : isReactivating
            ? false
            : existingClaims.suspended === true;

        const updatedClaims: Record<string, unknown> = {
          ...existingClaims,
          role: nextRole,
          admin: nextRole === 'admin',
          suspended: effectiveSuspendedClaim,
        };
        if (!effectiveSuspendedClaim) {
          delete updatedClaims.suspended;
        }

        if (authActions) {
          await authActions.setCustomUserClaims(cleanTargetUid, updatedClaims);
        } else {
          await auth!.setCustomUserClaims(cleanTargetUid, updatedClaims);
        }

        let disabledApplied: boolean | undefined;
        let refreshTokensRevoked = false;
        if (isSuspending) {
          if (authActions) {
            await authActions.updateUser(cleanTargetUid, { disabled: true });
            await authActions.revokeRefreshTokens(cleanTargetUid);
          } else {
            await auth!.updateUser(cleanTargetUid, { disabled: true });
            await auth!.revokeRefreshTokens(cleanTargetUid);
          }
          disabledApplied = true;
          refreshTokensRevoked = true;
        } else if (isReactivating) {
          if (authActions) {
            await authActions.updateUser(cleanTargetUid, { disabled: false });
          } else {
            await auth!.updateUser(cleanTargetUid, { disabled: false });
          }
          disabledApplied = false;
        } else if (previousRole && previousRole !== nextRole) {
          // Revoke tokens on role change so stale elevated claims cannot persist
          if (authActions) {
            await authActions.revokeRefreshTokens(cleanTargetUid);
          } else {
            await auth!.revokeRefreshTokens(cleanTargetUid);
          }
          refreshTokensRevoked = true;
        }

        if (authActions?.writeUserRoleState) {
          await authActions.writeUserRoleState({
            uid: cleanTargetUid,
            role: nextRole,
            status: nextStatus,
            email: targetUser.email,
            actorUid: req.user!.uid,
          });
        } else if (adminApp) {
          const db = getDb();
          const userUpdate: Record<string, unknown> = { role: nextRole };
          if (nextStatus) userUpdate.status = nextStatus;

          const batch = db.batch();
          batch.set(db.collection('users').doc(cleanTargetUid), userUpdate, { merge: true });
          batch.set(
            db.collection('publicProfiles').doc(cleanTargetUid),
            { role: nextRole, updatedAt: FieldValue.serverTimestamp() },
            { merge: true }
          );
          if (nextRole === 'admin' && !isSuspending) {
            batch.set(db.collection('admins').doc(cleanTargetUid), {
              uid: cleanTargetUid,
              email: targetUser.email || '',
              grantedAt: FieldValue.serverTimestamp(),
            });
          } else {
            batch.delete(db.collection('admins').doc(cleanTargetUid));
          }
          const auditId = generateId('log');
          batch.set(db.collection('auditLogs').doc(auditId), {
            logId: auditId,
            actorId: req.user!.uid,
            action: `user_updated_${nextRole}_${nextStatus || 'unchanged'}`,
            target: cleanTargetUid,
            createdAt: FieldValue.serverTimestamp(),
          });
          await batch.commit();
        }

        res.json({
          ok: true,
          uid: cleanTargetUid,
          role: nextRole,
          ...(nextStatus ? { status: nextStatus } : {}),
          ...(disabledApplied !== undefined ? { disabled: disabledApplied } : {}),
          revokedRefreshTokens: refreshTokensRevoked,
        });
      } catch (err) {
        handleAdminBackendError(res, err, 'Failed to update user role and custom claims.');
      }
    }
  );

  app.post(
    '/api/admin/instructor-applications/review',
    requireFirebaseAuth,
    requireAdminClaim,
    async (req: AuthedRequest, res: Response) => {
      const { applicationId, decision } = req.body ?? {};
      if (
        typeof applicationId !== 'string' ||
        !ID_RE.test(applicationId.trim()) ||
        (decision !== 'approved' && decision !== 'rejected')
      ) {
        res.status(400).json({ error: 'Valid applicationId and decision (approved|rejected) are required.' });
        return;
      }
      if (!adminApp) {
        res.status(503).json({ error: 'Firebase project is not configured.' });
        return;
      }

      const cleanAppId = applicationId.trim();
      const reviewerId = req.user!.uid;

      try {
        const auth = getAuth(adminApp);
        const db = getDb();
        const appRef = db.collection('instructorApplications').doc(cleanAppId);
        const appSnap = await appRef.get();
        if (!appSnap.exists) {
          res.status(404).json({ error: 'Instructor application not found.' });
          return;
        }
        const appData = appSnap.data() as {
          userId: string;
          status: string;
          expertise?: string;
          qualifications?: string;
          experience?: string;
          biography?: string;
        };
        if (appData.status !== 'pending') {
          res.status(409).json({ error: 'Instructor application has already been reviewed.' });
          return;
        }

        const batch = db.batch();
        batch.update(appRef, {
          status: decision,
          reviewedAt: FieldValue.serverTimestamp(),
          reviewedBy: reviewerId,
        });

        if (decision === 'approved') {
          const applicant = await auth.getUser(appData.userId);
          const currentClaims = applicant.customClaims || {};
          const alreadyAdmin = currentClaims.admin === true || currentClaims.role === 'admin';
          if (!alreadyAdmin) {
            await auth.setCustomUserClaims(appData.userId, {
              ...currentClaims,
              role: 'instructor',
              admin: false,
            });
          }

          batch.set(
            db.collection('users').doc(appData.userId),
            {
              ...(alreadyAdmin ? {} : { role: 'instructor' }),
              headline: appData.expertise || 'Waxbaro Instructor',
              biography: appData.biography || '',
            },
            { merge: true }
          );
          const publicPatch: Record<string, unknown> = {
            ...(alreadyAdmin ? {} : { role: 'instructor' }),
            headline: appData.expertise || 'Waxbaro Instructor',
            biography: appData.biography || '',
            updatedAt: FieldValue.serverTimestamp(),
          };
          if (appData.expertise) publicPatch.expertise = appData.expertise;
          if (appData.qualifications) publicPatch.qualifications = appData.qualifications;
          if (appData.experience) publicPatch.experience = appData.experience;
          batch.set(db.collection('publicProfiles').doc(appData.userId), publicPatch, { merge: true });
        }

        const notifId = generateId('notif');
        batch.set(db.collection('notifications').doc(notifId), {
          notificationId: notifId,
          userId: appData.userId,
          title: decision === 'approved' ? 'Instructor Application Approved' : 'Instructor Application Update',
          message:
            decision === 'approved'
              ? 'Your Waxbaro instructor profile is now active. Refresh your session to build courses from your Instructor Dashboard.'
              : 'Your instructor application was not approved at this time.',
          isRead: false,
          createdAt: FieldValue.serverTimestamp(),
        });

        const auditId = generateId('log');
        batch.set(db.collection('auditLogs').doc(auditId), {
          logId: auditId,
          actorId: reviewerId,
          action: `instructor_application_${decision}`,
          target: appData.userId,
          createdAt: FieldValue.serverTimestamp(),
        });

        await batch.commit();
        res.json({ ok: true, applicationId: cleanAppId, decision });
      } catch (err) {
        handleAdminBackendError(res, err, 'Failed to process instructor application review.');
      }
    }
  );

  // One-time secure administrative bootstrap endpoint (requires server-side secret & zero existing admins)
  app.post('/api/admin/bootstrap', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    const expectedSecret = process.env.ADMIN_BOOTSTRAP_TOKEN?.trim() || '';
    if (expectedSecret.length < 24) {
      res.status(403).json({ error: 'Administrative bootstrap provisioning is disabled.' });
      return;
    }
    const provided = typeof req.body?.bootstrapToken === 'string' ? req.body.bootstrapToken.trim() : '';
    const expBuf = Buffer.from(expectedSecret, 'utf8');
    const provBuf = Buffer.from(provided, 'utf8');
    if (expBuf.length !== provBuf.length || !crypto.timingSafeEqual(expBuf, provBuf)) {
      res.status(403).json({ error: 'Invalid administrative bootstrap token.' });
      return;
    }
    if (!adminApp) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    try {
      const db = getDb();
      const auth = getAuth(adminApp);
      const uid = req.user!.uid;
      const existingAdmins = await db.collection('admins').limit(10).get();
      if (!existingAdmins.empty) {
        let claimHolderExists = false;
        for (const adminDoc of existingAdmins.docs) {
          const rec = await auth.getUser(adminDoc.id).catch(() => null);
          if (rec?.customClaims?.admin === true || rec?.customClaims?.role === 'admin') {
            claimHolderExists = true;
            break;
          }
        }
        if (claimHolderExists) {
          res.status(403).json({ error: 'An administrator has already been provisioned.' });
          return;
        }
        const callerInAdmins = existingAdmins.docs.some((d) => d.id === uid);
        if (!callerInAdmins) {
          res.status(403).json({ error: 'Only an existing administrator record may claim initial custom claims.' });
          return;
        }
      }

      const userRecord = await auth.getUser(uid);
      const currentClaims = userRecord.customClaims || {};
      await auth.setCustomUserClaims(uid, { ...currentClaims, role: 'admin', admin: true });

      const batch = db.batch();
      batch.set(db.collection('admins').doc(uid), {
        uid,
        email: userRecord.email || '',
        grantedAt: FieldValue.serverTimestamp(),
      });
      batch.set(db.collection('users').doc(uid), { role: 'admin' }, { merge: true });
      batch.set(
        db.collection('publicProfiles').doc(uid),
        { role: 'admin', updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
      const auditId = generateId('log');
      batch.set(db.collection('auditLogs').doc(auditId), {
        logId: auditId,
        actorId: uid,
        action: 'admin_bootstrap_claimed',
        target: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      res.json({ ok: true, uid, role: 'admin' });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to provision initial administrator.');
    }
  });

  // One-time safe claim migration for pre-existing admins/{uid} records before any admin has custom claims
  app.post('/api/admin/migrate-claim', requireFirebaseAuth, async (req: AuthedRequest, res: Response) => {
    if (!adminApp) {
      res.status(503).json({ error: 'Firebase project is not configured.' });
      return;
    }

    try {
      const db = getDb();
      const auth = getAuth(adminApp);
      const uid = req.user!.uid;

      const existingAdmins = await db.collection('admins').limit(20).get();
      if (existingAdmins.empty) {
        res.status(403).json({
          error: 'No pre-existing admins/{uid} records found. Use ADMIN_BOOTSTRAP_TOKEN or grant-admin-claim.ts.',
        });
        return;
      }

      for (const adminDoc of existingAdmins.docs) {
        const rec = await auth.getUser(adminDoc.id).catch(() => null);
        if (rec?.customClaims?.admin === true || rec?.customClaims?.role === 'admin') {
          res.status(403).json({
            error: 'Custom-claim administration is already active; an existing administrator must grant additional claims.',
          });
          return;
        }
      }

      const callerAdminDoc = await db.collection('admins').doc(uid).get();
      const callerUserDoc = await db.collection('users').doc(uid).get();
      if (!callerAdminDoc.exists || callerUserDoc.data()?.role !== 'admin') {
        res.status(403).json({
          error: 'Only a verified pre-existing administrator record may migrate initial custom claims.',
        });
        return;
      }

      const userRecord = await auth.getUser(uid);
      const currentClaims = userRecord.customClaims || {};
      await auth.setCustomUserClaims(uid, { ...currentClaims, role: 'admin', admin: true });

      const batch = db.batch();
      batch.set(
        db.collection('publicProfiles').doc(uid),
        { role: 'admin', updatedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );
      batch.set(
        db.collection('admins').doc(uid),
        { uid, email: userRecord.email || '', migratedAt: FieldValue.serverTimestamp() },
        { merge: true }
      );

      let migratedInstructors = 0;
      const instructorSnap = await db.collection('users').where('role', '==', 'instructor').limit(100).get();
      for (const docSnap of instructorSnap.docs) {
        if (docSnap.id === uid) continue;
        const instRecord = await auth.getUser(docSnap.id).catch(() => null);
        if (!instRecord) continue;
        const instClaims = instRecord.customClaims || {};
        if (instClaims.admin === true || instClaims.role === 'admin' || instClaims.role === 'instructor') continue;
        await auth.setCustomUserClaims(docSnap.id, { ...instClaims, role: 'instructor', admin: false });
        migratedInstructors += 1;
      }

      const auditId = generateId('log');
      batch.set(db.collection('auditLogs').doc(auditId), {
        logId: auditId,
        actorId: uid,
        action: 'admin_claim_migrated',
        target: uid,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();

      res.json({ ok: true, uid, role: 'admin', migratedInstructors });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to migrate pre-existing administrator custom claim.');
    }
  });

  // Client security telemetry endpoint (failed logins, client-side SQLi/XSS input attempts, unauthorized route probes)
  app.post('/api/security/report', appCheckGuard, securityReportLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      threatType?: unknown;
      targetPath?: unknown;
      attemptedEmail?: unknown;
      payloadSnippet?: unknown;
      clientTimezone?: unknown;
      indicator?: unknown;
    };

    const allowedClientTypes = new Set<SecurityThreatType>([
      'failed_login',
      'sql_injection',
      'xss_attempt',
      'nosql_injection',
      'path_traversal',
      'command_injection',
      'unauthorized_admin_probe',
      'suspicious_request',
    ]);

    let threatType: SecurityThreatType =
      typeof body.threatType === 'string' && allowedClientTypes.has(body.threatType as SecurityThreatType)
        ? (body.threatType as SecurityThreatType)
        : 'suspicious_request';

    const targetPath = typeof body.targetPath === 'string' ? sanitizeThreatSnippet(body.targetPath, 140) : '/';
    const attemptedEmail =
      typeof body.attemptedEmail === 'string' ? sanitizeThreatSnippet(body.attemptedEmail, 140) : undefined;
    const rawSnippet = typeof body.payloadSnippet === 'string' ? body.payloadSnippet : '';
    const clientTimezone = typeof body.clientTimezone === 'string' ? body.clientTimezone : undefined;

    let actorUid: string | undefined;
    let actorRole: string | undefined;
    let verifiedEmail: string | undefined;
    const authHeader = req.headers.authorization;
    const verifyReportToken = firebaseDeps?.verifyIdToken
      ? firebaseDeps.verifyIdToken
      : adminApp
        ? (token: string, checkRevoked = true) => getAuth(adminApp).verifyIdToken(token, checkRevoked)
        : null;
    if (verifyReportToken && authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.slice('Bearer '.length).trim();
      if (token && token.length <= 8192) {
        const decoded = await verifyReportToken(token, true).catch(() => null);
        if (decoded && decoded.suspended !== true) {
          actorUid = decoded.uid;
          verifiedEmail = decoded.email;
          actorRole = isAdminClaim(decoded) ? 'admin' : isInstructorClaim(decoded) ? 'instructor' : 'student';
        }
      }
    }

    let severity: SecurityThreatSeverity = 'medium';
    let indicator =
      typeof body.indicator === 'string' && body.indicator.trim()
        ? sanitizeThreatSnippet(body.indicator, 120)
        : 'Suspicious client activity detected';
    let actionTaken = 'Flagged & Sanitized Input';
    let status: 'blocked' | 'detected' = 'blocked';

    if (threatType === 'failed_login') {
      const ipHash = computeIpHash(getRawClientIp(req));
      const now = Date.now();
      const recentFailures = (failedLoginWindows.get(ipHash) || []).filter((ts) => ts > now - 15 * 60_000);
      recentFailures.push(now);
      failedLoginWindows.set(ipHash, recentFailures);
      if (recentFailures.length >= 5) {
        threatType = 'brute_force';
        severity = 'critical';
        indicator = `${recentFailures.length} failed sign-in attempts within 15 minutes`;
        actionTaken = 'Brute-Force Pattern Flagged';
      } else {
        severity = 'medium';
        indicator = 'Failed email/password sign-in attempt';
        actionTaken = 'Sign-In Denied';
      }
      status = 'detected';
    } else if (threatType === 'sql_injection' || threatType === 'command_injection') {
      severity = 'critical';
      actionTaken = 'Blocked Client Injection Input';
    } else if (threatType === 'xss_attempt' || threatType === 'nosql_injection' || threatType === 'path_traversal') {
      severity = 'high';
      actionTaken = 'Sanitized / Rejected Unsafe Input';
    } else if (threatType === 'unauthorized_admin_probe') {
      severity = 'high';
      actionTaken = 'Blocked Unauthorized Route Access';
    }

    const detectedFromSnippet = rawSnippet ? detectStringThreat(rawSnippet) : null;
    if (detectedFromSnippet && threatType === 'failed_login') {
      threatType = detectedFromSnippet.threatType;
      severity = detectedFromSnippet.severity;
      indicator = `${detectedFromSnippet.indicator} in sign-in form`;
      actionTaken = 'Blocked Injection in Login Form';
    }

    const event = recordSecurityEventForRequest(req, {
      threatType,
      severity,
      status,
      actionTaken,
      targetPath,
      httpMethod: 'CLIENT',
      attemptedEmail: attemptedEmail || verifiedEmail,
      actorUid,
      actorRole,
      indicator,
      payloadSnippet: rawSnippet ? sanitizeThreatSnippet(rawSnippet, 180) : undefined,
      timezone: clientTimezone,
    });

    res.status(202).json({ ok: true, eventId: event.eventId });
  });

  app.get('/api/admin/security-events', requireFirebaseAuth, requireAdminClaim, async (_req: AuthedRequest, res: Response) => {
    const mergedMap = new Map<string, SecurityAttemptEvent>();
    for (const ev of securityEventsBuffer) {
      mergedMap.set(ev.eventId, ev);
    }

    if (adminApp) {
      try {
        const db = getDb();
        const [eventsSnap, blocksSnap] = await Promise.all([
          db.collection('securityEvents').orderBy('createdAt', 'desc').limit(150).get(),
          db.collection('securityBlocks').limit(150).get(),
        ]);
        eventsSnap.docs.forEach((docSnap) => {
          const data = docSnap.data() as SecurityAttemptEvent;
          if (data?.eventId && !mergedMap.has(data.eventId)) {
            mergedMap.set(data.eventId, data);
          }
        });
        blocksSnap.docs.forEach((docSnap) => {
          const rule = docSnap.data() as SecurityBlockRule;
          if (rule?.ipHash && (!rule.expiresAt || Date.parse(rule.expiresAt) > Date.now())) {
            blockedIpRules.set(rule.ipHash, rule);
          }
        });
      } catch {
        // Fallback smoothly to in-memory buffer when Admin Firestore IAM is unavailable
      }
    }

    const events = Array.from(mergedMap.values()).sort(
      (a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)
    );
    const activeBlocks = Array.from(blockedIpRules.values()).filter(
      (b) => !b.expiresAt || Date.parse(b.expiresAt) > Date.now()
    );

    const smtpConfigured = Boolean(process.env.SMTP_USER?.trim() && process.env.SMTP_PASS?.trim());
    const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim());

    res.json({
      events,
      blocks: activeBlocks,
      posture: {
        appCheckEnforced: enforceAppCheck,
        rateLimitingEnabled: true,
        customClaimsEnforced: true,
        strongPasswordsEnforced: false,
        passwordPolicyNote: 'Client-side checks are active; enable Firebase Console Password Policy for server-side enforcement.',
        emailDeliveryConfigured: smtpConfigured || resendConfigured,
        smtpConfigured,
      },
    });
  });

  app.post('/api/admin/security-events/:eventId/status', requireFirebaseAuth, requireAdminClaim, async (req: AuthedRequest, res: Response) => {
    const eventId = req.params.eventId?.trim();
    const { status } = (req.body || {}) as { status?: unknown };
    if (!eventId || !ID_RE.test(eventId)) {
      res.status(400).json({ error: 'Invalid security event identifier.' });
      return;
    }
    if (status !== 'resolved' && status !== 'detected' && status !== 'blocked') {
      res.status(400).json({ error: 'Invalid status value.' });
      return;
    }

    const buffered = securityEventsBuffer.find((ev) => ev.eventId === eventId);
    if (buffered) {
      buffered.status = status;
    }

    if (adminApp) {
      try {
        const db = getDb();
        await db.collection('securityEvents').doc(eventId).set({ status }, { merge: true });
        const auditId = generateId('log');
        await db.collection('auditLogs').doc(auditId).set({
          logId: auditId,
          actorId: req.user!.uid,
          action: `security_event_${status}`,
          target: eventId,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch {
        // In-memory state already updated
      }
    }

    res.json({ ok: true, eventId, status });
  });

  app.post('/api/admin/security-blocks', requireFirebaseAuth, requireAdminClaim, async (req: AuthedRequest, res: Response) => {
    const { ipHash, ipMasked, reason, action, durationHours } = (req.body || {}) as {
      ipHash?: unknown;
      ipMasked?: unknown;
      reason?: unknown;
      action?: unknown;
      durationHours?: unknown;
    };

    if (typeof ipHash !== 'string' || !/^[a-f0-9]{8,64}$/i.test(ipHash.trim())) {
      res.status(400).json({ error: 'Valid network hash is required.' });
      return;
    }
    const cleanHash = ipHash.trim().toLowerCase();

    if (action === 'unblock') {
      blockedIpRules.delete(cleanHash);
      if (adminApp) {
        try {
          const db = getDb();
          await db.collection('securityBlocks').doc(cleanHash).delete();
          const auditId = generateId('log');
          await db.collection('auditLogs').doc(auditId).set({
            logId: auditId,
            actorId: req.user!.uid,
            action: 'security_network_unblocked',
            target: cleanHash,
            createdAt: FieldValue.serverTimestamp(),
          });
        } catch {
          // Ignore Firestore IAM absence
        }
      }
      res.json({ ok: true, action: 'unblock', ipHash: cleanHash });
      return;
    }

    const callerIpHash = computeIpHash(getRawClientIp(req));
    if (cleanHash === callerIpHash) {
      res.status(400).json({ error: 'You cannot block your own current administrator network.' });
      return;
    }

    const hours = typeof durationHours === 'number' && Number.isFinite(durationHours) && durationHours > 0 ? Math.min(durationHours, 24 * 365) : 24;
    const rule: SecurityBlockRule = {
      ipHash: cleanHash,
      ipMasked: typeof ipMasked === 'string' && ipMasked.trim() ? sanitizeThreatSnippet(ipMasked, 48) : 'Network Blocked',
      reason: typeof reason === 'string' && reason.trim() ? sanitizeThreatSnippet(reason, 140) : 'Blocked by Administrator',
      blockedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + hours * 3600_000).toISOString(),
      blockedByUid: req.user!.uid,
    };

    blockedIpRules.set(cleanHash, rule);
    if (adminApp) {
      try {
        const db = getDb();
        await db.collection('securityBlocks').doc(cleanHash).set(rule);
        const auditId = generateId('log');
        await db.collection('auditLogs').doc(auditId).set({
          logId: auditId,
          actorId: req.user!.uid,
          action: 'security_network_blocked',
          target: cleanHash,
          createdAt: FieldValue.serverTimestamp(),
        });
      } catch {
        // Ignore Firestore IAM absence
      }
    }

    res.status(201).json({ ok: true, action: 'block', rule });
  });

  // Rate-limited, App Check-guarded public contact endpoint (replaces direct client Firestore writes)
  app.post('/api/contact', appCheckGuard, contactLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as {
      name?: unknown;
      email?: unknown;
      subject?: unknown;
      body?: unknown;
      website?: unknown;
    };
    // Honeypot field: silently accept bot submissions without storing
    if (typeof body.website === 'string' && body.website.trim().length > 0) {
      res.status(201).json({ ok: true });
      return;
    }
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const subject = typeof body.subject === 'string' ? body.subject.trim() : '';
    const messageBody = typeof body.body === 'string' ? body.body.trim() : '';

    if (
      name.length < 2 || name.length > 120 ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 180 ||
      subject.length < 3 || subject.length > 160 ||
      messageBody.length < 10 || messageBody.length > 4000
    ) {
      res.status(400).json({ error: 'Please provide a valid name, email, subject, and message (10-4000 chars).' });
      return;
    }
    const messageId = generateId('msg');
    const docData: Record<string, unknown> = {
      messageId,
      name,
      email,
      subject,
      body: messageBody,
      status: 'new',
      createdAt: firebaseDeps?.contactStore ? new Date(getNowMs()).toISOString() : FieldValue.serverTimestamp(),
    };
    try {
      if (firebaseDeps?.contactStore) {
        await firebaseDeps.contactStore.saveMessage(docData);
      } else if (adminApp) {
        await getDb().collection('contactMessages').doc(messageId).set(docData);
      } else {
        res.status(503).json({ error: 'Contact service is currently unavailable.' });
        return;
      }
      res.status(201).json({ ok: true, messageId });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to submit contact message.');
    }
  });

  // Rate-limited, App Check-guarded public newsletter subscription endpoint
  app.post('/api/newsletter', appCheckGuard, newsletterLimiter, async (req: Request, res: Response) => {
    const body = (req.body || {}) as { email?: unknown; source?: unknown };
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    const source = typeof body.source === 'string' ? body.source.trim().slice(0, 60) : 'website';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 180) {
      res.status(400).json({ error: 'Please provide a valid email address.' });
      return;
    }
    const subscriptionId = `sub_${crypto.createHash('sha256').update(email).digest('hex').slice(0, 20)}`;
    const docData: Record<string, unknown> = {
      subscriptionId,
      email,
      source: source || 'website',
      status: 'active',
      createdAt: firebaseDeps?.newsletterStore ? new Date(getNowMs()).toISOString() : FieldValue.serverTimestamp(),
    };
    try {
      if (firebaseDeps?.newsletterStore) {
        await firebaseDeps.newsletterStore.saveSubscription(docData);
      } else if (adminApp) {
        await getDb().collection('newsletterSubscriptions').doc(subscriptionId).set(docData, { merge: true });
      } else {
        res.status(503).json({ error: 'Newsletter service is currently unavailable.' });
        return;
      }
      res.status(201).json({ ok: true });
    } catch (err) {
      handleAdminBackendError(res, err, 'Failed to subscribe to the newsletter.');
    }
  });

  // Return JSON 404 for any unknown /api/* route instead of falling through to the SPA index.html
  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  if (!options.skipVite) {
    if (!runtimeConfig.isProduction) {
      const vite = await createViteServer({
        server: {
          middlewareMode: true,
          hmr: runtimeEnv.ENABLE_HMR === 'true' ? undefined : false,
        },
        appType: 'spa',
      });
      app.use(vite.middlewares);
    } else {
      const distDir = path.resolve(process.cwd(), 'dist');
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  return app;
}

async function startServer() {
  const runtimeConfig = validateRuntimeConfig(process.env);
  const app = await createWaxbaroApp({ env: process.env });
  const port = runtimeConfig.port;
  app.listen(port, '0.0.0.0', () => {
    console.log(`Waxbaro server listening on http://0.0.0.0:${port}`);
  });
}

const isMainModule = (() => {
  const entry = process.argv[1];
  if (!entry) return false;
  try {
    return path.resolve(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (isMainModule) {
  startServer().catch((err) => {
    const safeMessage = err instanceof Error ? err.message : 'Server configuration validation failed.';
    console.error('Failed to start Waxbaro server:', safeMessage);
    process.exit(1);
  });
}
