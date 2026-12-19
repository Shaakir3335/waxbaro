import {
  Timestamp,
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { auth, db, getAppCheckTokenHeader } from '../lib/firebase/config';
import { handleFirestoreError, OperationType } from '../lib/firebase/errors';
import { COURSE_IMAGES, estimateReadingTime, generateSafeId } from '../lib/utils/format';
import { isValidSubmissionFilePath } from '../lib/validations/schemas';
import type {
  AppNotification,
  Assignment,
  AuditLog,
  BlogArticle,
  BlogCategory,
  Category,
  Certificate,
  ContactMessage,
  Course,
  CourseSection,
  Enrollment,
  InstructorApplication,
  LessonContent,
  LessonMeta,
  LessonProgress,
  LessonResource,
  NewsletterSubscription,
  Payment,
  PaymentProvider,
  PlatformSettings,
  PublicProfile,
  Quiz,
  QuizAttempt,
  QuizQuestion,
  Review,
  SecurityAttemptEvent,
  SecurityBlockRule,
  Submission,
  Testimonial,
  UserProfile,
  UserRole,
  WishlistItem,
} from '../types/lms';

async function getIdTokenHeader(): Promise<Record<string, string>> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  const [token, appCheckHeader] = await Promise.all([
    user.getIdToken(),
    getAppCheckTokenHeader(),
  ]);
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`,
    ...appCheckHeader,
  };
}

function toTimestampMillis(value: unknown): number {
  if (!value) return 0;
  if (
    typeof value === 'object' &&
    value !== null &&
    'toMillis' in value &&
    typeof (value as { toMillis: unknown }).toMillis === 'function'
  ) {
    return (value as { toMillis: () => number }).toMillis();
  }
  if (typeof value === 'string' || typeof value === 'number') {
    const ms = new Date(value).getTime();
    return Number.isNaN(ms) ? 0 : ms;
  }
  return 0;
}

// ==========================================
// Audit & Notifications
// ==========================================
export async function recordAuditLog(action: string, target: string): Promise<void> {
  const uid = auth.currentUser?.uid;
  if (!uid) return;
  const logId = generateSafeId('log');
  try {
    await setDoc(doc(db, 'auditLogs', logId), {
      logId,
      actorId: uid,
      action: action.slice(0, 100),
      target: target.slice(0, 160),
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `auditLogs/${logId}`);
  }
}

export async function createNotification(
  userId: string,
  title: string,
  message: string,
  courseId?: string
): Promise<void> {
  const notificationId = generateSafeId('notif');
  const payload: Record<string, unknown> = {
    notificationId,
    userId,
    title: title.slice(0, 120),
    message: message.slice(0, 500),
    isRead: false,
    createdAt: serverTimestamp(),
  };
  if (courseId) payload.courseId = courseId;
  try {
    await setDoc(doc(db, 'notifications', notificationId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `notifications/${notificationId}`);
  }
}

export async function getUserNotifications(userId: string): Promise<AppNotification[]> {
  try {
    const q = query(
      collection(db, 'notifications'),
      where('userId', '==', userId),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as AppNotification)
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(notificationId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', notificationId), { isRead: true });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${notificationId}`);
  }
}

// ==========================================
// Categories & Public Catalog
// ==========================================
export async function listCategories(): Promise<Category[]> {
  try {
    const q = query(collection(db, 'categories'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Category);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'categories');
  }
}

export async function saveCategory(cat: Category): Promise<void> {
  try {
    await setDoc(doc(db, 'categories', cat.categoryId), cat);
    await recordAuditLog('category_saved', cat.categoryId);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `categories/${cat.categoryId}`);
  }
}

export async function deleteCategory(categoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'categories', categoryId));
    await recordAuditLog('category_deleted', categoryId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `categories/${categoryId}`);
  }
}

export async function listPublishedCourses(maxCount = 50): Promise<Course[]> {
  try {
    const q = query(
      collection(db, 'courses'),
      where('status', '==', 'published'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Course)
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'courses');
  }
}

export async function listAllCoursesAdmin(maxCount = 100): Promise<Course[]> {
  try {
    const q = query(collection(db, 'courses'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Course);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'courses');
  }
}

export async function listInstructorCourses(instructorId: string): Promise<Course[]> {
  try {
    const q = query(
      collection(db, 'courses'),
      where('instructorId', '==', instructorId),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Course)
      .sort((a, b) => toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'courses');
  }
}

export async function getCourseById(courseId: string): Promise<Course | null> {
  try {
    const snap = await getDoc(doc(db, 'courses', courseId));
    return snap.exists() ? (snap.data() as Course) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `courses/${courseId}`);
  }
}

export async function listPublicInstructors(): Promise<PublicProfile[]> {
  try {
    const q = query(
      collection(db, 'publicProfiles'),
      where('role', '==', 'instructor'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as PublicProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'publicProfiles');
  }
}

export async function getPublicProfileById(uid: string): Promise<PublicProfile | null> {
  if (!uid) return null;
  try {
    const snap = await getDoc(doc(db, 'publicProfiles', uid));
    return snap.exists() ? (snap.data() as PublicProfile) : null;
  } catch {
    return null;
  }
}

// ==========================================
// Course Builder (Sections, Lessons, Quizzes, Assignments)
// ==========================================
export async function createOrUpdateCourse(
  course: Omit<Course, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const payload: Record<string, unknown> = {
    courseId: course.courseId,
    instructorId: course.instructorId,
    instructorName: course.instructorName,
    title: course.title,
    subtitle: course.subtitle,
    description: course.description,
    categoryId: course.categoryId,
    level: course.level,
    language: course.language,
    price: Number.isFinite(course.price) ? course.price : 0,
    status: course.status,
    updatedAt: serverTimestamp(),
  };

  if (course.slug) payload.slug = course.slug;
  if (course.thumbnailUrl) payload.thumbnailUrl = course.thumbnailUrl;
  if (course.introVideoUrl) payload.introVideoUrl = course.introVideoUrl;
  if (typeof course.durationMinutes === 'number' && Number.isFinite(course.durationMinutes)) {
    payload.durationMinutes = course.durationMinutes;
  }
  if (course.learningObjectives?.length) payload.learningObjectives = course.learningObjectives;
  if (course.requirements?.length) payload.requirements = course.requirements;
  if (course.materialsIncluded?.length) payload.materialsIncluded = course.materialsIncluded;
  if (course.targetAudience) payload.targetAudience = course.targetAudience;
  if (course.tags?.length) payload.tags = course.tags;
  if (typeof course.isPublicCourse === 'boolean') payload.isPublicCourse = course.isPublicCourse;
  if (course.scheduledFor) payload.scheduledFor = course.scheduledFor;
  if (course.contentDrip) {
    const drip: Record<string, unknown> = {
      enabled: course.contentDrip.enabled,
      mode: course.contentDrip.mode,
    };
    if (typeof course.contentDrip.daysInterval === 'number' && Number.isFinite(course.contentDrip.daysInterval)) {
      drip.daysInterval = course.contentDrip.daysInterval;
    }
    if (course.contentDrip.unlockDate) {
      drip.unlockDate = course.contentDrip.unlockDate;
    }
    payload.contentDrip = drip;
  }
  if (typeof course.maxStudents === 'number' && Number.isFinite(course.maxStudents)) {
    payload.maxStudents = course.maxStudents;
  }
  if (course.enrollmentDeadline) payload.enrollmentDeadline = course.enrollmentDeadline;
  if (course.prerequisites?.length) payload.prerequisites = course.prerequisites;
  if (course.courseAttachments?.length) payload.courseAttachments = course.courseAttachments;
  if (course.liveClass) {
    const live: Record<string, unknown> = {
      enabled: course.liveClass.enabled,
      title: course.liveClass.title || 'Live Session',
      scheduledAt: course.liveClass.scheduledAt || '',
      meetingUrl: course.liveClass.meetingUrl || '',
    };
    if (typeof course.liveClass.durationMinutes === 'number' && Number.isFinite(course.liveClass.durationMinutes)) {
      live.durationMinutes = course.liveClass.durationMinutes;
    }
    if (course.liveClass.notes) live.notes = course.liveClass.notes;
    payload.liveClass = live;
  }
  if (typeof course.certificateEnabled === 'boolean') {
    payload.certificateEnabled = course.certificateEnabled;
  }
  if (course.certificateTemplate) payload.certificateTemplate = course.certificateTemplate;
  if (course.certificateSubtitle) payload.certificateSubtitle = course.certificateSubtitle;
  if (course.certificateLogoUrl) {
    payload.certificateLogoUrl = course.certificateLogoUrl;
  } else if (!isNew) {
    payload.certificateLogoUrl = deleteField();
  }
  if (typeof course.featured === 'boolean') payload.featured = course.featured;
  if (isNew) payload.createdAt = serverTimestamp();

  try {
    if (isNew) {
      await setDoc(doc(db, 'courses', course.courseId), payload);
      await recordAuditLog('course_created', course.courseId);
    } else {
      await updateDoc(doc(db, 'courses', course.courseId), payload);
      await recordAuditLog('course_updated', course.courseId);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `courses/${course.courseId}`);
  }
}

export async function syncInstructorNameOnCourses(
  instructorId: string,
  newInstructorName: string
): Promise<number> {
  const cleanName = newInstructorName.trim();
  if (!instructorId || cleanName.length < 2) return 0;

  try {
    const courses = await listInstructorCourses(instructorId);
    const toUpdate = courses.filter((c) => c.instructorName !== cleanName);
    if (toUpdate.length === 0) return 0;

    const batch = writeBatch(db);
    for (const c of toUpdate) {
      batch.update(doc(db, 'courses', c.courseId), {
        instructorName: cleanName,
        updatedAt: serverTimestamp(),
      });
    }
    await batch.commit();
    return toUpdate.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'courses');
  }
}

