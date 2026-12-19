import { z } from 'zod';
import { parseYouTubeUrl } from '../utils/youtube';

export const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
export const SLUG_PATTERN = /^[a-z0-9-]+$/;

export const profileUpdateSchema = z.object({
  fullName: z.string().trim().min(2, 'Full name must be at least 2 characters').max(120),
  headline: z.string().trim().max(160).optional().default(''),
  biography: z.string().trim().max(2000).optional().default(''),
  expertise: z.string().trim().max(200).optional().default(''),
  photoURL: z.string().trim().max(180000).optional().default(''),
  logoUrl: z.string().trim().max(180000).optional().default(''),
  signatureUrl: z.string().trim().max(180000).optional().default(''),
});

export const instructorApplicationSchema = z.object({
  fullName: z.string().trim().min(2).max(120),
  expertise: z.string().trim().min(2, 'Please specify your subject area').max(200),
  qualifications: z.string().trim().min(5, 'Describe your academic or industry credentials').max(1000),
  experience: z.string().trim().min(5, 'Describe your teaching or mentoring experience').max(1500),
  biography: z.string().trim().min(20, 'Biography must be at least 20 characters').max(2500),
});

export const categorySchema = z.object({
  name: z.string().trim().min(2).max(80),
  slug: z.string().trim().min(2).max(80).regex(SLUG_PATTERN, 'Slug must use lowercase letters, numbers, and hyphens'),
  description: z.string().trim().min(5).max(400),
  imageUrl: z.string().trim().max(500).optional().default(''),
});

export const courseSchema = z.object({
  title: z.string().trim().min(4, 'Title must be at least 4 characters').max(140),
  slug: z.string().trim().max(160).optional().default(''),
  subtitle: z.string().trim().min(4, 'Subtitle must be at least 4 characters').max(240),
  description: z.string().trim().min(20, 'Description must be at least 20 characters').max(5000),
  categoryId: z.string().trim().min(1, 'Please select a category').max(128).regex(ID_PATTERN),
  level: z.enum(['Beginner', 'Intermediate', 'Advanced', 'All Levels']),
  language: z.string().trim().min(2).max(40),
  price: z.number().min(0).max(50000),
  durationMinutes: z.number().min(0).max(100000).optional().default(0),
  thumbnailUrl: z.string().trim().max(350000).optional().default(''),
  introVideoUrl: z.string().trim().max(500).optional().default(''),
  targetAudience: z.string().trim().max(500).optional().default(''),
  learningObjectives: z.array(z.string().trim().max(200)).max(15).optional().default([]),
  requirements: z.array(z.string().trim().max(200)).max(15).optional().default([]),
  materialsIncluded: z.array(z.string().trim().max(200)).max(25).optional().default([]),
  tags: z.array(z.string().trim().max(60)).max(20).optional().default([]),
  isPublicCourse: z.boolean().optional().default(true),
  scheduledFor: z.string().trim().max(64).optional().default(''),
  maxStudents: z.number().min(0).max(100000).optional().default(0),
  enrollmentDeadline: z.string().trim().max(64).optional().default(''),
  prerequisites: z.array(z.string().trim().max(128)).max(15).optional().default([]),
  courseAttachments: z
    .array(
      z.object({
        id: z.string().trim().min(1).max(128),
        name: z.string().trim().min(1).max(160),
        url: z.string().trim().min(1).max(800),
      })
    )
    .max(25)
    .optional()
    .default([]),
  contentDrip: z
    .object({
      enabled: z.boolean(),
      mode: z.enum(['sequential', 'days_after_enroll', 'date']),
      daysInterval: z.number().min(0).max(3650).optional(),
      unlockDate: z.string().trim().max(64).optional(),
    })
    .optional(),
  liveClass: z
    .object({
      enabled: z.boolean(),
      title: z.string().trim().max(160),
      scheduledAt: z.string().trim().max(64),
      meetingUrl: z.string().trim().max(800),
      durationMinutes: z.number().min(5).max(600).optional(),
      notes: z.string().trim().max(500).optional(),
    })
    .optional(),
  certificateEnabled: z.boolean().optional().default(true),
  certificateTemplate: z.enum(['classic', 'teal', 'minimal']).optional().default('teal'),
  certificateSubtitle: z.string().trim().max(240).optional().default(''),
  certificateLogoUrl: z.string().trim().max(180000).optional().default(''),
});

export const sectionSchema = z.object({
  title: z.string().trim().min(2).max(140),
  summary: z.string().trim().max(500).optional().default(''),
  order: z.number().min(0).max(500),
});

