export type UserRole = 'student' | 'instructor' | 'admin';
export type UserStatus = 'active' | 'suspended' | 'pending';
export type CourseLevel = 'Beginner' | 'Intermediate' | 'Advanced' | 'All Levels';
export type CourseStatus = 'draft' | 'pending_review' | 'published' | 'unpublished' | 'rejected';
export type QuestionType = 'multiple_choice' | 'multiple_answers' | 'true_false' | 'short_answer';
export type PaymentProvider = 'stripe' | 'paypal' | 'evc_plus' | 'zaad' | 'sahal';
export type PaymentStatus = 'pending_verification' | 'verified' | 'failed' | 'refunded';
export type CertificateTemplate = 'classic' | 'teal' | 'minimal';
export type ContentDripMode = 'sequential' | 'days_after_enroll' | 'date';

export interface UserProfile {
  uid: string;
  fullName: string;
  email: string;
  photoURL?: string;
  logoUrl?: string;
  signatureUrl?: string;
  headline?: string;
  biography?: string;
  role: UserRole;
  status: UserStatus;
  createdAt: unknown;
}

export interface PublicProfile {
  uid: string;
  fullName: string;
  photoURL?: string;
  logoUrl?: string;
  headline?: string;
  biography?: string;
  expertise?: string;
  qualifications?: string;
  experience?: string;
  studentCount?: number;
  role: UserRole;
  updatedAt: unknown;
}

export interface InstructorApplication {
  applicationId?: string;
  userId: string;
  fullName: string;
  qualifications: string;
  biography: string;
  experience: string;
  expertise?: string;
  status: 'pending' | 'approved' | 'rejected';
  submittedAt: unknown;
  reviewedAt?: unknown;
  reviewedBy?: string;
}

export interface Category {
  categoryId: string;
  name: string;
  slug: string;
  description: string;
  imageUrl?: string;
}

export interface CourseContentDrip {
  enabled: boolean;
  mode: ContentDripMode;
  daysInterval?: number;
  unlockDate?: string;
}

export interface CourseAttachment {
  id: string;
  name: string;
  url: string;
}

export interface CourseLiveClass {
  enabled: boolean;
  title: string;
  scheduledAt: string;
  meetingUrl: string;
  durationMinutes?: number;
  notes?: string;
}