export async function updateCourseStatusAdmin(
  courseId: string,
  status: Course['status'],
  featured?: boolean
): Promise<void> {
  try {
    const update: Record<string, unknown> = { status, updatedAt: serverTimestamp() };
    if (typeof featured === 'boolean') update.featured = featured;
    await updateDoc(doc(db, 'courses', courseId), update);
    await recordAuditLog(`course_status_${status}`, courseId);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `courses/${courseId}`);
  }
}

export async function listCourseSections(courseId: string): Promise<CourseSection[]> {
  try {
    const q = query(collection(db, 'courses', courseId, 'sections'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as CourseSection).sort((a, b) => a.order - b.order);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `courses/${courseId}/sections`);
  }
}

export async function saveCourseSection(section: CourseSection): Promise<void> {
  const payload: Record<string, unknown> = {
    sectionId: section.sectionId,
    courseId: section.courseId,
    title: section.title,
    order: section.order,
  };
  if (section.summary?.trim()) payload.summary = section.summary.trim();
  try {
    await setDoc(doc(db, 'courses', section.courseId, 'sections', section.sectionId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `courses/${section.courseId}/sections/${section.sectionId}`);
  }
}

export async function deleteCourseSection(courseId: string, sectionId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'courses', courseId, 'sections', sectionId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `courses/${courseId}/sections/${sectionId}`);
  }
}

export async function duplicateCourseSectionWithContent(params: {
  courseId: string;
  sourceSection: CourseSection;
  sourceLessons: LessonMeta[];
  sourceQuizzes: Quiz[];
  nextOrder: number;
  baseLessonOrder: number;
}): Promise<string> {
  const newSectionId = generateSafeId('sec');
  const newSection: CourseSection = {
    sectionId: newSectionId,
    courseId: params.courseId,
    title: `${params.sourceSection.title} (Copy)`.slice(0, 140),
    summary: params.sourceSection.summary,
    order: params.nextOrder,
  };
  await saveCourseSection(newSection);

  let offset = 1;
  for (const les of params.sourceLessons) {
    const content = await getLessonContent(params.courseId, les.lessonId);
    const newLessonId = generateSafeId('les');
    await saveLessonWithContent(
      {
        ...les,
        lessonId: newLessonId,
        sectionId: newSectionId,
        order: params.baseLessonOrder + offset,
        createdAt: undefined,
      },
      {
        lessonId: newLessonId,
        courseId: params.courseId,
        videoProvider: content?.videoProvider || les.videoProvider || 'none',
        videoId: content?.videoId,
        videoUrl: content?.videoUrl,
        textContent: content?.textContent,
      }
    );
    offset += 1;
  }

  for (const qz of params.sourceQuizzes) {
    const newQuizId = generateSafeId('quiz');
    await saveCourseQuiz({
      ...qz,
      quizId: newQuizId,
      sectionId: newSectionId,
    });
  }

  return newSectionId;
}

export async function listCourseLessons(courseId: string): Promise<LessonMeta[]> {
  try {
    const q = query(collection(db, 'courses', courseId, 'lessons'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as LessonMeta).sort((a, b) => a.order - b.order);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `courses/${courseId}/lessons`);
  }
}

export async function saveLessonWithContent(meta: LessonMeta, content: LessonContent): Promise<void> {
  const batch = writeBatch(db);
  const metaPayload: Record<string, unknown> = {
    lessonId: meta.lessonId,
    courseId: meta.courseId,
    sectionId: meta.sectionId,
    title: meta.title,
    contentType: meta.contentType,
    videoProvider: meta.videoProvider || (meta.contentType === 'video' ? 'youtube' : 'none'),
    durationSeconds: meta.durationSeconds,
    duration: meta.durationSeconds,
    order: meta.order,
    isPreview: meta.isPreview,
    completionRule: meta.completionRule || 'manual',
    createdAt: meta.createdAt || serverTimestamp(),
  };
  if (meta.description) metaPayload.description = meta.description;
  if (meta.thumbnailUrl) metaPayload.thumbnailUrl = meta.thumbnailUrl;

  const contentPayload: Record<string, unknown> = {
    lessonId: content.lessonId,
    courseId: content.courseId,
    videoProvider: content.videoProvider || (meta.contentType === 'video' ? 'youtube' : 'none'),
  };
  if (content.videoId) contentPayload.videoId = content.videoId;
  if (content.videoUrl) contentPayload.videoUrl = content.videoUrl;
  if (content.textContent) contentPayload.textContent = content.textContent;

  batch.set(doc(db, 'courses', meta.courseId, 'lessons', meta.lessonId), metaPayload);
  batch.set(doc(db, 'courses', meta.courseId, 'lessonContent', meta.lessonId), contentPayload);
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `courses/${meta.courseId}/lessons/${meta.lessonId}`);
  }
}

export async function reorderCourseLessons(courseId: string, lessons: LessonMeta[]): Promise<void> {
  const batch = writeBatch(db);
  lessons.forEach((lesson, index) => {
    batch.update(doc(db, 'courses', courseId, 'lessons', lesson.lessonId), { order: index + 1 });
  });
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `courses/${courseId}/lessons`);
  }
}

export async function getLessonContent(courseId: string, lessonId: string): Promise<LessonContent | null> {
  try {
    const snap = await getDoc(doc(db, 'courses', courseId, 'lessonContent', lessonId));
    return snap.exists() ? (snap.data() as LessonContent) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `courses/${courseId}/lessonContent/${lessonId}`);
  }
}

export async function deleteCourseLesson(courseId: string, lessonId: string): Promise<void> {
  const batch = writeBatch(db);
  batch.delete(doc(db, 'courses', courseId, 'lessons', lessonId));
  batch.delete(doc(db, 'courses', courseId, 'lessonContent', lessonId));
  try {
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `courses/${courseId}/lessons/${lessonId}`);
  }
}

export async function listCourseResources(courseId: string): Promise<LessonResource[]> {
  try {
    const q = query(collection(db, 'courses', courseId, 'resources'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as LessonResource);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `courses/${courseId}/resources`);
  }
}

export async function saveLessonResource(resource: LessonResource): Promise<void> {
  try {
    await setDoc(doc(db, 'courses', resource.courseId, 'resources', resource.resourceId), resource);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `courses/${resource.courseId}/resources/${resource.resourceId}`);
  }
}

export async function deleteLessonResource(courseId: string, resourceId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'courses', courseId, 'resources', resourceId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `courses/${courseId}/resources/${resourceId}`);
  }
}

// ==========================================
// Quizzes & Server-Sealed Grading
// ==========================================
export async function listCourseQuizzes(courseId: string): Promise<Quiz[]> {
  try {
    const q = query(collection(db, 'courses', courseId, 'quizzes'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Quiz);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `courses/${courseId}/quizzes`);
  }
}

export async function saveCourseQuiz(quiz: Quiz): Promise<void> {
  const payload: Record<string, unknown> = {
    quizId: quiz.quizId,
    courseId: quiz.courseId,
    sectionId: quiz.sectionId,
    title: quiz.title,
    passingScore: quiz.passingScore,
    timeLimitMinutes: quiz.timeLimitMinutes,
    maxAttempts: quiz.maxAttempts,
    randomizeQuestions: Boolean(quiz.randomizeQuestions),
    isInteractive: Boolean(quiz.isInteractive),
    instantFeedback: Boolean(quiz.instantFeedback),
  };
  if (quiz.summary?.trim()) payload.summary = quiz.summary.trim();
  try {
    await setDoc(doc(db, 'courses', quiz.courseId, 'quizzes', quiz.quizId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `courses/${quiz.courseId}/quizzes/${quiz.quizId}`);
  }
}

export async function deleteCourseQuiz(courseId: string, quizId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'courses', courseId, 'quizzes', quizId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `courses/${courseId}/quizzes/${quizId}`);
  }
}

export async function importLessonFromContentBank(params: {
  sourceCourseId: string;
  sourceLesson: LessonMeta;
  targetCourseId: string;
  targetSectionId: string;
  nextOrder: number;
}): Promise<string> {
  const content = await getLessonContent(params.sourceCourseId, params.sourceLesson.lessonId);
  const newLessonId = generateSafeId('les');
  await saveLessonWithContent(
    {
      ...params.sourceLesson,
      lessonId: newLessonId,
      courseId: params.targetCourseId,
      sectionId: params.targetSectionId,
      order: params.nextOrder,
      createdAt: undefined,
    },
    {
      lessonId: newLessonId,
      courseId: params.targetCourseId,
      videoProvider: content?.videoProvider || params.sourceLesson.videoProvider || 'none',
      videoId: content?.videoId,
      videoUrl: content?.videoUrl,
      textContent: content?.textContent,
    }
  );
  return newLessonId;
}

