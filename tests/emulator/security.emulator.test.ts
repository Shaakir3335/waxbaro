import test, { describe, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { Server } from 'node:http';
import { getApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { FieldValue, getFirestore } from 'firebase-admin/firestore';
import { initializeApp, deleteApp, type FirebaseApp } from 'firebase/app';
import { connectAuthEmulator, getAuth as getClientAuth, signInWithCustomToken } from 'firebase/auth';
import {
  collection,
  connectFirestoreEmulator,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  getFirestore as getClientFirestore,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  type Firestore,
} from 'firebase/firestore';
import {
  connectStorageEmulator,
  getBytes,
  getStorage,
  ref,
  uploadBytes,
  type FirebaseStorage,
} from 'firebase/storage';
import { createWaxbaroApp } from '../../server.ts';

process.env.FIREBASE_PROJECT_ID = 'waxbaro';
process.env.ADMIN_BOOTSTRAP_TOKEN = 'bootstrap_test_secret_token_32chars_long';

interface RoleContext {
  uid: string;
  email: string;
  app: FirebaseApp;
  db: Firestore;
  storage: FirebaseStorage;
  idToken: string;
  refreshToken: () => Promise<string>;
}

async function expectFirestoreDenied(promise: Promise<unknown>, label: string): Promise<void> {
  let denied = false;
  try {
    await promise;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : String(err);
    if (code.includes('permission-denied') || msg.toLowerCase().includes('permission')) {
      denied = true;
    } else {
      throw new Error(`${label}: expected permission-denied, got ${code} (${msg})`);
    }
  }
  assert.equal(denied, true, `${label}: expected permission-denied but operation succeeded`);
}

async function expectStorageDenied(promise: Promise<unknown>, label: string): Promise<void> {
  let denied = false;
  try {
    await promise;
  } catch (err) {
    const code = (err as { code?: string })?.code || '';
    const msg = err instanceof Error ? err.message : String(err);
    if (
      code.includes('storage/unauthorized') ||
      code.includes('unauthorized') ||
      msg.includes('403') ||
      msg.toLowerCase().includes('permission')
    ) {
      denied = true;
    } else {
      throw new Error(`${label}: expected storage/unauthorized, got ${code} (${msg})`);
    }
  }
  assert.equal(denied, true, `${label}: expected storage/unauthorized but operation succeeded`);
}

describe('Firebase Emulator Suite Multi-Role Security & Backend Verification', () => {
  let server: Server;
  let baseUrl = '';

  let student1: RoleContext;
  let student2: RoleContext;
  let unverified: RoleContext;
  let instructor1: RoleContext;
  let instructor2: RoleContext;
  let admin1: RoleContext;
  let dbRoleSpoofUser: RoleContext;
  let noClaimsUser: RoleContext;
  let noStatusUser: RoleContext;
  let suspendedClaimUser: RoleContext;
  let suspendedDbUser: RoleContext;
  let anonApp: FirebaseApp;
  let anonDb: Firestore;
  let anonStorage: FirebaseStorage;

  const createdApps: FirebaseApp[] = [];

  async function createSyntheticUser(params: {
    uid: string;
    email: string;
    displayName: string;
    emailVerified: boolean;
    claims: Record<string, unknown>;
  }): Promise<RoleContext> {
    const adminAuth = getAuth(getApp());
    await adminAuth.createUser({
      uid: params.uid,
      email: params.email,
      password: 'SyntheticTestPassword!2026',
      displayName: params.displayName,
      emailVerified: params.emailVerified,
    });
    await adminAuth.setCustomUserClaims(params.uid, params.claims);
    const customToken = await adminAuth.createCustomToken(params.uid, params.claims);

    const clientApp = initializeApp(
      {
        apiKey: 'demo-waxbaro-api-key',
        authDomain: 'waxbaro.firebaseapp.com',
        projectId: 'waxbaro',
        storageBucket: 'waxbaro.firebasestorage.app',
      },
      `client_${params.uid}`
    );
    createdApps.push(clientApp);

    const cAuth = getClientAuth(clientApp);
    connectAuthEmulator(cAuth, 'http://127.0.0.1:9099', { disableWarnings: true });
    const cDb = getClientFirestore(clientApp);
    connectFirestoreEmulator(cDb, '127.0.0.1', 8080);
    const cStorage = getStorage(clientApp);
    connectStorageEmulator(cStorage, '127.0.0.1', 9199);

    const cred = await signInWithCustomToken(cAuth, customToken);
    const idToken = await cred.user.getIdToken(true);

    return {
      uid: params.uid,
      email: params.email,
      app: clientApp,
      db: cDb,
      storage: cStorage,
      idToken,
      refreshToken: async () => {
        const fresh = await cred.user.getIdToken(true);
        return fresh;
      },
    };
  }

  before(async () => {
    assert.ok(process.env.FIRESTORE_EMULATOR_HOST, 'FIRESTORE_EMULATOR_HOST must be set by firebase emulators:exec');
    assert.ok(process.env.FIREBASE_AUTH_EMULATOR_HOST, 'FIREBASE_AUTH_EMULATOR_HOST must be set by firebase emulators:exec');
    assert.ok(process.env.FIREBASE_STORAGE_EMULATOR_HOST, 'FIREBASE_STORAGE_EMULATOR_HOST must be set by firebase emulators:exec');

    const app = await createWaxbaroApp({
      skipVite: true,
      rateLimitWindowMs: 60_000,
      rateLimitMax: 200,
      emailRateLimitMax: 50,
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

    anonApp = initializeApp(
      {
        apiKey: 'demo-waxbaro-api-key',
        authDomain: 'waxbaro.firebaseapp.com',
        projectId: 'waxbaro',
        storageBucket: 'waxbaro.firebasestorage.app',
      },
      'client_anon'
    );
    createdApps.push(anonApp);
    anonDb = getClientFirestore(anonApp);
    connectFirestoreEmulator(anonDb, '127.0.0.1', 8080);
    anonStorage = getStorage(anonApp);
    connectStorageEmulator(anonStorage, '127.0.0.1', 9199);

    student1 = await createSyntheticUser({
      uid: 'student_1',
      email: 'student1@waxbaro.test',
      displayName: 'Student One',
      emailVerified: true,
      claims: { role: 'student', admin: false },
    });
    student2 = await createSyntheticUser({
      uid: 'student_2',
      email: 'student2@waxbaro.test',
      displayName: 'Student Two',
      emailVerified: true,
      claims: { role: 'student', admin: false },
    });
    unverified = await createSyntheticUser({
      uid: 'unverified_1',
      email: 'unverified@waxbaro.test',
      displayName: 'Unverified User',
      emailVerified: false,
      claims: { role: 'student', admin: false },
    });
    instructor1 = await createSyntheticUser({
      uid: 'instructor_1',
      email: 'instructor1@waxbaro.test',
      displayName: 'Instructor One',
      emailVerified: true,
      claims: { role: 'instructor', admin: false },
    });
    instructor2 = await createSyntheticUser({
      uid: 'instructor_2',
      email: 'instructor2@waxbaro.test',
      displayName: 'Instructor Two',
      emailVerified: true,
      claims: { role: 'instructor', admin: false },
    });
    admin1 = await createSyntheticUser({
      uid: 'admin_1',
      email: 'admin1@waxbaro.test',
      displayName: 'Admin One',
      emailVerified: true,
      claims: { role: 'admin', admin: true },
    });
    // Account with Firestore role='admin' but NO Firebase Auth custom claim must NOT be authorized as admin
    dbRoleSpoofUser = await createSyntheticUser({
      uid: 'db_spoof_1',
      email: 'dbspoof@waxbaro.test',
      displayName: 'Spoofed DB Role User',
      emailVerified: true,
      claims: { role: 'student', admin: false },
    });
    // Account with NO custom claims at all (mirrors standard newly signed-up Firebase Auth users)
    noClaimsUser = await createSyntheticUser({
      uid: 'no_claims_1',
      email: 'noclaims@waxbaro.test',
      displayName: 'No Claims Student',
      emailVerified: true,
      claims: {},
    });
    // Account with NO suspended claim and NO status field in users/{uid}
    noStatusUser = await createSyntheticUser({
      uid: 'no_status_1',
      email: 'nostatus@waxbaro.test',
      displayName: 'No Status Student',
      emailVerified: true,
      claims: { role: 'student' },
    });
    // Account explicitly suspended via custom claim even though Firestore status is 'active'
    suspendedClaimUser = await createSyntheticUser({
      uid: 'suspended_claim_1',
      email: 'suspendedclaim@waxbaro.test',
      displayName: 'Suspended Claim User',
      emailVerified: true,
      claims: { role: 'student', admin: false, suspended: true },
    });
    // Account with NO suspended custom claim but Firestore users/{uid}.status == 'suspended'
    suspendedDbUser = await createSyntheticUser({
      uid: 'suspended_db_1',
      email: 'suspendeddb@waxbaro.test',
      displayName: 'Suspended DB User',
      emailVerified: true,
      claims: { role: 'student', admin: false },
    });

    const adminDb = getFirestore(getApp());
    const now = FieldValue.serverTimestamp();
    const batch = adminDb.batch();

    batch.set(adminDb.collection('categories').doc('cat_sec'), {
      categoryId: 'cat_sec',
      name: 'Cybersecurity',
      slug: 'cybersecurity',
      description: 'Application and cloud security engineering courses.',
    });

    const seedUsers = [
      { uid: 'student_1', fullName: 'Student One', email: 'student1@waxbaro.test', role: 'student' },
      { uid: 'student_2', fullName: 'Student Two', email: 'student2@waxbaro.test', role: 'student' },
      { uid: 'unverified_1', fullName: 'Unverified User', email: 'unverified@waxbaro.test', role: 'student' },
      { uid: 'instructor_1', fullName: 'Instructor One', email: 'instructor1@waxbaro.test', role: 'instructor' },
      { uid: 'instructor_2', fullName: 'Instructor Two', email: 'instructor2@waxbaro.test', role: 'instructor' },
      { uid: 'admin_1', fullName: 'Admin One', email: 'admin1@waxbaro.test', role: 'admin', status: 'active' },
      { uid: 'db_spoof_1', fullName: 'Spoofed DB Role User', email: 'dbspoof@waxbaro.test', role: 'admin', status: 'active' },
      { uid: 'no_claims_1', fullName: 'No Claims Student', email: 'noclaims@waxbaro.test', role: 'student', status: 'active' },
      { uid: 'suspended_claim_1', fullName: 'Suspended Claim User', email: 'suspendedclaim@waxbaro.test', role: 'student', status: 'active' },
      { uid: 'suspended_db_1', fullName: 'Suspended DB User', email: 'suspendeddb@waxbaro.test', role: 'student', status: 'suspended' },
    ];
    for (const u of seedUsers) {
      batch.set(adminDb.collection('users').doc(u.uid), {
        uid: u.uid,
        fullName: u.fullName,
        email: u.email,
        role: u.role,
        status: u.status,
        createdAt: now,
      });
      batch.set(adminDb.collection('publicProfiles').doc(u.uid), {
        uid: u.uid,
        fullName: u.fullName,
        role: u.role,
        updatedAt: now,
      });
    }
    // Seed a user document lacking the status field to verify fail-safe .get('status', '') handling
    batch.set(adminDb.collection('users').doc('no_status_1'), {
      uid: 'no_status_1',
      fullName: 'No Status Student',
      email: 'nostatus@waxbaro.test',
      role: 'student',
      createdAt: now,
    });
    batch.set(adminDb.collection('publicProfiles').doc('no_status_1'), {
      uid: 'no_status_1',
      fullName: 'No Status Student',
      role: 'student',
      updatedAt: now,
    });

    batch.set(adminDb.collection('admins').doc('admin_1'), {
      uid: 'admin_1',
      email: 'admin1@waxbaro.test',
      grantedAt: now,
    });

    batch.set(adminDb.collection('courses').doc('course_paid_1'), {
      courseId: 'course_paid_1',
      instructorId: 'instructor_1',
      instructorName: 'Instructor One',
      title: 'Web Security Mastery',
      subtitle: 'Hands-on defense for modern apps',
      description: 'Complete security training for full-stack TypeScript developers.',
      categoryId: 'cat_sec',
      level: 'Intermediate',
      language: 'English',
      price: 50,
      certificateEnabled: true,
      certificateTemplate: 'teal',
      status: 'published',
      createdAt: now,
      updatedAt: now,
    });
    batch.set(adminDb.collection('courses').doc('course_paid_2'), {
      courseId: 'course_paid_2',
      instructorId: 'instructor_2',
      instructorName: 'Instructor Two',
      title: 'Cloud Defense Lab',
      subtitle: 'IAM and storage isolation',
      description: 'Securing cloud buckets, tokens, and APIs in production environments.',
      categoryId: 'cat_sec',
      level: 'Advanced',
      language: 'English',
      price: 40,
      certificateEnabled: true,
      status: 'published',
      createdAt: now,
      updatedAt: now,
    });
    batch.set(adminDb.collection('courses').doc('course_draft_1'), {
      courseId: 'course_draft_1',
      instructorId: 'instructor_1',
      instructorName: 'Instructor One',
      title: 'Private Draft Course',
      subtitle: 'Unpublished curriculum',
      description: 'Internal draft course that should never appear publicly before approval.',
      categoryId: 'cat_sec',
      level: 'Beginner',
      language: 'English',
      price: 20,
      status: 'draft',
      createdAt: now,
      updatedAt: now,
    });

    const c1 = adminDb.collection('courses').doc('course_paid_1');
    batch.set(c1.collection('sections').doc('sec_1'), {
      sectionId: 'sec_1',
      courseId: 'course_paid_1',
      title: 'Module 1',
      order: 1,
    });
    batch.set(c1.collection('lessons').doc('les_1'), {
      lessonId: 'les_1',
      courseId: 'course_paid_1',
      sectionId: 'sec_1',
      title: 'Auth Hardening',
      contentType: 'article',
      durationSeconds: 300,
      order: 1,
      isPreview: false,
    });
    batch.set(c1.collection('lessonContent').doc('les_1'), {
      lessonId: 'les_1',
      courseId: 'course_paid_1',
      videoProvider: 'none',
      textContent: 'Paid lesson notes restricted to enrolled students.',
    });
    batch.set(c1.collection('resources').doc('res_1'), {
      resourceId: 'res_1',
      courseId: 'course_paid_1',
      lessonId: 'les_1',
      fileName: 'lab-guide.pdf',
      storagePath: 'course-materials/course_paid_1/les_1/lab-guide.pdf',
      fileType: 'application/pdf',
    });
    batch.set(c1.collection('quizzes').doc('quiz_1'), {
      quizId: 'quiz_1',
      courseId: 'course_paid_1',
      sectionId: 'sec_1',
      title: 'Security Checkpoint',
      passingScore: 70,
      timeLimitMinutes: 15,
      maxAttempts: 2,
    });
    batch.set(c1.collection('quizzes').doc('quiz_1').collection('questions').doc('q_1'), {
      questionId: 'q_1',
      quizId: 'quiz_1',
      questionText: 'Where should quiz scores be computed?',
      questionType: 'multiple_choice',
      options: ['Server backend', 'Browser state'],
      points: 10,
    });
    batch.set(c1.collection('quizzes').doc('quiz_1').collection('answerKeys').doc('q_1'), {
      questionId: 'q_1',
      quizId: 'quiz_1',
      correctAnswer: 'Server backend',
    });
    batch.set(c1.collection('quizzes').doc('quiz_1').collection('questions').doc('q_2'), {
      questionId: 'q_2',
      quizId: 'quiz_1',
      questionText: 'Select strong authorization checks.',
      questionType: 'multiple_answers',
      options: ['Custom Claims', 'Ownership checks', 'Hidden CSS buttons'],
      points: 10,
    });
    batch.set(c1.collection('quizzes').doc('quiz_1').collection('answerKeys').doc('q_2'), {
      questionId: 'q_2',
      quizId: 'quiz_1',
      correctAnswer: 'Custom Claims,Ownership checks',
    });
    batch.set(c1.collection('assignments').doc('asg_1'), {
      assignmentId: 'asg_1',
      courseId: 'course_paid_1',
      title: 'Threat Model Report',
      instructions: 'Write a concise threat model covering auth, storage, and quiz grading.',
      deadline: '2027-01-01',
    });

    batch.set(adminDb.collection('enrollments').doc('student_1_course_paid_1'), {
      enrollmentId: 'student_1_course_paid_1',
      studentId: 'student_1',
      courseId: 'course_paid_1',
      instructorId: 'instructor_1',
      status: 'active',
      paymentId: 'pay_valid_1',
      enrolledAt: now,
    });

    batch.set(adminDb.collection('notifications').doc('notif_admin_1'), {
      notificationId: 'notif_admin_1',
      userId: 'admin_1',
      title: 'Admin Alert',
      message: 'Confidential administrative notification.',
      isRead: false,
      createdAt: now,
    });

    batch.set(adminDb.collection('instructorApplications').doc('app_student2'), {
      userId: 'student_2',
      fullName: 'Student Two',
      expertise: 'Security Engineering',
      qualifications: 'MSc Information Security',
      experience: '5 years in backend web security',
      biography: 'Dedicated educator focused on secure full-stack engineering and Firebase rules.',
      status: 'pending',
      submittedAt: now,
    });

    batch.set(adminDb.collection('payments').doc('pay_valid_1'), {
      paymentId: 'pay_valid_1',
      studentId: 'student_1',
      courseId: 'course_paid_1',
      amount: 50,
      currency: 'USD',
      provider: 'stripe',
      transactionId: 'pi_test_1',
      status: 'verified',
      createdAt: now,
    });

    await batch.commit();
  });

  after(async () => {
    await Promise.all(createdApps.map((a) => deleteApp(a).catch(() => {})));
    await new Promise<void>((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  });

  test('Firestore rules block unauthenticated reads, role escalation, student self-completion, and client quiz/certificate writes', async () => {
    // Unauthenticated access checks
    const pubCatSnap = await getDoc(doc(anonDb, 'categories', 'cat_sec'));
    assert.equal(pubCatSnap.exists(), true);

    const pubCourses = await getDocs(
      query(collection(anonDb, 'courses'), where('status', '==', 'published'))
    );
    assert.equal(pubCourses.size >= 2, true);

    await expectFirestoreDenied(getDoc(doc(anonDb, 'courses', 'course_draft_1')), 'anon draft course');
    await expectFirestoreDenied(getDoc(doc(anonDb, 'users', 'student_1')), 'anon user read');
    await expectFirestoreDenied(getDoc(doc(anonDb, 'payments', 'pay_valid_1')), 'anon payment read');
    await expectFirestoreDenied(getDoc(doc(anonDb, 'courses', 'course_paid_1', 'lessonContent', 'les_1')), 'anon paid lessonContent');
    await expectFirestoreDenied(
      getDoc(doc(anonDb, 'courses', 'course_paid_1', 'quizzes', 'quiz_1', 'answerKeys', 'q_1')),
      'anon answerKey read'
    );
    await expectFirestoreDenied(
      getDocs(query(collection(anonDb, 'publicProfiles'), where('role', '==', 'student'))),
      'anon list student publicProfiles'
    );

    // Unverified user blocked from mutations
    await expectFirestoreDenied(
      setDoc(doc(unverified.db, 'notifications', 'notif_unverified_1'), {
        notificationId: 'notif_unverified_1',
        userId: 'unverified_1',
        title: 'Test',
        message: 'Testing unverified write',
        isRead: false,
        createdAt: serverTimestamp(),
      }),
      'unverified notification create'
    );

    // Student role escalation & admin impersonation blocked
    await expectFirestoreDenied(
      updateDoc(doc(student1.db, 'users', 'student_1'), { role: 'admin' }),
      'student self-escalation to admin on users'
    );
    await expectFirestoreDenied(
      updateDoc(doc(student1.db, 'users', 'student_1'), { role: 'instructor' }),
      'student self-escalation to instructor on users'
    );
    await expectFirestoreDenied(
      updateDoc(doc(student1.db, 'publicProfiles', 'student_1'), { role: 'admin' }),
      'student self-escalation on publicProfiles'
    );
    await expectFirestoreDenied(
      setDoc(doc(student1.db, 'admins', 'student_1'), {
        uid: 'student_1',
        email: 'student1@waxbaro.test',
        grantedAt: serverTimestamp(),
      }),
      'student create admins doc'
    );

    // Account with DB users.role='admin' but NO Custom Claim cannot read admin-only collections
    await expectFirestoreDenied(
      getDoc(doc(dbRoleSpoofUser.db, 'notifications', 'notif_admin_1')),
      'DB-role spoof admin claim bypass'
    );
    await expectFirestoreDenied(
      getDocs(collection(dbRoleSpoofUser.db, 'users')),
      'DB-role spoof list users'
    );

    // Student blocked from quiz answerKeys (read & write), direct quizAttempts writes, enrollment completion bypass, and direct certificate creation/mutation
    await expectFirestoreDenied(
      getDoc(doc(student1.db, 'courses', 'course_paid_1', 'quizzes', 'quiz_1', 'answerKeys', 'q_1')),
      'student answerKey read'
    );
    await expectFirestoreDenied(
      setDoc(doc(student1.db, 'courses', 'course_paid_1', 'quizzes', 'quiz_1', 'answerKeys', 'q_1'), {
        questionId: 'q_1',
        quizId: 'quiz_1',
        correctAnswer: 'Browser state',
      }),
      'student answerKey write'
    );
    await expectFirestoreDenied(
      getDoc(doc(instructor1.db, 'courses', 'course_paid_1', 'quizzes', 'quiz_1', 'answerKeys', 'q_1')),
      'instructor plaintext answerKey read'
    );
    await expectFirestoreDenied(
      setDoc(doc(student1.db, 'quizAttempts', 'forged_attempt_1'), {
        attemptId: 'forged_attempt_1',
        quizId: 'quiz_1',
        courseId: 'course_paid_1',
        studentId: 'student_1',
        score: 100,
        status: 'passed',
        submittedAt: serverTimestamp(),
      }),
      'student direct quizAttempt create'
    );
    await expectFirestoreDenied(
      updateDoc(doc(student1.db, 'enrollments', 'student_1_course_paid_1'), { status: 'completed' }),
      'student self-mark enrollment completed'
    );
    await expectFirestoreDenied(
      setDoc(doc(student1.db, 'certificates', 'student_1_course_paid_1'), {
        certificateId: 'student_1_course_paid_1',
        studentId: 'student_1',
        studentName: 'Student One',
        courseId: 'course_paid_1',
        courseTitle: 'Web Security Mastery',
        instructorId: 'instructor_1',
        instructorName: 'Instructor One',
        certificateNumber: 'WXB-FORGED-1',
        verificationCode: 'VER-FORGED-1',
        issuedAt: serverTimestamp(),
      }),
      'student direct certificate create'
    );
    await expectFirestoreDenied(
      setDoc(doc(student1.db, 'lessonProgress', 'student_1_les_1'), {
        progressId: 'student_1_les_1',
        studentId: 'student_1',
        courseId: 'course_paid_1',
        lessonId: 'les_1',
        completed: true,
        lastPosition: 300,
        watchedPercent: 100,
        updatedAt: serverTimestamp(),
      }),
      'student direct lessonProgress create bypass'
    );
    await expectFirestoreDenied(
      setDoc(doc(student1.db, 'submissions', 'sub_forged_path'), {
        submissionId: 'sub_forged_path',
        assignmentId: 'asg_1',
        courseId: 'course_paid_1',
        instructorId: 'instructor_1',
        studentId: 'student_1',
        studentName: 'Student One',
        filePath: 'fake-client-file.pdf',
        notes: 'Forged path',
        status: 'submitted',
        submittedAt: serverTimestamp(),
      }),
      'student submission with forged filePath'
    );
    await expectFirestoreDenied(
      setDoc(doc(student1.db, 'submissions', 'sub_external_url'), {
        submissionId: 'sub_external_url',
        assignmentId: 'asg_1',
        courseId: 'course_paid_1',
        instructorId: 'instructor_1',
        studentId: 'student_1',
        studentName: 'Student One',
        filePath: 'https://evil.example/fake.pdf',
        notes: 'External URL',
        status: 'submitted',
        submittedAt: serverTimestamp(),
      }),
      'student submission with arbitrary external HTTPS URL'
    );
    await expectFirestoreDenied(
      setDoc(doc(student2.db, 'payments', 'pay_forged_stripe'), {
        paymentId: 'pay_forged_stripe',
        studentId: 'student_2',
        courseId: 'course_paid_1',
        amount: 50,
        currency: 'USD',
        provider: 'stripe',
        transactionId: 'tx_123456',
        status: 'pending_verification',
        createdAt: serverTimestamp(),
      }),
      'student direct stripe payment create'
    );

    // Student CAN update own enrollment lastLessonId
    await updateDoc(doc(student1.db, 'enrollments', 'student_1_course_paid_1'), {
      lastLessonId: 'les_1',
    });

    // Unenrolled student_2 blocked from paid content, free self-enrollment on paid course, and other user's data
    await expectFirestoreDenied(
      getDoc(doc(student2.db, 'courses', 'course_paid_1', 'lessonContent', 'les_1')),
      'unenrolled paid lessonContent'
    );
    await expectFirestoreDenied(
      getDoc(doc(student2.db, 'courses', 'course_paid_1', 'resources', 'res_1')),
      'unenrolled paid resources'
    );
    await expectFirestoreDenied(
      setDoc(doc(student2.db, 'enrollments', 'student_2_course_paid_1'), {
        enrollmentId: 'student_2_course_paid_1',
        studentId: 'student_2',
        courseId: 'course_paid_1',
        instructorId: 'instructor_1',
        status: 'active',
        paymentId: 'free',
        enrolledAt: serverTimestamp(),
      }),
      'student free enrollment bypass on paid course'
    );
    await expectFirestoreDenied(
      getDoc(doc(student2.db, 'enrollments', 'student_1_course_paid_1')),
      'cross-student enrollment read'
    );

    // Instructor 2 cannot read/modify Instructor 1 course, quiz, or enrollments
    await expectFirestoreDenied(
      updateDoc(doc(instructor2.db, 'courses', 'course_paid_1'), {
        title: 'Hijacked Course Title',
        updatedAt: serverTimestamp(),
      }),
      'cross-instructor course overwrite'
    );
    await expectFirestoreDenied(
      setDoc(doc(instructor2.db, 'courses', 'course_paid_1', 'quizzes', 'quiz_hijack'), {
        quizId: 'quiz_hijack',
        courseId: 'course_paid_1',
        sectionId: 'sec_1',
        title: 'Hijacked Quiz',
        passingScore: 10,
        timeLimitMinutes: 5,
        maxAttempts: 5,
      }),
      'cross-instructor quiz write'
    );
    await expectFirestoreDenied(
      getDoc(doc(instructor2.db, 'enrollments', 'student_1_course_paid_1')),
      'cross-instructor enrollment read'
    );
    await expectFirestoreDenied(
      setDoc(doc(instructor2.db, 'notifications', 'notif_spoof_admin'), {
        notificationId: 'notif_spoof_admin',
        userId: 'admin_1',
        courseId: 'course_paid_1',
        title: 'Spoofed',
        message: 'Spoofed admin notification',
        isRead: false,
        createdAt: serverTimestamp(),
      }),
      'instructor spoofing notification to admin'
    );

    // Instructor 1 cannot directly publish a draft course without admin moderation
    await expectFirestoreDenied(
      updateDoc(doc(instructor1.db, 'courses', 'course_draft_1'), {
        status: 'published',
        updatedAt: serverTimestamp(),
      }),
      'instructor direct publish bypass'
    );

    // Regression: users with NO suspended claim (and no role/admin claims, or missing status field) work without undefined-property errors
    const noClaimsProfileSnap = await getDoc(doc(noClaimsUser.db, 'users', 'no_claims_1'));
    assert.equal(noClaimsProfileSnap.exists(), true);
    await expectFirestoreDenied(
      getDocs(collection(noClaimsUser.db, 'users')),
      'no-claims user cannot list all users'
    );
    await expectFirestoreDenied(
      updateDoc(doc(noClaimsUser.db, 'users', 'no_claims_1'), { role: 'instructor' }),
      'no-claims user cannot self-escalate role'
    );
    const noStatusProfileSnap = await getDoc(doc(noStatusUser.db, 'users', 'no_status_1'));
    assert.equal(noStatusProfileSnap.exists(), true);

    // Regression: explicitly suspended users are blocked whether suspended via custom claim OR Firestore status
    await expectFirestoreDenied(
      getDoc(doc(suspendedClaimUser.db, 'users', 'suspended_claim_1')),
      'suspended claim user Firestore self-read'
    );
    await expectFirestoreDenied(
      setDoc(doc(suspendedClaimUser.db, 'notifications', 'notif_susp_claim'), {
        notificationId: 'notif_susp_claim',
        userId: 'suspended_claim_1',
        title: 'Blocked',
        message: 'Should be rejected by rules.',
        isRead: false,
        createdAt: serverTimestamp(),
      }),
      'suspended claim user Firestore write'
    );
    await expectFirestoreDenied(
      getDoc(doc(suspendedDbUser.db, 'users', 'suspended_db_1')),
      'suspended DB status user Firestore self-read'
    );
    await expectFirestoreDenied(
      setDoc(doc(suspendedDbUser.db, 'notifications', 'notif_susp_db'), {
        notificationId: 'notif_susp_db',
        userId: 'suspended_db_1',
        title: 'Blocked',
        message: 'Should be rejected by rules.',
        isRead: false,
        createdAt: serverTimestamp(),
      }),
      'suspended DB status user Firestore write'
    );

    // Admin with Custom Claim CAN list users & read admin docs
    const adminUsersSnap = await getDocs(collection(admin1.db, 'users'));
    assert.equal(adminUsersSnap.size >= 6, true);
    const adminCertSnap = await getDocs(collection(admin1.db, 'admins'));
    assert.equal(adminCertSnap.size >= 1, true);
    await deleteDoc(doc(anonDb, 'categories', 'nonexistent')).catch(() => {});
  });

  test('Cloud Storage rules block unauthorized uploads/reads and enforce owner + admin isolation', async () => {
    const pngBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    const pdfBytes = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34]);

    // Unauthenticated & student blocked from admin/privileged paths
    await expectStorageDenied(
      uploadBytes(ref(anonStorage, 'thumbnails/course_paid_1/evil.png'), pngBytes, { contentType: 'image/png' }),
      'anon thumbnail upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(student1.storage, 'thumbnails/course_paid_1/hijack.png'), pngBytes, { contentType: 'image/png' }),
      'student thumbnail upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(student1.storage, 'certificates/student_1/forged.pdf'), pdfBytes, { contentType: 'application/pdf' }),
      'student certificate upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(dbRoleSpoofUser.storage, 'certificates/db_spoof_1/forged.pdf'), pdfBytes, { contentType: 'application/pdf' }),
      'DB-role spoof certificate upload'
    );

    // Unauthorized, unverified, suspended, empty, oversized, and dangerous-MIME avatar uploads blocked
    await expectStorageDenied(
      uploadBytes(ref(anonStorage, 'avatars/student_1/anon.png'), pngBytes, { contentType: 'image/png' }),
      'anon avatar upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(unverified.storage, 'avatars/unverified_1/avatar.png'), pngBytes, { contentType: 'image/png' }),
      'unverified avatar upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(suspendedClaimUser.storage, 'avatars/suspended_claim_1/avatar.png'), pngBytes, { contentType: 'image/png' }),
      'suspended claim avatar upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(student1.storage, 'avatars/student_2/pwn.png'), pngBytes, { contentType: 'image/png' }),
      'student cross-user avatar upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(student1.storage, 'avatars/student_1/xss.svg'), new TextEncoder().encode('<svg/>'), { contentType: 'image/svg+xml' }),
      'student svg avatar upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(student1.storage, 'avatars/student_1/empty.png'), new Uint8Array(0), { contentType: 'image/png' }),
      'student empty avatar upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(student1.storage, 'avatars/student_1/huge.png'), new Uint8Array(5 * 1024 * 1024), { contentType: 'image/png' }),
      'student oversized avatar upload'
    );
    await expectStorageDenied(
      uploadBytes(ref(student1.storage, 'submissions/course_paid_1/asg_1/student_2/work.pdf'), pdfBytes, { contentType: 'application/pdf' }),
      'student cross-user submission upload'
    );

    // Legitimate owner uploads succeed (including users with NO suspended claim and NO custom claims)
    await uploadBytes(ref(student1.storage, 'avatars/student_1/avatar.png'), pngBytes, { contentType: 'image/png' });
    await uploadBytes(ref(noClaimsUser.storage, 'avatars/no_claims_1/avatar.png'), pngBytes, { contentType: 'image/png' });
    await uploadBytes(ref(student1.storage, 'submissions/course_paid_1/asg_1/student_1/report.pdf'), pdfBytes, { contentType: 'application/pdf' });

    // Cross-user avatar overwrite denied
    await expectStorageDenied(
      uploadBytes(ref(student2.storage, 'avatars/student_1/avatar.png'), pngBytes, { contentType: 'image/png' }),
      'cross-user avatar overwrite'
    );

    // Cross-student submission read denied, owner read allowed
    await expectStorageDenied(
      getBytes(ref(student2.storage, 'submissions/course_paid_1/asg_1/student_1/report.pdf')),
      'cross-student submission read'
    );
    const ownedSubBytes = await getBytes(ref(student1.storage, 'submissions/course_paid_1/asg_1/student_1/report.pdf'));
    assert.equal(ownedSubBytes.byteLength, pdfBytes.byteLength);

    // Admin uploads certificate & course-material; certificate readable by owner + admin only, hidden from other students
    await uploadBytes(ref(admin1.storage, 'certificates/student_1/cert.pdf'), pdfBytes, { contentType: 'application/pdf' });
    await uploadBytes(ref(admin1.storage, 'course-materials/course_paid_1/les_1/guide.pdf'), pdfBytes, { contentType: 'application/pdf' });

    const ownerCertBytes = await getBytes(ref(student1.storage, 'certificates/student_1/cert.pdf'));
    assert.equal(ownerCertBytes.byteLength, pdfBytes.byteLength);
    await expectStorageDenied(
      getBytes(ref(student2.storage, 'certificates/student_1/cert.pdf')),
      'cross-student certificate storage read'
    );
    await expectStorageDenied(
      getBytes(ref(student1.storage, 'course-materials/course_paid_1/les_1/guide.pdf')),
      'student direct course-materials read'
    );
  });

  test('Tasks 1-4 Backend APIs enforce claims, ownership, server-side quiz grading, completion checks, and admin security', async () => {
    // Task 3: /api/quizzes/seal Role + Ownership Enforcement
    const studentSealRes = await fetch(`${baseUrl}/api/quizzes/seal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        questionId: 'q_1',
        correctAnswer: 'Server backend',
        role: 'admin',
      }),
    });
    assert.equal(studentSealRes.status, 403);

    const wrongInstructorSealRes = await fetch(`${baseUrl}/api/quizzes/seal`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${instructor2.idToken}`,
        'X-User-Role': 'admin',
      },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        questionId: 'q_1',
        correctAnswer: 'Server backend',
        role: 'admin',
      }),
    });
    assert.equal(wrongInstructorSealRes.status, 403);

    const ownerSealRes = await fetch(`${baseUrl}/api/quizzes/seal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${instructor1.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        questionId: 'q_3',
        correctAnswer: 'HMAC',
        points: 10,
      }),
    });
    assert.equal(ownerSealRes.status, 200);
    const { sealedKey } = (await ownerSealRes.json()) as { sealedKey: string };
    assert.ok(sealedKey && sealedKey.length > 20);

    // Task 1: Server-Side Authoritative Quiz Grading
    const unenrolledGradeRes = await fetch(`${baseUrl}/api/quizzes/grade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student2.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        answers: { q_1: 'Server backend', q_2: ['Custom Claims', 'Ownership checks'] },
      }),
    });
    assert.equal(unenrolledGradeRes.status, 403);

    // Attempt 1: Wrong answers + forged passing fields MUST be ignored by backend
    const forgedFailRes = await fetch(`${baseUrl}/api/quizzes/grade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        score: 100,
        passed: true,
        status: 'passed',
        passingScore: 0,
        questions: [],
        answers: { q_1: 'Browser state', q_2: ['Hidden CSS buttons'] },
      }),
    });
    assert.equal(forgedFailRes.status, 200);
    const forgedFailData = (await forgedFailRes.json()) as {
      score: number;
      passed: boolean;
      status: string;
      attempt: { attemptId: string; score: number; status: string };
    };
    assert.equal(forgedFailData.score, 0);
    assert.equal(forgedFailData.passed, false);
    assert.equal(forgedFailData.status, 'failed');

    // Attempt 2: Correct answers succeed and persist server-side
    const passRes = await fetch(`${baseUrl}/api/quizzes/grade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        answers: { q_1: 'Server backend', q_2: ['Ownership checks', 'Custom Claims'] },
      }),
    });
    assert.equal(passRes.status, 200);
    const passData = (await passRes.json()) as { score: number; passed: boolean; status: string };
    assert.equal(passData.score, 100);
    assert.equal(passData.passed, true);
    assert.equal(passData.status, 'passed');

    // Attempt 3: Exceeding maxAttempts=2 rejected with 403
    const thirdAttemptRes = await fetch(`${baseUrl}/api/quizzes/grade`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        answers: { q_1: 'Server backend', q_2: ['Custom Claims', 'Ownership checks'] },
      }),
    });
    assert.equal(thirdAttemptRes.status, 403);

    // Task 2: Certificate Issuance blocked until all lessons & assignments completed
    const prematureCertRes = await fetch(`${baseUrl}/api/certificates/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({ courseId: 'course_paid_1' }),
    });
    assert.equal(prematureCertRes.status, 403);
    const prematureJson = (await prematureCertRes.json()) as {
      requirements: { missingLessons: string[]; missingAssignments: string[]; unpassedQuizzes: string[] };
    };
    assert.equal(prematureJson.requirements.missingLessons.length, 1);
    assert.equal(prematureJson.requirements.missingAssignments.length, 1);
    assert.equal(prematureJson.requirements.unpassedQuizzes.length, 0);

    // Complete lesson via trusted backend API & submit assignment with validated Storage path
    const lessonProgRes = await fetch(`${baseUrl}/api/lessons/progress`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        lessonId: 'les_1',
        lastPosition: 300,
        watchedPercent: 100,
        completedRequested: true,
      }),
    });
    assert.equal(lessonProgRes.status, 200);

    await setDoc(doc(student1.db, 'submissions', 'sub_student1_1'), {
      submissionId: 'sub_student1_1',
      assignmentId: 'asg_1',
      courseId: 'course_paid_1',
      instructorId: 'instructor_1',
      studentId: 'student_1',
      studentName: 'Student One',
      filePath: 'submissions/course_paid_1/asg_1/student_1/report.pdf',
      notes: 'Completed threat model submission.',
      status: 'submitted',
      submittedAt: serverTimestamp(),
    });

    // Certificate issuance remains blocked until instructor grades the submitted assignment
    const ungradedCertRes = await fetch(`${baseUrl}/api/certificates/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({ courseId: 'course_paid_1' }),
    });
    assert.equal(ungradedCertRes.status, 403);
    const ungradedCertJson = (await ungradedCertRes.json()) as {
      requirements: { pendingApprovalAssignments: string[] };
    };
    assert.equal(ungradedCertJson.requirements.pendingApprovalAssignments.length, 1);

    // Instructor grades submission cleanly
    await updateDoc(doc(instructor1.db, 'submissions', 'sub_student1_1'), {
      status: 'graded',
      grade: 95,
      feedback: 'Clear, accurate threat model.',
    });

    // Now /api/certificates/issue verifies everything & issues certificate + marks enrollment completed
    const issueRes = await fetch(`${baseUrl}/api/certificates/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({ courseId: 'course_paid_1' }),
    });
    assert.equal(issueRes.status, 201);
    const issueJson = (await issueRes.json()) as {
      certificate: { certificateId: string; verificationCode: string; certificateNumber: string };
    };
    assert.equal(issueJson.certificate.certificateId, 'student_1_course_paid_1');

    const enrollmentAfterCert = await getDoc(doc(student1.db, 'enrollments', 'student_1_course_paid_1'));
    assert.equal(enrollmentAfterCert.data()?.status, 'completed');

    // Public verification endpoint hides internal UIDs
    const verifyRes = await fetch(
      `${baseUrl}/api/certificates/verify?code=${encodeURIComponent(issueJson.certificate.verificationCode)}`
    );
    assert.equal(verifyRes.status, 200);
    const verifyJson = (await verifyRes.json()) as { certificate: Record<string, unknown> };
    assert.equal(verifyJson.certificate.certificateNumber, issueJson.certificate.certificateNumber);
    assert.equal('studentId' in verifyJson.certificate, false);
    assert.equal('instructorId' in verifyJson.certificate, false);

    // Cross-user certificate email rejected (403); owner succeeds (200)
    const crossEmailRes = await fetch(`${baseUrl}/api/certificates/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student2.idToken}` },
      body: JSON.stringify({ courseId: 'course_paid_1', certificateId: 'student_1_course_paid_1' }),
    });
    assert.equal(crossEmailRes.status, 403);

    const ownerEmailRes = await fetch(`${baseUrl}/api/certificates/send-email`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({ courseId: 'course_paid_1', certificateId: 'student_1_course_paid_1' }),
    });
    assert.equal(ownerEmailRes.status, 200);

    // Task 4: Admin Custom Claims & Bootstrap Protection
    const studentPromoteRes = await fetch(`${baseUrl}/api/admin/users/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({ targetUid: 'student_1', role: 'admin', status: 'active' }),
    });
    assert.equal(studentPromoteRes.status, 403);

    const dbSpoofPromoteRes = await fetch(`${baseUrl}/api/admin/users/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${dbRoleSpoofUser.idToken}` },
      body: JSON.stringify({ targetUid: 'db_spoof_1', role: 'admin', status: 'active' }),
    });
    assert.equal(dbSpoofPromoteRes.status, 403);

    const bootstrapBlockedRes = await fetch(`${baseUrl}/api/admin/bootstrap`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student1.idToken}` },
      body: JSON.stringify({ bootstrapToken: process.env.ADMIN_BOOTSTRAP_TOKEN }),
    });
    assert.equal(bootstrapBlockedRes.status, 403);

    const approveRes = await fetch(`${baseUrl}/api/admin/instructor-applications/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin1.idToken}` },
      body: JSON.stringify({ applicationId: 'app_student2', decision: 'approved' }),
    });
    assert.equal(approveRes.status, 200);

    const updatedStudent2Record = await getAuth(getApp()).getUser('student_2');
    assert.equal(updatedStudent2Record.customClaims?.role, 'instructor');
    assert.equal(updatedStudent2Record.customClaims?.admin, false);

    // Legitimate regression checks: Instructor course update + submission grading + enrolled notification + Student review + Admin moderation
    await updateDoc(doc(instructor1.db, 'courses', 'course_draft_1'), {
      title: 'Private Draft Course Updated',
      status: 'pending_review',
      updatedAt: serverTimestamp(),
    });
    await updateDoc(doc(admin1.db, 'courses', 'course_draft_1'), {
      status: 'published',
      updatedAt: serverTimestamp(),
    });
    await setDoc(doc(instructor1.db, 'notifications', 'notif_graded_1'), {
      notificationId: 'notif_graded_1',
      userId: 'student_1',
      courseId: 'course_paid_1',
      title: 'Assignment Graded',
      message: 'Your Threat Model Report received 95/100.',
      isRead: false,
      createdAt: serverTimestamp(),
    });
    await setDoc(doc(student1.db, 'reviews', 'student_1_course_paid_1'), {
      reviewId: 'student_1_course_paid_1',
      courseId: 'course_paid_1',
      studentId: 'student_1',
      studentName: 'Student One',
      rating: 5,
      comment: 'Excellent practical security labs and feedback.',
      createdAt: serverTimestamp(),
    });

    // P0-2: Suspending student_2 revokes token, disables Auth account, and blocks Firestore access
    const suspendStudent2Res = await fetch(`${baseUrl}/api/admin/users/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin1.idToken}` },
      body: JSON.stringify({ targetUid: 'student_2', role: 'student', status: 'suspended' }),
    });
    assert.equal(suspendStudent2Res.status, 200);

    const suspendedUserRecord = await getAuth(getApp()).getUser('student_2');
    assert.equal(suspendedUserRecord.disabled, true);
    assert.equal(suspendedUserRecord.customClaims?.suspended, true);

    const suspendedApiRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${student2.idToken}` },
      body: JSON.stringify({ provider: 'evc_plus', courseId: 'course_paid_1' }),
    });
    assert.equal(suspendedApiRes.status === 401 || suspendedApiRes.status === 403, true);

    await expectFirestoreDenied(
      getDoc(doc(student2.db, 'users', 'student_2')),
      'suspended student2 Firestore self-read'
    );

    // Verify suspended-claim and suspended-DB users are also rejected by protected backend APIs
    const suspendedClaimApiRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${suspendedClaimUser.idToken}` },
      body: JSON.stringify({ provider: 'evc_plus', courseId: 'course_paid_1' }),
    });
    assert.equal(suspendedClaimApiRes.status === 401 || suspendedClaimApiRes.status === 403, true);

    const suspendedDbApiRes = await fetch(`${baseUrl}/api/payments/checkout`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${suspendedDbUser.idToken}` },
      body: JSON.stringify({ provider: 'evc_plus', courseId: 'course_paid_1' }),
    });
    assert.equal(suspendedDbApiRes.status === 401 || suspendedDbApiRes.status === 403, true);

    // Verify no-claims user cannot seal quiz answers
    const noClaimsSealRes = await fetch(`${baseUrl}/api/quizzes/seal`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${noClaimsUser.idToken}` },
      body: JSON.stringify({
        courseId: 'course_paid_1',
        quizId: 'quiz_1',
        questionId: 'q_1',
        correctAnswer: 'Server backend',
      }),
    });
    assert.equal(noClaimsSealRes.status, 403);

    // Student cannot mutate or delete an issued certificate
    await expectFirestoreDenied(
      updateDoc(doc(student1.db, 'certificates', 'student_1_course_paid_1'), {
        courseTitle: 'Tampered Course Title',
      }),
      'student certificate update'
    );
    await expectFirestoreDenied(
      deleteDoc(doc(student1.db, 'certificates', 'student_1_course_paid_1')),
      'student certificate delete'
    );

    const reactivateStudent2Res = await fetch(`${baseUrl}/api/admin/users/role`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${admin1.idToken}` },
      body: JSON.stringify({ targetUid: 'student_2', role: 'student', status: 'active' }),
    });
    assert.equal(reactivateStudent2Res.status, 200);
    const reactivatedStudent2Record = await getAuth(getApp()).getUser('student_2');
    assert.equal(reactivatedStudent2Record.disabled, false);
    assert.equal(reactivatedStudent2Record.customClaims?.suspended, undefined);
  });
});
