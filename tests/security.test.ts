import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { Server } from 'node:http';
import { deleteApp, getApps } from 'firebase-admin/app';
import type { DecodedIdToken } from 'firebase-admin/auth';
import {
  createWaxbaroApp,
  sealAnswerPayload,
  unsealAnswerPayload,
  validateRuntimeConfig,
  type FirebaseAdminDeps,
} from '../server.ts';
import {
  sanitizeUrl,
  sanitizeEmail,
  sanitizeImageUrl,
  courseSchema,
  lessonSchema,
  quizSchema,
  submissionSchema,
  isValidSubmissionFilePath,
  reviewSchema,
  contactSchema,
  testimonialSchema,
  evaluatePasswordStrength,
} from '../src/lib/validations/schemas.ts';
import {
  buildNetlifyRedirectsContent,
  validateRenderBackendUrl,
} from '../src/lib/deployment/netlifyProxy.ts';
import { parseFriendlyError } from '../src/lib/firebase/errors.ts';
import {
  detectPayloadThreat,
  detectStringThreat,
  maskIpAddress,
  parseDeviceInfo,
  sanitizeCsvCell,
} from '../src/lib/security/threatDetector.ts';
import { parseYouTubeUrl } from '../src/lib/utils/youtube.ts';

async function closeServer(srv?: Server): Promise<void> {
  if (!srv) return;
  srv.closeAllConnections?.();
  await new Promise<void>((resolve, reject) => {
    srv.close((err) => (err ? reject(err) : resolve()));
  });
}

async function cleanupFirebaseApps(): Promise<void> {
  await Promise.all(getApps().map((app) => deleteApp(app).catch(() => {})));
}

function createTestFirebaseDeps(): FirebaseAdminDeps {
  return {
    skipAdminInit: true,
    verifyIdToken: async (token: string): Promise<DecodedIdToken> => {
      if (token === 'valid-test-id-token') {
        return {
          uid: 'test_user_1',
          email: 'student@waxbaro.edu',
          email_verified: true,
          aud: 'waxbaro',
          auth_time: Math.floor(Date.now() / 1000),
          exp: Math.floor(Date.now() / 1000) + 3600,
          firebase: { identities: {}, sign_in_provider: 'password' },
          iat: Math.floor(Date.now() / 1000),
          iss: 'https://securetoken.google.com/waxbaro',
          sub: 'test_user_1',
        };
      }
      throw new Error('Firebase ID token signature verification failed in test.');
    },
    verifyAppCheckToken: async (token: string) => {
      if (token === 'valid-test-appcheck-token') {
        return { appId: '1:test:web:waxbaro', token: { sub: '1:test:web:waxbaro' } };
      }
      throw new Error('Firebase App Check token verification failed in test.');
    },
    loadSecurityBlocks: async () => [],
    persistSecurityEvent: async () => {},
  };
}