export interface Course {
  courseId: string;
  instructorId: string;
  instructorName: string;
  title: string;
  slug?: string;
  subtitle: string;
  description: string;
  thumbnailUrl?: string;
  introVideoUrl?: string;
  categoryId: string;
  level: CourseLevel;
  language: string;
  price: number;
  durationMinutes?: number;
  learningObjectives?: string[];
  requirements?: string[];
  materialsIncluded?: string[];
  targetAudience?: string;
  tags?: string[];
  isPublicCourse?: boolean;
  scheduledFor?: string;
  contentDrip?: CourseContentDrip;
  maxStudents?: number;
  enrollmentDeadline?: string;
  prerequisites?: string[];
  courseAttachments?: CourseAttachment[];
  liveClass?: CourseLiveClass;
  certificateEnabled?: boolean;
  certificateTemplate?: CertificateTemplate;
  certificateSubtitle?: string;
  certificateLogoUrl?: string;
  status: CourseStatus;
  featured?: boolean;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface CourseSection {
  sectionId: string;
  courseId: string;
  title: string;
  summary?: string;
  order: number;
}

export type VideoProvider = 'youtube' | 'none';
export type LessonCompletionRule = 'manual' | 'watch_80';

export interface LessonMeta {
  lessonId: string;
  courseId: string;
  sectionId: string;
  title: string;
  description?: string;
  contentType: 'video' | 'article';
  videoProvider?: VideoProvider;
  thumbnailUrl?: string;
  durationSeconds: number;
  duration?: number;
  order: number;
  isPreview: boolean;
  completionRule?: LessonCompletionRule;
  createdAt?: unknown;
}

export interface LessonContent {
  lessonId: string;
  courseId: string;
  videoProvider?: VideoProvider;
  videoId?: string;
  videoUrl?: string;
  textContent?: string;
}

export interface LessonResource {
  resourceId: string;
  courseId: string;
  lessonId: string;
  fileName: string;
  storagePath: string;
  fileType: string;
}

export interface Quiz {
  quizId: string;
  courseId: string;
  sectionId: string;
  title: string;
  summary?: string;
  passingScore: number;
  timeLimitMinutes: number;
  maxAttempts: number;
  randomizeQuestions?: boolean;
  isInteractive?: boolean;
  instantFeedback?: boolean;
}

export interface QuizQuestion {
  questionId: string;
  quizId: string;
  questionText: string;
  questionType: QuestionType;
  options?: string[];
  points: number;
  sealedKey?: string;
}

export interface QuizAttempt {
  attemptId: string;
  quizId: string;
  courseId: string;
  instructorId?: string;
  studentId: string;
  score: number;
  status: 'passed' | 'failed';
  submittedAt: unknown;
}

export interface Assignment {
  assignmentId: string;
  courseId: string;
  title: string;
  instructions: string;
  deadline: string;
  requiresApproval?: boolean;
  passingGrade?: number;
}

export interface Submission {
  submissionId: string;
  assignmentId: string;
  courseId: string;
  instructorId?: string;
  studentId: string;
  studentName: string;
  filePath: string;
  notes?: string;
  status: 'submitted' | 'graded';
  grade?: number;
  feedback?: string;
  submittedAt: unknown;
}

export interface Enrollment {
  enrollmentId: string;
  studentId: string;
  courseId: string;
  instructorId?: string;
  status: 'active' | 'completed' | 'refunded';
  paymentId: string;
  lastLessonId?: string;
  enrolledAt: unknown;
}

export interface LessonProgress {
  progressId: string;
  studentId: string;
  courseId: string;
  lessonId: string;
  completed: boolean;
  lastPosition: number;
  watchedPercent?: number;
  watchedSeconds?: number;
  sessionStartedAtMs?: number;
  lastHeartbeatAtMs?: number;
  updatedAt: unknown;
}

export interface Review {
  reviewId: string;
  courseId: string;
  studentId: string;
  studentName: string;
  rating: number;
  comment: string;
  createdAt: unknown;
}

export interface Payment {
  paymentId: string;
  studentId: string;
  courseId: string;
  amount: number;
  currency: 'USD';
  provider: PaymentProvider;
  transactionId: string;
  status: PaymentStatus;
  createdAt: unknown;
}

export interface Certificate {
  certificateId: string;
  studentId: string;
  studentName: string;
  courseId: string;
  courseTitle: string;
  instructorId?: string;
  instructorName: string;
  instructorLogoUrl?: string;
  instructorSignatureUrl?: string;
  certificateNumber: string;
  verificationCode: string;
  certificateTemplate?: CertificateTemplate;
  certificateSubtitle?: string;
  issuedAt: unknown;
}

export interface AppNotification {
  notificationId: string;
  userId: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: unknown;
}

export interface WishlistItem {
  wishlistId: string;
  studentId: string;
  courseId: string;
  createdAt: unknown;
}

export interface AuditLog {
  logId: string;
  actorId: string;
  action: string;
  target: string;
  createdAt: unknown;
}

export type SecurityThreatType =
  | 'sql_injection'
  | 'xss_attempt'
  | 'nosql_injection'
  | 'path_traversal'
  | 'command_injection'
  | 'failed_login'
  | 'brute_force'
  | 'unauthorized_admin_probe'
  | 'rate_limit_exceeded'
  | 'invalid_token'
  | 'webhook_tamper'
  | 'suspicious_request';

export type SecurityThreatSeverity = 'critical' | 'high' | 'medium' | 'low';
export type SecurityEventStatus = 'blocked' | 'detected' | 'resolved';

export interface SecurityAttemptEvent {
  eventId: string;
  threatType: SecurityThreatType;
  severity: SecurityThreatSeverity;
  status: SecurityEventStatus;
  actionTaken: string;
  targetPath: string;
  httpMethod: string;
  attemptedEmail?: string;
  actorUid?: string;
  actorRole?: string;
  deviceName: string;
  browser: string;
  os: string;
  isAutomated: boolean;
  ipMasked: string;
  ipHash: string;
  location: string;
  timezone?: string;
  indicator: string;
  payloadSnippet?: string;
  attemptCount: number;
  createdAt: string;
}

export interface SecurityBlockRule {
  ipHash: string;
  ipMasked: string;
  reason: string;
  blockedAt: string;
  expiresAt: string | null;
  blockedByUid: string;
}

export interface ContactMessage {
  messageId: string;
  name: string;
  email: string;
  subject: string;
  body: string;
  status?: 'new' | 'resolved';
  createdAt: unknown;
}

export interface PlatformSettings {
  settingId: string;
  siteName: string;
  tagline: string;
  supportEmail?: string;
  contactPhone?: string;
  contactLocation?: string;
  socialLinkedin?: string;
  socialYoutube?: string;
  socialTwitter?: string;
  allowInstructorSignups: boolean;
  defaultCurrency: 'USD';
  updatedAt: unknown;
}

export interface BlogCategory {
  categoryId: string;
  name: string;
  slug: string;
  description: string;
}

export type BlogArticleStatus = 'draft' | 'published' | 'scheduled';

export interface BlogArticle {
  articleId: string;
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  featuredImage?: string;
  categoryId: string;
  categoryName: string;
  authorId: string;
  authorName: string;
  authorTitle?: string;
  readingTimeMinutes: number;
  status: BlogArticleStatus;
  featured?: boolean;
  viewsCount?: number;
  publishedAt?: unknown;
  scheduledFor?: string;
  createdAt: unknown;
  updatedAt: unknown;
}

export interface NewsletterSubscription {
  subscriptionId: string;
  email: string;
  source?: string;
  status: 'active' | 'unsubscribed';
  createdAt: unknown;
}

export type TestimonialStatus = 'draft' | 'published';

export interface Testimonial {
  testimonialId: string;
  authorId: string;
  authorName: string;
  authorRole: string;
  organization?: string;
  courseTitle?: string;
  outcome?: string;
  quote: string;
  avatarUrl?: string;
  rating: number;
  featured: boolean;
  status: TestimonialStatus;
  createdAt: unknown;
  updatedAt: unknown;
}
