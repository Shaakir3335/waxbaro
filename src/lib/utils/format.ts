export function formatCurrency(amount: number): string {
  if (amount <= 0) return 'Free';
  return new Intl.NumberFormat('en-US', {
    style: 'currency',
    currency: 'USD',
    minimumFractionDigits: amount % 1 === 0 ? 0 : 2,
  }).format(amount);
}

export function formatDuration(totalSeconds: number): string {
  if (!totalSeconds || totalSeconds <= 0) return '0m';
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = Math.floor(totalSeconds % 60);
  if (hours > 0) return `${hours}h ${minutes}m`;
  if (minutes > 0) return `${minutes}m ${seconds > 0 ? `${seconds}s` : ''}`.trim();
  return `${seconds}s`;
}

export function formatMinutes(minutes?: number): string {
  if (!minutes || minutes <= 0) return 'Self-paced';
  const hrs = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hrs > 0 && mins > 0) return `${hrs}h ${mins}m`;
  if (hrs > 0) return `${hrs}h`;
  return `${mins}m`;
}

export function formatDate(value: unknown): string {
  if (!value) return 'Recently';
  try {
    if (typeof value === 'object' && value !== null && 'toDate' in value && typeof (value as { toDate: () => Date }).toDate === 'function') {
      return (value as { toDate: () => Date }).toDate().toLocaleDateString('en-US', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      });
    }
    const d = new Date(String(value));
    if (!Number.isNaN(d.getTime())) {
      return d.toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' });
    }
  } catch {
    return 'Recently';
  }
  return 'Recently';
}

export function generateSafeId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 10);
  const ts = Date.now().toString(36);
  return `${prefix}_${ts}_${rand}`.replace(/[^a-zA-Z0-9_-]/g, '');
}

export function slugify(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .slice(0, 72);
}

export const COURSE_IMAGES = {
  hero: '/src/assets/images/hero_waxbaro_learning_1797244045174.jpg',
  aboutStudio: '/src/assets/images/about_waxbaro_studio_1797245730363.jpg',
  web: '/src/assets/images/course_web_engineering_1797244045492.jpg',
  data: '/src/assets/images/course_data_science_1797244045295.jpg',
  design: '/src/assets/images/course_product_design_1797244044056.jpg',
  business: '/src/assets/images/course_business_finance_1797244044363.jpg',
  instructor: '/src/assets/images/instructor_mentor_portrait_1797244045841.jpg',
  blogTech: '/src/assets/images/blog_tech_engineering_1797245729499.jpg',
  blogData: '/src/assets/images/blog_data_cybersecurity_1797245731681.jpg',
  blogCareer: '/src/assets/images/blog_career_growth_1797245729830.jpg',
};

export function estimateReadingTime(content: string): number {
  const words = content.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.min(120, Math.ceil(words / 200)));
}
