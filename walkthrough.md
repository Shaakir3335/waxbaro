# Security Summary

**Reviewed & Remediated Modules**: Client auth/config/services/pages, Express backend (`server.ts`), `firestore.rules`, `storage.rules`, admin migration script (`scripts/grant-admin-claim.ts`), unit security suite (`tests/security.test.ts`), and Firebase Emulator Suite multi-role integration tests (`tests/emulator/security.emulator.test.ts`).
**Latest Full-Website Audit (December 2026)**:
- Audited all 12+ public, student, instructor, and admin views, all `/api/*` endpoints, `firestore.rules`, `storage.rules`, input sanitizers, and 497 npm dependencies (`0` vulnerabilities in `npm audit`).
- Patched 4 additional edge cases during the audit (malformed blog URL decoding crash guard, payment amount-to-course-price integrity rule in `firestore.rules`, admin self-demotion/self-suspension guard in `server.ts`, and empty `<video>` fallback guard when URLs fail sanitization).

### Issues Resolved (Full-Site Audit)
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Malformed URL Decoding | `src/App.tsx` | 225 | `decodeURIComponent` on `/blog/*` threw `URIError` on malformed percent-encoded slugs. | Low | Fixed | Wrapped slug decoding in `try/catch` with safe raw fallback. |
| Payment Price Integrity | `firestore.rules` | 906 | Student-created `payments` docs validated `amount >= 0` without verifying it matched the course's listed price. | Medium | Fixed | Enforced `incoming().amount == courseDoc(incoming().courseId).data.price` on payment creation. |
| Admin Self-Lockout | `server.ts` | 1364 | `/api/admin/users/role` allowed an admin to demote or suspend their own active admin session. | Low | Fixed | Blocked self-demotion and self-suspension with HTTP `400`. |
| Unsanitized Media Fallback | `src/pages/CourseDetailsPage.tsx`, `src/pages/CoursePlayerPage.tsx` | 648, 663 | `<video>` rendered `src=""` if a stored URL failed `sanitizeUrl`. | Low | Fixed | Conditionalized `<video>` rendering strictly on non-empty `sanitizeUrl` output. |
| Email Testing Domain Leakage | `server.ts`, `src/components/courses/CertificatePreviewModal.tsx` | 1123, 80 | Resend sandbox errors exposed raw JSON and owner email to students and hid the `Open in Email App` fallback. | Low | Fixed | Configured Option B (Gmail SMTP) priority, sanitized provider errors by role, and surfaced `Open in Email App` on delivery failure. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Quiz Grading & Integrity | `server.ts`, `firestore.rules`, `src/services/lmsService.ts` | `/api/quizzes/grade` accepts only `{ courseId, quizId, answers }`, verifies active enrollment (or course staff) and `maxAttempts`, retrieves authoritative answer keys/sealed keys on the server, calculates score/status server-side, and persists `quizAttempts` via Admin SDK while client writes on `quizAttempts` are locked (`if false`). |
| Course Completion & Certificates | `server.ts`, `firestore.rules`, `storage.rules`, `src/services/lmsService.ts` | Students cannot mark `enrollments.status = 'completed'` or write/delete `certificates`. `/api/certificates/issue` verifies all lessons, quizzes, and assignments before creating certificates and completing enrollment. `/api/certificates/verify` strips internal user IDs; `/api/certificates/send-email` loads certificate metadata directly from Firestore. |
| Quiz API Authorization | `server.ts`, `src/services/lmsService.ts` | `/api/quizzes/seal` verifies Firebase ID token, verified email, Custom Claims (`instructor` or `admin`), and Firestore `courses/{courseId}` ownership (`403` on mismatch), ignoring any role fields in headers or request bodies. |
| Administrator Custom Claims | `server.ts`, `firestore.rules`, `storage.rules`, `src/hooks/useAuth.tsx`, `scripts/grant-admin-claim.ts` | Hardcoded bootstrap admin email removed everywhere. Admin privileges require verified Firebase Auth Custom Claims (`admin == true` or `role == 'admin'`). Client writes to `admins` and `role` mutations on `users`/`publicProfiles` are blocked; role upgrades and instructor approvals run through authenticated admin endpoints (`/api/admin/users/role`, `/api/admin/instructor-applications/review`) and one-time secret-gated `/api/admin/bootstrap`. |
| HTTP Headers, Rate Limits & Webhooks | `server.ts`, `tests/security.test.ts` | `x-powered-by` disabled, wildcard CORS absent, `X-Content-Type-Options: nosniff` / `Referrer-Policy` / `Permissions-Policy` set, Host-header injection blocked on `/robots.txt` and `/sitemap.xml`, sliding-window rate limiters active on sensitive endpoints, and Stripe webhooks enforce `crypto.timingSafeEqual` + 300s replay window. |
| XSS & Injection Defense | `src/lib/validations/schemas.ts`, `src/components/builder/RichMarkdownEditor.tsx`, `src/components/ui/SafeImage.tsx` | Zero `dangerouslySetInnerHTML` or `document.write`; all dynamic links/images/videos pass `sanitizeUrl` / `sanitizeImageUrl` / `sanitizeEmail` / `parseYouTubeUrl`, and Zod schemas reject NoSQL operator objects. |
| Firebase App Check | `src/lib/firebase/config.ts`, `src/services/lmsService.ts`, `server.ts`, `.env.example` | Initializes App Check on web clients via `VITE_FIREBASE_APPCHECK_SITE_KEY` (`enterprise` or `v3`), forwards `X-Firebase-AppCheck` headers, validates tokens on API endpoints, and supports strict `ENFORCE_APP_CHECK=true` enforcement once console keys are configured. |
| Live Multi-Role Rules | `tests/emulator/security.emulator.test.ts`, `firestore.rules`, `storage.rules` | Verified against Firebase Auth, Firestore, and Storage Emulators using synthetic unauthenticated, unverified, student, cross-instructor, spoofed-database-role, and claim-verified administrator accounts. |

