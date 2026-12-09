import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { HolidayRawOffer } from './types';

export const DEFAULT_HOLIDAYS_DB_PATH = '/var/lib/panperyskop/holidays.sqlite';
export const DEFAULT_HISTORY_RETENTION_DAYS = 180;
export const IMAGE_CACHE_TTL_MS = 30 * 86_400_000;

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

CREATE TABLE IF NOT EXISTS hotel_route_baseline (
  route_month_key TEXT PRIMARY KEY,
  obs_count_30d INTEGER NOT NULL,
  min_30d_pln INTEGER NOT NULL,
  median_30d_pln INTEGER NOT NULL,
  max_30d_pln INTEGER NOT NULL,
  updated_day INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS local_holiday_images (
  url TEXT PRIMARY KEY,
  ok INTEGER NOT NULL,
  checked_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stage_raw_offers (
  source_host TEXT NOT NULL,
  source_offer_id TEXT NOT NULL,
  origin_iata TEXT NOT NULL,
  payload TEXT NOT NULL,
  PRIMARY KEY (source_host, source_offer_id)
);
CREATE INDEX IF NOT EXISTS idx_stage_raw_origin ON stage_raw_offers(origin_iata);
`;

export interface HolidaysLocalDb {
  sqlite: DatabaseSync;
  path: string;
  close: () => void;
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
  return {
    sqlite,
    path: dbPath,
    close: () => sqlite.close(),
  };
}

export function clearStagedRawOffers(sqlite: DatabaseSync): void {
  sqlite.exec('DELETE FROM stage_raw_offers;');
}

export function stageRawOfferBatch(sqlite: DatabaseSync, offers: readonly HolidayRawOffer[]): number {
  if (offers.length === 0) return 0;
  const stmt = sqlite.prepare(
    `INSERT INTO stage_raw_offers (source_host, source_offer_id, origin_iata, payload)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(source_host, source_offer_id) DO UPDATE SET
       origin_iata = excluded.origin_iata,
       payload = excluded.payload`,
  );
  sqlite.exec('BEGIN');
  try {
    insertStagedRows(stmt, offers);
    sqlite.exec('COMMIT');
    return offers.length;
  } catch (err) {
    sqlite.exec('ROLLBACK');
    throw err;
  }
}

function insertStagedRows(
  stmt: ReturnType<DatabaseSync['prepare']>,
  offers: readonly HolidayRawOffer[],
): void {
  for (const offer of offers) {
    stmt.run(offer.sourceHost, offer.sourceOfferId, offer.originIata, JSON.stringify(offer));
  }
}

export function listStagedOrigins(sqlite: DatabaseSync): string[] {
  const rows = sqlite
    .prepare('SELECT DISTINCT origin_iata FROM stage_raw_offers ORDER BY origin_iata ASC')
    .all() as Array<{ origin_iata: string }>;
  return rows.map((row) => row.origin_iata);
}

export function loadStagedOffersForOrigin(sqlite: DatabaseSync, originIata: string): HolidayRawOffer[] {
  const rows = sqlite
    .prepare('SELECT payload FROM stage_raw_offers WHERE origin_iata = ?')
    .all(originIata) as Array<{ payload: string }>;
  return rows.map((row) => JSON.parse(row.payload) as HolidayRawOffer);
}

export function getCachedImageCheck(
  sqlite: DatabaseSync,
  url: string,
  nowMs: number,
): boolean | null {
  const row = sqlite
    .prepare('SELECT ok, checked_at FROM local_holiday_images WHERE url = ?')
    .get(url) as { ok: number; checked_at: number } | undefined;
  if (!row) return null;
  if (nowMs - row.checked_at > IMAGE_CACHE_TTL_MS) return null;
  return row.ok === 1;
}

export function saveImageCheck(
  sqlite: DatabaseSync,
  url: string,
  ok: boolean,
  nowMs: number,
): void {
  sqlite
    .prepare(
      `INSERT INTO local_holiday_images (url, ok, checked_at)
       VALUES (?, ?, ?)
       ON CONFLICT(url) DO UPDATE SET ok = excluded.ok, checked_at = excluded.checked_at`,
    )
    .run(url, ok ? 1 : 0, nowMs);
}

export interface HolidaysPruneSummary {
  historyDeleted: number;
  keysDeleted: number;
  baselinesDeleted: number;
  imagesDeleted: number;
}

export function pruneAndCheckpointHolidaysDb(
  sqlite: DatabaseSync,
  todayEpochDay: number,
  nowMs: number,
  retentionDays = DEFAULT_HISTORY_RETENTION_DAYS,
): HolidaysPruneSummary {
  const cutoffDay = todayEpochDay - retentionDays;
  const imgCutoff = nowMs - IMAGE_CACHE_TTL_MS;
  const historyDeleted = Number(
    sqlite.prepare('DELETE FROM local_price_history WHERE run_day < ?').run(cutoffDay).changes ?? 0,
  );
  const keysDeleted = Number(
    sqlite.prepare('DELETE FROM local_offer_keys WHERE last_seen_day < ?').run(cutoffDay).changes ?? 0,
  );
  const baselinesDeleted = Number(
    sqlite.prepare('DELETE FROM hotel_route_baseline WHERE updated_day < ?').run(todayEpochDay - 30).changes ?? 0,
  );
  const imagesDeleted = Number(
    sqlite.prepare('DELETE FROM local_holiday_images WHERE checked_at < ?').run(imgCutoff).changes ?? 0,
  );
  clearStagedRawOffers(sqlite);
  sqlite.exec('PRAGMA wal_checkpoint(TRUNCATE);');
  sqlite.exec('PRAGMA optimize;');
  return { historyDeleted, keysDeleted, baselinesDeleted, imagesDeleted };
}
