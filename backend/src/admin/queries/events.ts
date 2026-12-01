import { CONFIG } from '../../config/index';
import { CITIES, cityBbox } from '../cities';
import { CATEGORY_EVENTS, STATUS_APPROVED, STATUS_PENDING, STATUS_REJECTED } from '../../core/models';
import { addDaysWarsaw, todayWarsaw } from '../../seed/core/dates';

const ACTIVE_WINDOW_PAST_DAYS = 7;
export const ACTIVE_WINDOW_FUTURE_DAYS = 14;
const SUMMARY_CACHE_TTL_MS = 60_000;
const SUMMARY_CACHE_MAX = 16;

export interface EventFilter {
  cityId: string | null;
  source: string | null;
  status: string | null;
  from: string | null;
  to: string | null;
  tag: string | null;
  geo: string | null;
  fromMs: number | null;
  toMs: number | null;
  q?: string | null;
  sources?: string[] | null;
  time?: string | null;
  limit: number;
  offset?: number;
}

// "Default bbox" geo = the seed fallback pin at a city's bbox center (CITIES lat/lng).
const GEO_DEFAULT_EPS = 0.002;

function statusSqlClause(status: string | null): { clause: string; bind?: string } {
  if (!status) return { clause: '' };
  if (status === STATUS_REJECTED) return { clause: ` AND p.status='${STATUS_REJECTED}'` };
  if (status === STATUS_APPROVED) return { clause: ` AND p.status='${STATUS_APPROVED}'` };
  if (status === STATUS_PENDING) return { clause: ` AND p.status='${STATUS_PENDING}'` };
  return { clause: ' AND p.status=?', bind: status };
}

function eventsWhere(f: EventFilter): { where: string; binds: unknown[] } {
  let where = `p.category='${CATEGORY_EVENTS}'`;
  const binds: unknown[] = [];
  const bbox = f.cityId ? cityBbox(f.cityId) : null;
  if (bbox) { where += ' AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ?'; binds.push(bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng); }
  if (f.source) { where += " AND substr(p.external_id,1,instr(p.external_id,'-')-1)=?"; binds.push(f.source); }
  if (f.sources && f.sources.length) {
    const ph = f.sources.map(() => '?').join(',');
    where += ` AND substr(p.external_id,1,instr(p.external_id,'-')-1) IN (${ph})`;
    binds.push(...f.sources);
  }
  const statusCond = statusSqlClause(f.status);
  if (statusCond.clause) where += statusCond.clause;
  if (statusCond.bind !== undefined) binds.push(statusCond.bind);
  if (f.from) { where += ' AND p.event_date >= ?'; binds.push(f.from); }
  if (f.to) { where += ' AND p.event_date <= ?'; binds.push(f.to); }
  if (f.tag) { where += f.tag === 'none' ? ' AND (p.tags IS NULL OR p.tags = ?)' : ' AND p.tags LIKE ?'; binds.push(f.tag === 'none' ? '[]' : `%"${f.tag}"%`); }
  if (f.q) { where += ' AND (p.description LIKE ? OR p.external_id LIKE ?)'; binds.push(`%${f.q}%`, `%${f.q}%`); }
  if (f.geo === 'default') {
    const eps = GEO_DEFAULT_EPS;
    const ors = CITIES.map((c) => `(ABS(p.lat - ${c.lat}) < ${eps} AND ABS(p.lng - ${c.lng}) < ${eps})`).join(' OR ');
    where += ` AND (${ors})`;
  }
  if (f.geo === 'zero') { where += ' AND p.lat = 0 AND p.lng = 0'; }
  if (f.geo === 'locked') { where += ' AND p.geo_locked = 1'; }
  if (f.geo === 'none') { where += ' AND (p.lat IS NULL OR p.lng IS NULL)'; }
  // Time filter on the first showtime (or absence of one). "zero" = the seed
  // default placeholder 00:00 OR no time at all; the rest are lower bounds on
  // the first showtime string (HH:MM compares lexicographically).
  if (f.time === 'zero') { where += ` AND (p.showtimes IS NULL OR json_extract(p.showtimes,'$[0]')='${CONFIG.time.unknownTime}')`; }
  else if (f.time === '06') { where += " AND json_extract(p.showtimes,'$[0]')>='06:00'"; }
  else if (f.time === '12') { where += " AND json_extract(p.showtimes,'$[0]')>='12:00'"; }
  else if (f.time === '18') { where += " AND json_extract(p.showtimes,'$[0]')>='18:00'"; }
  else if (f.time === '2359') { where += " AND json_extract(p.showtimes,'$[0]')>='23:59'"; }
  if (f.fromMs) { where += ' AND p.created_at>=?'; binds.push(f.fromMs); }
  if (f.toMs) { where += ' AND p.created_at<=?'; binds.push(f.toMs); }
  return { where, binds };
}

export function eventsSql(f: EventFilter): { sql: string; binds: unknown[] } {
  const { where, binds } = eventsWhere(f);
  const offset = f.offset ?? 0;
  return {
    sql: `SELECT p.id, p.external_id, p.description, p.created_at, p.status, p.link_url,
          p.thumb_key, p.media_key, p.tags, p.event_date, p.showtimes, p.showtime_booking,
          p.lat, p.lng, p.is_sold_out, p.geo_locked, p.tags_locked, p.rejection_reason,
          p.sold_out_locked, p.time_locked, p.partner_id, p.partner_name,
          substr(p.external_id,1,instr(p.external_id,'-')-1) AS source
          FROM posts p WHERE ${where} ORDER BY p.event_date DESC LIMIT ? OFFSET ?`,
    binds: [...binds, f.limit, offset],
  };
}

