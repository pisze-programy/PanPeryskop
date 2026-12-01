import { addDaysWarsaw, eventDayEndMs, todayWarsaw, warsawMidnightMs, warsawOffset } from '../../seed/core/dates';
import { cronSchedules, nextCronRunMs, cronSummary, CronInfo } from '../cron';

const DASHBOARD_TOTALS_TTL_MS = 5 * 60_000;
const STATS_RANGE_TTL_MS = 60_000;
const STATS_RANGE_MAX_CACHE = 64;
const STATS_SCAN_CAP = 4_000;
const MAX_CASE_BUCKET_DAYS = 90;

let totalsCache: { storedAt: number; data: Record<string, number> } | null = null;
const statsRangeCache = new Map<string, { storedAt: number; data: { d: string; n: number }[] }>();

export function clearAdminStatsCache(): void {
  totalsCache = null;
  statsRangeCache.clear();
}

function warsawBucketHours(): string {
  return `+${parseInt(warsawOffset())} hours`;
}

export async function daySeries(
  db: D1Database,
  table: string,
  col: string,
  sinceMs: number,
  extraWhere = '',
  untilMs = Date.now(),
): Promise<{ d: string; n: number }[]> {
  // Bound scan rows via co-routine subquery so high-volume tables stay inside D1 Free read quotas.
  const { results } = await db
    .prepare(
      `SELECT date(ts/1000,'unixepoch','${warsawBucketHours()}') AS d, COUNT(*) AS n
       FROM (
         SELECT ${col} AS ts FROM ${table}
         WHERE ${col}>=? AND ${col}<=?${extraWhere}
         ORDER BY ${col} DESC
         LIMIT ${STATS_SCAN_CAP}
       )
       GROUP BY d ORDER BY d`,
    )
    .bind(sinceMs, untilMs)
    .all<{ d: string; n: number }>();
  return results ?? [];
}

function buildDayList(days: number, endDay: string): string[] {
  const list: string[] = [];
  for (let i = days - 1; i >= 0; i--) {
    list.push(addDaysWarsaw(endDay, -i));
  }
  return list;
}

function buildDayBucketCaseSql(day: string, index: number): string {
  const start = warsawMidnightMs(day);
  const end = eventDayEndMs(day);
  return `COALESCE(SUM(CASE WHEN ts >= ${start} AND ts <= ${end} THEN 1 ELSE 0 END), 0) AS d${index}`;
}

async function queryBucketedStatsRange(
  db: D1Database,
  table: string,
  col: string,
  list: string[],
  sinceMs: number,
  untilMs: number,
  extraWhere: string,
): Promise<{ d: string; n: number }[]> {
  const cases = list.map((day, i) => buildDayBucketCaseSql(day, i)).join(', ');
  // Bucket in SQL without GROUP BY to eliminate temp B-tree double-reads in D1.
  const row = await db
    .prepare(
      `SELECT ${cases}
       FROM (
         SELECT ${col} AS ts FROM ${table}
         WHERE ${col} >= ? AND ${col} <= ?${extraWhere}
         ORDER BY ${col} DESC
         LIMIT ${STATS_SCAN_CAP}
       )`,
    )
    .bind(sinceMs, untilMs)
    .first<Record<string, number>>();
  return list.map((d, i) => ({ d, n: Number(row?.[`d${i}`] ?? 0) }));
}

function evictOldestStatsRange(): void {
  const oldest = statsRangeCache.keys().next().value;
  if (oldest !== undefined) statsRangeCache.delete(oldest);
}

function storeStatsRangeCache(key: string, data: { d: string; n: number }[], now: number): void {
  statsRangeCache.delete(key);
  if (statsRangeCache.size >= STATS_RANGE_MAX_CACHE) evictOldestStatsRange();
  statsRangeCache.set(key, { storedAt: now, data });
}

export async function statsRange(
  db: D1Database,
  table: string,
  col: string,
  days: number,
  extraWhere = '',
  endDay: string = todayWarsaw(),
): Promise<{ d: string; n: number }[]> {
  if (days <= 0) return [];
  const now = Date.now();
  const key = `${table}|${col}|${days}|${extraWhere}|${endDay}`;
  const hit = statsRangeCache.get(key);
  if (hit && now >= hit.storedAt && now - hit.storedAt < STATS_RANGE_TTL_MS) {
    return hit.data.map((item) => ({ ...item }));
  }

  const list = buildDayList(days, endDay);
  const sinceMs = warsawMidnightMs(list[0]);
  const untilMs = Math.min(now, eventDayEndMs(endDay));
  const data = days <= MAX_CASE_BUCKET_DAYS
    ? await queryBucketedStatsRange(db, table, col, list, sinceMs, untilMs, extraWhere)
    : await queryFallbackDaySeriesRange(db, table, col, list, sinceMs, untilMs, extraWhere);
  storeStatsRangeCache(key, data, now);
  return data.map((item) => ({ ...item }));
}

async function queryFallbackDaySeriesRange(
  db: D1Database,
  table: string,
  col: string,
  list: string[],
  sinceMs: number,
  untilMs: number,
  extraWhere: string,
): Promise<{ d: string; n: number }[]> {
  const raw = await daySeries(db, table, col, sinceMs, extraWhere, untilMs);
  const byDay = new Map(raw.map((r) => [r.d, r.n]));
  return list.map((d) => ({ d, n: byDay.get(d) ?? 0 }));
}

export async function dashboardTotals(db: D1Database): Promise<Record<string, number>> {
  const now = Date.now();
  if (totalsCache && now >= totalsCache.storedAt && now - totalsCache.storedAt < DASHBOARD_TOTALS_TTL_MS) {
    return { ...totalsCache.data };
  }
  // MAX(rowid) uses an O(1) B-tree seek (1 row_read) instead of full 40k-row COUNT(*) scans.
  const [users, posts, views, likes, shares, errs, seedRuns] = await Promise.all([
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM users').first<{ n: number }>(),
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM posts').first<{ n: number }>(),
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM views').first<{ n: number }>(),
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM likes').first<{ n: number }>(),
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM shares').first<{ n: number }>(),
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM client_errors').first<{ n: number }>(),
    db.prepare('SELECT COALESCE(MAX(rowid), 0) AS n FROM seed_batches').first<{ n: number }>(),
  ]);
  const data: Record<string, number> = {
    users: users?.n ?? 0,
    posts: posts?.n ?? 0,
    views: views?.n ?? 0,
    likes: likes?.n ?? 0,
    shares: shares?.n ?? 0,
    clientErrors: errs?.n ?? 0,
    seedRuns: seedRuns?.n ?? 0,
  };
  totalsCache = { storedAt: now, data };
  return { ...data };
}

// last cron run + next run + summary. v2 writes one seed_batches row per run
// (seed_runs is only written by the manual facebook/mtp paths now).
export async function cronInfo(env: Env, db: D1Database): Promise<CronInfo> {
  const last = await db
    .prepare("SELECT MAX(created_at) AS m FROM seed_batches WHERE run_type='cron'")
    .first<{ m: number | null }>();
  const schedules = cronSchedules(env);
  return {
    schedules,
    summary: cronSummary(),
    nextRunMs: nextCronRunMs(schedules[0] ?? ''),
    lastCronRunMs: last?.m ?? null,
  };
}
