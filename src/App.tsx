import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import { MotionConfig } from 'motion/react';
import { Footer } from './components/layout/Footer';
import { Navbar } from './components/layout/Navbar';
import { ErrorBoundary } from './components/ui/ErrorBoundary';
import { ToastProvider, useToast } from './components/ui/Toast';
import { AuthProvider, useAuth } from './hooks/useAuth';
import { RouterProvider, useRouter } from './hooks/useRouter';
import { auth, testFirestoreConnection } from './lib/firebase/config';
import { parseFriendlyError } from './lib/firebase/errors';
import { HomePage } from './pages/HomePage';

const AboutPage = lazy(() =>
  import('./pages/AboutPage').then((m) => ({ default: m.AboutPage }))
);
const BecomeInstructorPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.BecomeInstructorPage }))
);
const InstructorRegisterPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.InstructorRegisterPage }))
);
const LoginPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.LoginPage }))
);
const StudentRegisterPage = lazy(() =>
  import('./pages/AuthPages').then((m) => ({ default: m.StudentRegisterPage }))
);
const BlogPage = lazy(() =>
  import('./pages/BlogPage').then((m) => ({ default: m.BlogPage }))
);
const CategoriesPage = lazy(() =>
  import('./pages/CategoriesPage').then((m) => ({ default: m.CategoriesPage }))
);
const ContactPage = lazy(() =>
  import('./pages/ContactPage').then((m) => ({ default: m.ContactPage }))
);
const CourseDetailsPage = lazy(() =>
  import('./pages/CourseDetailsPage').then((m) => ({ default: m.CourseDetailsPage }))
);
const CoursePlayerPage = lazy(() =>
  import('./pages/CoursePlayerPage').then((m) => ({ default: m.CoursePlayerPage }))
);
const CoursesCatalogPage = lazy(() =>
  import('./pages/CoursesCatalogPage').then((m) => ({ default: m.CoursesCatalogPage }))
);
const InstructorsPage = lazy(() =>
  import('./pages/InstructorsPage').then((m) => ({ default: m.InstructorsPage }))
);
const FaqPage = lazy(() =>
  import('./pages/StaticInfoPages').then((m) => ({ default: m.FaqPage }))
);
const LegalPage = lazy(() =>
  import('./pages/StaticInfoPages').then((m) => ({ default: m.LegalPage }))
);
const VerifyCertificatePage = lazy(() =>
  import('./pages/StaticInfoPages').then((m) => ({ default: m.VerifyCertificatePage }))
);
const AdminDashboardPage = lazy(() =>
  import('./pages/dashboards/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage }))
);
const InstructorDashboardPage = lazy(() =>
  import('./pages/dashboards/InstructorDashboardPage').then((m) => ({
    default: m.InstructorDashboardPage,
  }))
);
const StudentDashboardPage = lazy(() =>
  import('./pages/dashboards/StudentDashboardPage').then((m) => ({
    default: m.StudentDashboardPage,
  }))
);

function RouteLoadingFallback() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4">
      <div className="flex flex-col items-center gap-3 text-slate-500">
        <div className="w-8 h-8 rounded-full border-2 border-[#0B7A82]/25 border-t-[#0B7A82] animate-spin" />
        <span className="text-xs font-medium tracking-wide">Loading page...</span>
      </div>
    </div>
  );
}
import {
  getPublicPlatformSettings,
  listBlogCategories,
  listCategories,
  listPublicInstructors,
  listPublishedBlogArticles,
  listPublishedCourses,
  listPublishedTestimonials,
  listRecentPublicReviews,
  listWishlist,
  toggleWishlist,
} from './services/lmsService';
import type {
  BlogArticle,
  BlogCategory,
  Category,
  Course,
  PlatformSettings,
  PublicProfile,
  Review,
  Testimonial,
} from './types/lms';

