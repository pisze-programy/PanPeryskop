import { PUBLIC_BASE } from '../../../travel/webpage';
import { canonicalPath, canonicalUrl } from '../../domain/paths';
import type { GeneratedPage, SitemapGroup } from '../../domain/types';
import { escXml } from '../escape';
import { isIndexableHtmlPage } from './manifest';

export interface MetaFileOutput {
  filePath: string;
  content: string;
}

export const SITEMAP_GROUPS: readonly SitemapGroup[] = ['core', 'wakacje', 'loty', 'citybreak', 'wydarzenia'];

function renderSitemapUrlRow(page: GeneratedPage, lastmodByUrl: Record<string, string>): string {
  const url = canonicalUrl(page.path);
  const lastmod = lastmodByUrl[url] ?? page.lastmod.slice(0, 10);
  const priority = Math.max(0, Math.min(1, page.priority)).toFixed(1);
  return [
    '  <url>',
    `    <loc>${escXml(url)}</loc>`,
    `    <lastmod>${escXml(lastmod)}</lastmod>`,
    `    <changefreq>${escXml(page.changefreq)}</changefreq>`,
    `    <priority>${priority}</priority>`,
    '  </url>',
  ].join('\n');
}

function renderChildSitemap(pages: readonly GeneratedPage[], lastmodByUrl: Record<string, string>): string {
  const sorted = [...pages].sort((a, b) => canonicalPath(a.path).localeCompare(canonicalPath(b.path)));
  const rows = sorted.map((page) => renderSitemapUrlRow(page, lastmodByUrl)).join('\n');
  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${rows}\n</urlset>\n`;
}

function maxLastmod(pages: readonly GeneratedPage[], lastmodByUrl: Record<string, string>, fallbackDay: string): string {
  const dates = pages.map((page) => lastmodByUrl[canonicalUrl(page.path)] ?? page.lastmod.slice(0, 10));
  return dates.reduce((latest, value) => (value > latest ? value : latest), '') || fallbackDay;
}

function renderSitemapIndexEntry(group: SitemapGroup, lastmod: string): string {
  return [
    '  <sitemap>',
    `    <loc>${escXml(`${PUBLIC_BASE}/sitemap-${group}.xml`)}</loc>`,
    `    <lastmod>${escXml(lastmod)}</lastmod>`,
    '  </sitemap>',
  ].join('\n');
}

function buildGroupSitemap(
  group: SitemapGroup,
  indexable: readonly GeneratedPage[],
  lastmodByUrl: Record<string, string>,
  fallbackDay: string,
): { file: MetaFileOutput; indexEntry: string } | null {
  const groupPages = indexable.filter((page) => page.sitemapGroup === group);
  if (groupPages.length === 0) return null;
  return {
    file: {
      filePath: `sitemap-${group}.xml`,
      content: renderChildSitemap(groupPages, lastmodByUrl),
    },
    indexEntry: renderSitemapIndexEntry(group, maxLastmod(groupPages, lastmodByUrl, fallbackDay)),
  };
}

export function renderSitemaps(
  pages: readonly GeneratedPage[],
  lastmodByUrl: Record<string, string>,
  generatedAt: string,
): MetaFileOutput[] {
  const fallbackDay = generatedAt.slice(0, 10);
  const indexable = pages.filter(isIndexableHtmlPage);
  const built = SITEMAP_GROUPS.map((group) => buildGroupSitemap(group, indexable, lastmodByUrl, fallbackDay)).filter(
    (entry): entry is { file: MetaFileOutput; indexEntry: string } => entry !== null,
  );
  const indexXml = `<?xml version="1.0" encoding="UTF-8"?>\n<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${built.map((b) => b.indexEntry).join('\n')}\n</sitemapindex>\n`;
  return [{ filePath: 'sitemap.xml', content: indexXml }, ...built.map((b) => b.file)];
}
