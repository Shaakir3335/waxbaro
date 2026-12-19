import { ArrowRight } from 'lucide-react';
import { SafeImage } from '../components/ui/SafeImage';
import { PageHeader } from '../components/ui/WebsiteBlocks';
import { useRouter } from '../hooks/useRouter';
import { usePageMeta } from '../lib/utils/seo';
import type { Category, Course } from '../types/lms';

interface CategoriesPageProps {
  categories: Category[];
  courses: Course[];
}

export function CategoriesPage({ categories, courses }: CategoriesPageProps) {
  const { navigate } = useRouter();

  usePageMeta({
    title: 'Course Categories — Waxbaro',
    description:
      'Browse Waxbaro learning categories and explore structured courses, projects, and verifiable certificates.',
    path: '/categories',
  });

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh] pb-16">
      <PageHeader
        kicker="Disciplines"
        title="Course Categories"
        subtitle="Choose a discipline to explore structured courses, projects, and certifications."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'Categories' }]}
        onNavigate={navigate}
      />

      <div className="max-w-[1200px] mx-auto px-4 sm:px-6">

        {categories.length === 0 ? (
          <div className="mt-10 bg-white border border-slate-200 rounded-xl p-10 text-center">
            <p className="text-sm text-slate-600">No categories have been created yet.</p>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 gap-6">
            {categories.map((cat) => {
              const catCourses = courses.filter((c) => c.categoryId === cat.categoryId);
              return (
                <div
                  key={cat.categoryId}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col sm:flex-row"
                >
                  <div className="sm:w-48 h-44 sm:h-auto shrink-0 bg-slate-100">
                    <SafeImage
                      src={cat.imageUrl}
                      alt={cat.name}
                      fallbackLabel={cat.name}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="p-6 flex-1 flex flex-col justify-between">
                    <div>
                      <p className="text-xs font-medium text-[#0B7A82] tabular-nums">
                        {catCourses.length} {catCourses.length === 1 ? 'Published Course' : 'Published Courses'}
                      </p>
                      <h2 className="mt-1.5 font-display text-xl font-semibold text-[#0F172A]">
                        {cat.name}
                      </h2>
                      <p className="mt-2 text-sm text-[#334155] leading-relaxed">
                        {cat.description}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => navigate(`/courses?category=${encodeURIComponent(cat.categoryId)}`)}
                      className="mt-5 inline-flex items-center gap-1.5 text-sm font-semibold text-[#0B7A82] hover:text-[#09676E]"
                    >
                      Browse {cat.name}
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </main>
  );
}
