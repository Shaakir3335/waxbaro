import React, { useState } from 'react';
import { AlertCircle, ArrowRight, CheckCircle2, Mail } from 'lucide-react';
import { useToast } from './Toast';
import { SafeImage } from './SafeImage';
import { UserAvatar } from './UserAvatar';
import { parseFriendlyError } from '../../lib/firebase/errors';
import { COURSE_IMAGES, formatDate } from '../../lib/utils/format';
import { newsletterSchema } from '../../lib/validations/schemas';
import { subscribeToNewsletter } from '../../services/lmsService';
import type { BlogArticle, PublicProfile } from '../../types/lms';

export interface BreadcrumbItem {
  label: string;
  path?: string;
}

export function Breadcrumbs({
  items,
  onNavigate,
}: {
  items: BreadcrumbItem[];
  onNavigate: (path: string) => void;
}) {
  return (
    <nav aria-label="Breadcrumb" className="text-xs text-slate-500">
      <ol className="flex flex-wrap items-center gap-2">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`} className="inline-flex items-center gap-2">
              {idx > 0 && <span aria-hidden="true">/</span>}
              {item.path && !isLast ? (
                <button
                  type="button"
                  onClick={() => onNavigate(item.path!)}
                  className="hover:text-[#0F172A] transition-colors"
                >
                  {item.label}
                </button>
              ) : (
                <span className={isLast ? 'text-[#0F172A] font-medium truncate max-w-[260px]' : ''}>
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function PageHeader({
  kicker,
  title,
  subtitle,
  breadcrumbs,
  onNavigate,
  action,
}: {
  kicker?: string;
  title: string;
  subtitle: string;
  breadcrumbs?: BreadcrumbItem[];
  onNavigate?: (path: string) => void;
  action?: React.ReactNode;
}) {
  return (
    <section className="bg-white border-b border-slate-200">
      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12 lg:py-14">
        {breadcrumbs && onNavigate && (
          <div className="mb-4">
            <Breadcrumbs items={breadcrumbs} onNavigate={onNavigate} />
          </div>
        )}
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="max-w-2xl">
            {kicker && <p className="text-sm font-medium text-[#0B7A82]">{kicker}</p>}
            <h1 className="mt-2 font-display text-3xl sm:text-4xl font-bold tracking-tight text-[#0F172A] [text-wrap:balance]">
              {title}
            </h1>
            <p className="mt-3 text-base sm:text-lg text-[#334155] leading-relaxed">{subtitle}</p>
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      </div>
    </section>
  );
}

export function InstructorCard({
  instructor,
  courseCount,
  onOpen,
}: {
  instructor: PublicProfile;
  courseCount: number;
  onOpen: (uid: string) => void;
}) {
  return (
    <article className="bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5">
      <div>
        <div className="flex items-start gap-4">
          <UserAvatar
            src={instructor.photoURL}
            name={instructor.fullName}
            size="lg"
            rounded="xl"
          />
          <div className="min-w-0 flex-1">
            <h3 className="font-display text-lg font-semibold text-[#0F172A] truncate">
              {instructor.fullName}
            </h3>
            <p className="text-xs font-medium text-slate-600 truncate">
              {instructor.headline || 'Waxbaro Certified Instructor'}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-xs text-slate-500 tabular-nums">
              <span className="font-medium text-[#0B7A82]">
                {courseCount} {courseCount === 1 ? 'Course' : 'Courses'}
              </span>
              {typeof instructor.studentCount === 'number' && instructor.studentCount > 0 && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{instructor.studentCount.toLocaleString()} Students</span>
                </>
              )}
            </div>
          </div>
        </div>

        {instructor.expertise && (
          <p className="mt-4 text-xs text-slate-500">
            <span className="font-medium text-[#0F172A]">Expertise:</span> {instructor.expertise}
          </p>
        )}

        <p className="mt-3 text-sm text-[#334155] line-clamp-3 leading-relaxed">
          {instructor.biography ||
            'Subject-matter educator developing structured online courses and graded coursework on Waxbaro.'}
        </p>
      </div>

      <button
        type="button"
        onClick={() => onOpen(instructor.uid)}
        className="mt-6 w-full py-2.5 px-4 text-sm font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors inline-flex items-center justify-center gap-1.5 whitespace-nowrap"
      >
        View Profile
        <ArrowRight className="w-4 h-4" />
      </button>
    </article>
  );
}

export function BlogCard({
  article,
  onOpen,
}: {
  article: BlogArticle;
  onOpen: (slug: string) => void;
}) {
  return (
    <article className="group bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5">
      <button
        type="button"
        onClick={() => onOpen(article.slug)}
        className="block aspect-[4/3] w-full bg-slate-100 overflow-hidden text-left"
      >
        <SafeImage
          src={article.featuredImage || COURSE_IMAGES.blogTech}
          alt={article.title}
          fallbackLabel={article.title}
          className="w-full h-full object-cover"
        />
      </button>

      <div className="p-6 flex-1 flex flex-col">
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span className="font-medium text-[#0B7A82]">{article.categoryName}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatDate(article.publishedAt || article.createdAt)}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{article.readingTimeMinutes} min read</span>
        </div>

        <button
          type="button"
          onClick={() => onOpen(article.slug)}
          className="mt-2.5 text-left"
        >
          <h3 className="font-display text-lg font-semibold text-[#0F172A] leading-snug group-hover:text-[#0B7A82] transition-colors line-clamp-2">
            {article.title}
          </h3>
        </button>

        <p className="mt-2 text-sm text-[#334155] line-clamp-3 flex-1 leading-relaxed">
          {article.excerpt}
        </p>

        <div className="mt-5 pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-slate-600 truncate">{article.authorName}</span>
          <button
            type="button"
            onClick={() => onOpen(article.slug)}
            className="text-xs font-semibold text-[#0B7A82] hover:text-[#09676E] inline-flex items-center gap-1 whitespace-nowrap shrink-0"
          >
            Read More
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </article>
  );
}

export function NewsletterForm({
  source = 'website',
  dark = false,
}: {
  source?: string;
  dark?: boolean;
}) {
  const { notify } = useToast();
  const [email, setEmail] = useState('');
  const [busy, setBusy] = useState(false);
  const [subscribed, setSubscribed] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsed = newsletterSchema.safeParse({ email });
    if (!parsed.success) {
      notify(parsed.error.issues[0].message, 'error');
      return;
    }
    setBusy(true);
    try {
      await subscribeToNewsletter(parsed.data.email, source);
      setSubscribed(true);
      setEmail('');
      notify('Subscribed to Waxbaro learning updates.');
    } catch (err) {
      notify(parseFriendlyError(err), 'error');
    } finally {
      setBusy(false);
    }
  };

  if (subscribed) {
    return (
      <div
        className={`rounded-lg px-4 py-3 text-sm inline-flex items-center gap-2 ${
          dark
            ? 'bg-slate-800 border border-slate-700 text-slate-100'
            : 'bg-emerald-50 border border-emerald-200 text-emerald-900'
        }`}
      >
        <CheckCircle2 className="w-4 h-4 text-[#0B7A82] shrink-0" />
        <span>You are subscribed. Watch your inbox for new courses and articles.</span>
      </div>
    );
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-2.5 w-full max-w-md">
      <div className="relative flex-1">
        <Mail className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="email"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="Enter your email address"
          aria-label="Newsletter email address"
          className={`w-full h-11 pl-10 pr-3 text-sm rounded-lg border focus:outline-none transition-colors ${
            dark
              ? 'bg-slate-900 border-slate-700 text-white placeholder:text-slate-400 focus:border-[#0B7A82]'
              : 'bg-white border-slate-300 text-[#0F172A] placeholder:text-slate-400 focus:border-[#0B7A82]'
          }`}
        />
      </div>
      <button
        type="submit"
        disabled={busy}
        className="h-11 px-5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
      >
        {busy ? 'Subscribing...' : 'Subscribe'}
      </button>
    </form>
  );
}

export function CardGridSkeleton({ count = 3 }: { count?: number }) {
  return (
    <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
      {Array.from({ length: count }).map((_, i) => (
        <div key={i} className="h-88 rounded-xl bg-white border border-slate-200 animate-pulse" />
      ))}
    </div>
  );
}

export function EmptyState({
  title,
  description,
  actionLabel,
  onAction,
}: {
  title: string;
  description: string;
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <div className="bg-white border border-slate-200 rounded-xl p-10 text-center">
      <h3 className="font-display text-lg font-semibold text-[#0F172A]">{title}</h3>
      <p className="mt-2 text-sm text-[#334155] max-w-md mx-auto leading-relaxed">{description}</p>
      {actionLabel && onAction && (
        <button
          type="button"
          onClick={onAction}
          className="mt-5 px-5 py-2.5 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] transition-colors"
        >
          {actionLabel}
        </button>
      )}
    </div>
  );
}

export function ErrorState({
  message,
  onRetry,
}: {
  message: string;
  onRetry?: () => void;
}) {
  return (
    <div className="bg-white border border-red-200 rounded-xl p-8 text-center">
      <AlertCircle className="w-7 h-7 text-red-600 mx-auto mb-2" />
      <p className="text-sm font-medium text-[#0F172A]">{message}</p>
      {onRetry && (
        <button
          type="button"
          onClick={onRetry}
          className="mt-4 px-4 py-2 text-xs font-semibold text-white bg-[#0F172A] rounded-lg hover:bg-slate-800"
        >
          Try Again
        </button>
      )}
    </div>
  );
}
