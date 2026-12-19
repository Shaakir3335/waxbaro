import { useEffect, useState } from 'react';
import { sanitizeImageUrl } from '../../lib/validations/schemas';

export type AvatarSize = 'xs' | 'sm' | 'md' | 'lg' | 'xl';

const SIZE_CLASSES: Record<AvatarSize, string> = {
  xs: 'w-7 h-7 text-[11px]',
  sm: 'w-9 h-9 text-xs',
  md: 'w-11 h-11 text-sm',
  lg: 'w-16 h-16 text-lg',
  xl: 'w-24 h-24 text-2xl',
};

export function getInitials(name?: string): string {
  const parts = (name || 'W')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'W';
  return parts
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');
}

interface UserAvatarProps {
  src?: string | null;
  name?: string;
  size?: AvatarSize;
  rounded?: 'full' | 'xl';
  className?: string;
}

export function UserAvatar({
  src,
  name = 'User',
  size = 'sm',
  rounded = 'full',
  className = '',
}: UserAvatarProps) {
  const safeSrc = sanitizeImageUrl(src || undefined);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [safeSrc]);

  const shapeClass = rounded === 'xl' ? 'rounded-xl' : 'rounded-full';
  const sizeClass = SIZE_CLASSES[size];

  if (safeSrc && !failed) {
    return (
      <img
        src={safeSrc}
        alt={name}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className={`${sizeClass} ${shapeClass} object-cover border border-slate-200 bg-slate-100 shrink-0 ${className}`}
      />
    );
  }

  return (
    <span
      aria-label={name}
      className={`${sizeClass} ${shapeClass} bg-[#0B7A82] text-white font-display font-bold inline-flex items-center justify-center shrink-0 select-none ${className}`}
    >
      {getInitials(name)}
    </span>
  );
}
