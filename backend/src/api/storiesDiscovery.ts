import type { Hono } from 'hono';
import { CONFIG } from '../config/index';
import { cityBbox } from '../admin/cities';
import { originFromRequest } from '../core/media';
import {
  CATEGORY_EVENTS,
  CATEGORY_LIVE,
  MAX_GEO_TILES,
  STATUS_APPROVED,
  TTL_MS,
  geoTilesForBbox,
  type StoryRow,
} from '../core/models';
import { addDaysWarsaw, todayWarsaw } from '../seed/core/dates';
import { parseEventDescription } from '../seed/core/eventFormat';
import { flatNorm, isCinemaSource } from '../seed/core/match';
import { NEW_BADGE_WINDOW_MS } from '../seed/core/signals';
import type { ProviderId } from '../seed/core/types';

export const DISCOVERY_ISOLATE_TTL_MS = 15 * 60_000;
export const SEARCH_INDEX_ISOLATE_TTL_MS = 60 * 60_000;
export const SEARCH_INDEX_CACHE_MAX_ENTRIES = 30;
export const HIGHLIGHTS_CACHE_MAX_ENTRIES = 40;
export const HIGHLIGHTS_DEFAULT_LIMIT = 10;
export const HIGHLIGHTS_DEFAULT_DAYS = 366;
export const BY_IDS_MAX = 30;
export const BY_IDS_MAX_ID_LEN = 64;

const HIGHLIGHTS_CACHE_CONTROL = 'public, max-age=1800, stale-while-revalidate=3600';
const SEARCH_INDEX_CACHE_CONTROL = 'public, max-age=7200, stale-while-revalidate=14400';
const BY_IDS_CACHE_CONTROL = 'public, max-age=300';
const HIGHLIGHTS_TOTAL_BUDGET = 1600;
const SEARCH_INDEX_SLICE_LIMIT = 2500;
const SEARCH_INDEX_NEAR_DAYS = 7;
const SEARCH_INDEX_FAR_START_DAYS = 8;
const SEARCH_INDEX_FAR_END_DAYS = 366;
const NEWEST_FALLBACK_WINDOW_MS = 14 * 86_400_000;
const NEWEST_FALLBACK_MIN = 4;
const FUTURE_SKEW_MS = 60_000;
const MAX_PER_TITLE = 1;
const MAX_PER_VENUE = 2;
const TITLE_KEY_MAX_LEN = 32;
const ETAG_EXACT_HASH_LIMIT = 8192;
const ETAG_SAMPLE_POINTS = 4096;
const UNKNOWN_SORT_TIME = '99:99';
const SHOWTIME_HHMM_RE = /^\d{1,2}:\d{2}$/;

interface CityBbox {
  swLat: number;
  swLng: number;
  neLat: number;
  neLng: number;
}

interface SerializedCacheEntry {
  storedAt: number;
  body: string;
  etag: string;
}

interface CachePolicy {
  isolateTtlMs: number;
  cacheControl: string;
}

const HIGHLIGHTS_POLICY: CachePolicy = {
  isolateTtlMs: DISCOVERY_ISOLATE_TTL_MS,
  cacheControl: HIGHLIGHTS_CACHE_CONTROL,
};

const SEARCH_INDEX_POLICY: CachePolicy = {
  isolateTtlMs: SEARCH_INDEX_ISOLATE_TTL_MS,
  cacheControl: SEARCH_INDEX_CACHE_CONTROL,
};

interface HighlightCandidate {
  id: string;
  description: string;
  event_date: string | null;
  showtimes: string | null;
  external_id: string | null;
  is_sold_out: number;
  rank_score: number | null;
  signal_flags: number | null;
  sources_count: number | null;
  first_seen_at: number | null;
  meta: string | null;
}

interface SearchIndexSliceRow {
  cnt: number | null;
  chunk: string | null;
}

interface DiversityState {
  titleCounts: Map<string, number>;
  venueCounts: Map<string, number>;
  selected: HighlightCandidate[];
}

