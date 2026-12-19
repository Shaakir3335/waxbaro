import React, { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  BarChart2,
  BookOpen,
  Bookmark,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileText,
  HelpCircle,
  Info,
  Lock,
  Play,
  PlayCircle,
  RefreshCw,
  Share2,
  Star,
  Video,
  X,
} from 'lucide-react';
import { SafeMarkdownContent } from '../components/builder/RichMarkdownEditor';
import { YouTubePlayer } from '../components/courses/YouTubePlayer';

const CertificatePreviewModal = lazy(() =>
  import('../components/courses/CertificatePreviewModal').then((m) => ({
    default: m.CertificatePreviewModal,
  }))
);
import { SafeImage } from '../components/ui/SafeImage';
import { useToast } from '../components/ui/Toast';
import { UserAvatar } from '../components/ui/UserAvatar';
import { useAuth } from '../hooks/useAuth';
import { useRouter } from '../hooks/useRouter';
import { parseFriendlyError } from '../lib/firebase/errors';
import { generateCertificatePdfBase64 } from '../lib/utils/certificatePdf';
import { formatCurrency, formatDate, formatDuration, formatMinutes } from '../lib/utils/format';
import { parseYouTubeUrl } from '../lib/utils/youtube';
import { reviewSchema, sanitizeUrl } from '../lib/validations/schemas';
import {
  enrollFreeCourse,
  fetchPaymentProvidersStatus,
  getCourseById,
  getEnrollment,
  getLessonContent,
  getPublicProfileById,
  issueCourseCertificate,
  listCourseAssignments,
  listCourseLessons,
  listCourseQuizzes,
  listCourseReviews,
  listCourseSections,
  listStudentLessonProgress,
  saveCourseReview,
  sendCertificateEmail,
  submitManualPaymentRequest,
} from '../services/lmsService';
import type {
  Assignment,
  Category,
  Certificate,
  Course,
  CourseSection,
  Enrollment,
  LessonContent,
  LessonMeta,
  LessonProgress,
  PaymentProvider,
  PublicProfile,
  Quiz,
  Review,
} from '../types/lms';

interface CourseDetailsPageProps {
  courseId: string;
  categories: Category[];
  wishlistIds: Set<string>;
  onToggleWishlist: (courseId: string) => void;
}

type DetailsTab = 'info' | 'reviews' | 'announcements';

type InlineStageMedia =
  | { kind: 'intro'; videoId: string; title: string }
  | { kind: 'lesson'; meta: LessonMeta; content: LessonContent | null }
  | null;

