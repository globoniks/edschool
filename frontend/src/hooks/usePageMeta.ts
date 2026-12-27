import { useEffect } from 'react';

/** Wherever this copy of the site is served, including under a sub-path. */
const SITE = window.location.origin + import.meta.env.BASE_URL.replace(/\/$/, '');

/** Title, description and canonical address of a public page; the defaults return when it is left. */
export function usePageMeta(title: string, description: string, path: string) {
  useEffect(() => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="description"]');
    const canonical = document.createElement('link');
    canonical.rel = 'canonical';
    canonical.href = SITE + path;
    document.head.append(canonical);
    const before = { title: document.title, description: meta?.content };
    document.title = title;
    if (meta) meta.content = description;
    return () => {
      document.title = before.title;
      if (meta) meta.content = before.description ?? '';
      canonical.remove();
    };
  }, [title, description, path]);
}
