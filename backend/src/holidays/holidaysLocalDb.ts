import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { HOLIDAY_PL15_ORIGIN_CODES, type HolidayV2DecadeBucket } from '../config/holidays';
import { dedupStage1ExactSource, mergeRawOffers } from './dedup';
import type { HolidayRawOffer, HolidayScoredOffer } from './types';

export const DEFAULT_HOLIDAYS_DB_PATH = '/var/lib/panperyskop/holidays.sqlite';
export const DEFAULT_HISTORY_RETENTION_DAYS = 35;
export const DEFAULT_BASELINE_RETENTION_DAYS = 180;
export const DEFAULT_PRUNE_BATCH_SIZE = 5000;
export const IMAGE_CACHE_TTL_MS = 30 * 86_400_000;
export const IMAGE_CACHE_PERMANENT_FAIL_TTL_MS = 14 * 86_400_000;
export const IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS = 6 * 3_600_000;

const WAL_CHECKPOINT_BATCH_INTERVAL = 20;
const PL15_ORIGIN_SET: ReadonlySet<string> = new Set(HOLIDAY_PL15_ORIGIN_CODES);

export const HOLIDAYS_LOCAL_PRUNE_SQL = {
  priceHistory: `DELETE FROM local_price_history
    WHERE (offer_seq, run_day) IN (
      SELECT offer_seq, run_day FROM local_price_history WHERE run_day < ? LIMIT ?
    )`,
  offerKeys: `DELETE FROM local_offer_keys
    WHERE offer_seq IN (
      SELECT offer_seq FROM local_offer_keys WHERE last_seen_day < ? LIMIT ?
    )`,
  routeBaselines: `DELETE FROM hotel_route_baseline
    WHERE rowid IN (
      SELECT rowid FROM hotel_route_baseline WHERE updated_day < ? LIMIT ?
    )`,
  expiredImages: `DELETE FROM local_holiday_images
    WHERE rowid IN (
      SELECT rowid FROM local_holiday_images WHERE expires_at > 0 AND expires_at <= ? LIMIT ?
    )`,
  legacyImages: `DELETE FROM local_holiday_images
    WHERE rowid IN (
      SELECT rowid FROM local_holiday_images WHERE expires_at = 0 AND checked_at < ? LIMIT ?
    )`,
} as const;

const HOLIDAYS_LOCAL_SCHEMA = `
CREATE TABLE IF NOT EXISTS local_offer_keys (
  offer_seq INTEGER PRIMARY KEY AUTOINCREMENT,
  offer_key TEXT NOT NULL UNIQUE,
  route_month_key TEXT NOT NULL,
  first_seen_at INTEGER NOT NULL,
  last_seen_day INTEGER NOT NULL,
  last_price_pln INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_offer_keys_last_seen ON local_offer_keys(last_seen_day);
CREATE INDEX IF NOT EXISTS idx_offer_keys_route_month ON local_offer_keys(route_month_key);

CREATE TABLE IF NOT EXISTS local_price_history (
  offer_seq INTEGER NOT NULL,
  run_day INTEGER NOT NULL,
  price_pln INTEGER NOT NULL,
  op_ref_pln INTEGER,
  PRIMARY KEY (offer_seq, run_day)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_price_history_run_day ON local_price_history(run_day);

CREATE TABLE IF NOT EXISTS hotel_route_baseline (
  route_month_key TEXT PRIMARY KEY,
  obs_count_30d INTEGER NOT NULL,
  min_30d_pln INTEGER NOT NULL,
  median_30d_pln INTEGER NOT NULL,
  max_30d_pln INTEGER NOT NULL,
  updated_day INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_route_baseline_updated_day ON hotel_route_baseline(updated_day);

CREATE TABLE IF NOT EXISTS local_holiday_images (
  url TEXT PRIMARY KEY,
  ok INTEGER NOT NULL,
  checked_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS stage_raw_offers (
  source_host TEXT NOT NULL,
  source_offer_id TEXT NOT NULL,
  origin_iata TEXT NOT NULL,
  year_month TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  PRIMARY KEY (source_host, source_offer_id)
);
CREATE INDEX IF NOT EXISTS idx_stage_raw_origin ON stage_raw_offers(origin_iata);

CREATE TABLE IF NOT EXISTS stage_scored_offers (
  rowid INTEGER PRIMARY KEY AUTOINCREMENT,
  origin_iata TEXT NOT NULL,
  year_month TEXT NOT NULL,
  day_of_month INTEGER NOT NULL,
  is_pl15 INTEGER NOT NULL,
  payload TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_stage_scored_origin_month
  ON stage_scored_offers(origin_iata, year_month);
CREATE INDEX IF NOT EXISTS idx_stage_scored_month_day
  ON stage_scored_offers(year_month, day_of_month);
CREATE INDEX IF NOT EXISTS idx_stage_scored_pl15_month_day
  ON stage_scored_offers(is_pl15, year_month, day_of_month);
`;

