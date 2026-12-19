import React, { Suspense, lazy, useEffect, useState } from 'react';
import { Award, Bell, Bookmark, BookOpen, CheckCircle2, ClipboardList, LogOut, Mail, RefreshCw, Settings } from 'lucide-react';
import { CourseCard } from '../../components/courses/CourseCard';
import { useToast } from '../../components/ui/Toast';

const CertificatePreviewModal = lazy(() =>
  import('../../components/courses/CertificatePreviewModal').then((m) => ({
    default: m.CertificatePreviewModal,
  }))
);
const ProfileEditorCard = lazy(() =>
  import('../../components/profile/ProfileEditorCard').then((m) => ({
    default: m.ProfileEditorCard,
  }))
);
import { UserAvatar } from '../../components/ui/UserAvatar';
import { useAuth } from '../../hooks/useAuth';
import { useRouter } from '../../hooks/useRouter';
import { auth } from '../../lib/firebase/config';
import { parseFriendlyError } from '../../lib/firebase/errors';
import { generateCertificatePdf } from '../../lib/utils/certificatePdf';
import { formatCurrency, formatDate } from '../../lib/utils/format';
import {
  listStudentCertificates,
  listStudentEnrollments,
  listStudentLessonProgress,
  listStudentPayments,
  listStudentQuizAttempts,
  listStudentSubmissions,
  listWishlist,
  markNotificationRead,
  toggleWishlist,
  getUserNotifications,
} from '../../services/lmsService';
import type {
  AppNotification,
  Category,
  Certificate,
  Course,
  Enrollment,
  LessonProgress,
  Payment,
  QuizAttempt,
  Submission,
  WishlistItem,
} from '../../types/lms';

interface StudentDashboardPageProps {
  courses: Course[];
  categories: Category[];
}

type StudentTab = 'overview' | 'courses' | 'assessments' | 'certificates' | 'wishlist' | 'notifications' | 'profile';

