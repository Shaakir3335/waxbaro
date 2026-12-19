import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import { CourseCard } from '../components/courses/CourseCard';
import { UserAvatar } from '../components/ui/UserAvatar';
import {
  CardGridSkeleton,
  EmptyState,
  InstructorCard,
  PageHeader,
} from '../components/ui/WebsiteBlocks';
import { useRouter } from '../hooks/useRouter';
import { formatDate } from '../lib/utils/format';
import { usePageMeta } from '../lib/utils/seo';
import { listReviewsForCourses } from '../services/lmsService';
import type { Category, Course, PublicProfile, Review } from '../types/lms';

interface InstructorsPageProps {
  instructors: PublicProfile[];
  courses: Course[];
  categories: Category[];
  loading?: boolean;
  selectedInstructorId?: string;
  wishlistIds: Set<string>;
  onToggleWishlist?: (courseId: string) => void;
}

export function InstructorsPage({
  instructors,
  courses,
  categories,
  loading = false,
  selectedInstructorId,
  wishlistIds,
  onToggleWishlist,
}: InstructorsPageProps) {
  const { navigate } = useRouter();
  const [searchQuery, setSearchQuery] = useState('');
  const [instructorReviews, setInstructorReviews] = useState<Review[]>([]);
  const [loadingReviews, setLoadingReviews] = useState(false);

  const categoryMap = new Map(categories.map((c) => [c.categoryId, c]));
  const selectedInstructor = selectedInstructorId
    ? instructors.find((i) => i.uid === selectedInstructorId)
    : undefined;

  const instructorCourses = useMemo(
    () =>
      selectedInstructorId
        ? courses.filter((c) => c.instructorId === selectedInstructorId)
        : [],
    [courses, selectedInstructorId]
  );

  usePageMeta(
    selectedInstructor
      ? {
          title: `${selectedInstructor.fullName} — Waxbaro Instructor`,
          description:
            selectedInstructor.headline ||
            `View courses, qualifications, and student reviews for ${selectedInstructor.fullName} on Waxbaro.`,
          path: `/instructors/${selectedInstructor.uid}`,
          ogType: 'profile',
          structuredData: {
            '@context': 'https://schema.org',
            '@type': 'Person',
            name: selectedInstructor.fullName,
            jobTitle: selectedInstructor.headline || 'Instructor',
            description: selectedInstructor.biography || '',
          },
        }
      : {
          title: 'Instructors — Learn from Experienced Educators | Waxbaro',
          description:
            'Meet the vetted educators and practitioners teaching online courses across technology, design, data, and business on Waxbaro.',
          path: '/instructors',
        }
  );

  useEffect(() => {
    if (!selectedInstructorId || instructorCourses.length === 0) {
      setInstructorReviews([]);
      return;
    }
    let active = true;
    setLoadingReviews(true);
    listReviewsForCourses(instructorCourses.map((c) => c.courseId))
      .then((revs) => {
        if (active) setInstructorReviews(revs);
      })
      .finally(() => {
        if (active) setLoadingReviews(false);
      });
    return () => {
      active = false;
    };
  }, [selectedInstructorId, instructorCourses]);

  const filteredInstructors = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return instructors;
    return instructors.filter((inst) =>
      [inst.fullName, inst.headline, inst.expertise, inst.biography]
        .filter(Boolean)
        .some((field) => field!.toLowerCase().includes(q))
    );
  }, [instructors, searchQuery]);

  if (selectedInstructorId) {
    const courseTitleMap = new Map(instructorCourses.map((c) => [c.courseId, c.title]));
    return (
      <main className="bg-[#F8FAFC] min-h-[75vh]">
        <PageHeader
          kicker="Instructor Profile"
          title={selectedInstructor ? selectedInstructor.fullName : 'Instructor Not Found'}
          subtitle={
            selectedInstructor?.headline ||
            'Verified subject-matter educator publishing courses on Waxbaro.'
          }
          breadcrumbs={[
            { label: 'Home', path: '/' },
            { label: 'Instructors', path: '/instructors' },
            { label: selectedInstructor?.fullName || 'Profile' },
          ]}
          onNavigate={navigate}
          action={
            <button
              type="button"
              onClick={() => navigate('/instructors')}
              className="px-4 py-2 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              All Instructors
            </button>
          }
        />

        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12">
          {!selectedInstructor ? (
            <EmptyState
              title="Instructor profile not found"
              description="This instructor profile may still be pending review or is unavailable."
              actionLabel="Browse Instructors"
              onAction={() => navigate('/instructors')}
            />
          ) : (
            <div className="space-y-12">
              {/* Public Profile Overview (No Private PII) */}
              <div className="bg-white border border-slate-200 rounded-xl p-6 sm:p-8 grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
                <div className="lg:col-span-8 flex flex-col sm:flex-row gap-6 items-start">
                  <UserAvatar
                    src={selectedInstructor.photoURL}
                    name={selectedInstructor.fullName}
                    size="xl"
                    rounded="xl"
                    className="w-28 h-28"
                  />
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 tabular-nums">
                      <span className="font-medium text-[#0B7A82]">Approved Instructor</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {instructorCourses.length}{' '}
                        {instructorCourses.length === 1 ? 'Published Course' : 'Published Courses'}
                      </span>
                      {typeof selectedInstructor.studentCount === 'number' &&
                        selectedInstructor.studentCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span>{selectedInstructor.studentCount.toLocaleString()} Students</span>
                          </>
                        )}
                    </div>

                    <h2 className="font-display text-xl font-bold text-[#0F172A]">Biography</h2>
                    <p className="text-sm sm:text-base text-[#334155] leading-relaxed whitespace-pre-line">
                      {selectedInstructor.biography ||
                        'Subject-matter educator publishing structured courses, quizzes, and graded coursework on Waxbaro.'}
                    </p>
                  </div>
                </div>

                <div className="lg:col-span-4 bg-[#F8FAFC] border border-slate-200 rounded-xl p-5 space-y-4">
                  <div>
                    <p className="text-xs font-semibold text-[#0F172A]">Areas of Expertise</p>
                    <p className="mt-1 text-sm text-[#334155]">
                      {selectedInstructor.expertise ||
                        selectedInstructor.headline ||
                        'Course Authoring & Curriculum Design'}
                    </p>
                  </div>
                  {selectedInstructor.qualifications && (
                    <div className="pt-3 border-t border-slate-200">
                      <p className="text-xs font-semibold text-[#0F172A]">Qualifications</p>
                      <p className="mt-1 text-sm text-[#334155] leading-relaxed">
                        {selectedInstructor.qualifications}
                      </p>
                    </div>
                  )}
                  {selectedInstructor.experience && (
                    <div className="pt-3 border-t border-slate-200">
                      <p className="text-xs font-semibold text-[#0F172A]">Professional Experience</p>
                      <p className="mt-1 text-sm text-[#334155] leading-relaxed">
                        {selectedInstructor.experience}
                      </p>
                    </div>
                  )}
                </div>
              </div>

              {/* Published Courses */}
              <section>
                <h2 className="font-display text-2xl font-bold text-[#0F172A]">
                  Published Courses ({instructorCourses.length})
                </h2>
                {instructorCourses.length === 0 ? (
                  <div className="mt-5">
                    <EmptyState
                      title="No published courses yet"
                      description="This instructor is currently preparing their upcoming curriculum."
                    />
                  </div>
                ) : (
                  <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
                    {instructorCourses.map((course) => (
                      <CourseCard
                        key={course.courseId}
                        course={course}
                        category={categoryMap.get(course.categoryId)}
                        instructorPhotoUrl={selectedInstructor.photoURL}
                        onOpen={(id) => navigate(`/courses/${id}`)}
                        isWishlisted={wishlistIds.has(course.courseId)}
                        onToggleWishlist={onToggleWishlist}
                      />
                    ))}
                  </div>
                )}
              </section>

              {/* Student Reviews */}
              <section>
                <h2 className="font-display text-2xl font-bold text-[#0F172A]">
                  Student Reviews ({instructorReviews.length})
                </h2>
                {loadingReviews ? (
                  <div className="mt-5">
                    <CardGridSkeleton count={3} />
                  </div>
                ) : instructorReviews.length === 0 ? (
                  <div className="mt-5">
                    <EmptyState
                      title="No student reviews yet"
                      description="Reviews left by enrolled students on this instructor's courses appear here."
                    />
                  </div>
                ) : (
                  <div className="mt-6 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                    {instructorReviews.map((rev) => (
                      <blockquote
                        key={rev.reviewId}
                        className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between"
                      >
                        <div>
                          <div className="flex items-center justify-between text-xs text-slate-500">
                            <span className="font-semibold text-[#F59E0B] tabular-nums">
                              {rev.rating} / 5 Rating
                            </span>
                            <span className="tabular-nums">{formatDate(rev.createdAt)}</span>
                          </div>
                          <p className="mt-3 text-sm text-[#334155] leading-relaxed">
                            &ldquo;{rev.comment}&rdquo;
                          </p>
                        </div>
                        <footer className="mt-4 pt-3 border-t border-slate-100 text-xs">
                          <p className="font-semibold text-[#0F172A]">{rev.studentName}</p>
                          <p className="text-slate-500 truncate">
                            {courseTitleMap.get(rev.courseId) || 'Waxbaro Course'}
                          </p>
                        </footer>
                      </blockquote>
                    ))}
                  </div>
                )}
              </section>
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh]">
      <PageHeader
        kicker="Waxbaro Faculty"
        title="Learn from Experienced Instructors"
        subtitle="Meet the educators and professionals helping students develop new skills."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'Instructors' }]}
        onNavigate={navigate}
        action={
          <button
            type="button"
            onClick={() => navigate('/register-instructor')}
            className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap"
          >
            Become an Instructor
          </button>
        }
      />

      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12 space-y-12">
        {/* Directory Search */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <p className="text-sm text-[#334155] tabular-nums">
            Showing {filteredInstructors.length}{' '}
            {filteredInstructors.length === 1 ? 'instructor' : 'instructors'}
          </p>
          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search by name or expertise..."
              aria-label="Search instructors"
              className="w-full h-10 pl-10 pr-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
            />
          </div>
        </div>

        {/* Instructor Directory Grid */}
        {loading ? (
          <CardGridSkeleton count={3} />
        ) : filteredInstructors.length === 0 ? (
          <EmptyState
            title="No matching instructors found"
            description="Approved instructor profiles appear here once reviewed and enabled by administrators."
            actionLabel="Apply to Teach"
            onAction={() => navigate('/register-instructor')}
          />
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredInstructors.map((inst) => (
              <InstructorCard
                key={inst.uid}
                instructor={inst}
                courseCount={courses.filter((c) => c.instructorId === inst.uid).length}
                onOpen={(uid) => navigate(`/instructors/${uid}`)}
              />
            ))}
          </div>
        )}

        {/* Prominent Become an Instructor Section */}
        <section className="bg-[#0F172A] text-white rounded-xl p-8 sm:p-10 grid grid-cols-1 lg:grid-cols-12 gap-8 items-center">
          <div className="lg:col-span-8">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#F59E0B]">
              Teach on Waxbaro
            </p>
            <h2 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-white [text-wrap:balance]">
              Share your expertise with learners worldwide
            </h2>
            <p className="mt-3 text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
              Submit your qualifications, teaching experience, and biography. Every instructor application is reviewed and approved by Waxbaro administrators before course publishing privileges are granted.
            </p>
            <div className="mt-6 flex flex-wrap gap-3">
              <button
                type="button"
                onClick={() => navigate('/register-instructor')}
                className="px-6 py-3 text-sm font-semibold text-[#0F172A] bg-[#F59E0B] rounded-lg hover:bg-amber-400 transition-colors whitespace-nowrap"
              >
                Become an Instructor
              </button>
              <button
                type="button"
                onClick={() => navigate('/teach')}
                className="px-6 py-3 text-sm font-semibold text-white border border-slate-600 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Learn How Review Works
              </button>
            </div>
          </div>
          <div className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-xl p-6 space-y-2.5 text-sm text-slate-300">
            <p className="font-display font-semibold text-white">Application Requirements</p>
            <p>01. Verified Waxbaro account</p>
            <p>02. Primary subject-matter expertise</p>
            <p>03. Academic or industry qualifications</p>
            <p>04. Administrator approval before publishing</p>
          </div>
        </section>
      </div>
    </main>
  );
}
