const PLACEHOLDER_HOSTS = new Set([
  'your_backend_url',
  'your-backend-url',
  'example.com',
  'placeholder.onrender.com',
]);

export function validateRenderBackendUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    throw new Error('RENDER_BACKEND_URL must not be empty when specified.');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('RENDER_BACKEND_URL must be a valid https:// URL.');
  }

  const hostLower = parsed.hostname.toLowerCase();
  if (
    !hostLower ||
    PLACEHOLDER_HOSTS.has(hostLower) ||
    trimmed.toUpperCase().includes('YOUR_BACKEND_URL')
  ) {
    throw new Error('RENDER_BACKEND_URL must point to your real deployed backend origin, not a placeholder.');
  }

  const isLocalhost = hostLower === 'localhost' || hostLower === '127.0.0.1';
  if (parsed.protocol !== 'https:' && !(isLocalhost && parsed.protocol === 'http:')) {
    throw new Error('RENDER_BACKEND_URL must use the https:// protocol.');
  }

  if (parsed.search || parsed.hash || (parsed.pathname && parsed.pathname !== '/')) {
    throw new Error('RENDER_BACKEND_URL must be an origin only (e.g. https://your-service.onrender.com) without a path or query string.');
  }

  return parsed.origin;
}

export function buildNetlifyRedirectsContent(renderBackendUrl?: string): string {
  const trimmed = renderBackendUrl?.trim() || '';
  const lines: string[] = [];

  if (trimmed) {
    const backendOrigin = validateRenderBackendUrl(trimmed);
    // API proxy rule MUST precede the SPA catch-all rule so /api/* is forwarded to Render.
    lines.push(`/api/*  ${backendOrigin}/api/:splat  200!`);
  }

  lines.push('/*  /index.html  200');
  return `${lines.join('\n')}\n`;
}
