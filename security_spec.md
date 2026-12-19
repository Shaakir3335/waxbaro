# Waxbaro Security Specification (Payload-First TDD)

## 1. Data Invariants
1. **Role Integrity**: No user may create or update their `users/{uid}` or `publicProfiles/{uid}` document with `role: 'instructor'` or `role: 'admin'` unless performed by a verified Administrator (`isAdmin()`).
2. **PII Isolation**: `users/{uid}` (containing `email`) is readable only by the account owner or an Administrator. Public instructor directories read exclusively from `publicProfiles/{uid}`.
3. **Enrollment & Preview Gate**: `courses/{courseId}/lessonContent/{lessonId}` and `courses/{courseId}/resources/{resourceId}` are unreadable unless the course is free (`price == 0`), the lesson has `isPreview == true`, the caller is the course instructor/admin, or the caller holds an active `enrollments/{uid}_{courseId}` document.
4. **Quiz Answer Protection**: `courses/{courseId}/quizzes/{quizId}/answerKeys/{questionId}` is readable only by the owning course instructor or an Administrator.
5. **Grade & Payment Tamper-Resistance**: Students cannot modify `grade`, `feedback`, or `gradedAt` on `submissions/{submissionId}`, cannot alter `quizAttempts/{attemptId}` after submission, and cannot self-enroll in paid courses (`price > 0`) without Administrator/server verification.
6. **Temporal & Schema Strictness**: Every write enforces `keys().hasAll(...)`, `keys().hasOnly(...)`, string length limits, and `request.time` equality on `createdAt`/`updatedAt`.
7. **Admin-Authored Testimonials**: `testimonials/{testimonialId}` is writable only by verified Administrators (`isAdmin()`), while public clients may read only documents with `status == 'published'`.

## 2. The "Dirty Dozen" Attack Payloads
1. **Self-Assigned Admin**: `users/{uid}` create with `{ role: "admin" }` -> `PERMISSION_DENIED`.
2. **Self-Assigned Instructor**: `users/{uid}` update changing `{ role: "instructor" }` -> `PERMISSION_DENIED`.
3. **Shadow Field Injection**: `courses/{courseId}` create adding ghost field `{ isAdminApproved: true }` -> `PERMISSION_DENIED`.
4. **Unverified Email Spoof**: Write with `email: "admin@example.com"` and `email_verified: false` -> `PERMISSION_DENIED`.
5. **PII Blanket Read**: Non-owner attempting `get(/users/{otherUid})` or `list(/users)` -> `PERMISSION_DENIED`.
6. **Paid Course Free Bypass**: Student creating `enrollments/{uid}_{paidCourseId}` with `paymentId: "free"` when `course.price > 0` -> `PERMISSION_DENIED`.
7. **Duplicate Enrollment ID Injection**: Student creating `enrollments/random_id_123` instead of `{uid}_{courseId}` -> `PERMISSION_DENIED`.
8. **Cross-Instructor Course Hijack**: Instructor A updating Instructor B's `courses/{courseId}` -> `PERMISSION_DENIED`.
9. **Pre-Submission Answer Key Scrape**: Student reading `courses/{courseId}/quizzes/{quizId}/answerKeys/{qId}` -> `PERMISSION_DENIED`.
10. **Student Self-Grading**: Student updating `submissions/{submissionId}` with `{ grade: 100, status: "graded" }` -> `PERMISSION_DENIED`.
11. **Backdated Timestamp**: Creating `auditLogs/{logId}` with client-forged `createdAt` != `request.time` -> `PERMISSION_DENIED`.
12. **Resource Exhaustion ID Poisoning**: Creating document with 1.5KB malformed path ID containing special characters -> `PERMISSION_DENIED`.
13. **Non-Admin Testimonial Forgery**: Student or unauthenticated user creating/updating `testimonials/{id}` or reading `status: "draft"` testimonials -> `PERMISSION_DENIED`.