export async function importQuizFromContentBank(params: {
  sourceCourseId: string;
  sourceQuiz: Quiz;
  targetCourseId: string;
  targetSectionId: string;
}): Promise<string> {
  const newQuizId = generateSafeId('quiz');
  await saveCourseQuiz({
    ...params.sourceQuiz,
    quizId: newQuizId,
    courseId: params.targetCourseId,
    sectionId: params.targetSectionId,
  });
  return newQuizId;
}

export async function listQuizQuestions(courseId: string, quizId: string): Promise<QuizQuestion[]> {
  try {
    const q = query(collection(db, 'courses', courseId, 'quizzes', quizId, 'questions'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as QuizQuestion);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `courses/${courseId}/quizzes/${quizId}/questions`);
  }
}

export async function saveQuizQuestionWithSealedKey(
  courseId: string,
  question: Omit<QuizQuestion, 'sealedKey'>,
  correctAnswer: string
): Promise<void> {
  const headers = await getIdTokenHeader();
  const sealRes = await fetch('/api/quizzes/seal', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      courseId,
      quizId: question.quizId,
      questionId: question.questionId,
      correctAnswer,
      points: question.points,
    }),
  });
  if (!sealRes.ok) {
    const err = await sealRes.json().catch(() => ({}));
    throw new Error(err.error || 'Failed to seal quiz answer key.');
  }
  const { sealedKey } = (await sealRes.json()) as { sealedKey: string };

  const batch = writeBatch(db);
  const questionDoc: Record<string, unknown> = {
    questionId: question.questionId,
    quizId: question.quizId,
    questionText: question.questionText,
    questionType: question.questionType,
    points: question.points,
    sealedKey,
  };
  if (question.options?.length) questionDoc.options = question.options;

  try {
    await setDoc(
      doc(db, 'courses', courseId, 'quizzes', question.quizId, 'questions', question.questionId),
      questionDoc
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `courses/${courseId}/quizzes/${question.quizId}/questions`);
  }
}

export async function gradeAndRecordQuizAttempt(params: {
  courseId: string;
  instructorId?: string;
  quiz: Quiz;
  questions?: QuizQuestion[];
  answers: Record<string, string | string[]>;
}): Promise<{
  attempt: QuizAttempt;
  earnedPoints: number;
  totalPoints: number;
  breakdown: Array<{ questionId: string; correct: boolean; pointsEarned: number; pointsPossible: number }>;
}> {
  const studentId = auth.currentUser?.uid;
  if (!studentId) throw new Error('Authentication required.');
  const headers = await getIdTokenHeader();
  const res = await fetch('/api/quizzes/grade', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      courseId: params.courseId,
      quizId: params.quiz.quizId,
      answers: params.answers,
    }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({}));
    throw new Error(err.error || 'Quiz grading failed.');
  }
  const graded = (await res.json()) as {
    attempt: QuizAttempt;
    earnedPoints: number;
    totalPoints: number;
    breakdown: Array<{ questionId: string; correct: boolean; pointsEarned: number; pointsPossible: number }>;
  };

  return {
    attempt: graded.attempt,
    earnedPoints: graded.earnedPoints,
    totalPoints: graded.totalPoints,
    breakdown: graded.breakdown,
  };
}

export async function listStudentQuizAttempts(studentId: string): Promise<QuizAttempt[]> {
  try {
    const q = query(
      collection(db, 'quizAttempts'),
      where('studentId', '==', studentId),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as QuizAttempt)
      .sort((a, b) => toTimestampMillis(b.submittedAt) - toTimestampMillis(a.submittedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'quizAttempts');
  }
}

// ==========================================
// Assignments & Submissions
// ==========================================
export async function listCourseAssignments(courseId: string): Promise<Assignment[]> {
  try {
    const q = query(collection(db, 'courses', courseId, 'assignments'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Assignment);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, `courses/${courseId}/assignments`);
  }
}

export async function saveCourseAssignment(assignment: Assignment): Promise<void> {
  try {
    await setDoc(doc(db, 'courses', assignment.courseId, 'assignments', assignment.assignmentId), assignment);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `courses/${assignment.courseId}/assignments/${assignment.assignmentId}`);
  }
}

export async function deleteCourseAssignment(courseId: string, assignmentId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'courses', courseId, 'assignments', assignmentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `courses/${courseId}/assignments/${assignmentId}`);
  }
}

export const MAX_FREE_SUBMISSION_BYTES = 500 * 1024;

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const chunk = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...chunk);
  }
  return btoa(binary);
}

export async function uploadAssignmentSubmission(params: {
  courseId: string;
  assignmentId: string;
  file: File;
  notes?: string;
}): Promise<Submission> {
  if (params.file.size <= 0 || params.file.size > MAX_FREE_SUBMISSION_BYTES) {
    throw new Error('Submission file must be between 1 byte and 500 KB.');
  }
  const headers = await getIdTokenHeader();
  const dataBase64 = arrayBufferToBase64(await params.file.arrayBuffer());
  const response = await fetch('/api/submissions/upload', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      courseId: params.courseId,
      assignmentId: params.assignmentId,
      fileName: params.file.name,
      contentType: params.file.type,
      dataBase64,
      notes: params.notes?.trim() || undefined,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to upload assignment submission.');
  }
  return data.submission as Submission;
}

