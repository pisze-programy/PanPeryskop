import { CONFIG } from '../config/index';
import { Hono } from 'hono';
import { authenticate } from './auth';
import { StoryRow, HeatmapCell, POPULARITY_WEIGHTS, TTL_MS, POST_CATEGORY_SET, STATUS_APPROVED, CATEGORY_EVENTS, CATEGORY_FOOD } from '../core/models';
import { mediaUrl, originFromRequest, resolvePostMedia } from '../core/media';
import { tagCatalog, type TagEntry } from '../core/tagCatalog';
import { cityBbox } from '../admin/cities';
import { addDaysWarsaw, todayWarsaw, warsawMidnightMs } from '../seed/core/dates';

export const storiesRoutes = new Hono<{ Bindings: Env }>();

function hhmmToMs(t: string): number {
  const m = /^(\d{2}):(\d{2})$/.exec(t);
  if (!m) return 0;
  return (Number(m[1]) * 60 + Number(m[2])) * 60_000;
}

function liveShowtimes(showtimes: string[] | null, eventDate: string | null): { keep: boolean; showtimes: string[] | null } {
  if (!eventDate || !showtimes || showtimes.length === 0) return { keep: true, showtimes };
  const known = showtimes.filter((t) => t !== CONFIG.time.unknownTime);
  if (known.length === 0) return { keep: true, showtimes };
  const now = Date.now();
  const dayStart = warsawMidnightMs(eventDate);
  const live = showtimes.filter((t) => t === CONFIG.time.unknownTime || dayStart + hhmmToMs(t) + CONFIG.time.graceMs > now);
  return live.length > 0 ? { keep: true, showtimes: live } : { keep: false, showtimes: [] };
}

interface LivenessRow {
  category: string | null;
  event_date: string | null;
  showtimes?: string | null;
  showtime_booking?: string | null;
}

function applyEventLiveness(row: LivenessRow): boolean {
  if (row.category !== CATEGORY_EVENTS) return true;
  const times = row.showtimes ? (JSON.parse(row.showtimes) as string[]) : null;
  const res = liveShowtimes(times, row.event_date);
  if (!res.keep) return false;
  if (!res.showtimes || JSON.stringify(res.showtimes) === row.showtimes) return true;
  row.showtimes = JSON.stringify(res.showtimes);
  if (!row.showtime_booking) return true;
  const booking = JSON.parse(row.showtime_booking) as { time: string }[];
  const kept = booking.filter((b) => res.showtimes?.includes(b.time));
  row.showtime_booking = kept.length > 0 ? JSON.stringify(kept) : null;
  return true;
}

const TAG_CATALOG_TTL_MS = 10 * 60_000;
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

const tagCountsCache = new Map<string, { storedAt: number; rows: TagCountRow[] }>();
let sourcesCache: { storedAt: number; sources: string[] } | null = null;
const TAG_COUNTS_TTL_MS = 3 * CONFIG.time.hourMs;
export const TAG_COUNTS_MAX_ENTRIES = 200;
const TAG_COUNTS_MIN_OFFSET_DAYS = -1;
const TAG_COUNTS_MAX_OFFSET_DAYS = 14;

export function clearTagCountsCache(): void {
  tagCountsCache.clear();
  sourcesCache = null;
  tagCatalogCache = null;
}

function isTagCountsDayInRange(day: string): boolean {
  const today = todayWarsaw();
  return day >= addDaysWarsaw(today, TAG_COUNTS_MIN_OFFSET_DAYS)
    && day <= addDaysWarsaw(today, TAG_COUNTS_MAX_OFFSET_DAYS);
}

function evictOldestTagCounts(): void {
  const oldest = tagCountsCache.keys().next().value;
  if (oldest !== undefined) tagCountsCache.delete(oldest);
}

function storeTagCounts(key: string, rows: TagCountRow[]): void {
  tagCountsCache.delete(key);
  if (tagCountsCache.size >= TAG_COUNTS_MAX_ENTRIES) evictOldestTagCounts();
  tagCountsCache.set(key, { storedAt: Date.now(), rows });
}

async function tagCountsRows(
  db: D1Database,
  key: string,
  swLat: number,
  swLng: number,
  neLat: number,
  neLng: number,
  day: string,
): Promise<TagCountRow[]> {
  const hit = tagCountsCache.get(key);
  if (hit && Date.now() - hit.storedAt < TAG_COUNTS_TTL_MS) return hit.rows.map((row) => ({ ...row }));

  // Separate queries keep SQLite on partial indexes instead of breaking them with OR category = 'food'.
  const [eventsRes, foodRes] = await db.batch<TagCountRow>([
    db
      .prepare(
        `SELECT category, event_date, showtimes, tags FROM posts
         WHERE status = '${STATUS_APPROVED}'
           AND event_date = ?
           AND category != '${CATEGORY_FOOD}'
           AND lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?`,
      )
      .bind(day, swLat, neLat, swLng, neLng),
    db
      .prepare(
        `SELECT category, event_date, showtimes, tags FROM posts
         WHERE status = '${STATUS_APPROVED}'
           AND category = '${CATEGORY_FOOD}'
           AND lat BETWEEN ? AND ?
           AND lng BETWEEN ? AND ?`,
      )
      .bind(swLat, neLat, swLng, neLng),
  ]);

  const rows = [...(eventsRes.results || []), ...(foodRes.results || [])];
  storeTagCounts(key, rows);
  return rows.map((row) => ({ ...row }));
}

