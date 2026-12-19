import React, { useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  CheckCircle2,
  Clock,
  GraduationCap,
  Quote,
  Search,
  ShieldCheck,
  Star,
  Users,
} from 'lucide-react';
import { motion } from 'motion/react';
import { CourseCard } from '../components/courses/CourseCard';
import { SafeImage } from '../components/ui/SafeImage';
import { UserAvatar } from '../components/ui/UserAvatar';
import {
  BlogCard,
  CardGridSkeleton,
  EmptyState,
  InstructorCard,
  NewsletterForm,
} from '../components/ui/WebsiteBlocks';
import { useAuth } from '../hooks/useAuth';
import { useRouter } from '../hooks/useRouter';
import { COURSE_IMAGES, formatDate } from '../lib/utils/format';
import { usePageMeta } from '../lib/utils/seo';
import type { BlogArticle, Category, Course, PublicProfile, Review, Testimonial } from '../types/lms';

interface HomePageProps {
  courses: Course[];
  categories: Category[];
  instructors: PublicProfile[];
  articles: BlogArticle[];
  reviews: Review[];
  testimonials: Testimonial[];
  loading: boolean;
  wishlistIds: Set<string>;
  onToggleWishlist?: (courseId: string) => void;
}

export function HomePage({
  courses,
  categories,
  instructors,
  articles,
  reviews,
  testimonials,
  loading,
  wishlistIds,
  onToggleWishlist,
}: HomePageProps) {
  const { navigate } = useRouter();
  const { profile } = useAuth();
  const [heroSearch, setHeroSearch] = useState('');

  usePageMeta({
    title: 'Waxbaro — Learn New Skills. Build Your Future.',
    description:
      'Discover quality online courses, learn from experienced instructors, track your progress, and earn verifiable certificates on Waxbaro.',
    path: '/',
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'EducationalOrganization',
      name: 'Waxbaro',
      description:
        'Custom online learning management system connecting learners and approved instructors through structured courses and verified credentials.',
    },
  });

  const featuredCourses = courses.filter((c) => c.featured);
  const remainingCourses = courses.filter((c) => !c.featured);
  const displayCourses = [...featuredCourses, ...remainingCourses].slice(0, 6);
  const categoryMap = new Map(categories.map((c) => [c.categoryId, c]));
  const instructorMap = new Map(instructors.map((i) => [i.uid, i]));
  const courseMap = new Map(courses.map((c) => [c.courseId, c]));
  const verifiedTestimonials = reviews.filter((r) => r.rating >= 4).slice(0, 3);

  const handleHeroSearch = (e: React.FormEvent) => {
    e.preventDefault();
    const q = heroSearch.trim();
    navigate(q ? `/courses?q=${encodeURIComponent(q)}` : '/courses');
  };

  return (
    <main className="bg-white">
      {/* 1. Hero Section (Template Split Layout) */}
      <section className="bg-white pt-10 pb-12 lg:pt-14 lg:pb-16">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-center">
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.25 }}
              className="lg:col-span-6"
            >
              <p className="text-sm font-semibold text-[#0B7A82]">Learn. Teach. Grow.</p>
              <h1 className="mt-3 font-display text-4xl sm:text-5xl font-bold tracking-tight text-[#0F172A] leading-[1.1] [text-wrap:balance]">
                Learn New Skills.{' '}
                <span className="text-[#0B7A82]">Build Your Future.</span>
              </h1>
              <p className="mt-4 text-base sm:text-lg text-[#334155] leading-relaxed max-w-xl">
                Discover quality online courses, learn from experienced instructors, and develop the practical skills you need to succeed.
              </p>

              {/* Integrated Hero Course Search Bar */}
              <form
                onSubmit={handleHeroSearch}
                className="mt-7 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-2 bg-white border border-slate-200 rounded-xl shadow-sm max-w-xl"
              >
                <div className="relative flex-1 flex items-center">
                  <Search className="w-4 h-4 text-slate-400 ml-3 shrink-0" />
                  <input
                    type="search"
                    value={heroSearch}
                    onChange={(e) => setHeroSearch(e.target.value)}
                    placeholder="What do you want to learn today?"
                    aria-label="Search Waxbaro courses"
                    className="w-full h-10 px-3 text-sm text-[#0F172A] placeholder:text-slate-400 bg-transparent focus:outline-none"
                  />
                </div>
                <button
                  type="submit"
                  className="px-5 h-10 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] transition-colors whitespace-nowrap shrink-0"
                >
                  Search Courses
                </button>
              </form>

              <div className="mt-5 flex flex-wrap items-center gap-4">
                <button
                  type="button"
                  onClick={() => navigate('/courses')}
                  className="text-sm font-semibold text-[#0B7A82] hover:text-[#09676E] inline-flex items-center gap-1.5 whitespace-nowrap"
                >
                  Explore Courses
                  <ArrowRight className="w-4 h-4" />
                </button>
                <span className="text-slate-300" aria-hidden="true">|</span>
                <button
                  type="button"
                  onClick={() => navigate('/teach')}
                  className="text-sm font-semibold text-[#0F172A] hover:text-[#0B7A82] transition-colors whitespace-nowrap"
                >
                  Become an Instructor
                </button>
              </div>

              {/* 2. Platform Statistics (Real Firestore Counts) */}
              <div className="mt-9 pt-7 border-t border-slate-200 grid grid-cols-2 sm:grid-cols-4 gap-5">
                <div className="flex items-start gap-2.5">
                  <BookOpen className="w-4 h-4 text-[#0B7A82] mt-1 shrink-0" />
                  <div>
                    <p className="font-display text-xl font-bold text-[#0F172A] tabular-nums leading-none">
                      {courses.length}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Published Courses</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <GraduationCap className="w-4 h-4 text-[#0B7A82] mt-1 shrink-0" />
                  <div>
                    <p className="font-display text-xl font-bold text-[#0F172A] tabular-nums leading-none">
                      {categories.length}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Categories</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Users className="w-4 h-4 text-[#0B7A82] mt-1 shrink-0" />
                  <div>
                    <p className="font-display text-xl font-bold text-[#0F172A] tabular-nums leading-none">
                      {instructors.length}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Instructors</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Award className="w-4 h-4 text-[#0B7A82] mt-1 shrink-0" />
                  <div>
                    <p className="font-display text-xl font-bold text-[#0F172A] tabular-nums leading-none">
                      {articles.length}
                    </p>
                    <p className="mt-1 text-xs text-slate-500">Blog Articles</p>
                  </div>
                </div>
              </div>
            </motion.div>

            {/* Right Column: Circular Soft Teal Backdrop + Editorial Learning Visual */}
            <div className="lg:col-span-6 flex justify-center">
              <div className="relative w-full max-w-[480px] aspect-square rounded-full bg-[#E3F4F5] p-6 sm:p-8 flex items-center justify-center">
                <div className="w-full h-full rounded-full overflow-hidden border-4 border-white shadow-sm bg-white">
                  <SafeImage
                    src={COURSE_IMAGES.hero}
                    alt="Learners collaborating and studying structured courses on Waxbaro"
                    fallbackLabel="Waxbaro Learning Studio"
                    loading="eager"
                    className="w-full h-full object-cover"
                  />
                </div>
              </div>
            </div>
          </div>

          {/* Signature Full-Width Teal Highlights Banner (Template Feature Band) */}
          <div className="mt-12 bg-[#0B7A82] text-white rounded-2xl p-6 sm:p-8">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {[
                {
                  icon: BookOpen,
                  title: '100% Online Learning',
                  desc: 'Watch structured video lessons and read downloadable PDF guides anywhere.',
                },
                {
                  icon: ShieldCheck,
                  title: 'Recognized Certification',
                  desc: 'Earn verifiable digital certificates checked via public verification codes.',
                },
                {
                  icon: Users,
                  title: 'Learn from Experts',
                  desc: 'Guided by vetted instructors approved through platform review.',
                },
                {
                  icon: Clock,
                  title: 'Study at Your Own Pace',
                  desc: 'Resume your exact lesson anytime with structured completion checkpoints.',
                },
              ].map((feat) => {
                const Icon = feat.icon;
                return (
                  <div key={feat.title} className="flex items-start gap-3.5">
                    <span className="w-10 h-10 rounded-full bg-white text-[#0B7A82] inline-flex items-center justify-center shrink-0">
                      <Icon className="w-5 h-5" />
                    </span>
                    <div>
                      <h2 className="font-display text-base font-semibold text-white">
                        {feat.title}
                      </h2>
                      <p className="mt-1 text-xs text-teal-50/90 leading-relaxed">{feat.desc}</p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 3. Featured & Popular Courses from Firestore */}
      <section className="py-16 lg:py-20 bg-[#F8FAFC] border-t border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="text-center max-w-2xl mx-auto">
            <p className="text-sm font-semibold text-[#0B7A82]">Popular Courses</p>
            <h2 className="mt-2 font-display text-3xl sm:text-4xl font-bold text-[#0F172A] [text-wrap:balance]">
              Explore Our Most Popular Courses
            </h2>
            <p className="mt-3 text-base text-[#334155]">
              Structured video lessons, downloadable PDF resources, interactive quizzes, and graded assignments.
            </p>
          </div>

          <div className="mt-10">
            {loading ? (
              <CardGridSkeleton count={6} />
            ) : displayCourses.length === 0 ? (
              <EmptyState
                title="No published courses yet"
                description="Sign in as an administrator to initialize starter courses or approve submitted curricula."
                actionLabel="Sign In"
                onAction={() => navigate('/login')}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
                {displayCourses.map((course) => (
                  <CourseCard
                    key={course.courseId}
                    course={course}
                    category={categoryMap.get(course.categoryId)}
                    instructorPhotoUrl={instructorMap.get(course.instructorId)?.photoURL}
                    onOpen={(id) => navigate(`/courses/${id}`)}
                    isWishlisted={wishlistIds.has(course.courseId)}
                    onToggleWishlist={onToggleWishlist}
                  />
                ))}
              </div>
            )}
          </div>

          <div className="mt-10 text-center">
            <button
              type="button"
              onClick={() => navigate('/courses')}
              className="px-6 py-3 text-sm font-semibold text-[#0B7A82] bg-white border border-slate-300 rounded-lg hover:border-[#0B7A82] transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            >
              Browse All Courses
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* 4. Popular Course Categories */}
      <section className="py-16 bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-[#0B7A82]">Disciplines</p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
                Popular Course Categories
              </h2>
              <p className="mt-2 text-base text-[#334155]">
                Explore focused learning tracks built by subject-matter educators.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/categories')}
              className="text-sm font-semibold text-[#0B7A82] hover:text-[#09676E] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              View All Categories
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          {loading ? (
            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-36 rounded-2xl bg-[#F8FAFC] border border-slate-200 animate-pulse" />
              ))}
            </div>
          ) : categories.length === 0 ? (
            <div className="mt-8">
              <EmptyState
                title="Categories not initialized yet"
                description="Course categories added by administrators appear here automatically."
                actionLabel="Browse Catalog"
                onAction={() => navigate('/courses')}
              />
            </div>
          ) : (
            <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {categories.slice(0, 4).map((cat) => {
                const count = courses.filter((c) => c.categoryId === cat.categoryId).length;
                return (
                  <button
                    key={cat.categoryId}
                    type="button"
                    onClick={() => navigate(`/courses?category=${encodeURIComponent(cat.categoryId)}`)}
                    className="text-left p-6 rounded-2xl border border-slate-200 bg-[#F8FAFC] hover:bg-white hover:border-[#0B7A82] transition-colors"
                  >
                    <p className="text-xs font-semibold text-[#0B7A82] tabular-nums">
                      {count} {count === 1 ? 'Course' : 'Courses'}
                    </p>
                    <h3 className="mt-2 font-display text-lg font-semibold text-[#0F172A]">
                      {cat.name}
                    </h3>
                    <p className="mt-2 text-sm text-[#334155] line-clamp-2">{cat.description}</p>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      </section>

      {/* 5. Why Choose Waxbaro? */}
      <section className="py-16 lg:py-20 bg-[#F4FAFB] border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-sm font-semibold text-[#0B7A82]">Platform Standards</p>
            <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
              Why Choose Waxbaro?
            </h2>
            <p className="mt-3 text-base text-[#334155]">
              Purpose-built educational architecture designed for clarity, accountability, and verifiable skill mastery.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 gap-6">
            {[
              {
                num: '01.',
                title: 'Approved Subject-Matter Instructors',
                body: 'Every educator application is reviewed by platform administrators before course publishing privileges are activated.',
              },
              {
                num: '02.',
                title: 'Structured Lessons & Verified Playback',
                body: 'Courses organize YouTube video walkthroughs, reading guides, and PDF resources into clear sequential modules with resume memory.',
              },
              {
                num: '03.',
                title: 'Graded Assignments & Protected Quizzes',
                body: 'Assessments keep answer keys isolated from student views and deliver immediate diagnostic feedback after submission.',
              },
              {
                num: '04.',
                title: 'Publicly Verifiable Digital Certificates',
                body: 'Graduates receive downloadable PDF certificates stamped with a unique verification code checkable by employers.',
              },
            ].map((item) => (
              <div key={item.num} className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8">
                <p className="font-mono text-sm font-semibold text-[#0B7A82]">{item.num}</p>
                <h3 className="mt-2 font-display text-xl font-semibold text-[#0F172A]">
                  {item.title}
                </h3>
                <p className="mt-2 text-sm text-[#334155] leading-relaxed">{item.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 6. How Waxbaro Works */}
      <section className="py-16 bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-[#0B7A82]">Learning Workflow</p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
                How Waxbaro Works
              </h2>
              <p className="mt-2 text-base text-[#334155]">
                From enrollment to verified credential in three clear steps.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/about')}
              className="text-sm font-semibold text-[#0B7A82] hover:text-[#09676E] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              Read Our Story
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-3 gap-6">
            {[
              {
                icon: BookOpen,
                step: 'Step 1',
                title: 'Choose a Structured Course',
                body: 'Browse free or paid programs, inspect the syllabus, and watch free preview lessons before enrolling.',
              },
              {
                icon: CheckCircle2,
                step: 'Step 2',
                title: 'Learn & Complete Assessments',
                body: 'Follow video and text lessons at your own pace, submit coursework, and pass section quizzes.',
              },
              {
                icon: ShieldCheck,
                step: 'Step 3',
                title: 'Earn Your Verified Certificate',
                body: 'Reach 100% completion to generate a downloadable PDF certificate with a public verification code.',
              },
            ].map((step) => {
              const Icon = step.icon;
              return (
                <div key={step.step} className="p-6 rounded-2xl border border-slate-200 bg-[#F8FAFC]">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-semibold text-[#0B7A82]">{step.step}</span>
                    <Icon className="w-5 h-5 text-[#0B7A82]" />
                  </div>
                  <h3 className="mt-4 font-display text-lg font-semibold text-[#0F172A]">
                    {step.title}
                  </h3>
                  <p className="mt-2 text-sm text-[#334155] leading-relaxed">{step.body}</p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 7. Featured Instructors from Firestore */}
      <section className="py-16 bg-[#F8FAFC] border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-[#0B7A82]">Faculty</p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
                Featured Instructors
              </h2>
              <p className="mt-2 text-base text-[#334155]">
                Meet approved educators and practitioners teaching on Waxbaro.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/instructors')}
              className="text-sm font-semibold text-[#0B7A82] hover:text-[#09676E] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              View All Instructors
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-8">
            {loading ? (
              <CardGridSkeleton count={3} />
            ) : instructors.length === 0 ? (
              <EmptyState
                title="No public instructor profiles published yet"
                description="Approved instructors appear here once their applications are verified by administrators."
                actionLabel="Become an Instructor"
                onAction={() => navigate('/register-instructor')}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {instructors.slice(0, 3).map((inst) => (
                  <InstructorCard
                    key={inst.uid}
                    instructor={inst}
                    courseCount={courses.filter((c) => c.instructorId === inst.uid).length}
                    onOpen={(uid) => navigate(`/instructors/${uid}`)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 8. Latest Blog Articles */}
      <section className="py-16 lg:py-20 bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div>
              <p className="text-sm font-semibold text-[#0B7A82]">Editorial</p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
                Latest Blog Articles
              </h2>
              <p className="mt-2 text-base text-[#334155]">
                Educational guides, technical articles, and career insights from Waxbaro.
              </p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/blog')}
              className="text-sm font-semibold text-[#0B7A82] hover:text-[#09676E] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
            >
              Read the Blog
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>

          <div className="mt-8">
            {loading ? (
              <CardGridSkeleton count={3} />
            ) : articles.length === 0 ? (
              <EmptyState
                title="No articles published yet"
                description="Educational articles published by administrators in Firestore appear here."
                actionLabel="Explore Blog"
                onAction={() => navigate('/blog')}
              />
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {articles.slice(0, 3).map((article) => (
                  <BlogCard
                    key={article.articleId}
                    article={article}
                    onOpen={(slug) => navigate(`/blog/${slug}`)}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </section>

      {/* 9. Testimonials (Admin-Curated Showcase & Verified Student Feedback) */}
      <section id="testimonials" className="py-16 lg:py-20 bg-[#F4FAFB] border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="max-w-2xl">
              <p className="text-sm font-semibold text-[#0B7A82]">Testimonials</p>
              <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#0F172A] [text-wrap:balance]">
                What Learners &amp; Educators Say About Waxbaro
              </h2>
              <p className="mt-2 text-base text-[#334155]">
                Verified stories, graduate outcomes, and educator perspectives from across our learning community.
              </p>
            </div>
            {profile?.role === 'admin' && (
              <button
                type="button"
                onClick={() => navigate('/admin?tab=testimonials')}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-[#0B7A82] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
              >
                Write or Manage Testimonials
                <ArrowRight className="w-4 h-4" />
              </button>
            )}
          </div>

          <div className="mt-10">
            {loading ? (
              <CardGridSkeleton count={3} />
            ) : testimonials.length > 0 ? (
              <div
                className={`grid grid-cols-1 gap-6 ${
                  testimonials.length === 1
                    ? 'max-w-3xl'
                    : testimonials.length === 2
                      ? 'md:grid-cols-2'
                      : 'md:grid-cols-2 lg:grid-cols-3'
                }`}
              >
                {testimonials.slice(0, 6).map((item) => {
                  const stars = Math.min(5, Math.max(1, Math.round(item.rating || 5)));
                  return (
                    <figure
                      key={item.testimonialId}
                      className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-7 flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-1" aria-label={`${stars} out of 5 stars`}>
                            {[1, 2, 3, 4, 5].map((idx) => (
                              <Star
                                key={idx}
                                className={`w-4 h-4 ${
                                  idx <= stars ? 'fill-[#F59E0B] text-[#F59E0B]' : 'text-slate-200'
                                }`}
                              />
                            ))}
                            <span className="ml-1.5 text-xs font-semibold text-[#0F172A] tabular-nums">
                              {stars}.0
                            </span>
                          </div>
                          <Quote className="w-5 h-5 text-[#0B7A82]/30 shrink-0" aria-hidden="true" />
                        </div>

                        <blockquote className="mt-4 text-[15px] text-[#1E293B] leading-relaxed">
                          &ldquo;{item.quote}&rdquo;
                        </blockquote>

                        {(item.courseTitle || item.outcome) && (
                          <p className="mt-4 text-xs text-slate-500 leading-relaxed">
                            {item.courseTitle && (
                              <span className="font-medium text-[#0B7A82]">{item.courseTitle}</span>
                            )}
                            {item.courseTitle && item.outcome && ' · '}
                            {item.outcome && <span>{item.outcome}</span>}
                          </p>
                        )}
                      </div>

                      <figcaption className="mt-6 pt-4 border-t border-slate-100 flex items-center gap-3.5">
                        <UserAvatar
                          src={item.avatarUrl}
                          name={item.authorName}
                          size="md"
                        />
                        <div className="min-w-0">
                          <p className="font-display text-sm font-bold text-[#0F172A] truncate">
                            {item.authorName}
                          </p>
                          <p className="text-xs text-slate-600 truncate">
                            {item.authorRole}
                            {item.organization ? ` · ${item.organization}` : ''}
                          </p>
                        </div>
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            ) : verifiedTestimonials.length > 0 ? (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {verifiedTestimonials.map((rev) => {
                  const relatedCourse = courseMap.get(rev.courseId);
                  return (
                    <figure
                      key={rev.reviewId}
                      className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between"
                    >
                      <div>
                        <div className="flex items-center justify-between text-xs text-slate-500">
                          <div className="flex items-center gap-1">
                            {[1, 2, 3, 4, 5].map((idx) => (
                              <Star
                                key={idx}
                                className={`w-3.5 h-3.5 ${
                                  idx <= rev.rating
                                    ? 'fill-[#F59E0B] text-[#F59E0B]'
                                    : 'text-slate-200'
                                }`}
                              />
                            ))}
                            <span className="ml-1 font-semibold text-[#0F172A] tabular-nums">
                              {rev.rating}.0
                            </span>
                          </div>
                          <span className="tabular-nums">{formatDate(rev.createdAt)}</span>
                        </div>
                        <blockquote className="mt-4 text-[15px] text-[#1E293B] leading-relaxed">
                          &ldquo;{rev.comment}&rdquo;
                        </blockquote>
                      </div>
                      <figcaption className="mt-5 pt-4 border-t border-slate-100 flex items-center gap-3">
                        <UserAvatar name={rev.studentName} size="sm" />
                        <div className="min-w-0 text-xs">
                          <p className="font-display font-bold text-[#0F172A] truncate">
                            {rev.studentName}
                          </p>
                          <p className="text-slate-500 truncate">
                            {relatedCourse ? relatedCourse.title : 'Verified Waxbaro Student'}
                          </p>
                        </div>
                      </figcaption>
                    </figure>
                  );
                })}
              </div>
            ) : (
              <EmptyState
                title="No testimonials published yet"
                description={
                  profile?.role === 'admin'
                    ? 'Write and publish learner or educator testimonials from your Admin Console to showcase them here.'
                    : 'Featured testimonials published by the Waxbaro editorial team and verified learners will appear here.'
                }
                actionLabel={profile?.role === 'admin' ? 'Write a Testimonial' : 'Explore Courses'}
                onAction={() =>
                  navigate(profile?.role === 'admin' ? '/admin?tab=testimonials' : '/courses')
                }
              />
            )}
          </div>
        </div>
      </section>

      {/* 10. Newsletter Subscription */}
      <section className="py-16 bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 flex flex-col lg:flex-row lg:items-center justify-between gap-8">
          <div className="max-w-xl">
            <p className="text-sm font-semibold text-[#0B7A82]">Waxbaro Dispatch</p>
            <h2 className="mt-1 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
              Stay informed on new courses and study guides
            </h2>
            <p className="mt-2 text-sm sm:text-base text-[#334155]">
              Receive curated course releases, educator notes, and practical technology guides straight to your inbox.
            </p>
          </div>
          <NewsletterForm source="home" />
        </div>
      </section>

      {/* 11. Final Call-to-Action */}
      <section className="py-16 bg-[#0B7A82] text-white">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="max-w-xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white [text-wrap:balance]">
              Ready to start learning or share your expertise on Waxbaro?
            </h2>
            <p className="mt-2 text-sm sm:text-base text-teal-50">
              Create your student account to enroll today, or submit an instructor application for review.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/register')}
              className="px-5 py-3 text-sm font-semibold text-[#0F172A] bg-[#F59E0B] rounded-lg hover:bg-amber-400 transition-colors whitespace-nowrap"
            >
              Get Started Free
            </button>
            <button
              type="button"
              onClick={() => navigate('/register-instructor')}
              className="px-5 py-3 text-sm font-semibold text-white border border-white/40 rounded-lg hover:bg-white/10 transition-colors whitespace-nowrap"
            >
              Become an Instructor
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
