import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  FileText,
  HelpCircle,
  Lock,
  Maximize2,
  Pause,
  Play,
  PlayCircle,
  Sparkles,
  Video,
} from 'lucide-react';
import { SafeMarkdownContent } from '../components/builder/RichMarkdownEditor';
import { YouTubePlayer } from '../components/courses/YouTubePlayer';

const CertificatePreviewModal = lazy(() =>
  import('../components/courses/CertificatePreviewModal').then((m) => ({
    default: m.CertificatePreviewModal,
  }))
);
import { useToast } from '../components/ui/Toast';
import { useAuth } from '../hooks/useAuth';
import { useRouter } from '../hooks/useRouter';
import { auth } from '../lib/firebase/config';
import { parseFriendlyError } from '../lib/firebase/errors';
import { generateCertificatePdfBase64 } from '../lib/utils/certificatePdf';
import { formatDate, formatDuration } from '../lib/utils/format';
import { parseYouTubeUrl } from '../lib/utils/youtube';
import { sanitizeUrl } from '../lib/validations/schemas';
import {
  downloadSubmissionFile,
  getCourseById,
  getEnrollment,
  getLessonContent,
  gradeAndRecordQuizAttempt,
  issueCourseCertificate,
  listCourseAssignments,
  listCourseLessons,
  listCourseQuizzes,
  listCourseResources,
  listCourseSections,
  listQuizQuestions,
  listStudentLessonProgress,
  listStudentQuizAttempts,
  listStudentSubmissions,
  MAX_FREE_SUBMISSION_BYTES,
  saveLessonProgress,
  sendCertificateEmail,
  updateEnrollmentLastLesson,
  uploadAssignmentSubmission,
} from '../services/lmsService';
import type {
  Assignment,
  Certificate,
  Course,
  CourseSection,
  Enrollment,
  LessonContent,
  LessonMeta,
  LessonProgress,
  LessonResource,
  Quiz,
  QuizAttempt,
  QuizQuestion,
  Submission,
} from '../types/lms';

type ActivePane =
  | { kind: 'lesson'; lesson: LessonMeta }
  | { kind: 'quiz'; quiz: Quiz }
  | { kind: 'assignment'; assignment: Assignment };

type PlayerTab = 'notes' | 'resources' | 'live';

