import React, { useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Copy, Search, Share2 } from 'lucide-react';
import { SafeImage } from '../components/ui/SafeImage';
import { useToast } from '../components/ui/Toast';
import {
  BlogCard,
  CardGridSkeleton,
  EmptyState,
  NewsletterForm,
  PageHeader,
} from '../components/ui/WebsiteBlocks';
import { useRouter } from '../hooks/useRouter';
import { COURSE_IMAGES, formatDate, slugify } from '../lib/utils/format';
import { usePageMeta } from '../lib/utils/seo';
import type { BlogArticle, BlogCategory } from '../types/lms';

interface BlogPageProps {
  articles: BlogArticle[];
  categories: BlogCategory[];
  loading: boolean;
  selectedSlug?: string;
}

const ARTICLES_PER_PAGE = 6;

interface TocHeading {
  id: string;
  text: string;
  level: 2 | 3;
}

function extractHeadings(content: string): TocHeading[] {
  const headings: TocHeading[] = [];
  content.split('\n').forEach((line) => {
    const h2 = line.match(/^##\s+(.+)$/);
    const h3 = line.match(/^###\s+(.+)$/);
    if (h2) {
      const text = h2[1].trim();
      headings.push({ id: slugify(text) || `sec-${headings.length}`, text, level: 2 });
    } else if (h3) {
      const text = h3[1].trim();
      headings.push({ id: slugify(text) || `sub-${headings.length}`, text, level: 3 });
    }
  });
  return headings;
}

function renderInlineText(text: string): React.ReactNode {
  const parts = text.split(/(\*\*[^*]+\*\*)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('**') && part.endsWith('**') && part.length > 4) {
      return (
        <strong key={idx} className="font-semibold text-[#0F172A]">
          {part.slice(2, -2)}
        </strong>
      );
    }
    return <React.Fragment key={idx}>{part}</React.Fragment>;
  });
}

function ArticleContentRenderer({ content }: { content: string }) {
  const blocks = content.split(/\n\n+/);
  return (
    <div className="space-y-5 text-base text-[#334155] leading-[1.75]">
      {blocks.map((block, idx) => {
        const trimmed = block.trim();
        if (!trimmed) return null;

        if (trimmed.startsWith('## ')) {
          const text = trimmed.slice(3).trim();
          return (
            <h2
              key={idx}
              id={slugify(text)}
              className="pt-4 font-display text-2xl font-bold text-[#0F172A] scroll-mt-24"
            >
              {text}
            </h2>
          );
        }

        if (trimmed.startsWith('### ')) {
          const text = trimmed.slice(4).trim();
          return (
            <h3
              key={idx}
              id={slugify(text)}
              className="pt-2 font-display text-xl font-semibold text-[#0F172A] scroll-mt-24"
            >
              {text}
            </h3>
          );
        }

        const lines = trimmed.split('\n').map((l) => l.trim());
        if (lines.every((l) => l.startsWith('- ') || l.startsWith('* '))) {
          return (
            <ul key={idx} className="list-disc pl-6 space-y-2">
              {lines.map((l, i) => (
                <li key={i}>{renderInlineText(l.slice(2).trim())}</li>
              ))}
            </ul>
          );
        }

        if (lines.every((l) => /^\d+\.\s+/.test(l))) {
          return (
            <ol key={idx} className="list-decimal pl-6 space-y-2">
              {lines.map((l, i) => (
                <li key={i}>{renderInlineText(l.replace(/^\d+\.\s+/, '').trim())}</li>
              ))}
            </ol>
          );
        }

        return (
          <p key={idx} className="whitespace-pre-line">
            {renderInlineText(trimmed)}
          </p>
        );
      })}
    </div>
  );
}