function WaxbaroShell() {
  const { pathname, navigate } = useRouter();
  const { firebaseUser, profile, authReady, isEmailVerified } = useAuth();
  const { notify } = useToast();

  const [courses, setCourses] = useState<Course[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [instructors, setInstructors] = useState<PublicProfile[]>([]);
  const [blogArticles, setBlogArticles] = useState<BlogArticle[]>([]);
  const [blogCategories, setBlogCategories] = useState<BlogCategory[]>([]);
  const [reviews, setReviews] = useState<Review[]>([]);
  const [testimonials, setTestimonials] = useState<Testimonial[]>([]);
  const [platformSettings, setPlatformSettings] = useState<PlatformSettings | null>(null);
  const [wishlistIds, setWishlistIds] = useState<Set<string>>(new Set());
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  const loadCatalog = useCallback(async () => {
    setLoadingCatalog(true);
    try {
      const [c, cats, insts, arts, bCats, revs, pubSettings, pubTestimonials] = await Promise.all([
        listPublishedCourses(),
        listCategories(),
        listPublicInstructors(),
        listPublishedBlogArticles().catch(() => []),
        listBlogCategories().catch(() => []),
        listRecentPublicReviews(12).catch(() => []),
        getPublicPlatformSettings().catch(() => null),
        listPublishedTestimonials(12).catch(() => []),
      ]);
      setCourses(c);
      setCategories(cats);
      setInstructors(insts);
      setBlogArticles(arts);
      setBlogCategories(bCats);
      setReviews(revs);
      setPlatformSettings(pubSettings);
      setTestimonials(pubTestimonials);
    } catch (err) {
      console.error('Failed to load catalog:', err);
    } finally {
      setLoadingCatalog(false);
    }
  }, []);

  useEffect(() => {
    testFirestoreConnection();
    loadCatalog();
  }, [loadCatalog]);

  useEffect(() => {
    if (
      !authReady ||
      !firebaseUser ||
      !profile ||
      !auth.currentUser ||
      auth.currentUser.uid !== firebaseUser.uid
    ) {
      setWishlistIds(new Set());
      return;
    }
    let active = true;
    listWishlist(firebaseUser.uid)
      .then((items) => {
        if (active && auth.currentUser?.uid === firebaseUser.uid) {
          setWishlistIds(new Set(items.map((w) => w.courseId)));
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [authReady, firebaseUser, profile]);

  const handleToggleWishlist = useCallback(
    async (courseId: string) => {
      if (!firebaseUser) {
        navigate('/login');
        return;
      }
      if (!isEmailVerified) {
        notify('Please verify your email address to save courses.', 'error');
        return;
      }
      try {
        const currentlySaved = wishlistIds.has(courseId);
        const nextSaved = await toggleWishlist(firebaseUser.uid, courseId, currentlySaved);
        setWishlistIds((prev) => {
          const next = new Set(prev);
          if (nextSaved) next.add(courseId);
          else next.delete(courseId);
          return next;
        });
        notify(nextSaved ? 'Saved to wishlist.' : 'Removed from wishlist.');
      } catch (err) {
        notify(parseFriendlyError(err), 'error');
      }
    },
    [firebaseUser, isEmailVerified, wishlistIds, navigate, notify]
  );

  const routeView = useMemo(() => {
    if (pathname === '/') {
      return (
        <HomePage
          courses={courses}
          categories={categories}
          instructors={instructors}
          articles={blogArticles}
          reviews={reviews}
          testimonials={testimonials}
          loading={loadingCatalog}
          wishlistIds={wishlistIds}
          onToggleWishlist={firebaseUser ? handleToggleWishlist : undefined}
        />
      );
    }
    if (pathname === '/courses') {
      return (
        <CoursesCatalogPage
          courses={courses}
          categories={categories}
          instructors={instructors}
          loading={loadingCatalog}
          wishlistIds={wishlistIds}
          onToggleWishlist={firebaseUser ? handleToggleWishlist : undefined}
        />
      );
    }
    if (pathname.startsWith('/courses/')) {
      const courseId = pathname.slice('/courses/'.length);
      return (
        <CourseDetailsPage
          courseId={courseId}
          categories={categories}
          wishlistIds={wishlistIds}
          onToggleWishlist={handleToggleWishlist}
        />
      );
    }
    if (pathname.startsWith('/learn/')) {
      const courseId = pathname.slice('/learn/'.length);
      return <CoursePlayerPage courseId={courseId} />;
    }
    if (pathname === '/categories') {
      return <CategoriesPage categories={categories} courses={courses} />;
    }
    if (pathname === '/instructors') {
      return (
        <InstructorsPage
          instructors={instructors}
          courses={courses}
          categories={categories}
          loading={loadingCatalog}
          wishlistIds={wishlistIds}
          onToggleWishlist={firebaseUser ? handleToggleWishlist : undefined}
        />
      );
    }
    if (pathname.startsWith('/instructors/')) {
      const uid = pathname.slice('/instructors/'.length);
      return (
        <InstructorsPage
          instructors={instructors}
          courses={courses}
          categories={categories}
          loading={loadingCatalog}
          selectedInstructorId={uid}
          wishlistIds={wishlistIds}
          onToggleWishlist={firebaseUser ? handleToggleWishlist : undefined}
        />
      );
    }
    if (pathname === '/blog') {
      return (
        <BlogPage
          articles={blogArticles}
          categories={blogCategories}
          loading={loadingCatalog}
        />
      );
    }
    if (pathname.startsWith('/blog/')) {
      const rawSlug = pathname.slice('/blog/'.length);
      let slug = rawSlug;
      try {
        slug = decodeURIComponent(rawSlug);
      } catch {
        slug = rawSlug;
      }
      return (
        <BlogPage
          articles={blogArticles}
          categories={blogCategories}
          loading={loadingCatalog}
          selectedSlug={slug}
        />
      );
    }
    if (pathname === '/teach') return <BecomeInstructorPage />;
    if (pathname === '/about') return <AboutPage />;
    if (pathname === '/contact') return <ContactPage settings={platformSettings} />;
    if (pathname === '/faq') return <FaqPage />;
    if (pathname === '/privacy') return <LegalPage kind="privacy" />;
    if (pathname === '/terms') return <LegalPage kind="terms" />;
    if (pathname === '/login') return <LoginPage />;
    if (pathname === '/register') return <StudentRegisterPage />;
    if (pathname === '/register-instructor') return <InstructorRegisterPage />;
    if (pathname === '/verify') return <VerifyCertificatePage />;
    if (pathname.startsWith('/verify/')) {
      return <VerifyCertificatePage initialCode={pathname.slice('/verify/'.length)} />;
    }
    if (pathname === '/student') {
      return <StudentDashboardPage courses={courses} categories={categories} />;
    }
    if (pathname === '/instructor') {
      return <InstructorDashboardPage categories={categories} onCatalogChanged={loadCatalog} />;
    }
    if (pathname === '/admin') {
      return <AdminDashboardPage categories={categories} onCatalogChanged={loadCatalog} />;
    }

    return (
      <HomePage
        courses={courses}
        categories={categories}
        instructors={instructors}
        articles={blogArticles}
        reviews={reviews}
        testimonials={testimonials}
        loading={loadingCatalog}
        wishlistIds={wishlistIds}
        onToggleWishlist={firebaseUser ? handleToggleWishlist : undefined}
      />
    );
  }, [
    pathname,
    courses,
    categories,
    instructors,
    blogArticles,
    blogCategories,
    reviews,
    testimonials,
    platformSettings,
    loadingCatalog,
    wishlistIds,
    firebaseUser,
    handleToggleWishlist,
    loadCatalog,
  ]);

  const hideFooter = pathname.startsWith('/learn/');

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC]">
      <Navbar />
      <div className="flex-1">
        <Suspense fallback={<RouteLoadingFallback />}>{routeView}</Suspense>
      </div>
      {!hideFooter && <Footer />}
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <ToastProvider>
          <AuthProvider>
            <RouterProvider>
              <WaxbaroShell />
            </RouterProvider>
          </AuthProvider>
        </ToastProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