export interface HolidaysLocalDb {
  sqlite: DatabaseSync;
  path: string;
  close: () => void;
}

export interface StagedAggregateDecadeKey {
  yearMonth: string;
  decade: HolidayV2DecadeBucket;
}

function ensureColumnExists(
  sqlite: DatabaseSync,
  tableName: string,
  columnName: string,
  alterSql: string,
): void {
  const columns = sqlite.prepare(`PRAGMA table_info(${tableName})`).all() as Array<{
    name: string;
  }>;
  if (columns.some((col) => col.name === columnName)) return;
  sqlite.exec(alterSql);
}

function ensureHolidaysSchemaUpgrades(sqlite: DatabaseSync): void {
  ensureColumnExists(
    sqlite,
    'local_holiday_images',
    'expires_at',
    'ALTER TABLE local_holiday_images ADD COLUMN expires_at INTEGER NOT NULL DEFAULT 0;',
  );
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS idx_holiday_images_expires_checked ON local_holiday_images(expires_at, checked_at);',
  );
  ensureColumnExists(
    sqlite,
    'stage_raw_offers',
    'year_month',
    "ALTER TABLE stage_raw_offers ADD COLUMN year_month TEXT NOT NULL DEFAULT '';",
  );
  sqlite.exec(
    'CREATE INDEX IF NOT EXISTS idx_stage_raw_origin_month ON stage_raw_offers(origin_iata, year_month);',
  );
}

export function openHolidaysLocalDb(dbPath = DEFAULT_HOLIDAYS_DB_PATH): HolidaysLocalDb {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const sqlite = new DatabaseSync(dbPath);
  sqlite.exec('PRAGMA journal_mode = WAL;');
  sqlite.exec('PRAGMA synchronous = NORMAL;');
  sqlite.exec('PRAGMA cache_size = -4000;');
  sqlite.exec('PRAGMA temp_store = FILE;');
  sqlite.exec('PRAGMA busy_timeout = 5000;');
  sqlite.exec(HOLIDAYS_LOCAL_SCHEMA);
  ensureHolidaysSchemaUpgrades(sqlite);
  return {
    sqlite,
    path: dbPath,
    close: () => sqlite.close(),
  };
}

export function clearStagedRawOffers(sqlite: DatabaseSync): void {
  sqlite.exec('DELETE FROM stage_raw_offers;');
}

export function clearStagedScoredOffers(sqlite: DatabaseSync): void {
  sqlite.exec('DELETE FROM stage_scored_offers;');
}

function resolveMergedStagedOffer(
  selectStmt: ReturnType<DatabaseSync['prepare']>,
  incoming: HolidayRawOffer,
): HolidayRawOffer {
  const existingRow = selectStmt.get(incoming.sourceHost, incoming.sourceOfferId) as
    | { payload: string }
    | undefined;
  if (!existingRow) return incoming;
  const existing = JSON.parse(existingRow.payload) as HolidayRawOffer;
  return mergeRawOffers(existing, incoming);
}

