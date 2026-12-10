import { Hono, type Context } from 'hono';
import {
  FLIGHT_AIRPORT_LINKS,
  isApiHostname,
  renderApiRobotsTxt,
  renderPublicRobotsTxt,
} from '../config/seo';
import { ORIGIN_PAGES, PUBLIC_BASE, originById, originBySlug } from '../travel/webpage';
import { coverageReport, docEntries, llmsTxt, originJsonKey, readStoredPageMeta } from '../travel/content';
import { extractAttributionQuery, renderSite, type SiteLang } from '../travel/sitePage';

export const planRoutes = new Hono<{ Bindings: Env }>();
export const contentRoutes = new Hono<{ Bindings: Env }>();

const METADATA_CACHE_TTL_MS = 3_600_000;
const METADATA_CACHE_CONTROL = 'public, max-age=3600';
const LANDING_CACHE_CONTROL = 'public, max-age=300, s-maxage=3600';

const STATIC_URLS = [
  'https://panperyskop.app/',
  'https://panperyskop.app/en',
  'https://panperyskop.app/privacy',
  'https://panperyskop.app/terms',
  'https://panperyskop.app/support',
];

interface CacheSlot<T> {
  value: T;
  expiresAt: number;
}

type SitemapData = { body: string; etag: string };
type CoverageData = Awaited<ReturnType<typeof coverageReport>>;

let sitemapCache: CacheSlot<SitemapData> | null = null;
let llmsCache: CacheSlot<string> | null = null;
let coverageCache: CacheSlot<CoverageData> | null = null;

export function resetPlanCache(): void {
  sitemapCache = null;
  llmsCache = null;
  coverageCache = null;
}