export function CourseDetailsPage({
  courseId,
  categories,
  wishlistIds,
  onToggleWishlist,
}: CourseDetailsPageProps) {
  const { profile, firebaseUser, isEmailVerified } = useAuth();
  const { navigate } = useRouter();
  const { notify } = useToast();
  const mediaStageRef = useRef<HTMLDivElement | null>(null);

  const [course, setCourse] = useState<Course | null>(null);
  const [instructorProfile, setInstructorProfile] = useState<PublicProfile | null>(null);
  const [sections, setSections] = useState<CourseSection[]>([]);
  const [lessons, setLessons] = useState<LessonMeta[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [enrollment, setEnrollment] = useState<Enrollment | null>(null);
  const [progressList, setProgressList] = useState<LessonProgress[]>([]);
  const [loading, setLoading] = useState(true);
  const [enrolling, setEnrolling] = useState(false);
  const [issuingCert, setIssuingCert] = useState(false);
  const [certPreviewModal, setCertPreviewModal] = useState<{
    cert: Certificate;
    emailStatus: {
      attempted: boolean;
      sent: boolean;
      configured: boolean;
      recipient?: string;
      message?: string;
    } | null;
  } | null>(null);

  const [activeTab, setActiveTab] = useState<DetailsTab>('info');
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [inlineMedia, setInlineMedia] = useState<InlineStageMedia>(null);
  const [prerequisiteCourses, setPrerequisiteCourses] = useState<Course[]>([]);

  // Payment modal state
  const [showCheckout, setShowCheckout] = useState(false);
  const [providerStatus, setProviderStatus] = useState<{
    stripe: { configured: boolean };
    paypal: { configured: boolean };
    mobileMoney: { gatewayConfigured: boolean; manualVerificationSupported: boolean };
  } | null>(null);
  const [paymentProvider, setPaymentProvider] = useState<PaymentProvider>('evc_plus');
  const [transactionRef, setTransactionRef] = useState('');
  const [submittingPayment, setSubmittingPayment] = useState(false);

  // Review form state
  const [rating, setRating] = useState(5);
  const [comment, setComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setInlineMedia(null);
      try {
        const [c, secs, les, revs] = await Promise.all([
          getCourseById(courseId),
          listCourseSections(courseId),
          listCourseLessons(courseId),
          listCourseReviews(courseId),
        ]);
        if (!active) return;
        setCourse(c);
        setSections(secs);
        setLessons(les);
        setReviews(revs);
        if (secs.length > 0) setExpandedSections(new Set([secs[0].sectionId]));

        if (c?.instructorId) {
          getPublicProfileById(c.instructorId).then((pub) => {
            if (active) setInstructorProfile(pub);
          });
        } else {
          setInstructorProfile(null);
        }

        if (c?.prerequisites?.length) {
          const loadedPrereqs = await Promise.all(
            c.prerequisites.slice(0, 6).map((pid) => getCourseById(pid).catch(() => null))
          );
          if (active) {
            setPrerequisiteCourses(loadedPrereqs.filter((item): item is Course => Boolean(item)));
          }
        } else {
          setPrerequisiteCourses([]);
        }

        if (firebaseUser) {
          const enr = await getEnrollment(firebaseUser.uid, courseId);
          if (!active) return;
          setEnrollment(enr);

          const isStaff = c?.instructorId === firebaseUser.uid || profile?.role === 'admin';
          if (enr || isStaff) {
            const [prog, qzs, asgs] = await Promise.all([
              listStudentLessonProgress(firebaseUser.uid, courseId).catch(() => []),
              listCourseQuizzes(courseId).catch(() => []),
              listCourseAssignments(courseId).catch(() => []),
            ]);
            if (active) {
              setProgressList(prog);
              setQuizzes(qzs);
              setAssignments(asgs);
            }
          } else {
            setProgressList([]);
            setQuizzes([]);
            setAssignments([]);
          }
        } else {
          setEnrollment(null);
          setProgressList([]);
          setQuizzes([]);
          setAssignments([]);
        }
      } catch (err) {
        notify(parseFriendlyError(err), 'error');
      } finally {
        if (active) setLoading(false);
      }
    }
    load();
    return () => {
      active = false;
    };
  }, [courseId, firebaseUser, profile?.role, notify]);

  const categoryName = categories.find((c) => c.categoryId === course?.categoryId)?.name || 'Course';
  const avgRatingNumber = reviews.length
    ? reviews.reduce((sum, r) => sum + r.rating, 0) / reviews.length
    : 0;
  const avgRating = reviews.length ? avgRatingNumber.toFixed(1) : null;

  const isStaff = Boolean(
    firebaseUser && (course?.instructorId === firebaseUser.uid || profile?.role === 'admin')
  );
  const hasAccess = Boolean(enrollment) || isStaff;

  const progressMap = useMemo(
    () => new Map(progressList.map((p) => [p.lessonId, p])),
    [progressList]
  );

  const completedCount = useMemo(
    () => lessons.filter((l) => progressMap.get(l.lessonId)?.completed).length,
    [lessons, progressMap]
  );
  const completionPercent = lessons.length > 0 ? Math.round((completedCount / lessons.length) * 100) : 0;

  const introYoutube = useMemo(() => {
    if (!course?.introVideoUrl) return null;
    const parsed = parseYouTubeUrl(course.introVideoUrl);
    return parsed.valid ? parsed.videoId : null;
  }, [course?.introVideoUrl]);

  const firstPreviewLesson = useMemo(
    () => lessons.find((l) => l.isPreview) || null,
    [lessons]
  );

  const scrollToMediaStage = () => {
    mediaStageRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  };

  const handleOpenPreview = async (lesson: LessonMeta) => {
    try {
      const content = await getLessonContent(courseId, lesson.lessonId);
      setInlineMedia({ kind: 'lesson', meta: lesson, content });
      scrollToMediaStage();
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleHeroPlayClick = async () => {
    if (introYoutube && course) {
      setInlineMedia({ kind: 'intro', videoId: introYoutube, title: course.title });
      return;
    }
    if (hasAccess && lessons.length > 0) {
      await handleOpenPreview(lessons[0]);
      return;
    }
    if (firstPreviewLesson) {
      await handleOpenPreview(firstPreviewLesson);
    }
  };

  const handleShareCourse = async () => {
    const shareUrl = window.location.href;
    if (navigator.share && course) {
      try {
        await navigator.share({ title: course.title, text: course.subtitle, url: shareUrl });
        return;
      } catch {
        // Fallback to clipboard copy
      }
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      notify('Course link copied to clipboard.');
    } catch {
      notify('Copy the page address from your browser bar to share.', 'error');
    }
  };

  const handleEnrollClick = async () => {
    if (!firebaseUser) {
      navigate('/login');
      return;
    }
    if (!isEmailVerified) {
      notify('Please verify your email address before enrolling.', 'error');
      return;
    }
    if (!course) return;
    if (course.enrollmentDeadline) {
      const deadlineMs = new Date(`${course.enrollmentDeadline}T23:59:59`).getTime();
      if (!Number.isNaN(deadlineMs) && Date.now() > deadlineMs) {
        notify(`Enrollment closed on ${course.enrollmentDeadline}.`, 'error');
        return;
      }
    }

    if (course.price === 0) {
      setEnrolling(true);
      try {
        await enrollFreeCourse(course.courseId, course.title, course.instructorId);
        const enr = await getEnrollment(firebaseUser.uid, course.courseId);
        setEnrollment(enr);
        notify('Enrolled successfully. Opening course player.');
        navigate(`/learn/${course.courseId}`);
      } catch (err) {
        notify(parseFriendlyError(err), 'error');
      } finally {
        setEnrolling(false);
      }
    } else {
      try {
        const status = await fetchPaymentProvidersStatus();
        setProviderStatus(status);
      } catch {
        setProviderStatus(null);
      }
      setShowCheckout(true);
    }
  };

  const handleCompleteCourseAction = async () => {
    if (!course) return;
    if (lessons.length > 0 && completionPercent < 100) {
      notify('Finish all lessons in the course player to complete this course.');
      navigate(`/learn/${course.courseId}`);
      return;
    }
    if (course.certificateEnabled === false) {
      navigate(`/learn/${course.courseId}`);
      return;
    }
    if (!profile) {
      navigate('/login');
      return;
    }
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
          notify(`Certificate emailed to ${res.recipient || profile.email}.`);
        } else {
          notify(`Certificate ${cert.certificateNumber} is ready.`);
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
        notify(`Certificate ${cert.certificateNumber} is ready.`);
      }
      setCertPreviewModal({ cert, emailStatus });
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setIssuingCert(false);
    }
  };

  const handleSubmitPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!course) return;
    if (paymentProvider === 'stripe' || paymentProvider === 'paypal') {
      notify(
        'Card and PayPal automated checkout are currently unavailable. Use Somali Mobile Money manual verification.',
        'error'
      );
      return;
    }
    if (transactionRef.trim().length < 4) {
      notify('Enter a valid transaction reference ID (at least 4 characters).', 'error');
      return;
    }

    setSubmittingPayment(true);
    try {
      await submitManualPaymentRequest({
        courseId: course.courseId,
        courseTitle: course.title,
        amount: course.price,
        provider: paymentProvider,
        transactionId: transactionRef,
      });
      setShowCheckout(false);
      setTransactionRef('');
      notify('Payment recorded as pending verification. Enrollment activates only after administrator approval.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSubmittingPayment(false);
    }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!course || !profile) return;
    const parsed = reviewSchema.safeParse({ rating, comment });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    setSubmittingReview(true);
    try {
      await saveCourseReview({
        courseId: course.courseId,
        studentName: profile.fullName,
        rating: parsed.data.rating,
        comment: parsed.data.comment,
      });
      const updated = await listCourseReviews(course.courseId);
      setReviews(updated);
      setComment('');
      notify('Thank you for reviewing this course.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSubmittingReview(false);
    }
  };

  const toggleAllSections = () => {
    if (expandedSections.size === sections.length) {
      setExpandedSections(new Set());
    } else {
      setExpandedSections(new Set(sections.map((s) => s.sectionId)));
    }
  };

  const openLessonInPlayer = (lesson: LessonMeta) => {
    localStorage.setItem(`waxbaro_last_lesson_${courseId}`, lesson.lessonId);
    navigate(`/learn/${courseId}`);
  };

  if (loading) {
    return (
      <main className="py-10 max-w-[1200px] mx-auto px-4 sm:px-6 space-y-6">
        <div className="h-16 bg-slate-100 rounded-xl animate-pulse" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
          <div className="lg:col-span-8 h-96 bg-slate-100 rounded-xl animate-pulse" />
          <div className="lg:col-span-4 h-96 bg-slate-100 rounded-xl animate-pulse" />
        </div>
      </main>
    );
  }

  if (!course) {
    return (
      <main className="py-16 max-w-[1200px] mx-auto px-4 sm:px-6 text-center">
        <h1 className="font-display text-2xl font-bold text-[#0F172A]">Course not found</h1>
        <button
          type="button"
          onClick={() => navigate('/courses')}
          className="mt-4 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg"
        >
          Back to Catalog
        </button>
      </main>
    );
  }

  const isSaved = wishlistIds.has(course.courseId);

  const audienceLines = (course.targetAudience || '')
    .split('\n')
    .map((line) => line.replace(/^[-*•]\s*/, '').trim())
    .filter(Boolean);

  const canPlayHeroMedia = Boolean(introYoutube || firstPreviewLesson || (hasAccess && lessons.length > 0));

  return (
    <main className="bg-white min-h-screen pb-16">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 pt-6 sm:pt-8">
        {/* Back Breadcrumb */}
        <button
          type="button"
          onClick={() => navigate('/courses')}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 hover:text-[#0B7A82] mb-4 transition-colors"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          All Courses
        </button>

        {/* Clean Top Course Header */}
        <header className="pb-6">
          <div className="flex items-center gap-1.5 text-xs text-slate-500 mb-2">
            <div className="flex items-center gap-0.5 text-[#F59E0B]" aria-label={`Rated ${avgRating || '0'} out of 5`}>
              {[1, 2, 3, 4, 5].map((star) => (
                <Star
                  key={star}
                  className={`w-4 h-4 ${
                    star <= Math.round(avgRatingNumber) ? 'fill-current' : 'text-amber-400/60'
                  }`}
                />
              ))}
            </div>
            {avgRating && (
              <span className="font-medium text-slate-600 tabular-nums ml-1">
                {avgRating} ({reviews.length})
              </span>
            )}
          </div>

          <h1 className="font-display text-2xl sm:text-3xl font-bold text-[#0F172A] leading-tight [text-wrap:balance]">
            {course.title}
          </h1>
          {course.subtitle && (
            <p className="mt-1.5 text-sm text-[#334155] max-w-3xl">{course.subtitle}</p>
          )}

          <div className="mt-4 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <span>
                Categories:{' '}
                <strong className="font-semibold text-[#0F172A]">{categoryName}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>{course.level}</span>
              <span aria-hidden="true">·</span>
              <span>{course.language}</span>
            </div>

            <div className="flex items-center gap-5 shrink-0">
              <button
                type="button"
                onClick={() => {
                  if (!firebaseUser) {
                    navigate('/login');
                    return;
                  }
                  onToggleWishlist(course.courseId);
                }}
                className={`inline-flex items-center gap-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  isSaved ? 'text-[#0B7A82] font-semibold' : 'text-slate-600 hover:text-[#0B7A82]'
                }`}
              >
                <Bookmark className="w-4 h-4" fill={isSaved ? 'currentColor' : 'none'} />
                {isSaved ? 'Wishlisted' : 'Wishlist'}
              </button>

              <button
                type="button"
                onClick={handleShareCourse}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 hover:text-[#0B7A82] transition-colors whitespace-nowrap"
              >
                <Share2 className="w-4 h-4" />
                Share
              </button>
            </div>
          </div>
        </header>

        {/* Main 8/4 Split Layout Matching Course View */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* LEFT 8-COLUMN STAGE */}
          <div className="lg:col-span-8 space-y-6">
            {/* Hero Media / Inline Video Stage */}
            <div
              ref={mediaStageRef}
              className="rounded-xl overflow-hidden border border-slate-200 bg-slate-950 shadow-sm"
            >
              {inlineMedia ? (
                <div>
                  <div className="px-4 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-3 text-xs text-slate-200">
                    <span className="truncate font-medium">
                      {inlineMedia.kind === 'intro'
                        ? `Course Intro: ${inlineMedia.title}`
                        : `Lesson Preview: ${inlineMedia.meta.title}`}
                    </span>
                    <button
                      type="button"
                      onClick={() => setInlineMedia(null)}
                      className="inline-flex items-center gap-1 text-slate-300 hover:text-white shrink-0 whitespace-nowrap"
                    >
                      <X className="w-3.5 h-3.5" />
                      Close Video
                    </button>
                  </div>

                  {inlineMedia.kind === 'intro' ? (
                    <YouTubePlayer videoId={inlineMedia.videoId} title={inlineMedia.title} previewMode />
                  ) : (
                    (() => {
                      const yt = inlineMedia.content?.videoUrl
                        ? parseYouTubeUrl(inlineMedia.content.videoUrl)
                        : null;
                      const ytId = inlineMedia.content?.videoId || (yt?.valid ? yt.videoId : '');
                      if (ytId) {
                        return (
                          <YouTubePlayer
                            key={inlineMedia.meta.lessonId}
                            videoId={ytId}
                            title={inlineMedia.meta.title}
                            previewMode
                          />
                        );
                      }
                      const safeInlineVideo = sanitizeUrl(inlineMedia.content?.videoUrl);
                      if (safeInlineVideo) {
                        return (
                          <video
                            src={safeInlineVideo}
                            controls
                            className="w-full aspect-video bg-black"
                          />
                        );
                      }
                      return (
                        <div className="p-6 bg-white text-[#334155]">
                          <h3 className="font-display text-base font-bold text-[#0F172A] mb-2">
                            {inlineMedia.meta.title}
                          </h3>
                          {inlineMedia.content?.textContent ? (
                            <SafeMarkdownContent content={inlineMedia.content.textContent} />
                          ) : (
                            <p className="text-sm text-slate-500">No video or text preview attached to this lesson.</p>
                          )}
                        </div>
                      );
                    })()
                  )}
                </div>
              ) : (
                <div className="relative aspect-video w-full bg-slate-100 group">
                  <SafeImage
                    src={course.thumbnailUrl}
                    alt={course.title}
                    fallbackLabel={course.title}
                    className="w-full h-full object-cover"
                  />
                  {canPlayHeroMedia && (
                    <button
                      type="button"
                      onClick={handleHeroPlayClick}
                      aria-label={introYoutube ? 'Play course intro video' : 'Preview course video'}
                      className="absolute inset-0 flex items-center justify-center bg-slate-950/20 hover:bg-slate-950/35 transition-colors"
                    >
                      <span className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full bg-white/95 text-[#0F172A] text-xs font-semibold shadow-md group-hover:scale-105 transition-transform">
                        <Play className="w-4 h-4 text-[#0B7A82] fill-current" />
                        {introYoutube ? 'Watch Intro Video' : 'Preview Video'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Clean Underline Navigation Tabs */}
            <div className="border-b border-slate-200 flex items-center gap-6 overflow-x-auto">
              {[
                { id: 'info' as const, label: 'Course Info' },
                { id: 'reviews' as const, label: reviews.length > 0 ? `Reviews (${reviews.length})` : 'Reviews' },
                { id: 'announcements' as const, label: 'Announcements' },
              ].map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    onClick={() => setActiveTab(tab.id)}
                    className={`pb-3 text-sm font-semibold border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                      isActive
                        ? 'border-[#0B7A82] text-[#0B7A82]'
                        : 'border-transparent text-slate-600 hover:text-[#0F172A]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* TAB 1: COURSE INFO */}
            {activeTab === 'info' && (
              <div className="space-y-8">
                {/* About Course */}
                <section>
                  <h2 className="font-display text-lg font-bold text-[#0F172A]">About Course</h2>
                  <div className="mt-3 text-sm text-[#334155] leading-relaxed">
                    <SafeMarkdownContent content={course.description} />
                  </div>
                  {course.tags && course.tags.length > 0 && (
                    <p className="mt-4 text-xs text-slate-500">
                      Topics:{' '}
                      <span className="text-[#0B7A82] font-medium">
                        {course.tags.map((t) => `#${t}`).join(' · ')}
                      </span>
                    </p>
                  )}
                </section>

                {/* What Will You Learn? */}
                {course.learningObjectives && course.learningObjectives.length > 0 && (
                  <section>
                    <h2 className="font-display text-lg font-bold text-[#0F172A]">What Will You Learn?</h2>
                    <ul className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-x-8 gap-y-2.5">
                      {course.learningObjectives.map((obj, idx) => (
                        <li key={idx} className="flex items-start gap-2.5 text-sm text-[#334155]">
                          <Check className="w-4 h-4 text-[#0B7A82] shrink-0 mt-0.5" />
                          <span>{obj}</span>
                        </li>
                      ))}
                    </ul>
                  </section>
                )}

                {/* Course Content Accordion */}
                <section>
                  <div className="flex items-center justify-between gap-4 mb-4">
                    <h2 className="font-display text-lg font-bold text-[#0F172A]">Course Content</h2>
                    {sections.length > 1 && (
                      <button
                        type="button"
                        onClick={toggleAllSections}
                        className="text-xs font-semibold text-[#0B7A82] hover:underline whitespace-nowrap"
                      >
                        {expandedSections.size === sections.length ? 'Collapse All' : 'Expand All'}
                      </button>
                    )}
                  </div>

                  <div className="space-y-3">
                    {sections.map((section) => {
                      const secLessons = lessons.filter((l) => l.sectionId === section.sectionId);
                      const secQuizzes = quizzes.filter((q) => q.sectionId === section.sectionId);
                      const isOpen = expandedSections.has(section.sectionId);
                      return (
                        <div
                          key={section.sectionId}
                          className="border border-slate-200 rounded-lg bg-white overflow-hidden"
                        >
                          <button
                            type="button"
                            onClick={() => {
                              setExpandedSections((prev) => {
                                const next = new Set(prev);
                                if (next.has(section.sectionId)) next.delete(section.sectionId);
                                else next.add(section.sectionId);
                                return next;
                              });
                            }}
                            className={`w-full px-4 py-3.5 flex items-center justify-between gap-4 text-left transition-colors ${
                              isOpen ? 'bg-[#F8FAFC]' : 'bg-white hover:bg-slate-50'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0">
                              <span
                                className={`font-display text-sm font-semibold truncate ${
                                  isOpen ? 'text-[#0B7A82]' : 'text-[#0F172A]'
                                }`}
                              >
                                {section.title}
                              </span>
                              {section.summary && (
                                <span title={section.summary} className="text-slate-400 shrink-0">
                                  <Info className="w-3.5 h-3.5" />
                                </span>
                              )}
                            </div>

                            <span className="inline-flex items-center gap-2 text-xs text-slate-500 tabular-nums shrink-0">
                              <span className="hidden sm:inline">
                                {secLessons.length} {secLessons.length === 1 ? 'lesson' : 'lessons'}
                              </span>
                              {isOpen ? (
                                <ChevronDown className="w-4 h-4 text-[#0B7A82]" />
                              ) : (
                                <ChevronRight className="w-4 h-4 text-slate-400" />
                              )}
                            </span>
                          </button>

                          {isOpen && (
                            <div className="border-t border-slate-100 bg-white">
                              {section.summary && (
                                <p className="px-4 py-2 text-xs text-slate-500 bg-slate-50/50 border-b border-slate-100">
                                  {section.summary}
                                </p>
                              )}
                              <ul className="divide-y divide-slate-100">
                                {secLessons.map((lesson) => {
                                  const isDone = progressMap.get(lesson.lessonId)?.completed;
                                  const canPreview = lesson.isPreview;
                                  return (
                                    <li
                                      key={lesson.lessonId}
                                      className="px-4 py-3 flex items-center justify-between gap-4 text-sm hover:bg-slate-50/70 transition-colors"
                                    >
                                      <button
                                        type="button"
                                        onClick={() => {
                                          if (hasAccess) openLessonInPlayer(lesson);
                                          else if (canPreview) handleOpenPreview(lesson);
                                        }}
                                        disabled={!hasAccess && !canPreview}
                                        className="flex items-center gap-3 min-w-0 text-left disabled:cursor-default"
                                      >
                                        {isDone ? (
                                          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                                        ) : lesson.contentType === 'video' ? (
                                          <PlayCircle
                                            className={`w-4 h-4 shrink-0 ${
                                              hasAccess || canPreview ? 'text-[#0B7A82]' : 'text-slate-400'
                                            }`}
                                          />
                                        ) : (
                                          <FileText
                                            className={`w-4 h-4 shrink-0 ${
                                              hasAccess || canPreview ? 'text-[#0B7A82]' : 'text-slate-400'
                                            }`}
                                          />
                                        )}
                                        <span className="text-[#334155] hover:text-[#0F172A] truncate">
                                          {lesson.title}
                                        </span>
                                      </button>

                                      <div className="flex items-center gap-3 shrink-0">
                                        {canPreview && !hasAccess && (
                                          <button
                                            type="button"
                                            onClick={() => handleOpenPreview(lesson)}
                                            className="text-xs font-semibold text-[#0B7A82] hover:underline whitespace-nowrap"
                                          >
                                            Preview
                                          </button>
                                        )}
                                        <span className="text-xs text-slate-400 tabular-nums">
                                          {formatDuration(lesson.durationSeconds)}
                                        </span>
                                        {!hasAccess && !canPreview && (
                                          <Lock className="w-3.5 h-3.5 text-slate-400" />
                                        )}
                                      </div>
                                    </li>
                                  );
                                })}

                                {secQuizzes.map((qz) => (
                                  <li
                                    key={qz.quizId}
                                    className="px-4 py-3 flex items-center justify-between gap-4 text-sm hover:bg-slate-50/70"
                                  >
                                    <button
                                      type="button"
                                      onClick={() => navigate(`/learn/${courseId}`)}
                                      className="flex items-center gap-3 min-w-0 text-left"
                                    >
                                      <HelpCircle className="w-4 h-4 text-[#F59E0B] shrink-0" />
                                      <span className="text-[#334155] truncate">
                                        {qz.isInteractive ? 'Interactive Quiz: ' : 'Quiz: '}
                                        {qz.title}
                                      </span>
                                    </button>
                                    <span className="text-xs text-slate-400 tabular-nums shrink-0">
                                      {qz.timeLimitMinutes}m
                                    </span>
                                  </li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      );
                    })}

                    {sections.length === 0 && (
                      <p className="text-sm text-slate-500">Curriculum topics are being finalized.</p>
                    )}

                    {hasAccess && assignments.length > 0 && (
                      <div className="border border-slate-200 rounded-lg bg-white overflow-hidden">
                        <div className="px-4 py-3 bg-[#F8FAFC] border-b border-slate-100 text-sm font-semibold text-[#0F172A]">
                          Course Assignments
                        </div>
                        <ul className="divide-y divide-slate-100">
                          {assignments.map((asg) => (
                            <li key={asg.assignmentId} className="px-4 py-3 flex items-center justify-between text-sm">
                              <button
                                type="button"
                                onClick={() => navigate(`/learn/${courseId}`)}
                                className="flex items-center gap-3 text-[#334155] hover:text-[#0B7A82] truncate"
                              >
                                <FileText className="w-4 h-4 text-[#0B7A82] shrink-0" />
                                <span className="truncate">{asg.title}</span>
                              </button>
                              <span className="text-xs text-slate-400 tabular-nums shrink-0">
                                Due {asg.deadline}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </section>

                {/* Recommended Prerequisites */}
                {prerequisiteCourses.length > 0 && (
                  <section className="pt-4 border-t border-slate-100">
                    <h2 className="font-display text-base font-bold text-[#0F172A] mb-3">
                      Recommended Prerequisites
                    </h2>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {prerequisiteCourses.map((pc) => (
                        <button
                          key={pc.courseId}
                          type="button"
                          onClick={() => navigate(`/courses/${pc.courseId}`)}
                          className="p-3 rounded-lg border border-slate-200 hover:border-[#0B7A82] text-left flex items-center gap-3 transition-colors"
                        >
                          <BookOpen className="w-4 h-4 text-[#0B7A82] shrink-0" />
                          <div className="min-w-0">
                            <p className="text-sm font-semibold text-[#0F172A] truncate">{pc.title}</p>
                            <p className="text-xs text-slate-500 truncate">{pc.level}</p>
                          </div>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
              </div>
            )}

            {/* TAB 2: REVIEWS */}
            {activeTab === 'reviews' && (
              <div className="space-y-6">
                {enrollment && (
                  <form
                    onSubmit={handleReviewSubmit}
                    className="p-5 bg-[#F8FAFC] border border-slate-200 rounded-xl space-y-3"
                  >
                    <div className="flex items-center justify-between gap-4">
                      <label htmlFor="review-rating" className="text-sm font-semibold text-[#0F172A]">
                        Leave a Course Review
                      </label>
                      <select
                        id="review-rating"
                        value={rating}
                        onChange={(e) => setRating(Number(e.target.value))}
                        className="text-sm border border-slate-300 rounded-md px-2.5 py-1 bg-white"
                      >
                        {[5, 4, 3, 2, 1].map((n) => (
                          <option key={n} value={n}>
                            {n} / 5 Stars
                          </option>
                        ))}
                      </select>
                    </div>
                    <textarea
                      rows={3}
                      value={comment}
                      onChange={(e) => setComment(e.target.value)}
                      placeholder="Share how this course helped your learning goals..."
                      className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B7A82]"
                    />
                    <button
                      type="submit"
                      disabled={submittingReview}
                      className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
                    >
                      {submittingReview ? 'Submitting...' : 'Submit Review'}
                    </button>
                  </form>
                )}

                <div className="divide-y divide-slate-100 border border-slate-200 rounded-xl bg-white px-5">
                  {reviews.map((rev) => (
                    <div key={rev.reviewId} className="py-4">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <span className="font-semibold text-[#0F172A]">{rev.studentName}</span>
                        <span className="tabular-nums">
                          {rev.rating}/5 · {formatDate(rev.createdAt)}
                        </span>
                      </div>
                      <p className="mt-2 text-sm text-[#334155] leading-relaxed">{rev.comment}</p>
                    </div>
                  ))}
                  {reviews.length === 0 && (
                    <p className="py-8 text-sm text-slate-500 text-center">
                      No student reviews submitted yet.
                    </p>
                  )}
                </div>
              </div>
            )}

            {/* TAB 3: ANNOUNCEMENTS */}
            {activeTab === 'announcements' && (
              <div className="space-y-4">
                {course.liveClass?.enabled ? (
                  <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <Video className="w-5 h-5 text-[#0B7A82] shrink-0 mt-0.5" />
                      <div>
                        <p className="text-xs font-semibold text-[#0B7A82]">Scheduled Live Class</p>
                        <h3 className="font-display text-base font-bold text-[#0F172A] mt-0.5">
                          {course.liveClass.title}
                        </h3>
                        <p className="text-xs text-slate-600 mt-1 flex items-center gap-1.5 tabular-nums">
                          <Calendar className="w-3.5 h-3.5" />
                          {course.liveClass.scheduledAt
                            ? new Date(course.liveClass.scheduledAt).toLocaleString()
                            : 'TBA'}
                          {course.liveClass.durationMinutes ? ` · ${course.liveClass.durationMinutes} mins` : ''}
                        </p>
                        {course.liveClass.notes && (
                          <p className="text-xs text-slate-500 mt-1.5">{course.liveClass.notes}</p>
                        )}
                      </div>
                    </div>
                    {hasAccess && sanitizeUrl(course.liveClass.meetingUrl) ? (
                      <a
                        href={sanitizeUrl(course.liveClass.meetingUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap shrink-0"
                      >
                        Join Live Session
                      </a>
                    ) : (
                      <span className="text-xs text-slate-500 whitespace-nowrap">Enroll to join session</span>
                    )}
                  </div>
                ) : (
                  <div className="border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                    No instructor announcements or live classes are currently scheduled for this course.
                  </div>
                )}
              </div>
            )}
          </div>

          {/* RIGHT 4-COLUMN SIDEBAR */}
          <aside className="lg:col-span-4 space-y-6">
            {/* Card 1: Course Progress / Enrollment Box */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="p-6">
                {hasAccess ? (
                  <div>
                    <h2 className="font-display text-base font-bold text-[#0F172A]">Course Progress</h2>
                    <div className="mt-3 flex items-center justify-between text-xs text-slate-600 tabular-nums">
                      <span>
                        {completedCount}/{lessons.length}
                      </span>
                      <span>{completionPercent}% Complete</span>
                    </div>
                    <div className="mt-2 h-2 w-full bg-slate-100 rounded-full overflow-hidden">
                      <div
                        className="h-full bg-[#0B7A82] transition-all duration-300"
                        style={{ width: `${completionPercent}%` }}
                      />
                    </div>

                    <button
                      type="button"
                      onClick={() => navigate(`/learn/${course.courseId}`)}
                      className="mt-5 w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] transition-colors"
                    >
                      {completedCount > 0 ? 'Continue Learning' : 'Start Learning'}
                    </button>

                    <button
                      type="button"
                      disabled={issuingCert}
                      onClick={handleCompleteCourseAction}
                      className="mt-2.5 w-full py-2.5 px-4 text-sm font-semibold text-[#0B7A82] border border-[#0B7A82] rounded-lg hover:bg-[#E6F5F6] transition-colors inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
                    >
                      {completionPercent === 100 && lessons.length > 0 && course.certificateEnabled !== false ? (
                        <>
                          <Award className="w-4 h-4" />
                          {issuingCert ? 'Issuing Certificate...' : 'Download Certificate'}
                        </>
                      ) : (
                        'Complete Course'
                      )}
                    </button>
                  </div>
                ) : (
                  <div>
                    <div className="flex items-baseline justify-between gap-2">
                      <span className="font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                        {formatCurrency(course.price)}
                      </span>
                      <span className="text-xs text-slate-500 tabular-nums">
                        {lessons.length} {lessons.length === 1 ? 'lesson' : 'lessons'}
                      </span>
                    </div>

                    {(course.maxStudents || course.enrollmentDeadline) && (
                      <div className="mt-3 text-xs text-slate-500 space-y-1">
                        {course.maxStudents && course.maxStudents > 0 ? (
                          <p className="tabular-nums">Cohort limit: {course.maxStudents} seats</p>
                        ) : null}
                        {course.enrollmentDeadline && (
                          <p className="tabular-nums">Enroll by: {course.enrollmentDeadline}</p>
                        )}
                      </div>
                    )}

                    <button
                      type="button"
                      disabled={enrolling}
                      onClick={handleEnrollClick}
                      className="mt-5 w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 transition-colors"
                    >
                      {enrolling
                        ? 'Enrolling...'
                        : course.price === 0
                        ? 'Enroll Free Now'
                        : `Enroll for ${formatCurrency(course.price)}`}
                    </button>
                  </div>
                )}
              </div>

              {/* Clean Metadata Strip */}
              <div className="px-6 py-4 bg-slate-50/60 border-t border-slate-100 space-y-2.5 text-xs text-[#334155]">
                <div className="flex items-center gap-2.5">
                  <BarChart2 className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{course.level}</span>
                </div>
                <div className="flex items-center gap-2.5 tabular-nums">
                  <BookOpen className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>
                    {lessons.length} {lessons.length === 1 ? 'Lesson' : 'Lessons'} · {sections.length}{' '}
                    {sections.length === 1 ? 'Topic' : 'Topics'}
                  </span>
                </div>
                <div className="flex items-center gap-2.5 tabular-nums">
                  <Clock className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{formatMinutes(course.durationMinutes)} Duration</span>
                </div>
                <div className="flex items-center gap-2.5 tabular-nums">
                  <RefreshCw className="w-4 h-4 text-slate-400 shrink-0" />
                  <span>{formatDate(course.updatedAt)} Last Updated</span>
                </div>
              </div>
            </div>

            {/* Card 2: Instructor & Sidebar Info */}
            <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
              <div>
                <p className="text-xs font-medium text-slate-500">A course by</p>
                <button
                  type="button"
                  onClick={() => navigate(`/instructors/${course.instructorId}`)}
                  className="mt-3 flex items-center gap-3 text-left group w-full"
                >
                  <UserAvatar
                    src={instructorProfile?.photoURL}
                    name={instructorProfile?.fullName || course.instructorName}
                    size="sm"
                  />
                  <div className="min-w-0">
                    <span className="block font-display text-sm font-bold text-[#0F172A] group-hover:text-[#0B7A82] transition-colors truncate">
                      {instructorProfile?.fullName || course.instructorName}
                    </span>
                    {instructorProfile?.headline && (
                      <span className="block text-xs text-slate-500 truncate">
                        {instructorProfile.headline}
                      </span>
                    )}
                  </div>
                </button>
              </div>

              {course.materialsIncluded && course.materialsIncluded.length > 0 && (
                <div className="pt-5 border-t border-slate-100">
                  <h3 className="font-display text-sm font-bold text-[#0F172A]">Material Includes</h3>
                  <ul className="mt-2.5 space-y-2 list-disc list-inside text-xs text-[#334155] leading-relaxed">
                    {course.materialsIncluded.map((mat, idx) => (
                      <li key={idx}>{mat}</li>
                    ))}
                  </ul>
                </div>
              )}

              {course.requirements && course.requirements.length > 0 && (
                <div className="pt-5 border-t border-slate-100">
                  <h3 className="font-display text-sm font-bold text-[#0F172A]">Requirements</h3>
                  <ul className="mt-2.5 space-y-2 list-disc list-inside text-xs text-[#334155] leading-relaxed">
                    {course.requirements.map((req, idx) => (
                      <li key={idx}>{req}</li>
                    ))}
                  </ul>
                </div>
              )}

              {audienceLines.length > 0 && (
                <div className="pt-5 border-t border-slate-100">
                  <h3 className="font-display text-sm font-bold text-[#0F172A]">Audience</h3>
                  <ul className="mt-2.5 space-y-2 list-disc list-inside text-xs text-[#334155] leading-relaxed">
                    {audienceLines.map((aud, idx) => (
                      <li key={idx}>{aud}</li>
                    ))}
                  </ul>
                </div>
              )}

              {hasAccess && course.courseAttachments && course.courseAttachments.length > 0 && (
                <div className="pt-5 border-t border-slate-100">
                  <h3 className="font-display text-sm font-bold text-[#0F172A]">Course Attachments</h3>
                  <div className="mt-2.5 space-y-2">
                    {course.courseAttachments.map((att) => (
                      <a
                        key={att.id}
                        href={sanitizeUrl(att.url) || '#'}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center justify-between p-2.5 rounded-lg border border-slate-200 hover:border-[#0B7A82] text-xs text-[#0F172A] transition-colors"
                      >
                        <span className="inline-flex items-center gap-2 truncate">
                          <FileText className="w-3.5 h-3.5 text-[#0B7A82] shrink-0" />
                          <span className="truncate">{att.name}</span>
                        </span>
                        <Download className="w-3.5 h-3.5 text-[#0B7A82] shrink-0" />
                      </a>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </aside>
        </div>
      </div>

      {/* Paid Checkout Modal */}
      {showCheckout && course && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-lg w-full p-6">
            <h3 className="font-display text-xl font-bold text-[#0F172A]">Complete Course Enrollment</h3>
            <p className="mt-1 text-sm text-[#334155]">
              {course.title} ·{' '}
              <span className="font-semibold text-[#0F172A] tabular-nums">
                {formatCurrency(course.price)}
              </span>
            </p>

            <form onSubmit={handleSubmitPayment} className="mt-5 space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#0F172A] mb-2">
                  Select Manual Payment Method
                </label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                  {[
                    { id: 'evc_plus' as const, label: 'EVC Plus (Hormuud)' },
                    { id: 'zaad' as const, label: 'Zaad (Telesom)' },
                    { id: 'sahal' as const, label: 'Sahal (Golis)' },
                  ].map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setPaymentProvider(opt.id)}
                      className={`px-3 py-2 text-left text-xs font-medium rounded-lg border transition-colors ${
                        paymentProvider === opt.id
                          ? 'border-[#0B7A82] bg-[#E6F5F6] text-[#0F172A]'
                          : 'border-slate-200 text-[#334155] hover:border-slate-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
                <p className="mt-2 text-[11px] text-slate-500">
                  Card (Stripe) and PayPal automated checkout are disabled until full gateway & webhook verification is enabled.
                </p>
              </div>

              <div className="p-3.5 rounded-lg bg-[#F8FAFC] border border-slate-200 text-xs text-[#334155] space-y-1">
                <p className="font-semibold text-[#0F172A]">Manual Verification Required (Pending Verification)</p>
                <p>
                  Send {formatCurrency(course.price)} via{' '}
                  {paymentProvider.replace('_', ' ').toUpperCase()} and submit your SMS transaction
                  reference below. Your request stays <span className="font-mono font-semibold">pending_verification</span> until an administrator confirms payment and activates enrollment.
                </p>
              </div>

              <div>
                <label htmlFor="tx-ref" className="block text-xs font-semibold text-[#0F172A] mb-1.5">
                  Transaction Reference / Confirmation ID
                </label>
                <input
                  id="tx-ref"
                  type="text"
                  required
                  value={transactionRef}
                  onChange={(e) => setTransactionRef(e.target.value)}
                  placeholder="e.g. TXN-8849201"
                  className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
                />
              </div>

              <div className="flex items-center justify-end gap-3 pt-3 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setShowCheckout(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={submittingPayment}
                  className="px-5 py-2 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
                >
                  {submittingPayment ? 'Submitting...' : 'Submit Payment Reference'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
      {certPreviewModal?.cert && (
        <Suspense fallback={null}>
          <CertificatePreviewModal
            cert={certPreviewModal.cert}
            studentEmail={firebaseUser?.email || profile?.email}
            initialEmailStatus={certPreviewModal.emailStatus || null}
            onClose={() => setCertPreviewModal(null)}
            onNavigateVerify={(code) => navigate(`/verify/${code}`)}
          />
        </Suspense>
      )}
    </main>
  );
}