export function StudentDashboardPage({ courses, categories }: StudentDashboardPageProps) {
  const { firebaseUser, profile, authReady, isEmailVerified, logout, resendVerificationEmail, refreshUserSession } = useAuth();
  const { search, navigate } = useRouter();
  const { notify } = useToast();

  const [tab, setTab] = useState<StudentTab>(() =>
    new URLSearchParams(search).get('tab') === 'profile' ? 'profile' : 'overview'
  );
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [progress, setProgress] = useState<LessonProgress[]>([]);
  const [attempts, setAttempts] = useState<QuizAttempt[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [wishlist, setWishlist] = useState<WishlistItem[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [notifications, setNotifications] = useState<AppNotification[]>([]);
  const [loading, setLoading] = useState(true);
  const [previewCert, setPreviewCert] = useState<Certificate | null>(null);

  useEffect(() => {
    if (new URLSearchParams(search).get('tab') === 'profile') {
      setTab('profile');
    }
  }, [search]);

  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser || !auth.currentUser || auth.currentUser.uid !== firebaseUser.uid) {
      navigate('/login');
      return;
    }
    if (!profile) {
      return;
    }

    let active = true;
    async function load() {
      setLoading(true);
      try {
        const uid = firebaseUser!.uid;
        const [enr, prog, qAtt, subs, certs, wish, pays, notifs] = await Promise.all([
          listStudentEnrollments(uid),
          listStudentLessonProgress(uid),
          listStudentQuizAttempts(uid),
          listStudentSubmissions(uid),
          listStudentCertificates(uid),
          listWishlist(uid),
          listStudentPayments(uid),
          getUserNotifications(uid),
        ]);
        if (!active || !auth.currentUser) return;
        setEnrollments(enr);
        setProgress(prog);
        setAttempts(qAtt);
        setSubmissions(subs);
        setCertificates(certs);
        setWishlist(wish);
        setPayments(pays);
        setNotifications(notifs);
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
  }, [authReady, firebaseUser, profile, navigate, notify]);

  const courseMap = new Map(courses.map((c) => [c.courseId, c]));
  const categoryMap = new Map(categories.map((c) => [c.categoryId, c]));
  const inProgressCount = enrollments.filter((e) => e.status === 'active').length;
  const completedCount = enrollments.filter((e) => e.status === 'completed').length;
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  if (!firebaseUser || !profile) return null;

  return (
    <main className="bg-[#F8FAFC] min-h-[82vh] py-8">
      <div className="max-w-[1280px] mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Sidebar */}
        <aside className="lg:col-span-3 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-3">
              <UserAvatar src={profile.photoURL} name={profile.fullName} size="md" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#0B7A82] uppercase tracking-wider">
                  {profile.role} Workspace
                </p>
                <h1 className="font-display text-base font-bold text-[#0F172A] truncate">
                  {profile.fullName}
                </h1>
                <p className="text-xs text-slate-500 truncate">{profile.email}</p>
              </div>
            </div>

            {(profile.role === 'instructor' || profile.role === 'admin') && (
              <div className="mt-4 pt-3 border-t border-slate-100 flex flex-wrap gap-2">
                {profile.role === 'instructor' && (
                  <button
                    type="button"
                    onClick={() => navigate('/instructor')}
                    className="px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-[#E6F5F6] rounded-lg"
                  >
                    Instructor Studio
                  </button>
                )}
                {profile.role === 'admin' && (
                  <button
                    type="button"
                    onClick={() => navigate('/admin')}
                    className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg"
                  >
                    Admin Console
                  </button>
                )}
              </div>
            )}

            <nav className="mt-5 space-y-1">
              {[
                { id: 'overview' as const, label: 'Overview', icon: BookOpen },
                { id: 'courses' as const, label: `My Courses (${enrollments.length})`, icon: CheckCircle2 },
                { id: 'assessments' as const, label: 'Quizzes & Grades', icon: ClipboardList },
                { id: 'certificates' as const, label: `Certificates (${certificates.length})`, icon: Award },
                { id: 'wishlist' as const, label: `Wishlist (${wishlist.length})`, icon: Bookmark },
                { id: 'notifications' as const, label: `Notifications (${unreadCount})`, icon: Bell },
                { id: 'profile' as const, label: 'Profile Settings', icon: Settings },
              ].map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors ${
                      tab === item.id
                        ? 'bg-[#0B7A82] text-white'
                        : 'text-[#334155] hover:bg-slate-50 hover:text-[#0F172A]'
                    }`}
                  >
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>

            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
              className="mt-6 w-full flex items-center gap-2 px-3 py-2 text-sm font-medium text-slate-600 hover:text-red-700 border-t border-slate-100 pt-4"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </aside>

        {/* Main Content */}
        <section className="lg:col-span-9 space-y-6">
          {!isEmailVerified && (
            <div className="p-4 bg-amber-50 border border-amber-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 text-sm text-amber-950">
                <Mail className="w-4 h-4 shrink-0" />
                <span>Verify your email address to enroll in courses, submit assignments, and save progress.</span>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={async () => {
                    await resendVerificationEmail();
                    notify('Verification email sent.');
                  }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0F172A] rounded-lg"
                >
                  Resend Email
                </button>
                <button
                  type="button"
                  onClick={refreshUserSession}
                  className="px-3 py-1.5 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg inline-flex items-center gap-1"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  Refresh
                </button>
              </div>
            </div>
          )}

          {loading ? (
            <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ) : (
            <>
              {tab === 'overview' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Total Enrolled</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                        {enrollments.length}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">In Progress</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0B7A82] tabular-nums">
                        {inProgressCount}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Completed</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                        {completedCount}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Certificates</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#F59E0B] tabular-nums">
                        {certificates.length}
                      </p>
                    </div>
                  </div>

                  {/* Continue Learning */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <div className="flex items-center justify-between mb-4">
                      <h2 className="font-display text-lg font-bold text-[#0F172A]">Continue Learning</h2>
                      <button
                        type="button"
                        onClick={() => navigate('/courses')}
                        className="text-xs font-semibold text-[#0B7A82] hover:underline"
                      >
                        Browse Catalog
                      </button>
                    </div>

                    {enrollments.length === 0 ? (
                      <div className="py-8 text-center">
                        <p className="text-sm text-slate-600">You have not enrolled in any courses yet.</p>
                        <button
                          type="button"
                          onClick={() => navigate('/courses')}
                          className="mt-4 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg"
                        >
                          Explore Courses
                        </button>
                      </div>
                    ) : (
                      <div className="space-y-3">
                        {enrollments.map((enr) => {
                          const c = courseMap.get(enr.courseId);
                          const completedLessons = progress.filter(
                            (p) => p.courseId === enr.courseId && p.completed
                          ).length;
                          return (
                            <div
                              key={enr.enrollmentId}
                              className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                            >
                              <div>
                                <p className="font-display text-base font-semibold text-[#0F172A]">
                                  {c?.title || enr.courseId}
                                </p>
                                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                  Status: {enr.status} · {completedLessons} lessons completed · Enrolled{' '}
                                  {formatDate(enr.enrolledAt)}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => navigate(`/learn/${enr.courseId}`)}
                                className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap"
                              >
                                Resume Course
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Pending Payments */}
                  {payments.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-xl p-6">
                      <h2 className="font-display text-lg font-bold text-[#0F172A] mb-3">
                        Payment Transactions
                      </h2>
                      <div className="divide-y divide-slate-100 text-sm">
                        {payments.map((p) => (
                          <div key={p.paymentId} className="py-3 flex items-center justify-between gap-4">
                            <div>
                              <p className="font-medium text-[#0F172A]">
                                {courseMap.get(p.courseId)?.title || p.courseId}
                              </p>
                              <p className="text-xs text-slate-500 font-mono">
                                {p.provider.toUpperCase()} · Ref: {p.transactionId}
                              </p>
                            </div>
                            <div className="text-right">
                              <p className="font-semibold text-[#0F172A] tabular-nums">
                                {formatCurrency(p.amount)}
                              </p>
                              <p className="text-xs font-mono uppercase text-[#0B7A82]">{p.status}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {tab === 'courses' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-xl font-bold text-[#0F172A] mb-4">Enrolled Courses</h2>
                  {enrollments.length === 0 ? (
                    <p className="text-sm text-slate-600">No active course enrollments.</p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {enrollments.map((enr) => {
                        const c = courseMap.get(enr.courseId);
                        if (!c) return null;
                        return (
                          <CourseCard
                            key={enr.enrollmentId}
                            course={c}
                            category={categoryMap.get(c.categoryId)}
                            onOpen={(id) => navigate(`/learn/${id}`)}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === 'assessments' && (
                <div className="space-y-6">
                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <h2 className="font-display text-lg font-bold text-[#0F172A] mb-4">Quiz Results</h2>
                    {attempts.length === 0 ? (
                      <p className="text-sm text-slate-500">No quiz attempts recorded yet.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-sm">
                        {attempts.map((a) => (
                          <div key={a.attemptId} className="py-3 flex items-center justify-between">
                            <div>
                              <p className="font-medium text-[#0F172A]">
                                {courseMap.get(a.courseId)?.title || a.courseId}
                              </p>
                              <p className="text-xs text-slate-500">{formatDate(a.submittedAt)}</p>
                            </div>
                            <span className="font-mono text-xs font-semibold tabular-nums text-[#0F172A]">
                              {a.score}% ({a.status.toUpperCase()})
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <h2 className="font-display text-lg font-bold text-[#0F172A] mb-4">
                      Assignment Submissions &amp; Grades
                    </h2>
                    {submissions.length === 0 ? (
                      <p className="text-sm text-slate-500">No assignment submissions yet.</p>
                    ) : (
                      <div className="divide-y divide-slate-100 text-sm">
                        {submissions.map((s) => (
                          <div key={s.submissionId} className="py-3 space-y-1">
                            <div className="flex items-center justify-between">
                              <span className="font-medium text-[#0F172A]">
                                {courseMap.get(s.courseId)?.title || s.courseId}
                              </span>
                              <span className="font-mono text-xs font-semibold text-[#0B7A82] tabular-nums">
                                {s.status === 'graded' ? `${s.grade}/100` : 'SUBMITTED'}
                              </span>
                            </div>
                            {s.feedback && <p className="text-xs text-slate-600">Feedback: {s.feedback}</p>}
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'certificates' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-xl font-bold text-[#0F172A] mb-4">My Certificates</h2>
                  {certificates.length === 0 ? (
                    <p className="text-sm text-slate-600">
                      Complete 100% of lessons in an enrolled course to unlock your downloadable PDF certificate.
                    </p>
                  ) : (
                    <div className="space-y-4">
                      {certificates.map((cert) => (
                        <div
                          key={cert.certificateId}
                          className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                        >
                          <div>
                            <p className="font-display text-base font-bold text-[#0F172A]">
                              {cert.courseTitle}
                            </p>
                            <p className="text-xs text-slate-500 font-mono mt-1">
                              {cert.certificateNumber} · Code: {cert.verificationCode}
                            </p>
                          </div>
                          <div className="flex flex-wrap items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setPreviewCert(cert)}
                              className="px-3 py-2 text-xs font-semibold text-[#0B7A82] border border-[#0B7A82] rounded-lg bg-white hover:bg-[#E6F5F6]"
                            >
                              Preview &amp; Email
                            </button>
                            <button
                              type="button"
                              onClick={() => navigate(`/verify/${cert.verificationCode}`)}
                              className="px-3 py-2 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg bg-white"
                            >
                              Verify Page
                            </button>
                            <button
                              type="button"
                              onClick={() => generateCertificatePdf(cert)}
                              className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg"
                            >
                              Download PDF
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'wishlist' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-xl font-bold text-[#0F172A] mb-4">Saved Wishlist</h2>
                  {wishlist.length === 0 ? (
                    <p className="text-sm text-slate-600">Your wishlist is empty.</p>
                  ) : (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
                      {wishlist.map((w) => {
                        const c = courseMap.get(w.courseId);
                        if (!c) return null;
                        return (
                          <CourseCard
                            key={w.wishlistId}
                            course={c}
                            category={categoryMap.get(c.categoryId)}
                            onOpen={(id) => navigate(`/courses/${id}`)}
                            isWishlisted
                            onToggleWishlist={async (cid) => {
                              await toggleWishlist(firebaseUser.uid, cid, true);
                              setWishlist((prev) => prev.filter((item) => item.courseId !== cid));
                            }}
                          />
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === 'notifications' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-xl font-bold text-[#0F172A] mb-4">Notifications</h2>
                  {notifications.length === 0 ? (
                    <p className="text-sm text-slate-500">No notifications yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {notifications.map((n) => (
                        <div key={n.notificationId} className="py-3.5 flex items-start justify-between gap-4">
                          <div>
                            <p className={`text-sm ${n.isRead ? 'text-[#334155]' : 'font-semibold text-[#0F172A]'}`}>
                              {n.title}
                            </p>
                            <p className="text-xs text-slate-600 mt-0.5">{n.message}</p>
                            <p className="text-[11px] text-slate-400 mt-1">{formatDate(n.createdAt)}</p>
                          </div>
                          {!n.isRead && (
                            <button
                              type="button"
                              onClick={async () => {
                                await markNotificationRead(n.notificationId);
                                setNotifications((prev) =>
                                  prev.map((item) =>
                                    item.notificationId === n.notificationId
                                      ? { ...item, isRead: true }
                                      : item
                                  )
                                );
                              }}
                              className="text-xs font-semibold text-[#0B7A82] hover:underline shrink-0"
                            >
                              Mark Read
                            </button>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'profile' && (
                <Suspense
                  fallback={
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      Loading profile settings...
                    </div>
                  }
                >
                  <ProfileEditorCard />
                </Suspense>
              )}
            </>
          )}
        </section>
      </div>

      {previewCert && (
        <Suspense fallback={null}>
          <CertificatePreviewModal
            cert={previewCert}
            studentEmail={firebaseUser?.email || profile?.email}
            onClose={() => setPreviewCert(null)}
            onNavigateVerify={(code) => navigate(`/verify/${code}`)}
          />
        </Suspense>
      )}
    </main>
  );
}