export function BlogPage({ articles, categories, loading, selectedSlug }: BlogPageProps) {
  const { navigate } = useRouter();
  const { notify } = useToast();

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const [copiedLink, setCopiedLink] = useState(false);

  const selectedArticle = selectedSlug
    ? articles.find((a) => a.slug === selectedSlug)
    : undefined;

  usePageMeta(
    selectedArticle
      ? {
          title: `${selectedArticle.title} | Waxbaro Blog`,
          description: selectedArticle.excerpt,
          path: `/blog/${selectedArticle.slug}`,
          ogType: 'article',
          structuredData: {
            '@context': 'https://schema.org',
            '@type': 'BlogPosting',
            headline: selectedArticle.title,
            description: selectedArticle.excerpt,
            author: {
              '@type': 'Person',
              name: selectedArticle.authorName,
            },
          },
        }
      : {
          title: 'Waxbaro Blog — Learn, Explore, and Stay Inspired',
          description:
            'Discover educational articles, technology insights, learning resources, and practical guides from Waxbaro.',
          path: '/blog',
          structuredData: {
            '@context': 'https://schema.org',
            '@type': 'Blog',
            name: 'Waxbaro Blog',
            description:
              'Educational articles, technology insights, learning resources, and practical guides.',
          },
        }
  );

  // Featured & Popular Articles
  const featuredArticle = useMemo(
    () => articles.find((a) => a.featured) || articles[0],
    [articles]
  );

  const popularArticles = useMemo(
    () =>
      [...articles]
        .sort((a, b) => (b.viewsCount || 0) - (a.viewsCount || 0))
        .slice(0, 4),
    [articles]
  );

  const filteredArticles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return articles.filter((a) => {
      if (selectedCategoryId !== 'all' && a.categoryId !== selectedCategoryId) {
        return false;
      }
      if (!q) return true;
      return [a.title, a.excerpt, a.categoryName, a.authorName]
        .filter(Boolean)
        .some((f) => f.toLowerCase().includes(q));
    });
  }, [articles, searchQuery, selectedCategoryId]);

  const totalPages = Math.max(1, Math.ceil(filteredArticles.length / ARTICLES_PER_PAGE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedArticles = filteredArticles.slice(
    (safePage - 1) * ARTICLES_PER_PAGE,
    safePage * ARTICLES_PER_PAGE
  );

  if (selectedSlug) {
    if (loading) {
      return (
        <main className="py-16 max-w-4xl mx-auto px-4">
          <CardGridSkeleton count={1} />
        </main>
      );
    }

    if (!selectedArticle) {
      return (
        <main className="bg-[#F8FAFC] min-h-[70vh] py-16">
          <div className="max-w-3xl mx-auto px-4">
            <EmptyState
              title="Article not found"
              description="This article may have been moved, unpublished, or is not yet live."
              actionLabel="Back to Blog"
              onAction={() => navigate('/blog')}
            />
          </div>
        </main>
      );
    }

    const headings = extractHeadings(selectedArticle.content);
    const relatedArticles = articles
      .filter((a) => a.articleId !== selectedArticle.articleId)
      .sort((a, b) => {
        const aSame = a.categoryId === selectedArticle.categoryId ? 1 : 0;
        const bSame = b.categoryId === selectedArticle.categoryId ? 1 : 0;
        return bSame - aSame;
      })
      .slice(0, 3);

    const shareUrl =
      typeof window !== 'undefined' ? `${window.location.origin}/blog/${selectedArticle.slug}` : '';

    const handleCopyLink = async () => {
      try {
        await navigator.clipboard.writeText(shareUrl);
        setCopiedLink(true);
        notify('Article link copied to clipboard.');
        window.setTimeout(() => setCopiedLink(false), 2000);
      } catch {
        notify('Unable to copy link automatically.', 'error');
      }
    };

    return (
      <main className="bg-[#F8FAFC] min-h-[75vh]">
        <PageHeader
          kicker={selectedArticle.categoryName}
          title={selectedArticle.title}
          subtitle={selectedArticle.excerpt}
          breadcrumbs={[
            { label: 'Home', path: '/' },
            { label: 'Blog', path: '/blog' },
            { label: selectedArticle.title },
          ]}
          onNavigate={navigate}
          action={
            <button
              type="button"
              onClick={() => navigate('/blog')}
              className="px-4 py-2 text-xs font-semibold text-[#0F172A] border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1.5 whitespace-nowrap"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              All Articles
            </button>
          }
        />

        <article className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12">
          {/* Article Meta & Social Sharing */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-6 border-b border-slate-200">
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="font-semibold text-[#0F172A]">{selectedArticle.authorName}</span>
              {selectedArticle.authorTitle && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{selectedArticle.authorTitle}</span>
                </>
              )}
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                {formatDate(selectedArticle.publishedAt || selectedArticle.createdAt)}
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">{selectedArticle.readingTimeMinutes} min read</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs text-slate-500 inline-flex items-center gap-1 mr-1">
                <Share2 className="w-3.5 h-3.5" />
                Share:
              </span>
              <button
                type="button"
                onClick={handleCopyLink}
                className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50 inline-flex items-center gap-1"
              >
                {copiedLink ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedLink ? 'Copied' : 'Copy Link'}
              </button>
              <a
                href={`https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(shareUrl)}`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                LinkedIn
              </a>
              <a
                href={`https://twitter.com/intent/tweet?text=${encodeURIComponent(selectedArticle.title)}&url=${encodeURIComponent(shareUrl)}`}
                target="_blank"
                rel="noreferrer"
                className="px-3 py-1.5 text-xs font-medium text-[#0F172A] bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                X
              </a>
            </div>
          </div>

          {/* Featured Image */}
          <div className="mt-8 aspect-[16/9] max-h-[480px] w-full rounded-xl overflow-hidden border border-slate-200 bg-slate-100">
            <SafeImage
              src={selectedArticle.featuredImage || COURSE_IMAGES.blogTech}
              alt={selectedArticle.title}
              fallbackLabel={selectedArticle.title}
              loading="eager"
              className="w-full h-full object-cover"
            />
          </div>

          {/* Article Body + Table of Contents */}
          <div className="mt-10 grid grid-cols-1 lg:grid-cols-12 gap-10 items-start">
            <div className="lg:col-span-8 bg-white border border-slate-200 rounded-xl p-6 sm:p-10">
              <ArticleContentRenderer content={selectedArticle.content} />
            </div>

            <aside className="lg:col-span-4 space-y-6 lg:sticky lg:top-24">
              {headings.length > 0 && (
                <div className="bg-white border border-slate-200 rounded-xl p-6">
                  <h2 className="font-display text-sm font-bold text-[#0F172A] uppercase tracking-wide">
                    Table of Contents
                  </h2>
                  <nav aria-label="Article table of contents" className="mt-4 space-y-2">
                    {headings.map((h) => (
                      <a
                        key={h.id}
                        href={`#${h.id}`}
                        className={`block text-sm text-[#334155] hover:text-[#0B7A82] transition-colors ${
                          h.level === 3 ? 'pl-4 text-xs' : 'font-medium'
                        }`}
                      >
                        {h.text}
                      </a>
                    ))}
                  </nav>
                </div>
              )}

              <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
                <h2 className="font-display text-sm font-bold text-[#0F172A]">About the Author</h2>
                <p className="font-semibold text-base text-[#0F172A]">{selectedArticle.authorName}</p>
                <p className="text-xs text-slate-500">
                  {selectedArticle.authorTitle || 'Waxbaro Editorial Contributor'}
                </p>
              </div>
            </aside>
          </div>

          {/* Related Articles */}
          {relatedArticles.length > 0 && (
            <section className="mt-16 pt-12 border-t border-slate-200">
              <h2 className="font-display text-2xl font-bold text-[#0F172A]">Related Articles</h2>
              <div className="mt-6 grid grid-cols-1 md:grid-cols-3 gap-6">
                {relatedArticles.map((rel) => (
                  <BlogCard
                    key={rel.articleId}
                    article={rel}
                    onOpen={(slug) => navigate(`/blog/${slug}`)}
                  />
                ))}
              </div>
            </section>
          )}
        </article>
      </main>
    );
  }

  return (
    <main className="bg-[#F8FAFC] min-h-[75vh]">
      <PageHeader
        kicker="Waxbaro Journal"
        title="Learn, Explore, and Stay Inspired"
        subtitle="Discover educational articles, technology insights, learning resources, and practical guides."
        breadcrumbs={[{ label: 'Home', path: '/' }, { label: 'Blog' }]}
        onNavigate={navigate}
      />

      <div className="max-w-[1200px] mx-auto px-4 sm:px-6 py-12 space-y-12">
        {/* Featured Article Spotlight */}
        {!loading && featuredArticle && selectedCategoryId === 'all' && !searchQuery.trim() && (
          <section className="bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 lg:grid-cols-12 items-stretch">
            <button
              type="button"
              onClick={() => navigate(`/blog/${featuredArticle.slug}`)}
              className="lg:col-span-6 min-h-[260px] bg-slate-100 overflow-hidden text-left"
            >
              <SafeImage
                src={featuredArticle.featuredImage || COURSE_IMAGES.blogTech}
                alt={featuredArticle.title}
                fallbackLabel={featuredArticle.title}
                loading="eager"
                className="w-full h-full object-cover"
              />
            </button>
            <div className="lg:col-span-6 p-6 sm:p-10 flex flex-col justify-center">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                <span className="font-semibold text-[#0B7A82]">Featured Article</span>
                <span aria-hidden="true">·</span>
                <span>{featuredArticle.categoryName}</span>
                <span aria-hidden="true">·</span>
                <span className="tabular-nums">{featuredArticle.readingTimeMinutes} min read</span>
              </div>
              <h2 className="mt-3 font-display text-2xl sm:text-3xl font-bold text-[#0F172A] [text-wrap:balance]">
                {featuredArticle.title}
              </h2>
              <p className="mt-3 text-sm sm:text-base text-[#334155] leading-relaxed">
                {featuredArticle.excerpt}
              </p>
              <div className="mt-6 flex items-center justify-between gap-4">
                <div className="text-xs text-slate-500">
                  <span className="font-semibold text-[#0F172A]">{featuredArticle.authorName}</span>
                  <span className="mx-1.5">·</span>
                  <span>{formatDate(featuredArticle.publishedAt || featuredArticle.createdAt)}</span>
                </div>
                <button
                  type="button"
                  onClick={() => navigate(`/blog/${featuredArticle.slug}`)}
                  className="px-4 py-2 text-xs font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] inline-flex items-center gap-1.5 whitespace-nowrap shrink-0"
                >
                  Read Article
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          </section>
        )}

        {/* Search & Category Tabs */}
        <section className="space-y-4">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/60 rounded-lg">
              <button
                type="button"
                onClick={() => {
                  setSelectedCategoryId('all');
                  setCurrentPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  selectedCategoryId === 'all'
                    ? 'bg-white text-[#0F172A] shadow-sm'
                    : 'text-[#334155] hover:text-[#0F172A]'
                }`}
              >
                All Topics
              </button>
              {categories.map((cat) => (
                <button
                  key={cat.categoryId}
                  type="button"
                  onClick={() => {
                    setSelectedCategoryId(cat.categoryId);
                    setCurrentPage(1);
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    selectedCategoryId === cat.categoryId
                      ? 'bg-white text-[#0F172A] shadow-sm'
                      : 'text-[#334155] hover:text-[#0F172A]'
                  }`}
                >
                  {cat.name}
                </button>
              ))}
            </div>

            <div className="relative w-full md:w-72 shrink-0">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                  setCurrentPage(1);
                }}
                placeholder="Search articles..."
                aria-label="Search blog articles"
                className="w-full h-10 pl-10 pr-3 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-[#0B7A82]"
              />
            </div>
          </div>
        </section>

        {/* Main Content Grid + Popular Sidebar */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          <div className="lg:col-span-8 space-y-8">
            <h2 className="font-display text-2xl font-bold text-[#0F172A]">Latest Articles</h2>

            {loading ? (
              <CardGridSkeleton count={4} />
            ) : paginatedArticles.length === 0 ? (
              <EmptyState
                title="No matching articles found"
                description="Published educational articles will appear here once created by Waxbaro administrators."
                actionLabel={selectedCategoryId !== 'all' || searchQuery ? 'Reset Filters' : undefined}
                onAction={
                  selectedCategoryId !== 'all' || searchQuery
                    ? () => {
                        setSelectedCategoryId('all');
                        setSearchQuery('');
                        setCurrentPage(1);
                      }
                    : undefined
                }
              />
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
                  {paginatedArticles.map((article) => (
                    <BlogCard
                      key={article.articleId}
                      article={article}
                      onOpen={(slug) => navigate(`/blog/${slug}`)}
                    />
                  ))}
                </div>

                {/* Pagination */}
                {totalPages > 1 && (
                  <nav
                    aria-label="Blog pagination"
                    className="flex items-center justify-between pt-6 border-t border-slate-200"
                  >
                    <button
                      type="button"
                      disabled={safePage <= 1}
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      className="px-4 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg disabled:opacity-40"
                    >
                      Previous
                    </button>
                    <div className="flex items-center gap-1.5">
                      {Array.from({ length: totalPages }, (_, i) => i + 1).map((pageNum) => (
                        <button
                          key={pageNum}
                          type="button"
                          onClick={() => setCurrentPage(pageNum)}
                          className={`w-9 h-9 text-xs font-semibold rounded-lg tabular-nums ${
                            safePage === pageNum
                              ? 'bg-[#0B7A82] text-white'
                              : 'bg-white text-[#334155] border border-slate-300 hover:bg-slate-50'
                          }`}
                        >
                          {pageNum}
                        </button>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={safePage >= totalPages}
                      onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                      className="px-4 py-2 text-xs font-semibold text-[#0F172A] bg-white border border-slate-300 rounded-lg disabled:opacity-40"
                    >
                      Next
                    </button>
                  </nav>
                )}
              </>
            )}
          </div>

          {/* Popular Articles + Newsletter Sidebar */}
          <aside className="lg:col-span-4 space-y-6">
            <div className="bg-white border border-slate-200 rounded-xl p-6">
              <h2 className="font-display text-lg font-bold text-[#0F172A]">Popular Articles</h2>
              {popularArticles.length === 0 ? (
                <p className="mt-3 text-sm text-slate-500">Popular articles appear once published.</p>
              ) : (
                <div className="mt-4 divide-y divide-slate-100">
                  {popularArticles.map((pop, i) => (
                    <button
                      key={pop.articleId}
                      type="button"
                      onClick={() => navigate(`/blog/${pop.slug}`)}
                      className="w-full py-3.5 text-left group flex items-start gap-3"
                    >
                      <span className="font-mono text-xs font-semibold text-[#0B7A82] pt-0.5 tabular-nums">
                        0{i + 1}.
                      </span>
                      <div className="min-w-0">
                        <p className="text-xs text-slate-500">{pop.categoryName}</p>
                        <p className="mt-0.5 text-sm font-semibold text-[#0F172A] group-hover:text-[#0B7A82] line-clamp-2">
                          {pop.title}
                        </p>
                      </div>
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="bg-[#0F172A] text-white rounded-xl p-6 space-y-3">
              <h2 className="font-display text-lg font-bold text-white">Weekly Study Dispatch</h2>
              <p className="text-xs text-slate-300 leading-relaxed">
                Get new educational guides and course updates delivered directly to your inbox.
              </p>
              <NewsletterForm source="blog" dark />
            </div>
          </aside>
        </div>
      </div>
    </main>
  );
}
