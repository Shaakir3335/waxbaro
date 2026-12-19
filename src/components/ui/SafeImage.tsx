import { useEffect, useState } from 'react';
import { BookOpen } from 'lucide-react';
import { sanitizeImageUrl } from '../../lib/validations/schemas';

interface SafeImageProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackLabel?: string;
  loading?: 'lazy' | 'eager';
}

export function SafeImage({
  src,
  alt,
  className = '',
  fallbackLabel,
  loading = 'lazy',
}: SafeImageProps) {
  const safeSrc = sanitizeImageUrl(src);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [safeSrc]);

  if (!safeSrc || failed) {
    return (
      <div
        className={`bg-gradient-to-br from-slate-50 via-white to-[#E6F5F6] flex flex-col items-center justify-center p-4 text-center border border-slate-200/70 ${className}`}
        aria-label={alt}
      >
        <BookOpen className="w-7 h-7 text-[#0B7A82]/75 mb-2" strokeWidth={1.75} />
        {fallbackLabel ? (
          <span className="text-xs font-medium text-slate-600 line-clamp-2 max-w-[180px]">
            {fallbackLabel}
          </span>
        ) : null}
      </div>
    );
  }

  return (
    <img
      src={safeSrc}
      alt={alt}
      loading={loading}
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={className}
    />
  );
}
