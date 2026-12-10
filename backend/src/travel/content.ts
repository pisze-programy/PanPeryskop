import {
  ORIGIN_PAGES, PUBLIC_BASE, dealSlug, destinationSlug, groupPlaces, monthOptions, monthParts,
  originData, renderConnectionsPage, renderDealPage, renderDestinationPage,
  renderIndexPage, renderJson, renderMonthPage, renderPage,
  type FeaturedDeal, type OriginData, type OriginPage, type Place,
} from './webpage';
import { foldCity } from './airports';
import { submitIndexNow } from './indexnow';
import { APP_STORE_URL, CONTACT_EMAIL, FLIGHT_AIRPORT_LINKS } from '../config/seo';

const PAGE_TTL_MS = 24 * 3_600_000;
const R2_PUT_CONCURRENCY = 6;
const DOC_BATCH_CAP = 50;
export const TEMPLATE_VERSION = 2;

export function pageKey(slug: string): string {
  return `plan/${slug}.html`;
}

export function semanticHash(html: string): string {
  // Strip daily footer stamp so identical offers keep a stable content hash.
  const normalized = html.replace(/Wygenerowano \d{4}-\d{2}-\d{2}/g, 'Wygenerowano');
  let h = 2166136261;
  for (let i = 0; i < normalized.length; i++) {
    h ^= normalized.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(16);
}

interface RenderedPage {
  slug: string;
  originId: string;
  kind: string;
  html: string;
  hash: string;
  bytes: number;
}

function makePage(slug: string, originId: string, kind: string, html: string): RenderedPage {
  return { slug, originId, kind, html, hash: semanticHash(html), bytes: html.length };
}

async function putHtml(env: Env, page: RenderedPage): Promise<void> {
  if (!env.MEDIA) throw new Error('Media storage unavailable');
  await env.MEDIA.put(pageKey(page.slug), page.html, {
    httpMetadata: { contentType: 'text/html; charset=utf-8' },
    customMetadata: { v: String(Date.now()), h: page.hash, tv: String(TEMPLATE_VERSION) },
  });
}

export async function putOriginJson(env: Env, originId: string, json: string): Promise<void> {
  if (!env.MEDIA) throw new Error('Media storage unavailable');
  await env.MEDIA.put(originJsonKey(originId), json, {
    httpMetadata: { contentType: 'application/json; charset=utf-8' },
    customMetadata: { v: String(Date.now()) },
  });
}

export function originJsonKey(originId: string): string {
  return `plan/json/${originId}.json`;
}

async function batchUpsertDocs(env: Env, pages: RenderedPage[]): Promise<void> {
  if (pages.length === 0) return;
  const now = Date.now();
  const stmts = pages.map((page) =>
    env.DB
      .prepare(
        `INSERT INTO content_docs (slug, origin_id, kind, bytes, hash, updated_at)
         VALUES (?, ?, ?, ?, ?, ?)
         ON CONFLICT(slug) DO UPDATE SET origin_id = excluded.origin_id, kind = excluded.kind,
           bytes = excluded.bytes,
           updated_at = CASE WHEN content_docs.hash = excluded.hash THEN content_docs.updated_at ELSE excluded.updated_at END,
           hash = excluded.hash`,
      )
      .bind(page.slug, page.originId, page.kind, page.bytes, page.hash, now),
  );
  for (let i = 0; i < stmts.length; i += DOC_BATCH_CAP) {
    await env.DB.batch(stmts.slice(i, i + DOC_BATCH_CAP));
  }
}

async function putPagesInParallel(env: Env, pages: RenderedPage[]): Promise<void> {
  for (let i = 0; i < pages.length; i += R2_PUT_CONCURRENCY) {
    await Promise.all(pages.slice(i, i + R2_PUT_CONCURRENCY).map((page) => putHtml(env, page)));
  }
}

async function markOriginDone(env: Env, origin: OriginPage): Promise<void> {
  const now = Date.now();
  await env.DB
    .prepare(
      `INSERT INTO content_pages (origin_id, slug, generated_at, updated_at, template_version)
       VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(origin_id) DO UPDATE SET slug = excluded.slug,
         generated_at = excluded.generated_at,
         updated_at = excluded.updated_at,
         template_version = excluded.template_version`,
    )
    .bind(origin.id, origin.slug, now, now, TEMPLATE_VERSION)
    .run();
}

interface OriginState {
  updatedAt: number;
  templateVersion: number;
}

async function originStates(env: Env): Promise<Map<string, OriginState>> {
  const { results } = await env.DB
    .prepare('SELECT origin_id, updated_at, template_version FROM content_pages')
    .all<{ origin_id: string; updated_at: number; template_version: number | null }>();
  return new Map(
    (results ?? []).map((row) => [
      row.origin_id,
      { updatedAt: row.updated_at, templateVersion: Number(row.template_version ?? 0) },
    ]),
  );
}

async function singleOriginState(env: Env, originId: string): Promise<OriginState | null> {
  const row = await env.DB
    .prepare('SELECT updated_at, template_version FROM content_pages WHERE origin_id = ?')
    .bind(originId)
    .first<{ updated_at: number; template_version: number | null }>();
  if (!row) return null;
  return { updatedAt: row.updated_at, templateVersion: Number(row.template_version ?? 0) };
}

function collectMonthKeys(places: Place[]): string[] {
  return [...new Set(places.flatMap((place) => place.options.map((option) => option.start.slice(0, 7))))];
}

function renderDealPagesForMonth(
  origin: OriginPage,
  places: Place[],
  dealByCity: Map<string, FeaturedDeal>,
  monthKey: string,
  generatedAt: string,
): RenderedPage[] {
  return places
    .filter((place) => monthOptions(place, monthKey).length > 0)
    .map((place) => {
      const slug = dealSlug(origin, place, monthKey);
      const html = renderDealPage(origin, place, dealByCity.get(foldCity(place.city)), monthKey, generatedAt);
      return makePage(slug, origin.id, 'deal', html);
    });
}

function renderDestinationPages(
  origin: OriginPage,
  places: Place[],
  dealByCity: Map<string, FeaturedDeal>,
  generatedAt: string,
): RenderedPage[] {
  return places.map((place) => {
    const slug = destinationSlug(origin, place);
    const deal = dealByCity.get(foldCity(place.city));
    const html = renderDestinationPage(origin, place, deal, places, generatedAt);
    return makePage(slug, origin.id, 'destination', html);
  });
}

function renderMonthPages(
  origin: OriginPage,
  places: Place[],
  featured: FeaturedDeal[],
  dealByCity: Map<string, FeaturedDeal>,
  monthKey: string,
  generatedAt: string,
): RenderedPage[] {
  const monthSlugPath = `${origin.slug}/${monthParts(monthKey).slug}`;
  const monthHtml = renderMonthPage(origin, places, featured, monthKey, generatedAt);
  return [
    makePage(monthSlugPath, origin.id, 'month', monthHtml),
    ...renderDealPagesForMonth(origin, places, dealByCity, monthKey, generatedAt),
  ];
}

function renderConnectionsDoc(
  origin: OriginPage,
  places: Place[],
  extraDestSlugs: string[],
  generatedAt: string,
): RenderedPage {
  const connSlug = `${origin.slug}/polaczenia`;
  const allDestSlugs = new Set([
    ...extraDestSlugs,
    ...places.map((place) => destinationSlug(origin, place)),
  ]);
  const extra = [...allDestSlugs].map((slug) => ({ slug, label: labelFromSlug(origin, slug) }));
  return makePage(connSlug, origin.id, 'connections', renderConnectionsPage(origin, places, generatedAt, extra));
}

function collectBundlePages(
  origin: OriginPage,
  data: OriginData,
  places: Place[],
  extraDestSlugs: string[],
): { pages: RenderedPage[]; originBytes: number } {
  const dealByCity = new Map(data.featured.map((deal) => [foldCity(deal.offer.city), deal]));
  const indexPage = makePage('tanie-loty', 'index', 'index', renderIndexPage(data.generatedAt));
  const originPageDoc = makePage(origin.slug, origin.id, 'origin', renderPage(data));
  const destPages = renderDestinationPages(origin, places, dealByCity, data.generatedAt);
  const monthPages = collectMonthKeys(places).flatMap((key) =>
    renderMonthPages(origin, places, data.featured, dealByCity, key, data.generatedAt),
  );
  const connPage = renderConnectionsDoc(origin, places, extraDestSlugs, data.generatedAt);
  return {
    pages: [indexPage, originPageDoc, ...destPages, ...monthPages, connPage],
    originBytes: originPageDoc.bytes,
  };
}

export interface BundleResult {
  origin: string;
  originBytes: number;
  destinations: number;
}

export async function writeOriginBundle(
  env: Env,
  origin: OriginPage,
  data: OriginData,
  forceWrite = false,
): Promise<BundleResult> {
  const places = groupPlaces(data.sections);
  const [before, indexHash, state, existingDestSlugs] = await Promise.all([
    docHashes(env, origin.id),
    singleDocHash(env, 'tanie-loty'),
    singleOriginState(env, origin.id),
    destinationDocs(env, origin.id),
  ]);
  if (indexHash !== null) before.set('tanie-loty', indexHash);

  const mustWrite = forceWrite || !state || state.templateVersion !== TEMPLATE_VERSION;
  const { pages, originBytes } = collectBundlePages(origin, data, places, existingDestSlugs);
  const changed = pages.filter((page) => (before.get(page.slug) ?? '') !== page.hash);
  const toWrite = mustWrite ? pages : changed;

  await putPagesInParallel(env, toWrite);
  if (toWrite.length > 0) await putOriginJson(env, origin.id, renderJson(data));
  await batchUpsertDocs(env, toWrite);
  await markOriginDone(env, origin);

  const changedUrls = changed.map((page) => `${PUBLIC_BASE}/${page.slug}`);
  await submitIndexNow(changedUrls);

  return { origin: origin.slug, originBytes, destinations: places.length };
}

export async function storeOriginBundle(env: Env, origin: OriginPage, forceWrite = false): Promise<BundleResult> {
  const data = await originData(env, origin.id, true);
  if (!data) throw new Error(`content: no data for ${origin.id}`);
  return writeOriginBundle(env, origin, data, forceWrite);
}

async function singleDocHash(env: Env, slug: string): Promise<string | null> {
  const row = await env.DB
    .prepare('SELECT hash FROM content_docs WHERE slug = ?')
    .bind(slug)
    .first<{ hash: string | null }>();
  return row?.hash ?? null;
}

async function docHashes(env: Env, originId: string): Promise<Map<string, string>> {
  const { results } = await env.DB
    .prepare('SELECT slug, hash FROM content_docs WHERE origin_id = ?')
    .bind(originId)
    .all<{ slug: string; hash: string }>();
  return new Map((results ?? []).map((row) => [row.slug, row.hash ?? '']));
}

async function destinationDocs(env: Env, originId: string): Promise<string[]> {
  const { results } = await env.DB
    .prepare("SELECT slug FROM content_docs WHERE origin_id = ? AND kind = 'destination' ORDER BY slug")
    .bind(originId)
    .all<{ slug: string }>();
  return (results ?? []).map((row) => row.slug);
}

function labelFromSlug(origin: OriginPage, slug: string): string {
  const tail = slug.slice(slug.lastIndexOf('-do-') + 4);
  const cut = tail.lastIndexOf(`-z-${origin.slug.replace('tanie-loty-z-', '')}`);
  const city = cut > 0 ? tail.slice(0, cut) : tail;
  return city.charAt(0).toUpperCase() + city.slice(1);
}

export interface ContentDoc {
  slug: string;
  origin_id: string;
  kind: string;
  updated_at: number;
}

export async function docs(env: Env): Promise<ContentDoc[]> {
  const { results } = await env.DB
    .prepare('SELECT slug, origin_id, kind, updated_at FROM content_docs ORDER BY updated_at DESC')
    .all<ContentDoc>();
  return results ?? [];
}

function isOriginStale(state: OriginState | undefined, now: number): boolean {
  if (!state) return true;
  if (state.templateVersion !== TEMPLATE_VERSION) return true;
  return now - state.updatedAt >= PAGE_TTL_MS;
}

export async function buildNextStale(env: Env): Promise<OriginPage | null> {
  const states = await originStates(env);
  const now = Date.now();
  const stale = ORIGIN_PAGES.filter((origin) => isOriginStale(states.get(origin.id), now));
  stale.sort((a, b) => (states.get(a.id)?.updatedAt ?? 0) - (states.get(b.id)?.updatedAt ?? 0));
  const next = stale[0];
  if (!next) return null;
  const forceWrite = (states.get(next.id)?.templateVersion ?? 0) !== TEMPLATE_VERSION;
  await storeOriginBundle(env, next, forceWrite);
  return next;
}

export async function coverageReport(env: Env): Promise<{
  origins: number;
  originsPublished: number;
  docs: number;
  byKind: Record<string, number>;
  pages: { slug: string; kind: string; updated_at: number }[];
}> {
  const rows = await docs(env);
  const byKind: Record<string, number> = {};
  for (const row of rows) byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
  const originIds = new Set(rows.filter((row) => row.kind === 'origin').map((row) => row.origin_id));
  return {
    origins: ORIGIN_PAGES.length,
    originsPublished: originIds.size,
    docs: rows.length,
    byKind,
    pages: rows.map((row) => ({ slug: row.slug, kind: row.kind, updated_at: row.updated_at })),
  };
}

export async function docUrls(env: Env, base: string): Promise<string[]> {
  const rows = await docs(env);
  return rows.map((row) => `${base}/${row.slug}`);
}

export interface DocEntry {
  slug: string;
  url: string;
  lastmod: string;
}

export async function docEntries(env: Env, base: string): Promise<DocEntry[]> {
  const rows = await docs(env);
  const pastMonth = new Date().toISOString().slice(0, 7);
  return rows
    .filter((row) => row.kind !== 'deal')
    .filter((row) => row.kind !== 'month' || monthKeyOf(row.slug) >= pastMonth)
    .map((row) => ({
      slug: row.slug,
      url: `${base}/${row.slug}`,
      lastmod: new Date(row.updated_at).toISOString().slice(0, 10),
    }));
}

function monthKeyOf(slug: string): string {
  const months = ['styczen', 'luty', 'marzec', 'kwiecien', 'maj', 'czerwiec', 'lipiec', 'sierpien', 'wrzesien', 'pazdziernik', 'listopad', 'grudzien'];
  const tail = slug.split('/').slice(-1)[0];
  const match = tail.match(/^([a-z]+)-(\d{4})$/);
  if (!match) return '9999-99';
  const idx = months.indexOf(match[1]);
  return idx < 0 ? '9999-99' : `${match[2]}-${String(idx + 1).padStart(2, '0')}`;
}

export async function readStoredPageMeta(env: Env, slug: string): Promise<{ html: string; etag: string; lastModified: string } | null> {
  if (!env.MEDIA) return null;
  const object = await env.MEDIA.get(pageKey(slug)).catch(() => null);
  if (!object) return null;
  const version = object.customMetadata?.v ?? '0';
  const ms = Number(version);
  return {
    html: await object.text(),
    etag: `W/"p-${slug}-${version}"`,
    lastModified: new Date(ms > 0 ? ms : Date.now()).toUTCString(),
  };
}

function destinationSampleSection(rows: ContentDoc[]): string {
  const sample = rows.filter((row) => row.kind === 'destination').slice(0, 60);
  if (sample.length === 0) return '';
  const items = sample.map((row) => `- ${PUBLIC_BASE}/${row.slug}`).join('\n');
  return `\n## Kierunki i terminy (przykład)\n\n${items}\n`;
}

function llmsCoreSections(): string[] {
  return [
    '# Pan Peryskop',
    '',
    '> Wakacje (all inclusive, last minute, egzotyka i wycieczki objazdowe z 17 lotnisk), tanie loty z 14 polskich lotnisk, przewodniki po 322 miastach city-break, wyjazdy na mecze i biegi w Europie, 49 restauracji Michelin w Polsce oraz mapa lokalnych wydarzeń w 13 miastach Polski. Darmowa aplikacja na iOS bez reklam.',
    '',
    '## Zakres oferty i funkcji',
    '',
    '- Wakacje: oferty all inclusive, last minute, egzotyka i wycieczki objazdowe z 17 lotnisk wylotu (15 w Polsce oraz Berlin i Praga).',
    '- Tanie loty i city-break: bezpośrednie połączenia Ryanair i Wizz Air z 14 polskich lotnisk oraz przewodniki po 322 miastach w Europie.',
    '- Wyjazd na wydarzenie w Europie: mecze piłkarskie i biegi (maratony, półmaratony) połączone z lotem, hotelem i linkiem do biletu.',
    '- Lokalne wydarzenia w 13 miastach Polski: koncerty, kino, teatr, stand-up, sport i wydarzenia darmowe na jednej mapie (Warszawa, Poznań, Gdańsk, Kraków, Łódź, Wrocław, Szczecin, Bydgoszcz, Lublin, Katowice, Białystok, Koszalin, Kołobrzeg).',
    '- Restauracje Michelin w Polsce: zestawienie 49 restauracji wyróżnionych gwiazdkami Michelin i Bib Gourmand.',
    '',
    '## Aplikacja',
    '',
    '- iOS/iPadOS 18.0+, kategoria Podróże / Rozrywka, po polsku, bez reklam i bez opłat.',
    '- Logowanie przez Sign in with Apple jest wymagane. Adres e-mail nie jest przechowywany; lokalizacja działa tylko podczas korzystania z aplikacji.',
    `- App Store: ${APP_STORE_URL}`,
    `- Kontakt: ${CONTACT_EMAIL}`,
  ];
}

function llmsMainPagesSection(): string[] {
  return [
    '## Główne strony',
    '',
    `- Strona główna: ${PUBLIC_BASE}/`,
    `- Strona główna (EN): ${PUBLIC_BASE}/en`,
    `- Wakacje (all inclusive, last minute, egzotyka): ${PUBLIC_BASE}/wakacje`,
    `- Tanie loty z Polski: ${PUBLIC_BASE}/tanie-loty`,
    `- City-break w Europie (322 miasta): ${PUBLIC_BASE}/city-break`,
    `- Lokalne wydarzenia w 13 miastach Polski: ${PUBLIC_BASE}/wydarzenia`,
    `- Biegi w Europie: ${PUBLIC_BASE}/biegi-w-europie`,
    `- Mecze wyjazdowe w Europie: ${PUBLIC_BASE}/mecze-wyjazdowe`,
    `- Restauracje Michelin w Polsce: ${PUBLIC_BASE}/restauracje-michelin`,
    `- Polityka prywatności: ${PUBLIC_BASE}/privacy`,
    `- Regulamin: ${PUBLIC_BASE}/terms`,
    `- Wsparcie: ${PUBLIC_BASE}/support`,
  ];
}

export async function llmsTxt(env: Env): Promise<string> {
  const rows = await docs(env);
  const airportLinks = FLIGHT_AIRPORT_LINKS
    .map((airport) => `- ${airport.name} (${airport.iata}): ${PUBLIC_BASE}/${airport.slug}`)
    .join('\n');
  const airportNames = FLIGHT_AIRPORT_LINKS.map((airport) => airport.name).join(', ');
  const sampleSection = destinationSampleSection(rows);
  return [
    ...llmsCoreSections(),
    '',
    ...llmsMainPagesSection(),
    '',
    '## Tanie loty z 14 polskich lotnisk',
    '',
    `14 lotnisk wylotu: ${airportNames}. Ceny są orientacyjne i zmieniają się u przewoźnika.`,
    '',
    airportLinks,
    `${sampleSection}## Dane maszynowe`,
    '',
    `- Sitemap: ${PUBLIC_BASE}/sitemap.xml`,
    `- Zasięg i liczniki: ${PUBLIC_BASE}/coverage.json`,
    '',
  ].join('\n');
}