interface DiscoveryContext {
  env: Env;
  req: {
    url: string;
    header: (name: string) => string | undefined;
    query: (name: string) => string | undefined;
  };
  executionCtx: { waitUntil(promise: Promise<unknown>): void };
}

export interface StoriesDiscoveryDeps<TRow extends StoryRow, TJson> {
  applyEventLiveness: (
    row: { category: string | null; event_date: string | null; showtimes?: string | null; showtime_booking?: string | null },
    today?: string,
  ) => boolean;
  hydrateStoriesByIds: (db: D1Database, ids: string[]) => Promise<TRow[]>;
  storyJson: (row: TRow, c: { env: Env; req: { url: string } }, precomputedOrigin?: string) => TJson;
}

const highlightsCache = new Map<string, SerializedCacheEntry>();
const searchIndexCache = new Map<string, SerializedCacheEntry>();

export function clearStoriesDiscoveryCache(): void {
  highlightsCache.clear();
  searchIndexCache.clear();
}

function isFresh(storedAt: number, nowMs: number, ttlMs: number): boolean {
  return nowMs >= storedAt && nowMs - storedAt < ttlMs;
}

function evictOldest(cache: Map<string, SerializedCacheEntry>): void {
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) cache.delete(oldest);
}

function storeEntry(
  cache: Map<string, SerializedCacheEntry>,
  maxEntries: number,
  key: string,
  entry: SerializedCacheEntry,
): void {
  cache.delete(key);
  if (cache.size >= maxEntries) evictOldest(cache);
  cache.set(key, entry);
}

function edgeCache(): Cache | null {
  return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default ?? null;
}

async function matchEdgeCache(req: Request): Promise<Response | null> {
  const cache = edgeCache();
  if (!cache) return null;
  try {
    return (await cache.match(req)) ?? null;
  } catch {
    return null;
  }
}

function putEdgeCache(c: DiscoveryContext, req: Request, res: Response): void {
  const cache = edgeCache();
  if (!cache) return;
  const write = cache.put(req, res).catch(() => undefined);
  try {
    c.executionCtx.waitUntil(write);
  } catch {
    void write;
  }
}

function stripWeakPrefix(tag: string): string {
  const trimmed = tag.trim();
  return trimmed.startsWith('W/') || trimmed.startsWith('w/') ? trimmed.slice(2).trim() : trimmed;
}

function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const target = stripWeakPrefix(etag);
  return ifNoneMatch.split(',').some((part) => {
    const token = part.trim();
    return token === '*' || stripWeakPrefix(token) === target;
  });
}

function fastFnv1aHex(text: string): string {
  const len = text.length;
  const stride = len <= ETAG_EXACT_HASH_LIMIT ? 1 : Math.floor(len / ETAG_SAMPLE_POINTS);
  let hash = 0x811c9dc5;
  for (let i = 0; i < len; i += stride) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function buildJsonResponse(body: string, etag: string, cacheControl: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': cacheControl,
      ETag: etag,
    },
  });
}

function buildNotModifiedResponse(etag: string, cacheControl: string): Response {
  return new Response(null, {
    status: 304,
    headers: {
      'Cache-Control': cacheControl,
      ETag: etag,
    },
  });
}

function responseForEntry(
  ifNoneMatch: string | undefined,
  entry: SerializedCacheEntry,
  cacheControl: string,
): Response {
  return etagMatches(ifNoneMatch, entry.etag)
    ? buildNotModifiedResponse(entry.etag, cacheControl)
    : buildJsonResponse(entry.body, entry.etag, cacheControl);
}