export const lessonSchema = z
  .object({
    sectionId: z.string().trim().min(1).max(128).regex(ID_PATTERN),
    title: z.string().trim().min(2, 'Lesson title must be at least 2 characters').max(160),
    description: z.string().trim().max(1000).optional().default(''),
    contentType: z.enum(['video', 'article']),
    videoProvider: z.enum(['youtube', 'none']).optional().default('none'),
    thumbnailUrl: z.string().trim().max(350000).optional().default(''),
    durationSeconds: z.number().min(0).max(86400).optional().default(0),
    order: z.number().min(0).max(1000),
    isPreview: z.boolean(),
    completionRule: z.enum(['manual', 'watch_80']).optional().default('manual'),
    videoUrl: z.string().trim().max(800).optional().default(''),
    textContent: z.string().trim().max(25000).optional().default(''),
  })
  .superRefine((data, ctx) => {
    if (data.contentType === 'video') {
      const yt = parseYouTubeUrl(data.videoUrl || '');
      if (!yt.valid) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['videoUrl'],
          message: yt.error,
        });
      }
    }
  });

export const quizSchema = z.object({
  sectionId: z.string().trim().min(1).max(128).regex(ID_PATTERN),
  title: z.string().trim().min(2).max(140),
  summary: z.string().trim().max(500).optional().default(''),
  passingScore: z.number().min(0).max(100),
  timeLimitMinutes: z.number().min(1).max(360),
  maxAttempts: z.number().min(1).max(50),
  randomizeQuestions: z.boolean().optional().default(false),
  isInteractive: z.boolean().optional().default(false),
  instantFeedback: z.boolean().optional().default(false),
});

const STORAGE_SUBMISSION_PATH_PATTERN =
  /^submissions\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9_-]{1,128}\/[a-zA-Z0-9._-]{1,180}$/;

export function isValidSubmissionFilePath(
  value: string,
  expected?: { courseId?: string; assignmentId?: string; studentId?: string }
): boolean {
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 500 || /\s/.test(trimmed) || trimmed.includes('..')) {
    return false;
  }
  if (!STORAGE_SUBMISSION_PATH_PATTERN.test(trimmed)) {
    return false;
  }
  if (expected) {
    const parts = trimmed.split('/');
    if (expected.courseId && parts[1] !== expected.courseId) return false;
    if (expected.assignmentId && parts[2] !== expected.assignmentId) return false;
    if (expected.studentId && parts[3] !== expected.studentId) return false;
  }
  return true;
}

export const assignmentSchema = z.object({
  title: z.string().trim().min(3).max(160),
  instructions: z.string().trim().min(10).max(4000),
  deadline: z.string().trim().min(4).max(64),
  requiresApproval: z.boolean().optional().default(true),
  passingGrade: z.number().min(0).max(100).optional().default(60),
});

export const submissionSchema = z.object({
  filePath: z
    .string()
    .trim()
    .min(10, 'Please upload a permitted assignment file.')
    .max(500)
    .refine((val) => isValidSubmissionFilePath(val), {
      message: 'Submission must be uploaded to the course assignment Storage path.',
    }),
  notes: z.string().trim().max(2000).optional().default(''),
});

export const reviewSchema = z.object({
  rating: z.number().min(1).max(5),
  comment: z.string().trim().min(5, 'Review must be at least 5 characters').max(1200),
});

export const contactSchema = z.object({
  name: z.string().trim().min(2, 'Please enter your full name').max(120),
  email: z.string().trim().email('Please enter a valid email address').max(180),
  subject: z.string().trim().min(2, 'Please enter a subject').max(160),
  body: z.string().trim().min(10, 'Message must be at least 10 characters').max(2500),
});

export const newsletterSchema = z.object({
  email: z.string().trim().email('Please enter a valid email address').max(180),
});

export const blogCategorySchema = z.object({
  name: z.string().trim().min(2, 'Category name must be at least 2 characters').max(80),
  slug: z.string().trim().min(2).max(80).regex(SLUG_PATTERN, 'Slug must use lowercase letters, numbers, and hyphens'),
  description: z.string().trim().min(5, 'Description must be at least 5 characters').max(400),
});