describe('Express API Security Controls', () => {
  let server: Server;
  let baseUrl = '';

  before(async () => {
    const app = await createWaxbaroApp({
      skipVite: true,
      rateLimitWindowMs: 60_000,
      rateLimitMax: 30,
      emailRateLimitMax: 20,
      firebaseDeps: createTestFirebaseDeps(),
    });
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', () => {
        const addr = server.address();
        if (addr && typeof addr === 'object') {
          baseUrl = `http://127.0.0.1:${addr.port}`;
        }
        resolve();
      });
    });
  });

  after(async () => {
    await closeServer(server);
    await cleanupFirebaseApps();
  });

  test('sets secure response headers and omits x-powered-by and wildcard CORS', async () => {
    const res = await fetch(`${baseUrl}/api/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('x-powered-by'), null);
    assert.equal(res.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(res.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
    assert.equal(res.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
    assert.notEqual(res.headers.get('access-control-allow-origin'), '*');
    const data = (await res.json()) as { ok: boolean; service: string };
    assert.equal(data.ok, true);
    assert.equal(data.service, 'waxbaro-lms');
  });

  test('does not expose secrets in payment providers metadata endpoint', async () => {
    const res = await fetch(`${baseUrl}/api/payments/providers`);
    assert.equal(res.status, 200);
    const bodyText = await res.text();
    assert.equal(bodyText.includes('STRIPE_SECRET_KEY'), false);
    assert.equal(bodyText.includes('PAYPAL_CLIENT_SECRET'), false);
    assert.equal(bodyText.includes('sk_live_'), false);
    assert.equal(bodyText.includes('sk_test_'), false);
  });

  test('blocks Host header injection in /robots.txt and /sitemap.xml', async () => {
    const prevAppUrl = process.env.APP_URL;
    const rawRequestWithHost = (pathname: string, craftedHost: string) =>
      new Promise<{ status: number; body: string }>((resolve, reject) => {
        const target = new URL(baseUrl);
        const req = http.request(
          {
            hostname: target.hostname,
            port: Number(target.port),
            path: pathname,
            method: 'GET',
            headers: { Host: craftedHost },
          },
          (res) => {
            let body = '';
            res.on('data', (chunk) => {
              body += String(chunk);
            });
            res.on('end', () => resolve({ status: res.statusCode || 0, body }));
          }
        );
        req.on('error', reject);
        req.end();
      });

    try {
      delete process.env.APP_URL;
      const robotsRes = await rawRequestWithHost('/robots.txt', 'evil.com</loc><url><loc>http://phish.test');
      assert.equal(robotsRes.status, 200);
      assert.equal(robotsRes.body.includes('evil.com'), false);
      assert.equal(robotsRes.body.includes('http://localhost:3000/sitemap.xml'), true);

      const sitemapRes = await rawRequestWithHost('/sitemap.xml', 'evil.com"><script>alert(1)</script>');
      assert.equal(sitemapRes.status, 200);
      assert.equal(sitemapRes.body.includes('<script>'), false);
      assert.equal(sitemapRes.body.includes('evil.com'), false);
      assert.equal(sitemapRes.body.includes('http://localhost:3000/courses'), true);
    } finally {
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  test('rejects unauthenticated, malformed, and oversized Bearer tokens on all protected endpoints', async () => {
    const protectedEndpoints = [
      { path: '/api/quizzes/seal', body: { courseId: 'c1', quizId: 'qz1', questionId: 'q1', correctAnswer: 'A', points: 10 } },
      { path: '/api/quizzes/grade', body: { courseId: 'c1', quizId: 'qz1', answers: {} } },
      { path: '/api/payments/checkout', body: { provider: 'stripe', courseId: 'c1', amount: 25 } },
      { path: '/api/certificates/issue', body: { courseId: 'c1' } },
      { path: '/api/certificates/send-email', body: { courseId: 'c1', certificateId: 'u1_c1' } },
      { path: '/api/admin/users/role', body: { targetUid: 'u2', role: 'admin', status: 'active' } },
      { path: '/api/admin/instructor-applications/review', body: { applicationId: 'app_1', decision: 'approved' } },
      { path: '/api/admin/bootstrap', body: { bootstrapToken: 'x'.repeat(32) } },
      { path: '/api/admin/migrate-claim', body: {} },
    ];

    for (const ep of protectedEndpoints) {
      const noAuth = await fetch(`${baseUrl}${ep.path}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(ep.body),
      });
      assert.equal(noAuth.status, 401, `${ep.path} must reject missing token`);

      const invalidAuth = await fetch(`${baseUrl}${ep.path}`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer not.a.valid.firebase.jwt',
        },
        body: JSON.stringify(ep.body),
      });
      assert.equal(invalidAuth.status, 401, `${ep.path} must reject invalid JWT`);
    }

    const oversizedToken = 'a'.repeat(9000);
    const oversizedRes = await fetch(`${baseUrl}/api/quizzes/seal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${oversizedToken}`,
      },
      body: JSON.stringify({ courseId: 'c1', quizId: 'qz1', questionId: 'q1', correctAnswer: 'A' }),
    });
    assert.equal(oversizedRes.status, 401);
  });

  test('validates /api/certificates/verify input and blocks forged App Check headers', async () => {
    const emptyVerify = await fetch(`${baseUrl}/api/certificates/verify?code=`);
    assert.equal(emptyVerify.status, 400);

    const injectedVerify = await fetch(`${baseUrl}/api/certificates/verify?code=${encodeURIComponent('{"$ne":null}')}`);
    assert.equal(injectedVerify.status, 400);

    const forgedAppCheck = await fetch(`${baseUrl}/api/certificates/verify?code=VER-123456`, {
      headers: { 'X-Firebase-AppCheck': 'forged.appcheck.token' },
    });
    assert.equal(forgedAppCheck.status, 401);
  });

  test('enforces Firebase App Check strictly when ENFORCE_APP_CHECK mode is active', async () => {
    const strictApp = await createWaxbaroApp({
      skipVite: true,
      enforceAppCheck: true,
      firebaseDeps: createTestFirebaseDeps(),
    });
    const strictServer = await new Promise<Server>((resolve) => {
      const s = strictApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = strictServer.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      const healthRes = await fetch(`${url}/api/health`);
      assert.equal(healthRes.status, 200);
      const healthJson = (await healthRes.json()) as { appCheckEnforced: boolean };
      assert.equal(healthJson.appCheckEnforced, true);

      for (const route of ['/api/quizzes/grade', '/api/certificates/issue', '/api/admin/users/role', '/api/admin/migrate-claim']) {
        const missingTokenRes = await fetch(`${url}${route}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        assert.equal(missingTokenRes.status, 401, `${route} must reject missing App Check token`);
        const missingBody = (await missingTokenRes.json()) as { error: string };
        assert.match(missingBody.error, /App Check token is required/i);

        const invalidTokenRes = await fetch(`${url}${route}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'X-Firebase-AppCheck': 'invalid.token.payload',
          },
          body: JSON.stringify({}),
        });
        assert.equal(invalidTokenRes.status, 401, `${route} must reject invalid App Check token`);
        const invalidBody = (await invalidTokenRes.json()) as { error: string };
        assert.match(invalidBody.error, /Invalid or expired Firebase App Check token/i);
      }

      // Valid App Check token should pass the App Check guard and proceed to Auth guard (401 Authentication token required)
      const validAppCheckNoAuth = await fetch(`${url}/api/quizzes/grade`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Firebase-AppCheck': 'valid-test-appcheck-token',
        },
        body: JSON.stringify({}),
      });
      assert.equal(validAppCheckNoAuth.status, 401);
      const authGuardBody = (await validAppCheckNoAuth.json()) as { error: string };
      assert.match(authGuardBody.error, /Authentication token is required/i);

      const verifyNoToken = await fetch(`${url}/api/certificates/verify?code=VER-TEST123`);
      assert.equal(verifyNoToken.status, 401);
    } finally {
      await closeServer(strictServer);
    }
  });

  test('enforces Stripe webhook signature, HMAC integrity, and 300s replay window', async () => {
    const unconfigured = await fetch(`${baseUrl}/api/payments/webhook/stripe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: 'evt_1' }),
    });
    assert.equal(unconfigured.status, 503);

    const secret = 'whsec_test_secret_value_for_unit_tests';
    const webhookApp = await createWaxbaroApp({
      skipVite: true,
      env: { NODE_ENV: 'development', STRIPE_WEBHOOK_SECRET: secret },
      firebaseDeps: createTestFirebaseDeps(),
    });
    const webhookServer = await new Promise<Server>((resolve) => {
      const s = webhookApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = webhookServer.address();
      const whUrl = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      const payload = JSON.stringify({ id: 'evt_test_123', type: 'checkout.session.completed' });

      const missingSig = await fetch(`${whUrl}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: payload,
      });
      assert.equal(missingSig.status, 400);

      const oldTs = Math.floor(Date.now() / 1000) - 600;
      const staleSig = crypto.createHmac('sha256', secret).update(`${oldTs}.${payload}`).digest('hex');
      const staleRes = await fetch(`${whUrl}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${oldTs},v1=${staleSig}`,
        },
        body: payload,
      });
      assert.equal(staleRes.status, 400);

      const freshTs = Math.floor(Date.now() / 1000);
      const badHmacRes = await fetch(`${whUrl}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${freshTs},v1=${'0'.repeat(64)}`,
        },
        body: payload,
      });
      assert.equal(badHmacRes.status, 400);

      const validSig = crypto.createHmac('sha256', secret).update(`${freshTs}.${payload}`).digest('hex');
      const validRes = await fetch(`${whUrl}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${freshTs},v1=${validSig}`,
        },
        body: payload,
      });
      assert.equal(validRes.status, 200);
      const json = (await validRes.json()) as { received: boolean; duplicate: boolean; fulfillmentEnabled: boolean };
      assert.equal(json.received, true);
      assert.equal(json.duplicate, false);
      assert.equal(json.fulfillmentEnabled, false);

      // Replaying the same Stripe event.id MUST be detected as duplicate/idempotent
      const replayRes = await fetch(`${whUrl}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${freshTs},v1=${validSig}`,
        },
        body: payload,
      });
      assert.equal(replayRes.status, 200);
      const replayJson = (await replayRes.json()) as { received: boolean; duplicate: boolean; fulfillmentEnabled: boolean };
      assert.equal(replayJson.received, true);
      assert.equal(replayJson.duplicate, true);
      assert.equal(replayJson.fulfillmentEnabled, false);

      // Missing event.id MUST fail validation (400)
      const noIdPayload = JSON.stringify({ type: 'checkout.session.completed' });
      const noIdSig = crypto.createHmac('sha256', secret).update(`${freshTs}.${noIdPayload}`).digest('hex');
      const noIdRes = await fetch(`${whUrl}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'stripe-signature': `t=${freshTs},v1=${noIdSig}`,
        },
        body: noIdPayload,
      });
      assert.equal(noIdRes.status, 400);
    } finally {
      await closeServer(webhookServer);
    }
  });

  test('enforces sliding-window rate limits with 429 and Retry-After header', async () => {
    const strictApp = await createWaxbaroApp({
      skipVite: true,
      rateLimitWindowMs: 60_000,
      rateLimitMax: 3,
      emailRateLimitMax: 2,
      firebaseDeps: createTestFirebaseDeps(),
    });
    const strictServer = await new Promise<Server>((resolve) => {
      const s = strictApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = strictServer.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      let sawRateLimit = false;
      let retryAfter = '';
      for (let i = 0; i < 4; i++) {
        const res = await fetch(`${url}/api/certificates/send-email`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        if (res.status === 429) {
          sawRateLimit = true;
          retryAfter = res.headers.get('retry-after') || '';
          break;
        }
      }
      assert.equal(sawRateLimit, true);
      assert.ok(Number(retryAfter) >= 1);
    } finally {
      await closeServer(strictServer);
    }
  });

  test('blocks malicious URL probes and injection payloads while protecting admin security endpoints', async () => {
    const envProbe = await fetch(`${baseUrl}/.env`);
    assert.equal(envProbe.status, 403);

    const sqliQuery = await fetch(`${baseUrl}/api/health?q=${encodeURIComponent("' OR 1=1 UNION SELECT * FROM users--")}`);
    assert.equal(sqliQuery.status, 403);

    const nosqlBody = await fetch(`${baseUrl}/api/certificates/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ courseId: { $gt: '' } }),
    });
    assert.equal(nosqlBody.status, 400);

    const reportRes = await fetch(`${baseUrl}/api/security/report`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        threatType: 'failed_login',
        targetPath: '/login',
        attemptedEmail: 'probe@example.com',
        clientTimezone: 'Africa/Mogadishu',
      }),
    });
    assert.equal(reportRes.status, 202);

    const unauthEvents = await fetch(`${baseUrl}/api/admin/security-events`);
    assert.equal(unauthEvents.status, 401);

    const unauthBlock = await fetch(`${baseUrl}/api/admin/security-blocks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ipHash: 'abcdef123456', action: 'block' }),
    });
    assert.equal(unauthBlock.status, 401);
  });
});

describe('Input Sanitization, XSS & NoSQL Operator Injection Defense', () => {
  test('sanitizeUrl rejects dangerous schemes, protocol-relative URLs, and control chars', () => {
    assert.equal(sanitizeUrl('javascript:alert(1)'), '');
    assert.equal(sanitizeUrl('data:text/html,<script>alert(1)</script>'), '');
    assert.equal(sanitizeUrl('vbscript:msgbox(1)'), '');
    assert.equal(sanitizeUrl('//attacker.example/login'), '');
    assert.equal(sanitizeUrl('/\\attacker.example/login'), '');
    assert.equal(sanitizeUrl('https://waxbaro.edu\r\nInjected: 1'), '');
    assert.equal(sanitizeUrl('https://waxbaro.edu/courses/intro'), 'https://waxbaro.edu/courses/intro');
    assert.equal(sanitizeUrl('/verify?code=VER-123'), '/verify?code=VER-123');
  });

  test('sanitizeEmail blocks mailto header/query injection', () => {
    assert.equal(sanitizeEmail('support@waxbaro.edu?bcc=evil@attacker.com'), '');
    assert.equal(sanitizeEmail('support@waxbaro.edu\r\nBcc:evil@x.com'), '');
    assert.equal(sanitizeEmail('support@waxbaro.edu'), 'support@waxbaro.edu');
  });

  test('sanitizeImageUrl rejects SVG scripts and allows safe image formats', () => {
    assert.equal(sanitizeImageUrl('data:image/svg+xml;base64,PHN2ZyBvbmxvYWQ9YWxlcnQoMSk+'), '');
    assert.equal(sanitizeImageUrl('data:image/png;base64,iVBORw0KGgo='), 'data:image/png;base64,iVBORw0KGgo=');
    assert.equal(sanitizeImageUrl('https://cdn.waxbaro.edu/cover.webp'), 'https://cdn.waxbaro.edu/cover.webp');
  });

  test('parseYouTubeUrl rejects non-YouTube domains and malformed IDs', () => {
    assert.equal(parseYouTubeUrl('javascript:alert(1)').valid, false);
    assert.equal(parseYouTubeUrl('https://evil.example/watch?v=dQw4w9WgXcQ').valid, false);
    assert.equal(parseYouTubeUrl('https://youtu.be/../admin').valid, false);
    const valid = parseYouTubeUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    assert.equal(valid.valid, true);
    if (valid.valid) assert.equal(valid.videoId, 'dQw4w9WgXcQ');
  });

  test('Zod schemas reject MongoDB/NoSQL operator objects, invalid ranges, and malformed IDs', () => {
    const operatorInjectedCourse = courseSchema.safeParse({
      title: { $gt: '' },
      subtitle: 'Learn full-stack engineering cleanly',
      description: 'A comprehensive course covering modern TypeScript and Firebase security.',
      categoryId: 'cat_1',
      level: 'Beginner',
      language: 'English',
      price: 49,
    });
    assert.equal(operatorInjectedCourse.success, false);

    const negativePriceCourse = courseSchema.safeParse({
      title: 'Valid Course Title',
      subtitle: 'Valid subtitle here',
      description: 'Valid description with more than twenty characters inside.',
      categoryId: '../admin',
      level: 'Beginner',
      language: 'English',
      price: -100,
    });
    assert.equal(negativePriceCourse.success, false);

    const validCourse = courseSchema.safeParse({
      title: 'TypeScript Security Foundations',
      subtitle: 'Practical defensive engineering for web applications',
      description: 'Build production-grade TypeScript systems with strict validation and access control.',
      categoryId: 'cat_security',
      level: 'Intermediate',
      language: 'English',
      price: 29,
    });
    assert.equal(validCourse.success, true);

    assert.equal(
      quizSchema.safeParse({
        sectionId: 'sec_1',
        title: 'Security Quiz',
        passingScore: 150,
        timeLimitMinutes: 20,
        maxAttempts: 3,
      }).success,
      false
    );

    assert.equal(
      lessonSchema.safeParse({
        sectionId: 'sec_1',
        title: 'Lesson 1',
        contentType: 'video',
        videoUrl: 'https://evil.example/video.mp4',
        order: 1,
        isPreview: false,
      }).success,
      false
    );

    assert.equal(submissionSchema.safeParse({ filePath: '', notes: 'hello' }).success, false);
    assert.equal(reviewSchema.safeParse({ rating: 6, comment: 'Great course!' }).success, false);
    assert.equal(
      contactSchema.safeParse({
        name: 'Alice',
        email: { $ne: null },
        subject: 'Help',
        body: 'Valid message body of sufficient length.',
      }).success,
      false
    );
    assert.equal(
      testimonialSchema.safeParse({
        authorName: 'Student One',
        authorRole: 'Developer',
        quote: 'This course helped me secure my production web application effectively.',
        rating: 5,
        status: 'published',
      }).success,
      true
    );
  });

  test('evaluatePasswordStrength enforces hard passwords and parseFriendlyError hides raw Firebase Auth codes', () => {
    assert.equal(evaluatePasswordStrength('123456').isStrong, false);
    assert.equal(evaluatePasswordStrength('password123').isStrong, false);
    assert.equal(evaluatePasswordStrength('Password123').isStrong, false);
    assert.equal(evaluatePasswordStrength('W@xbaro2026!').isStrong, true);

    const authErr = Object.assign(new Error('Firebase: Error (auth/invalid-credential).'), {
      code: 'auth/invalid-credential',
    });
    const friendly = parseFriendlyError(authErr);
    assert.equal(friendly.includes('Firebase:'), false);
    assert.equal(friendly.includes('auth/'), false);
    assert.match(friendly, /Incorrect email or password/i);

    const rawMsgErr = new Error('Firebase: Error (auth/too-many-requests).');
    const friendlyRate = parseFriendlyError(rawMsgErr);
    assert.equal(friendlyRate.includes('Firebase:'), false);
    assert.match(friendlyRate, /Too many failed attempts/i);
  });

  test('threatDetector identifies SQLi, XSS, NoSQL, path traversal, device names, masked IPs, and CSV safety', () => {
    assert.equal(detectStringThreat("' OR 1=1--")?.threatType, 'sql_injection');
    assert.equal(detectStringThreat('UNION ALL SELECT username FROM users')?.threatType, 'sql_injection');
    assert.equal(detectStringThreat('<script>alert(1)</script>')?.threatType, 'xss_attempt');
    assert.equal(detectStringThreat('/../../etc/passwd')?.threatType, 'path_traversal');
    assert.equal(detectStringThreat('; cat /etc/shadow')?.threatType, 'command_injection');
    assert.equal(detectPayloadThreat({ filter: { $ne: null } })?.threatType, 'nosql_injection');
    assert.equal(detectStringThreat('Introduction to Numerical Methods'), null);

    const mobile = parseDeviceInfo('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile Safari/604.1');
    assert.equal(mobile.os, 'iOS');
    assert.equal(mobile.isAutomated, false);

    const scanner = parseDeviceInfo('sqlmap/1.8');
    assert.equal(scanner.isAutomated, true);

    assert.equal(maskIpAddress('197.231.14.88'), '197.231.14.xxx');
    assert.equal(sanitizeCsvCell('=cmd|calc'), `"'=cmd|calc"`);
  });
});

describe('Firebase Rules Static Security Policy Verification', () => {
  const firestoreRules = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
  const storageRules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');

  test('firestore.rules enforces custom-claim admin, suspension blocking, locks lessonProgress/quizAttempts/certificates, and validates submissions & manual payments', () => {
    assert.match(firestoreRules, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
    assert.match(firestoreRules, /function isNotSuspended\(\)[\s\S]*?request\.auth\.token\.get\('suspended', false\) == false[\s\S]*?data\.get\('status', ''\) != 'suspended'/);
    assert.match(firestoreRules, /function isSignedIn\(\)\s*\{[\s\S]*?isNotSuspended\(\)/);
    assert.match(firestoreRules, /function isVerified\(\)\s*\{\s*return isSignedIn\(\) && request\.auth\.token\.get\('email_verified', false\) == true;\s*\}/);
    assert.equal(firestoreRules.includes('shaakir335@gmail.com'), false);
    assert.match(firestoreRules, /function isAdmin\(\)\s*\{[\s\S]*?request\.auth\.token\.get\('admin', false\) == true \|\|\s*request\.auth\.token\.get\('role', ''\) == 'admin'/);
    assert.match(firestoreRules, /match \/admins\/\{adminId\}[\s\S]*?allow create, update, delete: if false;/);
    assert.match(firestoreRules, /match \/lessonProgress\/\{progressId\}[\s\S]*?allow create, update, delete: if false;/);
    assert.match(firestoreRules, /match \/quizAttempts\/\{attemptId\}[\s\S]*?allow create, update, delete: if false;/);
    assert.match(firestoreRules, /match \/certificates\/\{certificateId\}[\s\S]*?allow create, update, delete: if false;/);
    assert.match(firestoreRules, /function isValidSubmissionFilePath\(/);
    assert.match(firestoreRules, /match \/enrollments\/\{enrollmentId\}[\s\S]*?incoming\(\)\.status == existing\(\)\.status &&[\s\S]*?hasOnly\(\['lastLessonId'\]\)/);
    assert.equal(firestoreRules.includes("resource.data.role in ['instructor', 'student', 'admin']"), false);
    assert.match(firestoreRules, /match \/publicProfiles\/\{userId\}[\s\S]*?allow list: if resource\.data\.role == 'instructor'/);
    assert.match(firestoreRules, /match \/notifications\/\{notificationId\}[\s\S]*?isCourseInstructor\(incoming\(\)\.courseId\) &&[\s\S]*?isEnrolled\(incoming\(\)\.courseId, incoming\(\)\.userId\)/);
    assert.match(firestoreRules, /match \/payments\/\{paymentId\}[\s\S]*?incoming\(\)\.provider in \['evc_plus', 'zaad', 'sahal'\][\s\S]*?incoming\(\)\.status == 'pending_verification'[\s\S]*?incoming\(\)\.amount == courseDoc\(incoming\(\)\.courseId\)\.data\.price/);
    assert.match(firestoreRules, /match \/securityEvents\/\{eventId\}[\s\S]*?allow get, list: if isAdmin\(\);[\s\S]*?allow create, update, delete: if false;/);
    assert.match(firestoreRules, /match \/securityBlocks\/\{blockId\}[\s\S]*?allow get, list: if isAdmin\(\);[\s\S]*?allow create, update, delete: if false;/);
    const instructorFnMatch = firestoreRules.match(/function isInstructorUser\(uid\)\s*\{[\s\S]*?\}/);
    assert.ok(instructorFnMatch);
    assert.match(instructorFnMatch[0], /request\.auth\.token\.get\('role', ''\) == 'instructor'/);
    assert.equal(instructorFnMatch[0].includes('users/$(uid)'), false);
    assert.equal(firestoreRules.includes('certificateSignatureUrl'), false);
    assert.match(firestoreRules, /match \/answerKeys\/\{questionId\}\s*\{\s*allow read, write: if false;\s*\}/);
    assert.match(firestoreRules, /match \/submissionFiles\/\{submissionId\}\s*\{\s*allow read, write: if false;\s*\}/);
    assert.match(firestoreRules, /match \/contactMessages\/\{messageId\}[\s\S]*?allow create: if false;/);
    assert.match(firestoreRules, /match \/newsletterSubscriptions\/\{subscriptionId\}[\s\S]*?allow create: if false;/);
  });

  test('storage.rules enforces custom-claim admin, suspension blocking, non-empty uploads, and locks down thumbnails, signatures, course materials, and certificates', () => {
    assert.equal(storageRules.includes('shaakir335@gmail.com'), false);
    assert.match(storageRules, /function isSignedIn\(\)\s*\{[\s\S]*?request\.auth\.token\.get\('email_verified', false\) == true &&[\s\S]*?request\.auth\.token\.get\('suspended', false\) == false/);
    assert.match(storageRules, /function isAdmin\(\)\s*\{[\s\S]*?request\.auth\.token\.get\('admin', false\) == true \|\|\s*request\.auth\.token\.get\('role', ''\) == 'admin'/);
    assert.match(storageRules, /request\.resource\.size > 0/);
    assert.match(storageRules, /match \/signatures\/\{userId\}\/\{fileName\}[\s\S]*?allow read: if isSignedIn\(\) && \(request\.auth\.uid == userId \|\| isAdmin\(\)\);/);
    assert.match(storageRules, /match \/thumbnails\/\{courseId\}\/\{fileName\}[\s\S]*?allow write: if isAdmin\(\) && isValidImage\(\);/);
    assert.match(storageRules, /match \/course-materials\/\{courseId\}\/\{lessonId\}\/\{fileName\}[\s\S]*?allow read: if isAdmin\(\);[\s\S]*?allow write: if isAdmin\(\)/);
    assert.match(storageRules, /match \/certificates\/\{studentId\}\/\{fileName\}[\s\S]*?allow read: if isSignedIn\(\) && \(request\.auth\.uid == studentId \|\| isAdmin\(\)\);[\s\S]*?allow write: if isAdmin\(\)/);
  });
});

describe('Production Startup, Credential & Quiz Encryption Validation', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const makeServiceAccountJson = (overrides: Record<string, unknown> = {}) =>
    JSON.stringify({
      type: 'service_account',
      project_id: 'waxbaro',
      private_key_id: 'key_test_1',
      private_key: privateKey,
      client_email: 'firebase-adminsdk@waxbaro.iam.gserviceaccount.com',
      client_id: '1234567890',
      ...overrides,
    });

  const validSealSecret = 'prod-quiz-seal-secret-with-more-than-32-chars!';

  test('rejects missing Firebase Admin credentials in production without fallback', async () => {
    const env: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      QUIZ_SEAL_SECRET: validSealSecret,
    };
    assert.throws(() => validateRuntimeConfig(env), /FIREBASE_SERVICE_ACCOUNT_JSON/);
    await assert.rejects(
      () => createWaxbaroApp({ skipVite: true, env, firebaseAppName: 'prod-missing-creds' }),
      /FIREBASE_SERVICE_ACCOUNT_JSON/
    );
  });

  test('rejects malformed Firebase Admin credentials without leaking private key or JSON content', async () => {
    const badJsonEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      FIREBASE_SERVICE_ACCOUNT_JSON: '{not-valid-json-SECRET-MARKER',
      QUIZ_SEAL_SECRET: validSealSecret,
    };
    assert.throws(() => validateRuntimeConfig(badJsonEnv), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /malformed/i);
      assert.equal(err.message.includes('SECRET-MARKER'), false);
      return true;
    });

    const badPemEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      FIREBASE_SERVICE_ACCOUNT_JSON: makeServiceAccountJson({
        private_key: '-----BEGIN PRIVATE KEY-----\nINVALID_KEY_DATA\n-----END PRIVATE KEY-----',
      }),
      QUIZ_SEAL_SECRET: validSealSecret,
    };
    assert.throws(() => validateRuntimeConfig(badPemEnv), (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /invalid or corrupted private_key/i);
      assert.equal(err.message.includes('INVALID_KEY_DATA'), false);
      return true;
    });
  });

  test('rejects service account JSON whose project_id mismatches FIREBASE_PROJECT_ID', async () => {
    const mismatchEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      FIREBASE_SERVICE_ACCOUNT_JSON: makeServiceAccountJson({ project_id: 'different-firebase-project' }),
      QUIZ_SEAL_SECRET: validSealSecret,
    };
    assert.throws(() => validateRuntimeConfig(mismatchEnv), /does not match FIREBASE_PROJECT_ID/);
    await assert.rejects(
      () => createWaxbaroApp({ skipVite: true, env: mismatchEnv, firebaseAppName: 'prod-mismatch' }),
      /does not match FIREBASE_PROJECT_ID/
    );
  });

  test('rejects missing, placeholder, or short QUIZ_SEAL_SECRET in production', async () => {
    const missingSecretEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      FIREBASE_SERVICE_ACCOUNT_JSON: makeServiceAccountJson(),
    };
    assert.throws(() => validateRuntimeConfig(missingSecretEnv), /QUIZ_SEAL_SECRET/);

    const shortSecretEnv: NodeJS.ProcessEnv = {
      ...missingSecretEnv,
      QUIZ_SEAL_SECRET: 'too-short-secret-20chars',
    };
    assert.throws(() => validateRuntimeConfig(shortSecretEnv), /at least 32 characters/);

    const placeholderSecretEnv: NodeJS.ProcessEnv = {
      ...missingSecretEnv,
      QUIZ_SEAL_SECRET: 'MY_QUIZ_SEAL_SECRET',
    };
    assert.throws(() => validateRuntimeConfig(placeholderSecretEnv), /placeholder/i);
  });

  test('accepts valid production configuration (raw and base64) and preserves cross-restart quiz decryption', async () => {
    const prodEnvRaw: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      FIREBASE_SERVICE_ACCOUNT_JSON: makeServiceAccountJson(),
      QUIZ_SEAL_SECRET: validSealSecret,
      APP_URL: 'https://waxbaroacadamy.netlify.app',
      PORT: '8080',
    };
    const cfg1 = validateRuntimeConfig(prodEnvRaw);
    assert.equal(cfg1.isProduction, true);
    assert.equal(cfg1.usingEphemeralQuizKey, false);
    assert.equal(cfg1.firebaseProjectId, 'waxbaro');
    assert.equal(cfg1.port, 8080);

    const sealed = sealAnswerPayload({ questionId: 'q_1', correctAnswer: '42', points: 10 }, cfg1.quizSealKey);

    const prodEnvBase64Restart: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      FIREBASE_SERVICE_ACCOUNT_JSON: Buffer.from(makeServiceAccountJson(), 'utf8').toString('base64'),
      QUIZ_SEAL_SECRET: validSealSecret,
    };
    const cfg2 = validateRuntimeConfig(prodEnvBase64Restart);
    const unsealed = unsealAnswerPayload(sealed, cfg2.quizSealKey);
    assert.deepEqual(unsealed, { questionId: 'q_1', correctAnswer: '42', points: 10 });

    const appName = 'prod-valid-test-app';
    const app = await createWaxbaroApp({
      skipVite: true,
      env: prodEnvRaw,
      firebaseAppName: appName,
      firebaseDeps: {
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });
    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      const health = await fetch(`${url}/api/health`);
      assert.equal(health.status, 200);
    } finally {
      await closeServer(srv);
      await cleanupFirebaseApps();
    }
  });

  test('preserves local development and Firebase Emulator fallback when NODE_ENV is not production', () => {
    const devCfg = validateRuntimeConfig({
      NODE_ENV: 'development',
      FIREBASE_AUTH_EMULATOR_HOST: '127.0.0.1:9099',
    });
    assert.equal(devCfg.isProduction, false);
    assert.equal(devCfg.firebaseProjectId, 'waxbaro');
    assert.equal(devCfg.firestoreDatabaseId, '(default)');
    assert.equal(devCfg.serviceAccount, null);
    assert.equal(devCfg.usingEphemeralQuizKey, true);
  });

  after(async () => {
    await cleanupFirebaseApps();
  });
});

describe('P0 Launch Blocker Regression Tests (Proxy/CORS, Suspension, Completion/Certificates, Payments)', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  const makeServiceAccountJson = () =>
    JSON.stringify({
      type: 'service_account',
      project_id: 'waxbaro',
      private_key_id: 'key_p0_test',
      private_key: privateKey,
      client_email: 'firebase-adminsdk@waxbaro.iam.gserviceaccount.com',
      client_id: '1234567890',
    });

  const validSealSecret = 'prod-p0-regression-secret-with-more-than-32-chars!';

  test('P0-1: Netlify proxy builder validates backend URL and places /api/* strictly above SPA catch-all', () => {
    assert.throws(() => validateRenderBackendUrl('https://YOUR_BACKEND_URL'), /placeholder/i);
    assert.throws(() => validateRenderBackendUrl('http://waxbaro-api.onrender.com'), /https/i);
    assert.throws(() => validateRenderBackendUrl('https://waxbaro-api.onrender.com/api'), /origin only/i);

    assert.equal(validateRenderBackendUrl('https://waxbaro-api.onrender.com/'), 'https://waxbaro-api.onrender.com');

    const redirectsWithBackend = buildNetlifyRedirectsContent('https://waxbaro-api.onrender.com');
    const lines = redirectsWithBackend.trim().split('\n');
    assert.equal(lines.length, 2);
    assert.equal(lines[0], '/api/*  https://waxbaro-api.onrender.com/api/:splat  200!');
    assert.equal(lines[1], '/*  /index.html  200');

    const redirectsDefault = buildNetlifyRedirectsContent();
    assert.equal(redirectsDefault.trim(), '/*  /index.html  200');

    const netlifyToml = fs.readFileSync(path.resolve(process.cwd(), 'netlify.toml'), 'utf8');
    assert.equal(/^\s*from\s*=\s*"\/\*"/m.test(netlifyToml), false);
  });

  test('P0-1: Strict Express CORS allowlists configured origins and rejects untrusted or wildcard origins', async () => {
    assert.throws(
      () =>
        validateRuntimeConfig({
          NODE_ENV: 'production',
          FIREBASE_PROJECT_ID: 'waxbaro',
          FIREBASE_SERVICE_ACCOUNT_JSON: makeServiceAccountJson(),
          QUIZ_SEAL_SECRET: validSealSecret,
          CORS_ALLOWED_ORIGINS: '*',
        }),
      /wildcard/i
    );

    const prodApp = await createWaxbaroApp({
      skipVite: true,
      env: {
        NODE_ENV: 'production',
        FIREBASE_PROJECT_ID: 'waxbaro',
        FIREBASE_SERVICE_ACCOUNT_JSON: makeServiceAccountJson(),
        QUIZ_SEAL_SECRET: validSealSecret,
        APP_URL: 'https://waxbaroacadamy.netlify.app',
        CORS_ALLOWED_ORIGINS: 'https://portal.waxbaro.edu',
      },
      firebaseAppName: 'p0-cors-prod-app',
      firebaseDeps: {
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });
    const prodServer = await new Promise<Server>((resolve) => {
      const s = prodApp.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = prodServer.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';

      // Allowed production frontend origin (preflight & GET)
      const preflightAllowed = await fetch(`${url}/api/health`, {
        method: 'OPTIONS',
        headers: {
          Origin: 'https://waxbaroacadamy.netlify.app',
          'Access-Control-Request-Method': 'POST',
          'Access-Control-Request-Headers': 'Authorization, X-Firebase-AppCheck, Content-Type',
        },
      });
      assert.equal(preflightAllowed.status, 204);
      assert.equal(preflightAllowed.headers.get('access-control-allow-origin'), 'https://waxbaroacadamy.netlify.app');
      assert.match(preflightAllowed.headers.get('access-control-allow-headers') || '', /Authorization/i);
      assert.match(preflightAllowed.headers.get('access-control-allow-headers') || '', /X-Firebase-AppCheck/i);

      const getAllowedSecondary = await fetch(`${url}/api/health`, {
        headers: { Origin: 'https://portal.waxbaro.edu' },
      });
      assert.equal(getAllowedSecondary.status, 200);
      assert.equal(getAllowedSecondary.headers.get('access-control-allow-origin'), 'https://portal.waxbaro.edu');

      // Localhost must NOT be implicitly allowed in production
      const localhostInProd = await fetch(`${url}/api/health`, {
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(localhostInProd.status, 403);
      assert.equal(localhostInProd.headers.get('access-control-allow-origin'), null);

      // Arbitrary untrusted origin must be rejected
      const evilOrigin = await fetch(`${url}/api/payments/providers`, {
        headers: { Origin: 'https://evil-attacker.example' },
      });
      assert.equal(evilOrigin.status, 403);
      assert.equal(evilOrigin.headers.get('access-control-allow-origin'), null);
    } finally {
      await closeServer(prodServer);
      await cleanupFirebaseApps();
    }
  });

  test('P0-2: Enforces revoked/disabled/suspended token checks and admin suspension/reactivation controls', async () => {
    const verifyCalls: Array<{ token: string; checkRevoked?: boolean }> = [];
    const userRecords = new Map<string, { email: string; customClaims: Record<string, unknown>; disabled: boolean }>([
      ['admin_1', { email: 'admin@waxbaro.edu', customClaims: { role: 'admin', admin: true }, disabled: false }],
      ['student_1', { email: 'student@waxbaro.edu', customClaims: { role: 'student', admin: false }, disabled: false }],
      ['instructor_1', { email: 'inst@waxbaro.edu', customClaims: { role: 'instructor', admin: false }, disabled: false }],
    ]);
    const userStatuses = new Map<string, string>([
      ['admin_1', 'active'],
      ['student_1', 'active'],
      ['instructor_1', 'active'],
    ]);
    let revokedCount = 0;

    const makeDecoded = (uid: string, overrides: Record<string, unknown> = {}): DecodedIdToken => {
      const rec = userRecords.get(uid);
      return {
        uid,
        email: rec?.email || `${uid}@waxbaro.edu`,
        email_verified: true,
        aud: 'waxbaro',
        auth_time: Math.floor(Date.now() / 1000),
        exp: Math.floor(Date.now() / 1000) + 3600,
        firebase: { identities: {}, sign_in_provider: 'password' },
        iat: Math.floor(Date.now() / 1000),
        iss: 'https://securetoken.google.com/waxbaro',
        sub: uid,
        ...(rec?.customClaims || {}),
        ...overrides,
      } as DecodedIdToken;
    };

    const app = await createWaxbaroApp({
      skipVite: true,
      firebaseDeps: {
        skipAdminInit: true,
        verifyIdToken: async (token, checkRevoked) => {
          verifyCalls.push({ token, checkRevoked });
          if (token === 'admin-token') return makeDecoded('admin_1');
          if (token === 'instructor-token') return makeDecoded('instructor_1');
          if (token === 'student-token') return makeDecoded('student_1');
          if (token === 'student-suspended-claim') return makeDecoded('student_1', { suspended: true });
          if (token === 'revoked-token') {
            throw Object.assign(new Error('Token revoked'), { code: 'auth/id-token-revoked' });
          }
          if (token === 'disabled-token') {
            throw Object.assign(new Error('User disabled'), { code: 'auth/user-disabled' });
          }
          throw new Error('Invalid token');
        },
        getUserStatus: async (uid) => userStatuses.get(uid) || null,
        adminAuthActions: {
          getUser: async (uid) => {
            const rec = userRecords.get(uid);
            if (!rec) throw new Error('User not found');
            return rec;
          },
          setCustomUserClaims: async (uid, claims) => {
            const rec = userRecords.get(uid);
            if (rec) rec.customClaims = claims;
          },
          updateUser: async (uid, props) => {
            const rec = userRecords.get(uid);
            if (rec && props.disabled !== undefined) rec.disabled = props.disabled;
          },
          revokeRefreshTokens: async () => {
            revokedCount += 1;
          },
          writeUserRoleState: async ({ uid, status }) => {
            if (status) userStatuses.set(uid, status);
          },
        },
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });

    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';

      // 1. Revoked / disabled / suspended claim rejected and checkRevoked=true verified
      const revokedRes = await fetch(`${url}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer revoked-token' },
        body: JSON.stringify({ provider: 'evc_plus', courseId: 'c1' }),
      });
      assert.equal(revokedRes.status, 401);
      assert.equal(verifyCalls.some((c) => c.token === 'revoked-token' && c.checkRevoked === true), true);

      const disabledRes = await fetch(`${url}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer disabled-token' },
        body: JSON.stringify({ provider: 'evc_plus', courseId: 'c1' }),
      });
      assert.equal(disabledRes.status, 403);

      const claimSuspendedRes = await fetch(`${url}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-suspended-claim' },
        body: JSON.stringify({ provider: 'evc_plus', courseId: 'c1' }),
      });
      assert.equal(claimSuspendedRes.status, 403);

      // 2. Non-admin cannot suspend admins or other users
      const instSuspendAdminRes = await fetch(`${url}/api/admin/users/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer instructor-token' },
        body: JSON.stringify({ targetUid: 'admin_1', role: 'admin', status: 'suspended' }),
      });
      assert.equal(instSuspendAdminRes.status, 403);

      // 3. Admin suspending student_1 disables Auth account, revokes refresh tokens, and sets suspended claim + status
      const suspendRes = await fetch(`${url}/api/admin/users/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
        body: JSON.stringify({ targetUid: 'student_1', role: 'student', status: 'suspended' }),
      });
      assert.equal(suspendRes.status, 200);
      const suspendBody = (await suspendRes.json()) as { disabled: boolean; revokedRefreshTokens: boolean };
      assert.equal(suspendBody.disabled, true);
      assert.equal(suspendBody.revokedRefreshTokens, true);
      assert.equal(userRecords.get('student_1')?.disabled, true);
      assert.equal(userRecords.get('student_1')?.customClaims.suspended, true);
      assert.equal(revokedCount, 1);

      // Even if a client still presented an unrevoked token, Firestore status=='suspended' rejects it
      const postSuspendRes = await fetch(`${url}/api/payments/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-token' },
        body: JSON.stringify({ provider: 'evc_plus', courseId: 'c1' }),
      });
      assert.equal(postSuspendRes.status, 403);

      // 4. Reactivating clears disabled flag & suspended claim cleanly
      const reactivateRes = await fetch(`${url}/api/admin/users/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
        body: JSON.stringify({ targetUid: 'student_1', role: 'student', status: 'active' }),
      });
      assert.equal(reactivateRes.status, 200);
      assert.equal(userRecords.get('student_1')?.disabled, false);
      assert.equal(userRecords.get('student_1')?.customClaims.suspended, undefined);

      // 5. Admin self-suspension blocked
      const selfSuspendRes = await fetch(`${url}/api/admin/users/role`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer admin-token' },
        body: JSON.stringify({ targetUid: 'admin_1', role: 'admin', status: 'suspended' }),
      });
      assert.equal(selfSuspendRes.status, 400);
    } finally {
      await closeServer(srv);
    }
  });

  test('P0-3: Enforces watch_80 server-side progress, valid submission file paths, Storage object checks, and graded assignments before certificates', async () => {
    const progressStore = new Map<string, { progressId: string; studentId: string; courseId: string; lessonId: string; completed: boolean; lastPosition: number; watchedPercent: number; watchedSeconds?: number; sessionStartedAtMs?: number; lastHeartbeatAtMs?: number; updatedAtMs: number }>();
    let issuedCertCount = 0;
    let mockSubmission: { assignmentId: string; status: string; grade?: number; filePath: string } = {
      assignmentId: 'asg_1',
      status: 'submitted',
      filePath: 'fake-client-string.pdf',
    };
    let mockLessonWatchedPercent = 40;
    let mockLessonCompleted = false;

    const studentDecoded: DecodedIdToken = {
      uid: 'student_1',
      email: 'student1@waxbaro.edu',
      email_verified: true,
      role: 'student',
      aud: 'waxbaro',
      auth_time: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      firebase: { identities: {}, sign_in_provider: 'password' },
      iat: Math.floor(Date.now() / 1000),
      iss: 'https://securetoken.google.com/waxbaro',
      sub: 'student_1',
    };

    const app = await createWaxbaroApp({
      skipVite: true,
      firebaseDeps: {
        skipAdminInit: true,
        verifyIdToken: async (token) => {
          if (token === 'student-1-token') return studentDecoded;
          throw new Error('Unauthorized');
        },
        lessonProgressDeps: {
          isEnrolledOrStaff: async (_uid, _courseId) => ({ allowed: true, instructorId: 'inst_1' }),
          getLesson: async (_courseId, _lessonId) => ({
            completionRule: 'watch_80',
            durationSeconds: 300,
            title: 'Watch 80 Lesson',
          }),
          getProgress: async (progressId) => progressStore.get(progressId) || null,
          saveProgress: async (record) => {
            progressStore.set(record.progressId, record);
          },
        },
        certificateDeps: {
          getCourseData: async (courseId) => ({
            course: {
              courseId,
              title: 'Security Course',
              instructorId: 'inst_1',
              instructorName: 'Instructor One',
              certificateEnabled: true,
            },
            enrollmentStatus: 'active',
            existingCert: null,
            studentName: 'Student One',
            lessons: [{ lessonId: 'les_1', title: 'Watch 80 Lesson', completionRule: 'watch_80' }],
            progress: [{ lessonId: 'les_1', completed: mockLessonCompleted, watchedPercent: mockLessonWatchedPercent }],
            quizzes: [],
            attempts: [],
            assignments: [{ assignmentId: 'asg_1', title: 'Capstone', requiresApproval: true, passingGrade: 70 }],
            submissions: [mockSubmission],
            saveCertificate: async () => {
              issuedCertCount += 1;
            },
          }),
        },
        storageDeps: {
          getObjectMetadata: async (filePath) => {
            if (filePath === 'submissions/c1/asg_1/student_1/report.pdf') {
              return { exists: true, size: 12_345, contentType: 'application/pdf' };
            }
            return { exists: false, size: 0, contentType: '' };
          },
        },
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });

    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';

      // 1. Submission path validator rejects forged or cross-user paths
      assert.equal(isValidSubmissionFilePath('arbitrary-unverified-file.pdf'), false);
      assert.equal(isValidSubmissionFilePath('http://insecure.example/report.pdf'), false);
      assert.equal(
        isValidSubmissionFilePath('submissions/c1/asg_1/other_user/report.pdf', {
          courseId: 'c1',
          assignmentId: 'asg_1',
          studentId: 'student_1',
        }),
        false
      );
      assert.equal(
        isValidSubmissionFilePath('submissions/c1/asg_1/student_1/../student_2/report.pdf', {
          courseId: 'c1',
          assignmentId: 'asg_1',
          studentId: 'student_1',
        }),
        false
      );
      assert.equal(
        isValidSubmissionFilePath('submissions/c1/asg_1/student_1/report.pdf', {
          courseId: 'c1',
          assignmentId: 'asg_1',
          studentId: 'student_1',
        }),
        true
      );
      assert.equal(submissionSchema.safeParse({ filePath: 'not-a-valid-path.pdf', notes: 'ok' }).success, false);
      // Arbitrary external HTTPS URLs are now strictly rejected
      assert.equal(
        submissionSchema.safeParse({ filePath: 'https://firebasestorage.googleapis.com/v0/b/waxbaro/o/sub.pdf', notes: 'ok' }).success,
        false
      );
      assert.equal(
        submissionSchema.safeParse({ filePath: 'submissions/c1/asg_1/student_1/report.pdf', notes: 'ok' }).success,
        true
      );

      // 2. Forged single-request watch_80 completion rejected (403)
      const forgedProgress = await fetch(`${url}/api/lessons/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1-token' },
        body: JSON.stringify({
          courseId: 'c1',
          lessonId: 'les_1',
          lastPosition: 295,
          watchedPercent: 98,
          completedRequested: true,
        }),
      });
      assert.equal(forgedProgress.status, 403);

      // Seed server-accumulated watchedSeconds just below threshold; final 20s heartbeat over 15s wall clock legitimately reaches >=80%
      progressStore.set('student_1_les_1', {
        progressId: 'student_1_les_1',
        studentId: 'student_1',
        courseId: 'c1',
        lessonId: 'les_1',
        completed: false,
        lastPosition: 235,
        watchedPercent: 78,
        watchedSeconds: 235,
        sessionStartedAtMs: Date.now() - 250_000,
        lastHeartbeatAtMs: Date.now() - 15_000,
        updatedAtMs: Date.now() - 15_000,
      });

      const validProgress = await fetch(`${url}/api/lessons/progress`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1-token' },
        body: JSON.stringify({
          courseId: 'c1',
          lessonId: 'les_1',
          lastPosition: 255,
          watchedPercent: 99,
        }),
      });
      assert.equal(validProgress.status, 200);
      const validProgJson = (await validProgress.json()) as { progress: { completed: boolean; watchedPercent: number } };
      assert.equal(validProgJson.progress.completed, true);
      // Server computes 255/300 = 85%, ignoring client-supplied watchedPercent: 99
      assert.equal(validProgJson.progress.watchedPercent, 85);

      // 3. Certificate blocked when watch_80 watchedPercent < 80 or invalid submission path
      const certBadWatchRes = await fetch(`${url}/api/certificates/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1-token' },
        body: JSON.stringify({ courseId: 'c1' }),
      });
      assert.equal(certBadWatchRes.status, 403);
      const badWatchJson = (await certBadWatchRes.json()) as {
        requirements: { missingLessons: string[]; missingAssignments: string[] };
      };
      assert.equal(badWatchJson.requirements.missingLessons.length, 1);
      assert.equal(badWatchJson.requirements.missingAssignments.length, 1);

      // 4. Valid lesson progress + valid submission path, but ungraded assignment still blocks certificate (pendingApprovalAssignments)
      mockLessonCompleted = true;
      mockLessonWatchedPercent = 87;
      mockSubmission = {
        assignmentId: 'asg_1',
        status: 'submitted',
        filePath: 'submissions/c1/asg_1/student_1/report.pdf',
      };
      const certUngradedRes = await fetch(`${url}/api/certificates/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1-token' },
        body: JSON.stringify({ courseId: 'c1' }),
      });
      assert.equal(certUngradedRes.status, 403);
      const ungradedJson = (await certUngradedRes.json()) as {
        requirements: { pendingApprovalAssignments: string[] };
      };
      assert.deepEqual(ungradedJson.requirements.pendingApprovalAssignments, ['Capstone']);

      // 5. Graded but below passingGrade (50 < 70) still blocks certificate
      mockSubmission = {
        assignmentId: 'asg_1',
        status: 'graded',
        grade: 50,
        filePath: 'submissions/c1/asg_1/student_1/report.pdf',
      };
      const certFailingGradeRes = await fetch(`${url}/api/certificates/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1-token' },
        body: JSON.stringify({ courseId: 'c1' }),
      });
      assert.equal(certFailingGradeRes.status, 403);

      // 6. Graded >= passingGrade issues certificate (201)
      mockSubmission = {
        assignmentId: 'asg_1',
        status: 'graded',
        grade: 92,
        filePath: 'submissions/c1/asg_1/student_1/report.pdf',
      };
      const certSuccessRes = await fetch(`${url}/api/certificates/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1-token' },
        body: JSON.stringify({ courseId: 'c1' }),
      });
      assert.equal(certSuccessRes.status, 201);
      assert.equal(issuedCertCount, 1);
    } finally {
      await closeServer(srv);
    }
  });

  test('P0-4: Disables incomplete Stripe/PayPal checkout even when env secrets exist', async () => {
    const app = await createWaxbaroApp({
      skipVite: true,
      env: {
        NODE_ENV: 'development',
        STRIPE_SECRET_KEY: 'sk_test_fake_key_not_enabled',
        PAYPAL_CLIENT_ID: 'paypal_client_id',
        PAYPAL_CLIENT_SECRET: 'paypal_client_secret',
      },
      firebaseDeps: {
        ...createTestFirebaseDeps(),
        getUserStatus: async () => 'active',
      },
    });
    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';

      const providersRes = await fetch(`${url}/api/payments/providers`);
      assert.equal(providersRes.status, 200);
      const providers = (await providersRes.json()) as {
        stripe: { configured: boolean; automatedCheckoutEnabled: boolean };
        paypal: { configured: boolean; automatedCheckoutEnabled: boolean };
        mobileMoney: { verificationMode: string };
      };
      assert.equal(providers.stripe.configured, false);
      assert.equal(providers.stripe.automatedCheckoutEnabled, false);
      assert.equal(providers.paypal.configured, false);
      assert.equal(providers.paypal.automatedCheckoutEnabled, false);
      assert.equal(providers.mobileMoney.verificationMode, 'pending_verification');

      for (const provider of ['stripe', 'paypal']) {
        const res = await fetch(`${url}/api/payments/checkout`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: 'Bearer valid-test-id-token',
          },
          body: JSON.stringify({ provider, courseId: 'c1', amount: 0 }),
        });
        assert.equal(res.status, 503);
        const json = (await res.json()) as { automatedCheckoutEnabled: boolean; error: string };
        assert.equal(json.automatedCheckoutEnabled, false);
        assert.match(json.error, /disabled/i);
      }
    } finally {
      await closeServer(srv);
    }
  });
});

describe('Security Remediation Phase 2 Regression Tests', () => {
  const { privateKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  });

  function makeStudentDecoded(uid = 'student_p2'): DecodedIdToken {
    return {
      uid,
      email: `${uid}@waxbaro.edu`,
      email_verified: true,
      role: 'student',
      aud: 'waxbaro',
      auth_time: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      firebase: { identities: {}, sign_in_provider: 'password' },
      iat: Math.floor(Date.now() / 1000),
      iss: 'https://securetoken.google.com/waxbaro',
      sub: uid,
    };
  }

  test('Phase 1: Rejects invalid durations, rapid 2ms requests, seeking jumps, and manipulated client progress on watch_80 lessons', async () => {
    let fakeNow = 1_700_000_000_000;
    let currentDuration: number | undefined = 0;
    const store = new Map<string, {
      progressId: string;
      studentId: string;
      courseId: string;
      lessonId: string;
      completed: boolean;
      lastPosition: number;
      watchedPercent: number;
      watchedSeconds?: number;
      sessionStartedAtMs?: number;
      lastHeartbeatAtMs?: number;
      updatedAtMs: number;
    }>();

    const app = await createWaxbaroApp({
      skipVite: true,
      now: () => fakeNow,
      firebaseDeps: {
        skipAdminInit: true,
        verifyIdToken: async (token) => {
          if (token === 'student-token') return makeStudentDecoded();
          throw new Error('Unauthorized');
        },
        getUserStatus: async () => 'active',
        lessonProgressDeps: {
          isEnrolledOrStaff: async () => ({ allowed: true, instructorId: 'inst_1' }),
          getLesson: async () => ({
            completionRule: 'watch_80',
            durationSeconds: currentDuration,
            title: 'Test Video',
          }),
          getProgress: async (id) => store.get(id) || null,
          saveProgress: async (rec) => {
            store.set(rec.progressId, rec);
          },
        },
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });
    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      const send = (body: Record<string, unknown>) =>
        fetch(`${url}/api/lessons/progress`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-token' },
          body: JSON.stringify({ courseId: 'c1', lessonId: 'les_1', ...body }),
        });

      // Invalid durations rejected with 422
      for (const badDur of [0, -10, undefined, Number.NaN]) {
        currentDuration = badDur;
        const r = await send({ lastPosition: 10, watchedPercent: 100 });
        assert.equal(r.status, 422);
      }

      // durationSeconds = 2: two requests 2ms apart cannot complete
      currentDuration = 2;
      store.clear();
      const r2Start = await send({ lastPosition: 0, watchedPercent: 100, completedRequested: false });
      assert.equal(r2Start.status, 200);
      const r2StartJson = (await r2Start.json()) as { progress: { completed: boolean; watchedPercent: number } };
      assert.equal(r2StartJson.progress.completed, false);
      assert.equal(r2StartJson.progress.watchedPercent, 0);

      fakeNow += 2; // 2ms later
      const r2Rapid = await send({ lastPosition: 2, watchedPercent: 100, completedRequested: true });
      assert.equal(r2Rapid.status, 403);
      const r2RapidJson = (await r2Rapid.json()) as { watchedPercent: number };
      assert.equal(r2RapidJson.watchedPercent, 0);

      // durationSeconds = 25: two requests 2ms apart cannot complete, even with manipulated client timestamps
      currentDuration = 25;
      store.clear();
      const r25Start = await send({
        lastPosition: 0,
        watchedPercent: 100,
        updatedAtMs: fakeNow - 999_999,
        completedRequested: false,
      });
      assert.equal(r25Start.status, 200);
      assert.equal(((await r25Start.json()) as { progress: { watchedPercent: number } }).progress.watchedPercent, 0);

      fakeNow += 2;
      const r25Rapid = await send({
        lastPosition: 25,
        watchedPercent: 100,
        completedRequested: true,
      });
      assert.equal(r25Rapid.status, 403);

      // Seeking jump from 0 -> 25s after only 1s elapsed credits at most 2s (2.0x rate cap), NOT 25s
      store.clear();
      await send({ lastPosition: 0, watchedPercent: 0, completedRequested: false });
      fakeNow += 1000;
      const rSeek = await send({ lastPosition: 25, watchedPercent: 100, completedRequested: false });
      assert.equal(rSeek.status, 200);
      const seekJson = (await rSeek.json()) as { progress: { completed: boolean; watchedSeconds: number; watchedPercent: number } };
      assert.equal(seekJson.progress.completed, false);
      assert.equal(seekJson.progress.watchedSeconds, 2);
      assert.equal(seekJson.progress.watchedPercent, 8);

      // Legitimate playback across heartbeats reaches >= 80% and completes
      store.clear();
      await send({ lastPosition: 0, watchedPercent: 0 });
      fakeNow += 10_000;
      await send({ lastPosition: 10, watchedPercent: 40 });
      fakeNow += 10_000;
      const rLegit = await send({ lastPosition: 20, watchedPercent: 80, completedRequested: true });
      assert.equal(rLegit.status, 200);
      const legitJson = (await rLegit.json()) as { progress: { completed: boolean; watchedPercent: number } };
      assert.equal(legitJson.progress.completed, true);
      assert.equal(legitJson.progress.watchedPercent, 80);
    } finally {
      await closeServer(srv);
    }
  });

  test('Phase 2: Rejects external URLs and missing/invalid Storage objects before certificate issuance', async () => {
    let storageMeta = { exists: false, size: 0, contentType: '' };
    const app = await createWaxbaroApp({
      skipVite: true,
      firebaseDeps: {
        skipAdminInit: true,
        verifyIdToken: async (token) => {
          if (token === 'student-token') return makeStudentDecoded('student_1');
          throw new Error('Unauthorized');
        },
        getUserStatus: async () => 'active',
        storageDeps: {
          getObjectMetadata: async () => storageMeta,
        },
        certificateDeps: {
          getCourseData: async (courseId) => ({
            course: {
              courseId,
              title: 'Phase 2 Course',
              instructorId: 'inst_1',
              instructorName: 'Instructor',
              certificateEnabled: true,
            },
            enrollmentStatus: 'active',
            existingCert: null,
            studentName: 'Student One',
            lessons: [],
            progress: [],
            quizzes: [],
            attempts: [],
            assignments: [{ assignmentId: 'asg_1', title: 'Lab', requiresApproval: true, passingGrade: 60 }],
            submissions: [
              {
                assignmentId: 'asg_1',
                status: 'graded',
                grade: 90,
                filePath: 'submissions/c1/asg_1/student_1/lab.pdf',
              },
            ],
            saveCertificate: async () => {},
          }),
        },
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });
    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      assert.equal(isValidSubmissionFilePath('https://evil.example/file.pdf'), false);
      assert.equal(isValidSubmissionFilePath('https://firebasestorage.googleapis.com/v0/b/waxbaro/o/a.pdf'), false);

      const issue = () =>
        fetch(`${url}/api/certificates/issue`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-token' },
          body: JSON.stringify({ courseId: 'c1' }),
        });

      // Missing object
      storageMeta = { exists: false, size: 0, contentType: '' };
      assert.equal((await issue()).status, 403);

      // Empty object
      storageMeta = { exists: true, size: 0, contentType: 'application/pdf' };
      assert.equal((await issue()).status, 403);

      // Disallowed MIME type
      storageMeta = { exists: true, size: 500, contentType: 'text/html' };
      assert.equal((await issue()).status, 403);

      // Valid PDF object
      storageMeta = { exists: true, size: 500, contentType: 'application/pdf' };
      assert.equal((await issue()).status, 201);
    } finally {
      await closeServer(srv);
    }
  });

  test('Phase 3: Validates FIRESTORE_DATABASE_ID and project consistency checks', () => {
    const validSa = JSON.stringify({
      type: 'service_account',
      project_id: 'waxbaro',
      client_email: 'firebase-adminsdk@waxbaro.iam.gserviceaccount.com',
      private_key: privateKey,
    });
    const baseProdEnv = {
      NODE_ENV: 'production',
      FIREBASE_PROJECT_ID: 'waxbaro',
      FIREBASE_SERVICE_ACCOUNT_JSON: validSa,
      QUIZ_SEAL_SECRET: 'strong-production-secret-at-least-32-chars!',
      APP_URL: 'https://waxbaro.example',
    };

    assert.throws(() => validateRuntimeConfig({ ...baseProdEnv, FIRESTORE_DATABASE_ID: 'INVALID DB!' }), /FIRESTORE_DATABASE_ID/);
    assert.throws(() => validateRuntimeConfig({ ...baseProdEnv, EXPECTED_FIREBASE_PROJECT_ID: 'other-project' }), /EXPECTED_FIREBASE_PROJECT_ID/);
    assert.throws(() => validateRuntimeConfig({ ...baseProdEnv, VITE_FIREBASE_PROJECT_ID: 'gen-lang-client-0519759630' }), /VITE_FIREBASE_PROJECT_ID/);
    assert.throws(() => validateRuntimeConfig({ ...baseProdEnv, VITE_FIRESTORE_DATABASE_ID: 'ai-studio-24bf885e-2b7e-46d0-9341-b8f5711f60d2' }), /VITE_FIRESTORE_DATABASE_ID/);

    const okCfg = validateRuntimeConfig({
      ...baseProdEnv,
      FIRESTORE_DATABASE_ID: 'waxbaro-prod-db',
      VITE_FIRESTORE_DATABASE_ID: 'waxbaro-prod-db',
      VITE_FIREBASE_PROJECT_ID: 'waxbaro',
      EXPECTED_FIREBASE_PROJECT_ID: 'waxbaro',
    });
    assert.equal(okCfg.firestoreDatabaseId, 'waxbaro-prod-db');
  });

  test('Phase 4: Stripe webhook uses injected env secret, detects duplicates, rejects invalid/expired signatures, and fails closed in production on store failure', async () => {
    const webhookSecret = 'whsec_test_secret_phase4';
    const seen = new Set<string>();
    let shouldFailStore = false;
    let fakeNow = 1_700_000_000_000;

    const app = await createWaxbaroApp({
      skipVite: true,
      now: () => fakeNow,
      env: {
        NODE_ENV: 'development',
        STRIPE_WEBHOOK_SECRET: webhookSecret,
      },
      firebaseDeps: {
        skipAdminInit: true,
        webhookIdempotencyStore: {
          claimEvent: async (key) => {
            if (shouldFailStore) throw new Error('Firestore unavailable');
            if (seen.has(key)) return 'duplicate';
            seen.add(key);
            return 'claimed';
          },
        },
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });
    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    const missingSecretApp = await createWaxbaroApp({
      skipVite: true,
      env: { NODE_ENV: 'development' },
      firebaseDeps: { ...createTestFirebaseDeps() },
    });
    const missingSrv = await new Promise<Server>((resolve) => {
      const s = missingSecretApp.listen(0, '127.0.0.1', () => resolve(s));
    });

    const sign = (payload: string, tsSec: number, secret = webhookSecret) => {
      const sig = crypto.createHmac('sha256', secret).update(`${tsSec}.${payload}`).digest('hex');
      return `t=${tsSec},v1=${sig}`;
    };

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      const missingAddr = missingSrv.address();
      const missingUrl = typeof missingAddr === 'object' && missingAddr ? `http://127.0.0.1:${missingAddr.port}` : '';
      const nowSec = Math.floor(fakeNow / 1000);
      const body = JSON.stringify({ id: 'evt_test_001', type: 'checkout.session.completed' });

      // Missing secret returns 503
      const rMissing = await fetch(`${missingUrl}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': sign(body, nowSec) },
        body,
      });
      assert.equal(rMissing.status, 503);

      // Invalid signature returns 400
      const rBadSig = await fetch(`${url}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': sign(body, nowSec, 'wrong_secret') },
        body,
      });
      assert.equal(rBadSig.status, 400);

      // Expired timestamp returns 400
      const rExpired = await fetch(`${url}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': sign(body, nowSec - 600) },
        body,
      });
      assert.equal(rExpired.status, 400);

      // Valid event accepted with fulfillmentEnabled: false
      const rOk = await fetch(`${url}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': sign(body, nowSec) },
        body,
      });
      assert.equal(rOk.status, 200);
      const okJson = (await rOk.json()) as { duplicate: boolean; fulfillmentEnabled: boolean };
      assert.equal(okJson.duplicate, false);
      assert.equal(okJson.fulfillmentEnabled, false);

      // Duplicate event detected
      const rDup = await fetch(`${url}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': sign(body, nowSec) },
        body,
      });
      assert.equal(rDup.status, 200);
      assert.equal(((await rDup.json()) as { duplicate: boolean }).duplicate, true);

      // Store failure fails closed with 503 (never falls back to in-memory ack)
      shouldFailStore = true;
      const body2 = JSON.stringify({ id: 'evt_test_002', type: 'checkout.session.completed' });
      const rFail = await fetch(`${url}/api/payments/webhook/stripe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'stripe-signature': sign(body2, nowSec) },
        body: body2,
      });
      assert.equal(rFail.status, 503);
    } finally {
      await closeServer(srv);
      await closeServer(missingSrv);
    }
  });

  test('Phase 5: Frontend services never write plaintext answerKeys or expose signatures on public profiles/courses', () => {
    const lmsService = fs.readFileSync(path.resolve(process.cwd(), 'src/services/lmsService.ts'), 'utf8');
    const useAuth = fs.readFileSync(path.resolve(process.cwd(), 'src/hooks/useAuth.tsx'), 'utf8');
    const certPdf = fs.readFileSync(path.resolve(process.cwd(), 'src/lib/utils/certificatePdf.ts'), 'utf8');
    const builder = fs.readFileSync(path.resolve(process.cwd(), 'src/components/builder/CourseBuilderWorkspace.tsx'), 'utf8');

    assert.equal(lmsService.includes("'answerKeys'"), false);
    assert.equal(lmsService.includes('certificateSignatureUrl'), false);
    assert.equal(useAuth.includes('publicUpdate.signatureUrl'), false);
    assert.equal(useAuth.includes('initialPublic.signatureUrl'), false);
    assert.equal(certPdf.includes('certificateSignatureUrl'), false);
    assert.equal(certPdf.includes('pub?.signatureUrl'), false);
    assert.equal(builder.includes('selectedCourse.certificateSignatureUrl'), false);
  });

  test('Phase 6: Unknown /api/* returns JSON 404, security headers set, spoofed proxy headers ignored, contact & newsletter APIs validated and rate-limited', async () => {
    const savedContacts: Record<string, unknown>[] = [];
    const savedSubs: Record<string, unknown>[] = [];

    const app = await createWaxbaroApp({
      skipVite: true,
      rateLimitMax: 2,
      rateLimitWindowMs: 60_000,
      firebaseDeps: {
        ...createTestFirebaseDeps(),
        contactStore: {
          saveMessage: async (doc) => {
            savedContacts.push(doc);
          },
        },
        newsletterStore: {
          saveSubscription: async (doc) => {
            savedSubs.push(doc);
          },
        },
      },
    });
    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';

      // Unknown API route returns JSON 404 + CSP/HSTS/XFO headers
      const r404 = await fetch(`${url}/api/nonexistent-endpoint`);
      assert.equal(r404.status, 404);
      assert.match(r404.headers.get('content-type') || '', /application\/json/);
      assert.ok(r404.headers.get('content-security-policy'));
      assert.ok(r404.headers.get('strict-transport-security'));
      assert.equal(r404.headers.get('x-frame-options'), 'SAMEORIGIN');

      // Contact validation + honeypot + rate limit (spoofed CF-Connecting-IP must NOT bypass)
      const rBadContact = await fetch(`${url}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '1.2.3.4' },
        body: JSON.stringify({ name: 'A', email: 'bad', subject: 'x', body: 'short' }),
      });
      assert.equal(rBadContact.status, 400);

      const rHoneypot = await fetch(`${url}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '5.6.7.8' },
        body: JSON.stringify({
          name: 'Bot User',
          email: 'bot@example.com',
          subject: 'Spam Offer',
          body: 'This message should be dropped silently.',
          website: 'https://spam.example',
        }),
      });
      assert.equal(rHoneypot.status, 201);
      assert.equal(savedContacts.length, 0);

      // 3rd request from same real IP with DIFFERENT spoofed CF-Connecting-IP is rate-limited (429)
      const rLimited = await fetch(`${url}/api/contact`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'CF-Connecting-IP': '9.9.9.9' },
        body: JSON.stringify({
          name: 'Valid User',
          email: 'valid@example.com',
          subject: 'Course Question',
          body: 'Hello, I have a question about enrollment.',
        }),
      });
      assert.equal(rLimited.status, 429);

      // Newsletter endpoint validation & save
      const rNewsBad = await fetch(`${url}/api/newsletter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'not-an-email' }),
      });
      assert.equal(rNewsBad.status, 400);

      const rNewsOk = await fetch(`${url}/api/newsletter`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: 'Learner@Example.com', source: 'footer' }),
      });
      assert.equal(rNewsOk.status, 201);
      assert.equal(savedSubs.length, 1);
      assert.equal(savedSubs[0].email, 'learner@example.com');
    } finally {
      await closeServer(srv);
    }
  });

  test('Spark Plan: submissionFiles upload/download enforce MIME, size, enrollment, owner/instructor access, and verify certificates without Cloud Storage', async () => {
    type StoredFile = {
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
    const fileStore = new Map<string, StoredFile>();
    const submissionStore: Array<{ assignmentId: string; status: string; grade?: number; filePath: string }> = [];
    let issuedCertCount = 0;

    const makeToken = (uid: string, role: string, admin = false): DecodedIdToken => ({
      uid,
      email: `${uid}@waxbaro.edu`,
      email_verified: true,
      role,
      admin,
      aud: 'waxbaro',
      auth_time: Math.floor(Date.now() / 1000),
      exp: Math.floor(Date.now() / 1000) + 3600,
      firebase: { identities: {}, sign_in_provider: 'password' },
      iat: Math.floor(Date.now() / 1000),
      iss: 'https://securetoken.google.com/waxbaro',
      sub: uid,
    });

    const app = await createWaxbaroApp({
      skipVite: true,
      firebaseDeps: {
        skipAdminInit: true,
        verifyIdToken: async (token) => {
          if (token === 'student-1') return makeToken('student_1', 'student');
          if (token === 'student-2') return makeToken('student_2', 'student');
          if (token === 'outsider') return makeToken('outsider_1', 'student');
          if (token === 'instructor-1') return makeToken('inst_1', 'instructor');
          if (token === 'admin-1') return makeToken('admin_1', 'admin', true);
          throw new Error('Unauthorized');
        },
        submissionFileDeps: {
          getAssignmentMeta: async (courseId, assignmentId) => ({
            courseExists: courseId === 'c1',
            assignmentExists: courseId === 'c1' && assignmentId === 'asg_1',
            instructorId: 'inst_1',
          }),
          isEnrolledOrStaff: async (uid, _courseId, instructorId, isAdmin) =>
            isAdmin || uid === instructorId || uid === 'student_1' || uid === 'student_2',
          saveSubmissionFile: async ({ submissionFile, submission }) => {
            fileStore.set(submissionFile.submissionId, submissionFile);
            submissionStore.push({
              assignmentId: submission.assignmentId,
              status: 'graded',
              grade: 92,
              filePath: submission.filePath,
            });
          },
          getSubmissionFileById: async (submissionId) => fileStore.get(submissionId) || null,
          existsByFilePath: async ({ filePath, studentId, courseId }) => {
            for (const f of fileStore.values()) {
              if (f.filePath === filePath && f.studentId === studentId && f.courseId === courseId && f.size > 0 && f.size <= 500 * 1024) {
                return true;
              }
            }
            return false;
          },
        },
        certificateDeps: {
          getCourseData: async (courseId) => ({
            course: {
              courseId,
              title: 'Spark Course',
              instructorId: 'inst_1',
              instructorName: 'Instructor One',
              certificateEnabled: true,
            },
            enrollmentStatus: 'active',
            existingCert: null,
            studentName: 'Student One',
            lessons: [],
            progress: [],
            quizzes: [],
            attempts: [],
            assignments: [{ assignmentId: 'asg_1', title: 'Essay', requiresApproval: true, passingGrade: 60 }],
            submissions: submissionStore,
            saveCertificate: async () => {
              issuedCertCount += 1;
            },
          }),
        },
        loadSecurityBlocks: async () => [],
        persistSecurityEvent: async () => {},
      },
    });

    const srv = await new Promise<Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const addr = srv.address();
      const url = typeof addr === 'object' && addr ? `http://127.0.0.1:${addr.port}` : '';
      const validPdfBase64 = Buffer.from('%PDF-1.4\nhello waxbaro\n').toString('base64');

      // 1. Disallowed MIME type rejected (400)
      const badMime = await fetch(`${url}/api/submissions/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1' },
        body: JSON.stringify({
          courseId: 'c1',
          assignmentId: 'asg_1',
          fileName: 'xss.svg',
          contentType: 'image/svg+xml',
          dataBase64: validPdfBase64,
        }),
      });
      assert.equal(badMime.status, 400);

      // 2. Oversized file (> 500 KB) rejected (400)
      const oversizedBase64 = Buffer.alloc(500 * 1024 + 1, 0x41).toString('base64');
      const tooBig = await fetch(`${url}/api/submissions/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1' },
        body: JSON.stringify({
          courseId: 'c1',
          assignmentId: 'asg_1',
          fileName: 'big.pdf',
          contentType: 'application/pdf',
          dataBase64: oversizedBase64,
        }),
      });
      assert.equal(tooBig.status, 400);

      // 3. Unenrolled student rejected (403)
      const notEnrolled = await fetch(`${url}/api/submissions/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer outsider' },
        body: JSON.stringify({
          courseId: 'c1',
          assignmentId: 'asg_1',
          fileName: 'report.pdf',
          contentType: 'application/pdf',
          dataBase64: validPdfBase64,
        }),
      });
      assert.equal(notEnrolled.status, 403);

      // 4. Enrolled student uploads valid PDF (201)
      const uploadOk = await fetch(`${url}/api/submissions/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1' },
        body: JSON.stringify({
          courseId: 'c1',
          assignmentId: 'asg_1',
          fileName: '../my report?.pdf',
          contentType: 'application/pdf',
          dataBase64: validPdfBase64,
          notes: 'Completed assignment',
        }),
      });
      assert.equal(uploadOk.status, 201);
      const uploaded = (await uploadOk.json()) as { submission: { submissionId: string; filePath: string } };
      assert.match(uploaded.submission.filePath, /^submissions\/c1\/asg_1\/student_1\/\d+_my_report_\.pdf$/);

      // 5. Other student cannot download (403)
      const otherDl = await fetch(`${url}/api/submissions/files/${uploaded.submission.submissionId}`, {
        headers: { Authorization: 'Bearer student-2' },
      });
      assert.equal(otherDl.status, 403);

      // 6. Owning student and course instructor can download with attachment + nosniff
      const ownerDl = await fetch(`${url}/api/submissions/files/${uploaded.submission.submissionId}`, {
        headers: { Authorization: 'Bearer student-1' },
      });
      assert.equal(ownerDl.status, 200);
      assert.equal(ownerDl.headers.get('x-content-type-options'), 'nosniff');
      assert.match(ownerDl.headers.get('content-disposition') || '', /^attachment; filename="my_report_\.pdf"$/);
      assert.equal(await ownerDl.text(), '%PDF-1.4\nhello waxbaro\n');

      const instDl = await fetch(`${url}/api/submissions/files/${uploaded.submission.submissionId}`, {
        headers: { Authorization: 'Bearer instructor-1' },
      });
      assert.equal(instDl.status, 200);
      assert.equal(instDl.headers.get('x-content-type-options'), 'nosniff');

      const adminDl = await fetch(`${url}/api/submissions/files/${uploaded.submission.submissionId}`, {
        headers: { Authorization: 'Bearer admin-1' },
      });
      assert.equal(adminDl.status, 200);

      // 7. Certificate issuance verifies submissionFiles WITHOUT Firebase Storage
      const certRes = await fetch(`${url}/api/certificates/issue`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer student-1' },
        body: JSON.stringify({ courseId: 'c1' }),
      });
      assert.equal(certRes.status, 201);
      assert.equal(issuedCertCount, 1);
    } finally {
      await closeServer(srv);
    }
  });
});