export function CoursePlayerPage({ courseId }: { courseId: string }) {
  const { firebaseUser, profile, authReady } = useAuth();
  const { navigate } = useRouter();
  const { notify } = useToast();

  const [course, setCourse] = useState<Course | null>(null);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [sections, setSections] = useState<CourseSection[]>([]);
  const [lessons, setLessons] = useState<LessonMeta[]>([]);
  const [resources, setResources] = useState<LessonResource[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [progressList, setProgressList] = useState<LessonProgress[]>([]);
  const [quizAttempts, setQuizAttempts] = useState<QuizAttempt[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);

  const [activePane, setActivePane] = useState<ActivePane | null>(null);
  const [lessonContent, setLessonContent] = useState<LessonContent | null>(null);
  const [loading, setLoading] = useState(true);
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [playerTab, setPlayerTab] = useState<PlayerTab>('notes');

  // Video player controls
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);

  // Quiz state
  const [quizQuestions, setQuizQuestions] = useState<QuizQuestion[]>([]);
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string | string[]>>({});
  const [quizTimeLeft, setQuizTimeLeft] = useState<number | null>(null);
  const [interactiveStep, setInteractiveStep] = useState(0);
  const [quizResult, setQuizResult] = useState<{
    score: number;
    earnedPoints: number;
    totalPoints: number;
    status: string;
    breakdown?: Array<{ questionId: string; correct: boolean; pointsEarned: number; pointsPossible: number }>;
  } | null>(null);
  const [submittingQuiz, setSubmittingQuiz] = useState(false);

  // Assignment form state
  const [submissionFile, setSubmissionFile] = useState<File | null>(null);
  const [submissionNotes, setSubmissionNotes] = useState('');
  const [submittingAssign, setSubmittingAssign] = useState(false);
  const directVideoAccumRef = useRef<{ lessonId: string; lastTime: number; watchedSeconds: number }>({
    lessonId: '',
    lastTime: 0,
    watchedSeconds: 0,
  });

  const [issuingCert, setIssuingCert] = useState(false);
  const autoCertTriggeredRef = useRef(false);
  const [completedCertModal, setCompletedCertModal] = useState<{
    cert: Certificate;
    emailStatus: {
      attempted: boolean;
      sent: boolean;
      configured: boolean;
      recipient?: string;
      message?: string;
    } | null;
  } | null>(null);

  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser || !auth.currentUser) {
      navigate('/login');
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const uid = firebaseUser!.uid;
        const [c, enr, secs, les, res, qzs, asgs, prog, atts, subs] = await Promise.all([
          getCourseById(courseId),
          getEnrollment(uid, courseId),
          listCourseSections(courseId),
          listCourseLessons(courseId),
          listCourseResources(courseId),
          listCourseQuizzes(courseId),
          listCourseAssignments(courseId),
          listStudentLessonProgress(uid, courseId),
          listStudentQuizAttempts(uid),
          listStudentSubmissions(uid),
        ]);
        if (!active || !auth.currentUser) return;
        setCourse(c);
        setEnrollment(enr);
        setSections(secs);
        setLessons(les);
        setResources(res);
        setQuizzes(qzs);
        setAssignments(asgs);
        setProgressList(prog);
        setQuizAttempts(atts.filter((a) => a.courseId === courseId));
        setSubmissions(subs.filter((s) => s.courseId === courseId));

        if (les.length > 0) {
          const savedLastId =
            enr?.lastLessonId || localStorage.getItem(`waxbaro_last_lesson_${courseId}`) || '';
          const resumeLesson = les.find((l) => l.lessonId === savedLastId) || les[0];
          setActivePane({ kind: 'lesson', lesson: resumeLesson });
          setExpandedSections(new Set([resumeLesson.sectionId]));
        } else if (qzs.length > 0) {
          setActivePane({ kind: 'quiz', quiz: qzs[0] });
          setExpandedSections(new Set([qzs[0].sectionId]));
        } else if (asgs.length > 0) {
          setActivePane({ kind: 'assignment', assignment: asgs[0] });
          if (secs.length > 0) setExpandedSections(new Set([secs[0].sectionId]));
        } else if (secs.length > 0) {
          setExpandedSections(new Set([secs[0].sectionId]));
        }
      } catch (err) {
        if (auth.currentUser) {
          notify(parseFriendlyError(err), 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [authReady, courseId, firebaseUser, navigate, notify]);

  const lastSavedTickRef = useRef<number>(0);

  const progressMap = useMemo(
    () => new Map(progressList.map((p) => [p.lessonId, p])),
    [progressList]
  );

  const isStaffPreview =
    course?.instructorId === firebaseUser?.uid || profile?.role === 'admin';

  const getLessonDripLockReason = (lesson: LessonMeta): string | null => {
    if (isStaffPreview || !course?.contentDrip?.enabled) return null;
    const idx = lessons.findIndex((l) => l.lessonId === lesson.lessonId);
    if (idx <= 0) return null;
    const drip = course.contentDrip;
    if (drip.mode === 'sequential') {
      const prevLesson = lessons[idx - 1];
      if (prevLesson && !progressMap.get(prevLesson.lessonId)?.completed) {
        return `Complete "${prevLesson.title}" first to unlock this lesson.`;
      }
    } else if (drip.mode === 'days_after_enroll' && enrollment?.enrolledAt) {
      const rawEnrolled = enrollment.enrolledAt as { toMillis?: () => number } | string;
      const enrolledMs =
        typeof rawEnrolled === 'object' && rawEnrolled && typeof rawEnrolled.toMillis === 'function'
          ? rawEnrolled.toMillis()
          : new Date(String(rawEnrolled)).getTime();
      if (!Number.isNaN(enrolledMs)) {
        const intervalDays = Math.max(1, drip.daysInterval || 1);
        const unlockMs = enrolledMs + idx * intervalDays * 86400000;
        if (Date.now() < unlockMs) {
          return `Unlocks on ${new Date(unlockMs).toLocaleDateString()} via content drip schedule.`;
        }
      }
    } else if (drip.mode === 'date' && drip.unlockDate) {
      const unlockMs = new Date(`${drip.unlockDate}T00:00:00`).getTime();
      if (!Number.isNaN(unlockMs) && Date.now() < unlockMs) {
        return `Course content unlocks on ${drip.unlockDate}.`;
      }
    }
    return null;
  };

  const selectLessonPane = (lesson: LessonMeta) => {
    const lockReason = getLessonDripLockReason(lesson);
    if (lockReason) {
      notify(lockReason, 'error');
      return;
    }
    setActivePane({ kind: 'lesson', lesson });
    setPlayerTab('notes');
    setExpandedSections((prev) => new Set(prev).add(lesson.sectionId));
    localStorage.setItem(`waxbaro_last_lesson_${courseId}`, lesson.lessonId);
    if (firebaseUser && enrollment && enrollment.lastLessonId !== lesson.lessonId) {
      setEnrollment((prev) => (prev ? { ...prev, lastLessonId: lesson.lessonId } : prev));
      updateEnrollmentLastLesson(firebaseUser.uid, courseId, lesson.lessonId);
    }
  };

  const completedCount = useMemo(
    () => lessons.filter((l) => progressMap.get(l.lessonId)?.completed).length,
    [lessons, progressMap]
  );

  const completionPercent = lessons.length > 0 ? Math.round((completedCount / lessons.length) * 100) : 0;

  // Load lesson content or quiz questions when activePane changes
  useEffect(() => {
    let active = true;
    if (!activePane) return;
    if (activePane.kind === 'lesson') {
      setLessonContent(null);
      setIsPlaying(false);
      getLessonContent(courseId, activePane.lesson.lessonId)
        .then((content) => {
          if (active) setLessonContent(content);
        })
        .catch((err) => notify(parseFriendlyError(err), 'error'));
    } else if (activePane.kind === 'quiz') {
      setQuizResult(null);
      setQuizAnswers({});
      setInteractiveStep(0);
      setQuizTimeLeft(activePane.quiz.timeLimitMinutes * 60);
      listQuizQuestions(courseId, activePane.quiz.quizId)
        .then((qs) => {
          if (!active) return;
          const ordered = activePane.quiz.randomizeQuestions
            ? [...qs].sort(() => Math.random() - 0.5)
            : qs;
          setQuizQuestions(ordered);
        })
        .catch((err) => notify(parseFriendlyError(err), 'error'));
    }
    return () => {
      active = false;
    };
  }, [activePane, courseId, notify]);

  // Quiz countdown timer
  useEffect(() => {
    if (activePane?.kind !== 'quiz' || quizTimeLeft === null || quizResult) return;
    if (quizTimeLeft <= 0) {
      handleSubmitQuiz();
      return;
    }
    const timer = setTimeout(() => setQuizTimeLeft((t) => (t !== null ? t - 1 : null)), 1000);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quizTimeLeft, activePane, quizResult]);

  // Restore last watched video position
  useEffect(() => {
    if (activePane?.kind !== 'lesson' || !videoRef.current) return;
    const saved = progressMap.get(activePane.lesson.lessonId);
    if (saved && saved.lastPosition > 2) {
      videoRef.current.currentTime = saved.lastPosition;
    }
    videoRef.current.playbackRate = playbackRate;
  }, [lessonContent, activePane, progressMap, playbackRate]);

  const issueAndEmailCertificate = async (isAutoTrigger: boolean) => {
    if (!course || !profile || course.certificateEnabled === false) return;
    if (isAutoTrigger && autoCertTriggeredRef.current) return;
    autoCertTriggeredRef.current = true;
    setIssuingCert(true);
    try {
      const cert = await issueCourseCertificate({
        studentName: profile.fullName,
        course,
      });
      setEnrollment((prev) => (prev ? { ...prev, status: 'completed' } : prev));
      let emailStatus: {
        attempted: boolean;
        sent: boolean;
        configured: boolean;
        recipient?: string;
        message?: string;
      } | null = null;
      try {
        const pdfBase64 = await generateCertificatePdfBase64(cert);
        const res = await sendCertificateEmail({ cert, pdfBase64 });
        emailStatus = {
          attempted: true,
          sent: res.sent,
          configured: res.configured,
          recipient: res.recipient || firebaseUser?.email || profile.email,
          message: res.message,
        };
        if (res.sent) {
          notify(`Course completed! Certificate emailed to ${res.recipient || profile.email}.`);
        } else {
          notify(`Course completed! Certificate ${cert.certificateNumber} is ready.`);
        }
      } catch (emailErr) {
        emailStatus = {
          attempted: true,
          sent: false,
          configured: false,
          recipient: firebaseUser?.email || profile.email,
          message:
            emailErr instanceof Error
              ? emailErr.message
              : 'Automatic email delivery is unavailable right now. Download the PDF or use Open in Email App below.',
        };
        notify(`Course completed! Certificate ${cert.certificateNumber} is ready.`);
      }
      setCompletedCertModal({ cert, emailStatus });
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setIssuingCert(false);
    }
  };

  const areAllAssignmentsReady = (currentAssignments: Assignment[], currentSubmissions: Submission[]) =>
    currentAssignments.every((a) => {
      const sub = currentSubmissions.find((s) => s.assignmentId === a.assignmentId);
      if (!sub) return false;
      if (a.requiresApproval !== false) {
        const minGrade = typeof a.passingGrade === 'number' ? a.passingGrade : 60;
        return sub.status === 'graded' && typeof sub.grade === 'number' && sub.grade >= minGrade;
      }
      return sub.status === 'submitted' || sub.status === 'graded';
    });

  const handleToggleLessonComplete = async (lesson: LessonMeta) => {
    const current = progressMap.get(lesson.lessonId);
    if (lesson.completionRule === 'watch_80' && !current?.completed) {
      notify('Watch at least 80% of this video lesson to record verified completion.', 'error');
      return;
    }
    const nextCompleted = !(current?.completed ?? false);
    const pos = videoRef.current?.currentTime ?? current?.lastPosition ?? 0;
    try {
      await saveLessonProgress({
        courseId,
        lessonId: lesson.lessonId,
        completed: nextCompleted,
        lastPosition: pos,
        watchedPercent: current?.watchedPercent,
      });
      if (firebaseUser) {
        const refreshed = await listStudentLessonProgress(firebaseUser.uid, courseId);
        setProgressList(refreshed);
        const completedIds = new Set(refreshed.filter((p) => p.completed).map((p) => p.lessonId));
        const allDone = lessons.length > 0 && lessons.every((l) => completedIds.has(l.lessonId));
        const passedQuizIds = new Set(quizAttempts.filter((a) => a.status === 'passed').map((a) => a.quizId));
        const allQuizzesDone = quizzes.every((q) => passedQuizIds.has(q.quizId));
        const allAssignmentsDone = areAllAssignmentsReady(assignments, submissions);
        if (nextCompleted && allDone && allQuizzesDone && allAssignmentsDone && course?.certificateEnabled !== false) {
          await issueAndEmailCertificate(true);
          return;
        }
      }
      notify(nextCompleted ? 'Lesson marked complete.' : 'Lesson marked incomplete.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleSaveVideoPosition = async (lesson: LessonMeta) => {
    if (!videoRef.current) return;
    const current = progressMap.get(lesson.lessonId);
    const dur = videoRef.current.duration || lesson.durationSeconds || 0;
    const cur = videoRef.current.currentTime || 0;
    const watchedSec =
      directVideoAccumRef.current.lessonId === lesson.lessonId
        ? directVideoAccumRef.current.watchedSeconds
        : 0;
    const pct = dur > 0 ? Math.min(100, Math.floor((watchedSec / dur) * 100)) : 0;
    try {
      const saved = await saveLessonProgress({
        courseId,
        lessonId: lesson.lessonId,
        completed: Boolean(current?.completed),
        lastPosition: cur,
        watchedPercent: pct,
      });
      if (saved) {
        setProgressList((prev) => {
          const exists = prev.some((p) => p.lessonId === saved.lessonId);
          return exists ? prev.map((p) => (p.lessonId === saved.lessonId ? saved : p)) : [...prev, saved];
        });
      }
    } catch {
      // Quiet save on pause
    }
  };

  const handleYouTubeProgress = async (
    lesson: LessonMeta,
    payload: { currentTime: number; duration: number; watchedPercent: number; event: 'play' | 'tick' | 'pause' | 'ended' }
  ) => {
    const current = progressMap.get(lesson.lessonId);
    const alreadyCompleted = Boolean(current?.completed);
    const meetsWatchRequirement =
      lesson.completionRule === 'watch_80' && payload.watchedPercent >= 80;
    const shouldRequestComplete = alreadyCompleted || (meetsWatchRequirement && payload.event === 'ended');

    const now = Date.now();
    const shouldPersist =
      payload.event === 'play' ||
      payload.event === 'pause' ||
      payload.event === 'ended' ||
      !current ||
      now - lastSavedTickRef.current >= 10000;

    if (!shouldPersist) return;
    lastSavedTickRef.current = now;

    try {
      const saved = await saveLessonProgress({
        courseId,
        lessonId: lesson.lessonId,
        completed: shouldRequestComplete,
        lastPosition: payload.currentTime,
        watchedPercent: payload.watchedPercent,
      });
      if (saved) {
        setProgressList((prev) => {
          const exists = prev.some((p) => p.lessonId === saved.lessonId);
          return exists ? prev.map((p) => (p.lessonId === saved.lessonId ? saved : p)) : [...prev, saved];
        });
      }
      if (!alreadyCompleted && saved?.completed && firebaseUser) {
        const refreshed = await listStudentLessonProgress(firebaseUser.uid, courseId);
        setProgressList(refreshed);
        const completedIds = new Set(refreshed.filter((p) => p.completed).map((p) => p.lessonId));
        const allDone = lessons.length > 0 && lessons.every((l) => completedIds.has(l.lessonId));
        const passedQuizIds = new Set(quizAttempts.filter((a) => a.status === 'passed').map((a) => a.quizId));
        const allQuizzesDone = quizzes.every((q) => passedQuizIds.has(q.quizId));
        const allAssignmentsDone = areAllAssignmentsReady(assignments, submissions);
        if (allDone && allQuizzesDone && allAssignmentsDone && course?.certificateEnabled !== false) {
          await issueAndEmailCertificate(true);
        } else {
          notify('Lesson completed via verified video playback.');
        }
      }
    } catch {
      // Non-blocking background sync
    }
  };

  const handleSubmitQuiz = async () => {
    if (activePane?.kind !== 'quiz' || submittingQuiz) return;
    const quiz = activePane.quiz;
    const attemptsUsed = quizAttempts.filter((a) => a.quizId === quiz.quizId).length;
    if (attemptsUsed >= quiz.maxAttempts) {
      notify('Maximum quiz attempts reached.', 'error');
      return;
    }

    setSubmittingQuiz(true);
    try {
      const res = await gradeAndRecordQuizAttempt({
        courseId,
        instructorId: course?.instructorId,
        quiz,
        questions: quizQuestions,
        answers: quizAnswers,
      });
      setQuizResult({
        score: res.attempt.score,
        earnedPoints: res.earnedPoints,
        totalPoints: res.totalPoints,
        status: res.attempt.status,
        breakdown: res.breakdown,
      });
      setQuizAttempts((prev) => [res.attempt, ...prev]);
      notify(`Quiz graded: ${res.attempt.score}%`);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSubmittingQuiz(false);
    }
  };

  const handleSubmitAssignment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (activePane?.kind !== 'assignment' || !profile || !firebaseUser) return;
    if (!submissionFile) {
      notify('Please choose a PDF, DOCX, TXT, or ZIP file to upload.', 'error');
      return;
    }
    const allowedMimeTypes = new Set([
      'application/pdf',
      'application/zip',
      'text/plain',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ]);
    if (submissionFile.size <= 0 || submissionFile.size > MAX_FREE_SUBMISSION_BYTES) {
      notify('Submission file must be between 1 byte and 500 KB.', 'error');
      return;
    }
    if (!allowedMimeTypes.has(submissionFile.type)) {
      notify('Only PDF, DOCX, TXT, and ZIP files are permitted.', 'error');
      return;
    }
    if (submissionNotes.length > 2000) {
      notify('Notes cannot exceed 2000 characters.', 'error');
      return;
    }

    setSubmittingAssign(true);
    try {
      await uploadAssignmentSubmission({
        assignmentId: activePane.assignment.assignmentId,
        courseId,
        file: submissionFile,
        notes: submissionNotes,
      });
      const subs = await listStudentSubmissions(firebaseUser.uid);
      setSubmissions(subs.filter((s) => s.courseId === courseId));
      setSubmissionFile(null);
      setSubmissionNotes('');
      notify('Assignment uploaded and submitted successfully.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSubmittingAssign(false);
    }
  };

  const handleGenerateCertificate = async () => {
    await issueAndEmailCertificate(false);
  };

  if (loading) {
    return (
      <main className="py-10 max-w-[1280px] mx-auto px-4 sm:px-6 space-y-6">
        <div className="h-14 bg-slate-100 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-8 h-96 bg-slate-100 rounded-xl animate-pulse" />
          <div className="lg:col-span-4 h-96 bg-slate-100 rounded-xl animate-pulse" />
        </div>
      </main>
    );
  }

  const canLearn =
    Boolean(enrollment) ||
    course?.instructorId === firebaseUser?.uid ||
    profile?.role === 'admin';

  if (!course || !canLearn) {
    return (
      <main className="py-16 max-w-xl mx-auto px-4 text-center">
        <h1 className="font-display text-2xl font-bold text-[#0F172A]">Enrollment Required</h1>
        <p className="mt-2 text-sm text-[#334155]">
          Please enroll in this course before accessing lessons, quizzes, and assignments.
        </p>
        <button
          type="button"
          onClick={() => navigate(`/courses/${courseId}`)}
          className="mt-5 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg"
        >
          Go to Course Details
        </button>
      </main>
    );
  }

  const activeLessonIndex =
    activePane?.kind === 'lesson'
      ? lessons.findIndex((l) => l.lessonId === activePane.lesson.lessonId)
      : -1;

  const activeLessonResources =
    activePane?.kind === 'lesson'
      ? resources.filter((r) => r.lessonId === activePane.lesson.lessonId)
      : [];

  return (
    <main className="bg-white min-h-[85vh] pb-16">
      {/* Clean Light Learning Header Bar */}
      <div className="bg-white border-b border-slate-200 sticky top-16 z-20">
        <div className="max-w-[1280px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => navigate(`/courses/${courseId}`)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#0B7A82] whitespace-nowrap shrink-0 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              Course Overview
            </button>
            <span className="text-slate-300" aria-hidden="true">|</span>
            <h1 className="font-display text-sm font-bold text-[#0F172A] truncate">
              {course.title}
            </h1>
          </div>

          <div className="flex items-center gap-4 shrink-0">
            <div className="hidden sm:flex items-center gap-2.5 text-xs text-slate-600 tabular-nums">
              <span>
                {completedCount}/{lessons.length} · {completionPercent}% Complete
              </span>
              <div className="w-24 h-2 bg-slate-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#0B7A82] transition-all"
                  style={{ width: `${completionPercent}%` }}
                />
              </div>
            </div>

            {completionPercent === 100 && lessons.length > 0 && course.certificateEnabled !== false && (
              <button
                type="button"
                disabled={issuingCert}
                onClick={handleGenerateCertificate}
                className="px-3.5 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <Award className="w-3.5 h-3.5" />
                {issuingCert ? 'Issuing...' : 'Download Certificate'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Main 8/4 Split Workspace Matching Course Presentation */}
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 pt-6 sm:pt-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
        {/* LEFT 8-COLUMN STAGE */}
        <div className="lg:col-span-8 space-y-6">
          {activePane?.kind === 'lesson' && (
            <div className="space-y-6">
              {/* Video Presentation Frame */}
              {activePane.lesson.contentType === 'video' && (
                <div className="rounded-xl overflow-hidden border border-slate-200 bg-black shadow-sm">
                  {(() => {
                    const parsedYt = lessonContent?.videoUrl
                      ? parseYouTubeUrl(lessonContent.videoUrl)
                      : null;
                    const resolvedYoutubeId =
                      lessonContent?.videoId || (parsedYt?.valid ? parsedYt.videoId : '');

                    if (resolvedYoutubeId) {
                      return (
                        <YouTubePlayer
                          key={activePane.lesson.lessonId}
                          videoId={resolvedYoutubeId}
                          title={activePane.lesson.title}
                          initialPosition={progressMap.get(activePane.lesson.lessonId)?.lastPosition || 0}
                          onProgressUpdate={(payload) => handleYouTubeProgress(activePane.lesson, payload)}
                        />
                      );
                    }

                    const safeDirectVideo = sanitizeUrl(lessonContent?.videoUrl);
                    if (safeDirectVideo) {
                      return (
                        <div>
                          <video
                            ref={videoRef}
                            src={safeDirectVideo}
                            controls
                            onPlay={() => {
                              setIsPlaying(true);
                              if (!videoRef.current) return;
                              const lesson = activePane.lesson;
                              const cur = videoRef.current.currentTime || 0;
                              const dur = videoRef.current.duration || lesson.durationSeconds || 0;
                              if (directVideoAccumRef.current.lessonId !== lesson.lessonId) {
                                directVideoAccumRef.current = { lessonId: lesson.lessonId, lastTime: cur, watchedSeconds: 0 };
                              } else {
                                directVideoAccumRef.current.lastTime = cur;
                              }
                              const pct = dur > 0 ? Math.min(100, Math.floor((directVideoAccumRef.current.watchedSeconds / dur) * 100)) : 0;
                              void handleYouTubeProgress(lesson, {
                                currentTime: cur,
                                duration: dur,
                                watchedPercent: pct,
                                event: 'play',
                              });
                            }}
                            onTimeUpdate={() => {
                              if (!videoRef.current) return;
                              const lesson = activePane.lesson;
                              const dur = videoRef.current.duration || lesson.durationSeconds || 0;
                              const cur = videoRef.current.currentTime || 0;
                              const acc = directVideoAccumRef.current;
                              if (acc.lessonId !== lesson.lessonId) {
                                directVideoAccumRef.current = { lessonId: lesson.lessonId, lastTime: cur, watchedSeconds: 0 };
                              } else {
                                const delta = cur - acc.lastTime;
                                // Ignore seek jumps > 3s so scrubbing cannot inflate watched time
                                if (delta > 0 && delta <= 3) {
                                  acc.watchedSeconds += delta;
                                }
                                acc.lastTime = cur;
                              }
                              const pct = dur > 0 ? Math.min(100, Math.floor((directVideoAccumRef.current.watchedSeconds / dur) * 100)) : 0;
                              void handleYouTubeProgress(lesson, {
                                currentTime: cur,
                                duration: dur,
                                watchedPercent: pct,
                                event: 'tick',
                              });
                            }}
                            onEnded={() => {
                              setIsPlaying(false);
                              if (!videoRef.current) return;
                              const lesson = activePane.lesson;
                              const dur = videoRef.current.duration || lesson.durationSeconds || 0;
                              const watchedSec =
                                directVideoAccumRef.current.lessonId === lesson.lessonId
                                  ? directVideoAccumRef.current.watchedSeconds
                                  : 0;
                              const pct = dur > 0 ? Math.min(100, Math.floor((watchedSec / dur) * 100)) : 0;
                              void handleYouTubeProgress(lesson, {
                                currentTime: dur,
                                duration: dur,
                                watchedPercent: pct,
                                event: 'ended',
                              });
                            }}
                            onPause={() => {
                              setIsPlaying(false);
                              void handleSaveVideoPosition(activePane.lesson);
                            }}
                            className="w-full aspect-video bg-black"
                          />
                          <div className="px-4 py-2 bg-slate-950 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-200">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  if (!videoRef.current) return;
                                  if (videoRef.current.paused) videoRef.current.play();
                                  else videoRef.current.pause();
                                }}
                                className="px-2.5 py-1 rounded bg-slate-800 hover:bg-[#0B7A82] text-white inline-flex items-center gap-1.5"
                              >
                                {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                                {isPlaying ? 'Pause' : 'Play'}
                              </button>

                              <select
                                aria-label="Playback speed"
                                value={playbackRate}
                                onChange={(e) => {
                                  const rate = Number(e.target.value);
                                  setPlaybackRate(rate);
                                  if (videoRef.current) videoRef.current.playbackRate = rate;
                                }}
                                className="px-2 py-1 rounded bg-slate-900 text-slate-200 border border-slate-700 tabular-nums"
                              >
                                {[0.75, 1, 1.25, 1.5, 2].map((r) => (
                                  <option key={r} value={r}>
                                    {r}x
                                  </option>
                                ))}
                              </select>
                            </div>

                            <button
                              type="button"
                              onClick={() => videoRef.current?.requestFullscreen?.()}
                              className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-white inline-flex items-center gap-1"
                            >
                              <Maximize2 className="w-3.5 h-3.5" />
                              Fullscreen
                            </button>
                          </div>
                        </div>
                      );
                    }

                    return (
                      <div className="aspect-video flex items-center justify-center bg-slate-950 text-sm text-slate-400 p-8 text-center">
                        YouTube video link is not configured for this lesson yet.
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* Lesson Title + Complete + Prev/Next Bar */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                  <p className="text-xs font-medium text-[#0B7A82]">
                    {activePane.lesson.contentType === 'video' ? 'Video Lesson' : 'Reading Lesson'} ·{' '}
                    <span className="tabular-nums">{formatDuration(activePane.lesson.durationSeconds)}</span>
                  </p>
                  <h2 className="mt-1 font-display text-xl sm:text-2xl font-bold text-[#0F172A]">
                    {activePane.lesson.title}
                  </h2>
                </div>

                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={activeLessonIndex <= 0}
                    onClick={() =>
                      activeLessonIndex > 0 && selectLessonPane(lessons[activeLessonIndex - 1])
                    }
                    className="px-3 py-2 text-xs font-semibold text-[#334155] border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                    Prev
                  </button>

                  <button
                    type="button"
                    disabled={activeLessonIndex < 0 || activeLessonIndex >= lessons.length - 1}
                    onClick={() =>
                      activeLessonIndex < lessons.length - 1 &&
                      selectLessonPane(lessons[activeLessonIndex + 1])
                    }
                    className="px-3 py-2 text-xs font-semibold text-[#334155] border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-40 inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    Next
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>

                  <button
                    type="button"
                    disabled={
                      activePane.lesson.completionRule === 'watch_80' &&
                      !progressMap.get(activePane.lesson.lessonId)?.completed
                    }
                    onClick={() => handleToggleLessonComplete(activePane.lesson)}
                    className={`px-4 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap inline-flex items-center gap-1.5 disabled:opacity-60 disabled:cursor-not-allowed ${
                      progressMap.get(activePane.lesson.lessonId)?.completed
                        ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                        : 'bg-[#0B7A82] text-white border-[#0B7A82] hover:bg-[#09676E]'
                    }`}
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    {progressMap.get(activePane.lesson.lessonId)?.completed
                      ? 'Completed'
                      : activePane.lesson.completionRule === 'watch_80'
                        ? `Watch 80% (${progressMap.get(activePane.lesson.lessonId)?.watchedPercent ?? 0}%)`
                        : 'Mark Complete'}
                  </button>
                </div>
              </div>

              {activePane.lesson.completionRule === 'watch_80' &&
                !progressMap.get(activePane.lesson.lessonId)?.completed && (
                  <p className="text-xs text-slate-500 -mt-3">
                    Watch at least 80% of this video lesson to automatically record verified completion.
                  </p>
                )}

              {/* Clean Underline Tabs Under Video */}
              <div className="border-b border-slate-200 flex items-center gap-6 overflow-x-auto">
                {[
                  { id: 'notes' as const, label: 'Lesson Notes' },
                  {
                    id: 'resources' as const,
                    label:
                      activeLessonResources.length > 0
                        ? `Exercise Files (${activeLessonResources.length})`
                        : 'Exercise Files',
                  },
                  ...(course.liveClass?.enabled ? [{ id: 'live' as const, label: 'Live Class' }] : []),
                ].map((tab) => (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setPlayerTab(tab.id)}
                    className={`pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      playerTab === tab.id
                        ? 'border-[#0B7A82] text-[#0B7A82]'
                        : 'border-transparent text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>

              {playerTab === 'notes' && (
                <div className="space-y-4">
                  {activePane.lesson.description && (
                    <p className="text-sm text-[#334155] leading-relaxed">{activePane.lesson.description}</p>
                  )}
                  {lessonContent?.textContent ? (
                    <SafeMarkdownContent content={lessonContent.textContent} />
                  ) : (
                    !activePane.lesson.description && (
                      <p className="text-sm text-slate-500">
                        Watch the lesson video above and mark it complete when finished.
                      </p>
                    )
                  )}
                </div>
              )}

              {playerTab === 'resources' && (
                <div className="space-y-2.5">
                  {activeLessonResources.map((res) => (
                    <a
                      key={res.resourceId}
                      href={sanitizeUrl(res.storagePath) || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between p-3.5 rounded-lg border border-slate-200 hover:border-[#0B7A82] text-sm text-[#0F172A]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <FileText className="w-4 h-4 text-[#0B7A82]" />
                        {res.fileName}
                      </span>
                      <span className="inline-flex items-center gap-1 text-xs font-semibold text-[#0B7A82]">
                        <Download className="w-3.5 h-3.5" />
                        Open
                      </span>
                    </a>
                  ))}
                  {activeLessonResources.length === 0 && (
                    <p className="text-sm text-slate-500">No exercise files attached to this lesson.</p>
                  )}
                </div>
              )}

              {playerTab === 'live' && course.liveClass?.enabled && sanitizeUrl(course.liveClass.meetingUrl) && (
                <div className="border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <Video className="w-5 h-5 text-[#0B7A82] shrink-0 mt-0.5" />
                    <div>
                      <p className="text-sm font-bold text-[#0F172A]">{course.liveClass.title}</p>
                      <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-1 tabular-nums">
                        <Calendar className="w-3.5 h-3.5" />
                        {course.liveClass.scheduledAt
                          ? new Date(course.liveClass.scheduledAt).toLocaleString()
                          : 'Scheduled'}
                        {course.liveClass.durationMinutes ? ` · ${course.liveClass.durationMinutes} mins` : ''}
                      </p>
                      {course.liveClass.notes && (
                        <p className="text-xs text-slate-600 mt-1.5">{course.liveClass.notes}</p>
                      )}
                    </div>
                  </div>
                  <a
                    href={sanitizeUrl(course.liveClass.meetingUrl)}
                    target="_blank"
                    rel="noreferrer"
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap"
                  >
                    Join Live Session
                  </a>
                </div>
              )}
            </div>
          )}

          {activePane?.kind === 'quiz' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
                <div>
                  <p className="text-xs font-medium text-[#0B7A82]">
                    Passing Score: {activePane.quiz.passingScore}% · Max Attempts: {activePane.quiz.maxAttempts}
                  </p>
                  <h2 className="mt-1 font-display text-2xl font-bold text-[#0F172A]">
                    {activePane.quiz.title}
                  </h2>
                </div>
                {quizTimeLeft !== null && !quizResult && (
                  <div className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-[#F8FAFC] font-mono text-sm font-semibold text-[#0F172A] tabular-nums">
                    <Clock className="w-4 h-4 text-[#F59E0B]" />
                    {Math.floor(quizTimeLeft / 60)}:{String(quizTimeLeft % 60).padStart(2, '0')}
                  </div>
                )}
              </div>

              {quizResult ? (
                <div className="p-6 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-4">
                  <h3 className="font-display text-xl font-bold text-[#0F172A]">
                    Result: {quizResult.score}% ({quizResult.status.toUpperCase()})
                  </h3>
                  <p className="text-sm text-[#334155] tabular-nums">
                    Points Earned: {quizResult.earnedPoints} / {quizResult.totalPoints}
                  </p>
                  {activePane.quiz.instantFeedback && quizResult.breakdown && quizResult.breakdown.length > 0 && (
                    <div className="space-y-1.5 pt-2 border-t border-slate-200">
                      {quizResult.breakdown.map((b, i) => (
                        <div key={b.questionId} className="text-xs flex items-center justify-between">
                          <span className="text-[#334155]">Question {i + 1}</span>
                          <span className={b.correct ? 'font-semibold text-emerald-700' : 'font-semibold text-red-700'}>
                            {b.correct ? `Correct (+${b.pointsEarned})` : `Incorrect (0/${b.pointsPossible})`}
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      setQuizResult(null);
                      setQuizAnswers({});
                      setInteractiveStep(0);
                      setQuizTimeLeft(activePane.quiz.timeLimitMinutes * 60);
                    }}
                    className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg"
                  >
                    Retake Quiz
                  </button>
                </div>
              ) : quizQuestions.length === 0 ? (
                <p className="text-sm text-slate-500">No questions have been added to this quiz yet.</p>
              ) : activePane.quiz.isInteractive ? (
                (() => {
                  const q = quizQuestions[Math.min(interactiveStep, quizQuestions.length - 1)];
                  const total = quizQuestions.length;
                  return (
                    <div className="space-y-5">
                      <div className="flex items-center justify-between text-xs text-slate-500">
                        <span className="inline-flex items-center gap-1.5 font-semibold text-[#0B7A82]">
                          <Sparkles className="w-3.5 h-3.5 text-[#F59E0B]" />
                          Interactive Mode · Question {interactiveStep + 1} of {total}
                        </span>
                        <span className="tabular-nums">{q.points} pts</span>
                      </div>

                      <div className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                        <p className="text-base font-semibold text-[#0F172A]">{q.questionText}</p>
                        {q.questionType === 'short_answer' ? (
                          <input
                            type="text"
                            value={String(quizAnswers[q.questionId] || '')}
                            onChange={(e) =>
                              setQuizAnswers((prev) => ({ ...prev, [q.questionId]: e.target.value }))
                            }
                            placeholder="Type your answer..."
                            className="mt-4 w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                          />
                        ) : q.questionType === 'multiple_answers' ? (
                          <div className="mt-4 space-y-2.5">
                            {(q.options || []).map((opt) => {
                              const selected = Array.isArray(quizAnswers[q.questionId])
                                ? (quizAnswers[q.questionId] as string[])
                                : [];
                              const checked = selected.includes(opt);
                              return (
                                <label
                                  key={opt}
                                  className={`flex items-center gap-3 p-3 rounded-lg border text-sm cursor-pointer transition-colors ${
                                    checked
                                      ? 'border-[#0B7A82] bg-[#E6F5F6]/60 text-[#0F172A] font-medium'
                                      : 'border-slate-200 bg-white text-[#334155]'
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    onChange={() => {
                                      const next = checked
                                        ? selected.filter((x) => x !== opt)
                                        : [...selected, opt];
                                      setQuizAnswers((prev) => ({ ...prev, [q.questionId]: next }));
                                    }}
                                  />
                                  <span>{opt}</span>
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <div className="mt-4 space-y-2.5">
                            {(q.questionType === 'true_false' ? ['True', 'False'] : q.options || []).map((opt) => {
                              const selected = quizAnswers[q.questionId] === opt;
                              return (
                                <label
                                  key={opt}
                                  className={`flex items-center gap-3 p-3 rounded-lg border text-sm cursor-pointer transition-colors ${
                                    selected
                                      ? 'border-[#0B7A82] bg-[#E6F5F6]/60 text-[#0F172A] font-medium'
                                      : 'border-slate-200 bg-white text-[#334155]'
                                  }`}
                                >
                                  <input
                                    type="radio"
                                    name={`iq_${q.questionId}`}
                                    checked={selected}
                                    onChange={() =>
                                      setQuizAnswers((prev) => ({ ...prev, [q.questionId]: opt }))
                                    }
                                  />
                                  <span>{opt}</span>
                                </label>
                              );
                            })}
                          </div>
                        )}
                      </div>

                      <div className="flex items-center justify-between gap-3">
                        <button
                          type="button"
                          disabled={interactiveStep <= 0}
                          onClick={() => setInteractiveStep((s) => Math.max(0, s - 1))}
                          className="px-4 py-2 text-xs font-semibold border border-slate-300 rounded-lg disabled:opacity-40"
                        >
                          Previous Question
                        </button>
                        {interactiveStep < total - 1 ? (
                          <button
                            type="button"
                            onClick={() => setInteractiveStep((s) => Math.min(total - 1, s + 1))}
                            className="px-5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E]"
                          >
                            Next Question
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={submittingQuiz}
                            onClick={handleSubmitQuiz}
                            className="px-6 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
                          >
                            {submittingQuiz ? 'Grading...' : 'Finish & Grade Quiz'}
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })()
              ) : (
                <div className="space-y-6">
                  {quizQuestions.map((q, idx) => (
                    <div key={q.questionId} className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                      <p className="text-sm font-semibold text-[#0F172A]">
                        {idx + 1}. {q.questionText}{' '}
                        <span className="text-xs font-normal text-slate-500 tabular-nums">
                          ({q.points} pts)
                        </span>
                      </p>

                      {q.questionType === 'short_answer' ? (
                        <input
                          type="text"
                          value={String(quizAnswers[q.questionId] || '')}
                          onChange={(e) =>
                            setQuizAnswers((prev) => ({ ...prev, [q.questionId]: e.target.value }))
                          }
                          placeholder="Type your answer..."
                          className="mt-3 w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                        />
                      ) : q.questionType === 'multiple_answers' ? (
                        <div className="mt-3 space-y-2">
                          {(q.options || []).map((opt) => {
                            const selected = Array.isArray(quizAnswers[q.questionId])
                              ? (quizAnswers[q.questionId] as string[])
                              : [];
                            const checked = selected.includes(opt);
                            return (
                              <label key={opt} className="flex items-center gap-2.5 text-sm text-[#334155] cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => {
                                    const next = checked
                                      ? selected.filter((x) => x !== opt)
                                      : [...selected, opt];
                                    setQuizAnswers((prev) => ({ ...prev, [q.questionId]: next }));
                                  }}
                                />
                                <span>{opt}</span>
                              </label>
                            );
                          })}
                        </div>
                      ) : (
                        <div className="mt-3 space-y-2">
                          {(q.questionType === 'true_false' ? ['True', 'False'] : q.options || []).map((opt) => (
                            <label key={opt} className="flex items-center gap-2.5 text-sm text-[#334155] cursor-pointer">
                              <input
                                type="radio"
                                name={`q_${q.questionId}`}
                                checked={quizAnswers[q.questionId] === opt}
                                onChange={() =>
                                  setQuizAnswers((prev) => ({ ...prev, [q.questionId]: opt }))
                                }
                              />
                              <span>{opt}</span>
                            </label>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}

                  <button
                    type="button"
                    disabled={submittingQuiz}
                    onClick={handleSubmitQuiz}
                    className="px-6 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
                  >
                    {submittingQuiz ? 'Grading...' : 'Submit Quiz for Grading'}
                  </button>
                </div>
              )}

              {/* Quiz History */}
              {quizAttempts.filter((a) => a.quizId === activePane.quiz.quizId).length > 0 && (
                <div className="pt-5 border-t border-slate-200">
                  <h3 className="font-display text-sm font-semibold text-[#0F172A]">Attempt History</h3>
                  <div className="mt-2 space-y-1.5">
                    {quizAttempts
                      .filter((a) => a.quizId === activePane.quiz.quizId)
                      .map((att) => (
                        <div key={att.attemptId} className="flex items-center justify-between text-xs text-slate-600 py-1">
                          <span>{formatDate(att.submittedAt)}</span>
                          <span className="font-mono font-semibold tabular-nums">
                            {att.score}% · {att.status.toUpperCase()}
                          </span>
                        </div>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {activePane?.kind === 'assignment' && (
            <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 space-y-6">
              <div className="pb-4 border-b border-slate-200">
                <p className="text-xs font-medium text-[#0B7A82] tabular-nums">
                  Deadline: {activePane.assignment.deadline}
                </p>
                <h2 className="mt-1 font-display text-2xl font-bold text-[#0F172A]">
                  {activePane.assignment.title}
                </h2>
              </div>

              <p className="text-sm sm:text-base text-[#334155] leading-relaxed whitespace-pre-line">
                {activePane.assignment.instructions}
              </p>

              {(() => {
                const existingSub = submissions.find(
                  (s) => s.assignmentId === activePane.assignment.assignmentId
                );
                if (existingSub) {
                  return (
                    <div className="p-5 rounded-xl bg-[#F8FAFC] border border-slate-200 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-sm font-semibold text-[#0F172A]">Submission Status</span>
                        <span className="font-mono text-xs uppercase font-semibold text-[#0B7A82]">
                          {existingSub.status}
                        </span>
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs text-slate-600 break-all">Document: {existingSub.filePath}</p>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await downloadSubmissionFile(existingSub.submissionId, existingSub.filePath);
                            } catch (err) {
                              notify(parseFriendlyError(err), 'error');
                            }
                          }}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-white border border-[#0B7A82]/30 rounded-lg hover:bg-[#E6F4F5]"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download
                        </button>
                      </div>
                      {existingSub.status !== 'graded' && activePane.assignment.requiresApproval !== false && (
                        <p className="text-xs text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2">
                          Awaiting instructor grading ({activePane.assignment.passingGrade ?? 60}%+ required before certificate issuance).
                        </p>
                      )}
                      {existingSub.status === 'graded' && (
                        <div className="pt-3 border-t border-slate-200 space-y-1">
                          <p className="font-display text-base font-bold text-[#0F172A] tabular-nums">
                            Grade: {existingSub.grade} / 100
                          </p>
                          {existingSub.feedback && (
                            <p className="text-sm text-[#334155]">Feedback: {existingSub.feedback}</p>
                          )}
                        </div>
                      )}
                    </div>
                  );
                }

                return (
                  <form onSubmit={handleSubmitAssignment} className="space-y-4 pt-4 border-t border-slate-200">
                    <div>
                      <label htmlFor="asg-file" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                        Upload Assignment File (PDF, DOCX, TXT, or ZIP — max 500 KB)
                      </label>
                      <input
                        id="asg-file"
                        type="file"
                        required
                        accept=".pdf,.docx,.txt,.zip,application/pdf,application/zip,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                        onChange={(e) => setSubmissionFile(e.target.files?.[0] || null)}
                        className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white file:mr-3 file:px-3 file:py-1.5 file:rounded-md file:border-0 file:bg-[#0B7A82] file:text-white file:text-xs file:font-semibold hover:file:bg-[#09676E]"
                      />
                      {submissionFile && (
                        <p className="mt-1.5 text-xs text-slate-600">
                          Selected: {submissionFile.name} ({Math.max(1, Math.round(submissionFile.size / 1024))} KB)
                        </p>
                      )}
                    </div>
                    <div>
                      <label htmlFor="asg-notes" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                        Notes for Instructor
                      </label>
                      <textarea
                        id="asg-notes"
                        rows={3}
                        value={submissionNotes}
                        onChange={(e) => setSubmissionNotes(e.target.value)}
                        className="w-full p-3 text-sm border border-slate-300 rounded-lg"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={submittingAssign}
                      className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
                    >
                      {submittingAssign ? 'Submitting...' : 'Submit Assignment'}
                    </button>
                  </form>
                );
              })()}
            </div>
          )}
        </div>

        {/* RIGHT 4-COLUMN CURRICULUM ACCORDION SIDEBAR */}
        <aside className="lg:col-span-4 space-y-5">
          {/* Course Progress Summary Box */}
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="font-display text-sm font-bold text-[#0F172A]">Course Progress</h2>
            <div className="mt-2.5 flex items-center justify-between text-xs text-slate-600 tabular-nums">
              <span>
                {completedCount}/{lessons.length} Lessons
              </span>
              <span>{completionPercent}% Complete</span>
            </div>
            <div className="mt-2 h-2 w-full bg-slate-100 rounded-full overflow-hidden">
              <div
                className="h-full bg-[#0B7A82] transition-all duration-300"
                style={{ width: `${completionPercent}%` }}
              />
            </div>
          </div>

          {/* Course Content Accordion */}
          <div className="space-y-3">
            <div className="flex items-center justify-between px-1">
              <h2 className="font-display text-base font-bold text-[#0F172A]">Course Content</h2>
              <span className="text-xs text-slate-500 tabular-nums">
                {sections.length} topics
              </span>
            </div>

            {sections.map((sec) => {
              const secLessons = lessons.filter((l) => l.sectionId === sec.sectionId);
              const secQuizzes = quizzes.filter((q) => q.sectionId === sec.sectionId);
              const isOpen = expandedSections.has(sec.sectionId);
              return (
                <div
                  key={sec.sectionId}
                  className="bg-white border border-slate-200 rounded-lg overflow-hidden"
                >
                  <button
                    type="button"
                    onClick={() => {
                      setExpandedSections((prev) => {
                        const next = new Set(prev);
                        if (next.has(sec.sectionId)) next.delete(sec.sectionId);
                        else next.add(sec.sectionId);
                        return next;
                      });
                    }}
                    className={`w-full px-4 py-3 flex items-center justify-between gap-2 text-left transition-colors ${
                      isOpen ? 'bg-[#F8FAFC]' : 'bg-white hover:bg-slate-50'
                    }`}
                  >
                    <span
                      className={`font-display text-xs font-bold truncate ${
                        isOpen ? 'text-[#0B7A82]' : 'text-[#0F172A]'
                      }`}
                    >
                      {sec.title}
                    </span>
                    {isOpen ? (
                      <ChevronDown className="w-4 h-4 text-[#0B7A82] shrink-0" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
                    )}
                  </button>

                  {isOpen && (
                    <div className="border-t border-slate-100 divide-y divide-slate-100">
                      {secLessons.map((les) => {
                        const isDone = progressMap.get(les.lessonId)?.completed;
                        const lockReason = getLessonDripLockReason(les);
                        const isActive =
                          activePane?.kind === 'lesson' && activePane.lesson.lessonId === les.lessonId;
                        return (
                          <button
                            key={les.lessonId}
                            type="button"
                            onClick={() => selectLessonPane(les)}
                            title={lockReason || undefined}
                            className={`w-full text-left px-4 py-2.5 text-xs flex items-center justify-between gap-2 transition-colors ${
                              lockReason
                                ? 'text-slate-400 bg-slate-50/60'
                                : isActive
                                ? 'bg-[#E6F5F6] text-[#0B7A82] font-semibold'
                                : 'text-[#334155] hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate flex items-center gap-2.5">
                              {lockReason ? (
                                <Lock className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                              ) : isDone ? (
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0 text-emerald-600" />
                              ) : (
                                <PlayCircle
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    isActive ? 'text-[#0B7A82]' : 'text-slate-400'
                                  }`}
                                />
                              )}
                              <span className="truncate">{les.title}</span>
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {formatDuration(les.durationSeconds)}
                            </span>
                          </button>
                        );
                      })}

                      {secQuizzes.map((qz) => {
                        const isActive =
                          activePane?.kind === 'quiz' && activePane.quiz.quizId === qz.quizId;
                        return (
                          <button
                            key={qz.quizId}
                            type="button"
                            onClick={() => setActivePane({ kind: 'quiz', quiz: qz })}
                            className={`w-full text-left px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
                              isActive
                                ? 'bg-amber-50 text-amber-900 font-semibold'
                                : 'text-[#334155] hover:bg-slate-50'
                            }`}
                          >
                            <span className="truncate flex items-center gap-2.5">
                              <HelpCircle className="w-3.5 h-3.5 text-[#F59E0B] shrink-0" />
                              <span className="truncate">
                                {qz.isInteractive ? 'Interactive: ' : 'Quiz: '}
                                {qz.title}
                              </span>
                            </span>
                            <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                              {qz.timeLimitMinutes}m
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}

            {assignments.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-[#F8FAFC] border-b border-slate-100 text-xs font-bold text-[#0F172A]">
                  Course Assignments
                </div>
                <div className="divide-y divide-slate-100">
                  {assignments.map((asg) => {
                    const isActive =
                      activePane?.kind === 'assignment' &&
                      activePane.assignment.assignmentId === asg.assignmentId;
                    return (
                      <button
                        key={asg.assignmentId}
                        type="button"
                        onClick={() => setActivePane({ kind: 'assignment', assignment: asg })}
                        className={`w-full text-left px-4 py-2.5 text-xs flex items-center justify-between gap-2 ${
                          isActive
                            ? 'bg-[#E6F5F6] text-[#0B7A82] font-semibold'
                            : 'text-[#334155] hover:bg-slate-50'
                        }`}
                      >
                        <span className="truncate">{asg.title}</span>
                        <span className="text-[11px] text-slate-400 tabular-nums shrink-0">
                          {asg.deadline}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {completionPercent === 100 && lessons.length > 0 && course.certificateEnabled !== false && (
              <div className="bg-emerald-50 border border-emerald-200 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center gap-2 text-emerald-900">
                  <Award className="w-4 h-4 text-[#0B7A82] shrink-0" />
                  <p className="font-display text-xs font-bold">Course Completed!</p>
                </div>
                <p className="text-[11px] text-emerald-800 leading-relaxed">
                  Signed by {course.instructorName}. Generate your official Waxbaro certificate with QR verification.
                </p>
                <button
                  type="button"
                  disabled={issuingCert}
                  onClick={handleGenerateCertificate}
                  className="w-full py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 inline-flex items-center justify-center gap-1.5"
                >
                  <Award className="w-3.5 h-3.5" />
                  {issuingCert ? 'Generating Certificate...' : 'Generate Certificate'}
                </button>
              </div>
            )}

            {course.courseAttachments && course.courseAttachments.length > 0 && (
              <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
                <div className="px-4 py-3 bg-[#F8FAFC] border-b border-slate-100 text-xs font-bold text-[#0F172A]">
                  Course Materials
                </div>
                <div className="divide-y divide-slate-100">
                  {course.courseAttachments.map((att) => (
                    <a
                      key={att.id}
                      href={sanitizeUrl(att.url) || '#'}
                      target="_blank"
                      rel="noreferrer"
                      className="flex items-center justify-between px-4 py-2.5 text-xs text-[#0B7A82] hover:bg-[#E6F5F6]"
                    >
                      <span className="truncate">{att.name}</span>
                      <Download className="w-3.5 h-3.5 shrink-0" />
                    </a>
                  ))}
                </div>
              </div>
            )}
          </div>
        </aside>
      </div>

      {completedCertModal?.cert && (
        <Suspense fallback={null}>
          <CertificatePreviewModal
            cert={completedCertModal.cert}
            studentEmail={firebaseUser?.email || profile?.email}
            initialEmailStatus={completedCertModal.emailStatus || null}
            onClose={() => setCompletedCertModal(null)}
            onNavigateVerify={(code) => navigate(`/verify/${code}`)}
          />
        </Suspense>
      )}
    </main>
  );
}