async function serveCachedDiscovery(
  c: DiscoveryContext,
  cache: Map<string, SerializedCacheEntry>,
  maxEntries: number,
  policy: CachePolicy,
  isolateKey: string,
  canonicalUrl: string,
  nowMs: number,
  compute: () => Promise<{ body: string; etag: string }>,
): Promise<Response> {
  const ifNoneMatch = c.req.header('If-None-Match');
  const localHit = cache.get(isolateKey);
  if (localHit && isFresh(localHit.storedAt, nowMs, policy.isolateTtlMs)) {
    return responseForEntry(ifNoneMatch, localHit, policy.cacheControl);
  }

  // Strip Authorization so iOS Bearer requests share the public Cloudflare edge cache entry.
  const canonicalReq = new Request(canonicalUrl, { method: 'GET' });
  const edgeHit = await matchEdgeCache(canonicalReq);
  if (edgeHit) {
    const body = await edgeHit.text();
    const etag = edgeHit.headers.get('ETag') ?? `W/"${body.length}-${fastFnv1aHex(body)}"`;
    const entry: SerializedCacheEntry = { storedAt: nowMs, body, etag };
    storeEntry(cache, maxEntries, isolateKey, entry);
    return responseForEntry(ifNoneMatch, entry, policy.cacheControl);
  }

  const built = await compute();
  const entry: SerializedCacheEntry = { storedAt: nowMs, body: built.body, etag: built.etag };
  storeEntry(cache, maxEntries, isolateKey, entry);
  const fullRes = buildJsonResponse(built.body, built.etag, policy.cacheControl);
  putEdgeCache(c, canonicalReq, fullRes.clone());
  return etagMatches(ifNoneMatch, built.etag)
    ? buildNotModifiedResponse(built.etag, policy.cacheControl)
    : fullRes;
}

function resolveCityTiles(rawCity: string | undefined): { city: string; bbox: CityBbox; tiles: string[] } | null {
  const city = rawCity?.trim() ?? '';
  if (!city) return null;
  const bbox = cityBbox(city);
  if (!bbox) return null;
  const tiles = geoTilesForBbox(bbox.swLat, bbox.swLng, bbox.neLat, bbox.neLng, MAX_GEO_TILES);
  if (!tiles || tiles.length === 0) return null;
  return { city, bbox, tiles };
}

function extractSource(externalId: string | null): string | null {
  if (!externalId) return null;
  const dash = externalId.indexOf('-');
  return dash === -1 ? externalId : externalId.slice(0, dash);
}

function safeLiveness<TRow extends StoryRow, TJson>(
  deps: StoriesDiscoveryDeps<TRow, TJson>,
  row: { category: string | null; event_date: string | null; showtimes?: string | null; showtime_booking?: string | null },
  today: string,
): boolean {
  try {
    return deps.applyEventLiveness(row, today);
  } catch {
    return true;
  }
}