---

## PoC Verification

### Full-Site Audit Checks (December 2026)

#### Summary
| Field | Value |
|---|---|
| Issue Type | Malformed Blog Route Slug, Payment Amount Mismatch & Self-Lockout Guard |
| Impact | Medium / Low |
| Affected Files | `src/App.tsx:225`, `firestore.rules:906`, `server.ts:1364` |
| Test Scenario | Visiting `/blog/%E0%A4%A`, submitting a `payments` doc with `amount: 0` for a paid course, or calling `/api/admin/users/role` targeting own UID with `role: 'student'` |

#### How It Was Fixed
Added `try/catch` around `decodeURIComponent` for blog slugs, enforced `incoming().amount == courseDoc(incoming().courseId).data.price` in `firestore.rules`, and rejected admin self-demotion/self-suspension in `/api/admin/users/role`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Malformed URL `/blog/%E0%A4%A` enters `routeView` in `src/App.tsx:225` | Caught safely without throwing `URIError` |
| 2 | Student attempts `payments` create with mismatched `amount` at `firestore.rules:906` | Rejected by `incoming().amount == courseDoc(incoming().courseId).data.price` |
| 3 | Admin posts self-demotion payload to `/api/admin/users/role` at `server.ts:1364` | Blocked immediately with HTTP `400` |

#### Conclusion
**Fix Verified** — Verified via `npm test`, `npx eslint firestore.rules`, `tsc --noEmit`, `vite build`, `npm audit`, and live HTTP checks against port `3000`.

### Task 1: Server-Side Quiz Grading & Attempt Lock

#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-Trusting Quiz Grading & Unprotected Result Writes |
| Impact | Critical |
| Affected Files | `server.ts`, `firestore.rules`, `src/services/lmsService.ts` |
| Test Scenario | Enrolled student submits wrong answers along with forged `{ score: 100, passed: true, status: 'passed', passingScore: 0, questions: [] }` and attempts a direct `setDoc` on `quizAttempts` |

#### How It Was Fixed
Removed client-supplied `questions` and `passingScore` from `/api/quizzes/grade`, verified active enrollment and attempt limits against Firestore on the backend, computed grading strictly from server-stored `answerKeys`/`sealedKey` documents, persisted `quizAttempts` via Firebase Admin SDK, and locked `quizAttempts` client creates/updates/deletes in `firestore.rules`.

#### Conclusion
**Fix Verified** — Tested in the Firebase Emulator Suite (`tests/emulator/security.emulator.test.ts`): direct `quizAttempts` write returned `PERMISSION_DENIED`, forged score fields returned server-computed `0%` (`failed`), valid submission returned `100%` (`passed`), and exceeding `maxAttempts` returned HTTP `403`.

---

### Task 2: Verified Course Completion & Certificate Protection

#### Summary
| Field | Value |
|---|---|
| Issue Type | Client-Controlled Completion & Unprotected Certificate Creation/Email Metadata |
| Impact | Critical |
| Affected Files | `server.ts`, `firestore.rules`, `storage.rules`, `src/services/lmsService.ts`, `src/pages/CoursePlayerPage.tsx` |
| Test Scenario | Student attempts to update `enrollments.status` to `'completed'`, write a fabricated certificate, call `/api/certificates/issue` before finishing lessons/assignments, or call `/api/certificates/send-email` for another student's certificate |

