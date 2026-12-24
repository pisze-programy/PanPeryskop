import type { DatabaseSync } from 'node:sqlite';
import { KNOWN_ORIGIN_IATAS } from '../../../../config/holidays';

const VALID_GENERATION_RE = /^[A-Za-z0-9_-]+$/;
const META_V2_GEN_HISTORY_KEY = 'v2_gen_history';
const META_V2_LAST_OFFER_COUNT_KEY = 'v2_last_offer_count';
const META_V2_LAST_ORIGIN_COUNTS_KEY = 'v2_last_origin_counts';

function ensureHolidaysMetaTable(sqlite: DatabaseSync): void {
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS local_holidays_meta (
       key TEXT PRIMARY KEY,
       value TEXT NOT NULL,
       updated_at INTEGER NOT NULL
     );`,
  );
}

function readHolidaysMetaValue(sqlite: DatabaseSync, key: string): string | undefined {
  ensureHolidaysMetaTable(sqlite);
  const row = sqlite
    .prepare('SELECT value FROM local_holidays_meta WHERE key = ?')
    .get(key) as { value?: string } | undefined;
  return row?.value;
}

function saveHolidaysMetaValue(
  sqlite: DatabaseSync,
  key: string,
  value: string,
  nowMs: number,
): void {
  ensureHolidaysMetaTable(sqlite);
  sqlite
    .prepare(
      `INSERT INTO local_holidays_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    )
    .run(key, value, nowMs);
}

export function isValidGenerationId(value: string): boolean {
  return VALID_GENERATION_RE.test(value);
}

export function recordValidOriginCount(
  target: Map<string, number>,
  code: string,
  rawCount: unknown,
): void {
  if (!KNOWN_ORIGIN_IATAS.has(code)) return;
  const count = Number(rawCount);
  if (Number.isFinite(count) && count >= 0) {
    target.set(code, Math.floor(count));
  }
}

function extractValidGenerations(parsed: unknown): string[] {
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is string => typeof item === 'string' && isValidGenerationId(item),
  );
}

export function readStoredGenHistory(sqlite: DatabaseSync): string[] {
  const raw = readHolidaysMetaValue(sqlite, META_V2_GEN_HISTORY_KEY);
  if (!raw) return [];
  try {
    return extractValidGenerations(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

export function readStoredV2OfferCount(sqlite: DatabaseSync): number | null {
  const raw = readHolidaysMetaValue(sqlite, META_V2_LAST_OFFER_COUNT_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
}

function parseStoredOriginCountsObject(parsed: unknown): Map<string, number> | null {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const map = new Map<string, number>();
  Object.entries(parsed as Record<string, unknown>).forEach(([code, count]) =>
    recordValidOriginCount(map, code, count),
  );
  return map;
}

export function readStoredV2OriginCounts(sqlite: DatabaseSync): Map<string, number> | null {
  const raw = readHolidaysMetaValue(sqlite, META_V2_LAST_ORIGIN_COUNTS_KEY);
  if (!raw) return null;
  try {
    return parseStoredOriginCountsObject(JSON.parse(raw) as unknown);
  } catch {
    return null;
  }
}

export function persistV2PublishedBaseline(
  sqlite: DatabaseSync,
  keepGens: readonly string[],
  totalOffers: number,
  originCounts: ReadonlyMap<string, number>,
  nowMs: number,
): void {
  saveHolidaysMetaValue(sqlite, META_V2_GEN_HISTORY_KEY, JSON.stringify(keepGens), nowMs);
  saveHolidaysMetaValue(
    sqlite,
    META_V2_LAST_OFFER_COUNT_KEY,
    String(Math.floor(totalOffers)),
    nowMs,
  );
  const serializedOrigins = Object.fromEntries(originCounts.entries());
  saveHolidaysMetaValue(
    sqlite,
    META_V2_LAST_ORIGIN_COUNTS_KEY,
    JSON.stringify(serializedOrigins),
    nowMs,
  );
}
