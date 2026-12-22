import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { CONFIG, type TravelTag } from '../../../config/index';
import type { TravelEvent } from '../../../travel/store';
import { addDaysWarsaw, warsawDateOf } from '../../core/dates';
import type { GoingPlaceStore, PlaceInfo } from '../../providers/going';
import type { MpCachedDetail, MpDetailCache } from '../../providers/maratonypolskie';

export const DEFAULT_VPS_STATE_DIR = '/var/lib/panperyskop';
export const GOING_PLACE_TTL_MS = 30 * 86_400_000;
export const MP_DETAIL_TTL_MS = 30 * 86_400_000;
export const META_LAST_RECONCILE_PUSH_UTC_DAY = 'last_reconcile_push_utc_day';
export const META_RECONCILE_PUSHED_TODAY = 'reconcile_pushed_today';
export const META_RECONCILE_DAILY_CAP = 'reconcile_daily_cap';

export interface LocalDbHandle {
  sqlite: DatabaseSync;
  d1: D1Database;
  path: string;
  close: () => void;
}

export interface LocalPruneResult {
  raw: number;
  flightCache: number;
  stayCache: number;
  imageCache: number;
  failures: number;
  travelEvents: number;
  venues: number;
  viator: number;
}

export interface LocalTravelEventInput {
  provider: string;
  external_id: string;
  title: string;
  lat: number;
  lng: number;
  city: string;
  country: string;
  start_ms: number;
  tag: string;
  link: string | null;
  meta: string | null;
}

export interface LocalViatorDestInput {
  destination_id: number;
  name: string;
  type: string;
  parent_id: number | null;
  iata_codes: string | null;
  lat: number | null;
  lng: number | null;
  currency: string | null;
  time_zone: string | null;
}

const TABLE_MAP: Record<string, string> = {
  seed_raw: 'local_raw',
  venues: 'local_venues',
  flight_cache: 'local_flight_cache',
  stay_cache: 'local_stay_cache',
  image_cache: 'local_image_cache',
  travel_events: 'local_travel_events',
  reconciliation_failures: 'local_reconciliation_failures',
  posts: 'local_posts_shadow',
  viator_destinations: 'local_viator_destinations',
  viator_city_cache: 'local_viator_city_cache',
  viator_products: 'local_viator_products',
};

const TABLE_CLAUSE_RE =
  /\b(FROM|INTO|UPDATE|JOIN)(\s+)(seed_raw|venues|flight_cache|stay_cache|image_cache|travel_events|reconciliation_failures|posts|viator_destinations|viator_city_cache|viator_products)\b/gi;
const TABLE_QUALIFIER_RE = /\b(seed_raw|venues|flight_cache|stay_cache|image_cache|travel_events|reconciliation_failures|posts)\./gi;

