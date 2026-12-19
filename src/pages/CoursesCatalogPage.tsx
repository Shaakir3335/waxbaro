import { useEffect, useMemo, useState } from 'react';
import { Search } from 'lucide-react';
import { CourseCard } from '../components/courses/CourseCard';
import { PageHeader } from '../components/ui/WebsiteBlocks';
import { useRouter } from '../hooks/useRouter';
import { usePageMeta } from '../lib/utils/seo';
import type { Category, Course, PublicProfile } from '../types/lms';

interface CoursesCatalogPageProps {
  courses: Course[];
  categories: Category[];
  instructors?: PublicProfile[];
  loading: boolean;
  wishlistIds: Set<string>;
  onToggleWishlist?: (courseId: string) => void;
}

export function CoursesCatalogPage({
  courses,
  categories,
  instructors = [],
  loading,
  wishlistIds,
  onToggleWishlist,
}: CoursesCatalogPageProps) {
  const { search, navigate } = useRouter();
  const params = useMemo(() => new URLSearchParams(search), [search]);

  usePageMeta({
    title: 'Courses Catalog — Waxbaro Online Learning',
    description:
      'Explore all published Waxbaro courses across software engineering, data analytics, product design, and business.',
    path: '/courses',
  });

  const [queryText, setQueryText] = useState(params.get('q') || '');
  const [selectedCategory, setSelectedCategory] = useState(params.get('category') || 'all');
  const [selectedLevel, setSelectedLevel] = useState('all');
  const [priceFilter, setPriceFilter] = useState<'all' | 'free' | 'paid'>('all');
  const [sortBy, setSortBy] = useState<'newest' | 'price_asc' | 'price_desc'>('newest');

  useEffect(() => {
    const q = params.get('q');
    const cat = params.get('category');
    if (q !== null) setQueryText(q);
    if (cat) setSelectedCategory(cat);
  }, [params]);

  const categoryMap = useMemo(() => new Map(categories.map((c) => [c.categoryId, c])), [categories]);
  const instructorMap = useMemo(() => new Map(instructors.map((i) => [i.uid, i])), [instructors]);

  const filteredCourses = useMemo(() => {
    const q = queryText.trim().toLowerCase();
    const list = courses.filter((c) => {
      if (selectedCategory !== 'all' && c.categoryId !== selectedCategory) return false;
      if (selectedLevel !== 'all' && c.level !== selectedLevel) return false;
      if (priceFilter === 'free' && c.price > 0) return false;
      if (priceFilter === 'paid' && c.price <= 0) return false;
      if (q) {
        const hay = `${c.title} ${c.subtitle} ${c.instructorName} ${c.description}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (sortBy === 'price_asc') return [...list].sort((a, b) => a.price - b.price);
    if (sortBy === 'price_desc') return [...list].sort((a, b) => b.price - a.price);
    return list;
  }, [courses, queryText, selectedCategory, selectedLevel, priceFilter, sortBy]);

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh] pb-16">
      <PageHeader
        kicker="Course Catalog"
        title="Explore Our Online Courses"
        subtitle="Filter structured programs by category, difficulty level, or tuition format."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'Courses' }]}
        onNavigate={navigate}
        action={
          <p className="text-sm font-medium text-slate-600 tabular-nums">
            Showing {filteredCourses.length} of {courses.length} courses
          </p>
        }
      />

      <div className="max-w-[1200px] mx-auto px-4 sm:px-6">

        {/* Filter Bar */}
        <div className="mt-6 bg-white border border-slate-200 rounded-xl p-4 sm:p-5 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
            <div className="md:col-span-5 relative">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={queryText}
                onChange={(e) => setQueryText(e.target.value)}
                placeholder="Search course titles, skills, instructors..."
                aria-label="Filter courses by keyword"
                className="w-full h-10 pl-10 pr-3 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
              />
            </div>

            <div className="md:col-span-3">
              <select
                value={selectedCategory}
                onChange={(e) => setSelectedCategory(e.target.value)}
                aria-label="Filter by category"
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B7A82]"
              >
                <option value="all">All Categories</option>
                {categories.map((cat) => (
                  <option key={cat.categoryId} value={cat.categoryId}>
                    {cat.name}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={selectedLevel}
                onChange={(e) => setSelectedLevel(e.target.value)}
                aria-label="Filter by difficulty level"
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B7A82]"
              >
                <option value="all">All Levels</option>
                <option value="Beginner">Beginner</option>
                <option value="Intermediate">Intermediate</option>
                <option value="Advanced">Advanced</option>
                <option value="All Levels">Open</option>
              </select>
            </div>

            <div className="md:col-span-2">
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'newest' | 'price_asc' | 'price_desc')}
                aria-label="Sort courses"
                className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white focus:outline-none focus:border-[#0B7A82]"
              >
                <option value="newest">Newest</option>
                <option value="price_asc">Price: Low to High</option>
                <option value="price_desc">Price: High to Low</option>
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
              {(['all', 'free', 'paid'] as const).map((tab) => (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setPriceFilter(tab)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    priceFilter === tab
                      ? 'bg-white text-[#0F172A] shadow-sm'
                      : 'text-slate-600 hover:text-[#0F172A]'
                  }`}
                >
                  {tab === 'all' ? 'All Tuition' : tab === 'free' ? 'Free Courses' : 'Paid Courses'}
                </button>
              ))}
            </div>

            {(queryText || selectedCategory !== 'all' || selectedLevel !== 'all' || priceFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setQueryText('');
                  setSelectedCategory('all');
                  setSelectedLevel('all');
                  setPriceFilter('all');
                }}
                className="text-xs font-medium text-[#0B7A82] hover:underline"
              >
                Reset Filters
              </button>
            )}
          </div>
        </div>

        {/* Grid */}
        {loading ? (
          <div className="mt-8 grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3, 4, 5, 6].map((i) => (
              <div key={i} className="h-96 bg-white border border-slate-200 rounded-xl animate-pulse" />
            ))}
          </div>
        ) : filteredCourses.length === 0 ? (
          <div className="mt-10 bg-white border border-slate-200 rounded-xl p-12 text-center">
            <h2 className="font-display text-lg font-semibold text-[#0F172A]">
              No matching courses found
            </h2>
            <p className="mt-2 text-sm text-slate-600">
              Try adjusting your search keywords or clearing category filters.
            </p>
          </div>
        ) : (
          <div className="mt-8 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {filteredCourses.map((course) => (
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
    </main>
  );
}
