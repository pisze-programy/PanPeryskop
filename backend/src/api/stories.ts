import { CONFIG } from '../config/index';
import { Hono } from 'hono';
import { authenticate } from './auth';
import {
  StoryRow,
  HeatmapCell,
  POPULARITY_WEIGHTS,
  TTL_MS,
  POST_CATEGORY_SET,
  STATUS_APPROVED,
  CATEGORY_EVENTS,
  CATEGORY_FOOD,
  CATEGORY_LIVE,
  MAX_GEO_TILES,
  geoTilesForBbox,
} from '../core/models';
import { mediaUrl, originFromRequest, resolvePostMedia } from '../core/media';
import { tagCatalog, type TagEntry } from '../core/tagCatalog';
import { cityBbox } from '../admin/cities';
import { addDaysWarsaw, todayWarsaw, warsawLocalMs } from '../seed/core/dates';
import {
  badgesFromSignals,
  sanitizeSignalFlags,
  sanitizeSourcesCount,
  type StoryBadge,
} from '../seed/core/signals';
import { PROVIDER_CONFIGS } from '../seed/providers/registry';
import { clearStoriesDiscoveryCache, registerStoriesDiscoveryRoutes } from './storiesDiscovery';

export const storiesRoutes = new Hono<{ Bindings: Env }>();

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const FOOD_CURSOR_DAY = '0000-00-00';
const TAG_RESTAURANTS = 'restauracje';
const TAG_CATALOG_TTL_MS = 10 * 60_000;
const TAG_COUNTS_TTL_MS = 3 * CONFIG.time.hourMs;
const TAG_COUNTS_MIN_OFFSET_DAYS = -1;
export const TAG_COUNTS_MAX_OFFSET_DAYS = 366;
export const MAX_RANGE_SPAN_DAYS = 366;
export const TAG_COUNTS_MAX_ENTRIES = 200;
export const CALENDAR_MAX_ENTRIES = 200;
export const STORIES_CACHE_MAX_ENTRIES = 200;
const LIVE_STORIES_TTL_MS = 60_000;
const STATIC_STORIES_TTL_MS = 300_000;
const USER_OVERLAY_CHUNK = 90;
const STORIES_MAX_LIMIT = 300;
const TODAY_EVENTS_PREFILTER_LIMIT = 800;
const ZOOMED_OUT_STORIES_LIMIT = 150;
const RANGE_DEFAULT_LIMIT = 40;
const RANGE_MAX_LIMIT = 100;
const MAX_KEYSET_ROUNDS = 5;

const ENABLED_SOURCE_IDS = PROVIDER_CONFIGS
  .filter((cfg) => cfg.enabled)
  .map((cfg) => cfg.id)
  .sort();

function liveShowtimes(showtimes: string[] | null, eventDate: string | null): { keep: boolean; showtimes: string[] | null } {
  if (!eventDate || !showtimes || showtimes.length === 0) return { keep: true, showtimes };
  const known = showtimes.filter((t) => t !== CONFIG.time.unknownTime);
  if (known.length === 0) return { keep: true, showtimes };
  const now = Date.now();
  const live = showtimes.filter((t) => t === CONFIG.time.unknownTime || warsawLocalMs(eventDate, t) + CONFIG.time.graceMs > now);
  return live.length > 0 ? { keep: true, showtimes: live } : { keep: false, showtimes: [] };
}

type BookingEntry = { time: string; kind: string; params: Record<string, string> };

interface LivenessRow {
  category: string | null;
  event_date: string | null;
  showtimes?: string | null;
  showtime_booking?: string | null;
  _parsedShowtimes?: string[] | null;
  _parsedBooking?: BookingEntry[] | null;
}

interface HydratedStoryRow extends StoryRow {
  _parsedShowtimes?: string[] | null;
  _parsedBooking?: BookingEntry[] | null;
}

function parseRowShowtimes(row: LivenessRow): string[] | null {
  if (row._parsedShowtimes !== undefined) return row._parsedShowtimes;
  return row.showtimes ? (JSON.parse(row.showtimes) as string[]) : null;
}

function trimRowBooking(row: LivenessRow, keptTimes: string[]): void {
  if (!row.showtime_booking && row._parsedBooking === undefined) return;
  const booking = row._parsedBooking !== undefined
    ? (row._parsedBooking ?? [])
    : (JSON.parse(row.showtime_booking!) as BookingEntry[]);
  const kept = booking.filter((b) => keptTimes.includes(b.time));
  row._parsedBooking = kept.length > 0 ? kept : null;
  row.showtime_booking = kept.length > 0 ? JSON.stringify(kept) : null;
}

function applyEventLiveness(row: LivenessRow, today = todayWarsaw()): boolean {
  if (row.category !== CATEGORY_EVENTS) return true;
  // Future days have no expired showtimes, so skip JSON parsing to stay within Worker CPU.
  if (row.event_date && row.event_date > today) return true;
  const times = parseRowShowtimes(row);
  const res = liveShowtimes(times, row.event_date);
  if (!res.keep) return false;
  row._parsedShowtimes = res.showtimes;
  if (!res.showtimes || (times !== null && res.showtimes.length === times.length)) return true;
  row.showtimes = JSON.stringify(res.showtimes);
  trimRowBooking(row, res.showtimes);
  return true;
}

let tagCatalogCache: { storedAt: number; entries: TagEntry[]; ids: Set<string> } | null = null;

async function cachedTagCatalog(db: D1Database): Promise<{ entries: TagEntry[]; ids: Set<string> }> {
  if (tagCatalogCache && Date.now() - tagCatalogCache.storedAt < TAG_CATALOG_TTL_MS) {
    return tagCatalogCache;
  }
  const entries = await tagCatalog(db);
  const ids = new Set(entries.map((t) => t.id));
  tagCatalogCache = { storedAt: Date.now(), entries, ids };
  return tagCatalogCache;
}

storiesRoutes.get('/tags', async (c) => {
  const { entries } = await cachedTagCatalog(c.env.DB);
  return c.json({ tags: entries.map((t) => ({ id: t.id, label: t.label })) });
});

interface TagCountRow {
  category: string | null;
  event_date: string | null;
  showtimes: string | null;
  tags: string | null;
}

interface CalendarDayRow {
  day: string;
  count: number;
}

interface CachedStoriesList {
  kind: 'list';
  storedAt: number;
  ttlMs: number;
  rows: HydratedStoryRow[];
}

interface CachedStoriesRange {
  kind: 'range';
  storedAt: number;
  ttlMs: number;
  rows: HydratedStoryRow[];
  nextCursor: string | null;
  hasMore: boolean;
}

type CachedStoriesEntry = CachedStoriesList | CachedStoriesRange;

const tagCountsCache = new Map<string, { storedAt: number; rows: TagCountRow[] }>();
const calendarCache = new Map<string, { storedAt: number; days: CalendarDayRow[] }>();
const storiesCache = new Map<string, CachedStoriesEntry>();

export function clearStoriesCache(): void {
  storiesCache.clear();
  clearStoriesDiscoveryCache();
}

export function clearTagCountsCache(): void {
  tagCountsCache.clear();
  calendarCache.clear();
  storiesCache.clear();
  clearStoriesDiscoveryCache();
  tagCatalogCache = null;
}

