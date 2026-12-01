import { CONFIG } from '../../config/index';
// Events query builders + aggregates (category='events').
import { CITIES, cityBbox } from '../cities';
import { CATEGORY_EVENTS } from '../../core/models';
import { addDaysWarsaw, todayWarsaw } from '../../seed/core/dates';

const ACTIVE_WINDOW_PAST_DAYS = 7;
const ACTIVE_WINDOW_FUTURE_DAYS = 30;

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
  if (f.status) { where += ' AND p.status=?'; binds.push(f.status); }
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

// Build SQL + binds for events, with optional city bbox + date window.
export function eventsSql(f: EventFilter): { sql: string; binds: unknown[] } {
  const { where, binds } = eventsWhere(f);
  const offset = f.offset ?? 0;
  return {
    sql: `SELECT p.id, p.external_id, p.description, p.created_at, p.status, p.link_url,
          p.thumb_key, p.media_key, p.tags, p.event_date, p.showtimes, p.showtime_booking,
          p.lat, p.lng, p.is_sold_out, p.geo_locked, p.tags_locked, p.rejection_reason,
          p.sold_out_locked, p.time_locked, p.partner_id, p.partner_name,
          substr(p.external_id,1,instr(p.external_id,'-')-1) AS source
          FROM posts p WHERE ${where} ORDER BY p.event_date DESC, p.created_at DESC LIMIT ? OFFSET ?`,
    binds: [...binds, f.limit, offset],
  };
}

// Count query matching eventsSql filters — used for pagination.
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

function assignStatusCount(counts: Record<string, number>, row: { status: string; n: number }): void {
  if (row.status in counts) counts[row.status] = row.n;
}

export async function eventStatusBreakdown(
  db: D1Database,
  sinceDay: string = activeEventsCutoff(),
  untilDay: string = activeEventsHorizon(),
): Promise<{ approved: number; pending: number; rejected: number }> {
  const { results } = await db
    .prepare(
      `SELECT status, COUNT(*) n FROM posts
       WHERE category='${CATEGORY_EVENTS}' AND event_date >= ? AND event_date <= ?
       GROUP BY status`,
    )
    .bind(sinceDay, untilDay)
    .all<{ status: string; n: number }>();
  const r: Record<string, number> = { approved: 0, pending: 0, rejected: 0 };
  for (const x of results ?? []) assignStatusCount(r, x);
  return r as unknown as { approved: number; pending: number; rejected: number };
}

export async function eventSourceBreakdown(
  db: D1Database,
  sinceDay: string = activeEventsCutoff(),
  untilDay: string = activeEventsHorizon(),
): Promise<{ source: string; n: number }[]> {
  const { results } = await db
    .prepare(
      `SELECT substr(external_id,1,instr(external_id,'-')-1) AS source, COUNT(*) AS n
       FROM posts
       WHERE category='${CATEGORY_EVENTS}' AND event_date >= ? AND event_date <= ?
       GROUP BY source ORDER BY n DESC`,
    )
    .bind(sinceDay, untilDay)
    .all<{ source: string; n: number }>();
  return results ?? [];
}