function parseJsonObjectSafe(raw: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

function extractMetaVenue(meta: string | null): string {
  if (!meta) return '';
  const obj = parseJsonObjectSafe(meta);
  if (!obj || typeof obj.venue !== 'string') return '';
  return obj.venue.trim();
}

function rawTitleFromDescription(description: string): string {
  const parsed = parseEventDescription(description);
  if (parsed) return parsed.title;
  const colon = description.indexOf(':');
  return colon > 0 ? description.slice(0, colon) : description;
}

function normalizedTitleKey(description: string): string {
  return flatNorm(rawTitleFromDescription(description)).slice(0, TITLE_KEY_MAX_LEN).trim();
}

function normalizedVenueKey(description: string, meta: string | null): string {
  const fromMeta = extractMetaVenue(meta);
  if (fromMeta) return flatNorm(fromMeta).trim();
  const parsed = parseEventDescription(description);
  if (!parsed || !parsed.loc) return '';
  const comma = parsed.loc.indexOf(',');
  const venue = comma > 0 ? parsed.loc.slice(0, comma) : parsed.loc;
  return flatNorm(venue).trim();
}

function numOr(value: number | null | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function compareStringsAsc(a: string, b: string): number {
  if (a === b) return 0;
  return a < b ? -1 : 1;
}

function compareEventDateAsc(a: string | null, b: string | null): number {
  return compareStringsAsc(a ?? '9999-99-99', b ?? '9999-99-99');
}

function compareFeatured(a: HighlightCandidate, b: HighlightCandidate): number {
  const rankDiff = numOr(b.rank_score, 0) - numOr(a.rank_score, 0);
  if (rankDiff !== 0) return rankDiff;
  const sourceDiff = numOr(b.sources_count, 1) - numOr(a.sources_count, 1);
  if (sourceDiff !== 0) return sourceDiff;
  const dateDiff = compareEventDateAsc(a.event_date, b.event_date);
  if (dateDiff !== 0) return dateDiff;
  return compareStringsAsc(a.id, b.id);
}

function compareNewest(a: HighlightCandidate, b: HighlightCandidate): number {
  const seenDiff = numOr(b.first_seen_at, 0) - numOr(a.first_seen_at, 0);
  if (seenDiff !== 0) return seenDiff;
  const rankDiff = numOr(b.rank_score, 0) - numOr(a.rank_score, 0);
  if (rankDiff !== 0) return rankDiff;
  const dateDiff = compareEventDateAsc(a.event_date, b.event_date);
  if (dateDiff !== 0) return dateDiff;
  return compareStringsAsc(a.id, b.id);
}

function canAcceptCandidate(titleKey: string, venueKey: string, state: DiversityState): boolean {
  if (titleKey && (state.titleCounts.get(titleKey) ?? 0) >= MAX_PER_TITLE) return false;
  if (venueKey && (state.venueCounts.get(venueKey) ?? 0) >= MAX_PER_VENUE) return false;
  return true;
}

function recordDiverseCandidate(candidate: HighlightCandidate, state: DiversityState): void {
  const titleKey = normalizedTitleKey(candidate.description);
  const venueKey = normalizedVenueKey(candidate.description, candidate.meta);
  if (!canAcceptCandidate(titleKey, venueKey, state)) return;
  if (titleKey) state.titleCounts.set(titleKey, (state.titleCounts.get(titleKey) ?? 0) + 1);
  if (venueKey) state.venueCounts.set(venueKey, (state.venueCounts.get(venueKey) ?? 0) + 1);
  state.selected.push(candidate);
}

function selectDiverse(sorted: HighlightCandidate[], limit: number): HighlightCandidate[] {
  const state: DiversityState = { titleCounts: new Map(), venueCounts: new Map(), selected: [] };
  let idx = 0;
  while (idx < sorted.length && state.selected.length < limit) {
    recordDiverseCandidate(sorted[idx], state);
    idx += 1;
  }
  return state.selected;
}

function isEligibleHighlight<TRow extends StoryRow, TJson>(
  deps: StoriesDiscoveryDeps<TRow, TJson>,
  row: HighlightCandidate,
  includeCinema: boolean,
  today: string,
): boolean {
  if (row.is_sold_out === 1) return false;
  const source = extractSource(row.external_id);
  if (!includeCinema && source !== null && isCinemaSource(source as ProviderId)) return false;
  return safeLiveness(
    deps,
    { category: CATEGORY_EVENTS, event_date: row.event_date, showtimes: row.showtimes },
    today,
  );
}

function hasFeaturedSignal(row: HighlightCandidate): boolean {
  return numOr(row.rank_score, 0) > 0 || numOr(row.signal_flags, 0) > 0 || numOr(row.sources_count, 1) >= 2;
}

function isInFirstSeenWindow(row: HighlightCandidate, minMs: number, maxMs: number): boolean {
  if (typeof row.first_seen_at !== 'number' || !Number.isFinite(row.first_seen_at)) return false;
  return row.first_seen_at > 0 && row.first_seen_at >= minMs && row.first_seen_at <= maxMs;
}

function selectNewest(
  eligible: HighlightCandidate[],
  featuredIds: Set<string>,
  nowMs: number,
  limit: number,
): HighlightCandidate[] {
  const maxMs = nowMs + FUTURE_SKEW_MS;
  const pool = eligible.filter((row) => !featuredIds.has(row.id));
  const primaryPool = pool
    .filter((row) => isInFirstSeenWindow(row, nowMs - NEW_BADGE_WINDOW_MS, maxMs))
    .sort(compareNewest);
  const primary = selectDiverse(primaryPool, limit);
  if (primary.length >= Math.min(NEWEST_FALLBACK_MIN, limit)) return primary;
  const fallbackPool = pool
    .filter((row) => isInFirstSeenWindow(row, nowMs - NEWEST_FALLBACK_WINDOW_MS, maxMs))
    .sort(compareNewest);
  return selectDiverse(fallbackPool, limit);
}

// Evaluate per-tile queries so multi-tile cities avoid meridian clipping and temp B-trees.
function buildHighlightTileStmt(
  db: D1Database,
  tile: string,
  fromDay: string,
  toDay: string,
  bbox: CityBbox,
  includeCinema: boolean,
  perTileLimit: number,
): D1PreparedStatement {
  const cinemaCond = includeCinema ? '' : `AND (p.tags IS NULL OR p.tags NOT LIKE '%"filmy"%')`;
  const sql = `SELECT p.id, p.description, p.event_date, p.showtimes, p.external_id,
            p.is_sold_out, p.rank_score, p.signal_flags, p.sources_count,
            p.first_seen_at, p.meta
       FROM posts p
      WHERE p.status = '${STATUS_APPROVED}'
        AND p.category = '${CATEGORY_EVENTS}'
        AND p.geo_tile = ?
        AND p.event_date >= ?
        AND p.event_date <= ?
        AND p.lat BETWEEN ? AND ?
        AND p.lng BETWEEN ? AND ?
        ${cinemaCond}
      ORDER BY p.event_date ASC, p.id ASC
      LIMIT ?`;
  return db.prepare(sql).bind(tile, fromDay, toDay, bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng, perTileLimit);
}

function buildSearchIndexSliceStmt(
  db: D1Database,
  tile: string,
  fromDay: string,
  toDay: string,
  bbox: CityBbox,
): D1PreparedStatement {
  const sql = `SELECT COUNT(*) AS cnt, group_concat(item_json, ',') AS chunk
     FROM (
       SELECT json_object(
         'id', p.id,
         'ds', p.description,
         'd', p.event_date,
         'tm', CASE WHEN p.showtimes IS NOT NULL AND json_valid(p.showtimes) AND json_type(p.showtimes) = 'array' THEN json(p.showtimes) ELSE json('[]') END,
         'tg', CASE WHEN p.tags IS NOT NULL AND json_valid(p.tags) AND json_type(p.tags) = 'array' THEN json(p.tags) ELSE json('[]') END,
         's', CASE
           WHEN p.external_id IS NULL OR p.external_id = '' THEN NULL
           WHEN instr(p.external_id, '-') > 0 THEN substr(p.external_id, 1, instr(p.external_id, '-') - 1)
           ELSE p.external_id
         END,
         'th', COALESCE(
           NULLIF(p.external_thumb_url, ''),
           NULLIF(p.external_media_url, ''),
           CASE WHEN p.thumb_key IS NOT NULL AND p.thumb_key <> '' THEN '/media/' || p.thumb_key END,
           CASE WHEN p.media_key IS NOT NULL AND p.media_key <> '' THEN '/media/' || p.media_key END
         ),
         'so', p.is_sold_out,
         'rk', p.rank_score,
         'fl', p.signal_flags,
         'sc', p.sources_count,
         'fs', CASE WHEN p.first_seen_at IS NOT NULL THEN CAST(p.first_seen_at / 1000 AS INTEGER) END,
         'lu', CASE WHEN p.meta IS NOT NULL AND json_valid(p.meta) AND json_type(p.meta, '$.venue') = 'text' THEN json_extract(p.meta, '$.venue') END,
         'ar', CASE
           WHEN p.meta IS NOT NULL AND json_valid(p.meta) THEN COALESCE(
             CASE WHEN json_type(p.meta, '$.artist') = 'text' THEN NULLIF(trim(json_extract(p.meta, '$.artist')), '') END,
             CASE WHEN json_type(p.meta, '$.lineup[0]') = 'text' THEN NULLIF(trim(json_extract(p.meta, '$.lineup[0]')), '') END
           )
         END
       ) AS item_json
       FROM posts p
       WHERE p.status = '${STATUS_APPROVED}'
         AND p.category = '${CATEGORY_EVENTS}'
         AND p.geo_tile = ?
         AND p.event_date >= ?
         AND p.event_date <= ?
         AND p.lat BETWEEN ? AND ?
         AND p.lng BETWEEN ? AND ?
       ORDER BY p.event_date ASC, p.id ASC
       LIMIT ${SEARCH_INDEX_SLICE_LIMIT}
     )`;
  return db.prepare(sql).bind(tile, fromDay, toDay, bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng);
}

function normalizeKnownShowtime(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!SHOWTIME_HHMM_RE.test(trimmed)) return null;
  const padded = trimmed.length === 4 ? `0${trimmed}` : trimmed;
  return padded === CONFIG.time.unknownTime ? null : padded;
}

function parseRawShowtimesArray(raw: string | null | undefined): unknown[] | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

function earliestLiveShowtime(row: Pick<StoryRow, 'showtimes' | 'description'>): string {
  const parsed = parseRawShowtimesArray(row.showtimes);
  if (parsed && parsed.length > 0) {
    const known = parsed
      .map(normalizeKnownShowtime)
      .filter((time): time is string => time !== null)
      .sort(compareStringsAsc);
    return known[0] ?? UNKNOWN_SORT_TIME;
  }
  const fromDesc = normalizeKnownShowtime(parseEventDescription(row.description)?.time);
  return fromDesc ?? UNKNOWN_SORT_TIME;
}

function compareHighlightChrono(a: StoryRow, b: StoryRow): number {
  const dateDiff = compareEventDateAsc(a.event_date, b.event_date);
  if (dateDiff !== 0) return dateDiff;
  const timeDiff = compareStringsAsc(earliestLiveShowtime(a), earliestLiveShowtime(b));
  if (timeDiff !== 0) return timeDiff;
  return compareStringsAsc(a.id, b.id);
}

function hydrateChronoStories<TRow extends StoryRow, TJson>(
  ids: string[],
  byId: Map<string, TRow>,
  serialize: (row: TRow) => TJson,
): TJson[] {
  return ids
    .map((id) => byId.get(id))
    .filter((row): row is TRow => row !== undefined)
    .sort(compareHighlightChrono)
    .map(serialize);
}

async function computeHighlightsPayload<TRow extends StoryRow, TJson>(
  c: DiscoveryContext,
  deps: StoriesDiscoveryDeps<TRow, TJson>,
  city: string,
  bbox: CityBbox,
  tiles: string[],
  limit: number,
  days: number,
  includeCinema: boolean,
  today: string,
  nowMs: number,
  origin: string,
): Promise<{ body: string; etag: string }> {
  const toDay = addDaysWarsaw(today, days);
  const perTileLimit = Math.ceil(HIGHLIGHTS_TOTAL_BUDGET / tiles.length);
  const stmts = tiles.map((tile) =>
    buildHighlightTileStmt(c.env.DB, tile, today, toDay, bbox, includeCinema, perTileLimit),
  );
  const batchRes = await c.env.DB.batch<HighlightCandidate>(stmts);
  const candidates = batchRes.flatMap((res) => res.results ?? []);
  const eligible = candidates.filter((row) => isEligibleHighlight(deps, row, includeCinema, today));

  const featuredPool = eligible.filter(hasFeaturedSignal).sort(compareFeatured);
  const featuredPicks = selectDiverse(featuredPool, limit);
  const featuredIds = featuredPicks.map((row) => row.id);
  const newestPicks = selectNewest(eligible, new Set(featuredIds), nowMs, limit);
  const newestIds = newestPicks.map((row) => row.id);

  const hydrated = await deps.hydrateStoriesByIds(c.env.DB, [...featuredIds, ...newestIds]);
  const liveHydrated = hydrated.filter((row) => safeLiveness(deps, row, today));
  const byId = new Map(liveHydrated.map((row) => [row.id, row]));
  const serialize = (row: TRow) => deps.storyJson(row, c, origin);

  const featured = hydrateChronoStories(featuredIds, byId, serialize);
  const newest = hydrateChronoStories(newestIds, byId, serialize);
  const featuredJson = JSON.stringify(featured);
  const newestJson = JSON.stringify(newest);
  const digest = fastFnv1aHex(`${featuredJson}|${newestJson}`);
  const etag = `W/"hl-${city}-${today}-${featured.length}-${newest.length}-${digest}"`;
  const body = `{"city":${JSON.stringify(city)},"featured":${featuredJson},"newest":${newestJson},"generatedAt":${nowMs}}`;
  return { body, etag };
}

async function computeSearchIndexPayload(
  db: D1Database,
  city: string,
  bbox: CityBbox,
  tiles: string[],
  today: string,
  nowMs: number,
): Promise<{ body: string; etag: string }> {
  const slices: Array<[string, string]> = [
    [today, addDaysWarsaw(today, SEARCH_INDEX_NEAR_DAYS)],
    [addDaysWarsaw(today, SEARCH_INDEX_FAR_START_DAYS), addDaysWarsaw(today, SEARCH_INDEX_FAR_END_DAYS)],
  ];
  const stmts = slices.flatMap(([fromDay, toDay]) =>
    tiles.map((tile) => buildSearchIndexSliceStmt(db, tile, fromDay, toDay, bbox)),
  );
  const batchRes = await db.batch<SearchIndexSliceRow>(stmts);
  const rows = batchRes.map((res) => res.results?.[0] ?? { cnt: 0, chunk: null });
  const count = rows.reduce((sum, row) => sum + Number(row.cnt ?? 0), 0);
  const chunks = rows
    .map((row) => row.chunk)
    .filter((chunk): chunk is string => typeof chunk === 'string' && chunk.length > 0);
  const itemsContent = chunks.join(',');
  const digest = fastFnv1aHex(itemsContent);
  const etag = `W/"${city}-${today}-${count}-${itemsContent.length}-${digest}"`;
  const body = `{"city":${JSON.stringify(city)},"v":1,"generatedAt":${nowMs},"count":${count},"items":[${itemsContent}]}`;
  return { body, etag };
}

function parseUniqueIds(raw: string | undefined): string[] {
  if (!raw) return [];
  const parts = raw
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0 && id.length <= BY_IDS_MAX_ID_LEN);
  return [...new Set(parts)];
}