function addRowTags(counts: Map<string, number>, tagsJson: string | null): void {
  if (!tagsJson) return;
  const ids = (JSON.parse(tagsJson) as unknown[]).filter((id): id is string => typeof id === 'string');
  for (const id of ids) counts.set(id, (counts.get(id) ?? 0) + 1);
}

storiesRoutes.get('/tag-counts', async (c) => {
  const db = c.env.DB;
  const city = c.req.query('city');
  const day = c.req.query('day');
  if (!city || !day) return c.json({ error: 'city and day required' }, 400);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.json({ error: 'Invalid day' }, 400);
  const bbox = cityBbox(city);
  if (!bbox) return c.json({ error: 'Unknown city' }, 404);
  if (!isTagCountsDayInRange(day)) return c.json({ total: 0, counts: [] });

  const rows = await tagCountsRows(db, city + '\n' + day, bbox.swLat, bbox.swLng, bbox.neLat, bbox.neLng, day);
  const live = rows.filter(applyEventLiveness);
  const counts = new Map<string, number>();
  for (const row of live) addRowTags(counts, row.tags);

  return c.json({
    total: live.length,
    counts: Array.from(counts.entries()).map(([tag, count]) => ({ tag, count })),
  });
});

storiesRoutes.get('/sources', async (c) => {
  if (sourcesCache && Date.now() - sourcesCache.storedAt < TAG_COUNTS_TTL_MS) {
    return c.json({ sources: sourcesCache.sources });
  }
  const since = addDaysWarsaw(todayWarsaw(), -1);
  const { results } = await c.env.DB
    .prepare(
      `SELECT DISTINCT substr(external_id, 1, instr(external_id, '-') - 1) AS source
       FROM posts
       WHERE status = '${STATUS_APPROVED}'
         AND event_date >= ?
         AND category = '${CATEGORY_EVENTS}'
         AND external_id IS NOT NULL
         AND external_id != ''
       ORDER BY source`,
    )
    .bind(since)
    .all<{ source: string }>();
  const sources = (results || []).map((r) => r.source).filter(Boolean);
  sourcesCache = { storedAt: Date.now(), sources };
  return c.json({ sources });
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
}

export function storyJson(r: StoryRow, c: { env: Env; req: { url: string } }): StoryJson {
  const origin = originFromRequest(c);
  const media = resolvePostMedia(origin, r);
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
    showtimes: r.showtimes ? (JSON.parse(r.showtimes) as string[]) : null,
    showtime_booking: r.showtime_booking ? JSON.parse(r.showtime_booking) : null,
    tags: r.tags ? JSON.parse(r.tags) : null,
    distinction: r.distinction === undefined ? null : r.distinction,
    source: r.external_id === null || r.external_id === '' ? null : r.external_id.split('-')[0],
    meta: r.meta,
    liked: false,
    disliked: r.disliked === 1,
    watched: r.watched === 1,
    author_name: r.author_name === '' ? 'unknown' : r.author_name,
    author_avatar_url: mediaUrl(origin, r.author_avatar_key),
    media_url: media.media_url,
    thumb_url: media.thumb_url,
  };
}

type Query = Record<string, string | undefined>;
interface BBox { swLat: number; swLng: number; neLat: number; neLng: number }

function parseBBox(q: Query): BBox | null {
  const num = (v: string | undefined) => (v === undefined ? NaN : parseFloat(v));
  const swLat = num(q.sw_lat), swLng = num(q.sw_lng), neLat = num(q.ne_lat), neLng = num(q.ne_lng);
  if (!isFinite(swLat) || !isFinite(swLng) || !isFinite(neLat) || !isFinite(neLng)) return null;
  if (neLat <= swLat || neLng <= swLng) return null;
  return { swLat, swLng, neLat, neLng };
}

export function parseStoriesLimit(raw: string | undefined): number {
  const n = raw ? parseInt(raw, 10) : 50;
  if (!Number.isFinite(n)) return 50;
  return Math.max(1, Math.min(1000, n));
}

const TAG_RESTAURANTS = 'restauracje';

interface TagFilter {
  empty: boolean;
  cond: string;
  binds: string[];
  tags: string[] | null;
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
  return {
    empty: false,
    cond: 'AND (' + tags.map(() => 'p.tags LIKE ?').join(' OR ') + ')',
    binds: tags.map((t) => `%"${t}"%`),
    tags,
  };
}