export const blogArticleSchema = z.object({
  title: z.string().trim().min(4, 'Article title must be at least 4 characters').max(180),
  slug: z.string().trim().min(3, 'Slug must be at least 3 characters').max(120).regex(SLUG_PATTERN, 'Slug must use lowercase letters, numbers, and hyphens'),
  excerpt: z.string().trim().min(10, 'Excerpt must be at least 10 characters').max(500),
  content: z.string().trim().min(40, 'Article content must be at least 40 characters').max(30000),
  featuredImage: z.string().trim().max(350000).optional().default(''),
  categoryId: z.string().trim().min(1, 'Please select a category').max(128).regex(ID_PATTERN),
  categoryName: z.string().trim().min(2).max(80),
  authorName: z.string().trim().min(2).max(120),
  authorTitle: z.string().trim().max(140).optional().default(''),
  status: z.enum(['draft', 'published', 'scheduled']),
  featured: z.boolean().optional().default(false),
  scheduledFor: z.string().trim().max(64).optional().default(''),
});

export const testimonialSchema = z.object({
  authorName: z.string().trim().min(2, 'Author name must be at least 2 characters').max(120),
  authorRole: z.string().trim().min(2, 'Role or title must be at least 2 characters').max(120),
  organization: z.string().trim().max(120).optional().default(''),
  courseTitle: z.string().trim().max(140).optional().default(''),
  outcome: z.string().trim().max(120).optional().default(''),
  quote: z.string().trim().min(15, 'Testimonial quote must be at least 15 characters').max(800, 'Testimonial quote must be 800 characters or fewer'),
  avatarUrl: z.string().trim().max(180000).optional().default(''),
  rating: z.number().int().min(1).max(5),
  featured: z.boolean().optional().default(false),
  status: z.enum(['draft', 'published']),
});

export function sanitizeUrl(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (!trimmed || /[\u0000-\u001F\u007F]/.test(trimmed)) return '';
  if (trimmed.startsWith('/') && !trimmed.startsWith('//') && !trimmed.startsWith('/\\')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return trimmed;
    }
  } catch {
    return '';
  }
  return '';
}

export function sanitizeEmail(email?: string): string {
  if (!email) return '';
  const trimmed = email.trim();
  if (
    !trimmed ||
    trimmed.length > 180 ||
    /[\u0000-\u001F\u007F\s?<>&"'\\]/.test(trimmed)
  ) {
    return '';
  }
  return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(trimmed) ? trimmed : '';
}

export function sanitizeImageUrl(url?: string): string {
  if (!url) return '';
  const trimmed = url.trim();
  if (/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(trimmed)) {
    return trimmed;
  }
  return sanitizeUrl(trimmed);
}

export interface PasswordStrengthResult {
  checks: {
    minLength: boolean;
    hasUpperAndLower: boolean;
    hasNumber: boolean;
    hasSpecial: boolean;
  };
  score: number;
  label: 'Too weak' | 'Fair' | 'Good' | 'Strong';
  isStrong: boolean;
  message: string;
}

export function evaluatePasswordStrength(password: string): PasswordStrengthResult {
  const checks = {
    minLength: password.length >= 8 && password.length <= 128,
    hasUpperAndLower: /[A-Z]/.test(password) && /[a-z]/.test(password),
    hasNumber: /[0-9]/.test(password),
    hasSpecial: /[^A-Za-z0-9\s]/.test(password),
  };

  const score = Object.values(checks).filter(Boolean).length;
  const isStrong = score === 4 && password === password.trim();

  let label: PasswordStrengthResult['label'] = 'Too weak';
  if (score === 2) label = 'Fair';
  else if (score === 3) label = 'Good';
  else if (score === 4) label = 'Strong';

  let message = '';
  if (!checks.minLength) {
    message = 'Password must be at least 8 characters long.';
  } else if (!checks.hasUpperAndLower) {
    message = 'Include both uppercase (A-Z) and lowercase (a-z) letters.';
  } else if (!checks.hasNumber) {
    message = 'Include at least one number (0-9).';
  } else if (!checks.hasSpecial) {
    message = 'Include at least one special character (for example ! @ # $ % & *).';
  } else if (password !== password.trim()) {
    message = 'Password cannot start or end with spaces.';
  }

  return { checks, score, label, isStrong, message };
}

export const strongPasswordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long.')
  .max(128, 'Password must be 128 characters or fewer.')
  .refine((val) => val === val.trim(), 'Password cannot start or end with spaces.')
  .refine((val) => /[A-Z]/.test(val) && /[a-z]/.test(val), 'Include both uppercase and lowercase letters.')
  .refine((val) => /[0-9]/.test(val), 'Include at least one number.')
  .refine((val) => /[^A-Za-z0-9\s]/.test(val), 'Include at least one special character.');

