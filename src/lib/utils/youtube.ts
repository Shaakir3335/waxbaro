export interface YouTubeParseSuccess {
  valid: true;
  videoId: string;
  originalUrl: string;
  embedUrl: string;
  thumbnailUrl: string;
}

export interface YouTubeParseError {
  valid: false;
  error: string;
}

export type YouTubeParseResult = YouTubeParseSuccess | YouTubeParseError;

const YOUTUBE_ID_REGEX = /^[a-zA-Z0-9_-]{11}$/;

const ALLOWED_YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'music.youtube.com',
  'youtu.be',
  'www.youtu.be',
  'youtube-nocookie.com',
  'www.youtube-nocookie.com',
]);

/**
 * Validates and extracts a YouTube video ID from supported official YouTube URLs:
 * - https://www.youtube.com/watch?v=VIDEO_ID
 * - https://youtu.be/VIDEO_ID
 * - https://www.youtube.com/embed/VIDEO_ID
 * - https://www.youtube.com/shorts/VIDEO_ID
 * - https://www.youtube.com/live/VIDEO_ID
 *
 * Rejects arbitrary non-YouTube domains and malformed IDs.
 */
export function parseYouTubeUrl(rawUrl: string): YouTubeParseResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { valid: false, error: 'Please enter a YouTube video URL.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      error: 'Enter a valid URL starting with https:// (for example https://www.youtube.com/watch?v=...).',
    };
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return { valid: false, error: 'Only HTTP/HTTPS YouTube URLs are allowed.' };
  }

  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_YOUTUBE_HOSTS.has(host)) {
    return {
      valid: false,
      error: 'Only official YouTube URLs (youtube.com or youtu.be) are permitted.',
    };
  }

  let candidateId = '';

  if (host === 'youtu.be' || host === 'www.youtu.be') {
    const segments = parsed.pathname.split('/').filter(Boolean);
    candidateId = segments[0] || '';
  } else {
    const pathSegments = parsed.pathname.split('/').filter(Boolean);
    if (pathSegments[0] === 'watch' || parsed.pathname === '/watch') {
      candidateId = parsed.searchParams.get('v') || '';
    } else if (
      (pathSegments[0] === 'embed' ||
        pathSegments[0] === 'shorts' ||
        pathSegments[0] === 'live' ||
        pathSegments[0] === 'v') &&
      pathSegments[1]
    ) {
      candidateId = pathSegments[1];
    } else if (parsed.searchParams.has('v')) {
      candidateId = parsed.searchParams.get('v') || '';
    }
  }

  if (!YOUTUBE_ID_REGEX.test(candidateId)) {
    return {
      valid: false,
      error:
        'Could not extract a valid 11-character YouTube video ID. Supported formats: watch?v=ID, youtu.be/ID, /embed/ID, or /shorts/ID.',
    };
  }

  return {
    valid: true,
    videoId: candidateId,
    originalUrl: trimmed,
    embedUrl: `https://www.youtube.com/embed/${candidateId}?rel=0&modestbranding=1`,
    thumbnailUrl: `https://i.ytimg.com/vi/${candidateId}/hqdefault.jpg`,
  };
}

export function buildYouTubeEmbedUrl(videoId: string): string {
  if (!YOUTUBE_ID_REGEX.test(videoId)) return '';
  return `https://www.youtube.com/embed/${videoId}?rel=0&modestbranding=1`;
}

export function buildYouTubeWatchUrl(videoId: string): string {
  if (!YOUTUBE_ID_REGEX.test(videoId)) return '';
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function buildYouTubeThumbnailUrl(videoId: string): string {
  if (!YOUTUBE_ID_REGEX.test(videoId)) return '';
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