function storySelectPrefix(userId: string | null): { sql: string; binds: string[] } {
  if (userId) {
    return {
      sql: `SELECT p.*, COALESCE(NULLIF(u.username, ''), u.device_id) as author_name,
                   u.avatar_key as author_avatar_key,
                   CASE WHEN v.post_id IS NOT NULL THEN 1 ELSE 0 END as watched,
                   CASE WHEN d.post_id IS NOT NULL THEN 1 ELSE 0 END as disliked
            FROM posts p
            JOIN users u ON p.user_id = u.id
            LEFT JOIN views v ON v.post_id = p.id AND v.user_id = ?
            LEFT JOIN dislikes d ON d.post_id = p.id AND d.user_id = ?`,
      binds: [userId, userId],
    };
  }
  return {
    sql: `SELECT p.*, COALESCE(NULLIF(u.username, ''), u.device_id) as author_name,
                 u.avatar_key as author_avatar_key,
                 0 as watched, 0 as disliked
          FROM posts p
          JOIN users u ON p.user_id = u.id`,
    binds: [],
  };
}

interface StoryQueryInput {
  bbox: BBox;
  day: string | null;
  windowStart: number;
  now: number;
  category: string | null;
  tags: string[] | null;
  tagCond: string;
  tagBinds: string[];
  limit: number;
  userId: string | null;
}

function buildMainStoriesStmt(db: D1Database, input: StoryQueryInput): D1PreparedStatement {
  const prefix = storySelectPrefix(input.userId);
  const timeCond = input.day ? 'p.event_date = ?' : 'p.created_at >= ? AND p.created_at <= ?';
  const timeBinds = input.day ? [input.day] : [input.windowStart, input.now];
  const catCond = input.category ? 'AND p.category = ?' : `AND p.category != '${CATEGORY_FOOD}'`;
  const catBinds = input.category ? [input.category] : [];
  const sql = `${prefix.sql}
    WHERE p.status = '${STATUS_APPROVED}'
      AND ${timeCond}
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${catCond}
      ${input.tagCond}
    ORDER BY ${popularityExpr()} DESC
    LIMIT ${input.limit}`;
  return db
    .prepare(sql)
    .bind(...prefix.binds, ...timeBinds, input.bbox.swLat, input.bbox.neLat, input.bbox.swLng, input.bbox.neLng, ...catBinds, ...input.tagBinds);
}

function buildFoodStoriesStmt(db: D1Database, input: StoryQueryInput): D1PreparedStatement {
  const prefix = storySelectPrefix(input.userId);
  const sql = `${prefix.sql}
    WHERE p.status = '${STATUS_APPROVED}'
      AND p.category = '${CATEGORY_FOOD}'
      AND p.lat BETWEEN ? AND ?
      AND p.lng BETWEEN ? AND ?
      ${input.tagCond}
    ORDER BY ${popularityExpr()} DESC
    LIMIT ${input.limit}`;
  return db
    .prepare(sql)
    .bind(...prefix.binds, input.bbox.swLat, input.bbox.neLat, input.bbox.swLng, input.bbox.neLng, ...input.tagBinds);
}

function shouldIncludeFood(category: string | null, tags: string[] | null): boolean {
  const categoryAllows = category === null || category === CATEGORY_EVENTS || category === CATEGORY_FOOD;
  if (!categoryAllows) return false;
  return tags === null || tags.includes(TAG_RESTAURANTS);
}

async function fetchStoriesRows(db: D1Database, input: StoryQueryInput): Promise<StoryRow[]> {
  const includeMain = input.category !== CATEGORY_FOOD;
  const includeFood = shouldIncludeFood(input.category, input.tags);
  const stmts: D1PreparedStatement[] = [];
  if (includeMain) stmts.push(buildMainStoriesStmt(db, input));
  if (includeFood) stmts.push(buildFoodStoriesStmt(db, input));
  if (stmts.length === 0) return [];
  if (stmts.length === 1) {
    const res = await stmts[0].all<StoryRow>();
    return res.results || [];
  }
  const batched = await db.batch<StoryRow>(stmts);
  const merged = batched.flatMap((res) => res.results || []);
  merged.sort((a, b) => storyRank(b) - storyRank(a));
  return merged.slice(0, input.limit);
}

storiesRoutes.get('/', async (c) => {
  const db = c.env.DB;
  const q = c.req.query();
  const bbox = parseBBox(q);
  if (!bbox) return c.json({ error: 'Invalid or missing bbox' }, 400);

  const day = q.day ? String(q.day) : null;
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.json({ error: 'Invalid day' }, 400);

  const tagFilter = await resolveTagFilter(db, q);
  if (tagFilter.empty) return c.json({ stories: [] });

  const category = q.category && POST_CATEGORY_SET.has(q.category) ? q.category : null;
  const authHeader = c.req.header('Authorization');
  const user = authHeader?.startsWith('Bearer ') ? await authenticate(c) : null;
  const now = Date.now();

  const results = await fetchStoriesRows(db, {
    bbox,
    day,
    windowStart: now - TTL_MS,
    now,
    category,
    tags: tagFilter.tags,
    tagCond: tagFilter.cond,
    tagBinds: tagFilter.binds,
    limit: parseStoriesLimit(q.limit),
    userId: user?.id ?? null,
  });

  const live = results.filter(applyEventLiveness);
  return c.json({ stories: live.map((p) => storyJson(p, c)) });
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
  if (day && !/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.json({ error: 'Invalid day' }, 400);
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
