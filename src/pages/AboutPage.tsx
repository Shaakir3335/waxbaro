import { ArrowRight } from 'lucide-react';
import { SafeImage } from '../components/ui/SafeImage';
import { PageHeader } from '../components/ui/WebsiteBlocks';
import { useRouter } from '../hooks/useRouter';
import { COURSE_IMAGES } from '../lib/utils/format';
import { usePageMeta } from '../lib/utils/seo';

export function AboutPage() {
  const { navigate } = useRouter();

  usePageMeta({
    title: 'About Waxbaro — Accessible, Quality Online Learning',
    description:
      'Learn about Waxbaro’s story, mission, vision, values, and custom-built platform connecting students with experienced instructors.',
    path: '/about',
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'AboutPage',
      name: 'About Waxbaro',
      description:
        'We believe quality education should be accessible to everyone, everywhere.',
    },
  });

  const values = [
    {
      num: '01.',
      title: 'Quality Education',
      body: 'Curricula designed around clear objectives, verified instruction, and meaningful assessments rather than superficial checklists.',
    },
    {
      num: '02.',
      title: 'Accessibility',
      body: 'Responsive mobile-first design, flexible pacing, and free alongside paid pathways so learners can study from anywhere.',
    },
    {
      num: '03.',
      title: 'Innovation',
      body: 'Custom-built platform architecture with secure video integration, interactive grading, and verifiable digital credentials.',
    },
    {
      num: '04.',
      title: 'Community',
      body: 'Connecting dedicated educators and curious students through constructive feedback, reviews, and practical mentorship.',
    },
    {
      num: '05.',
      title: 'Continuous Learning',
      body: 'Supporting lifelong skill growth from foundational literacy to advanced software, data, and business disciplines.',
    },
  ];

  const benefits = [
    {
      title: 'Learn at your own pace',
      body: 'Resume every lesson from your exact saved position and study on schedules that fit work or university commitments.',
    },
    {
      title: 'Experienced instructors',
      body: 'Every instructor application undergoes administrator verification before course publishing privileges are granted.',
    },
    {
      title: 'Flexible online learning',
      body: 'Access structured video walkthroughs, readable articles, and downloadable PDF materials across desktop, tablet, and mobile.',
    },
    {
      title: 'Practical lessons',
      body: 'Courses pair clear demonstrations with real assignments and quizzes designed to reinforce hands-on problem solving.',
    },
    {
      title: 'Track learning progress',
      body: 'Monitor lesson completion percentages, quiz scores, and graded feedback from a unified student dashboard.',
    },
    {
      title: 'Earn course certificates',
      body: 'Download verified PDF certificates carrying a unique code and QR verification link upon completing your coursework.',
    },
  ];

  return (
    <main className="bg-[#F8FAFC]">
      <PageHeader
        kicker="Learn. Teach. Grow."
        title="About Waxbaro"
        subtitle="We believe quality education should be accessible to everyone, everywhere."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'About' }]}
        onNavigate={navigate}
      />

      {/* Our Story */}
      <section className="py-16 bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-10 items-stretch">
          <div className="lg:col-span-6 flex flex-col justify-center">
            <p className="text-sm font-medium text-[#0B7A82]">Our Story</p>
            <h2 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-[#0F172A] [text-wrap:balance]">
              Built from scratch for structured, trustworthy online education.
            </h2>
            <p className="mt-4 text-base text-[#334155] leading-relaxed">
              Waxbaro was created to give independent educators and learners a focused, reliable digital classroom without bloated third-party templates. From the beginning, our goal has been to lower barriers to structured education while preserving high standards for instruction, assessment, and credential verification.
            </p>
            <p className="mt-4 text-base text-[#334155] leading-relaxed">
              Whether a student is mastering programming fundamentals from a mobile phone or an experienced practitioner is organizing a multi-module curriculum, Waxbaro provides the tools to learn, teach, and grow together.
            </p>
          </div>
          <div className="lg:col-span-6">
            <div className="h-full min-h-[280px] lg:min-h-[380px] rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
              <SafeImage
                src={COURSE_IMAGES.aboutStudio}
                alt="Waxbaro collaborative learning studio"
                fallbackLabel="Waxbaro Learning Environment"
                className="w-full h-full object-cover"
              />
            </div>
          </div>
        </div>
      </section>

      {/* Mission & Vision */}
      <section className="py-16 bg-[#F8FAFC] border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 grid grid-cols-1 md:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#0B7A82]">Our Mission</p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#0F172A]">
              Accessible, practical, and quality learning
            </h2>
            <p className="mt-3 text-base text-[#334155] leading-relaxed">
              To provide accessible, practical, and quality online learning opportunities that help students build real-world skills and move forward with confidence.
            </p>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-8">
            <p className="text-xs font-semibold uppercase tracking-wide text-[#0B7A82]">Our Vision</p>
            <h2 className="mt-2 font-display text-2xl font-bold text-[#0F172A]">
              Connecting dedicated teachers and learners
            </h2>
            <p className="mt-3 text-base text-[#334155] leading-relaxed">
              To become a trusted online learning platform connecting students and instructors through transparent curricula, meaningful feedback, and recognized achievements.
            </p>
          </div>
        </div>
      </section>

      {/* Our Values */}
      <section className="py-16 bg-white border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-[#0B7A82]">Our Values</p>
            <h2 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
              Principles that guide every course and feature
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {values.map((val) => (
              <div key={val.num} className="p-6 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                <p className="font-mono text-sm font-semibold text-[#0B7A82]">{val.num}</p>
                <h3 className="mt-2 font-display text-lg font-semibold text-[#0F172A]">
                  {val.title}
                </h3>
                <p className="mt-2 text-sm text-[#334155] leading-relaxed">{val.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Why Choose Waxbaro? */}
      <section className="py-16 bg-[#F8FAFC] border-b border-slate-200">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-sm font-medium text-[#0B7A82]">Platform Benefits</p>
            <h2 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-[#0F172A]">
              Why Choose Waxbaro?
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {benefits.map((b) => (
              <div key={b.title} className="bg-white border border-slate-200 rounded-xl p-6">
                <h3 className="font-display text-lg font-semibold text-[#0F172A]">{b.title}</h3>
                <p className="mt-2 text-sm text-[#334155] leading-relaxed">{b.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Call to Action */}
      <section className="py-16 bg-[#0F172A] text-white">
        <div className="max-w-[1200px] mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-start md:items-center justify-between gap-6">
          <div className="max-w-xl">
            <h2 className="font-display text-2xl sm:text-3xl font-bold text-white">
              Start learning or apply to teach on Waxbaro
            </h2>
            <p className="mt-2 text-sm sm:text-base text-slate-300">
              Browse our live catalog of instructor-led courses or submit your teaching credentials for review.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <button
              type="button"
              onClick={() => navigate('/courses')}
              className="px-5 py-3 text-sm font-semibold text-[#0F172A] bg-[#F59E0B] rounded-lg hover:bg-amber-400 transition-colors inline-flex items-center gap-2 whitespace-nowrap"
            >
              Explore Courses
              <ArrowRight className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => navigate('/register-instructor')}
              className="px-5 py-3 text-sm font-semibold text-white border border-slate-600 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap"
            >
              Become an Instructor
            </button>
          </div>
        </div>
      </section>
    </main>
  );
}
