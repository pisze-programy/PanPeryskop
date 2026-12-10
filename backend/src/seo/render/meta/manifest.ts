import { canonicalPath, canonicalUrl } from '../../domain/paths';
import type { GeneratedPage, SeoManifest, SeoManifestEntry, SitemapGroup } from '../../domain/types';

export type ContentHashFn = (text: string) => string;

export interface ManifestResolution {
  manifest: SeoManifest;
  lastmodByUrl: Record<string, string>;
  changedUrls: string[];
  addedUrls: string[];
}

export function isIndexableHtmlPage(page: GeneratedPage): boolean {
  return !page.noindex && typeof page.html === 'string' && page.html.length > 0;
}

export function isMarkdownDoc(page: GeneratedPage): boolean {
  return typeof page.text === 'string' && canonicalPath(page.path).endsWith('.md');
}

const PL_DATE_TOKEN = '\\d{1,2}\\s+[a-ząćęłńóśźż]+\\s+\\d{4}';
const DATE_MODIFIED_RE = /"dateModified":"\d{4}-\d{2}-\d{2}"/g;
const UPDATED_LABEL_RE = new RegExp(`Aktualizacja:?\\s+${PL_DATE_TOKEN}`, 'g');
const UPDATED_DAY_RE = new RegExp(`aktualizowan(?:e|ych)\\s+na\\s+dzień\\s+${PL_DATE_TOKEN}`, 'g');
const UPDATED_WITH_RE = new RegExp(`z\\s+aktualizacją\\s+na\\s+${PL_DATE_TOKEN}`, 'g');
const STAT_HINT_DATE_RE = new RegExp(`(<span class="seo-stat-hint">(?:Od|Aktualizacja)\\s+)${PL_DATE_TOKEN}(<\\/span>)`, 'g');

export function semanticPageContent(raw: string): string {
  return raw
    .replace(DATE_MODIFIED_RE, '"dateModified":"__BUILD_DAY__"')
    .replace(UPDATED_LABEL_RE, 'Aktualizacja: __BUILD_DAY__')
    .replace(UPDATED_DAY_RE, 'aktualizowane na dzień __BUILD_DAY__')
    .replace(UPDATED_WITH_RE, 'z aktualizacją na __BUILD_DAY__')
    .replace(STAT_HINT_DATE_RE, '$1__BUILD_DAY__$2');
}

function pageContentForHash(page: GeneratedPage): string {
  return semanticPageContent(page.html ?? page.text ?? '');
}

function normalizeIsoDay(value: string, fallbackDay: string): string {
  const match = /^\d{4}-\d{2}-\d{2}/.exec(value);
  return match ? match[0] : fallbackDay;
}

function resolvePageEntry(
  page: GeneratedPage,
  prevEntries: Record<string, SeoManifestEntry>,
  fallbackDay: string,
  hashFn: (text: string) => string,
): { url: string; entry: SeoManifestEntry; status: 'unchanged' | 'changed' | 'added' } {
  const url = canonicalUrl(page.path);
  const hash = hashFn(pageContentForHash(page));
  const prev = prevEntries[url];
  if (prev && prev.hash === hash) {
    return { url, entry: { hash, lastmod: prev.lastmod }, status: 'unchanged' };
  }
  const lastmod = normalizeIsoDay(page.lastmod, fallbackDay);
  const status = prev ? 'changed' : 'added';
  return { url, entry: { hash, lastmod }, status };
}

function recordResolvedPage(
  resolved: { url: string; entry: SeoManifestEntry; status: 'unchanged' | 'changed' | 'added' },
  acc: {
    entries: Record<string, SeoManifestEntry>;
    lastmodByUrl: Record<string, string>;
    changedUrls: string[];
    addedUrls: string[];
  },
): void {
  acc.entries[resolved.url] = resolved.entry;
  acc.lastmodByUrl[resolved.url] = resolved.entry.lastmod;
  if (resolved.status === 'changed') acc.changedUrls.push(resolved.url);
  if (resolved.status === 'added') acc.addedUrls.push(resolved.url);
}

export function resolvePageManifest(
  pages: readonly GeneratedPage[],
  prevManifest: SeoManifest | null,
  generatedAt: string,
  hashFn: ContentHashFn,
): ManifestResolution {
  const fallbackDay = generatedAt.slice(0, 10);
  const prevEntries = prevManifest?.entries ?? {};
  const acc = {
    entries: {} as Record<string, SeoManifestEntry>,
    lastmodByUrl: {} as Record<string, string>,
    changedUrls: [] as string[],
    addedUrls: [] as string[],
  };
  for (const page of pages.filter(isIndexableHtmlPage)) {
    recordResolvedPage(resolvePageEntry(page, prevEntries, fallbackDay, hashFn), acc);
  }
  return {
    manifest: { version: 1, generatedAt, entries: acc.entries },
    lastmodByUrl: acc.lastmodByUrl,
    changedUrls: acc.changedUrls,
    addedUrls: acc.addedUrls,
  };
}

export function diffManifestUrls(nextManifest: SeoManifest, prevManifest: SeoManifest | null): string[] {
  const prevEntries = prevManifest?.entries ?? {};
  return Object.entries(nextManifest.entries)
    .filter(([url, entry]) => prevEntries[url]?.hash !== entry.hash)
    .map(([url]) => url)
    .sort();
}

export function countByGroup(pages: readonly GeneratedPage[]): Record<SitemapGroup, number> {
  const counts: Record<SitemapGroup, number> = {
    core: 0,
    wakacje: 0,
    loty: 0,
    citybreak: 0,
    wydarzenia: 0,
  };
  for (const page of pages.filter(isIndexableHtmlPage)) {
    counts[page.sitemapGroup] += 1;
  }
  return counts;
}

export function countBySection(pages: readonly GeneratedPage[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const page of pages.filter(isIndexableHtmlPage)) {
    counts[page.section] = (counts[page.section] ?? 0) + 1;
  }
  return counts;
}