function isCacheFresh(storedAt: number, ttlMs: number, now: number): boolean {
  return now >= storedAt && now - storedAt < ttlMs;
}

function bboxGeoTiles(bbox: BBox): string[] | null {
  return geoTilesForBbox(bbox.swLat, bbox.swLng, bbox.neLat, bbox.neLng, MAX_GEO_TILES);
}

function geoTileSqlFromTiles(tiles: string[] | null, alias = ''): { cond: string; binds: string[] } {
  if (!tiles || tiles.length === 0) return { cond: '', binds: [] };
  const col = alias ? `${alias}.geo_tile` : 'geo_tile';
  if (tiles.length === 1) return { cond: `AND ${col} = ?`, binds: tiles };
  return { cond: `AND ${col} IN (${tiles.map(() => '?').join(',')})`, binds: tiles };
}

function geoTileSql(bbox: BBox, alias = ''): { cond: string; binds: string[] } {
  return geoTileSqlFromTiles(bboxGeoTiles(bbox), alias);
}

function isTagCountsDayInRange(day: string): boolean {
  const today = todayWarsaw();
  return day >= addDaysWarsaw(today, TAG_COUNTS_MIN_OFFSET_DAYS)
    && day <= addDaysWarsaw(today, TAG_COUNTS_MAX_OFFSET_DAYS);
}

function clampTagCountsRange(from: string, to: string): { from: string; to: string } | null {
  const today = todayWarsaw();
  const minDay = addDaysWarsaw(today, TAG_COUNTS_MIN_OFFSET_DAYS);
  const maxDay = addDaysWarsaw(today, TAG_COUNTS_MAX_OFFSET_DAYS);
  const effFrom = from < minDay ? minDay : from;
  const maxSpanEnd = addDaysWarsaw(effFrom, MAX_RANGE_SPAN_DAYS);
  const upperBound = maxDay < maxSpanEnd ? maxDay : maxSpanEnd;
  const effTo = to > upperBound ? upperBound : to;
  return effFrom <= effTo ? { from: effFrom, to: effTo } : null;
}

function evictOldestCacheKey<V>(cache: Map<string, V>): void {
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) cache.delete(oldest);
}

function storeBoundedCache<V>(cache: Map<string, V>, maxEntries: number, key: string, value: V): void {
  cache.delete(key);
  if (cache.size >= maxEntries) evictOldestCacheKey(cache);
  cache.set(key, value);
}

async function tagCountsDayRows(
  db: D1Database,
  key: string,
  bbox: BBox,
  day: string,
  today: string,
): Promise<TagCountRow[]> {
  const hit = tagCountsCache.get(key);
  if (hit && isCacheFresh(hit.storedAt, TAG_COUNTS_TTL_MS, Date.now())) {
    return hit.rows.map((row) => ({ ...row }));
  }

  const tileSql = geoTileSql(bbox);
  // Range bounds keep SQLite on idx_posts_approved_events_tile_day when geo_tile uses IN (...) without ANALYZE.
  const datePred = tileSql.binds.length > 0 ? 'AND event_date >= ? AND event_date <= ?' : 'AND event_date = ?';
  const dateBinds = tileSql.binds.length > 0 ? [day, day] : [day];
  // Future days skip showtime liveness, so omitting showtimes keeps the query on the covering index.
  const eventsSelect = day > today
    ? `SELECT '${CATEGORY_EVENTS}' AS category, event_date, NULL AS showtimes, tags FROM posts`
    : 'SELECT category, event_date, showtimes, tags FROM posts';

  // Separate queries keep SQLite on partial indexes instead of breaking them with OR category = 'food'.
  const [eventsRes, foodRes] = await db.batch<TagCountRow>([
    db
      .prepare(
        `${eventsSelect}
         WHERE status = '${STATUS_APPROVED}'
           AND category = '${CATEGORY_EVENTS}'
           ${tileSql.cond}
           ${datePred}
           AND lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?`,
      )
      .bind(...tileSql.binds, ...dateBinds, bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng),
    db
      .prepare(
        `SELECT category, event_date, showtimes, tags FROM posts
         WHERE status = '${STATUS_APPROVED}'
           AND category = '${CATEGORY_FOOD}'
           AND lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?`,
      )
      .bind(bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng),
  ]);

  const rows = [...(eventsRes.results || []), ...(foodRes.results || [])];
  storeBoundedCache(tagCountsCache, TAG_COUNTS_MAX_ENTRIES, key, { storedAt: Date.now(), rows });
  return rows.map((row) => ({ ...row }));
}

async function tagCountsRangeRows(
  db: D1Database,
  key: string,
  bbox: BBox,
  from: string,
  to: string,
): Promise<TagCountRow[]> {
  const hit = tagCountsCache.get(key);
  if (hit && isCacheFresh(hit.storedAt, TAG_COUNTS_TTL_MS, Date.now())) {
    return hit.rows.map((row) => ({ ...row }));
  }

  const tileSql = geoTileSql(bbox);
  // Select only indexed columns on events so SQLite scans the covering index without table lookups.
  const [eventsRes, foodRes] = await db.batch<TagCountRow>([
    db
      .prepare(
        `SELECT '${CATEGORY_EVENTS}' AS category, event_date, NULL AS showtimes, tags FROM posts
         WHERE status = '${STATUS_APPROVED}'
           AND category = '${CATEGORY_EVENTS}'
           ${tileSql.cond}
           AND event_date >= ?
           AND event_date <= ?
           AND lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?`,
      )
      .bind(...tileSql.binds, from, to, bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng),
    db
      .prepare(
        `SELECT category, event_date, showtimes, tags FROM posts
         WHERE status = '${STATUS_APPROVED}'
           AND category = '${CATEGORY_FOOD}'
           AND lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?`,
      )
      .bind(bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng),
  ]);

  const rows = [...(eventsRes.results || []), ...(foodRes.results || [])];
  storeBoundedCache(tagCountsCache, TAG_COUNTS_MAX_ENTRIES, key, { storedAt: Date.now(), rows });
  return rows.map((row) => ({ ...row }));
}

function addRowTags(counts: Map<string, number>, tagsJson: string | null): void {
  if (!tagsJson) return;
  const ids = (JSON.parse(tagsJson) as unknown[]).filter((id): id is string => typeof id === 'string');
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
}

function summarizeTagCounts(rows: TagCountRow[], today: string): { total: number; counts: { tag: string; count: number }[] } {
  const live = rows.filter((row) => applyEventLiveness(row, today));
  const counts = new Map<string, number>();
  for (const row of live) addRowTags(counts, row.tags);
  return {
    total: live.length,
    counts: Array.from(counts.entries()).map(([tag, count]) => ({ tag, count })),
  };
}

async function resolveRangeTagCounts(
  db: D1Database,
  city: string,
  bbox: BBox,
  from: string | undefined,
  to: string | undefined,
  today: string,
): Promise<{ ok: true; body: { total: number; counts: { tag: string; count: number }[] } } | { ok: false; error: string }> {
  if (!from || !to || !ISO_DAY_RE.test(from) || !ISO_DAY_RE.test(to) || from > to) {
    return { ok: false, error: 'Invalid from/to range' };
  }
  const clamped = clampTagCountsRange(from, to);
  if (!clamped) return { ok: true, body: { total: 0, counts: [] } };
  const rows = await tagCountsRangeRows(db, `${city}\n${clamped.from}\n${clamped.to}`, bbox, clamped.from, clamped.to);
  return { ok: true, body: summarizeTagCounts(rows, today) };
}

