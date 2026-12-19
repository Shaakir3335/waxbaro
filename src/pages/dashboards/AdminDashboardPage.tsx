import React, { Suspense, lazy, useEffect, useState } from 'react';
import {
  Award,
  BookOpen,
  CreditCard,
  FileText,
  FolderKanban,
  LogOut,
  Mail,
  MessageSquareQuote,
  Newspaper,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Star,
  UserCheck,
  UserCog,
  Users,
} from 'lucide-react';
import { SafeImage } from '../../components/ui/SafeImage';

const SecurityMonitorPanel = lazy(() =>
  import('../../components/admin/SecurityMonitorPanel').then((m) => ({
    default: m.SecurityMonitorPanel,
  }))
);
const ProfileEditorCard = lazy(() =>
  import('../../components/profile/ProfileEditorCard').then((m) => ({
    default: m.ProfileEditorCard,
  }))
);
import { useToast } from '../../components/ui/Toast';
import { UserAvatar } from '../../components/ui/UserAvatar';
import { useAuth } from '../../hooks/useAuth';
import { useRouter } from '../../hooks/useRouter';
import { auth } from '../../lib/firebase/config';
import { parseFriendlyError } from '../../lib/firebase/errors';
import {
  COURSE_IMAGES,
  estimateReadingTime,
  formatCurrency,
  formatDate,
  generateSafeId,
  slugify,
} from '../../lib/utils/format';
import {
  blogArticleSchema,
  blogCategorySchema,
  categorySchema,
  sanitizeEmail,
  sanitizeUrl,
  testimonialSchema,
} from '../../lib/validations/schemas';
import {
  claimAdminBootstrapWithToken,
  deleteBlogArticleAdmin,
  deleteBlogCategoryAdmin,
  deleteCategory,
  deleteContactMessageAdmin,
  deleteTestimonialAdmin,
  fetchSecurityMonitorAdmin,
  getPublicPlatformSettings,
  type SecurityMonitorResponse,
  initializeBlogStarterContentAdmin,
  initializeStarterCatalogAdmin,
  listAllBlogArticlesAdmin,
  listAllCertificatesAdmin,
  listAllCoursesAdmin,
  listAllEnrollmentsAdmin,
  listAllInstructorApplicationsAdmin,
  listAllPaymentsAdmin,
  listAllTestimonialsAdmin,
  listAllUsersAdmin,
  listAuditLogsAdmin,
  listBlogCategories,
  listContactMessagesAdmin,
  listNewsletterSubscribersAdmin,
  migrateExistingAdminClaim,
  reportSecurityAttempt,
  reviewInstructorApplicationAdmin,
  saveBlogArticleAdmin,
  saveBlogCategoryAdmin,
  saveCategory,
  savePlatformSettingsAdmin,
  saveTestimonialAdmin,
  updateContactMessageStatusAdmin,
  updateCourseStatusAdmin,
  updateUserRoleStatusAdmin,
  verifyAndActivatePaymentAdmin,
} from '../../services/lmsService';
import type {
  AuditLog,
  BlogArticle,
  BlogArticleStatus,
  BlogCategory,
  Category,
  Certificate,
  ContactMessage,
  Course,
  Enrollment,
  InstructorApplication,
  NewsletterSubscription,
  Payment,
  Testimonial,
  TestimonialStatus,
  UserProfile,
  UserRole,
} from '../../types/lms';

type AdminTab =
  | 'overview'
  | 'applications'
  | 'courses'
  | 'categories'
  | 'blog'
  | 'testimonials'
  | 'payments'
  | 'users'
  | 'certificates'
  | 'messages'
  | 'settings'
  | 'profile'
  | 'security'
  | 'logs';

const EDITORIAL_IMAGE_OPTIONS = [
  { label: 'Editorial Tech Studio', url: COURSE_IMAGES.blogTech },
  { label: 'Data & Cybersecurity', url: COURSE_IMAGES.blogData },
  { label: 'Career & Credentials', url: COURSE_IMAGES.blogCareer },
  { label: 'Waxbaro Learning Space', url: COURSE_IMAGES.aboutStudio },
  { label: 'Software Engineering', url: COURSE_IMAGES.web },
  { label: 'Data Modeling', url: COURSE_IMAGES.data },
];