const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS local_raw (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  title_tokens TEXT NOT NULL,
  raw_venue TEXT NOT NULL,
  city TEXT,
  canonical_venue_id TEXT,
  lat REAL,
  lng REAL,
  start_min INTEGER NOT NULL,
  showtimes TEXT,
  showtime_booking TEXT,
  tags TEXT,
  price_pln REAL,
  media_url TEXT,
  thumb_url TEXT,
  link_url TEXT,
  booking_key TEXT,
  affiliate_link TEXT,
  partner_id TEXT,
  partner_name TEXT,
  is_sold_out INTEGER NOT NULL DEFAULT 0,
  content_hash TEXT NOT NULL,
  pending_reason TEXT,
  meta TEXT,
  status TEXT NOT NULL DEFAULT 'raw',
  winner_raw_id TEXT,
  post_id TEXT,
  attempts INTEGER NOT NULL DEFAULT 0,
  reason TEXT,
  pushed_hash TEXT,
  pushed_at INTEGER,
  last_seen_batch_id TEXT,
  miss_count INTEGER NOT NULL DEFAULT 0,
  raw_rank_score REAL NOT NULL DEFAULT 0,
  raw_signal_flags INTEGER NOT NULL DEFAULT 0,
  sources_count INTEGER NOT NULL DEFAULT 1,
  first_seen_at INTEGER,
  signals_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_local_raw_uniq ON local_raw(day, provider, external_id);
CREATE INDEX IF NOT EXISTS idx_local_raw_day_status ON local_raw(day, status);
CREATE INDEX IF NOT EXISTS idx_local_raw_provider_day ON local_raw(provider, day, status);
CREATE INDEX IF NOT EXISTS idx_local_raw_provider_ext ON local_raw(provider, external_id);

CREATE TABLE IF NOT EXISTS local_going_places (
  slug TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_mp_details (
  code TEXT PRIMARY KEY,
  distance TEXT,
  official_link TEXT,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_venues (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  aliases TEXT NOT NULL DEFAULT '[]',
  lat REAL,
  lng REAL,
  city TEXT,
  sources TEXT NOT NULL DEFAULT '{}',
  hit_count INTEGER NOT NULL DEFAULT 0,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_venues_city ON local_venues(city);

CREATE TABLE IF NOT EXISTS local_flight_cache (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_flight_cache_expires ON local_flight_cache(expires_at);

CREATE TABLE IF NOT EXISTS local_stay_cache (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_stay_cache_expires ON local_stay_cache(expires_at);

CREATE TABLE IF NOT EXISTS local_image_cache (
  cache_key TEXT PRIMARY KEY,
  payload TEXT NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_image_cache_expires ON local_image_cache(expires_at);

CREATE TABLE IF NOT EXISTS local_travel_events (
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT NOT NULL,
  lat REAL NOT NULL,
  lng REAL NOT NULL,
  city TEXT NOT NULL,
  country TEXT NOT NULL,
  start_ms INTEGER NOT NULL,
  tag TEXT NOT NULL,
  link TEXT,
  meta TEXT,
  pushed_hash TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (provider, external_id)
);
CREATE INDEX IF NOT EXISTS idx_local_travel_events_bbox ON local_travel_events(lat, lng, start_ms);
CREATE INDEX IF NOT EXISTS idx_local_travel_events_start ON local_travel_events(start_ms);

CREATE TABLE IF NOT EXISTS local_reconciliation_failures (
  id TEXT PRIMARY KEY,
  day TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  provider TEXT NOT NULL,
  external_id TEXT NOT NULL,
  title TEXT,
  reason TEXT NOT NULL,
  snapshot TEXT NOT NULL,
  reviewed INTEGER NOT NULL DEFAULT 0,
  retry_flag INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_recon_batch ON local_reconciliation_failures(batch_id);

CREATE TABLE IF NOT EXISTS local_posts_shadow (
  id TEXT PRIMARY KEY,
  external_id TEXT UNIQUE,
  status TEXT NOT NULL DEFAULT 'approved',
  rejection_reason TEXT,
  geo_locked INTEGER NOT NULL DEFAULT 0,
  tags_locked INTEGER NOT NULL DEFAULT 0,
  time_locked INTEGER NOT NULL DEFAULT 0,
  sold_out_locked INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS local_viator_destinations (
  destination_id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  type TEXT NOT NULL,
  parent_id INTEGER,
  iata_codes TEXT,
  lat REAL,
  lng REAL,
  currency TEXT,
  time_zone TEXT,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_local_viator_dest_type ON local_viator_destinations(type);

CREATE TABLE IF NOT EXISTS local_viator_products (
  cache_key TEXT NOT NULL,
  product_code TEXT NOT NULL,
  position INTEGER NOT NULL,
  title TEXT NOT NULL,
  image_url TEXT,
  from_price REAL,
  currency TEXT,
  duration_minutes INTEGER,
  rating REAL,
  review_count INTEGER,
  product_url TEXT NOT NULL,
  flags TEXT NOT NULL DEFAULT '[]',
  fetched_at INTEGER NOT NULL,
  PRIMARY KEY (cache_key, product_code)
);

CREATE TABLE IF NOT EXISTS local_viator_city_cache (
  cache_key TEXT PRIMARY KEY,
  destination_id INTEGER NOT NULL,
  window_start TEXT NOT NULL,
  window_end TEXT NOT NULL,
  total INTEGER NOT NULL,
  pages INTEGER NOT NULL,
  fetched_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_meta (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);
`;

export function rewriteLocalSql(sql: string): string {
  const step1 = sql.replace(TABLE_CLAUSE_RE, (_m, kw: string, ws: string, tbl: string) => {
    const mapped = TABLE_MAP[tbl.toLowerCase()] ?? tbl;
    return `${kw}${ws}${mapped}`;
  });
  return step1.replace(TABLE_QUALIFIER_RE, (_m, tbl: string) => {
    const mapped = TABLE_MAP[tbl.toLowerCase()] ?? tbl;
    return `${mapped}.`;
  });
}

export function resolveLocalDbPath(customPath?: string): string {
  if (customPath) return customPath;
  const dir = process.env.VPS_STATE_DIR || DEFAULT_VPS_STATE_DIR;
  return join(dir, 'state.sqlite');
}

interface InternalLocalStmt {
  _isSelect: boolean;
  run: () => Promise<D1Result<unknown>>;
  first: <T = Record<string, unknown>>(colName?: string) => Promise<T | null>;
  all: <T = Record<string, unknown>>() => Promise<D1Result<T>>;
}

function cleanBinds(args: unknown[]): SQLInputValue[] {
  return args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
}

function extractFirst<T>(row: Record<string, unknown> | undefined, colName?: string): T | null {
  if (!row) return null;
  if (colName !== undefined) return (row[colName] as T) ?? null;
  return { ...row } as T;
}

function buildBoundStmt(
  ps: ReturnType<DatabaseSync['prepare']>,
  isSelect: boolean,
  args: unknown[],
): InternalLocalStmt {
  const binds = cleanBinds(args);
  return {
    _isSelect: isSelect,
    run: async () => {
      const res = ps.run(...binds);
      return {
        success: true,
        meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) },
        results: [],
      } as unknown as D1Result<unknown>;
    },
    first: async <T = Record<string, unknown>>(colName?: string) => {
      const row = ps.get(...binds) as Record<string, unknown> | undefined;
      return extractFirst<T>(row, colName);
    },
    all: async <T = Record<string, unknown>>() => {
      const rows = ps.all(...binds) as Record<string, unknown>[];
      return {
        success: true,
        meta: {},
        results: rows.map((r) => ({ ...r }) as T),
      } as unknown as D1Result<T>;
    },
  };
}

async function runSingleBatchStmt(stmt: D1PreparedStatement): Promise<D1Result<unknown>> {
  const item = stmt as unknown as InternalLocalStmt;
  return item._isSelect ? item.all() : item.run();
}

async function executeBatchStatements(stmts: D1PreparedStatement[]): Promise<D1Result<unknown>[]> {
  const results: D1Result<unknown>[] = [];
  for (const stmt of stmts) {
    results.push(await runSingleBatchStmt(stmt));
  }
  return results;
}

export function createLocalD1(sqlite: DatabaseSync): D1Database {
  const prepare = (rawSql: string) => {
    const sql = rewriteLocalSql(rawSql);
    const ps = sqlite.prepare(sql);
    const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
    return {
      bind: (...args: unknown[]) => buildBoundStmt(ps, isSelect, args),
      run: () => buildBoundStmt(ps, isSelect, []).run(),
      first: <T = Record<string, unknown>>(colName?: string) => buildBoundStmt(ps, isSelect, []).first<T>(colName),
      all: <T = Record<string, unknown>>() => buildBoundStmt(ps, isSelect, []).all<T>(),
    };
  };
  const db = {
    prepare,
    batch: async (stmts: D1PreparedStatement[]) => {
      if (stmts.length === 0) return [];
      sqlite.exec('BEGIN');
      try {
        const results = await executeBatchStatements(stmts);
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    exec: async (sql: string) => {
      sqlite.exec(rewriteLocalSql(sql));
      return { count: 1, duration: 0 };
    },
    withSession: () => db,
  };
  return db as unknown as D1Database;
}

function configureSqlitePragmas(sqlite: DatabaseSync, isMemory: boolean): void {
  // Cap SQLite page cache to ~4 MB so the 256 MB VPS keeps headroom.
  sqlite.exec('PRAGMA cache_size = -4000;');
  sqlite.exec('PRAGMA temp_store = FILE;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  if (isMemory) return;
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA synchronous = NORMAL;');
}

function ensureColumn(sqlite: DatabaseSync, table: string, column: string, definition: string): void {
  const cols = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name?: string }>;
  if (cols.some((col) => col.name === column)) return;
  sqlite.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`);
}

function ensureLocalSchemaUpgrades(sqlite: DatabaseSync): void {
  ensureColumn(sqlite, 'local_travel_events', 'pushed_hash', 'TEXT');
  ensureColumn(sqlite, 'local_raw', 'last_seen_batch_id', 'TEXT');
  ensureColumn(sqlite, 'local_raw', 'miss_count', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(sqlite, 'local_raw', 'raw_rank_score', 'REAL NOT NULL DEFAULT 0');
  ensureColumn(sqlite, 'local_raw', 'raw_signal_flags', 'INTEGER NOT NULL DEFAULT 0');
  ensureColumn(sqlite, 'local_raw', 'sources_count', 'INTEGER NOT NULL DEFAULT 1');
  ensureColumn(sqlite, 'local_raw', 'first_seen_at', 'INTEGER');
  ensureColumn(sqlite, 'local_raw', 'signals_hash', 'TEXT');
  sqlite.exec('CREATE INDEX IF NOT EXISTS idx_local_raw_provider_ext ON local_raw(provider, external_id);');
}

export function openLocalDb(customPath?: string): LocalDbHandle {
  const path = resolveLocalDbPath(customPath);
  const isMemory = path === ':memory:';
  if (!isMemory) mkdirSync(dirname(path), { recursive: true });
  const sqlite = new DatabaseSync(path);
  configureSqlitePragmas(sqlite, isMemory);
  sqlite.exec(SCHEMA_SQL);
  ensureLocalSchemaUpgrades(sqlite);
  return {
    sqlite,
    d1: createLocalD1(sqlite),
    path,
    close: () => sqlite.close(),
  };
}

export function getLocalMeta(sqlite: DatabaseSync, key: string): string | null {
  const row = sqlite.prepare('SELECT value FROM local_meta WHERE key = ?').get(key) as { value?: string } | undefined;
  return typeof row?.value === 'string' ? row.value : null;
}

export function setLocalMeta(sqlite: DatabaseSync, key: string, value: string, nowMs = Date.now()): void {
  sqlite
    .prepare(
      `INSERT INTO local_meta (key, value, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    )
    .run(key, value, nowMs);
}

export function utcDayOf(nowMs = Date.now()): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function normalizePositiveInt(value: number | undefined): number | null {
  if (value === undefined || !Number.isFinite(value) || value <= 0) return null;
  return Math.floor(value);
}

export function getReconcilePushedOnUtcDay(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  utcDay: string,
): number {
  const sqlite = unwrapSqlite(target);
  const storedDay = getLocalMeta(sqlite, META_LAST_RECONCILE_PUSH_UTC_DAY);
  if (storedDay !== utcDay) return 0;
  const parsed = Number(getLocalMeta(sqlite, META_RECONCILE_PUSHED_TODAY) ?? '0');
  if (!Number.isFinite(parsed) || parsed < 0) return 0;
  return Math.floor(parsed);
}

export function getReconcileDailyCapOnUtcDay(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  utcDay: string,
): number | null {
  const sqlite = unwrapSqlite(target);
  const storedDay = getLocalMeta(sqlite, META_LAST_RECONCILE_PUSH_UTC_DAY);
  if (storedDay !== utcDay) return null;
  const raw = getLocalMeta(sqlite, META_RECONCILE_DAILY_CAP);
  if (raw === null) return null;
  return normalizePositiveInt(Number(raw));
}

export function effectiveDailyReconcileCap(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  maxPush: number,
  utcDay: string,
): number {
  const storedCap = getReconcileDailyCapOnUtcDay(target, utcDay);
  if (storedCap === null) return maxPush;
  return Math.min(storedCap, maxPush);
}

export function remainingDailyReconcileBudget(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  maxPush: number,
  utcDay: string,
): number {
  const effectiveCap = effectiveDailyReconcileCap(target, maxPush, utcDay);
  const pushed = getReconcilePushedOnUtcDay(target, utcDay);
  return Math.max(0, effectiveCap - pushed);
}

function applyDailyCapMeta(
  sqlite: DatabaseSync,
  nextCap: number | null,
  clearStaleCap: boolean,
  nowMs: number,
): void {
  if (nextCap !== null) {
    setLocalMeta(sqlite, META_RECONCILE_DAILY_CAP, String(nextCap), nowMs);
    return;
  }
  if (clearStaleCap) {
    sqlite.prepare('DELETE FROM local_meta WHERE key = ?').run(META_RECONCILE_DAILY_CAP);
  }
}

export function recordReconcilePushCount(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  utcDay: string,
  added: number,
  dailyCap?: number,
  nowMs = Date.now(),
): number {
  const sqlite = unwrapSqlite(target);
  const storedDay = getLocalMeta(sqlite, META_LAST_RECONCILE_PUSH_UTC_DAY);
  const current = getReconcilePushedOnUtcDay(sqlite, utcDay);
  const normalizedCap = normalizePositiveInt(dailyCap);
  const addedCount = added > 0 ? Math.floor(added) : 0;
  if (addedCount === 0 && normalizedCap === null) return current;
  const nextTotal = current + addedCount;
  const nextCap = normalizedCap !== null ? effectiveDailyReconcileCap(sqlite, normalizedCap, utcDay) : null;
  const clearStaleCap = nextCap === null && storedDay !== utcDay;
  runInTransaction(sqlite, () => {
    setLocalMeta(sqlite, META_LAST_RECONCILE_PUSH_UTC_DAY, utcDay, nowMs);
    setLocalMeta(sqlite, META_RECONCILE_PUSHED_TODAY, String(nextTotal), nowMs);
    applyDailyCapMeta(sqlite, nextCap, clearStaleCap, nowMs);
  });
  return nextTotal;
}

function runInTransaction(sqlite: DatabaseSync, fn: () => void): void {
  sqlite.exec('BEGIN');
  try {
    fn();
    sqlite.exec('COMMIT');
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}

export interface LocalRawPushMark {
  id: string;
  pushedHash: string;
  signalsHash?: string;
}

export function markLocalRawPushed(
  sqlite: DatabaseSync,
  updates: LocalRawPushMark[],
  nowMs = Date.now(),
): void {
  if (updates.length === 0) return;
  const ps = sqlite.prepare(
    `UPDATE local_raw
        SET status = 'done',
            pushed_hash = ?,
            signals_hash = COALESCE(?, signals_hash),
            pushed_at = ?,
            reason = NULL,
            updated_at = ?
      WHERE id = ?`,
  );
  runInTransaction(sqlite, () => {
    for (const u of updates) ps.run(u.pushedHash, u.signalsHash ?? null, nowMs, nowMs, u.id);
  });
}

export function markLocalRawSignalsSynced(
  sqlite: DatabaseSync,
  updates: { id: string; signalsHash: string }[],
  nowMs = Date.now(),
): void {
  if (updates.length === 0) return;
  const ps = sqlite.prepare('UPDATE local_raw SET signals_hash = ?, updated_at = ? WHERE id = ?');
  runInTransaction(sqlite, () => {
    for (const u of updates) ps.run(u.signalsHash, nowMs, u.id);
  });
}

function unwrapSqlite(target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync): DatabaseSync {
  return 'sqlite' in target ? target.sqlite : target;
}

export const NO_LIVE_OTHER_DAY_SQL = `NOT EXISTS (
  SELECT 1 FROM local_raw other
   WHERE other.provider = local_raw.provider
     AND other.external_id = local_raw.external_id
     AND other.day <> local_raw.day
     AND other.status NOT IN ('removed', 'duplicate')
)`;

export function hasDeferredReconcileWork(
  target: Pick<LocalDbHandle, 'sqlite'> | DatabaseSync,
  today: string,
): boolean {
  const row = unwrapSqlite(target)
    .prepare(
      `SELECT 1 AS ok FROM local_raw
        WHERE day >= ?
          AND (
            status IN ('raw', 'winner')
            OR (status IN ('duplicate', 'removed') AND pushed_hash IS NOT NULL AND ${NO_LIVE_OTHER_DAY_SQL})
          )
        LIMIT 1`,
    )
    .get(today) as { ok?: number } | undefined;
  return row?.ok === 1;
}

export function clearLocalRawPushed(sqlite: DatabaseSync, ids: string[], nowMs = Date.now()): void {
  if (ids.length === 0) return;
  const ps = sqlite.prepare('UPDATE local_raw SET pushed_hash = NULL, signals_hash = NULL, updated_at = ? WHERE id = ?');
  runInTransaction(sqlite, () => {
    for (const id of ids) ps.run(nowMs, id);
  });
}

function markOneLocalRawSeen(
  updatePs: ReturnType<DatabaseSync['prepare']>,
  retireOtherDayPs: ReturnType<DatabaseSync['prepare']>,
  provider: string,
  batchId: string,
  key: { day: string; externalId: string },
  nowMs: number,
): number {
  const changes = Number(updatePs.run(batchId, nowMs, provider, key.day, key.externalId).changes);
  if (changes === 0) return 0;
  retireOtherDayPs.run(provider, key.externalId, key.day);
  return changes;
}

export function markLocalRawSeen(
  sqlite: DatabaseSync,
  provider: string,
  batchId: string,
  seenKeys: Array<{ day: string; externalId: string }>,
  nowMs = Date.now(),
): number {
  if (seenKeys.length === 0) return 0;
  const updatePs = sqlite.prepare(
    `UPDATE local_raw
        SET last_seen_batch_id = ?,
            miss_count = 0,
            status = CASE WHEN status = 'removed' THEN 'raw' ELSE status END,
            reason = CASE WHEN status = 'removed' THEN NULL ELSE reason END,
            pushed_hash = CASE WHEN status = 'removed' THEN NULL ELSE pushed_hash END,
            signals_hash = CASE WHEN status = 'removed' THEN NULL ELSE signals_hash END,
            updated_at = CASE WHEN status = 'removed' THEN ? ELSE updated_at END
      WHERE provider = ? AND day = ? AND external_id = ?`,
  );
  // Drop stale rows on other days so rescheduled date-less external_ids cannot self-reject.
  const retireOtherDayPs = sqlite.prepare(
    `DELETE FROM local_raw
      WHERE provider = ? AND external_id = ? AND day <> ?`,
  );
  let touched = 0;
  runInTransaction(sqlite, () => {
    for (const key of seenKeys) {
      touched += markOneLocalRawSeen(updatePs, retireOtherDayPs, provider, batchId, key, nowMs);
    }
  });
  return touched;
}

export function recordCleanCatalogSweep(
  sqlite: DatabaseSync,
  provider: string,
  batchId: string,
  fromDay: string,
  toDay: string,
  nowMs = Date.now(),
): { missed: number; removed: number } {
  let missed = 0;
  let removed = 0;
  runInTransaction(sqlite, () => {
    missed = Number(
      sqlite
        .prepare(
          `UPDATE local_raw
              SET miss_count = miss_count + 1, updated_at = ?
            WHERE provider = ?
              AND day >= ? AND day <= ?
              AND status IN ('raw', 'winner', 'done')
              AND (last_seen_batch_id IS NULL OR last_seen_batch_id <> ?)
              AND ${NO_LIVE_OTHER_DAY_SQL}`,
        )
        .run(nowMs, provider, fromDay, toDay, batchId).changes,
    );
    // Reject only after 2 consecutive clean full fetches miss the event.
    removed = Number(
      sqlite
        .prepare(
          `UPDATE local_raw
              SET status = 'removed',
                  reason = 'removed upstream (2 consecutive misses)',
                  updated_at = ?
            WHERE provider = ?
              AND day >= ? AND day <= ?
              AND status IN ('raw', 'winner', 'done')
              AND miss_count >= 2
              AND ${NO_LIVE_OTHER_DAY_SQL}`,
        )
        .run(nowMs, provider, fromDay, toDay).changes,
    );
  });
  return { missed, removed };
}

export function getLocalGoingPlace(
  sqlite: DatabaseSync,
  slug: string,
  ttlMs = GOING_PLACE_TTL_MS,
  nowMs = Date.now(),
): PlaceInfo | null {
  const row = sqlite
    .prepare('SELECT payload, updated_at FROM local_going_places WHERE slug = ?')
    .get(slug) as { payload?: string; updated_at?: number } | undefined;
  if (!row?.payload || typeof row.updated_at !== 'number') return null;
  if (nowMs - row.updated_at >= ttlMs) return null;
  try {
    return JSON.parse(row.payload) as PlaceInfo;
  } catch {
    return null;
  }
}

export function setLocalGoingPlace(
  sqlite: DatabaseSync,
  slug: string,
  payload: PlaceInfo,
  nowMs = Date.now(),
): void {
  sqlite
    .prepare(
      `INSERT INTO local_going_places (slug, payload, updated_at) VALUES (?, ?, ?)
       ON CONFLICT(slug) DO UPDATE SET payload = excluded.payload, updated_at = excluded.updated_at`,
    )
    .run(slug, JSON.stringify(payload), nowMs);
}

export function createLocalGoingPlaceStore(
  sqlite: DatabaseSync,
  ttlMs = GOING_PLACE_TTL_MS,
): GoingPlaceStore {
  return {
    get: (slug) => getLocalGoingPlace(sqlite, slug, ttlMs),
    set: (slug, place) => setLocalGoingPlace(sqlite, slug, place),
  };
}

export function getLocalMpDetail(
  sqlite: DatabaseSync,
  code: string,
  ttlMs = MP_DETAIL_TTL_MS,
  nowMs = Date.now(),
): MpCachedDetail | null {
  const row = sqlite
    .prepare('SELECT distance, official_link, updated_at FROM local_mp_details WHERE code = ?')
    .get(code) as { distance?: string | null; official_link?: string | null; updated_at?: number } | undefined;
  if (!row || typeof row.updated_at !== 'number') return null;
  if (nowMs - row.updated_at >= ttlMs) return null;
  return {
    distance: typeof row.distance === 'string' ? row.distance : null,
    officialLink: typeof row.official_link === 'string' ? row.official_link : null,
  };
}

export function setLocalMpDetail(
  sqlite: DatabaseSync,
  code: string,
  detail: MpCachedDetail,
  nowMs = Date.now(),
): void {
  sqlite
    .prepare(
      `INSERT INTO local_mp_details (code, distance, official_link, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT(code) DO UPDATE SET
         distance = excluded.distance,
         official_link = excluded.official_link,
         updated_at = excluded.updated_at`,
    )
    .run(code, detail.distance, detail.officialLink, nowMs);
}

export function createLocalMpDetailCache(
  sqlite: DatabaseSync,
  ttlMs = MP_DETAIL_TTL_MS,
): MpDetailCache {
  return {
    get: (code) => getLocalMpDetail(sqlite, code, ttlMs),
    set: (code, detail) => setLocalMpDetail(sqlite, code, detail),
  };
}

export interface HashedTravelEvent {
  event: TravelEvent;
  hash: string;
}

export function travelEventHash(event: TravelEvent): string {
  const payload = JSON.stringify([
    event.provider,
    event.externalId,
    event.title,
    event.lat,
    event.lng,
    event.city,
    event.country,
    event.startMs,
    event.tag,
    event.link ?? null,
    event.meta ?? null,
  ]);
  return createHash('sha256').update(payload).digest('hex');
}

export function loadLocalTravelHashes(sqlite: DatabaseSync, provider: string): Map<string, string> {
  const rows = sqlite
    .prepare('SELECT external_id, pushed_hash FROM local_travel_events WHERE provider = ? AND pushed_hash IS NOT NULL')
    .all(provider) as Array<{ external_id: string; pushed_hash: string }>;
  return new Map(rows.map((r) => [r.external_id, r.pushed_hash]));
}

export function diffTravelEvents(
  events: TravelEvent[],
  existing: Map<string, string>,
  force = false,
): { toPush: HashedTravelEvent[]; unchanged: number } {
  const hashed = events.map((event) => ({ event, hash: travelEventHash(event) }));
  if (force) return { toPush: hashed, unchanged: 0 };
  const toPush = hashed.filter((item) => existing.get(item.event.externalId) !== item.hash);
  return { toPush, unchanged: hashed.length - toPush.length };
}

export function recordLocalTravelPushed(
  sqlite: DatabaseSync,
  pushed: HashedTravelEvent[],
  nowMs = Date.now(),
): number {
  if (pushed.length === 0) return 0;
  const ins = sqlite.prepare(
    `INSERT INTO local_travel_events
       (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta, pushed_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider, external_id) DO UPDATE SET
       title = excluded.title, lat = excluded.lat, lng = excluded.lng, city = excluded.city,
       country = excluded.country, start_ms = excluded.start_ms, tag = excluded.tag,
       link = excluded.link, meta = excluded.meta, pushed_hash = excluded.pushed_hash,
       updated_at = excluded.updated_at`,
  );
  runInTransaction(sqlite, () => {
    for (const { event: e, hash } of pushed) {
      ins.run(
        e.provider, e.externalId, e.title, e.lat, e.lng, e.city, e.country,
        e.startMs, e.tag, e.link ?? null, e.meta ?? null, hash, nowMs, nowMs,
      );
    }
  });
  return pushed.length;
}

export function loadLocalWmPolandEvents(sqlite: DatabaseSync): TravelEvent[] {
  const rows = sqlite
    .prepare(
      `SELECT provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta
         FROM local_travel_events
        WHERE provider = ? AND (country = 'Poland' OR meta LIKE '%"countryCode":"PL"%')`,
    )
    .all(CONFIG.travel.worldsmarathons.provider) as Array<{
    provider: string;
    external_id: string;
    title: string;
    lat: number;
    lng: number;
    city: string;
    country: string;
    start_ms: number;
    tag: string;
    link: string | null;
    meta: string | null;
  }>;
  return rows.map((r) => ({
    provider: r.provider,
    externalId: r.external_id,
    title: r.title,
    lat: r.lat,
    lng: r.lng,
    city: r.city,
    country: r.country,
    startMs: r.start_ms,
    tag: r.tag as TravelTag,
    link: r.link,
    meta: r.meta,
  }));
}

export function pruneLocalTravelEvents(sqlite: DatabaseSync, nowMs = Date.now()): number {
  return runDeleteCount(sqlite, 'DELETE FROM local_travel_events WHERE start_ms < ?', nowMs - 7 * 86_400_000);
}

export function replaceLocalTravelEvents(
  sqlite: DatabaseSync,
  events: LocalTravelEventInput[],
  nowMs = Date.now(),
): number {
  const ins = sqlite.prepare(
    `INSERT INTO local_travel_events
       (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(provider, external_id) DO UPDATE SET
       title = excluded.title, lat = excluded.lat, lng = excluded.lng, city = excluded.city,
       country = excluded.country, start_ms = excluded.start_ms, tag = excluded.tag,
       link = excluded.link, meta = excluded.meta, updated_at = excluded.updated_at`,
  );
  // Preserve pushed_hash and >110d rows when content-job syncs its 110d snapshot.
  const prune = sqlite.prepare('DELETE FROM local_travel_events WHERE start_ms < ?');
  runInTransaction(sqlite, () => {
    for (const e of events) {
      ins.run(
        e.provider, e.external_id, e.title, e.lat, e.lng, e.city, e.country,
        e.start_ms, e.tag, e.link, e.meta, nowMs, nowMs,
      );
    }
    prune.run(nowMs - 7 * 86_400_000);
  });
  return events.length;
}

export function upsertLocalViatorDestinations(
  sqlite: DatabaseSync,
  items: LocalViatorDestInput[],
  syncTs: number,
): number {
  if (items.length === 0) return 0;
  const ins = sqlite.prepare(
    `INSERT INTO local_viator_destinations
       (destination_id, name, type, parent_id, iata_codes, lat, lng, currency, time_zone, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(destination_id) DO UPDATE SET
       name = excluded.name, type = excluded.type, parent_id = excluded.parent_id,
       iata_codes = excluded.iata_codes, lat = excluded.lat, lng = excluded.lng,
       currency = excluded.currency, time_zone = excluded.time_zone, updated_at = excluded.updated_at`,
  );
  const del = sqlite.prepare('DELETE FROM local_viator_destinations WHERE updated_at < ?');
  runInTransaction(sqlite, () => {
    for (const d of items) {
      ins.run(d.destination_id, d.name, d.type, d.parent_id, d.iata_codes, d.lat, d.lng, d.currency, d.time_zone, syncTs);
    }
    del.run(syncTs);
  });
  return items.length;
}

function runDeleteCount(sqlite: DatabaseSync, sql: string, ...args: SQLInputValue[]): number {
  return Number(sqlite.prepare(sql).run(...args).changes);
}

export function pruneLocalDb(sqlite: DatabaseSync, nowMs = Date.now()): LocalPruneResult {
  const dayMs = 86_400_000;
  const rawCutoffDay = addDaysWarsaw(warsawDateOf(nowMs), -7);
  const raw = runDeleteCount(sqlite, 'DELETE FROM local_raw WHERE day < ?', rawCutoffDay);
  const flightCache = runDeleteCount(sqlite, 'DELETE FROM local_flight_cache WHERE expires_at < ?', nowMs);
  const stayCache = runDeleteCount(sqlite, 'DELETE FROM local_stay_cache WHERE expires_at < ?', nowMs);
  const imageCache = runDeleteCount(sqlite, 'DELETE FROM local_image_cache WHERE expires_at < ?', nowMs);
  const failures = runDeleteCount(sqlite, 'DELETE FROM local_reconciliation_failures WHERE created_at < ?', nowMs - 30 * dayMs);
  const travelEvents = runDeleteCount(sqlite, 'DELETE FROM local_travel_events WHERE start_ms < ?', nowMs - 7 * dayMs);
  const venues = runDeleteCount(
    sqlite,
    'DELETE FROM local_venues WHERE lat IS NULL AND lng IS NULL AND hit_count = 0 AND last_seen < ?',
    nowMs - 60 * dayMs,
  );
  const viatorCutoff = nowMs - 14 * dayMs;
  const viator =
    runDeleteCount(sqlite, 'DELETE FROM local_viator_products WHERE fetched_at < ?', viatorCutoff) +
    runDeleteCount(sqlite, 'DELETE FROM local_viator_city_cache WHERE fetched_at < ?', viatorCutoff);
  runDeleteCount(sqlite, 'DELETE FROM local_posts_shadow WHERE updated_at < ?', nowMs - 14 * dayMs);
  runDeleteCount(sqlite, 'DELETE FROM local_going_places WHERE updated_at < ?', nowMs - GOING_PLACE_TTL_MS);
  runDeleteCount(sqlite, 'DELETE FROM local_mp_details WHERE updated_at < ?', nowMs - MP_DETAIL_TTL_MS);
  sqlite.exec('PRAGMA optimize;');
  return { raw, flightCache, stayCache, imageCache, failures, travelEvents, venues, viator };
}

function parseEnvLine(line: string, out: Record<string, string>): void {
  const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(line);
  if (!m) return;
  out[m[1]] = m[2].replace(/^["']|["']$/g, '');
}

function readEnvFileLines(envPath: string): Record<string, string> {
  const out: Record<string, string> = {};
  if (!existsSync(envPath)) return out;
  for (const line of readFileSync(envPath, 'utf8').split('\n')) {
    parseEnvLine(line, out);
  }
  return out;
}

function mergeEnvEntry(out: Record<string, string>, key: string, value: string | undefined): void {
  if (typeof value === 'string') out[key] = value;
}

export function loadVpsEnv(envPath: string): Record<string, string> {
  const out = readEnvFileLines(envPath);
  for (const [k, v] of Object.entries(process.env)) {
    mergeEnvEntry(out, k, v);
  }
  return out;
}
