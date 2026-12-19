# Waxbaro LMS — Architecture & Operations Guide

## 1. Firebase Project & Database Alignment
The frontend (`src/lib/firebase/config.ts`), backend (`server.ts`), `scripts/grant-admin-claim.ts`, and `.env.example` target your **`waxbaro`** project:
- **Project ID:** `waxbaro`
- **Firestore Database ID:** `(default)`
- **Storage Bucket:** `waxbaro.firebasestorage.app`

Note: AI Studio's built-in `firebase-applet-config.json` and `DeployRules` tool remain tied to `gen-lang-client-0519759630` / `ai-studio-24bf885e-2b7e-46d0-9341-b8f5711f60d2` for this applet. Deploy rules and indexes directly to `waxbaro` with the Firebase CLI (on the free Spark plan, omit `storage`):
`firebase deploy --only firestore:rules,firestore:indexes --project waxbaro`

Set matching overrides in **both** backend (Render) and frontend (Netlify) environment variables if targeting another project:
- Backend: `FIREBASE_PROJECT_ID`, `FIRESTORE_DATABASE_ID`, `FIREBASE_STORAGE_BUCKET`, `FIREBASE_SERVICE_ACCOUNT_JSON` (service account `project_id` must match).
- Frontend: `VITE_FIREBASE_PROJECT_ID`, `VITE_FIRESTORE_DATABASE_ID`, `VITE_FIREBASE_STORAGE_BUCKET` (plus the corresponding `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_APP_ID`, `VITE_FIREBASE_MESSAGING_SENDER_ID`).
- Optional guard: set `EXPECTED_FIREBASE_PROJECT_ID` to fail startup on unintended project drift.

4. **Authentication Providers & Password Policy**:
   - **Google Sign-In** is enabled by Firebase provisioning. If you use **Email/Password** sign-in, enable it in **Firebase Console → Authentication → Sign-in method**.
   - Enable a **Password Policy** (min length, uppercase, lowercase, numeric, non-alphanumeric, enforcement mode) in **Firebase Console → Authentication → Settings → Password policy**. Client-side validation alone cannot enforce password strength against direct Auth API calls.
5. **Firebase App Check**:
   - Do **not** set `ENFORCE_APP_CHECK=true` until you register the web app with reCAPTCHA Enterprise (or v3), set `VITE_FIREBASE_APPCHECK_SITE_KEY` in Netlify, verify tokens in staging/logs, and then enable enforcement in Firebase Console and Render.

## 2. Environment Variables (`.env.example`)
- `APP_URL` and `CORS_ALLOWED_ORIGINS`: Production frontend origin(s) permitted by Express CORS (e.g. your Netlify URL or custom domain). Untrusted origins are rejected with `403`.
- `DEV_CORS_ORIGINS`: Explicit localhost origins permitted only when `NODE_ENV` is not `production`.
- `RENDER_BACKEND_URL`: Set in Netlify Environment Variables to your live Render backend origin (`https://<service>.onrender.com`) so `npm run build` places `/api/*` above `/*` in `dist/_redirects`.
- `TRUST_PROXY_HOPS`: Number of trusted reverse-proxy hops in front of Express (`1` behind Render directly, or `2` when Netlify proxies to Render). Express uses `req.ip` rather than raw spoofable `CF-Connecting-IP` / `X-NF-Client-Connection-IP` headers.
- `QUIZ_SEAL_SECRET`: Server-side AES-256-GCM secret (`>= 32` chars in production) used by `server.ts` to seal quiz answer keys.
- `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`: Stripe webhook signature verification + persistent Firestore event-ID idempotency (fails closed with `503` in production if the Firestore transaction fails). Automated card checkout remains disabled until full gateway session + webhook fulfillment verification is enabled.
- `PAYPAL_CLIENT_ID`, `PAYPAL_CLIENT_SECRET`: Automated PayPal checkout remains disabled until full server-side order verification + webhook replay protection is enabled.
- `SOMALI_MOBILE_MONEY_API_KEY`: Optional live gateway credential for EVC Plus / Zaad / Sahal; manual transaction reference verification (`pending_verification`) by administrators works out of the box.