function upsertStagedRows(
  selectStmt: ReturnType<DatabaseSync['prepare']>,
  upsertStmt: ReturnType<DatabaseSync['prepare']>,
  offers: readonly HolidayRawOffer[],
): void {
  for (const offer of offers) {
    const merged = resolveMergedStagedOffer(selectStmt, offer);
    upsertStmt.run(
      merged.sourceHost,
      merged.sourceOfferId,
      merged.originIata,
      merged.departureDate.slice(0, 7),
      JSON.stringify(merged),
    );
  }
}

export function stageRawOfferBatch(sqlite: DatabaseSync, offers: readonly HolidayRawOffer[]): number {
  if (offers.length === 0) return 0;
  const collapsed = dedupStage1ExactSource(offers);
  const selectStmt = sqlite.prepare(
    'SELECT payload FROM stage_raw_offers WHERE source_host = ? AND source_offer_id = ?',
  );
  const upsertStmt = sqlite.prepare(
    `INSERT INTO stage_raw_offers (source_host, source_offer_id, origin_iata, year_month, payload)
     VALUES (?, ?, ?, ?, ?)
     ON CONFLICT(source_host, source_offer_id) DO UPDATE SET
       origin_iata = excluded.origin_iata,
       year_month = excluded.year_month,
       payload = excluded.payload`,
  );
  sqlite.exec('BEGIN');
  try {
    upsertStagedRows(selectStmt, upsertStmt, collapsed);
    sqlite.exec('COMMIT');
    return offers.length;
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}

export function listStagedOrigins(sqlite: DatabaseSync): string[] {
  const rows = sqlite
    .prepare('SELECT DISTINCT origin_iata FROM stage_raw_offers ORDER BY origin_iata ASC')
    .all() as Array<{ origin_iata: string }>;
  return rows.map((row) => row.origin_iata);
}

export function listStagedRawMonthsForOrigin(sqlite: DatabaseSync, originIata: string): string[] {
  const rows = sqlite
    .prepare(
      'SELECT DISTINCT year_month FROM stage_raw_offers WHERE origin_iata = ? ORDER BY year_month ASC',
    )
    .all(originIata) as Array<{ year_month: string }>;
  return rows.map((row) => row.year_month);
}

export function loadStagedOffersForOrigin(sqlite: DatabaseSync, originIata: string): HolidayRawOffer[] {
  const rows = sqlite
    .prepare('SELECT payload FROM stage_raw_offers WHERE origin_iata = ?')
    .all(originIata) as Array<{ payload: string }>;
  return rows.map((row) => JSON.parse(row.payload) as HolidayRawOffer);
}

function* iterateJsonPayloads<T>(
  sqlite: DatabaseSync,
  sql: string,
  params: readonly SQLInputValue[],
): Generator<T> {
  const stmt = sqlite.prepare(sql);
  for (const row of stmt.iterate(...params)) {
    yield JSON.parse(String(row.payload)) as T;
  }
}

export function* iterateStagedRawOffersForOriginMonth(
  sqlite: DatabaseSync,
  originIata: string,
  yearMonth: string,
): Generator<HolidayRawOffer> {
  yield* iterateJsonPayloads<HolidayRawOffer>(
    sqlite,
    'SELECT payload FROM stage_raw_offers WHERE origin_iata = ? AND year_month = ?',
    [originIata, yearMonth],
  );
}

export function loadStagedRawOffersForOriginMonth(
  sqlite: DatabaseSync,
  originIata: string,
  yearMonth: string,
): HolidayRawOffer[] {
  return [...iterateStagedRawOffersForOriginMonth(sqlite, originIata, yearMonth)];
}

export function deleteStagedRawOffersForOriginMonth(
  sqlite: DatabaseSync,
  originIata: string,
  yearMonth: string,
): void {
  sqlite
    .prepare('DELETE FROM stage_raw_offers WHERE origin_iata = ? AND year_month = ?')
    .run(originIata, yearMonth);
}

export function countStagedOffers(sqlite: DatabaseSync, originIata?: string): number {
  if (originIata) {
    const row = sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM stage_raw_offers WHERE origin_iata = ?')
      .get(originIata) as { cnt: number } | undefined;
    return Number(row?.cnt ?? 0);
  }
  const row = sqlite.prepare('SELECT COUNT(*) AS cnt FROM stage_raw_offers').get() as
    | { cnt: number }
    | undefined;
  return Number(row?.cnt ?? 0);
}

interface StagedBatchRow {
  rowid: number;
  payload: string;
}

function readNextStagedBatch(
  stmt: ReturnType<DatabaseSync['prepare']>,
  originIata: string,
  lastRowId: number,
  limit: number,
): StagedBatchRow[] {
  return stmt.all(originIata, lastRowId, limit) as unknown as StagedBatchRow[];
}

export function* iterateStagedOffersForOrigin(
  sqlite: DatabaseSync,
  originIata: string,
  batchSize = 1000,
): Generator<HolidayRawOffer[]> {
  const limit = Math.max(1, Math.floor(batchSize));
  const stmt = sqlite.prepare(
    `SELECT rowid, payload
     FROM stage_raw_offers
     WHERE origin_iata = ? AND rowid > ?
     ORDER BY rowid ASC
     LIMIT ?`,
  );
  let rows = readNextStagedBatch(stmt, originIata, 0, limit);
  while (rows.length > 0) {
    const lastRowId = Number(rows[rows.length - 1].rowid);
    yield rows.map((row) => JSON.parse(row.payload) as HolidayRawOffer);
    rows = rows.length === limit ? readNextStagedBatch(stmt, originIata, lastRowId, limit) : [];
  }
}

function insertScoredOfferRows(
  insertStmt: ReturnType<DatabaseSync['prepare']>,
  offers: readonly HolidayScoredOffer[],
): void {
  for (const offer of offers) {
    const yearMonth = offer.departureDate.slice(0, 7);
    const dayOfMonth = Number(offer.departureDate.slice(8, 10)) || 0;
    const isPl15 = PL15_ORIGIN_SET.has(offer.originIata) ? 1 : 0;
    insertStmt.run(offer.originIata, yearMonth, dayOfMonth, isPl15, JSON.stringify(offer));
  }
}

export function stageScoredOfferBatch(
  sqlite: DatabaseSync,
  offers: readonly HolidayScoredOffer[],
): number {
  if (offers.length === 0) return 0;
  const insertStmt = sqlite.prepare(
    `INSERT INTO stage_scored_offers (origin_iata, year_month, day_of_month, is_pl15, payload)
     VALUES (?, ?, ?, ?, ?)`,
  );
  sqlite.exec('BEGIN');
  try {
    insertScoredOfferRows(insertStmt, offers);
    sqlite.exec('COMMIT');
    return offers.length;
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}

export function countStagedScoredOffers(sqlite: DatabaseSync): number {
  const row = sqlite.prepare('SELECT COUNT(*) AS cnt FROM stage_scored_offers').get() as
    | { cnt: number }
    | undefined;
  return Number(row?.cnt ?? 0);
}

function readNextScoredBatch(
  stmt: ReturnType<DatabaseSync['prepare']>,
  lastRowId: number,
  limit: number,
): StagedBatchRow[] {
  return stmt.all(lastRowId, limit) as unknown as StagedBatchRow[];
}

export function* iterateStagedScoredOffers(
  sqlite: DatabaseSync,
  batchSize = 2000,
): Generator<HolidayScoredOffer[]> {
  const limit = Math.max(1, Math.floor(batchSize));
  const stmt = sqlite.prepare(
    `SELECT rowid, payload
     FROM stage_scored_offers
     WHERE rowid > ?
     ORDER BY rowid ASC
     LIMIT ?`,
  );
  let rows = readNextScoredBatch(stmt, 0, limit);
  while (rows.length > 0) {
    const lastRowId = Number(rows[rows.length - 1].rowid);
    yield rows.map((row) => JSON.parse(row.payload) as HolidayScoredOffer);
    rows = rows.length === limit ? readNextScoredBatch(stmt, lastRowId, limit) : [];
  }
}

export function listStagedScoredOriginMonths(sqlite: DatabaseSync, originIata: string): string[] {
  const rows = sqlite
    .prepare(
      'SELECT DISTINCT year_month FROM stage_scored_offers WHERE origin_iata = ? ORDER BY year_month ASC',
    )
    .all(originIata) as Array<{ year_month: string }>;
  return rows.map((row) => row.year_month);
}

export function* iterateStagedScoredOriginMonth(
  sqlite: DatabaseSync,
  originIata: string,
  yearMonth: string,
): Generator<HolidayScoredOffer> {
  yield* iterateJsonPayloads<HolidayScoredOffer>(
    sqlite,
    'SELECT payload FROM stage_scored_offers WHERE origin_iata = ? AND year_month = ?',
    [originIata, yearMonth],
  );
}

export function loadStagedScoredOriginMonth(
  sqlite: DatabaseSync,
  originIata: string,
  yearMonth: string,
): HolidayScoredOffer[] {
  return [...iterateStagedScoredOriginMonth(sqlite, originIata, yearMonth)];
}

export function listStagedScoredAggregateDecades(
  sqlite: DatabaseSync,
  pl15Only: boolean,
): StagedAggregateDecadeKey[] {
  const whereClause = pl15Only ? 'WHERE is_pl15 = 1' : '';
  const rows = sqlite
    .prepare(
      `SELECT DISTINCT
         year_month,
         CASE WHEN day_of_month <= 10 THEN 1 WHEN day_of_month <= 20 THEN 2 ELSE 3 END AS decade
       FROM stage_scored_offers
       ${whereClause}
       ORDER BY year_month ASC, decade ASC`,
    )
    .all() as Array<{ year_month: string; decade: number }>;
  return rows.map((row) => ({
    yearMonth: row.year_month,
    decade: row.decade as HolidayV2DecadeBucket,
  }));
}

function decadeDayRange(decade: HolidayV2DecadeBucket): readonly [number, number] {
  if (decade === 1) return [1, 10];
  if (decade === 2) return [11, 20];
  return [21, 31];
}

function aggregateDecadeSql(pl15Only: boolean): string {
  if (pl15Only) {
    return `SELECT payload FROM stage_scored_offers
       WHERE is_pl15 = 1 AND year_month = ? AND day_of_month >= ? AND day_of_month <= ?`;
  }
  return `SELECT payload FROM stage_scored_offers
       WHERE year_month = ? AND day_of_month >= ? AND day_of_month <= ?`;
}

export function* iterateStagedScoredAggregateDecade(
  sqlite: DatabaseSync,
  yearMonth: string,
  decade: HolidayV2DecadeBucket,
  pl15Only: boolean,
): Generator<HolidayScoredOffer> {
  const [fromDay, toDay] = decadeDayRange(decade);
  yield* iterateJsonPayloads<HolidayScoredOffer>(
    sqlite,
    aggregateDecadeSql(pl15Only),
    [yearMonth, fromDay, toDay],
  );
}

export function loadStagedScoredAggregateDecade(
  sqlite: DatabaseSync,
  yearMonth: string,
  decade: HolidayV2DecadeBucket,
  pl15Only: boolean,
): HolidayScoredOffer[] {
  return [...iterateStagedScoredAggregateDecade(sqlite, yearMonth, decade, pl15Only)];
}

export function getCachedImageCheck(
  sqlite: DatabaseSync,
  url: string,
  nowMs: number,
): boolean | null {
  const row = sqlite
    .prepare('SELECT ok, checked_at, expires_at FROM local_holiday_images WHERE url = ?')
    .get(url) as { ok: number; checked_at: number; expires_at: number } | undefined;
  if (!row) return null;
  const expiresAt = row.expires_at > 0 ? row.expires_at : row.checked_at + IMAGE_CACHE_TTL_MS;
  if (nowMs >= expiresAt) return null;
  return row.ok === 1;
}

export function saveImageCheck(
  sqlite: DatabaseSync,
  url: string,
  ok: boolean,
  nowMs: number,
  ttlMs?: number,
): void {
  const effectiveTtl = ttlMs ?? (ok ? IMAGE_CACHE_TTL_MS : IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS);
  const expiresAt = nowMs + effectiveTtl;
  sqlite
    .prepare(
      `INSERT INTO local_holiday_images (url, ok, checked_at, expires_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET
         ok = excluded.ok,
         checked_at = excluded.checked_at,
         expires_at = excluded.expires_at`,
    )
    .run(url, ok ? 1 : 0, nowMs, expiresAt);
}

export interface HolidaysPruneSummary {
  historyDeleted: number;
  keysDeleted: number;
  baselinesDeleted: number;
  imagesDeleted: number;
}

function maybeCheckpointWal(sqlite: DatabaseSync, batches: number, hasMore: boolean): void {
  if (!hasMore || batches % WAL_CHECKPOINT_BATCH_INTERVAL !== 0) return;
  sqlite.exec('PRAGMA wal_checkpoint(PASSIVE);');
}

function deleteInSmallBatches(
  sqlite: DatabaseSync,
  sql: string,
  params: readonly SQLInputValue[],
  batchSize: number,
): number {
  const limit = Math.max(1, Math.floor(batchSize));
  const stmt = sqlite.prepare(sql);
  let totalDeleted = 0;
  let batches = 0;
  let deleted = limit;
  while (deleted === limit) {
    deleted = Number(stmt.run(...params, limit).changes ?? 0);
    totalDeleted += deleted;
    batches += 1;
    maybeCheckpointWal(sqlite, batches, deleted === limit);
  }
  return totalDeleted;
}

export function pruneAndCheckpointHolidaysDb(
  sqlite: DatabaseSync,
  todayEpochDay: number,
  nowMs: number,
  retentionDays = DEFAULT_HISTORY_RETENTION_DAYS,
  baselineRetentionDays = DEFAULT_BASELINE_RETENTION_DAYS,
  batchSize = DEFAULT_PRUNE_BATCH_SIZE,
): HolidaysPruneSummary {
  const historyCutoff = todayEpochDay - retentionDays;
  const baselineCutoff = todayEpochDay - baselineRetentionDays;
  const legacyImgCutoff = nowMs - IMAGE_CACHE_TTL_MS;
  const historyDeleted = deleteInSmallBatches(
    sqlite,
    HOLIDAYS_LOCAL_PRUNE_SQL.priceHistory,
    [historyCutoff],
    batchSize,
  );
  const keysDeleted = deleteInSmallBatches(
    sqlite,
    HOLIDAYS_LOCAL_PRUNE_SQL.offerKeys,
    [historyCutoff],
    batchSize,
  );
  const baselinesDeleted = deleteInSmallBatches(
    sqlite,
    HOLIDAYS_LOCAL_PRUNE_SQL.routeBaselines,
    [baselineCutoff],
    batchSize,
  );
  const expiredImagesDeleted = deleteInSmallBatches(
    sqlite,
    HOLIDAYS_LOCAL_PRUNE_SQL.expiredImages,
    [nowMs],
    batchSize,
  );
  const legacyImagesDeleted = deleteInSmallBatches(
    sqlite,
    HOLIDAYS_LOCAL_PRUNE_SQL.legacyImages,
    [legacyImgCutoff],
    batchSize,
  );
  clearStagedRawOffers(sqlite);
  clearStagedScoredOffers(sqlite);
  sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  sqlite.exec('PRAGMA optimize;');
  return {
    historyDeleted,
    keysDeleted,
    baselinesDeleted,
    imagesDeleted: expiredImagesDeleted + legacyImagesDeleted,
  };
}