storiesRoutes.get('/tag-counts', async (c) => {
  const db = c.env.DB;
  const city = c.req.query('city');
  const day = c.req.query('day');
  const from = c.req.query('from');
  const to = c.req.query('to');
  if (!city) return c.json({ error: 'city required' }, 400);
  const bbox = cityBbox(city);
  if (!bbox) return c.json({ error: 'Unknown city' }, 404);

  const today = todayWarsaw();
  if (from !== undefined || to !== undefined) {
    const res = await resolveRangeTagCounts(db, city, bbox, from, to, today);
    return res.ok ? c.json(res.body) : c.json({ error: res.error }, 400);
  }

  if (!day) return c.json({ error: 'city and day required' }, 400);
  if (!ISO_DAY_RE.test(day)) return c.json({ error: 'Invalid day' }, 400);
  if (!isTagCountsDayInRange(day)) return c.json({ total: 0, counts: [] });

  const rows = await tagCountsDayRows(db, `${city}\n${day}`, bbox, day, today);
  return c.json(summarizeTagCounts(rows, today));
});

storiesRoutes.get('/sources', (c) => {
  return c.json({ sources: ENABLED_SOURCE_IDS });
});

function popularityExpr(): string {
  const { views: WV, likes: WL, shares: WS, dislikes: WD } = POPULARITY_WEIGHTS;
  return `MAX(0, p.views_count * ${WV} + p.likes_count * ${WL} + p.shares_count * ${WS} - p.dislikes_count * ${WD}) * (1 + (CAST(p.likes_count AS REAL) / MAX(p.views_count, 1)))`;
}

function storyRank(row: StoryRow): number {
  const { views: WV, likes: WL, shares: WS, dislikes: WD } = POPULARITY_WEIGHTS;
  const raw = Math.max(0, row.views_count * WV + row.likes_count * WL + row.shares_count * WS - row.dislikes_count * WD);
  return raw * (1 + row.likes_count / Math.max(row.views_count, 1));
}

export interface StoryJson {
  id: string;
  user_id: string;
  type: string;
  lat: number;
  lng: number;
  description: string;
  status: string;
  media_key: string | null;
  thumb_key: string | null;
  external_media_url?: string | null;
  external_thumb_url?: string | null;
  duration_ms: number | null;
  created_at: number;
  likes_count: number;
  views_count: number;
  shares_count: number;
  dislikes_count: number;
  grid_cell_id: string | null;
  is_sponsored: boolean;
  category: string;
  link_url: string | null;
  is_sold_out: boolean;
  external_id: string | null;
  showtimes: string[] | null;
  showtime_booking: { time: string; kind: string; params: Record<string, string> }[] | null;
  tags: string[] | null;
  distinction: string | null;
  source: string | null;
  meta: string | null;
  liked: boolean;
  disliked: boolean;
  watched: boolean;
  author_name: string;
  author_avatar_url: string | null;
  media_url: string | null;
  thumb_url: string | null;
  rank_score: number;
  signal_flags: number;
  sources_count: number;
  first_seen_at: number | null;
  badges: StoryBadge[];
}