function buildByIdsResponse(body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': BY_IDS_CACHE_CONTROL,
    },
  });
}

function parseCachedStories(rawBody: string): Array<Record<string, unknown>> | null {
  const parsed = parseJsonObjectSafe(rawBody);
  if (!parsed || !Array.isArray(parsed.stories)) return null;
  return parsed.stories as Array<Record<string, unknown>>;
}

function indexStoriesById(
  stories: Array<Record<string, unknown>>,
): Map<string, Record<string, unknown>> | null {
  if (!stories.every((story) => typeof story.id === 'string')) return null;
  return new Map(stories.map((story) => [story.id as string, story]));
}

function orderCachedByIds(rawBody: string, ids: string[]): string {
  const stories = parseCachedStories(rawBody);
  if (!stories || stories.length <= 1) return rawBody;
  const byId = indexStoriesById(stories);
  if (!byId) return rawBody;
  const ordered = ids
    .map((id) => byId.get(id))
    .filter((story): story is Record<string, unknown> => story !== undefined);
  return JSON.stringify({ stories: ordered });
}

function pickByOrder<TJson>(ids: string[], byId: Map<string, TJson>): TJson[] {
  return ids
    .map((id) => byId.get(id))
    .filter((story): story is TJson => story !== undefined);
}

function isPublicHydratedRow(row: StoryRow, liveCutoffMs: number): boolean {
  if (row.status !== STATUS_APPROVED) return false;
  if (row.category === CATEGORY_LIVE) return row.created_at >= liveCutoffMs;
  return true;
}