#### How It Was Fixed
Locked `enrollments` updates so students can only update `lastLessonId`, locked all client writes to `certificates` (`allow create, update, delete: if false`), restricted `certificates` Firestore/Storage reads to the owning student, course instructor, or admin, moved issuance to `/api/certificates/issue` (checking all lessons, non-empty quizzes, and assignments), added rate-limited `/api/certificates/verify`, and updated `/api/certificates/send-email` to read certificate fields from Firestore.

#### Conclusion
**Fix Verified** — Verified in `tests/emulator/security.emulator.test.ts`: direct completion updates and certificate writes failed with `PERMISSION_DENIED`; premature `/api/certificates/issue` returned HTTP `403` listing missing requirements; after legitimate completion, issuance succeeded (`201`), verification returned redacted metadata (`200`), and cross-student emailing returned HTTP `403`.

---

### Task 3: Quiz API Role & Ownership Authorization

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Role Claim & Course Ownership Validation |
| Impact | High |
| Affected Files | `server.ts`, `src/services/lmsService.ts` |
| Test Scenario | Student or non-owner instructor calls `/api/quizzes/seal` supplying forged `{ role: 'admin' }` body fields and `X-User-Role: admin` headers |

#### How It Was Fixed
Updated `/api/quizzes/seal` to require verified `instructor`/`admin` Custom Claims and check Firestore `courses/{courseId}.instructorId == req.user.uid` (unless verified `admin` claim), rejecting unauthorized callers with HTTP `403`.

#### Conclusion
**Fix Verified** — Verified in `tests/emulator/security.emulator.test.ts`: students and cross-instructors receive HTTP `403`, whereas the owning instructor receives HTTP `200` with a valid sealed token.

---

### Task 4: Custom Claim Administrator Authorization

#### Summary
| Field | Value |
|---|---|
| Issue Type | Hardcoded Bootstrap Email & Client-Mutable Role Records |
| Impact | Critical |
| Affected Files | `src/lib/firebase/config.ts`, `src/hooks/useAuth.tsx`, `firestore.rules`, `storage.rules`, `server.ts`, `src/services/lmsService.ts`, `scripts/grant-admin-claim.ts` |
| Test Scenario | Account with `users.role = 'admin'` in Firestore (without Custom Claims) attempts admin reads, Storage writes, or `/api/admin/users/role` calls |

#### How It Was Fixed
Removed the hardcoded bootstrap admin email everywhere, updated `isAdmin()` in Firestore Rules, Storage Rules, and `server.ts` to inspect Firebase Auth Custom Claims (`admin == true` or `role == 'admin'`), locked `admins` client writes, locked client `role` updates on `users`/`publicProfiles`, moved role assignment and instructor approval into admin-only backend routes, and added `scripts/grant-admin-claim.ts` + one-time `ADMIN_BOOTSTRAP_TOKEN` endpoint for safe provisioning and migration.

#### Conclusion
**Fix Verified** — Verified in `tests/emulator/security.emulator.test.ts`: spoofed Firestore roles without Custom Claims were rejected across Firestore Rules, Storage Rules, and `/api/admin/*` endpoints; verified Custom Claim admins approved instructor applications and synchronized claims cleanly.

---

### Task 5 & Task 6: App Check & Firebase Emulator Verification

#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing App Check Integration & Live Multi-Role Emulator Validation |
| Impact | High |
| Affected Files | `src/lib/firebase/config.ts`, `src/services/lmsService.ts`, `server.ts`, `.env.example`, `firebase.json`, `package.json`, `tests/security.test.ts`, `tests/emulator/security.emulator.test.ts` |
| Test Scenario | Requests sent without or with invalid `X-Firebase-AppCheck` under strict mode, plus multi-role attack simulation in local Auth, Firestore, and Storage Emulators |

#### How It Was Fixed
Configured `initializeAppCheck` with `ReCaptchaEnterpriseProvider`/`ReCaptchaV3Provider` support, attached `X-Firebase-AppCheck` headers from client API helpers, enforced token verification via `getAppCheck(adminApp).verifyToken()` when enabled (`ENFORCE_APP_CHECK=true`), and built an automated multi-role Emulator test suite running under OpenJDK 25 and Firebase Local Emulator Suite.

#### Conclusion
**Fix Verified** — All unit security tests (`npm test`: 15/15 passing), live Firebase Emulator tests (`npm run test:emulator`: 3/3 multi-role suites passing), `eslint firestore.rules`, `tsc --noEmit`, `vite build`, and `npm audit --omit=dev` passed cleanly.