export async function downloadSubmissionFile(submissionId: string, fallbackFileName = 'submission'): Promise<void> {
  const user = auth.currentUser;
  if (!user) throw new Error('Please sign in first.');
  const [token, appCheckHeader] = await Promise.all([
    user.getIdToken(),
    getAppCheckTokenHeader(),
  ]);
  const response = await fetch(`/api/submissions/files/${encodeURIComponent(submissionId)}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...appCheckHeader,
    },
  });
  if (!response.ok) {
    const errData = await response.json().catch(() => ({}));
    throw new Error(errData.error || 'Failed to download submission file.');
  }
  const blob = await response.blob();
  const disposition = response.headers.get('content-disposition') || '';
  const match = disposition.match(/filename="([^"]+)"/i);
  const fileName = match?.[1] || fallbackFileName.split('/').pop() || 'submission';
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export async function submitAssignment(params: {
  assignmentId: string;
  courseId: string;
  instructorId?: string;
  studentName: string;
  filePath: string;
  notes?: string;
}): Promise<void> {
  const studentId = auth.currentUser?.uid;
  if (!studentId) throw new Error('Authentication required.');
  const cleanFilePath = params.filePath.trim();
  if (
    !isValidSubmissionFilePath(cleanFilePath, {
      courseId: params.courseId,
      assignmentId: params.assignmentId,
      studentId,
    })
  ) {
    throw new Error('Submission must be uploaded to the permitted course assignment Storage path.');
  }
  const submissionId = generateSafeId('sub');
  const payload: Record<string, unknown> = {
    submissionId,
    assignmentId: params.assignmentId,
    courseId: params.courseId,
    studentId,
    studentName: params.studentName,
    filePath: cleanFilePath,
    status: 'submitted',
    submittedAt: serverTimestamp(),
  };
  if (params.instructorId) payload.instructorId = params.instructorId;
  if (params.notes?.trim()) payload.notes = params.notes.trim();

  try {
    await setDoc(doc(db, 'submissions', submissionId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `submissions/${submissionId}`);
  }
}

export async function listStudentSubmissions(studentId: string): Promise<Submission[]> {
  try {
    const q = query(collection(db, 'submissions'), where('studentId', '==', studentId), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Submission);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'submissions');
  }
}

export async function listCourseSubmissions(courseId: string, instructorId?: string): Promise<Submission[]> {
  try {
    const q = instructorId
      ? query(collection(db, 'submissions'), where('instructorId', '==', instructorId), limit(150))
      : query(collection(db, 'submissions'), where('courseId', '==', courseId), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as Submission);
    return instructorId ? items.filter((s) => s.courseId === courseId) : items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'submissions');
  }
}

export async function gradeSubmission(
  submission: Submission,
  grade: number,
  feedback: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'submissions', submission.submissionId), {
      status: 'graded',
      grade,
      feedback,
    });
    await createNotification(
      submission.studentId,
      'Assignment Graded',
      `Your assignment submission received a grade of ${grade}/100.`,
      submission.courseId
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `submissions/${submission.submissionId}`);
  }
}

// ==========================================
// Enrollments, Progress, Wishlists, Reviews
// ==========================================
export async function enrollFreeCourse(
  courseId: string,
  courseTitle: string,
  instructorId?: string
): Promise<void> {
  const studentId = auth.currentUser?.uid;
  if (!studentId) throw new Error('Sign in required.');
  const enrollmentId = `${studentId}_${courseId}`;
  const payload: Record<string, unknown> = {
    enrollmentId,
    studentId,
    courseId,
    status: 'active',
    paymentId: 'free',
    enrolledAt: serverTimestamp(),
  };
  if (instructorId) payload.instructorId = instructorId;
  try {
    await setDoc(doc(db, 'enrollments', enrollmentId), payload);
    await createNotification(studentId, 'Enrollment Confirmed', `You are now enrolled in ${courseTitle}.`);
    await recordAuditLog('free_enrollment', courseId);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `enrollments/${enrollmentId}`);
  }
}

export async function getEnrollment(studentId: string, courseId: string): Promise<Enrollment | null> {
  try {
    const snap = await getDoc(doc(db, 'enrollments', `${studentId}_${courseId}`));
    return snap.exists() ? (snap.data() as Enrollment) : null;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `enrollments/${studentId}_${courseId}`);
  }
}

export async function listStudentEnrollments(studentId: string): Promise<Enrollment[]> {
  try {
    const q = query(
      collection(db, 'enrollments'),
      where('studentId', '==', studentId),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Enrollment)
      .sort((a, b) => toTimestampMillis(b.enrolledAt) - toTimestampMillis(a.enrolledAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'enrollments');
  }
}

export async function listCourseEnrollments(courseId: string, instructorId?: string): Promise<Enrollment[]> {
  try {
    const q = instructorId
      ? query(collection(db, 'enrollments'), where('instructorId', '==', instructorId), limit(150))
      : query(collection(db, 'enrollments'), where('courseId', '==', courseId), limit(100));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as Enrollment);
    return instructorId ? items.filter((e) => e.courseId === courseId) : items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'enrollments');
  }
}

export async function listAllEnrollmentsAdmin(): Promise<Enrollment[]> {
  try {
    const q = query(collection(db, 'enrollments'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Enrollment);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'enrollments');
  }
}

export async function saveLessonProgress(params: {
  courseId: string;
  lessonId: string;
  completed: boolean;
  lastPosition: number;
  watchedPercent?: number;
}): Promise<LessonProgress | null> {
  const studentId = auth.currentUser?.uid;
  if (!studentId) return null;
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/lessons/progress', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      courseId: params.courseId,
      lessonId: params.lessonId,
      lastPosition: Math.max(0, Math.round(params.lastPosition)),
      ...(typeof params.watchedPercent === 'number'
        ? { watchedPercent: Math.max(0, Math.min(100, Math.round(params.watchedPercent))) }
        : {}),
      completedRequested: params.completed,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to save verified lesson progress.');
  }
  return (data.progress as LessonProgress) || null;
}

export async function updateEnrollmentLastLesson(
  studentId: string,
  courseId: string,
  lessonId: string
): Promise<void> {
  const enrollmentId = `${studentId}_${courseId}`;
  try {
    await updateDoc(doc(db, 'enrollments', enrollmentId), { lastLessonId: lessonId });
  } catch {
    // Non-fatal if user is instructor/admin previewing without an enrollment record
  }
}

export async function listStudentLessonProgress(studentId: string, courseId?: string): Promise<LessonProgress[]> {
  try {
    const q = query(collection(db, 'lessonProgress'), where('studentId', '==', studentId), limit(250));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => d.data() as LessonProgress);
    return courseId ? items.filter((p) => p.courseId === courseId) : items;
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'lessonProgress');
  }
}

export async function listCourseReviews(courseId: string): Promise<Review[]> {
  try {
    const q = query(
      collection(db, 'reviews'),
      where('courseId', '==', courseId),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Review)
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'reviews');
  }
}

export async function listRecentPublicReviews(maxCount = 12): Promise<Review[]> {
  try {
    const q = query(collection(db, 'reviews'), limit(maxCount));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Review)
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
  } catch {
    return [];
  }
}

export async function listReviewsForCourses(courseIds: string[]): Promise<Review[]> {
  if (courseIds.length === 0) return [];
  try {
    const chunks = await Promise.all(courseIds.slice(0, 8).map((cid) => listCourseReviews(cid)));
    return chunks
      .flat()
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
  } catch {
    return [];
  }
}

export async function saveCourseReview(params: {
  courseId: string;
  studentName: string;
  rating: number;
  comment: string;
}): Promise<void> {
  const studentId = auth.currentUser?.uid;
  if (!studentId) throw new Error('Authentication required.');
  const reviewId = `${studentId}_${params.courseId}`;
  try {
    await setDoc(doc(db, 'reviews', reviewId), {
      reviewId,
      courseId: params.courseId,
      studentId,
      studentName: params.studentName,
      rating: params.rating,
      comment: params.comment,
      createdAt: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `reviews/${reviewId}`);
  }
}

export async function listWishlist(studentId: string): Promise<WishlistItem[]> {
  if (!studentId || !auth.currentUser || auth.currentUser.uid !== studentId) {
    return [];
  }
  try {
    const q = query(collection(db, 'wishlists'), where('studentId', '==', studentId), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as WishlistItem);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'wishlists');
  }
}

export async function toggleWishlist(studentId: string, courseId: string, currentlySaved: boolean): Promise<boolean> {
  const wishlistId = `${studentId}_${courseId}`;
  try {
    if (currentlySaved) {
      await deleteDoc(doc(db, 'wishlists', wishlistId));
      return false;
    } else {
      await setDoc(doc(db, 'wishlists', wishlistId), {
        wishlistId,
        studentId,
        courseId,
        createdAt: serverTimestamp(),
      });
      return true;
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `wishlists/${wishlistId}`);
  }
}

// ==========================================
// Payments & Verification
// ==========================================
export async function fetchPaymentProvidersStatus(): Promise<{
  stripe: { label: string; configured: boolean; automatedCheckoutEnabled?: boolean };
  paypal: { label: string; configured: boolean; automatedCheckoutEnabled?: boolean };
  mobileMoney: {
    label: string;
    gatewayConfigured: boolean;
    manualVerificationSupported: boolean;
    verificationMode?: string;
  };
}> {
  const res = await fetch('/api/payments/providers');
  if (!res.ok) throw new Error('Failed to load payment gateway status.');
  return res.json();
}

export async function submitManualPaymentRequest(params: {
  courseId: string;
  courseTitle: string;
  amount: number;
  provider: PaymentProvider;
  transactionId: string;
}): Promise<void> {
  const studentId = auth.currentUser?.uid;
  if (!studentId) throw new Error('Authentication required.');
  if (params.provider === 'stripe' || params.provider === 'paypal') {
    throw new Error('Automated card and PayPal checkout are disabled. Use EVC Plus, Zaad, or Sahal manual verification.');
  }

  const courseSnap = await getDoc(doc(db, 'courses', params.courseId));
  if (!courseSnap.exists()) {
    throw new Error('Course not found.');
  }
  const authoritativePrice = Number((courseSnap.data() as Course).price);
  if (!Number.isFinite(authoritativePrice) || authoritativePrice <= 0) {
    throw new Error('Manual payment verification is only used for paid courses.');
  }

  const paymentId = generateSafeId('pay');
  try {
    await setDoc(doc(db, 'payments', paymentId), {
      paymentId,
      studentId,
      courseId: params.courseId,
      amount: authoritativePrice,
      currency: 'USD',
      provider: params.provider,
      transactionId: params.transactionId.trim(),
      status: 'pending_verification',
      createdAt: serverTimestamp(),
    });
    await createNotification(
      studentId,
      'Payment Submitted for Verification',
      `Your ${params.provider.toUpperCase()} reference (${params.transactionId}) for "${params.courseTitle}" is marked pending verification until an administrator reviews it.`
    );
    await recordAuditLog('payment_submitted', paymentId);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `payments/${paymentId}`);
  }
}

export async function listStudentPayments(studentId: string): Promise<Payment[]> {
  try {
    const q = query(collection(db, 'payments'), where('studentId', '==', studentId), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Payment);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'payments');
  }
}

export async function listAllPaymentsAdmin(): Promise<Payment[]> {
  try {
    const q = query(collection(db, 'payments'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Payment);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'payments');
  }
}

export async function verifyAndActivatePaymentAdmin(payment: Payment, approve: boolean): Promise<void> {
  if (payment.status !== 'pending_verification') {
    throw new Error('Only pending payments can be verified or declined.');
  }
  let instructorId: string | undefined;
  if (approve) {
    const courseSnap = await getDoc(doc(db, 'courses', payment.courseId));
    if (!courseSnap.exists()) {
      throw new Error('Associated course not found.');
    }
    const courseData = courseSnap.data() as Course;
    if (Number(payment.amount) !== Number(courseData.price)) {
      throw new Error('Payment amount does not match the authoritative course price.');
    }
    instructorId = courseData.instructorId;
  }

  const batch = writeBatch(db);
  batch.update(doc(db, 'payments', payment.paymentId), {
    status: approve ? 'verified' : 'failed',
  });

  if (approve) {
    const enrollmentId = `${payment.studentId}_${payment.courseId}`;
    const enrollmentPayload: Record<string, unknown> = {
      enrollmentId,
      studentId: payment.studentId,
      courseId: payment.courseId,
      status: 'active',
      paymentId: payment.paymentId,
      enrolledAt: serverTimestamp(),
    };
    if (instructorId) enrollmentPayload.instructorId = instructorId;
    batch.set(doc(db, 'enrollments', enrollmentId), enrollmentPayload);
  }

  try {
    await batch.commit();
    await createNotification(
      payment.studentId,
      approve ? 'Payment Verified & Course Unlocked' : 'Payment Verification Declined',
      approve
        ? `Your payment (${payment.transactionId}) was verified and your course enrollment is now active.`
        : `Your payment reference (${payment.transactionId}) could not be verified. Contact support if needed.`
    );
    await recordAuditLog(approve ? 'payment_verified' : 'payment_declined', payment.paymentId);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `payments/${payment.paymentId}`);
  }
}

// ==========================================
// Certificates
// ==========================================
export async function issueCourseCertificate(params: {
  studentName?: string;
  course: Course;
}): Promise<Certificate> {
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/certificates/issue', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      courseId: params.course.courseId,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 503 && auth.currentUser?.uid) {
      const existingSnap = await getDoc(
        doc(db, 'certificates', `${auth.currentUser.uid}_${params.course.courseId}`)
      ).catch(() => null);
      if (existingSnap?.exists()) {
        return existingSnap.data() as Certificate;
      }
    }
    throw new Error(data.error || 'Unable to verify completion and issue certificate.');
  }
  return data.certificate as Certificate;
}

export async function sendCertificateEmail(params: {
  cert: Certificate;
  pdfBase64?: string;
}): Promise<{
  sent: boolean;
  configured: boolean;
  sandboxRestricted?: boolean;
  recipient?: string;
  message?: string;
}> {
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/certificates/send-email', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      courseId: params.cert.courseId,
      certificateId: params.cert.certificateId,
      pdfBase64: params.pdfBase64,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (data && data.sandboxRestricted === true) {
      return {
        sent: false,
        configured: false,
        sandboxRestricted: true,
        recipient: typeof data.recipient === 'string' ? data.recipient : undefined,
        message: typeof data.error === 'string' ? data.error : undefined,
      };
    }
    throw new Error(data.error || 'Failed to send certificate email.');
  }
  return data;
}

export async function listStudentCertificates(studentId: string): Promise<Certificate[]> {
  try {
    const q = query(collection(db, 'certificates'), where('studentId', '==', studentId), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Certificate);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'certificates');
  }
}

export async function listAllCertificatesAdmin(): Promise<Certificate[]> {
  try {
    const q = query(collection(db, 'certificates'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as Certificate);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'certificates');
  }
}

export async function verifyCertificateByCode(code: string): Promise<Certificate | null> {
  const clean = code.trim();
  if (!clean) return null;
  const appCheckHeader = await getAppCheckTokenHeader();
  const response = await fetch(`/api/certificates/verify?code=${encodeURIComponent(clean)}`, {
    method: 'GET',
    headers: {
      ...appCheckHeader,
    },
  });
  if (response.status === 404) return null;
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to verify certificate.');
  }
  return (data.certificate as Certificate) || null;
}

// ==========================================
// Instructor Applications & Admin Controls
// ==========================================
export async function submitInstructorApplication(params: {
  fullName: string;
  expertise: string;
  qualifications: string;
  experience: string;
  biography: string;
}): Promise<void> {
  const userId = auth.currentUser?.uid;
  if (!userId) throw new Error('Authentication required.');
  const applicationId = generateSafeId('app');
  try {
    await setDoc(doc(db, 'instructorApplications', applicationId), {
      userId,
      fullName: params.fullName,
      expertise: params.expertise,
      qualifications: params.qualifications,
      experience: params.experience,
      biography: params.biography,
      status: 'pending',
      submittedAt: serverTimestamp(),
    });
    await recordAuditLog('instructor_application_submitted', applicationId);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `instructorApplications/${applicationId}`);
  }
}

export async function listMyInstructorApplications(userId: string): Promise<InstructorApplication[]> {
  try {
    const q = query(collection(db, 'instructorApplications'), where('userId', '==', userId), limit(10));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ applicationId: d.id, ...(d.data() as InstructorApplication) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'instructorApplications');
  }
}

export async function listAllInstructorApplicationsAdmin(): Promise<InstructorApplication[]> {
  try {
    const q = query(collection(db, 'instructorApplications'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => ({ applicationId: d.id, ...(d.data() as InstructorApplication) }));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'instructorApplications');
  }
}

export async function reviewInstructorApplicationAdmin(
  app: InstructorApplication,
  decision: 'approved' | 'rejected'
): Promise<void> {
  if (!app.applicationId) return;
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/admin/instructor-applications/review', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      applicationId: app.applicationId,
      decision,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to process instructor application review.');
  }
}

export async function listAllUsersAdmin(): Promise<UserProfile[]> {
  try {
    const q = query(collection(db, 'users'), limit(150));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as UserProfile);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function updateUserRoleStatusAdmin(
  user: UserProfile,
  role: UserRole,
  status: UserProfile['status']
): Promise<void> {
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/admin/users/role', {
    method: 'POST',
    headers,
    body: JSON.stringify({
      targetUid: user.uid,
      role,
      status,
    }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to update user role and claims.');
  }
  if (auth.currentUser?.uid === user.uid) {
    await auth.currentUser.getIdToken(true);
  }
}

export async function claimAdminBootstrapWithToken(bootstrapToken: string): Promise<void> {
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/admin/bootstrap', {
    method: 'POST',
    headers,
    body: JSON.stringify({ bootstrapToken: bootstrapToken.trim() }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to activate administrator custom claim.');
  }
  await auth.currentUser?.getIdToken(true);
}

export async function migrateExistingAdminClaim(): Promise<{ migratedInstructors: number }> {
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/admin/migrate-claim', {
    method: 'POST',
    headers,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to migrate pre-existing administrator custom claim.');
  }
  await auth.currentUser?.getIdToken(true);
  return { migratedInstructors: Number(data.migratedInstructors || 0) };
}

export async function listAuditLogsAdmin(): Promise<AuditLog[]> {
  try {
    const q = query(collection(db, 'auditLogs'), orderBy('createdAt', 'desc'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as AuditLog);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'auditLogs');
  }
}

export async function submitContactMessage(params: {
  name: string;
  email: string;
  subject: string;
  body: string;
  website?: string;
}): Promise<void> {
  const appCheckHeaders = await getAppCheckTokenHeader();
  const res = await fetch('/api/contact', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...appCheckHeaders,
    },
    body: JSON.stringify(params),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to send contact message. Please try again.');
  }
}

export async function listContactMessagesAdmin(): Promise<ContactMessage[]> {
  try {
    const q = query(collection(db, 'contactMessages'), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as ContactMessage)
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'contactMessages');
  }
}

export async function updateContactMessageStatusAdmin(
  messageId: string,
  status: 'new' | 'resolved'
): Promise<void> {
  try {
    await updateDoc(doc(db, 'contactMessages', messageId), { status });
    await recordAuditLog(`contact_message_${status}`, messageId);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `contactMessages/${messageId}`);
  }
}

export async function deleteContactMessageAdmin(messageId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'contactMessages', messageId));
    await recordAuditLog('contact_message_deleted', messageId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `contactMessages/${messageId}`);
  }
}

export async function getPublicPlatformSettings(): Promise<PlatformSettings | null> {
  try {
    const snap = await getDoc(doc(db, 'platformSettings', 'public'));
    return snap.exists() ? (snap.data() as PlatformSettings) : null;
  } catch {
    return null;
  }
}

export async function savePlatformSettingsAdmin(settings: Omit<PlatformSettings, 'updatedAt'>): Promise<void> {
  const payload: Record<string, unknown> = {
    settingId: 'public',
    siteName: settings.siteName,
    tagline: settings.tagline,
    allowInstructorSignups: settings.allowInstructorSignups,
    defaultCurrency: 'USD',
    updatedAt: serverTimestamp(),
  };
  if (settings.supportEmail?.trim()) payload.supportEmail = settings.supportEmail.trim();
  if (settings.contactPhone?.trim()) payload.contactPhone = settings.contactPhone.trim();
  if (settings.contactLocation?.trim()) payload.contactLocation = settings.contactLocation.trim();
  if (settings.socialLinkedin?.trim()) payload.socialLinkedin = settings.socialLinkedin.trim();
  if (settings.socialYoutube?.trim()) payload.socialYoutube = settings.socialYoutube.trim();
  if (settings.socialTwitter?.trim()) payload.socialTwitter = settings.socialTwitter.trim();

  try {
    await setDoc(doc(db, 'platformSettings', 'public'), payload);
    await recordAuditLog('platform_settings_updated', 'public');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'platformSettings/public');
  }
}

// ==========================================
// Blog Categories, Articles & Newsletter
// ==========================================
export async function listBlogCategories(): Promise<BlogCategory[]> {
  try {
    const q = query(collection(db, 'blogCategories'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as BlogCategory).sort((a, b) => a.name.localeCompare(b.name));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'blogCategories');
  }
}

export async function saveBlogCategoryAdmin(cat: BlogCategory): Promise<void> {
  try {
    await setDoc(doc(db, 'blogCategories', cat.categoryId), cat);
    await recordAuditLog('blog_category_saved', cat.categoryId);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `blogCategories/${cat.categoryId}`);
  }
}

export async function deleteBlogCategoryAdmin(categoryId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'blogCategories', categoryId));
    await recordAuditLog('blog_category_deleted', categoryId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `blogCategories/${categoryId}`);
  }
}

export async function listPublishedBlogArticles(maxCount = 50): Promise<BlogArticle[]> {
  try {
    const publishedQuery = query(
      collection(db, 'blogArticles'),
      where('status', '==', 'published'),
      limit(maxCount)
    );
    const scheduledDueQuery = query(
      collection(db, 'blogArticles'),
      where('status', '==', 'scheduled'),
      where('publishedAt', '<=', Timestamp.fromMillis(Date.now() - 10000)),
      limit(maxCount)
    );

    const [pubSnap, dueSnap] = await Promise.all([
      getDocs(publishedQuery),
      getDocs(scheduledDueQuery).catch(() => null),
    ]);

    const merged = new Map<string, BlogArticle>();
    pubSnap.docs.forEach((d) => {
      const item = d.data() as BlogArticle;
      merged.set(item.articleId, item);
    });
    if (dueSnap) {
      dueSnap.docs.forEach((d) => {
        const item = d.data() as BlogArticle;
        merged.set(item.articleId, item);
      });
    }

    return Array.from(merged.values()).sort(
      (a, b) =>
        toTimestampMillis(b.publishedAt || b.createdAt) -
        toTimestampMillis(a.publishedAt || a.createdAt)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'blogArticles');
  }
}

export async function listAllBlogArticlesAdmin(): Promise<BlogArticle[]> {
  try {
    const q = query(collection(db, 'blogArticles'), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as BlogArticle)
      .sort((a, b) => toTimestampMillis(b.updatedAt) - toTimestampMillis(a.updatedAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'blogArticles');
  }
}

export async function saveBlogArticleAdmin(
  article: Omit<BlogArticle, 'createdAt' | 'updatedAt' | 'publishedAt' | 'readingTimeMinutes'> & {
    readingTimeMinutes?: number;
  },
  isNew: boolean
): Promise<void> {
  const payload: Record<string, unknown> = {
    articleId: article.articleId,
    title: article.title,
    slug: article.slug,
    excerpt: article.excerpt,
    content: article.content,
    categoryId: article.categoryId,
    categoryName: article.categoryName,
    authorId: article.authorId,
    authorName: article.authorName,
    readingTimeMinutes: article.readingTimeMinutes || estimateReadingTime(article.content),
    status: article.status,
    featured: Boolean(article.featured),
    viewsCount: typeof article.viewsCount === 'number' ? article.viewsCount : 0,
    updatedAt: serverTimestamp(),
  };

  if (article.featuredImage?.trim()) payload.featuredImage = article.featuredImage.trim();
  if (article.authorTitle?.trim()) payload.authorTitle = article.authorTitle.trim();

  if (article.status === 'published') {
    payload.publishedAt = serverTimestamp();
  } else if (article.status === 'scheduled' && article.scheduledFor) {
    const scheduledDate = new Date(article.scheduledFor);
    if (!Number.isNaN(scheduledDate.getTime())) {
      payload.publishedAt = Timestamp.fromDate(scheduledDate);
      payload.scheduledFor = article.scheduledFor;
    }
  }

  if (isNew) {
    payload.createdAt = serverTimestamp();
  }

  try {
    if (isNew) {
      await setDoc(doc(db, 'blogArticles', article.articleId), payload);
      await recordAuditLog('blog_article_created', article.articleId);
    } else {
      await updateDoc(doc(db, 'blogArticles', article.articleId), payload);
      await recordAuditLog('blog_article_updated', article.articleId);
    }
  } catch (err) {
    handleFirestoreError(err, isNew ? OperationType.CREATE : OperationType.UPDATE, `blogArticles/${article.articleId}`);
  }
}

export async function deleteBlogArticleAdmin(articleId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'blogArticles', articleId));
    await recordAuditLog('blog_article_deleted', articleId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `blogArticles/${articleId}`);
  }
}

export async function subscribeToNewsletter(email: string, source = 'website'): Promise<void> {
  const appCheckHeaders = await getAppCheckTokenHeader();
  const res = await fetch('/api/newsletter', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...appCheckHeaders,
    },
    body: JSON.stringify({
      email: email.trim().toLowerCase(),
      source: source.slice(0, 60),
    }),
  });
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    throw new Error(data.error || 'Failed to subscribe to the newsletter. Please try again.');
  }
}

export async function listNewsletterSubscribersAdmin(): Promise<NewsletterSubscription[]> {
  try {
    const q = query(collection(db, 'newsletterSubscriptions'), limit(150));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as NewsletterSubscription)
      .sort((a, b) => toTimestampMillis(b.createdAt) - toTimestampMillis(a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'newsletterSubscriptions');
  }
}

export async function initializeBlogStarterContentAdmin(adminProfile: UserProfile): Promise<void> {
  const categories: BlogCategory[] = [
    {
      categoryId: 'bcat_tech',
      name: 'Technology',
      slug: 'technology',
      description: 'Systems architecture, cloud platforms, and applied digital infrastructure.',
    },
    {
      categoryId: 'bcat_prog',
      name: 'Programming',
      slug: 'programming',
      description: 'TypeScript, React, backend APIs, and disciplined software craft.',
    },
    {
      categoryId: 'bcat_cs',
      name: 'Computer Science',
      slug: 'computer-science',
      description: 'Algorithms, data structures, networking, and foundational computing.',
    },
    {
      categoryId: 'bcat_cyber',
      name: 'Cybersecurity',
      slug: 'cybersecurity',
      description: 'Zero-trust security rules, identity verification, and defensive engineering.',
    },
    {
      categoryId: 'bcat_data',
      name: 'Data Analytics',
      slug: 'data-analytics',
      description: 'Quantitative modeling, metric design, and evidence-led decision workflows.',
    },
    {
      categoryId: 'bcat_edu',
      name: 'Education',
      slug: 'education',
      description: 'Curriculum design, mastery learning, and modern instruction pedagogy.',
    },
    {
      categoryId: 'bcat_career',
      name: 'Career Development',
      slug: 'career-development',
      description: 'Portfolios, verified credentials, and transitioning into technical roles.',
    },
  ];

  const articles = [
    {
      articleId: 'art_zero_trust_lms',
      title: 'Designing Zero-Trust Learning Systems with Strict Access Boundaries',
      slug: 'designing-zero-trust-learning-systems',
      excerpt: 'Why separating public syllabus outlines from enrollment-gated lesson videos and server-sealed quiz keys protects both educators and learners.',
      featuredImage: COURSE_IMAGES.blogTech,
      categoryId: 'bcat_cyber',
      categoryName: 'Cybersecurity',
      featured: true,
      viewsCount: 420,
      content: `## Why Security Belongs at the Data Boundary

Modern online learning platforms often rely on frontend visibility toggles to hide paid lessons or quiz answer keys. When access control lives only in UI code, anyone inspecting network responses can bypass those assumptions.

## Isolating Public Metadata from Protected Content

A resilient LMS splits each lesson into two distinct records:

- Public syllabus metadata containing titles, durations, and free preview flags so prospective learners can inspect the curriculum.
- Protected lesson content holding the video embed identifiers, reading notes, and downloadable references accessible only to enrolled students or approved instructors.

## Verifying Assessments Without Exposing Keys

Quiz questions delivered to the browser should never carry plaintext answer keys. By sealing answers server-side and evaluating submissions against verified records, institutions preserve academic integrity across self-paced cohorts.`,
    },
    {
      articleId: 'art_structured_video_pedagogy',
      title: 'How Structured Video Lessons and Explicit Checkpoints Improve Retention',
      slug: 'structured-video-lessons-explicit-checkpoints',
      excerpt: 'Pairing focused YouTube video walkthroughs with verifiable completion milestones helps students retain technical concepts longer.',
      featuredImage: COURSE_IMAGES.aboutStudio,
      categoryId: 'bcat_edu',
      categoryName: 'Education',
      featured: false,
      viewsCount: 310,
      content: `## Beyond Passive Video Watching

Opening a lesson page should never count as mastering its concepts. Learners retain substantially more when video segments are concise, accompanied by downloadable PDF guides, and tied to clear completion criteria.

## Designing Clear Lesson Milestones

Effective instructors break complex modules into 6-to-12-minute walkthroughs followed by hands-on assignments or short diagnostic quizzes. Explicit progress tracking lets learners resume exactly where they left off across sessions.

## Building Portfolio Proof

When completion percentages feed into graded assignments and verifiable digital certificates, students finish courses with tangible artifacts rather than unchecked playlists.`,
    },
    {
      articleId: 'art_data_literacy_decisions',
      title: 'From Raw Metrics to Reliable Cohort Models in Data Analytics',
      slug: 'raw-metrics-to-reliable-cohort-models',
      excerpt: 'A practical framework for defining denominators, avoiding vanity totals, and interpreting learning and operational trends accurately.',
      featuredImage: COURSE_IMAGES.blogData,
      categoryId: 'bcat_data',
      categoryName: 'Data Analytics',
      featured: false,
      viewsCount: 285,
      content: `## Start with the Unit of Observation

Before building charts, define what a single row represents and over what fixed window you are measuring change. Mixing cumulative counts with weekly rates obscures real performance shifts.

## Measuring Cohort Progression

Cohort tables track how groups who begin in the same week progress through milestones over 30, 60, and 90 days. This separates genuine curriculum improvements from seasonal enrollment spikes.

## Communicating Uncertainty Clearly

Good analytical summaries pair every headline figure with sample size, timeframe, and clear definitions so teams can act confidently.`,
    },
    {
      articleId: 'art_verifiable_credentials_career',
      title: 'Building Career Credibility with Verifiable Coursework and Certificates',
      slug: 'building-career-credibility-verifiable-certificates',
      excerpt: 'How graded projects and publicly checkable certificate codes help emerging engineers demonstrate practical readiness to employers.',
      featuredImage: COURSE_IMAGES.blogCareer,
      categoryId: 'bcat_career',
      categoryName: 'Career Development',
      featured: false,
      viewsCount: 365,
      content: `## Showing Real Work Alongside Credentials

Hiring managers look for evidence that candidates can apply concepts under realistic constraints. Pairing completed coursework with documented architecture notes and graded assignments builds immediate trust.

## Why Public Verification Matters

Static screenshots are easy to forge. Certificates backed by a unique verification code and public lookup allow any employer or university admissions reviewer to confirm completion in seconds.

## Sustaining Continuous Growth

Treat each completed course as the foundation for a focused capstone project, then share your documented learnings with peers and mentors.`,
    },
  ];

  const batch = writeBatch(db);
  for (const cat of categories) {
    batch.set(doc(db, 'blogCategories', cat.categoryId), cat);
  }
  for (const art of articles) {
    batch.set(doc(db, 'blogArticles', art.articleId), {
      articleId: art.articleId,
      title: art.title,
      slug: art.slug,
      excerpt: art.excerpt,
      content: art.content,
      featuredImage: art.featuredImage,
      categoryId: art.categoryId,
      categoryName: art.categoryName,
      authorId: adminProfile.uid,
      authorName: adminProfile.fullName,
      authorTitle: adminProfile.headline || 'Waxbaro Editorial Team',
      readingTimeMinutes: estimateReadingTime(art.content),
      status: 'published',
      featured: art.featured,
      viewsCount: art.viewsCount,
      publishedAt: serverTimestamp(),
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  try {
    await batch.commit();
    await recordAuditLog('blog_starter_initialized', 'categories_and_articles');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'blog_starter');
  }
}

// ==========================================
// Explicit Admin-Triggered Starter Catalog Setup
// ==========================================
export async function initializeStarterCatalogAdmin(adminProfile: UserProfile): Promise<void> {
  const categories: Category[] = [
    {
      categoryId: 'cat_software',
      name: 'Software Engineering',
      slug: 'software-engineering',
      description: 'Full-stack TypeScript, cloud systems, and clean software architecture.',
      imageUrl: COURSE_IMAGES.web,
    },
    {
      categoryId: 'cat_data',
      name: 'Data & Analytics',
      slug: 'data-analytics',
      description: 'Applied statistics, modeling, and evidence-driven decision systems.',
      imageUrl: COURSE_IMAGES.data,
    },
    {
      categoryId: 'cat_design',
      name: 'Product Design',
      slug: 'product-design',
      description: 'Interface systems, usability engineering, and responsive visual craft.',
      imageUrl: COURSE_IMAGES.design,
    },
    {
      categoryId: 'cat_business',
      name: 'Business & Finance',
      slug: 'business-finance',
      description: 'Venture operations, financial planning, and strategic management.',
      imageUrl: COURSE_IMAGES.business,
    },
  ];

  const batch = writeBatch(db);
  for (const cat of categories) {
    batch.set(doc(db, 'categories', cat.categoryId), cat);
  }

  batch.set(doc(db, 'platformSettings', 'public'), {
    settingId: 'public',
    siteName: 'Waxbaro',
    tagline: 'Learn. Teach. Grow.',
    supportEmail: adminProfile.email,
    allowInstructorSignups: true,
    defaultCurrency: 'USD',
    updatedAt: serverTimestamp(),
  });

  // Update admin public profile as featured instructor/educator too
  batch.set(doc(db, 'publicProfiles', adminProfile.uid), {
    uid: adminProfile.uid,
    fullName: adminProfile.fullName,
    photoURL: COURSE_IMAGES.instructor,
    headline: 'Lead Curriculum Architect & Principal Instructor',
    biography: 'Educator and systems architect focused on practical software engineering, data literacy, and structured online instruction.',
    role: 'instructor',
    updatedAt: serverTimestamp(),
  });

  const starterCourses = [
    {
      courseId: 'course_ts_systems',
      instructorId: adminProfile.uid,
      instructorName: adminProfile.fullName,
      title: 'Full-Stack TypeScript & Cloud Architecture',
      subtitle: 'Design resilient web platforms with strict schemas, modular React UI, and cloud databases.',
      description: 'A structured engineering program taking you from type-safe domain modeling to production security rules, authentication gates, and scalable frontend architectures.',
      thumbnailUrl: COURSE_IMAGES.web,
      categoryId: 'cat_software',
      level: 'Intermediate' as const,
      language: 'English',
      price: 0,
      durationMinutes: 260,
      learningObjectives: [
        'Model relational and NoSQL data schemas with zero-trust rules',
        'Build accessible React interfaces with TypeScript and Tailwind CSS',
        'Implement verified authentication and role-based access control',
      ],
      requirements: ['Basic JavaScript familiarity', 'Modern web browser'],
      targetAudience: 'Aspiring full-stack engineers and CS students',
      status: 'published' as const,
      featured: true,
    },
    {
      courseId: 'course_applied_data',
      instructorId: adminProfile.uid,
      instructorName: adminProfile.fullName,
      title: 'Applied Data Modeling & Quantitative Analysis',
      subtitle: 'Turn raw operational metrics into verifiable forecasts and executive models.',
      description: 'Master structured analytical thinking, statistical distributions, experiment evaluation, and clear quantitative storytelling.',
      thumbnailUrl: COURSE_IMAGES.data,
      categoryId: 'cat_data',
      level: 'Beginner' as const,
      language: 'English',
      price: 49,
      durationMinutes: 195,
      learningObjectives: [
        'Clean and structure multi-source operational datasets',
        'Evaluate variance, cohorts, and conversion metrics reliably',
        'Present clear analytical findings without misleading visuals',
      ],
      requirements: ['High school mathematics'],
      targetAudience: 'Analysts, founders, and operations specialists',
      status: 'published' as const,
      featured: true,
    },
    {
      courseId: 'course_product_ui',
      instructorId: adminProfile.uid,
      instructorName: adminProfile.fullName,
      title: 'Digital Product Design & Interface Systems',
      subtitle: 'Craft calm, high-contrast web interfaces built around typographic clarity.',
      description: 'Learn layout geometry, accessible color contrast budgets, component architecture, and responsive design critique.',
      thumbnailUrl: COURSE_IMAGES.design,
      categoryId: 'cat_design',
      level: 'All Levels' as const,
      language: 'English',
      price: 0,
      durationMinutes: 170,
      learningObjectives: [
        'Establish clear typographic hierarchy and spacing rhythms',
        'Design WCAG-compliant components and form workflows',
        'Document reusable design tokens for engineering handoff',
      ],
      requirements: ['No prior design tools required'],
      targetAudience: 'Designers and frontend developers',
      status: 'published' as const,
      featured: true,
    },
    {
      courseId: 'course_venture_finance',
      instructorId: adminProfile.uid,
      instructorName: adminProfile.fullName,
      title: 'Strategic Operations & Venture Finance',
      subtitle: 'Build sustainable unit economics, cash-flow forecasts, and pricing models.',
      description: 'Practical financial literacy for founders, educators, and managers running digital-first organizations.',
      thumbnailUrl: COURSE_IMAGES.business,
      categoryId: 'cat_business',
      level: 'Intermediate' as const,
      language: 'English',
      price: 79,
      durationMinutes: 220,
      learningObjectives: [
        'Construct 12-month operating budgets and cash-flow statements',
        'Model customer acquisition cost and retention cohorts',
        'Design resilient multi-currency payment operations',
      ],
      requirements: ['Basic spreadsheet familiarity'],
      targetAudience: 'Founders, team leads, and finance students',
      status: 'published' as const,
      featured: false,
    },
  ];

  for (const c of starterCourses) {
    batch.set(doc(db, 'courses', c.courseId), {
      ...c,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  // Add sections & preview/full lessons for the starter courses
  const sec1Id = 'sec_ts_1';
  batch.set(doc(db, 'courses', 'course_ts_systems', 'sections', sec1Id), {
    sectionId: sec1Id,
    courseId: 'course_ts_systems',
    title: 'Foundations & Architecture',
    order: 1,
  });

  const les1Id = 'les_ts_1';
  batch.set(doc(db, 'courses', 'course_ts_systems', 'lessons', les1Id), {
    lessonId: les1Id,
    courseId: 'course_ts_systems',
    sectionId: sec1Id,
    title: 'Welcome & System Blueprints',
    description: 'Overview of schema-first application engineering and separation of concerns.',
    contentType: 'article',
    durationSeconds: 420,
    order: 1,
    isPreview: true,
  });
  batch.set(doc(db, 'courses', 'course_ts_systems', 'lessonContent', les1Id), {
    lessonId: les1Id,
    courseId: 'course_ts_systems',
    textContent:
      'Welcome to Full-Stack TypeScript & Cloud Architecture.\n\nIn this opening lesson, we establish our core design invariant: every entity has an explicit schema, every mutation passes validation, and authorization checks live at the database boundary as well as the UI.\n\nKey Takeaways:\n1. Define your domain types before building UI forms.\n2. Isolate private PII from public instructor/course directories.\n3. Use deterministic composite document IDs for enrollments and progress records.',
  });

  const les2Id = 'les_ts_2';
  batch.set(doc(db, 'courses', 'course_ts_systems', 'lessons', les2Id), {
    lessonId: les2Id,
    courseId: 'course_ts_systems',
    sectionId: sec1Id,
    title: 'Interactive Video Walkthrough: Zero-Trust Rules',
    description: 'Walkthrough of attribute-based access rules and validation helpers.',
    contentType: 'video',
    durationSeconds: 540,
    order: 2,
    isPreview: false,
  });
  batch.set(doc(db, 'courses', 'course_ts_systems', 'lessonContent', les2Id), {
    lessonId: les2Id,
    courseId: 'course_ts_systems',
    videoUrl: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',
    textContent:
      'Watch the walkthrough and inspect how validation helpers prevent shadow fields and privilege escalation.',
  });

  batch.set(doc(db, 'courses', 'course_ts_systems', 'assignments', 'asg_ts_1'), {
    assignmentId: 'asg_ts_1',
    courseId: 'course_ts_systems',
    title: 'Architecture Blueprint Brief',
    instructions:
      'Submit a link to a brief 1-page architecture memo describing how you separate public catalog reads from private user records.',
    deadline: '2026-12-31',
  });

  // Also add preview lesson for Product Design & Applied Data
  batch.set(doc(db, 'courses', 'course_product_ui', 'sections', 'sec_pd_1'), {
    sectionId: 'sec_pd_1',
    courseId: 'course_product_ui',
    title: 'Visual Hierarchy & Contrast',
    order: 1,
  });
  batch.set(doc(db, 'courses', 'course_product_ui', 'lessons', 'les_pd_1'), {
    lessonId: 'les_pd_1',
    courseId: 'course_product_ui',
    sectionId: 'sec_pd_1',
    title: 'Typography & 60-30-10 Color Discipline',
    description: 'Learn how restrained color allocation creates readable educational interfaces.',
    contentType: 'article',
    durationSeconds: 360,
    order: 1,
    isPreview: true,
  });
  batch.set(doc(db, 'courses', 'course_product_ui', 'lessonContent', 'les_pd_1'), {
    lessonId: 'les_pd_1',
    courseId: 'course_product_ui',
    textContent:
      'Clarity is the primary goal of educational interfaces. By dedicating 60% of the viewport to neutral canvas, 30% to structured hairline surfaces, and 10% to high-intent focal actions, learners stay focused on the curriculum rather than interface noise.',
  });

  batch.set(doc(db, 'courses', 'course_applied_data', 'sections', 'sec_da_1'), {
    sectionId: 'sec_da_1',
    courseId: 'course_applied_data',
    title: 'Quantitative Foundations',
    order: 1,
  });
  batch.set(doc(db, 'courses', 'course_applied_data', 'lessons', 'les_da_1'), {
    lessonId: 'les_da_1',
    courseId: 'course_applied_data',
    sectionId: 'sec_da_1',
    title: 'Framing Measurable Questions (Free Preview)',
    description: 'How to turn vague business questions into testable hypotheses.',
    contentType: 'article',
    durationSeconds: 300,
    order: 1,
    isPreview: true,
  });
  batch.set(doc(db, 'courses', 'course_applied_data', 'lessonContent', 'les_da_1'), {
    lessonId: 'les_da_1',
    courseId: 'course_applied_data',
    textContent:
      'Every reliable analysis begins with an explicit unit of observation, a timeframe, and a denominator. Avoid vanity totals and track cohort retention rates over fixed intervals.',
  });

  try {
    await batch.commit();
    await recordAuditLog('starter_catalog_initialized', 'categories_and_courses');
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'starter_catalog');
  }

  await initializeBlogStarterContentAdmin(adminProfile);
}

// ==========================================
// Testimonials (Admin-Authored & Public Showcase)
// ==========================================
export async function listPublishedTestimonials(maxCount = 12): Promise<Testimonial[]> {
  try {
    const q = query(
      collection(db, 'testimonials'),
      where('status', '==', 'published'),
      limit(maxCount)
    );
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Testimonial)
      .sort((a, b) => {
        if (Boolean(b.featured) !== Boolean(a.featured)) {
          return b.featured ? 1 : -1;
        }
        return toTimestampMillis(b.updatedAt || b.createdAt) - toTimestampMillis(a.updatedAt || a.createdAt);
      });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'testimonials');
  }
}

export async function listAllTestimonialsAdmin(): Promise<Testimonial[]> {
  try {
    const q = query(collection(db, 'testimonials'), limit(100));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => d.data() as Testimonial)
      .sort((a, b) => toTimestampMillis(b.updatedAt || b.createdAt) - toTimestampMillis(a.updatedAt || a.createdAt));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'testimonials');
  }
}

export async function saveTestimonialAdmin(
  testimonial: Omit<Testimonial, 'createdAt' | 'updatedAt'>,
  isNew: boolean
): Promise<void> {
  const payload: Record<string, unknown> = {
    authorName: testimonial.authorName.trim(),
    authorRole: testimonial.authorRole.trim(),
    quote: testimonial.quote.trim(),
    rating: Math.min(5, Math.max(1, Math.round(testimonial.rating))),
    featured: Boolean(testimonial.featured),
    status: testimonial.status,
    updatedAt: serverTimestamp(),
  };

  const org = testimonial.organization?.trim();
  const course = testimonial.courseTitle?.trim();
  const outcome = testimonial.outcome?.trim();
  const avatar = testimonial.avatarUrl?.trim();

  if (isNew) {
    payload.testimonialId = testimonial.testimonialId;
    payload.authorId = testimonial.authorId;
    payload.createdAt = serverTimestamp();
    if (org) payload.organization = org;
    if (course) payload.courseTitle = course;
    if (outcome) payload.outcome = outcome;
    if (avatar) payload.avatarUrl = avatar;
  } else {
    payload.organization = org ? org : deleteField();
    payload.courseTitle = course ? course : deleteField();
    payload.outcome = outcome ? outcome : deleteField();
    payload.avatarUrl = avatar ? avatar : deleteField();
  }

  try {
    if (isNew) {
      await setDoc(doc(db, 'testimonials', testimonial.testimonialId), payload);
      await recordAuditLog('testimonial_created', testimonial.testimonialId);
    } else {
      await updateDoc(doc(db, 'testimonials', testimonial.testimonialId), payload);
      await recordAuditLog('testimonial_updated', testimonial.testimonialId);
    }
  } catch (err) {
    handleFirestoreError(
      err,
      isNew ? OperationType.CREATE : OperationType.UPDATE,
      `testimonials/${testimonial.testimonialId}`
    );
  }
}

export async function deleteTestimonialAdmin(testimonialId: string): Promise<void> {
  try {
    await deleteDoc(doc(db, 'testimonials', testimonialId));
    await recordAuditLog('testimonial_deleted', testimonialId);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `testimonials/${testimonialId}`);
  }
}

export interface SecurityMonitorResponse {
  events: SecurityAttemptEvent[];
  blocks: SecurityBlockRule[];
  posture: {
    appCheckEnforced: boolean;
    rateLimitingEnabled: boolean;
    customClaimsEnforced: boolean;
    strongPasswordsEnforced: boolean;
    emailDeliveryConfigured: boolean;
    smtpConfigured: boolean;
  };
}

export async function reportSecurityAttempt(params: {
  threatType: SecurityAttemptEvent['threatType'];
  targetPath: string;
  attemptedEmail?: string;
  payloadSnippet?: string;
  indicator?: string;
}): Promise<void> {
  try {
    const appCheckHeader = await getAppCheckTokenHeader();
    let authHeaders: Record<string, string> = {};
    if (auth.currentUser) {
      const token = await auth.currentUser.getIdToken().catch(() => '');
      if (token) authHeaders = { Authorization: `Bearer ${token}` };
    }
    const clientTimezone =
      typeof Intl !== 'undefined' ? Intl.DateTimeFormat().resolvedOptions().timeZone : undefined;

    await fetch('/api/security/report', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...authHeaders,
        ...appCheckHeader,
      },
      body: JSON.stringify({
        threatType: params.threatType,
        targetPath: params.targetPath,
        attemptedEmail: params.attemptedEmail,
        payloadSnippet: params.payloadSnippet,
        indicator: params.indicator,
        clientTimezone,
      }),
    });
  } catch {
    // Telemetry must never break normal UX or throw unhandled rejections
  }
}

export async function fetchSecurityMonitorAdmin(): Promise<SecurityMonitorResponse> {
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/admin/security-events', {
    method: 'GET',
    headers,
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to load security monitor feed.');
  }
  return {
    events: Array.isArray(data.events) ? data.events : [],
    blocks: Array.isArray(data.blocks) ? data.blocks : [],
    posture: data.posture || {
      appCheckEnforced: false,
      rateLimitingEnabled: true,
      customClaimsEnforced: true,
      strongPasswordsEnforced: true,
      emailDeliveryConfigured: false,
      smtpConfigured: false,
    },
  };
}

export async function updateSecurityEventStatusAdmin(
  eventId: string,
  status: SecurityAttemptEvent['status']
): Promise<void> {
  const headers = await getIdTokenHeader();
  const response = await fetch(`/api/admin/security-events/${encodeURIComponent(eventId)}/status`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ status }),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to update security event status.');
  }
}

export async function toggleSecurityIpBlockAdmin(params: {
  ipHash: string;
  ipMasked?: string;
  reason?: string;
  action: 'block' | 'unblock';
  durationHours?: number;
}): Promise<void> {
  const headers = await getIdTokenHeader();
  const response = await fetch('/api/admin/security-blocks', {
    method: 'POST',
    headers,
    body: JSON.stringify(params),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(data.error || 'Failed to update network block rule.');
  }
}