async function sitemapXml(env: Env): Promise<SitemapData> {
  const entries = await docEntries(env, PUBLIC_BASE);
  const rows = [
    ...STATIC_URLS.map((url) => ({ url, lastmod: null as string | null })),
    ...entries.map((entry) => ({ url: entry.url, lastmod: entry.lastmod as string | null })),
  ];
  const body = rows
    .map((row) => `  <url>\n    <loc>${row.url}</loc>${row.lastmod ? `\n    <lastmod>${row.lastmod}</lastmod>` : ''}\n    <changefreq>daily</changefreq>\n    <priority>0.7</priority>\n  </url>`)
    .join('\n');
  const latest = entries.reduce((max, entry) => (entry.lastmod > max ? entry.lastmod : max), '1970-01-01');
  const sum = entries.reduce((acc, entry) => (acc + entry.slug.length + entry.lastmod.length) % 1_000_000, 0);
  return {
    body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${body}\n</urlset>`,
    etag: `W/"sm-${entries.length}-${latest}-${sum}"`,
  };
}

async function cachedSitemap(env: Env): Promise<SitemapData> {
  const now = Date.now();
  if (sitemapCache && sitemapCache.expiresAt > now) return sitemapCache.value;
  const value = await sitemapXml(env);
  sitemapCache = { value, expiresAt: now + METADATA_CACHE_TTL_MS };
  return value;
}

async function cachedLlms(env: Env): Promise<string> {
  const now = Date.now();
  if (llmsCache && llmsCache.expiresAt > now) return llmsCache.value;
  const value = await llmsTxt(env);
  llmsCache = { value, expiresAt: now + METADATA_CACHE_TTL_MS };
  return value;
}

async function cachedCoverage(env: Env): Promise<CoverageData> {
  const now = Date.now();
  if (coverageCache && coverageCache.expiresAt > now) return coverageCache.value;
  const value = await coverageReport(env);
  coverageCache = { value, expiresAt: now + METADATA_CACHE_TTL_MS };
  return value;
}

async function serveSitemap(c: Context<{ Bindings: Env }>): Promise<Response> {
  const { body, etag } = await cachedSitemap(c.env);
  c.header('ETag', etag);
  c.header('Cache-Control', METADATA_CACHE_CONTROL);
  if (c.req.header('If-None-Match') === etag) return c.body(null, 304);
  c.header('Content-Type', 'application/xml; charset=utf-8');
  return c.body(body);
}

async function serveCoverage(c: Context<{ Bindings: Env }>): Promise<Response> {
  c.header('Cache-Control', METADATA_CACHE_CONTROL);
  return c.json(await cachedCoverage(c.env));
}

function robotsTxtForUrl(url: string): string {
  return isApiHostname(url) ? renderApiRobotsTxt() : renderPublicRobotsTxt(PUBLIC_BASE);
}

function redirectWithAttribution(path: string, query: Record<string, string | undefined>): string {
  const kept = extractAttributionQuery(query);
  return kept ? `${path}?${kept}` : path;
}

function serveLanding(c: Context<{ Bindings: Env }>, lang: SiteLang): Response {
  c.header('Cache-Control', LANDING_CACHE_CONTROL);
  return c.html(renderSite(lang, extractAttributionQuery(c.req.query())));
}

contentRoutes.get('/', (c) => serveLanding(c, 'pl'));
contentRoutes.get('/pl', (c) => serveLanding(c, 'pl'));
contentRoutes.get('/pl/', (c) => serveLanding(c, 'pl'));
contentRoutes.get('/en', (c) => serveLanding(c, 'en'));
contentRoutes.get('/en/', (c) => serveLanding(c, 'en'));
contentRoutes.get('/index.html', (c) => c.redirect(redirectWithAttribution('/', c.req.query()), 301));
contentRoutes.get('/index.en', (c) => c.redirect(redirectWithAttribution('/en', c.req.query()), 301));
contentRoutes.get('/index.en.html', (c) => c.redirect(redirectWithAttribution('/en', c.req.query()), 301));

contentRoutes.get('/sitemap.xml', serveSitemap);

contentRoutes.get('/robots.txt', (c) => {
  c.header('Content-Type', 'text/plain; charset=utf-8');
  c.header('Cache-Control', METADATA_CACHE_CONTROL);
  return c.body(robotsTxtForUrl(c.req.url));
});

contentRoutes.get('/coverage.json', serveCoverage);

// Pages still serves the removed file from an older deploy, so intercept first.
contentRoutes.get('/llms-full.txt', (c) => c.redirect('/llms.txt', 301));

contentRoutes.get('/llms.txt', async (c) => {
  c.header('Content-Type', 'text/plain; charset=utf-8');
  c.header('Cache-Control', METADATA_CACHE_CONTROL);
  return c.body(await cachedLlms(c.env));
});

async function serveStored(c: Context<{ Bindings: Env }>, slug: string): Promise<Response | null> {
  const meta = await readStoredPageMeta(c.env, slug);
  if (!meta) return null;
  const inm = c.req.header('If-None-Match');
  const ims = c.req.header('If-Modified-Since');
  const etagMatches = inm !== undefined && inm === meta.etag;
  const modifiedSince = ims !== undefined && new Date(ims).getTime() >= new Date(meta.lastModified).getTime();
  if (etagMatches || modifiedSince) {
    c.header('ETag', meta.etag);
    c.header('Last-Modified', meta.lastModified);
    return c.body(null, 304);
  }
  c.header('ETag', meta.etag);
  c.header('Last-Modified', meta.lastModified);
  c.header('Cache-Control', 'public, max-age=900');
  return c.body(meta.html, 200, { 'Content-Type': 'text/html; charset=utf-8' });
}

async function serveStoredOrNotFound(c: Context<{ Bindings: Env }>, slug: string): Promise<Response> {
  const stored = await serveStored(c, slug);
  return stored ?? c.notFound();
}

for (const origin of ORIGIN_PAGES) {
  contentRoutes.get(`/${origin.slug}`, (c) => serveStoredOrNotFound(c, origin.slug));
}

contentRoutes.get('/:originSlug/:suffix', async (c, next) => {
  const originSlug = c.req.param('originSlug');
  if (!originSlug.startsWith('tanie-loty')) return next();
  return serveStoredOrNotFound(c, `${originSlug}/${c.req.param('suffix')}`);
});

contentRoutes.get('/:slug', async (c, next) => {
  const slug = c.req.param('slug');
  if (!slug.startsWith('tanie-loty')) return next();
  return serveStoredOrNotFound(c, slug);
});

planRoutes.get('/sitemap.xml', serveSitemap);
planRoutes.get('/coverage.json', serveCoverage);

planRoutes.get('/json/:originId', async (c) => {
  if (!c.env.MEDIA) return c.notFound();
  const originId = c.req.param('originId');
  const stored = await c.env.MEDIA.get(originJsonKey(originId)).catch(() => null);
  if (!stored) return c.notFound();
  c.header('Cache-Control', 'public, max-age=900');
  c.header('Content-Type', 'application/json; charset=utf-8');
  return c.body(await stored.text());
});

planRoutes.get('/', (c) => c.redirect('/tanie-loty', 301));

function originSlugForParam(raw: string): string | null {
  const legacy = originById(raw) ?? originBySlug(raw);
  if (legacy) return legacy.slug;
  const lower = raw.toLowerCase();
  const matched = FLIGHT_AIRPORT_LINKS.find(
    (airport) => airport.id === lower || airport.slug === lower || airport.iata.toLowerCase() === lower,
  );
  return matched ? matched.slug : null;
}

planRoutes.get('/:originId', (c) => {
  const slug = originSlugForParam(c.req.param('originId'));
  if (!slug) return c.notFound();
  return c.redirect(`/${slug}`, 301);
});