async function compressImageToDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPEG, or WebP image.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });
    const maxWidth = 960;
    const scale = img.width > maxWidth ? maxWidth / img.width : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processing is unavailable in this browser.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.8);
    if (dataUrl.length > 340000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.62);
    }
    if (dataUrl.length > 340000) {
      throw new Error('Image is still too large after compression. Please use a smaller image or URL.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

async function compressAvatarToDataUrl(file: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) {
    throw new Error('Please upload a PNG, JPEG, or WebP portrait image.');
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Could not read the selected image file.'));
      el.src = objectUrl;
    });
    const maxDim = 360;
    const scale = Math.max(img.width, img.height) > maxDim ? maxDim / Math.max(img.width, img.height) : 1;
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * scale));
    canvas.height = Math.max(1, Math.round(img.height * scale));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas image processing is unavailable in this browser.');
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    let dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    if (dataUrl.length > 170000) {
      dataUrl = canvas.toDataURL('image/jpeg', 0.65);
    }
    if (dataUrl.length > 175000) {
      throw new Error('Portrait image is too large after compression. Please choose a smaller photo.');
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export function AdminDashboardPage({
  categories,
  onCatalogChanged,
}: {
  categories: Category[];
  onCatalogChanged: () => void;
}) {
  const { firebaseUser, profile, authReady, hasAdminClaim, refreshUserSession, logout } = useAuth();
  const { search, navigate } = useRouter();
  const { notify } = useToast();

  const [tab, setTab] = useState<AdminTab>(() => {
    const q = new URLSearchParams(search).get('tab');
    if (q === 'profile') return 'profile';
    if (q === 'testimonials') return 'testimonials';
    if (q === 'security') return 'security';
    return 'overview';
  });

  useEffect(() => {
    const q = new URLSearchParams(search).get('tab');
    if (q === 'profile') {
      setTab('profile');
    } else if (q === 'testimonials') {
      setTab('testimonials');
    } else if (q === 'security') {
      setTab('security');
    }
  }, [search]);
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [applications, setApplications] = useState<InstructorApplication[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [enrollments, setEnrollments] = useState<Enrollment[]>([]);
  const [payments, setPayments] = useState<Payment[]>([]);
  const [certificates, setCertificates] = useState<Certificate[]>([]);
  const [messages, setMessages] = useState<ContactMessage[]>([]);
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [blogCategories, setBlogCategories] = useState<BlogCategory[]>([]);
  const [blogArticles, setBlogArticles] = useState<BlogArticle[]>([]);
  const [testimonials, setTestimonials] = useState<Testimonial[]>([]);
  const [subscribers, setSubscribers] = useState<NewsletterSubscription[]>([]);
  const [securityMonitor, setSecurityMonitor] = useState<SecurityMonitorResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [seeding, setSeeding] = useState(false);
  const [refreshingClaim, setRefreshingClaim] = useState(false);
  const [showBootstrapForm, setShowBootstrapForm] = useState(false);
  const [bootstrapSecret, setBootstrapSecret] = useState('');
  const [claimingBootstrap, setClaimingBootstrap] = useState(false);
  const [migratingClaim, setMigratingClaim] = useState(false);
  const [processingAppId, setProcessingAppId] = useState<string | null>(null);

  // Course Category Form
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');

  // Blog Category Form
  const [bCatName, setBCatName] = useState('');
  const [bCatDesc, setBCatDesc] = useState('');

  // Blog Article Editor Form
  const [editingArticleId, setEditingArticleId] = useState<string | null>(null);
  const [artTitle, setArtTitle] = useState('');
  const [artSlug, setArtSlug] = useState('');
  const [artSlugTouched, setArtSlugTouched] = useState(false);
  const [artCategoryId, setArtCategoryId] = useState('');
  const [artAuthorName, setArtAuthorName] = useState('');
  const [artAuthorTitle, setArtAuthorTitle] = useState('');
  const [artExcerpt, setArtExcerpt] = useState('');
  const [artContent, setArtContent] = useState('');
  const [artFeaturedImage, setArtFeaturedImage] = useState(COURSE_IMAGES.blogTech);
  const [artStatus, setArtStatus] = useState<BlogArticleStatus>('published');
  const [artScheduledFor, setArtScheduledFor] = useState('');
  const [artFeatured, setArtFeatured] = useState(false);
  const [artViewsCount, setArtViewsCount] = useState<number>(0);
  const [savingArticle, setSavingArticle] = useState(false);
  const [seedingBlog, setSeedingBlog] = useState(false);

  // Testimonial Editor Form
  const [editingTestimonialId, setEditingTestimonialId] = useState<string | null>(null);
  const [testAuthorName, setTestAuthorName] = useState('');
  const [testAuthorRole, setTestAuthorRole] = useState('');
  const [testOrganization, setTestOrganization] = useState('');
  const [testCourseTitle, setTestCourseTitle] = useState('');
  const [testOutcome, setTestOutcome] = useState('');
  const [testQuote, setTestQuote] = useState('');
  const [testAvatarUrl, setTestAvatarUrl] = useState('');
  const [testRating, setTestRating] = useState<number>(5);
  const [testFeatured, setTestFeatured] = useState(true);
  const [testStatus, setTestStatus] = useState<TestimonialStatus>('published');
  const [savingTestimonial, setSavingTestimonial] = useState(false);

  // Settings Form
  const [siteName, setSiteName] = useState('Waxbaro');
  const [tagline, setTagline] = useState('Learn. Teach. Grow.');
  const [supportEmail, setSupportEmail] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactLocation, setContactLocation] = useState('');
  const [socialLinkedin, setSocialLinkedin] = useState('');
  const [socialYoutube, setSocialYoutube] = useState('');
  const [socialTwitter, setSocialTwitter] = useState('');
  const [allowInstructorSignups, setAllowInstructorSignups] = useState(true);

  const loadAll = async () => {
    if (!auth.currentUser || !hasAdminClaim) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [u, a, c, e, p, certs, msgs, l, pubSettings, bCats, bArts, subs, tests, secMon] = await Promise.all([
        listAllUsersAdmin(),
        listAllInstructorApplicationsAdmin(),
        listAllCoursesAdmin(),
        listAllEnrollmentsAdmin(),
        listAllPaymentsAdmin(),
        listAllCertificatesAdmin(),
        listContactMessagesAdmin(),
        listAuditLogsAdmin(),
        getPublicPlatformSettings(),
        listBlogCategories().catch(() => []),
        listAllBlogArticlesAdmin().catch(() => []),
        listNewsletterSubscribersAdmin().catch(() => []),
        listAllTestimonialsAdmin().catch(() => []),
        fetchSecurityMonitorAdmin().catch(() => null),
      ]);
      if (!auth.currentUser) return;
      setUsers(u);
      setApplications(a);
      setCourses(c);
      setEnrollments(e);
      setPayments(p);
      setCertificates(certs);
      setMessages(msgs);
      setLogs(l);
      setBlogCategories(bCats);
      setBlogArticles(bArts);
      setSubscribers(subs);
      setTestimonials(tests);
      if (secMon) setSecurityMonitor(secMon);

      if (bCats.length > 0 && !artCategoryId) {
        setArtCategoryId(bCats[0].categoryId);
      }
      if (pubSettings) {
        setSiteName(pubSettings.siteName);
        setTagline(pubSettings.tagline);
        setSupportEmail(pubSettings.supportEmail || '');
        setContactPhone(pubSettings.contactPhone || '');
        setContactLocation(pubSettings.contactLocation || '');
        setSocialLinkedin(pubSettings.socialLinkedin || '');
        setSocialYoutube(pubSettings.socialYoutube || '');
        setSocialTwitter(pubSettings.socialTwitter || '');
        setAllowInstructorSignups(pubSettings.allowInstructorSignups);
      }
    } catch (err) {
      if (auth.currentUser) {
        notify(parseFriendlyError(err), 'error');
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser || !profile || !auth.currentUser) {
      setLoading(false);
      return;
    }
    if (profile.role !== 'admin') {
      setLoading(false);
      return;
    }
    setArtAuthorName((prev) => prev || profile.fullName);
    setArtAuthorTitle((prev) => prev || profile.headline || 'Waxbaro Editorial Team');
    if (!hasAdminClaim) {
      setLoading(false);
      return;
    }
    loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authReady, firebaseUser, profile, hasAdminClaim]);

  useEffect(() => {
    if (!authReady) return;
    if (!firebaseUser || (profile && profile.role !== 'admin')) {
      void reportSecurityAttempt({
        threatType: 'unauthorized_admin_probe',
        targetPath: '/admin',
        attemptedEmail: firebaseUser?.email || undefined,
        indicator: firebaseUser
          ? `Non-admin (${profile?.role || 'student'}) attempted to open /admin console`
          : 'Unauthenticated visitor attempted to open /admin console',
      });
    }
  }, [authReady, firebaseUser, profile]);

  if (!authReady) {
    return (
      <main className="bg-[#F8FAFC] min-h-[82vh] py-8">
        <div className="max-w-[1360px] mx-auto px-4 sm:px-6">
          <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
        </div>
      </main>
    );
  }

  if (!firebaseUser || !profile) return null;

  if (profile.role !== 'admin') {
    return (
      <main className="py-16 max-w-xl mx-auto px-4 text-center">
        <h1 className="font-display text-2xl font-bold text-[#0F172A]">Administrator Access Only</h1>
        <p className="mt-2 text-sm text-[#334155]">
          This console is restricted to verified platform administrators.
        </p>
        <button
          type="button"
          onClick={() => navigate('/student')}
          className="mt-5 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg"
        >
          Return to Student Dashboard
        </button>
      </main>
    );
  }

  const totalStudents = users.filter((u) => u.role === 'student').length;
  const totalInstructors = users.filter((u) => u.role === 'instructor').length;
  const pendingApps = applications.filter((a) => a.status === 'pending');
  const pendingCourses = courses.filter((c) => c.status === 'pending_review');
  const verifiedRevenue = payments
    .filter((p) => p.status === 'verified')
    .reduce((sum, p) => sum + p.amount, 0);

  const resetArticleForm = () => {
    setEditingArticleId(null);
    setArtTitle('');
    setArtSlug('');
    setArtSlugTouched(false);
    setArtCategoryId(blogCategories[0]?.categoryId || '');
    setArtAuthorName(profile.fullName);
    setArtAuthorTitle(profile.headline || 'Waxbaro Editorial Team');
    setArtExcerpt('');
    setArtContent('');
    setArtFeaturedImage(COURSE_IMAGES.blogTech);
    setArtStatus('published');
    setArtScheduledFor('');
    setArtFeatured(false);
    setArtViewsCount(0);
  };

  const startEditingArticle = (art: BlogArticle) => {
    setEditingArticleId(art.articleId);
    setArtTitle(art.title);
    setArtSlug(art.slug);
    setArtSlugTouched(true);
    setArtCategoryId(art.categoryId);
    setArtAuthorName(art.authorName);
    setArtAuthorTitle(art.authorTitle || '');
    setArtExcerpt(art.excerpt);
    setArtContent(art.content);
    setArtFeaturedImage(art.featuredImage || '');
    setArtStatus(art.status);
    setArtScheduledFor(art.scheduledFor || '');
    setArtFeatured(Boolean(art.featured));
    setArtViewsCount(art.viewsCount || 0);
  };

  const resetTestimonialForm = () => {
    setEditingTestimonialId(null);
    setTestAuthorName('');
    setTestAuthorRole('');
    setTestOrganization('');
    setTestCourseTitle('');
    setTestOutcome('');
    setTestQuote('');
    setTestAvatarUrl('');
    setTestRating(5);
    setTestFeatured(true);
    setTestStatus('published');
  };

  const startEditingTestimonial = (item: Testimonial) => {
    setEditingTestimonialId(item.testimonialId);
    setTestAuthorName(item.authorName);
    setTestAuthorRole(item.authorRole);
    setTestOrganization(item.organization || '');
    setTestCourseTitle(item.courseTitle || '');
    setTestOutcome(item.outcome || '');
    setTestQuote(item.quote);
    setTestAvatarUrl(item.avatarUrl || '');
    setTestRating(item.rating);
    setTestFeatured(Boolean(item.featured));
    setTestStatus(item.status);
  };

  const handleTestimonialAvatarUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressAvatarToDataUrl(file);
      setTestAvatarUrl(compressed);
      notify('Author portrait optimized and ready.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to process portrait image.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveTestimonial = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = testimonialSchema.safeParse({
      authorName: testAuthorName,
      authorRole: testAuthorRole,
      organization: testOrganization,
      courseTitle: testCourseTitle,
      outcome: testOutcome,
      quote: testQuote,
      avatarUrl: testAvatarUrl,
      rating: testRating,
      featured: testFeatured,
      status: testStatus,
    });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }

    setSavingTestimonial(true);
    try {
      const isNew = !editingTestimonialId;
      const testimonialId = editingTestimonialId || generateSafeId('test');
      await saveTestimonialAdmin(
        {
          testimonialId,
          authorId: profile.uid,
          ...parsed.data,
        },
        isNew
      );
      resetTestimonialForm();
      await loadAll();
      onCatalogChanged();
      notify(
        isNew
          ? parsed.data.status === 'published'
            ? 'Testimonial published to Home page.'
            : 'Testimonial saved as draft.'
          : 'Testimonial updated.'
      );
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSavingTestimonial(false);
    }
  };

  const handleInitializeStarterCatalog = async () => {
    setSeeding(true);
    try {
      await initializeStarterCatalogAdmin(profile);
      await loadAll();
      onCatalogChanged();
      notify('Starter categories, settings, courses, and blog content initialized in Firestore.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSeeding(false);
    }
  };

  const handleInitializeStarterBlog = async () => {
    setSeedingBlog(true);
    try {
      await initializeBlogStarterContentAdmin(profile);
      await loadAll();
      onCatalogChanged();
      notify('Default 7 blog categories and starter editorial articles initialized.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSeedingBlog(false);
    }
  };

  const handleSaveCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = slugify(catName);
    const parsed = categorySchema.safeParse({ name: catName, slug, description: catDesc });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    try {
      await saveCategory({
        categoryId: generateSafeId('cat'),
        ...parsed.data,
      });
      setCatName('');
      setCatDesc('');
      onCatalogChanged();
      notify('Category saved.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleSaveBlogCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = slugify(bCatName);
    const parsed = blogCategorySchema.safeParse({ name: bCatName, slug, description: bCatDesc });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    try {
      const categoryId = generateSafeId('bcat');
      await saveBlogCategoryAdmin({
        categoryId,
        ...parsed.data,
      });
      setBCatName('');
      setBCatDesc('');
      if (!artCategoryId) setArtCategoryId(categoryId);
      await loadAll();
      onCatalogChanged();
      notify('Blog category saved.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    }
  };

  const handleFeaturedImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const compressed = await compressImageToDataUrl(file);
      setArtFeaturedImage(compressed);
      notify('Image uploaded and optimized for publishing.');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to process image.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleSaveBlogArticle = async (e: React.FormEvent) => {
    e.preventDefault();
    const selectedCategory = blogCategories.find((c) => c.categoryId === artCategoryId);
    const computedSlug = slugify(artSlug || artTitle);
    const parsed = blogArticleSchema.safeParse({
      title: artTitle,
      slug: computedSlug,
      excerpt: artExcerpt,
      content: artContent,
      featuredImage: artFeaturedImage,
      categoryId: artCategoryId,
      categoryName: selectedCategory?.name || '',
      authorName: artAuthorName || profile.fullName,
      authorTitle: artAuthorTitle,
      status: artStatus,
      featured: artFeatured,
      scheduledFor: artStatus === 'scheduled' ? artScheduledFor : '',
    });

    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }

    if (parsed.data.status === 'scheduled' && !parsed.data.scheduledFor) {
      notify('Please choose a future publication date and time for scheduled articles.', 'error');
      return;
    }

    setSavingArticle(true);
    try {
      const isNew = !editingArticleId;
      const articleId = editingArticleId || generateSafeId('art');
      await saveBlogArticleAdmin(
        {
          articleId,
          ...parsed.data,
          authorId: profile.uid,
          readingTimeMinutes: estimateReadingTime(parsed.data.content),
          viewsCount: artViewsCount,
        },
        isNew
      );
      resetArticleForm();
      await loadAll();
      onCatalogChanged();
      notify(isNew ? 'Blog article saved.' : 'Blog article updated.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setSavingArticle(false);
    }
  };

  return (
    <main className="bg-[#F8FAFC] min-h-[84vh] py-8">
      <div className="max-w-[1360px] mx-auto px-4 sm:px-6 grid grid-cols-1 lg:grid-cols-12 gap-6">
        <aside className="lg:col-span-3 space-y-4">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex items-center gap-3">
              <UserAvatar src={profile.photoURL} name={profile.fullName} size="md" />
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-[#0B7A82] uppercase">Admin Console</p>
                <h1 className="font-display text-base font-bold text-[#0F172A] truncate">
                  {profile.fullName}
                </h1>
                <p className="text-xs text-slate-500 truncate">{profile.email}</p>
              </div>
            </div>

            <nav className="mt-5 space-y-1">
              {[
                { id: 'overview' as const, label: 'Overview & Analytics', icon: ShieldCheck },
                {
                  id: 'security' as const,
                  label: `Security Attempts (${securityMonitor?.events.filter((ev) => ev.status !== 'resolved').length ?? 0})`,
                  icon: ShieldAlert,
                },
                { id: 'applications' as const, label: `Instructor Apps (${pendingApps.length})`, icon: UserCheck },
                { id: 'courses' as const, label: `Courses (${courses.length})`, icon: BookOpen },
                { id: 'categories' as const, label: `Categories (${categories.length})`, icon: FolderKanban },
                { id: 'blog' as const, label: `Blog & Newsletter (${blogArticles.length})`, icon: Newspaper },
                { id: 'testimonials' as const, label: `Testimonials (${testimonials.length})`, icon: MessageSquareQuote },
                { id: 'payments' as const, label: `Payments (${payments.length})`, icon: CreditCard },
                { id: 'users' as const, label: `Users (${users.length})`, icon: Users },
                { id: 'certificates' as const, label: `Certificates (${certificates.length})`, icon: Award },
                { id: 'messages' as const, label: `Contact Inbox (${messages.length})`, icon: Mail },
                { id: 'settings' as const, label: 'Platform Settings', icon: Settings },
                { id: 'profile' as const, label: 'My Profile', icon: UserCog },
                { id: 'logs' as const, label: 'Audit Logs', icon: FileText },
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

            <div className="mt-5 pt-4 border-t border-slate-100 space-y-2">
              <button
                type="button"
                onClick={() => navigate('/instructor')}
                className="w-full text-left px-3 py-1.5 text-xs font-semibold text-[#0B7A82] hover:underline"
              >
                Open Instructor Studio
              </button>
              <button
                type="button"
                onClick={async () => {
                  await logout();
                  navigate('/');
                }}
                className="w-full flex items-center gap-2 px-3 py-2 text-sm text-slate-600 hover:text-red-700"
              >
                <LogOut className="w-4 h-4" />
                Sign Out
              </button>
            </div>
          </div>
        </aside>

        <section className="lg:col-span-9 space-y-6">
          {!hasAdminClaim && (
            <div className="bg-amber-50 border border-amber-200 rounded-xl p-5 space-y-3">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-bold text-amber-950">
                    Administrator Custom Claim Required for Server Actions
                  </p>
                  <p className="mt-1 text-xs text-amber-900">
                    Your Firestore profile has admin access, but your Firebase Auth session token does not yet include the{' '}
                    <span className="font-mono font-semibold">admin</span> custom claim. Grant the claim via{' '}
                    <span className="font-mono">npx tsx scripts/grant-admin-claim.ts {profile.email}</span> (or the bootstrap token), then refresh your session.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={migratingClaim}
                    onClick={async () => {
                      setMigratingClaim(true);
                      try {
                        const result = await migrateExistingAdminClaim();
                        await refreshUserSession();
                        notify(
                          result.migratedInstructors > 0
                            ? `Admin custom claim activated (and ${result.migratedInstructors} instructor claim(s) migrated).`
                            : 'Administrator custom claim activated for your session.'
                        );
                      } catch (err) {
                        notify(parseFriendlyError(err), 'error');
                      } finally {
                        setMigratingClaim(false);
                      }
                    }}
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800 disabled:opacity-60"
                  >
                    {migratingClaim ? 'Activating...' : 'Activate Admin Claim'}
                  </button>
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
                    className="px-3.5 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
                  >
                    {refreshingClaim ? 'Refreshing...' : 'Refresh Session'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowBootstrapForm((v) => !v)}
                    className="px-3.5 py-2 text-xs font-semibold text-amber-900 bg-white border border-amber-300 rounded-lg hover:bg-amber-100"
                  >
                    {showBootstrapForm ? 'Hide Token Form' : 'Use Bootstrap Token'}
                  </button>
                </div>
              </div>

              {showBootstrapForm && (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!bootstrapSecret.trim()) return;
                    setClaimingBootstrap(true);
                    try {
                      await claimAdminBootstrapWithToken(bootstrapSecret);
                      await refreshUserSession();
                      setBootstrapSecret('');
                      setShowBootstrapForm(false);
                      notify('Administrator custom claim activated for this session.');
                    } catch (err) {
                      notify(parseFriendlyError(err), 'error');
                    } finally {
                      setClaimingBootstrap(false);
                    }
                  }}
                  className="pt-2 border-t border-amber-200 flex flex-col sm:flex-row gap-2"
                >
                  <input
                    type="password"
                    required
                    value={bootstrapSecret}
                    onChange={(e) => setBootstrapSecret(e.target.value)}
                    placeholder="Enter server ADMIN_BOOTSTRAP_TOKEN"
                    className="flex-1 h-9 px-3 text-xs border border-amber-300 rounded-lg bg-white"
                  />
                  <button
                    type="submit"
                    disabled={claimingBootstrap}
                    className="px-4 h-9 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800 disabled:opacity-60"
                  >
                    {claimingBootstrap ? 'Activating...' : 'Activate Admin Claim'}
                  </button>
                </form>
              )}
            </div>
          )}
          {loading ? (
            <div className="h-64 bg-white border border-slate-200 rounded-xl animate-pulse" />
          ) : (
            <>
              {tab === 'overview' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-2 sm:grid-cols-5 gap-4">
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Students</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                        {totalStudents}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Instructors</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                        {totalInstructors}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Courses</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0B7A82] tabular-nums">
                        {courses.length}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Enrollments</p>
                      <p className="mt-1 font-display text-2xl font-bold text-[#0F172A] tabular-nums">
                        {enrollments.length}
                      </p>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-5">
                      <p className="text-xs text-slate-500">Verified Revenue</p>
                      <p className="mt-1 font-display text-2xl font-bold text-emerald-700 tabular-nums">
                        {formatCurrency(verifiedRevenue)}
                      </p>
                    </div>
                  </div>

                  {courses.length === 0 && (
                    <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h2 className="font-display text-lg font-bold text-[#0F172A]">
                          Initialize Waxbaro Starter Catalog
                        </h2>
                        <p className="mt-1 text-sm text-[#334155]">
                          Create the core course categories, platform settings, starter courses, and editorial blog articles.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={seeding}
                        onClick={handleInitializeStarterCatalog}
                        className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap shrink-0"
                      >
                        {seeding ? 'Initializing...' : 'Initialize Starter Catalog'}
                      </button>
                    </div>
                  )}

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="bg-white border border-slate-200 rounded-xl p-6">
                      <h2 className="font-display text-base font-bold text-[#0F172A]">
                        Pending Instructor Applications ({pendingApps.length})
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Approve vetted applicants before granting course authoring permissions.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTab('applications')}
                        className="mt-4 text-xs font-semibold text-[#0B7A82] hover:underline"
                      >
                        Review Applications
                      </button>
                    </div>
                    <div className="bg-white border border-slate-200 rounded-xl p-6">
                      <h2 className="font-display text-base font-bold text-[#0F172A]">
                        Pending Course Approvals ({pendingCourses.length})
                      </h2>
                      <p className="mt-1 text-xs text-slate-500">
                        Review submitted curriculum drafts before publishing to the catalog.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTab('courses')}
                        className="mt-4 text-xs font-semibold text-[#0B7A82] hover:underline"
                      >
                        Review Courses
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {tab === 'applications' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">
                    Instructor Applications
                  </h2>
                  {applications.length === 0 ? (
                    <p className="text-sm text-slate-500">No applications submitted yet.</p>
                  ) : (
                    <div className="space-y-4">
                      {applications.map((app) => (
                        <div key={app.applicationId} className="p-5 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-2">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <h3 className="font-display font-bold text-[#0F172A]">{app.fullName}</h3>
                            <span className="font-mono text-xs uppercase font-semibold text-[#0B7A82]">
                              {app.status}
                            </span>
                          </div>
                          <p className="text-xs text-slate-600">
                            Expertise: {app.expertise} · Qualifications: {app.qualifications}
                          </p>
                          <p className="text-sm text-[#334155]">{app.biography}</p>
                          {app.status === 'pending' && (
                            <div className="pt-2 flex gap-2">
                              <button
                                type="button"
                                disabled={processingAppId === app.applicationId}
                                onClick={async () => {
                                  const targetId = app.applicationId || '';
                                  setProcessingAppId(targetId);
                                  try {
                                    await reviewInstructorApplicationAdmin(app, 'approved');
                                    await loadAll();
                                    onCatalogChanged();
                                    notify('Applicant approved as instructor.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  } finally {
                                    setProcessingAppId(null);
                                  }
                                }}
                                className="px-4 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60"
                              >
                                {processingAppId === app.applicationId ? 'Approving...' : 'Approve Instructor'}
                              </button>
                              <button
                                type="button"
                                disabled={processingAppId === app.applicationId}
                                onClick={async () => {
                                  const targetId = app.applicationId || '';
                                  setProcessingAppId(targetId);
                                  try {
                                    await reviewInstructorApplicationAdmin(app, 'rejected');
                                    await loadAll();
                                    notify('Application rejected.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  } finally {
                                    setProcessingAppId(null);
                                  }
                                }}
                                className="px-4 py-1.5 text-xs font-semibold text-red-700 border border-red-200 bg-white rounded-lg hover:bg-red-50 disabled:opacity-60"
                              >
                                {processingAppId === app.applicationId ? 'Processing...' : 'Reject'}
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'courses' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">Course Approvals &amp; Catalog</h2>
                  <div className="divide-y divide-slate-100">
                    {courses.map((c) => (
                      <div key={c.courseId} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                        <div>
                          <p className="font-display font-semibold text-[#0F172A]">{c.title}</p>
                          <p className="text-xs text-slate-500">
                            {c.instructorName} · {formatCurrency(c.price)} ·{' '}
                            <span className="font-mono uppercase text-[#0B7A82]">{c.status}</span>
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await updateCourseStatusAdmin(c.courseId, 'published', true);
                                await loadAll();
                                onCatalogChanged();
                                notify('Course approved and published.');
                              } catch (err) {
                                notify(parseFriendlyError(err), 'error');
                              }
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg"
                          >
                            Approve &amp; Publish
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await updateCourseStatusAdmin(c.courseId, 'unpublished', false);
                                await loadAll();
                                onCatalogChanged();
                                notify('Course unpublished.');
                              } catch (err) {
                                notify(parseFriendlyError(err), 'error');
                              }
                            }}
                            className="px-3 py-1.5 text-xs font-semibold text-slate-700 border border-slate-300 rounded-lg"
                          >
                            Unpublish
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'categories' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">Manage Categories</h2>
                  <form onSubmit={handleSaveCategory} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                    <input
                      type="text"
                      required
                      placeholder="Category name"
                      value={catName}
                      onChange={(e) => setCatName(e.target.value)}
                      className="sm:col-span-4 h-10 px-3 text-sm border border-slate-300 rounded-lg"
                    />
                    <input
                      type="text"
                      required
                      placeholder="Short description"
                      value={catDesc}
                      onChange={(e) => setCatDesc(e.target.value)}
                      className="sm:col-span-6 h-10 px-3 text-sm border border-slate-300 rounded-lg"
                    />
                    <button
                      type="submit"
                      className="sm:col-span-2 h-10 px-4 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg"
                    >
                      Add
                    </button>
                  </form>

                  <div className="divide-y divide-slate-100">
                    {categories.map((cat) => (
                      <div key={cat.categoryId} className="py-3 flex items-center justify-between gap-4 text-sm">
                        <div>
                          <p className="font-semibold text-[#0F172A]">{cat.name}</p>
                          <p className="text-xs text-slate-500">{cat.description}</p>
                        </div>
                        <button
                          type="button"
                          onClick={async () => {
                            try {
                              await deleteCategory(cat.categoryId);
                              onCatalogChanged();
                              notify('Category deleted.');
                            } catch (err) {
                              notify(parseFriendlyError(err), 'error');
                            }
                          }}
                          className="text-xs text-red-600 hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'blog' && (
                <div className="space-y-6">
                  {(blogCategories.length === 0 || blogArticles.length === 0) && (
                    <div className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                      <div>
                        <h2 className="font-display text-lg font-bold text-[#0F172A]">
                          Starter Blog Categories &amp; Articles
                        </h2>
                        <p className="mt-1 text-sm text-[#334155]">
                          Seed the 7 core categories (Technology, Programming, Computer Science, Cybersecurity, Data Analytics, Education, Career Development) and starter articles.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={seedingBlog}
                        onClick={handleInitializeStarterBlog}
                        className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap shrink-0"
                      >
                        {seedingBlog ? 'Initializing...' : 'Initialize Starter Blog'}
                      </button>
                    </div>
                  )}

                  {/* Blog Article Editor */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display text-xl font-bold text-[#0F172A]">
                          {editingArticleId ? 'Edit Blog Article' : 'Create Blog Article'}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Use <code className="font-mono">## Heading</code> and{' '}
                          <code className="font-mono">### Subheading</code> in markdown content to auto-generate the article Table of Contents.
                        </p>
                      </div>
                      {editingArticleId && (
                        <button
                          type="button"
                          onClick={resetArticleForm}
                          className="px-3 py-1.5 text-xs font-semibold text-[#334155] border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>

                    <form onSubmit={handleSaveBlogArticle} className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Article Title
                          </label>
                          <input
                            type="text"
                            required
                            value={artTitle}
                            onChange={(e) => {
                              const next = e.target.value;
                              setArtTitle(next);
                              if (!artSlugTouched) {
                                setArtSlug(slugify(next));
                              }
                            }}
                            placeholder="e.g., Designing Zero-Trust Learning Systems"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            URL Slug
                          </label>
                          <input
                            type="text"
                            required
                            value={artSlug}
                            onChange={(e) => {
                              setArtSlugTouched(true);
                              setArtSlug(slugify(e.target.value));
                            }}
                            placeholder="designing-zero-trust-learning-systems"
                            className="w-full h-10 px-3 text-sm font-mono border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Category
                          </label>
                          <select
                            required
                            value={artCategoryId}
                            onChange={(e) => setArtCategoryId(e.target.value)}
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="">Select category</option>
                            {blogCategories.map((cat) => (
                              <option key={cat.categoryId} value={cat.categoryId}>
                                {cat.name}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Author Name
                          </label>
                          <input
                            type="text"
                            required
                            value={artAuthorName}
                            onChange={(e) => setArtAuthorName(e.target.value)}
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Author Role / Title
                          </label>
                          <input
                            type="text"
                            value={artAuthorTitle}
                            onChange={(e) => setArtAuthorTitle(e.target.value)}
                            placeholder="Waxbaro Editorial Team"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                          Short Excerpt
                        </label>
                        <textarea
                          required
                          rows={2}
                          value={artExcerpt}
                          onChange={(e) => setArtExcerpt(e.target.value)}
                          placeholder="Concise summary displayed on article cards and search previews..."
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-semibold text-[#0F172A]">
                            Article Content (Markdown)
                          </label>
                          <span className="text-xs text-slate-500">
                            Est. {estimateReadingTime(artContent)} min read
                          </span>
                        </div>
                        <textarea
                          required
                          rows={9}
                          value={artContent}
                          onChange={(e) => setArtContent(e.target.value)}
                          placeholder="## Section Heading&#10;&#10;Write clear, practical paragraphs and bullet points..."
                          className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                        />
                      </div>

                      {/* Featured Image Picker + Upload */}
                      <div className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <p className="text-xs font-semibold text-[#0F172A]">
                            Featured Image
                          </p>
                          <label className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-white border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 whitespace-nowrap shrink-0">
                            Upload Image (PNG/JPG/WebP)
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              onChange={handleFeaturedImageUpload}
                              className="sr-only"
                            />
                          </label>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                          <div className="md:col-span-4 aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-white">
                            <SafeImage
                              src={artFeaturedImage || COURSE_IMAGES.blogTech}
                              fallbackLabel="Article cover preview"
                              alt="Article cover preview"
                              className="w-full h-full object-cover"
                            />
                          </div>
                          <div className="md:col-span-8 space-y-3">
                            <div>
                              <label className="block text-xs text-slate-600 mb-1">
                                Image URL or Uploaded Data URI
                              </label>
                              <input
                                type="text"
                                value={artFeaturedImage}
                                onChange={(e) => setArtFeaturedImage(e.target.value)}
                                placeholder="https://... or select an editorial image below"
                                className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
                              />
                            </div>
                            <div className="flex flex-wrap gap-2">
                              {EDITORIAL_IMAGE_OPTIONS.map((opt) => (
                                <button
                                  key={opt.url}
                                  type="button"
                                  onClick={() => setArtFeaturedImage(opt.url)}
                                  className={`px-2.5 py-1 text-xs rounded border transition-colors ${
                                    artFeaturedImage === opt.url
                                      ? 'border-[#0B7A82] bg-[#E6F5F6] text-[#0B7A82] font-semibold'
                                      : 'border-slate-300 bg-white text-slate-600 hover:bg-slate-50'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              ))}
                            </div>
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Publication Status
                          </label>
                          <select
                            value={artStatus}
                            onChange={(e) => setArtStatus(e.target.value as BlogArticleStatus)}
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="published">Publish Now</option>
                            <option value="draft">Save as Draft</option>
                            <option value="scheduled">Schedule Publication</option>
                          </select>
                        </div>

                        {artStatus === 'scheduled' && (
                          <div>
                            <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                              Publish Date &amp; Time
                            </label>
                            <input
                              type="datetime-local"
                              required
                              value={artScheduledFor}
                              onChange={(e) => setArtScheduledFor(e.target.value)}
                              className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                            />
                          </div>
                        )}

                        <label className="flex items-center gap-2 text-sm text-[#0F172A] h-10">
                          <input
                            type="checkbox"
                            checked={artFeatured}
                            onChange={(e) => setArtFeatured(e.target.checked)}
                          />
                          Feature on Blog Hero
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        <button
                          type="submit"
                          disabled={savingArticle}
                          className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 whitespace-nowrap shrink-0"
                        >
                          {savingArticle
                            ? 'Saving...'
                            : editingArticleId
                              ? 'Update Article'
                              : artStatus === 'draft'
                                ? 'Save Draft'
                                : artStatus === 'scheduled'
                                  ? 'Schedule Article'
                                  : 'Publish Article'}
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Published, Draft & Scheduled Articles List */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <h2 className="font-display text-xl font-bold text-[#0F172A]">
                      All Blog Articles ({blogArticles.length})
                    </h2>
                    {blogArticles.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        No articles created yet. Create an article above or initialize starter content.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {blogArticles.map((art) => (
                          <div
                            key={art.articleId}
                            className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                          >
                            <div className="min-w-0">
                              <p className="font-display font-semibold text-[#0F172A] truncate">
                                {art.title}
                              </p>
                              <p className="text-xs text-slate-500 mt-0.5">
                                <span className="font-mono uppercase font-semibold text-[#0B7A82]">
                                  {art.status}
                                </span>{' '}
                                · {art.categoryName} · {art.readingTimeMinutes} min read ·{' '}
                                {art.status === 'scheduled' && art.scheduledFor
                                  ? `Scheduled ${formatDate(art.scheduledFor)}`
                                  : formatDate(art.publishedAt || art.updatedAt)}
                                {art.featured ? ' · Featured' : ''}
                              </p>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditingArticle(art)}
                                className="px-3 py-1.5 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const nextStatus: BlogArticleStatus =
                                      art.status === 'published' ? 'draft' : 'published';
                                    await saveBlogArticleAdmin(
                                      {
                                        articleId: art.articleId,
                                        title: art.title,
                                        slug: art.slug,
                                        excerpt: art.excerpt,
                                        content: art.content,
                                        featuredImage: art.featuredImage,
                                        categoryId: art.categoryId,
                                        categoryName: art.categoryName,
                                        authorId: art.authorId,
                                        authorName: art.authorName,
                                        authorTitle: art.authorTitle,
                                        readingTimeMinutes: art.readingTimeMinutes,
                                        status: nextStatus,
                                        featured: art.featured,
                                        viewsCount: art.viewsCount,
                                      },
                                      false
                                    );
                                    await loadAll();
                                    onCatalogChanged();
                                    notify(
                                      nextStatus === 'published'
                                        ? 'Article published.'
                                        : 'Article moved to drafts.'
                                    );
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap shrink-0"
                              >
                                {art.status === 'published' ? 'Move to Draft' : 'Publish'}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await deleteBlogArticleAdmin(art.articleId);
                                    if (editingArticleId === art.articleId) resetArticleForm();
                                    await loadAll();
                                    onCatalogChanged();
                                    notify('Article deleted.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap shrink-0"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Blog Categories Manager */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <h2 className="font-display text-xl font-bold text-[#0F172A]">
                      Manage Blog Categories ({blogCategories.length})
                    </h2>
                    <form onSubmit={handleSaveBlogCategory} className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <input
                        type="text"
                        required
                        placeholder="Blog category name"
                        value={bCatName}
                        onChange={(e) => setBCatName(e.target.value)}
                        className="sm:col-span-4 h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                      <input
                        type="text"
                        required
                        placeholder="Short category description"
                        value={bCatDesc}
                        onChange={(e) => setBCatDesc(e.target.value)}
                        className="sm:col-span-6 h-10 px-3 text-sm border border-slate-300 rounded-lg"
                      />
                      <button
                        type="submit"
                        className="sm:col-span-2 h-10 px-4 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg whitespace-nowrap shrink-0"
                      >
                        Add Category
                      </button>
                    </form>

                    <div className="divide-y divide-slate-100">
                      {blogCategories.map((cat) => (
                        <div key={cat.categoryId} className="py-3 flex items-center justify-between gap-4 text-sm">
                          <div>
                            <p className="font-semibold text-[#0F172A]">{cat.name}</p>
                            <p className="text-xs text-slate-500">{cat.description}</p>
                          </div>
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await deleteBlogCategoryAdmin(cat.categoryId);
                                await loadAll();
                                onCatalogChanged();
                                notify('Blog category deleted.');
                              } catch (err) {
                                notify(parseFriendlyError(err), 'error');
                              }
                            }}
                            className="text-xs text-red-600 hover:underline whitespace-nowrap shrink-0"
                          >
                            Delete
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>

                  {/* Newsletter Subscribers */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <h2 className="font-display text-xl font-bold text-[#0F172A]">
                      Newsletter Subscribers ({subscribers.length})
                    </h2>
                    {subscribers.length === 0 ? (
                      <p className="text-sm text-slate-500">No newsletter subscriptions yet.</p>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead>
                            <tr className="border-b border-slate-200 text-xs text-slate-500">
                              <th className="py-2 pr-4">Email</th>
                              <th className="py-2 pr-4">Source</th>
                              <th className="py-2 pr-4">Status</th>
                              <th className="py-2">Subscribed</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-slate-100">
                            {subscribers.map((sub) => (
                              <tr key={sub.subscriptionId} className="h-10">
                                <td className="py-2 pr-4 font-medium text-[#0F172A]">{sub.email}</td>
                                <td className="py-2 pr-4 text-xs text-slate-600">{sub.source || 'website'}</td>
                                <td className="py-2 pr-4 font-mono text-xs text-emerald-700">{sub.status}</td>
                                <td className="py-2 text-xs text-slate-500">{formatDate(sub.createdAt)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'testimonials' && (
                <div className="space-y-6">
                  {/* Testimonial Composer */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="font-display text-xl font-bold text-[#0F172A]">
                          {editingTestimonialId ? 'Edit Home Testimonial' : 'Write a Home Page Testimonial'}
                        </h2>
                        <p className="text-xs text-slate-500 mt-0.5">
                          Published testimonials appear professionally in the Testimonials section on the Waxbaro Home page.
                        </p>
                      </div>
                      {editingTestimonialId && (
                        <button
                          type="button"
                          onClick={resetTestimonialForm}
                          className="px-3 py-1.5 text-xs font-semibold text-[#334155] border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                        >
                          Cancel Edit
                        </button>
                      )}
                    </div>

                    <form onSubmit={handleSaveTestimonial} className="space-y-4">
                      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Person Full Name
                          </label>
                          <input
                            type="text"
                            required
                            value={testAuthorName}
                            onChange={(e) => setTestAuthorName(e.target.value)}
                            placeholder="e.g., Amina Hassan"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Role / Title
                          </label>
                          <input
                            type="text"
                            required
                            value={testAuthorRole}
                            onChange={(e) => setTestAuthorRole(e.target.value)}
                            placeholder="e.g., Data Analyst or Graduate"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Organization / Cohort (Optional)
                          </label>
                          <input
                            type="text"
                            value={testOrganization}
                            onChange={(e) => setTestOrganization(e.target.value)}
                            placeholder="e.g., Mogadishu · Cohort 2026"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Course or Program Completed (Optional)
                          </label>
                          <input
                            type="text"
                            list="waxbaro-course-titles"
                            value={testCourseTitle}
                            onChange={(e) => setTestCourseTitle(e.target.value)}
                            placeholder="Select or type a course title"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                          <datalist id="waxbaro-course-titles">
                            {courses.map((c) => (
                              <option key={c.courseId} value={c.title} />
                            ))}
                          </datalist>
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Key Outcome / Impact (Optional)
                          </label>
                          <input
                            type="text"
                            value={testOutcome}
                            onChange={(e) => setTestOutcome(e.target.value)}
                            placeholder="e.g., Earned Verified Certificate · 96% Score"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>

                      <div>
                        <div className="flex items-center justify-between mb-1">
                          <label className="block text-xs font-semibold text-[#0F172A]">
                            Testimonial Quote
                          </label>
                          <span className="text-xs text-slate-500 tabular-nums">
                            {testQuote.length} / 800
                          </span>
                        </div>
                        <textarea
                          required
                          rows={4}
                          maxLength={800}
                          value={testQuote}
                          onChange={(e) => setTestQuote(e.target.value)}
                          placeholder="Write the learner, graduate, or educator testimonial..."
                          className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>

                      <div className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC] grid grid-cols-1 md:grid-cols-12 gap-4 items-center">
                        <div className="md:col-span-4 flex items-center gap-3">
                          <UserAvatar
                            src={testAvatarUrl}
                            name={testAuthorName || 'Waxbaro Member'}
                            size="lg"
                          />
                          <div className="space-y-1.5">
                            <p className="text-xs font-semibold text-[#0F172A]">Author Portrait</p>
                            <div className="flex flex-wrap items-center gap-2">
                              <label className="inline-flex items-center px-3 py-1.5 text-xs font-semibold text-[#0B7A82] bg-white border border-slate-300 rounded-lg cursor-pointer hover:bg-slate-50 whitespace-nowrap shrink-0">
                                Upload Photo
                                <input
                                  type="file"
                                  accept="image/png,image/jpeg,image/webp"
                                  onChange={handleTestimonialAvatarUpload}
                                  className="sr-only"
                                />
                              </label>
                              {testAvatarUrl && (
                                <button
                                  type="button"
                                  onClick={() => setTestAvatarUrl('')}
                                  className="text-xs text-slate-500 hover:text-red-600"
                                >
                                  Clear
                                </button>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="md:col-span-8">
                          <label className="block text-xs text-slate-600 mb-1">
                            Portrait Image URL (Optional — initials avatar shown if left blank)
                          </label>
                          <input
                            type="text"
                            value={testAvatarUrl}
                            onChange={(e) => setTestAvatarUrl(e.target.value)}
                            placeholder="https://... or upload portrait photo"
                            className="w-full h-9 px-3 text-xs border border-slate-300 rounded-lg bg-white"
                          />
                        </div>
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 items-end">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Rating ({testRating} / 5)
                          </label>
                          <div className="h-10 px-3 border border-slate-300 rounded-lg bg-white flex items-center gap-1.5">
                            {[1, 2, 3, 4, 5].map((star) => (
                              <button
                                key={star}
                                type="button"
                                aria-label={`Rate ${star} stars`}
                                onClick={() => setTestRating(star)}
                                className="p-0.5 transition-transform hover:scale-110"
                              >
                                <Star
                                  className={`w-4 h-4 ${
                                    star <= testRating
                                      ? 'fill-[#F59E0B] text-[#F59E0B]'
                                      : 'text-slate-300'
                                  }`}
                                />
                              </button>
                            ))}
                            <span className="ml-auto text-xs font-semibold text-slate-600 tabular-nums">
                              {testRating}.0
                            </span>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">
                            Visibility Status
                          </label>
                          <select
                            value={testStatus}
                            onChange={(e) => setTestStatus(e.target.value as TestimonialStatus)}
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg bg-white"
                          >
                            <option value="published">Published on Home</option>
                            <option value="draft">Save as Draft</option>
                          </select>
                        </div>

                        <label className="flex items-center gap-2 text-sm text-[#0F172A] h-10">
                          <input
                            type="checkbox"
                            checked={testFeatured}
                            onChange={(e) => setTestFeatured(e.target.checked)}
                          />
                          Feature first on Home Page
                        </label>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-2">
                        <button
                          type="submit"
                          disabled={savingTestimonial}
                          className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 whitespace-nowrap shrink-0"
                        >
                          {savingTestimonial
                            ? 'Saving...'
                            : editingTestimonialId
                              ? 'Update Testimonial'
                              : testStatus === 'published'
                                ? 'Publish Testimonial'
                                : 'Save Draft'}
                        </button>
                      </div>
                    </form>
                  </div>

                  {/* Testimonials List */}
                  <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                    <h2 className="font-display text-xl font-bold text-[#0F172A]">
                      All Testimonials ({testimonials.length})
                    </h2>
                    {testimonials.length === 0 ? (
                      <p className="text-sm text-slate-500">
                        No testimonials written yet. Use the composer above to publish your first testimonial to the Home page.
                      </p>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {testimonials.map((item) => (
                          <div
                            key={item.testimonialId}
                            className="py-4 flex flex-col md:flex-row md:items-start justify-between gap-4"
                          >
                            <div className="flex items-start gap-3.5 min-w-0">
                              <UserAvatar
                                src={item.avatarUrl}
                                name={item.authorName}
                                size="md"
                              />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                                  <p className="font-display font-semibold text-[#0F172A]">
                                    {item.authorName}
                                  </p>
                                  <span className="text-xs text-slate-500">
                                    · {item.authorRole}
                                    {item.organization ? ` (${item.organization})` : ''}
                                  </span>
                                </div>
                                <p className="text-xs text-slate-500 mt-0.5 tabular-nums">
                                  <span
                                    className={`font-mono uppercase font-semibold ${
                                      item.status === 'published' ? 'text-[#0B7A82]' : 'text-amber-700'
                                    }`}
                                  >
                                    {item.status}
                                  </span>
                                  {' · '}
                                  <span className="font-semibold text-[#F59E0B]">{item.rating}.0 / 5</span>
                                  {item.featured ? ' · Featured' : ''}
                                  {item.courseTitle ? ` · ${item.courseTitle}` : ''}
                                  {item.outcome ? ` · ${item.outcome}` : ''}
                                </p>
                                <p className="mt-2 text-sm text-[#334155] leading-relaxed">
                                  &ldquo;{item.quote}&rdquo;
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() => startEditingTestimonial(item)}
                                className="px-3 py-1.5 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    const nextStatus: TestimonialStatus =
                                      item.status === 'published' ? 'draft' : 'published';
                                    await saveTestimonialAdmin(
                                      {
                                        testimonialId: item.testimonialId,
                                        authorId: item.authorId,
                                        authorName: item.authorName,
                                        authorRole: item.authorRole,
                                        organization: item.organization,
                                        courseTitle: item.courseTitle,
                                        outcome: item.outcome,
                                        quote: item.quote,
                                        avatarUrl: item.avatarUrl,
                                        rating: item.rating,
                                        featured: item.featured,
                                        status: nextStatus,
                                      },
                                      false
                                    );
                                    await loadAll();
                                    onCatalogChanged();
                                    notify(
                                      nextStatus === 'published'
                                        ? 'Testimonial published.'
                                        : 'Testimonial moved to drafts.'
                                    );
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] whitespace-nowrap shrink-0"
                              >
                                {item.status === 'published' ? 'Move to Draft' : 'Publish'}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await deleteTestimonialAdmin(item.testimonialId);
                                    if (editingTestimonialId === item.testimonialId) {
                                      resetTestimonialForm();
                                    }
                                    await loadAll();
                                    onCatalogChanged();
                                    notify('Testimonial deleted.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap shrink-0"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'payments' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">
                    Payments &amp; Enrollment Verification
                  </h2>
                  {payments.length === 0 ? (
                    <p className="text-sm text-slate-500">No payment records submitted yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {payments.map((p) => (
                        <div key={p.paymentId} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-sm">
                          <div>
                            <p className="font-semibold text-[#0F172A]">
                              {formatCurrency(p.amount)} · {p.provider.toUpperCase()}
                            </p>
                            <p className="text-xs font-mono text-slate-500">
                              Ref: {p.transactionId} · Course: {p.courseId} · Status: {p.status}
                            </p>
                          </div>
                          {p.status === 'pending_verification' && (
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await verifyAndActivatePaymentAdmin(p, true);
                                    await loadAll();
                                    notify('Payment verified and enrollment activated.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg"
                              >
                                Verify &amp; Enroll
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await verifyAndActivatePaymentAdmin(p, false);
                                    await loadAll();
                                    notify('Payment marked failed.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1.5 text-xs font-semibold text-red-700 border border-red-200 rounded-lg"
                              >
                                Decline
                              </button>
                            </div>
                          )}
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'users' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">User Management</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead>
                        <tr className="border-b border-slate-200 text-xs text-slate-500">
                          <th className="py-2 pr-4">Name</th>
                          <th className="py-2 pr-4">Email</th>
                          <th className="py-2 pr-4">Role</th>
                          <th className="py-2 pr-4">Status</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {users.map((u) => (
                          <tr key={u.uid} className="h-12">
                            <td className="py-2 pr-4 font-medium text-[#0F172A]">
                              <div className="flex items-center gap-2.5">
                                <UserAvatar src={u.photoURL} name={u.fullName} size="xs" />
                                <span className="truncate">{u.fullName}</span>
                              </div>
                            </td>
                            <td className="py-2 pr-4 text-slate-600">{u.email}</td>
                            <td className="py-2 pr-4 font-mono text-xs">{u.role}</td>
                            <td className="py-2 pr-4 font-mono text-xs">{u.status}</td>
                            <td className="py-2">
                              <div className="flex items-center gap-2">
                                <select
                                  aria-label={`Change role for ${u.fullName}`}
                                  value={u.role}
                                  disabled={u.uid === profile?.uid}
                                  onChange={async (e) => {
                                    try {
                                      await updateUserRoleStatusAdmin(u, e.target.value as UserRole, u.status);
                                      await loadAll();
                                      onCatalogChanged();
                                      notify('User role updated.');
                                    } catch (err) {
                                      notify(parseFriendlyError(err), 'error');
                                    }
                                  }}
                                  className="text-xs border border-slate-300 rounded px-2 py-1 bg-white disabled:opacity-50"
                                >
                                  <option value="student">student</option>
                                  <option value="instructor">instructor</option>
                                  <option value="admin">admin</option>
                                </select>
                                {u.uid !== profile?.uid && (
                                  <button
                                    type="button"
                                    onClick={async () => {
                                      const nextStatus = u.status === 'suspended' ? 'active' : 'suspended';
                                      try {
                                        await updateUserRoleStatusAdmin(u, u.role, nextStatus);
                                        await loadAll();
                                        onCatalogChanged();
                                        notify(
                                          nextStatus === 'suspended'
                                            ? `${u.fullName} suspended and active tokens revoked.`
                                            : `${u.fullName} reactivated.`
                                        );
                                      } catch (err) {
                                        notify(parseFriendlyError(err), 'error');
                                      }
                                    }}
                                    className={`px-2.5 py-1 text-xs font-semibold rounded border ${
                                      u.status === 'suspended'
                                        ? 'text-emerald-700 border-emerald-200 bg-emerald-50 hover:bg-emerald-100'
                                        : 'text-red-700 border-red-200 bg-red-50 hover:bg-red-100'
                                    }`}
                                  >
                                    {u.status === 'suspended' ? 'Reactivate' : 'Suspend'}
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'certificates' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">Issued Certificates</h2>
                  {certificates.length === 0 ? (
                    <p className="text-sm text-slate-500">No certificates issued yet.</p>
                  ) : (
                    <div className="divide-y divide-slate-100 text-sm">
                      {certificates.map((cert) => (
                        <div key={cert.certificateId} className="py-3 flex items-center justify-between gap-4">
                          <div>
                            <p className="font-semibold text-[#0F172A]">
                              {cert.studentName} — {cert.courseTitle}
                            </p>
                            <p className="text-xs font-mono text-slate-500">
                              {cert.certificateNumber} · {cert.verificationCode}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => navigate(`/verify/${cert.verificationCode}`)}
                            className="text-xs font-semibold text-[#0B7A82] hover:underline"
                          >
                            Verify
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {tab === 'messages' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">Contact Messages</h2>
                  {messages.length === 0 ? (
                    <p className="text-sm text-slate-500">No contact inquiries yet.</p>
                  ) : (
                    <div className="space-y-3">
                      {messages.map((m) => {
                        const isResolved = m.status === 'resolved';
                        return (
                          <div key={m.messageId} className="p-4 rounded-xl border border-slate-200 bg-[#F8FAFC]">
                            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                              <span className="font-semibold text-[#0F172A]">
                                {m.name} ({m.email})
                              </span>
                              <span className="font-mono uppercase">
                                {isResolved ? 'Resolved' : 'New'} · {formatDate(m.createdAt)}
                              </span>
                            </div>
                            <p className="mt-1 font-semibold text-sm text-[#0F172A]">{m.subject}</p>
                            <p className="mt-1 text-sm text-[#334155] whitespace-pre-line">{m.body}</p>
                            <div className="mt-3 flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await updateContactMessageStatusAdmin(
                                      m.messageId,
                                      isResolved ? 'new' : 'resolved'
                                    );
                                    await loadAll();
                                    notify(isResolved ? 'Message reopened.' : 'Message marked resolved.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
                              >
                                {isResolved ? 'Reopen' : 'Mark Resolved'}
                              </button>
                              <button
                                type="button"
                                onClick={async () => {
                                  try {
                                    await deleteContactMessageAdmin(m.messageId);
                                    await loadAll();
                                    notify('Message deleted.');
                                  } catch (err) {
                                    notify(parseFriendlyError(err), 'error');
                                  }
                                }}
                                className="px-3 py-1 text-xs font-semibold text-red-700 bg-white border border-red-200 rounded-lg hover:bg-red-50 whitespace-nowrap shrink-0"
                              >
                                Delete
                              </button>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}

              {tab === 'settings' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">Platform Settings</h2>
                  <form
                    onSubmit={async (e) => {
                      e.preventDefault();
                      try {
                        await savePlatformSettingsAdmin({
                          settingId: 'public',
                          siteName,
                          tagline,
                          supportEmail: sanitizeEmail(supportEmail) || undefined,
                          contactPhone: contactPhone || undefined,
                          contactLocation: contactLocation || undefined,
                          socialLinkedin: sanitizeUrl(socialLinkedin) || undefined,
                          socialYoutube: sanitizeUrl(socialYoutube) || undefined,
                          socialTwitter: sanitizeUrl(socialTwitter) || undefined,
                          allowInstructorSignups,
                          defaultCurrency: 'USD',
                        });
                        onCatalogChanged();
                        notify('Platform settings saved.');
                      } catch (err) {
                        notify(parseFriendlyError(err), 'error');
                      }
                    }}
                    className="space-y-4 max-w-xl"
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div>
                        <label className="block text-xs font-semibold text-[#0F172A] mb-1">Site Name</label>
                        <input
                          type="text"
                          required
                          value={siteName}
                          onChange={(e) => setSiteName(e.target.value)}
                          className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#0F172A] mb-1">Tagline</label>
                        <input
                          type="text"
                          required
                          value={tagline}
                          onChange={(e) => setTagline(e.target.value)}
                          className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                    </div>

                    <div className="pt-2 border-t border-slate-100 space-y-4">
                      <h3 className="font-display text-sm font-bold text-[#0F172A]">
                        Public Contact &amp; Social Details
                      </h3>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">Support Email</label>
                          <input
                            type="email"
                            value={supportEmail}
                            onChange={(e) => setSupportEmail(e.target.value)}
                            placeholder="support@example.com"
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">Contact Phone</label>
                          <input
                            type="text"
                            value={contactPhone}
                            onChange={(e) => setContactPhone(e.target.value)}
                            placeholder="+252 ..."
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-[#0F172A] mb-1">Office Location</label>
                        <input
                          type="text"
                          value={contactLocation}
                          onChange={(e) => setContactLocation(e.target.value)}
                          placeholder="City, Country or Remote Operations"
                          className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                        />
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">LinkedIn URL</label>
                          <input
                            type="url"
                            value={socialLinkedin}
                            onChange={(e) => setSocialLinkedin(e.target.value)}
                            placeholder="https://linkedin.com/..."
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">YouTube URL</label>
                          <input
                            type="url"
                            value={socialYoutube}
                            onChange={(e) => setSocialYoutube(e.target.value)}
                            placeholder="https://youtube.com/..."
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-semibold text-[#0F172A] mb-1">X / Twitter URL</label>
                          <input
                            type="url"
                            value={socialTwitter}
                            onChange={(e) => setSocialTwitter(e.target.value)}
                            placeholder="https://x.com/..."
                            className="w-full h-10 px-3 text-sm border border-slate-300 rounded-lg"
                          />
                        </div>
                      </div>
                    </div>

                    <label className="flex items-center gap-2 text-sm text-[#0F172A]">
                      <input
                        type="checkbox"
                        checked={allowInstructorSignups}
                        onChange={(e) => setAllowInstructorSignups(e.target.checked)}
                      />
                      Accept new instructor applications
                    </label>
                    <button
                      type="submit"
                      className="px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg"
                    >
                      Save Settings
                    </button>
                  </form>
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
                  <ProfileEditorCard onSaved={loadAll} />
                </Suspense>
              )}

              {tab === 'security' && (
                <Suspense
                  fallback={
                    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
                      Loading security monitor...
                    </div>
                  }
                >
                  <SecurityMonitorPanel
                    monitor={securityMonitor}
                    loading={loading}
                    onRefresh={async () => {
                      const fresh = await fetchSecurityMonitorAdmin();
                      setSecurityMonitor(fresh);
                    }}
                    onJumpToUsers={() => setTab('users')}
                  />
                </Suspense>
              )}

              {tab === 'logs' && (
                <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
                  <h2 className="font-display text-xl font-bold text-[#0F172A]">Audit Logs</h2>
                  <div className="divide-y divide-slate-100 text-xs font-mono">
                    {logs.map((l) => (
                      <div key={l.logId} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-[#0F172A]">
                          {l.action} → {l.target}
                        </span>
                        <span className="text-slate-500">
                          Actor: {l.actorId.slice(0, 8)}… · {formatDate(l.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>
    </main>
  );
}