export function registerStoriesDiscoveryRoutes<TRow extends StoryRow, TJson>(
  routes: Hono<{ Bindings: Env }>,
  deps: StoriesDiscoveryDeps<TRow, TJson>,
): void {
  routes.get('/highlights', async (c) => {
    const resolved = resolveCityTiles(c.req.query('city'));
    if (!resolved) return c.json({ error: 'Invalid or missing city' }, 400);

    const nowMs = Date.now();
    const today = todayWarsaw();
    const origin = originFromRequest(c);
    // Ignore limit, days, and includeCinema query params to cap cache keys at one per city per day.
    const isolateKey = `${resolved.city}\n${today}`;
    const canonicalUrl = `${origin}/stories/highlights?city=${encodeURIComponent(resolved.city)}&day=${today}`;

    return serveCachedDiscovery(
      c as unknown as DiscoveryContext,
      highlightsCache,
      HIGHLIGHTS_CACHE_MAX_ENTRIES,
      HIGHLIGHTS_POLICY,
      isolateKey,
      canonicalUrl,
      nowMs,
      () =>
        computeHighlightsPayload(
          c as unknown as DiscoveryContext,
          deps,
          resolved.city,
          resolved.bbox,
          resolved.tiles,
          HIGHLIGHTS_DEFAULT_LIMIT,
          HIGHLIGHTS_DEFAULT_DAYS,
          false,
          today,
          nowMs,
          origin,
        ),
    );
  });

  routes.get('/search-index', async (c) => {
    const resolved = resolveCityTiles(c.req.query('city'));
    if (!resolved) return c.json({ error: 'Invalid or missing city' }, 400);

    const nowMs = Date.now();
    const today = todayWarsaw();
    const origin = originFromRequest(c);
    const isolateKey = `${resolved.city}\n${today}`;
    const canonicalUrl = `${origin}/stories/search-index?city=${encodeURIComponent(resolved.city)}`;

    return serveCachedDiscovery(
      c as unknown as DiscoveryContext,
      searchIndexCache,
      SEARCH_INDEX_CACHE_MAX_ENTRIES,
      SEARCH_INDEX_POLICY,
      isolateKey,
      canonicalUrl,
      nowMs,
      () => computeSearchIndexPayload(c.env.DB, resolved.city, resolved.bbox, resolved.tiles, today, nowMs),
    );
  });

  routes.get('/by-ids', async (c) => {
    const ids = parseUniqueIds(c.req.query('ids'));
    if (ids.length > BY_IDS_MAX) {
      return c.json({ error: `max ${BY_IDS_MAX} ids per request` }, 400);
    }
    if (ids.length === 0) return buildByIdsResponse('{"stories":[]}');

    const origin = originFromRequest(c);
    const sortedIds = [...ids].sort(compareStringsAsc);
    const canonicalUrl = `${origin}/stories/by-ids?ids=${sortedIds.map(encodeURIComponent).join(',')}`;
    // Strip Authorization so iOS Bearer requests share the public Cloudflare edge cache entry.
    const canonicalReq = new Request(canonicalUrl, { method: 'GET' });
    const edgeHit = await matchEdgeCache(canonicalReq);
    if (edgeHit) {
      const cachedBody = await edgeHit.text();
      return buildByIdsResponse(orderCachedByIds(cachedBody, ids));
    }

    const rows = await deps.hydrateStoriesByIds(c.env.DB, sortedIds);
    const liveCutoffMs = Date.now() - TTL_MS;
    const byId = new Map(
      rows
        .filter((row) => isPublicHydratedRow(row, liveCutoffMs))
        .map((row) => [row.id, deps.storyJson(row, c, origin)]),
    );
    const canonicalBody = JSON.stringify({ stories: pickByOrder(sortedIds, byId) });
    putEdgeCache(c as unknown as DiscoveryContext, canonicalReq, buildByIdsResponse(canonicalBody));
    const orderedBody = JSON.stringify({ stories: pickByOrder(ids, byId) });
    return buildByIdsResponse(orderedBody);
  });
}