export function eventsCountSql(f: EventFilter): { sql: string; binds: unknown[] } {
  const { where, binds } = eventsWhere(f);
  return { sql: `SELECT COUNT(*) AS n FROM posts p WHERE ${where}`, binds };
}

function activeEventsCutoff(): string {
  return addDaysWarsaw(todayWarsaw(), -ACTIVE_WINDOW_PAST_DAYS);
}

function activeEventsHorizon(): string {
  return addDaysWarsaw(todayWarsaw(), ACTIVE_WINDOW_FUTURE_DAYS);
}

export interface ActiveEventSummary {
  status: { approved: number; pending: number; rejected: number };
  sources: { source: string; n: number }[];
  flags: { geoLocked: number; tagsLocked: number; soldOut: number; untagged: number };
  fromTodayTotal: number;
}

interface ActiveSummaryRow {
  status: string;
  source: string | null;
  n: number;
  from_today_n: number;
  geo_locked: number;
  tags_locked: number;
  sold_out: number;
  untagged: number;
}

const summaryCache = new Map<string, { storedAt: number; data: ActiveEventSummary }>();

export function clearEventSummaryCache(): void {
  summaryCache.clear();
}

function addSummaryRowStatus(
  status: { approved: number; pending: number; rejected: number },
  rowStatus: string,
  count: number,
): void {
  if (rowStatus === STATUS_APPROVED) status.approved += count;
  else if (rowStatus === STATUS_PENDING) status.pending += count;
  else if (rowStatus === STATUS_REJECTED) status.rejected += count;
}

function accumulateSummaryRow(
  row: ActiveSummaryRow,
  status: { approved: number; pending: number; rejected: number },
  sourceMap: Map<string, number>,
  flags: { geoLocked: number; tagsLocked: number; soldOut: number; untagged: number },
): number {
  const count = Number(row.n ?? 0);
  addSummaryRowStatus(status, row.status, count);
  const src = row.source ?? '';
  sourceMap.set(src, (sourceMap.get(src) ?? 0) + count);
  flags.geoLocked += Number(row.geo_locked ?? 0);
  flags.tagsLocked += Number(row.tags_locked ?? 0);
  flags.soldOut += Number(row.sold_out ?? 0);
  flags.untagged += Number(row.untagged ?? 0);
  return Number(row.from_today_n ?? 0);
}

function evictOldestSummary(): void {
  const oldest = summaryCache.keys().next().value;
  if (oldest !== undefined) summaryCache.delete(oldest);
}

function storeSummaryCache(key: string, data: ActiveEventSummary, now: number): void {
  summaryCache.delete(key);
  if (summaryCache.size >= SUMMARY_CACHE_MAX) evictOldestSummary();
  summaryCache.set(key, { storedAt: now, data });
}

export async function activeEventSummary(
  db: D1Database,
  sinceDay: string = activeEventsCutoff(),
  untilDay: string = activeEventsHorizon(),
): Promise<ActiveEventSummary> {
  const today = todayWarsaw();
  const now = Date.now();
  const key = `${sinceDay}|${untilDay}|${today}`;
  const hit = summaryCache.get(key);
  if (hit && now >= hit.storedAt && now - hit.storedAt < SUMMARY_CACHE_TTL_MS) {
    return hit.data;
  }
  const { results } = await db
    .prepare(
      `SELECT
         status,
         substr(external_id, 1, instr(external_id, '-') - 1) AS source,
         COUNT(*) AS n,
         COALESCE(SUM(CASE WHEN event_date >= ? THEN 1 ELSE 0 END), 0) AS from_today_n,
         COALESCE(SUM(CASE WHEN geo_locked = 1 THEN 1 ELSE 0 END), 0) AS geo_locked,
         COALESCE(SUM(CASE WHEN tags_locked = 1 THEN 1 ELSE 0 END), 0) AS tags_locked,
         COALESCE(SUM(CASE WHEN is_sold_out = 1 THEN 1 ELSE 0 END), 0) AS sold_out,
         COALESCE(SUM(CASE WHEN tags IS NULL OR tags = '[]' THEN 1 ELSE 0 END), 0) AS untagged
       FROM posts
       WHERE category = '${CATEGORY_EVENTS}' AND event_date >= ? AND event_date <= ?
       GROUP BY status, source`,
    )
    .bind(today, sinceDay, untilDay)
    .all<ActiveSummaryRow>();

  const status = { approved: 0, pending: 0, rejected: 0 };
  const sourceMap = new Map<string, number>();
  const flags = { geoLocked: 0, tagsLocked: 0, soldOut: 0, untagged: 0 };
  let fromTodayTotal = 0;
  for (const row of results ?? []) {
    fromTodayTotal += accumulateSummaryRow(row, status, sourceMap, flags);
  }
  const sources = [...sourceMap.entries()]
    .map(([source, n]) => ({ source, n }))
    .sort((a, b) => b.n - a.n);
  const data: ActiveEventSummary = { status, sources, flags, fromTodayTotal };
  storeSummaryCache(key, data, now);
  return data;
}

export async function eventStatusBreakdown(
  db: D1Database,
  sinceDay: string = activeEventsCutoff(),
  untilDay: string = activeEventsHorizon(),
): Promise<{ approved: number; pending: number; rejected: number }> {
  const summary = await activeEventSummary(db, sinceDay, untilDay);
  return { ...summary.status };
}

export async function eventSourceBreakdown(
  db: D1Database,
  sinceDay: string = activeEventsCutoff(),
  untilDay: string = activeEventsHorizon(),
): Promise<{ source: string; n: number }[]> {
  const summary = await activeEventSummary(db, sinceDay, untilDay);
  return summary.sources.map((row) => ({ ...row }));
}
