import { useEffect } from 'react';

export interface PageMetaConfig {
  title: string;
  description: string;
  path?: string;
  ogType?: 'website' | 'article' | 'profile';
  structuredData?: Record<string, unknown> | Array<Record<string, unknown>>;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string) {
  let el = document.head.querySelector<HTMLMetaElement>(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertCanonical(href: string) {
  let link = document.head.querySelector<HTMLLinkElement>('link[rel="canonical"]');
  if (!link) {
    link = document.createElement('link');
    link.setAttribute('rel', 'canonical');
    document.head.appendChild(link);
  }
  link.setAttribute('href', href);
}

function upsertJsonLd(data?: Record<string, unknown> | Array<Record<string, unknown>>) {
  const id = 'waxbaro-jsonld';
  let script = document.getElementById(id) as HTMLScriptElement | null;
  if (!data) {
    if (script) script.remove();
    return;
  }
  if (!script) {
    script = document.createElement('script');
    script.id = id;
    script.type = 'application/ld+json';
    document.head.appendChild(script);
  }
  script.textContent = JSON.stringify(data);
}

export function usePageMeta({
  title,
  description,
  path,
  ogType = 'website',
  structuredData,
}: PageMetaConfig) {
  const serializedSchema = structuredData ? JSON.stringify(structuredData) : '';

  useEffect(() => {
    document.title = title;
    const canonicalUrl =
      typeof window !== 'undefined'
        ? `${window.location.origin}${path || window.location.pathname}`
        : '';

    upsertMeta('name', 'description', description);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:type', ogType);
    upsertMeta('property', 'og:site_name', 'Waxbaro');
    if (canonicalUrl) {
      upsertMeta('property', 'og:url', canonicalUrl);
      upsertCanonical(canonicalUrl);
    }
    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);

    if (serializedSchema) {
      upsertJsonLd(JSON.parse(serializedSchema));
    } else {
      upsertJsonLd(undefined);
    }
  }, [title, description, path, ogType, serializedSchema]);
}
