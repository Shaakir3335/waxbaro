import { Bookmark } from 'lucide-react';
import { formatCurrency, formatMinutes } from '../../lib/utils/format';
import type { Category, Course } from '../../types/lms';
import { SafeImage } from '../ui/SafeImage';
import { UserAvatar } from '../ui/UserAvatar';

interface CourseCardProps {
  course: Course;
  category?: Category;
  instructorPhotoUrl?: string;
  onOpen: (courseId: string) => void;
  isWishlisted?: boolean;
  onToggleWishlist?: (courseId: string) => void;
}

export function CourseCard({
  course,
  category,
  instructorPhotoUrl,
  onOpen,
  isWishlisted,
  onToggleWishlist,
}: CourseCardProps) {
  return (
    <article className="group bg-white border border-slate-200 rounded-2xl overflow-hidden flex flex-col transition-transform duration-150 hover:-translate-y-0.5">
      <div className="relative aspect-[4/3] bg-slate-100 overflow-hidden">
        <button
          type="button"
          onClick={() => onOpen(course.courseId)}
          className="block w-full h-full text-left"
        >
          <SafeImage
            src={course.thumbnailUrl}
            alt={course.title}
            fallbackLabel={course.title}
            className="w-full h-full object-cover"
          />
        </button>
        {onToggleWishlist && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleWishlist(course.courseId);
            }}
            aria-label={isWishlisted ? 'Remove from wishlist' : 'Save to wishlist'}
            className={`absolute top-3 right-3 p-2 rounded-lg border transition-colors ${
              isWishlisted
                ? 'bg-[#0B7A82] text-white border-[#0B7A82]'
                : 'bg-white/95 text-slate-700 border-slate-200 hover:text-[#0B7A82]'
            }`}
          >
            <Bookmark className="w-4 h-4" fill={isWishlisted ? 'currentColor' : 'none'} />
          </button>
        )}
      </div>

      <div className="p-5 flex-1 flex flex-col">
        {/* Clean unboxed metadata with typographic separators */}
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-slate-500">
          <span className="font-medium text-[#0B7A82]">{category?.name || 'General'}</span>
          <span aria-hidden="true">·</span>
          <span>{course.level}</span>
          <span aria-hidden="true">·</span>
          <span className="tabular-nums">{formatMinutes(course.durationMinutes)}</span>
        </div>

        <button
          type="button"
          onClick={() => onOpen(course.courseId)}
          className="mt-2 text-left"
        >
          <h3 className="font-display text-lg font-semibold text-[#0F172A] leading-snug group-hover:text-[#0B7A82] transition-colors line-clamp-2">
            {course.title}
          </h3>
        </button>

        <p className="mt-2 text-sm text-[#334155] line-clamp-2 flex-1">{course.subtitle}</p>

        <div className="mt-4 pt-4 border-t border-slate-100 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 min-w-0">
            <UserAvatar src={instructorPhotoUrl} name={course.instructorName} size="xs" />
            <span className="text-xs font-medium text-slate-600 truncate">
              {course.instructorName}
            </span>
          </div>
          <span className="font-display text-base font-bold text-[#0F172A] tabular-nums shrink-0">
            {formatCurrency(course.price)}
          </span>
        </div>

        <button
          type="button"
          onClick={() => onOpen(course.courseId)}
          className="mt-4 w-full py-2.5 px-4 text-sm font-semibold text-white bg-[#0B7A82] rounded-lg hover:bg-[#09676E] transition-colors whitespace-nowrap"
        >
          Start Learning
        </button>
      </div>
    </article>
  );
}