## 3. Firestore Database & Storage Architecture
- See `firebase-blueprint.json` for entity JSON schemas and collection paths.
- Key security isolations:
  - `users/{uid}` isolates private fields (`email`, instructor `signatureUrl`) to owner and admins; public directories query `publicProfiles/{uid}` (no `signatureUrl`).
  - `courses/{courseId}` does not expose `certificateSignatureUrl`. Server-side `/api/certificates/issue` reads the instructor signature from private `users/{uid}`.
  - `courses/{courseId}/lessonContent/{lessonId}` separates paid video/article content from public syllabus metadata (`lessons/{lessonId}`).
  - `courses/{courseId}/quizzes/{quizId}/answerKeys/{questionId}` is locked to `allow read, write: if false;`. Grading uses AES-256-GCM sealed `sealedKey` fields on questions via `POST /api/quizzes/grade`.
  - `submissions` require course-scoped paths `submissions/{courseId}/{assignmentId}/{studentId}/{fileName}` (arbitrary external HTTPS URLs are rejected). On the free Firebase Spark plan (no Cloud Storage billing required), student uploads (`<= 500 KB`, PDF/DOCX/TXT/ZIP) go through `POST /api/submissions/upload` into the locked `submissionFiles/{submissionId}` collection (`allow read, write: if false;`), and authorized owners, course instructors, or admins download via `GET /api/submissions/files/:submissionId`. Certificate issuance verifies `submissionFiles` first and falls back to Cloud Storage if Blaze Storage is enabled later.
  - `contactMessages` and `newsletterSubscriptions` block direct client creation (`allow create: if false;`) and are submitted through rate-limited, App Check-guarded `POST /api/contact` and `POST /api/newsletter`.
  - `enrollments/{studentId_courseId}` uses deterministic IDs to prevent duplicate enrollment and blocks self-enrollment on paid courses (`price > 0`).

## 4. Known Security Trade-Offs & Limitations
- **Firebase Storage token revocation window**: Disabling a user and revoking refresh tokens blocks Express routes immediately (`verifyIdToken(token, true)`) and blocks Firestore rules once `users/{uid}.status == 'suspended'` is set, but Storage rules rely on ID token claims and can accept an already-issued token for up to 1 hour until natural expiration.
- **In-memory rate limiting**: Express rate limiters currently use bounded per-process `Map` storage. In multi-instance or autoscaling deployments, limits apply per instance; replace with a shared Redis/Upstash store before high-scale launch.
- **Lesson watch tracking**: `POST /api/lessons/progress` tracks server-validated `watchedSeconds`, wall-clock elapsed time, playback speed cap (`2.0x`), per-heartbeat credit cap (`30s`), and Firestore transactions to prevent parallel race conditions, rapid-request bypasses, and seek jumps. Scalar `watchedSeconds` does not track per-second interval bitmaps, so replaying the same segment slowly can still accumulate scalar time until reaching the final position threshold (`>= 70%`).
- **Spark-plan assignment file size limit**: Storing assignment uploads inside locked Firestore `submissionFiles` documents avoids requiring Firebase Blaze / Cloud Storage billing, but caps individual files at `500 KB` (Firestore document limit is `1 MiB`). Larger files (up to `25 MB`) require enabling Cloud Storage (Blaze) or wiring an external object storage bucket.

## 5. Build, Verification & Deployment
- Development & production server: `npm run dev` / `npm run start` (`tsx server.ts` on port `3000`).
- Production frontend build: `npm run build` (`vite build` into `dist/`).
- Lint & checks: `npx eslint firestore.rules`, `npm run lint` (`tsc --noEmit`), `npm test`, `npm run test:emulator` (requires Java/JDK).
- Backup & recovery: Configure scheduled Firestore managed exports via `gcloud firestore exports` to a dedicated Cloud Storage bucket on user-owned projects.