function finiteNumberOr(value: number | null | undefined, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function normalizeFirstSeenAt(value: number | null | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function storyJson(
  r: HydratedStoryRow,
  c: { env: Env; req: { url: string } },
  precomputedOrigin?: string,
): StoryJson {
  const origin = precomputedOrigin ?? originFromRequest(c);
  const media = resolvePostMedia(origin, r);
  const showtimes = r._parsedShowtimes !== undefined
    ? r._parsedShowtimes
    : (r.showtimes ? (JSON.parse(r.showtimes) as string[]) : null);
  const showtimeBooking = r._parsedBooking !== undefined
    ? r._parsedBooking
    : (r.showtime_booking ? (JSON.parse(r.showtime_booking) as BookingEntry[]) : null);
  const source = r.external_id === null || r.external_id === '' ? null : r.external_id.split('-')[0];
  const rankScore = finiteNumberOr(r.rank_score, 0);
  const signalFlags = sanitizeSignalFlags(r.signal_flags);
  const sourcesCount = sanitizeSourcesCount(r.sources_count);
  const firstSeenAt = normalizeFirstSeenAt(r.first_seen_at);
  const badges = badgesFromSignals({
    rankScore,
    signalFlags,
    sourcesCount,
    firstSeenAt,
    isSoldOut: r.is_sold_out === 1,
    source,
  });
  return {
    id: r.id,
    user_id: r.user_id,
    type: r.type,
    lat: r.lat,
    lng: r.lng,
    description: r.description,
    status: r.status,
    media_key: r.media_key,
    thumb_key: r.thumb_key,
    duration_ms: r.duration_ms,
    created_at: r.created_at,
    likes_count: r.likes_count,
    views_count: r.views_count,
    shares_count: r.shares_count,
    dislikes_count: r.dislikes_count,
    grid_cell_id: r.grid_cell_id,
    is_sponsored: r.is_sponsored === 1,
    category: r.category,
    link_url: r.link_url,
    is_sold_out: r.is_sold_out === 1,
    external_id: r.external_id,
    showtimes,
    showtime_booking: showtimeBooking,
    tags: r.tags ? JSON.parse(r.tags) : null,
    distinction: r.distinction === undefined ? null : r.distinction,
    source,
    meta: r.meta,
    liked: false,
    disliked: r.disliked === 1,
    watched: r.watched === 1,
    author_name: r.author_name === '' ? 'unknown' : r.author_name,
    author_avatar_url: mediaUrl(origin, r.author_avatar_key),
    media_url: media.media_url,
    thumb_url: media.thumb_url,
    rank_score: rankScore,
    signal_flags: signalFlags,
    sources_count: sourcesCount,
    first_seen_at: firstSeenAt,
    badges,
  };
}

type Query = Record<string, string | undefined>;
interface BBox { swLat: number; swLng: number; neLat: number; neLng: number }

export interface StoryCursor {
  day: string;
  id: string;
}

export function encodeStoryCursor(day: string, id: string): string {
  const bytes = new TextEncoder().encode(`${day}|${id}`);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
}

function decodeBase64UrlText(raw: string): string | null {
  try {
    const b64 = raw.replace(/-/g, '+').replace(/_/g, '/');
    const pad = b64.length % 4 === 0 ? '' : '='.repeat(4 - (b64.length % 4));
    const bin = atob(b64 + pad);
    const bytes = Uint8Array.from(bin, (ch) => ch.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function decodeStoryCursor(raw: string): StoryCursor | null {
  if (!raw || raw.length > 512) return null;
  const text = decodeBase64UrlText(raw);
  if (!text) return null;
  const sep = text.indexOf('|');
  if (sep <= 0 || sep === text.length - 1) return null;
  const day = text.slice(0, sep);
  const id = text.slice(sep + 1);
  if (day !== FOOD_CURSOR_DAY && !ISO_DAY_RE.test(day)) return null;
  return { day, id };
}

function parseBBox(q: Query): BBox | null {
  const num = (v: string | undefined) => (v === undefined ? NaN : parseFloat(v));
  const swLat = num(q.sw_lat);
  const swLng = num(q.sw_lng);
  const neLat = num(q.ne_lat);
  const neLng = num(q.ne_lng);
  if (!isFinite(swLat) || !isFinite(swLng) || !isFinite(neLat) || !isFinite(neLng)) return null;
  if (neLat <= swLat || neLng <= swLng) return null;
  return { swLat, swLng, neLat, neLng };
}

type BboxOutcome = { ok: true; bbox: BBox; cacheKey: string } | { ok: false; status: 400 | 404; error: string };

function quantizeCoord(v: number): string {
  return (Math.round(v * 50) / 50).toFixed(2);
}

function resolveExplicitBbox(q: Query): BboxOutcome {
  const bbox = parseBBox(q);
  if (!bbox) return { ok: false, status: 400, error: 'Invalid or missing bbox' };
  const cacheKey = `${quantizeCoord(bbox.swLat)},${quantizeCoord(bbox.swLng)},${quantizeCoord(bbox.neLat)},${quantizeCoord(bbox.neLng)}`;
  return { ok: true, bbox, cacheKey };
}

function resolveCityBbox(city: string): BboxOutcome {
  const bbox = cityBbox(city);
  if (!bbox) return { ok: false, status: 404, error: 'Unknown city' };
  return { ok: true, bbox, cacheKey: `city:${city}` };
}

function resolveRequestBbox(q: Query): BboxOutcome {
  const hasBboxParam =
    q.sw_lat !== undefined || q.sw_lng !== undefined || q.ne_lat !== undefined || q.ne_lng !== undefined;
  if (hasBboxParam) return resolveExplicitBbox(q);
  if (q.city) return resolveCityBbox(q.city);
  return { ok: false, status: 400, error: 'Invalid or missing bbox' };
}

function parseValidDateRange(from: string | undefined, to: string | undefined): { from: string; to: string } | null {
  if (!from || !to) return null;
  if (!ISO_DAY_RE.test(from) || !ISO_DAY_RE.test(to)) return null;
  if (from > to) return null;
  if (to > addDaysWarsaw(from, MAX_RANGE_SPAN_DAYS)) return null;
  return { from, to };
}

export function parseStoriesLimit(raw: string | undefined): number {
  const n = raw ? parseInt(raw, 10) : 50;
  if (!Number.isFinite(n)) return 50;
  return Math.max(1, Math.min(STORIES_MAX_LIMIT, n));
}

export function parseRangeStoriesLimit(raw: string | undefined): number {
  const n = raw ? parseInt(raw, 10) : RANGE_DEFAULT_LIMIT;
  if (!Number.isFinite(n)) return RANGE_DEFAULT_LIMIT;
  return Math.max(1, Math.min(RANGE_MAX_LIMIT, n));
}

interface TagFilter {
  empty: boolean;
  cond: string;
  binds: string[];
  tags: string[] | null;
}

function buildTagSqlCond(tags: string[] | null): { cond: string; binds: string[] } {
  if (!tags || tags.length === 0) return { cond: '', binds: [] };
  return {
    cond: 'AND (' + tags.map(() => 'p.tags LIKE ?').join(' OR ') + ')',
    binds: tags.map((t) => `%"${t}"%`),
  };
}

async function resolveTagFilter(db: D1Database, q: Query): Promise<TagFilter> {
  if (q.tags === undefined && q.tag === undefined) return { empty: false, cond: '', binds: [], tags: null };
  const requested = String(q.tags ?? q.tag ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const { ids: valid } = await cachedTagCatalog(db);
  const tags = requested.filter((t) => valid.has(t));
  if (tags.length === 0) return { empty: true, cond: '', binds: [], tags: [] };
  const built = buildTagSqlCond(tags);
  return { empty: false, cond: built.cond, binds: built.binds, tags };
}

const STORY_SELECT_PUBLIC = `SELECT p.*, COALESCE(NULLIF(u.username, ''), 'unknown') as author_name,
                 u.avatar_key as author_avatar_key,
                 0 as watched, 0 as disliked
          FROM posts p
          JOIN users u ON p.user_id = u.id`;

function collectRowPostIds(result: D1Result<{ post_id: string }>, target: Set<string>): void {
  for (const row of result.results ?? []) target.add(row.post_id);
}

async function loadUserFlagChunk(
  db: D1Database,
  userId: string,
  chunk: string[],
  watched: Set<string>,
  disliked: Set<string>,
): Promise<void> {
  const ph = chunk.map(() => '?').join(',');
  const [viewsRes, dislikesRes] = await db.batch<{ post_id: string }>([
    db.prepare(`SELECT post_id FROM views WHERE user_id = ? AND post_id IN (${ph})`).bind(userId, ...chunk),
    db.prepare(`SELECT post_id FROM dislikes WHERE user_id = ? AND post_id IN (${ph})`).bind(userId, ...chunk),
  ]);
  collectRowPostIds(viewsRes, watched);
  collectRowPostIds(dislikesRes, disliked);
}

async function overlayUserStoryFlags(
  db: D1Database,
  userId: string | null,
  rows: HydratedStoryRow[],
): Promise<HydratedStoryRow[]> {
  if (!userId || rows.length === 0) return rows;
  const ids = [...new Set(rows.map((r) => r.id))];
  const watched = new Set<string>();
  const disliked = new Set<string>();
  for (let i = 0; i < ids.length; i += USER_OVERLAY_CHUNK) {
    await loadUserFlagChunk(db, userId, ids.slice(i, i + USER_OVERLAY_CHUNK), watched, disliked);
  }
  return rows.map((row) => ({
    ...row,
    watched: watched.has(row.id) ? 1 : 0,
    disliked: disliked.has(row.id) ? 1 : 0,
  }));
}

storiesRoutes.get('/calendar', async (c) => {
  const q = c.req.query();
  const loc = resolveRequestBbox(q);
  if (!loc.ok) return c.json({ error: loc.error }, loc.status);

  const tiles = bboxGeoTiles(loc.bbox);
  if (tiles === null) return c.json({ error: 'Bounding box too large' }, 400);

  const range = parseValidDateRange(q.from, q.to);
  if (!range) return c.json({ error: 'Invalid from/to range (max 366 days)' }, 400);

  const tagFilter = await resolveTagFilter(c.env.DB, q);
  c.header('Cache-Control', 'public, max-age=1800');
  if (tagFilter.empty) return c.json({ days: [] });

  const tagKey = tagFilter.tags ? [...tagFilter.tags].sort().join(',') : '';
  const cacheKey = `${loc.cacheKey}\n${range.from}\n${range.to}\n${tagKey}`;
  const hit = calendarCache.get(cacheKey);
  if (hit && isCacheFresh(hit.storedAt, TAG_COUNTS_TTL_MS, Date.now())) {
    return c.json({ days: hit.days });
  }

  const tileSql = geoTileSqlFromTiles(tiles, 'p');
  const sql = `SELECT p.event_date AS day, COUNT(*) AS count
    FROM posts p
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_EVENTS}'
      ${tileSql.cond}
      AND p.event_date >= ?
      AND p.event_date <= ?
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${tagFilter.cond}
    GROUP BY p.event_date
    ORDER BY p.event_date ASC`;
  const { results } = await c.env.DB
    .prepare(sql)
    .bind(...tileSql.binds, range.from, range.to, loc.bbox.swLat, loc.bbox.neLat, loc.bbox.swLng, loc.bbox.neLng, ...tagFilter.binds)
    .all<{ day: string; count: number }>();
  const days = (results ?? []).map((r) => ({ day: r.day, count: Number(r.count) }));
  storeBoundedCache(calendarCache, CALENDAR_MAX_ENTRIES, cacheKey, { storedAt: Date.now(), days });
  return c.json({ days });
});

interface StoryQueryInput {
  bbox: BBox;
  day: string | null;
  today: string;
  windowStart: number;
  now: number;
  category: string | null;
  tags: string[] | null;
  tagCond: string;
  tagBinds: string[];
  limit: number;
}

interface TodayEventCandidateRow {
  id: string;
  event_date: string | null;
  showtimes: string | null;
  rk: number;
}

function eventsFetchLimit(limit: number, zoomedOut: boolean): number {
  if (zoomedOut) return Math.min(ZOOMED_OUT_STORIES_LIMIT, Math.max(limit * 2, 100));
  return limit;
}

function buildTodayEventsPrefilterStmt(
  db: D1Database,
  input: StoryQueryInput,
  tiles: string[],
): D1PreparedStatement {
  const tileSql = geoTileSqlFromTiles(tiles, 'p');
  // Prefilter today without users JOIN so late-night events survive heavy daytime expiry.
  const sql = `SELECT p.id, p.event_date, p.showtimes, ${popularityExpr()} AS rk
    FROM posts p
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_EVENTS}'
      ${tileSql.cond}
      AND p.event_date >= ? AND p.event_date <= ?
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${input.tagCond}
    ORDER BY rk DESC
    LIMIT ${TODAY_EVENTS_PREFILTER_LIMIT}`;
  return db
    .prepare(sql)
    .bind(...tileSql.binds, input.today, input.today, input.bbox.swLat, input.bbox.neLat, input.bbox.swLng, input.bbox.neLng, ...input.tagBinds);
}

function isTodayCandidateLive(row: TodayEventCandidateRow, today: string): boolean {
  return applyEventLiveness(
    { category: CATEGORY_EVENTS, event_date: row.event_date, showtimes: row.showtimes },
    today,
  );
}

function selectLiveTodayEventIds(
  candidates: TodayEventCandidateRow[],
  today: string,
  limit: number,
): string[] {
  return candidates
    .filter((row) => isTodayCandidateLive(row, today))
    .slice(0, limit)
    .map((row) => row.id);
}

function buildEventsStoriesStmt(
  db: D1Database,
  input: StoryQueryInput,
  targetDay: string,
  tiles: string[] | null,
): D1PreparedStatement {
  const zoomedOut = tiles === null;
  const tileSql = geoTileSqlFromTiles(tiles, 'p');
  const fetchLimit = eventsFetchLimit(input.limit, zoomedOut);
  // Skip SQL sort on zoomed-out map so SQLite stops at LIMIT instead of sorting all of Poland.
  const orderClause = zoomedOut ? '' : `ORDER BY ${popularityExpr()} DESC`;
  // Range bounds keep SQLite on idx_posts_approved_events_tile_day when geo_tile uses IN (...) without ANALYZE.
  const datePred = zoomedOut ? 'AND p.event_date = ?' : 'AND p.event_date >= ? AND p.event_date <= ?';
  const dateBinds = zoomedOut ? [targetDay] : [targetDay, targetDay];
  const sql = `${STORY_SELECT_PUBLIC}
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_EVENTS}'
      ${tileSql.cond}
      ${datePred}
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${input.tagCond}
    ${orderClause}
    LIMIT ${fetchLimit}`;
  return db
    .prepare(sql)
    .bind(...tileSql.binds, ...dateBinds, input.bbox.swLat, input.bbox.neLat, input.bbox.swLng, input.bbox.neLng, ...input.tagBinds);
}

function buildLiveStoriesStmt(db: D1Database, input: StoryQueryInput, rowLimit: number): D1PreparedStatement {
  const sql = `${STORY_SELECT_PUBLIC}
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_LIVE}'
      AND p.created_at >= ?
      AND p.created_at <= ?
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${input.tagCond}
    ORDER BY ${popularityExpr()} DESC
    LIMIT ${rowLimit}`;
  return db
    .prepare(sql)
    .bind(input.windowStart, input.now, input.bbox.swLat, input.bbox.neLat, input.bbox.swLng, input.bbox.neLng, ...input.tagBinds);
}

function buildFoodStoriesStmt(db: D1Database, input: StoryQueryInput, rowLimit: number): D1PreparedStatement {
  const sql = `${STORY_SELECT_PUBLIC}
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_FOOD}'
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${input.tagCond}
    ORDER BY ${popularityExpr()} DESC
    LIMIT ${rowLimit}`;
  return db
    .prepare(sql)
    .bind(input.bbox.swLat, input.bbox.neLat, input.bbox.swLng, input.bbox.neLng, ...input.tagBinds);
}

function shouldIncludeFood(category: string | null, tags: string[] | null): boolean {
  const categoryAllows = category === null || category === CATEGORY_EVENTS || category === CATEGORY_FOOD;
  if (!categoryAllows) return false;
  return tags === null || tags.includes(TAG_RESTAURANTS);
}

function sortByStoryRankDesc(rows: HydratedStoryRow[]): HydratedStoryRow[] {
  return [...rows].sort((a, b) => storyRank(b) - storyRank(a));
}

function reserveOtherStoryQuota(rowLimit: number, otherCount: number): number {
  return Math.min(otherCount, Math.floor(rowLimit / 2));
}

function mergeBoundedStoryRows(
  rawRows: HydratedStoryRow[],
  today: string,
  rowLimit: number,
): HydratedStoryRow[] {
  const liveRows = rawRows.filter((row) => applyEventLiveness(row, today));
  const eventRows = sortByStoryRankDesc(liveRows.filter((row) => row.category === CATEGORY_EVENTS));
  const otherRows = sortByStoryRankDesc(liveRows.filter((row) => row.category !== CATEGORY_EVENTS));
  if (eventRows.length + otherRows.length <= rowLimit) {
    return sortByStoryRankDesc([...eventRows, ...otherRows]);
  }
  // Reserve slots for non-event rows so high-volume event days cannot truncate zero-view restaurants.
  const otherQuota = Math.max(Math.floor(rowLimit / 2), rowLimit - eventRows.length);
  const keptOther = otherRows.slice(0, Math.min(otherRows.length, otherQuota));
  const keptEvents = eventRows.slice(0, rowLimit - keptOther.length);
  return sortByStoryRankDesc([...keptEvents, ...keptOther]);
}

async function fetchTodayBoundedStoriesRows(
  db: D1Database,
  input: StoryQueryInput,
  tiles: string[],
  includeLive: boolean,
  includeFood: boolean,
  rowLimit: number,
): Promise<HydratedStoryRow[]> {
  const stmts: D1PreparedStatement[] = [buildTodayEventsPrefilterStmt(db, input, tiles)];
  if (includeLive) stmts.push(buildLiveStoriesStmt(db, input, rowLimit));
  if (includeFood) stmts.push(buildFoodStoriesStmt(db, input, rowLimit));
  const batchResults = stmts.length === 1
    ? [await stmts[0].all<Record<string, unknown>>()]
    : await db.batch<Record<string, unknown>>(stmts);
  const candidates = (batchResults[0].results ?? []) as unknown as TodayEventCandidateRow[];
  const otherRows = batchResults
    .slice(1)
    .flatMap((res) => (res.results ?? []) as unknown as HydratedStoryRow[]);
  const eventLimit = rowLimit - reserveOtherStoryQuota(rowLimit, otherRows.length);
  const liveIds = selectLiveTodayEventIds(candidates, input.today, eventLimit);
  const eventRows = await hydrateStoriesByIds(db, liveIds);
  return [...eventRows, ...otherRows];
}

async function fetchStandardStoriesRows(
  db: D1Database,
  input: StoryQueryInput,
  targetDay: string,
  tiles: string[] | null,
  includeEvents: boolean,
  includeLive: boolean,
  includeFood: boolean,
  rowLimit: number,
): Promise<HydratedStoryRow[]> {
  const stmts: D1PreparedStatement[] = [];
  if (includeEvents) stmts.push(buildEventsStoriesStmt(db, input, targetDay, tiles));
  if (includeLive) stmts.push(buildLiveStoriesStmt(db, input, rowLimit));
  if (includeFood) stmts.push(buildFoodStoriesStmt(db, input, rowLimit));
  if (stmts.length === 0) return [];
  return stmts.length === 1
    ? ((await stmts[0].all<HydratedStoryRow>()).results || [])
    : (await db.batch<HydratedStoryRow>(stmts)).flatMap((res) => res.results || []);
}

async function fetchStoriesRows(db: D1Database, input: StoryQueryInput): Promise<HydratedStoryRow[]> {
  const includeEvents = input.category === null || input.category === CATEGORY_EVENTS;
  const includeLive = input.category === CATEGORY_LIVE || (input.day === null && input.category === null);
  const includeFood = shouldIncludeFood(input.category, input.tags);
  const targetDay = input.day ?? input.today;
  const tiles = bboxGeoTiles(input.bbox);
  const rowLimit = tiles === null ? Math.min(input.limit, ZOOMED_OUT_STORIES_LIMIT) : input.limit;
  const useTodayPrefilter = includeEvents && targetDay === input.today && tiles !== null;
  const rawRows = useTodayPrefilter
    ? await fetchTodayBoundedStoriesRows(db, input, tiles, includeLive, includeFood, rowLimit)
    : await fetchStandardStoriesRows(db, input, targetDay, tiles, includeEvents, includeLive, includeFood, rowLimit);
  return mergeBoundedStoryRows(rawRows, input.today, rowLimit);
}

function listStoriesCacheKey(
  locKey: string,
  day: string | null,
  today: string,
  category: string | null,
  tags: string[] | null,
  limit: number,
): string {
  const dayKey = day ?? `live:${today}`;
  const tagKey = tags ? [...tags].sort().join(',') : '';
  return `list\n${locKey}\n${dayKey}\n${category ?? ''}\n${tagKey}\n${limit}`;
}

async function cachedStoriesListRows(
  db: D1Database,
  cacheKey: string,
  input: StoryQueryInput,
): Promise<HydratedStoryRow[]> {
  const hit = storiesCache.get(cacheKey);
  if (hit && hit.kind === 'list' && isCacheFresh(hit.storedAt, hit.ttlMs, input.now)) {
    return hit.rows.map((row) => ({ ...row }));
  }
  const rows = await fetchStoriesRows(db, input);
  const ttlMs = input.day === null ? LIVE_STORIES_TTL_MS : STATIC_STORIES_TTL_MS;
  storeBoundedCache(storiesCache, STORIES_CACHE_MAX_ENTRIES, cacheKey, {
    kind: 'list',
    storedAt: input.now,
    ttlMs,
    rows,
  });
  return rows.map((row) => ({ ...row }));
}

interface RangeQueryInput {
  bbox: BBox;
  tiles: string[];
  from: string;
  to: string;
  cursor: StoryCursor | null;
  limit: number;
  eventTagCond: string;
  eventTagBinds: string[];
  today: string;
}

interface RangePageResult {
  rows: HydratedStoryRow[];
  nextCursor: string | null;
  hasMore: boolean;
}

interface RangeIdRef {
  id: string;
  event_date: string;
}

async function fetchRangeFoodRows(
  db: D1Database,
  bbox: BBox,
  afterId: string | null,
  limit: number,
): Promise<{ rows: HydratedStoryRow[]; hasMore: boolean }> {
  const idCond = afterId ? 'AND p.id > ?' : '';
  const idBinds = afterId ? [afterId] : [];
  const sql = `${STORY_SELECT_PUBLIC}
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_FOOD}'
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${idCond}
    ORDER BY p.id ASC
    LIMIT ?`;
  const { results } = await db
    .prepare(sql)
    .bind(bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng, ...idBinds, limit + 1)
    .all<HydratedStoryRow>();
  const all = results ?? [];
  const hasMore = all.length > limit;
  return { rows: hasMore ? all.slice(0, limit) : all, hasMore };
}

function buildRangeTileIdStmt(
  db: D1Database,
  tile: string,
  input: RangeQueryInput,
  cursor: StoryCursor | null,
  useCursor: boolean,
  fetchLimit: number,
): D1PreparedStatement {
  const dateClause = useCursor
    ? 'AND (p.event_date, p.id) > (?, ?) AND p.event_date <= ?'
    : 'AND p.event_date >= ? AND p.event_date <= ?';
  const dateBinds = useCursor ? [cursor!.day, cursor!.id, input.to] : [input.from, input.to];
  const sql = `SELECT p.id, p.event_date
    FROM posts p
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_EVENTS}'
      AND p.geo_tile = ?
      ${dateClause}
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${input.eventTagCond}
    ORDER BY p.event_date ASC, p.id ASC
    LIMIT ?`;
  return db
    .prepare(sql)
    .bind(
      tile,
      ...dateBinds,
      input.bbox.swLat,
      input.bbox.neLat,
      input.bbox.swLng,
      input.bbox.neLng,
      ...input.eventTagBinds,
      fetchLimit + 1,
    );
}

function compareRangeRef(a: RangeIdRef, b: RangeIdRef): number {
  if (a.event_date !== b.event_date) return a.event_date < b.event_date ? -1 : 1;
  if (a.id !== b.id) return a.id < b.id ? -1 : 1;
  return 0;
}

function considerTileCandidate(
  lists: RangeIdRef[][],
  indices: number[],
  listIdx: number,
  best: { list: number; ref: RangeIdRef | null },
): void {
  const candidate = lists[listIdx][indices[listIdx]];
  if (!candidate) return;
  if (best.ref && compareRangeRef(candidate, best.ref) >= 0) return;
  best.ref = candidate;
  best.list = listIdx;
}

function pickNextTileList(lists: RangeIdRef[][], indices: number[]): number {
  const best = { list: -1, ref: null as RangeIdRef | null };
  for (let i = 0; i < lists.length; i++) {
    considerTileCandidate(lists, indices, i, best);
  }
  return best.list;
}

function mergeSortedTileRefs(lists: RangeIdRef[][], maxTake: number): RangeIdRef[] {
  if (lists.length === 1) return lists[0].slice(0, maxTake);
  const indices = new Array<number>(lists.length).fill(0);
  const merged: RangeIdRef[] = [];
  let bestList = pickNextTileList(lists, indices);
  while (bestList >= 0 && merged.length < maxTake) {
    merged.push(lists[bestList][indices[bestList]]);
    indices[bestList] += 1;
    bestList = pickNextTileList(lists, indices);
  }
  return merged;
}

function buildHydrateChunkStmt(db: D1Database, chunk: string[]): D1PreparedStatement {
  const ph = chunk.map(() => '?').join(',');
  return db.prepare(`${STORY_SELECT_PUBLIC} WHERE p.id IN (${ph})`).bind(...chunk);
}

async function hydrateStoriesByIds(db: D1Database, ids: string[]): Promise<HydratedStoryRow[]> {
  if (ids.length === 0) return [];
  const stmts: D1PreparedStatement[] = [];
  for (let i = 0; i < ids.length; i += USER_OVERLAY_CHUNK) {
    stmts.push(buildHydrateChunkStmt(db, ids.slice(i, i + USER_OVERLAY_CHUNK)));
  }
  const rows = stmts.length === 1
    ? ((await stmts[0].all<HydratedStoryRow>()).results ?? [])
    : (await db.batch<HydratedStoryRow>(stmts)).flatMap((res) => res.results ?? []);
  const byId = new Map(rows.map((row) => [row.id, row]));
  return ids
    .map((id) => byId.get(id))
    .filter((row): row is HydratedStoryRow => row !== undefined);
}

async function fetchRangeEventBatch(
  db: D1Database,
  input: RangeQueryInput,
  cursor: StoryCursor | null,
  fetchLimit: number,
): Promise<{ batch: HydratedStoryRow[]; rawHasMore: boolean }> {
  const useCursor = cursor !== null && cursor.day !== FOOD_CURSOR_DAY && cursor.day >= input.from;
  const effFrom = useCursor ? cursor.day : input.from;
  if (effFrom > input.to || input.tiles.length === 0) return { batch: [], rawHasMore: false };

  const tileStmts = input.tiles.map((tile) =>
    buildRangeTileIdStmt(db, tile, input, cursor, useCursor, fetchLimit),
  );
  const lists = tileStmts.length === 1
    ? [(await tileStmts[0].all<RangeIdRef>()).results ?? []]
    : (await db.batch<RangeIdRef>(tileStmts)).map((res) => res.results ?? []);
  const merged = mergeSortedTileRefs(lists, fetchLimit + 1);
  const rawHasMore = merged.length > fetchLimit;
  const selected = rawHasMore ? merged.slice(0, fetchLimit) : merged;
  const batch = await hydrateStoriesByIds(db, selected.map((r) => r.id));
  return { batch, rawHasMore };
}

interface RangePageAccumulator {
  collected: HydratedStoryRow[];
  curCursor: StoryCursor | null;
  hasMore: boolean;
  lastRaw: HydratedStoryRow | null;
}

function consumeSingleRangeRow(row: HydratedStoryRow, today: string, acc: RangePageAccumulator): void {
  acc.lastRaw = row;
  if (applyEventLiveness(row, today)) acc.collected.push(row);
}

function consumeRangeBatch(
  batch: HydratedStoryRow[],
  rawHasMore: boolean,
  limit: number,
  today: string,
  acc: RangePageAccumulator,
): void {
  let idx = 0;
  while (idx < batch.length && acc.collected.length < limit) {
    consumeSingleRangeRow(batch[idx], today, acc);
    idx += 1;
  }
  const hasLeftover = idx < batch.length;
  acc.hasMore = hasLeftover || rawHasMore;
  if (acc.lastRaw && acc.lastRaw.event_date) {
    acc.curCursor = { day: acc.lastRaw.event_date, id: acc.lastRaw.id };
  }
}

function nextRangeFetchLimit(round: number, remaining: number): number {
  if (round === 0) return remaining;
  return Math.min(180, Math.max(remaining * 3, 120));
}

async function fetchRangeEventsPage(db: D1Database, input: RangeQueryInput): Promise<RangePageResult> {
  const acc: RangePageAccumulator = {
    collected: [],
    curCursor: input.cursor,
    hasMore: false,
    lastRaw: null,
  };
  let round = 0;

  while (round < MAX_KEYSET_ROUNDS && acc.collected.length < input.limit) {
    const remaining = input.limit - acc.collected.length;
    const fetchLimit = nextRangeFetchLimit(round, remaining);
    const { batch, rawHasMore } = await fetchRangeEventBatch(db, input, acc.curCursor, fetchLimit);
    consumeRangeBatch(batch, rawHasMore, input.limit, input.today, acc);
    round = rawHasMore ? round + 1 : MAX_KEYSET_ROUNDS;
  }

  const nextCursor = acc.hasMore && acc.lastRaw && acc.lastRaw.event_date
    ? encodeStoryCursor(acc.lastRaw.event_date, acc.lastRaw.id)
    : null;
  return { rows: acc.collected, nextCursor, hasMore: acc.hasMore };
}

async function fetchRangeFoodFirstPage(
  db: D1Database,
  bbox: BBox,
  tiles: string[],
  range: { from: string; to: string },
  cursor: StoryCursor | null,
  limit: number,
  includeEvents: boolean,
  eventTagSql: { cond: string; binds: string[] },
  today: string,
): Promise<RangePageResult> {
  const foodRes = await fetchRangeFoodRows(db, bbox, cursor?.id ?? null, limit);
  const lastFood = foodRes.rows[foodRes.rows.length - 1];
  if (foodRes.hasMore || !includeEvents) {
    return {
      rows: foodRes.rows,
      nextCursor: foodRes.hasMore && lastFood ? encodeStoryCursor(FOOD_CURSOR_DAY, lastFood.id) : null,
      hasMore: foodRes.hasMore,
    };
  }
  const remaining = limit - foodRes.rows.length;
  if (remaining === 0) {
    const probe = await fetchRangeEventsPage(db, {
      bbox,
      tiles,
      from: range.from,
      to: range.to,
      cursor: null,
      limit: 1,
      eventTagCond: eventTagSql.cond,
      eventTagBinds: eventTagSql.binds,
      today,
    });
    const moreEvents = probe.rows.length > 0 || probe.hasMore;
    return {
      rows: foodRes.rows,
      nextCursor: moreEvents && lastFood ? encodeStoryCursor(FOOD_CURSOR_DAY, lastFood.id) : null,
      hasMore: moreEvents,
    };
  }
  const evRes = await fetchRangeEventsPage(db, {
    bbox,
    tiles,
    from: range.from,
    to: range.to,
    cursor: null,
    limit: remaining,
    eventTagCond: eventTagSql.cond,
    eventTagBinds: eventTagSql.binds,
    today,
  });
  return {
    rows: [...foodRes.rows, ...evRes.rows],
    nextCursor: evRes.nextCursor,
    hasMore: evRes.hasMore,
  };
}

async function fetchRangeStoriesPage(
  db: D1Database,
  bbox: BBox,
  tiles: string[],
  range: { from: string; to: string },
  cursor: StoryCursor | null,
  limit: number,
  tags: string[] | null,
  today: string,
): Promise<RangePageResult> {
  const includeFood = tags !== null && tags.includes(TAG_RESTAURANTS);
  const eventTags = tags ? tags.filter((t) => t !== TAG_RESTAURANTS) : null;
  const includeEvents = tags === null || (eventTags !== null && eventTags.length > 0);
  const eventTagSql = buildTagSqlCond(eventTags);

  if (includeFood && (!cursor || cursor.day === FOOD_CURSOR_DAY)) {
    return fetchRangeFoodFirstPage(db, bbox, tiles, range, cursor, limit, includeEvents, eventTagSql, today);
  }
  if (!includeEvents) return { rows: [], nextCursor: null, hasMore: false };
  return fetchRangeEventsPage(db, {
    bbox,
    tiles,
    from: range.from,
    to: range.to,
    cursor,
    limit,
    eventTagCond: eventTagSql.cond,
    eventTagBinds: eventTagSql.binds,
    today,
  });
}

function rangeStoriesCacheKey(
  locKey: string,
  range: { from: string; to: string },
  cursor: StoryCursor | null,
  limit: number,
  tags: string[] | null,
  today: string,
): string {
  const cursorKey = cursor ? `${cursor.day}|${cursor.id}` : '';
  const tagKey = tags ? [...tags].sort().join(',') : '';
  return `range\n${locKey}\n${range.from}\n${range.to}\n${cursorKey}\n${limit}\n${tagKey}\n${today}`;
}

async function cachedRangeStoriesPage(
  db: D1Database,
  cacheKey: string,
  bbox: BBox,
  tiles: string[],
  range: { from: string; to: string },
  cursor: StoryCursor | null,
  limit: number,
  tags: string[] | null,
  today: string,
  now: number,
): Promise<RangePageResult> {
  const hit = storiesCache.get(cacheKey);
  if (hit && hit.kind === 'range' && isCacheFresh(hit.storedAt, hit.ttlMs, now)) {
    return {
      rows: hit.rows.map((row) => ({ ...row })),
      nextCursor: hit.nextCursor,
      hasMore: hit.hasMore,
    };
  }
  const page = await fetchRangeStoriesPage(db, bbox, tiles, range, cursor, limit, tags, today);
  storeBoundedCache(storiesCache, STORIES_CACHE_MAX_ENTRIES, cacheKey, {
    kind: 'range',
    storedAt: now,
    ttlMs: STATIC_STORIES_TTL_MS,
    rows: page.rows,
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
  });
  return {
    rows: page.rows.map((row) => ({ ...row })),
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
  };
}

function applyStoriesCacheHeaders(
  c: { req: { header: (n: string) => string | undefined }; header: (k: string, v: string) => void },
  cacheable: boolean,
): void {
  c.header('Vary', 'Authorization');
  if (cacheable && !c.req.header('Authorization')) {
    c.header('Cache-Control', 'public, s-maxage=300');
  }
}

async function handleRangeStoriesRequest(
  c: { env: Env; req: { url: string; query: () => Query; header: (n: string) => string | undefined }; header: (k: string, v: string) => void; json: (body: unknown, status?: 200 | 400 | 404) => Response },
  q: Query,
  loc: { bbox: BBox; cacheKey: string },
  userId: string | null,
): Promise<Response> {
  if (q.day !== undefined) return c.json({ error: 'Cannot combine day with from/to' }, 400);
  const tiles = bboxGeoTiles(loc.bbox);
  if (tiles === null) return c.json({ error: 'Bounding box too large' }, 400);
  const range = parseValidDateRange(q.from, q.to);
  if (!range) return c.json({ error: 'Invalid from/to range (max 366 days)' }, 400);

  const cursor = q.cursor ? decodeStoryCursor(q.cursor) : null;
  if (q.cursor && !cursor) return c.json({ error: 'Invalid cursor' }, 400);

  applyStoriesCacheHeaders(c, true);
  const tagFilter = await resolveTagFilter(c.env.DB, q);
  if (tagFilter.empty) return c.json({ stories: [], next_cursor: null, has_more: false });

  const limit = parseRangeStoriesLimit(q.limit);
  const today = todayWarsaw();
  const cacheKey = rangeStoriesCacheKey(loc.cacheKey, range, cursor, limit, tagFilter.tags, today);
  const page = await cachedRangeStoriesPage(c.env.DB, cacheKey, loc.bbox, tiles, range, cursor, limit, tagFilter.tags, today, Date.now());
  const overlaid = await overlayUserStoryFlags(c.env.DB, userId, page.rows);
  const origin = originFromRequest(c);
  return c.json({
    stories: overlaid.map((p) => storyJson(p, c, origin)),
    next_cursor: page.nextCursor,
    has_more: page.hasMore,
  });
}

storiesRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const loc = resolveRequestBbox(q);
  if (!loc.ok) return c.json({ error: loc.error }, loc.status);

  const authHeader = c.req.header('Authorization');
  const user = authHeader?.startsWith('Bearer ') ? await authenticate(c) : null;
  const userId = user?.id ?? null;

  if (q.from !== undefined || q.to !== undefined) {
    return handleRangeStoriesRequest(c as never, q, loc, userId);
  }

  const day = q.day ? String(q.day) : null;
  if (day && !ISO_DAY_RE.test(day)) return c.json({ error: 'Invalid day' }, 400);

  applyStoriesCacheHeaders(c, day !== null);
  const tagFilter = await resolveTagFilter(db, q);
  if (tagFilter.empty) return c.json({ stories: [] });

  const category = q.category && POST_CATEGORY_SET.has(q.category) ? q.category : null;
  const now = Date.now();
  const today = todayWarsaw();
  const limit = parseStoriesLimit(q.limit);
  const cacheKey = listStoriesCacheKey(loc.cacheKey, day, today, category, tagFilter.tags, limit);

  const results = await cachedStoriesListRows(db, cacheKey, {
    bbox: loc.bbox,
    day,
    today,
    windowStart: now - TTL_MS,
    now,
    category,
    tags: tagFilter.tags,
    tagCond: tagFilter.cond,
    tagBinds: tagFilter.binds,
    limit,
  });

  const live = results.filter((row) => applyEventLiveness(row, today));
  const overlaid = await overlayUserStoryFlags(db, userId, live);
  const origin = originFromRequest(c);
  return c.json({ stories: overlaid.map((p) => storyJson(p, c, origin)) });
});

storiesRoutes.get('/heatmap', async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const bbox = parseBBox(q);
  if (!bbox) return c.json({ error: 'Invalid or missing bbox' }, 400);
  const { swLat, swLng, neLat, neLng } = bbox;
  const now = Date.now();
  const windowStart = now - TTL_MS;

  const day = q.day ? String(q.day) : null;
  if (day && !ISO_DAY_RE.test(day)) return c.json({ error: 'Invalid day' }, 400);
  const timeCond = day ? 'event_date = ?' : 'created_at >= ? AND created_at <= ?';
  const timeBinds: unknown[] = day ? [day] : [windowStart, now];

  const { results } = await db
    .prepare(
      `SELECT grid_cell_id, AVG(lat) as lat, AVG(lng) as lng, COUNT(*) as heat
       FROM posts
       WHERE status = '${STATUS_APPROVED}'
         AND ${timeCond}
         AND lat BETWEEN ? AND ?
         AND lng BETWEEN ? AND ?
       GROUP BY grid_cell_id
       HAVING COUNT(*) > 0`,
    )
    .bind(...timeBinds, swLat, neLat, swLng, neLng)
    .all<HeatmapCell>();

  return c.json(results);
});

registerStoriesDiscoveryRoutes(storiesRoutes, {
  applyEventLiveness,
  hydrateStoriesByIds,
  storyJson,
});
