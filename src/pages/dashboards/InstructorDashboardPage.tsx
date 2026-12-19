import React, { Suspense, lazy, useEffect, useState } from 'react';
import { BookPlus, ClipboardCheck, Download, Layers, LogOut, Plus, Settings, Users } from 'lucide-react';
import { useToast } from '../../components/ui/Toast';

const CourseBuilderWorkspace = lazy(() =>
  import('../../components/builder/CourseBuilderWorkspace').then((m) => ({
    default: m.CourseBuilderWorkspace,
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
import { formatCurrency } from '../../lib/utils/format';
import {
  downloadSubmissionFile,
  gradeSubmission,
  listCourseAssignments,
  listCourseEnrollments,
  listCourseLessons,
  listCourseQuizzes,
  listCourseResources,
  listCourseSections,
  listCourseSubmissions,
  listInstructorCourses,
} from '../../services/lmsService';
import type {
  Assignment,
  Category,
  Course,
  CourseSection,
  Enrollment,
  LessonMeta,
  LessonResource,
  Quiz,
  Submission,
} from '../../types/lms';

type InstructorTab = 'courses' | 'builder' | 'submissions' | 'analytics' | 'profile';

export function InstructorDashboardPage({
  categories,
  onCatalogChanged,
}: {
  categories: Category[];
  onCatalogChanged: () => void;
}) {
  const { firebaseUser, profile, authReady, hasInstructorClaim, refreshUserSession, logout } = useAuth();
  const { search, navigate } = useRouter();
  const { notify } = useToast();

  const [tab, setTab] = useState<InstructorTab>(() =>
    new URLSearchParams(search).get('tab') === 'profile' ? 'profile' : 'courses'
  );
  const [myCourses, setMyCourses] = useState<Course[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshingClaim, setRefreshingClaim] = useState(false);

  useEffect(() => {
    if (new URLSearchParams(search).get('tab') === 'profile') {
      setTab('profile');
    }
  }, [search]);

  const [sections, setSections] = useState<CourseSection[]>([]);
  const [lessons, setLessons] = useState<LessonMeta[]>([]);
  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [resources, setResources] = useState<LessonResource[]>([]);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [gradingMap, setGradingMap] = useState<Record<string, { grade: number; feedback: string }>>({});

  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser || !profile || !auth.currentUser) {
      setLoading(false);
      return;
    }
    if (profile.role !== 'instructor' && profile.role !== 'admin') {
      setLoading(false);
      return;
    }
    let active = true;
    async function load() {
      setLoading(true);
      try {
        const list = await listInstructorCourses(firebaseUser!.uid);
        if (!active || !auth.currentUser) return;
        setMyCourses(list);
        if (list.length > 0 && !selectedCourseId) {
          setSelectedCourseId(list[0].courseId);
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
  }, [authReady, firebaseUser, profile, notify, selectedCourseId]);

  const loadCourseDetails = async (cid: string) => {
    try {
      const [secs, les, qzs, asgs, res, subs, enrs] = await Promise.all([
        listCourseSections(cid),
        listCourseLessons(cid),
        listCourseQuizzes(cid),
        listCourseAssignments(cid),
        listCourseResources(cid),
        listCourseSubmissions(cid, firebaseUser?.uid),
        listCourseEnrollments(cid, firebaseUser?.uid),
      ]);
      setSections(secs);
      setLessons(les);
      setQuizzes(qzs);
      setAssignments(asgs);
      setResources(res);
      setSubmissions(subs);
      setEnrollments(enrs);
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  useEffect(() => {
    if (!selectedCourseId) return;
    loadCourseDetails(selectedCourseId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedCourseId]);

  if (!firebaseUser || !profile) return null;

  if (profile.role !== 'instructor' && profile.role !== 'admin') {
    return (
      <main className="py-16 max-w-xl mx-auto px-4 text-center">
        <h1 className="font-display text-2xl font-bold text-[#0F172A]">Instructor Approval Required</h1>
        <p className="mt-2 text-sm text-[#334155]">
          Only administrator-approved instructors can access the Course Builder Studio.
        </p>
        <button
          type="button"
          onClick={() => navigate('/register-instructor')}
          className="mt-5 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg"
        >
          Apply to Teach
        </button>
      </main>
    );
  }

  const startNewCourse = () => {
    setSelectedCourseId(null);
    setSections([]);
    setLessons([]);
    setQuizzes([]);
    setAssignments([]);
    setResources([]);
    setTab('builder');
  };

  const selectedCourse = myCourses.find((c) => c.courseId === selectedCourseId) || null;

  return (
    <main className="bg-[#F8FAFC] min-h-[82vh] py-8">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <aside className="lg:col-span-3 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-3">
              <UserAvatar src={profile.photoURL} name={profile.fullName} size="md" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#0B7A82] uppercase">Instructor Studio</p>
                <h1 className="font-display text-base font-bold text-[#0F172A] truncate">
                  {profile.fullName}
                </h1>
                <p className="text-xs text-slate-500 truncate">{profile.headline || profile.email}</p>
              </div>
            </div>

            <button
              type="button"
              onClick={startNewCourse}
              className="mt-4 w-full py-2.5 px-4 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] inline-flex items-center justify-center gap-1.5"
            >
              <Plus className="w-4 h-4" />
              New Course
            </button>

            <nav className="mt-5 space-y-1">
              {[
                { id: 'courses' as const, label: `My Courses (${myCourses.length})`, icon: Layers },
                { id: 'builder' as const, label: 'Course Builder', icon: BookPlus },
                { id: 'submissions' as const, label: `Submissions (${submissions.length})`, icon: ClipboardCheck },
                { id: 'analytics' as const, label: 'Students & Analytics', icon: Users },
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
                        ? 'bg-[#0F172A] text-white'
                        : 'text-[#334155] hover:bg-slate-50'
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
              onClick={() => navigate('/student')}
              className="mt-5 w-full text-left px-3 py-2 text-xs font-semibold text-[#0B7A82] hover:underline"
            >
              Switch to Student View
            </button>
            <button
              type="button"
              onClick={async () => {
                await logout();
                navigate('/');
              }}
              className="mt-2 w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-600 hover:text-red-700"
            >
              <LogOut className="w-4 h-4" />
              Sign Out
            </button>
          </div>
        </aside>

        <section className="lg:col-span-9 space-y-6">
          {!hasInstructorClaim && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <p className="text-sm font-bold text-amber-950">
                  Instructor Session Claim Required for Quiz Authoring
                </p>
                <p className="mt-1 text-xs text-amber-900">
                  Your Firestore profile has instructor access, but your Firebase Auth token does not yet include the{' '}
                  <span className="font-mono font-semibold">instructor</span> custom claim needed to seal quiz answer keys on the server. Click Refresh Session after an admin grants/migrates your claim.
                </p>
              </div>
              <button
                type="button"
                disabled={refreshingClaim}
                onClick={async () => {
                  setRefreshingClaim(true);
                  try {
                    await refreshUserSession();
                    notify('Session token refreshed.');
                  } catch (err) {
                    notify(parseFriendlyError(err), 'error');
                  } finally {
                    setRefreshingClaim(false);
                  }
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 shrink-0"
              >
                {refreshingClaim ? 'Refreshing...' : 'Refresh Session'}
              </button>
            </div>
          )}
          {loading ? (
            <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ) : (
            <>
              {tab === 'courses' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Total Courses</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                        {myCourses.length}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Published</p>
                      <p className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
                        {myCourses.filter((c) => c.status === 'published').length}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Pending Review</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#F59E0B] tabular-nums">
                        {myCourses.filter((c) => c.status === 'pending_review').length}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Enrolled (Selected)</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0B7A82] tabular-nums">
                        {enrollments.length}
                      </p>
                    </div>
                  </div>

                  <div className="bg-white border border-slate-200 rounded-xl p-6">
                    <h2 className="font-display text-lg font-bold text-[#0F172A] mb-4">Your Courses</h2>
                    {myCourses.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        Click New Course to create your first Waxbaro course.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {myCourses.map((c) => (
                          <div
                            key={c.courseId}
                            className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div>
                              <p className="font-display font-semibold text-[#0F172A]">{c.title}</p>
                              <p className="text-xs text-slate-500 mt-0.5">
                                Status:{' '}
                                <span className="font-mono uppercase text-[#0B7A82]">{c.status}</span> ·{' '}
                                {formatCurrency(c.price)}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedCourseId(c.courseId);
                                  setTab('builder');
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50"
                              >
                                Open Course Builder
                              </button>
                              <button
                                type="button"
                                onClick={() => navigate(`/courses/${c.courseId}`)}
                                className="px-3 py-1.5 text-xs font-semibold text-[#0B7A82] hover:underline"
                              >
                                Preview Page
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'builder' && (
                <div className="space-y-4">
                  {myCourses.length > 0 && (
                    <div className="bg-white border border-slate-200 rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs">
                        <span className="font-semibold text-[#0F172A]">Editing Course:</span>
                        <select
                          aria-label="Select course to edit"
                          value={selectedCourseId || ''}
                          onChange={(e) => {
                            if (e.target.value) setSelectedCourseId(e.target.value);
                            else startNewCourse();
                          }}
                          className="h-8 px-2.5 text-xs border border-slate-300 rounded-lg bg-white"
                        >
                          <option value="">+ Create New Course</option>
                          {myCourses.map((c) => (
                            <option key={c.courseId} value={c.courseId}>
                              {c.title} ({c.status})
                            </option>
                          ))}
                        </select>
                      </div>
                      {selectedCourse && (
                        <span className="font-mono text-[11px] text-slate-500">
                          ID: {selectedCourse.courseId}
                        </span>
                      )}
                    </div>
                  )}

                  <Suspense
                    fallback={
                      <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                        Loading course builder...
                      </div>
                    }
                  >
                    <CourseBuilderWorkspace
                      profile={profile}
                      categories={categories}
                      onCatalogChanged={onCatalogChanged}
                      instructorCourses={myCourses}
                      selectedCourse={selectedCourse}
                      sections={sections}
                      lessons={lessons}
                      quizzes={quizzes}
                      assignments={assignments}
                      resources={resources}
                      onCourseSaved={async (savedCourseId) => {
                        const updated = await listInstructorCourses(firebaseUser.uid);
                        setMyCourses(updated);
                        setSelectedCourseId(savedCourseId);
                        await loadCourseDetails(savedCourseId);
                      }}
                      onRefreshCurriculum={loadCourseDetails}
                    />
                  </Suspense>
                </div>
              )}

              {tab === 'submissions' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">
                    Student Assignment Submissions
                  </h2>
                  {submissions.length === 0 ? (
                    <p className="text-sm text-slate-500">No submissions yet for the selected course.</p>
                  ) : (
                    <div className="space-y-4">
                      {submissions.map((sub) => {
                        const draft = gradingMap[sub.submissionId] || {
                          grade: sub.grade ?? 90,
                          feedback: sub.feedback ?? '',
                        };
                        return (
                          <div
                            key={sub.submissionId}
                            className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-3"
                          >
                            <div className="flex items-center justify-between text-sm">
                              <span className="font-semibold text-[#0F172A]">{sub.studentName}</span>
                              <span className="font-mono text-xs uppercase text-[#0B7A82]">{sub.status}</span>
                            </div>
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <p className="text-xs text-slate-600 break-all">Submission: {sub.filePath}</p>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await downloadSubmissionFile(sub.submissionId, sub.filePath);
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
                            {sub.notes && <p className="text-xs text-slate-600">Notes: {sub.notes}</p>}
                            <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-2">
                              <input
                                type="number"
                                min={0}
                                max={100}
                                value={draft.grade}
                                onChange={(e) =>
                                  setGradingMap((prev) => ({
                                    ...prev,
                                    [sub.submissionId]: { ...draft, grade: Number(e.target.value) },
                                  }))
                                }
                                className="sm:col-span-2 h-9 px-2.5 text-sm border border-slate-300 rounded-lg bg-white tabular-nums"
                              />
                              <input
                                type="text"
                                placeholder="Grading feedback..."
                                value={draft.feedback}
                                onChange={(e) =>
                                  setGradingMap((prev) => ({
                                    ...prev,
                                    [sub.submissionId]: { ...draft, feedback: e.target.value },
                                  }))
                                }
                                className="sm:col-span-7 h-9 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                              />
                              <button
                                type="button"
                                onClick={async () => {
                                  await gradeSubmission(sub, draft.grade, draft.feedback);
                                  if (selectedCourseId) await loadCourseDetails(selectedCourseId);
                                  notify('Grade saved and student notified.');
                                }}
                                className="sm:col-span-3 h-9 px-3 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg"
                              >
                                Save Grade
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === 'analytics' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">
                    Course Enrollments &amp; Revenue
                  </h2>
                  {selectedCourseId ? (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                        <div className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                          <p className="text-xs text-slate-500">Total Enrolled Students</p>
                          <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                            {enrollments.length}
                          </p>
                        </div>
                        <div className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                          <p className="text-xs text-slate-500">Completions</p>
                          <p className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
                            {enrollments.filter((e) => e.status === 'completed').length}
                          </p>
                        </div>
                        <div className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                          <p className="text-xs text-slate-500">Gross Course Revenue</p>
                          <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                            {formatCurrency(
                              enrollments.length *
                                (myCourses.find((c) => c.courseId === selectedCourseId)?.price || 0)
                            )}
                          </p>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm text-slate-500">Select a course first.</p>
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
                  <ProfileEditorCard
                    onSaved={async () => {
                      const updated = await listInstructorCourses(firebaseUser.uid);
                      setMyCourses(updated);
                      onCatalogChanged();
                    }}
                  />
                </Suspense>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
