import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Hono } from 'hono';
import { CITIES, type CityDef } from '../src/admin/cities';
import { COOKIE_NAME, createSession } from '../src/admin/auth';
import { registerEvents } from '../src/admin/dashboard/pages/events';
import { eventSourceBreakdown, eventStatusBreakdown } from '../src/admin/queries/events';
import { overviewData } from '../src/admin/queries/overview';
import { authenticate } from '../src/api/auth';
import { clearStoriesCache, clearTagCountsCache, storiesRoutes } from '../src/api/stories';
import { travelRoutes } from '../src/api/travel';
import { CONFIG } from '../src/config/index';
import { geoTileId } from '../src/core/models';
import { addDaysWarsaw, warsawMidnightMs } from '../src/seed/core/dates';
import { ProviderId, type SeedCandidate } from '../src/seed/core/types';
import { RESTAURANTS } from '../src/seed/manual/restaurants';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import {
  getLocalMeta,
  META_LAST_RECONCILE_PUSH_UTC_DAY,
  META_RECONCILE_DAILY_CAP,
  META_RECONCILE_PUSHED_TODAY,
  openLocalDb,
  recordReconcilePushCount,
  remainingDailyReconcileBudget,
  setLocalMeta,
} from '../src/seed/executors/vps/localDb';
import { resetResourceCheck, resourcesOk } from '../src/seed/executors/vps/runtime';
import { runModeWithHandle } from '../src/seed/executors/vps/seedJob';
import { VenueSession } from '../src/seed/venues/venueStore';
import { CITY_ENTRIES, clearCitiesCache } from '../src/travel/cities';

const BASE_DAY = '2026-12-01';
const HORIZON_DAYS = 366;
const TOTAL_EVENT_POSTS = 40_000;
const TOTAL_USERS = 29;
const TOTAL_LIVE_POSTS = 10;
const TOTAL_TRAVEL_EVENTS = 4_000;
const TOTAL_ROUTE_DAYS = 632;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const WARSAW_0430_MS = Date.parse('2026-12-01T03:30:00Z');
const WARSAW_1400_MS = Date.parse('2026-12-01T13:00:00Z');
const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');

const CITY_WEIGHTS: Record<string, number> = {
  warszawa: 4800,
  krakow: 3200,
  wroclaw: 2600,
  poznan: 2400,
  gdansk: 2200,
  katowice: 2100,
  lodz: 2000,
  szczecin: 1800,
  lublin: 1600,
  bydgoszcz: 1600,
  bialystok: 1500,
  gdynia: 1500,
  torun: 1500,
  rzeszow: 1500,
  kielce: 1450,
  olsztyn: 1450,
  sopot: 1400,
  'bielsko-biala': 1400,
  'zielona-gora': 1350,
  koszalin: 1350,
  czestochowa: 1300,
};

interface QueryMeterEntry {
  sql: string;
  planDetails: string[];
  postsScanned: number;
  usersScanned: number;
  returnedRows: number;
}

interface BoundPredicates {
  tiles: string[];
  eqDay: string | null;
  fromDay: string | null;
  toDay: string | null;
  fromMs: number | null;
  toMs: number | null;
  swLat: number | null;
  neLat: number | null;
}

interface MeteredDbHandle {
  db: D1Database;
  log: QueryMeterEntry[];
  reset: () => void;
  totalPostsScanned: () => number;
  totalUsersScanned: () => number;
  postsQueryCount: () => number;
}

interface QuotaContext {
  sqlite: DatabaseSync;
  meter: MeteredDbHandle;
  env: Env;
  setNow: (ms: number) => void;
}

function countQuestionMarks(text: string): number {
  return text.split('?').length - 1;
}

function argAtMatch(sql: string, match: RegExpExecArray | null, args: unknown[]): unknown {
  if (!match) return null;
  return args[countQuestionMarks(sql.slice(0, match.index))] ?? null;
}

function extractTileBinds(sql: string, args: unknown[]): string[] {
  const inMatch = /(?:\bp\.)?geo_tile\s+IN\s*\(([?,\s]+)\)/i.exec(sql);
  if (inMatch) {
    const start = countQuestionMarks(sql.slice(0, inMatch.index));
    const count = countQuestionMarks(inMatch[1]);
    return args.slice(start, start + count).map(String);
  }
  const eqMatch = /(?:\bp\.)?geo_tile\s*=\s*\?/i.exec(sql);
  if (!eqMatch) return [];
  const val = argAtMatch(sql, eqMatch, args);
  return val === null ? [] : [String(val)];
}

function extractLatBetween(sql: string, args: unknown[]): { swLat: number | null; neLat: number | null } {
  const match = /(?:\bp\.)?lat\s+BETWEEN\s+\?\s+AND\s+\?/i.exec(sql);
  if (!match) return { swLat: null, neLat: null };
  const start = countQuestionMarks(sql.slice(0, match.index));
  const sw = Number(args[start]);
  const ne = Number(args[start + 1]);
  if (!Number.isFinite(sw) || !Number.isFinite(ne)) return { swLat: null, neLat: null };
  return { swLat: sw, neLat: ne };
}

function asStringOrNull(val: unknown): string | null {
  return typeof val === 'string' ? val : null;
}

function asNumberOrNull(val: unknown): number | null {
  return typeof val === 'number' && Number.isFinite(val) ? val : null;
}

function extractBetweenDays(sql: string, args: unknown[]): { fromDay: string | null; toDay: string | null } {
  const match = /(?:\bp\.)?event_date\s+BETWEEN\s+\?\s+AND\s+\?/i.exec(sql);
  if (!match) return { fromDay: null, toDay: null };
  const start = countQuestionMarks(sql.slice(0, match.index));
  return { fromDay: asStringOrNull(args[start]), toDay: asStringOrNull(args[start + 1]) };
}

function extractBoundPredicates(sql: string, args: unknown[]): BoundPredicates {
  const lat = extractLatBetween(sql, args);
  const betweenDays = extractBetweenDays(sql, args);
  return {
    tiles: extractTileBinds(sql, args),
    eqDay: asStringOrNull(argAtMatch(sql, /(?:\bp\.)?event_date\s*=\s*\?/i.exec(sql), args)),
    fromDay: asStringOrNull(argAtMatch(sql, /(?:\bp\.)?event_date\s*>=\s*\?/i.exec(sql), args)) ?? betweenDays.fromDay,
    toDay: asStringOrNull(argAtMatch(sql, /(?:\bp\.)?event_date\s*<=\s*\?/i.exec(sql), args)) ?? betweenDays.toDay,
    fromMs: asNumberOrNull(argAtMatch(sql, /(?:\bp\.)?created_at\s*>=\s*\?/i.exec(sql), args)),
    toMs: asNumberOrNull(argAtMatch(sql, /(?:\bp\.)?created_at\s*<=\s*\?/i.exec(sql), args)),
    swLat: lat.swLat,
    neLat: lat.neLat,
  };
}

function queryScalarCount(sqlite: DatabaseSync, sql: string, binds: SQLInputValue[] = []): number {
  const row = sqlite.prepare(sql).get(...binds) as { n?: number } | undefined;
  return Number(row?.n ?? 0);
}

function countTileDayIndexEntries(sqlite: DatabaseSync, detail: string, preds: BoundPredicates): number {
  const clauses = ["status = 'approved'", "category = 'events'"];
  const binds: SQLInputValue[] = [];
  if (detail.includes('geo_tile=?') && preds.tiles.length > 0) {
    clauses.push(`geo_tile IN (${preds.tiles.map(() => '?').join(',')})`);
    binds.push(...preds.tiles);
  }
  if (detail.includes('event_date=?') && preds.eqDay !== null) {
    clauses.push('event_date = ?');
    binds.push(preds.eqDay);
  }
  if (detail.includes('event_date>?') && preds.fromDay !== null) {
    clauses.push('event_date >= ?');
    binds.push(preds.fromDay);
  }
  if (detail.includes('event_date<?') && preds.toDay !== null) {
    clauses.push('event_date <= ?');
    binds.push(preds.toDay);
  }
  if (detail.includes('lat>?') && detail.includes('lat<?') && preds.swLat !== null && preds.neLat !== null) {
    clauses.push('lat BETWEEN ? AND ?');
    binds.push(preds.swLat, preds.neLat);
  }
  return queryScalarCount(sqlite, `SELECT COUNT(*) AS n FROM posts WHERE ${clauses.join(' AND ')}`, binds);
}

function countLiveCreatedIndexEntries(sqlite: DatabaseSync, preds: BoundPredicates): number {
  const clauses = ["status = 'approved'", "category = 'live'"];
  const binds: SQLInputValue[] = [];
  if (preds.fromMs !== null) {
    clauses.push('created_at >= ?');
    binds.push(preds.fromMs);
  }
  if (preds.toMs !== null) {
    clauses.push('created_at <= ?');
    binds.push(preds.toMs);
  }
  return queryScalarCount(sqlite, `SELECT COUNT(*) AS n FROM posts WHERE ${clauses.join(' AND ')}`, binds);
}

function countCreatedIndexEntries(sqlite: DatabaseSync, preds: BoundPredicates): number {
  const clauses: string[] = [];
  const binds: SQLInputValue[] = [];
  if (preds.fromMs !== null) {
    clauses.push('created_at >= ?');
    binds.push(preds.fromMs);
  }
  if (preds.toMs !== null) {
    clauses.push('created_at <= ?');
    binds.push(preds.toMs);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return queryScalarCount(sqlite, `SELECT COUNT(*) AS n FROM posts ${where}`, binds);
}

function countFoodIndexEntries(sqlite: DatabaseSync, preds: BoundPredicates): number {
  if (preds.swLat !== null && preds.neLat !== null) {
    return queryScalarCount(
      sqlite,
      "SELECT COUNT(*) AS n FROM posts WHERE status = 'approved' AND category = 'food' AND lat BETWEEN ? AND ?",
      [preds.swLat, preds.neLat],
    );
  }
  return queryScalarCount(sqlite, "SELECT COUNT(*) AS n FROM posts WHERE status = 'approved' AND category = 'food'");
}

function countEventDateStatusIndexEntries(sqlite: DatabaseSync, detail: string, preds: BoundPredicates): number {
  const clauses: string[] = [];
  const binds: SQLInputValue[] = [];
  if (detail.includes('event_date=?') && preds.eqDay !== null) {
    clauses.push('event_date = ?');
    binds.push(preds.eqDay);
  }
  if (detail.includes('event_date>?') && preds.fromDay !== null) {
    clauses.push('event_date >= ?');
    binds.push(preds.fromDay);
  }
  if (detail.includes('event_date<?') && preds.toDay !== null) {
    clauses.push('event_date <= ?');
    binds.push(preds.toDay);
  }
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  return queryScalarCount(sqlite, `SELECT COUNT(*) AS n FROM posts ${where}`, binds);
}

function countRejectedIndexEntries(sqlite: DatabaseSync, preds: BoundPredicates): number {
  const clauses = ["status = 'rejected'"];
  const binds: SQLInputValue[] = [];
  if (preds.fromDay !== null) {
    clauses.push('event_date >= ?');
    binds.push(preds.fromDay);
  }
  return queryScalarCount(sqlite, `SELECT COUNT(*) AS n FROM posts WHERE ${clauses.join(' AND ')}`, binds);
}

function countPostsScanForPlanLine(
  sqlite: DatabaseSync,
  detail: string,
  preds: BoundPredicates,
  returnedRows: number,
): number {
  if (/^SCAN (?:p|posts)\b/.test(detail)) return queryScalarCount(sqlite, 'SELECT COUNT(*) AS n FROM posts');
  if (!/^SEARCH (?:p|posts)\b/.test(detail)) return 0;
  if (detail.includes('USING INTEGER PRIMARY KEY')) return Math.max(1, returnedRows);
  if (detail.includes('idx_posts_approved_events_tile_day')) {
    return countTileDayIndexEntries(sqlite, detail, preds);
  }
  if (detail.includes('idx_posts_approved_live_created')) {
    return countLiveCreatedIndexEntries(sqlite, preds);
  }
  if (detail.includes('idx_posts_approved_food_geo')) {
    return countFoodIndexEntries(sqlite, preds);
  }
  if (detail.includes('idx_posts_rejected')) {
    return countRejectedIndexEntries(sqlite, preds);
  }
  if (detail.includes('idx_posts_created')) {
    return countCreatedIndexEntries(sqlite, preds);
  }
  if (detail.includes('idx_posts_event_date_status')) {
    return countEventDateStatusIndexEntries(sqlite, detail, preds);
  }
  if (detail.includes('sqlite_autoindex_posts_1')) return returnedRows;
  return queryScalarCount(sqlite, 'SELECT COUNT(*) AS n FROM posts');
}

function countUsersScanForPlanLine(sqlite: DatabaseSync, detail: string, returnedRows: number): number {
  if (/^SCAN (?:u|users)\b/.test(detail)) return queryScalarCount(sqlite, 'SELECT COUNT(*) AS n FROM users');
  if (!/^SEARCH (?:u|users)\b/.test(detail)) return 0;
  if (detail.includes('idx_users_session_token')) return 1;
  return Math.max(1, returnedRows);
}

function measureSelectPlan(
  sqlite: DatabaseSync,
  sql: string,
  cleanArgs: SQLInputValue[],
  returnedRows: number,
): QueryMeterEntry {
  const planRows = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...cleanArgs) as Array<{ detail?: string }>;
  const planDetails = planRows.map((r) => String(r.detail ?? ''));
  const preds = extractBoundPredicates(sql, cleanArgs);
  let postsScanned = 0;
  let usersScanned = 0;
  for (const detail of planDetails) {
    postsScanned += countPostsScanForPlanLine(sqlite, detail, preds, returnedRows);
    usersScanned += countUsersScanForPlanLine(sqlite, detail, returnedRows);
  }
  return { sql, planDetails, postsScanned, usersScanned, returnedRows };
}

async function execMeteredBatch(
  stmts: Array<{ _isSelect?: boolean; all: () => Promise<unknown>; run: () => Promise<unknown> }>,
): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const stmt of stmts) out.push(stmt._isSelect ? await stmt.all() : await stmt.run());
  return out;
}

function createMeteredSqliteD1(sqlite: DatabaseSync): MeteredDbHandle {
  const log: QueryMeterEntry[] = [];
  const wrap = (ps: ReturnType<DatabaseSync['prepare']>, sql: string, isSelect: boolean, args: unknown[]) => {
    const clean = args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    return {
      _isSelect: isSelect,
      run: async () => {
        const res = ps.run(...clean);
        return { success: true, meta: { changes: Number(res.changes) }, results: [] };
      },
      first: async () => {
        const row = ps.get(...clean) as Record<string, unknown> | undefined;
        if (isSelect) log.push(measureSelectPlan(sqlite, sql, clean, row ? 1 : 0));
        return row ? { ...row } : null;
      },
      all: async () => {
        const rows = ps.all(...clean) as Record<string, unknown>[];
        if (isSelect) log.push(measureSelectPlan(sqlite, sql, clean, rows.length));
        return { success: true, results: rows.map((r) => ({ ...r })) };
      },
    };
  };
  const db = {
    prepare(sql: string) {
      const ps = sqlite.prepare(sql);
      const isSelect = /^\s*(SELECT|WITH)/i.test(sql);
      return {
        bind: (...args: unknown[]) => wrap(ps, sql, isSelect, args),
        run: () => wrap(ps, sql, isSelect, []).run(),
        first: () => wrap(ps, sql, isSelect, []).first(),
        all: () => wrap(ps, sql, isSelect, []).all(),
      };
    },
    async batch(stmts: Array<{ _isSelect?: boolean; all: () => Promise<unknown>; run: () => Promise<unknown> }>) {
      sqlite.exec('BEGIN');
      try {
        const out = await execMeteredBatch(stmts);
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    withSession() {
      return db;
    },
  } as unknown as D1Database;
  return {
    db,
    log,
    reset: () => {
      log.length = 0;
    },
    totalPostsScanned: () => log.reduce((sum, entry) => sum + entry.postsScanned, 0),
    totalUsersScanned: () => log.reduce((sum, entry) => sum + entry.usersScanned, 0),
    postsQueryCount: () => log.filter((entry) => /\bFROM\s+posts\b|\bJOIN\s+posts\b/i.test(entry.sql)).length,
  };
}

function applyAllMigrations(sqlite: DatabaseSync): void {
  const files = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
  }
}

function seedUsers(sqlite: DatabaseSync): void {
  const ins = sqlite.prepare(
    'INSERT INTO users (id, device_id, session_token, role, username, auth_provider, created_at, last_seen) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
  );
  for (let i = 0; i < TOTAL_USERS; i++) {
    ins.run(
      `u${i}`,
      `dev-user-${String(i).padStart(2, '0')}`,
      `tok-${i}`,
      'user',
      `User ${i}`,
      'device',
      WARSAW_0430_MS - DAY_MS,
      WARSAW_1400_MS,
    );
  }
}

function buildDayLookup(): { days: string[]; createdAtByDay: number[] } {
  const days: string[] = [];
  const createdAtByDay: number[] = [];
  for (let offset = 0; offset < HORIZON_DAYS; offset++) {
    const day = addDaysWarsaw(BASE_DAY, offset);
    days.push(day);
    createdAtByDay.push(warsawMidnightMs(day) + 6 * HOUR_MS);
  }
  return { days, createdAtByDay };
}

function tagsForSeededEvent(cityId: string, index: number): string {
  if (cityId === 'lublin' && index % 29 === 0) return '["komedia"]';
  const tags = ['["muzyka"]', '["teatr"]', '["filmy"]', '["meetup"]', '["inne"]'];
  return tags[index % tags.length];
}

function coordsForSeededEvent(city: CityDef, index: number): { lat: number; lng: number } {
  // Spread across both sides of city center so multi-tile cities populate adjacent tiles.
  const latOffset = (((index * 7) % 19) - 9) * 0.014;
  const lngOffset = (((index * 11) % 19) - 9) * 0.016;
  return { lat: city.lat + latOffset, lng: city.lng + lngOffset };
}

function insertCityEvents(
  ins: ReturnType<DatabaseSync['prepare']>,
  city: CityDef,
  count: number,
  days: string[],
  createdAtByDay: number[],
  seqStart: number,
): number {
  let seq = seqStart;
  for (let i = 0; i < count; i++) {
    const dayIdx = i % HORIZON_DAYS;
    const day = days[dayIdx];
    const { lat, lng } = coordsForSeededEvent(city, i);
    const id = `ev_${String(seq).padStart(5, '0')}`;
    ins.run(
      id,
      `u${seq % TOTAL_USERS}`,
      lat,
      lng,
      geoTileId(lat, lng),
      `Event ${seq}: 19:00, Sala ${city.name}`,
      createdAtByDay[dayIdx],
      `going-${city.id}-${i}`,
      day,
      '["19:00"]',
      tagsForSeededEvent(city.id, i),
    );
    seq += 1;
  }
  return seq;
}

function seedFortyThousandEvents(sqlite: DatabaseSync): void {
  const { days, createdAtByDay } = buildDayLookup();
  const ins = sqlite.prepare(
    `INSERT INTO posts
       (id, user_id, type, lat, lng, geo_tile, description, status, created_at, is_sponsored, category, external_id, event_date, showtimes, tags)
     VALUES (?, ?, 'photo', ?, ?, ?, ?, 'approved', ?, 1, 'events', ?, ?, ?, ?)`,
  );
  let seq = 0;
  for (const city of CITIES) {
    seq = insertCityEvents(ins, city, CITY_WEIGHTS[city.id] ?? 0, days, createdAtByDay, seq);
  }
  assert.equal(seq, TOTAL_EVENT_POSTS);
}

function seedMichelinFoodPosts(sqlite: DatabaseSync): void {
  const ins = sqlite.prepare(
    `INSERT INTO posts
       (id, user_id, type, lat, lng, geo_tile, description, status, created_at, is_sponsored, category, external_id, event_date, tags, distinction)
     VALUES (?, 'u0', 'photo', ?, ?, ?, ?, 'approved', ?, 0, 'food', ?, NULL, '["restauracje"]', ?)`,
  );
  for (const r of RESTAURANTS) {
    ins.run(
      `food_${r.id}`,
      r.lat,
      r.lng,
      geoTileId(r.lat, r.lng),
      `${r.name} — ${r.cuisine} · ${r.address}`,
      WARSAW_0430_MS - 30 * DAY_MS,
      `restaurant-${r.id}`,
      r.award,
    );
  }
}

function seedLiveUserPosts(sqlite: DatabaseSync): void {
  const ins = sqlite.prepare(
    `INSERT INTO posts
       (id, user_id, type, lat, lng, geo_tile, description, status, created_at, is_sponsored, category, event_date)
     VALUES (?, ?, 'photo', ?, ?, ?, ?, 'approved', ?, 0, 'live', NULL)`,
  );
  const liveBaseMs = WARSAW_0430_MS - 2 * HOUR_MS;
  for (let i = 0; i < TOTAL_LIVE_POSTS; i++) {
    const city = CITIES[i % 5];
    const lat = city.lat + (i % 3) * 0.01;
    const lng = city.lng + (i % 3) * 0.01;
    ins.run(`live_${i}`, `u${(i + 1) % TOTAL_USERS}`, lat, lng, geoTileId(lat, lng), `Live ${i}`, liveBaseMs + i * 60_000);
  }
}

function seedTravelData(sqlite: DatabaseSync): void {
  const insCity = sqlite.prepare(
    `INSERT INTO travel_cities
       (id, name, name_pl, country, country_code, lat, lng, band_rank, cost_usd, population, airports, image_url, image_large_url, nearby, next, similar, facts, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insSeason = sqlite.prepare(
    'INSERT INTO city_season (city_id, month, nights, idx, temp_c, precip_mm, sun, weather) VALUES (?, 12, 1000, 1.0, 10.0, 40.0, 5.0, 0)',
  );
  for (const c of CITY_ENTRIES) {
    insCity.run(
      c.id, c.name, c.namePl, c.country, c.countryCode, c.lat, c.lng, c.bandRank, c.costUsd, c.population,
      JSON.stringify(c.airports), c.imageUrl, c.imageLargeUrl, JSON.stringify(c.nearby), JSON.stringify(c.next),
      JSON.stringify(c.similar), JSON.stringify(c.facts), WARSAW_1400_MS,
    );
    insSeason.run(c.id);
  }

  const insRoute = sqlite.prepare(
    `INSERT INTO route_days (origin, dest, carrier, horizon_start, horizon_days, mask, fetched_at)
     VALUES (?, ?, ?, ?, 90, ?, ?)`,
  );
  const mask90 = '1'.repeat(90);
  const horizonStart = Math.floor(Date.parse('2026-12-01T00:00:00Z') / DAY_MS);
  const origins = ['WAW', 'WMI', 'KRK', 'GDN', 'WRO', 'POZ', 'KTW', 'LUZ'];
  for (let i = 0; i < TOTAL_ROUTE_DAYS; i++) {
    const origin = origins[i % origins.length];
    const dest = `D${String(Math.floor(i / origins.length)).padStart(2, '0')}`;
    const carrier = i % 2 === 0 ? 'FR' : 'W6';
    insRoute.run(origin, dest, carrier, horizonStart, mask90, WARSAW_1400_MS);
  }

  const insTravel = sqlite.prepare(
    `INSERT INTO travel_events
       (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'https://example.com', '{}', ?, ?)`,
  );
  const startBase = Date.parse('2026-12-01T12:00:00Z');
  for (let i = 0; i < TOTAL_TRAVEL_EVENTS; i++) {
    const c = CITY_ENTRIES[i % CITY_ENTRIES.length];
    const tag = i % 2 === 0 ? 'pilka-nozna' : 'biegi';
    insTravel.run(
      i % 2 === 0 ? 'espn' : 'worldsmarathons',
      `te-${i}`,
      `Travel Event ${i}`,
      c.lat,
      c.lng,
      c.name,
      c.country,
      startBase + (i % 90) * DAY_MS,
      tag,
      WARSAW_1400_MS,
      WARSAW_1400_MS,
    );
  }
}

function buildFortyThousandRowFixture(): DatabaseSync {
  const sqlite = new DatabaseSync(':memory:');
  applyAllMigrations(sqlite);
  sqlite.exec('BEGIN');
  try {
    seedUsers(sqlite);
    seedFortyThousandEvents(sqlite);
    seedMichelinFoodPosts(sqlite);
    seedLiveUserPosts(sqlite);
    seedTravelData(sqlite);
    sqlite.exec('COMMIT');
  } catch (err) {
    sqlite.exec('ROLLBACK');
    sqlite.close();
    throw err;
  }
  const stat1 = sqlite.prepare("SELECT 1 FROM sqlite_master WHERE name = 'sqlite_stat1'").get();
  assert.equal(stat1, undefined, 'fixture must not run ANALYZE');
  return sqlite;
}

async function withMockedClock<T>(initialMs: number, fn: (setNow: (ms: number) => void) => Promise<T>): Promise<T> {
  const realNow = Date.now;
  let currentMs = initialMs;
  Date.now = () => currentMs;
  try {
    return await fn((ms) => {
      currentMs = ms;
    });
  } finally {
    Date.now = realNow;
  }
}

function assertPlanUsesIndex(entries: QueryMeterEntry[], tableNeedle: RegExp, expectedIndex: string): void {
  const matching = entries.filter((e) => tableNeedle.test(e.sql));
  assert.ok(matching.length > 0, `expected query matching ${tableNeedle}`);
  const plans = matching.flatMap((e) => e.planDetails);
  assert.ok(plans.some((line) => line.includes(expectedIndex)), `expected ${expectedIndex} in plans:\n${plans.join('\n')}`);
  assert.equal(plans.some((line) => /^SCAN (?:p|posts|u|users)\b/.test(line)), false, `unexpected table scan:\n${plans.join('\n')}`);
}

const WAW_SQ1 = 'sw_lat=52.00&sw_lng=20.75&ne_lat=52.45&ne_lng=21.20';
const WAW_SQ2 = 'sw_lat=52.00&sw_lng=21.20&ne_lat=52.45&ne_lng=21.65';

async function verifyEarlyMorningLiveMap(ctx: QuotaContext): Promise<{ scanned: number; eventIds: string[] }> {
  clearStoriesCache();
  ctx.meter.reset();
  const res = await storiesRoutes.request(`/?${WAW_SQ1}`, {}, ctx.env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { stories: Array<{ id: string; category: string }> };
  const events = body.stories.filter((s) => s.category === 'events');
  const live = body.stories.filter((s) => s.category === 'live');
  const food = body.stories.filter((s) => s.category === 'food');
  assert.ok(events.length > 0, '04:30 Warsaw live map must return today events');
  assert.ok(live.length > 0, '04:30 Warsaw live map must return live posts');
  assert.ok(food.length > 0, '04:30 Warsaw live map must return Michelin food');
  assertPlanUsesIndex(ctx.meter.log, /category = 'events'/, 'idx_posts_approved_events_tile_day');
  assertPlanUsesIndex(ctx.meter.log, /category = 'live'/, 'idx_posts_approved_live_created');
  const scanned = ctx.meter.totalPostsScanned();
  assert.ok(scanned < 500, `04:30 live map scanned ${scanned} entries`);
  return { scanned, eventIds: events.map((e) => e.id) };
}

async function verifyAfternoonAuthedPollCache(
  ctx: QuotaContext,
  watchedId: string,
  dislikedId: string,
): Promise<number> {
  ctx.sqlite.prepare('INSERT INTO views (user_id, post_id, created_at) VALUES (?, ?, ?)').run('u1', watchedId, WARSAW_1400_MS);
  ctx.sqlite.prepare('INSERT INTO dislikes (user_id, post_id, created_at) VALUES (?, ?, ?)').run('u1', dislikedId, WARSAW_1400_MS);

  ctx.setNow(WARSAW_1400_MS);
  clearStoriesCache();
  ctx.meter.reset();
  const cold = await storiesRoutes.request(`/?${WAW_SQ1}`, { headers: { Authorization: 'Bearer tok-1' } }, ctx.env);
  assert.equal(cold.status, 200);
  assert.equal(cold.headers.get('Vary'), 'Authorization');
  assert.equal(cold.headers.get('Cache-Control'), null);
  const coldBody = (await cold.json()) as { stories: Array<{ id: string; watched: boolean; disliked: boolean }> };
  assert.equal(coldBody.stories.find((s) => s.id === watchedId)?.watched, true);
  assert.equal(coldBody.stories.find((s) => s.id === dislikedId)?.disliked, true);
  const coldScanned = ctx.meter.totalPostsScanned();
  assert.ok(coldScanned < 500, `14:00 cold authed live map scanned ${coldScanned} entries`);
  assertPlanUsesIndex(ctx.meter.log, /FROM users WHERE session_token/, 'idx_users_session_token');
  assert.equal(ctx.meter.log.find((e) => e.sql.includes('session_token'))?.usersScanned, 1);

  ctx.setNow(WARSAW_1400_MS + 20_000);
  ctx.meter.reset();
  const warm = await storiesRoutes.request(`/?${WAW_SQ1}`, { headers: { Authorization: 'Bearer tok-1' } }, ctx.env);
  assert.equal(warm.status, 200);
  const warmBody = (await warm.json()) as { stories: Array<{ id: string; watched: boolean; disliked: boolean }> };
  assert.equal(warmBody.stories.find((s) => s.id === watchedId)?.watched, true);
  assert.equal(warmBody.stories.find((s) => s.id === dislikedId)?.disliked, true);
  assert.equal(ctx.meter.postsQueryCount(), 0);
  assert.equal(ctx.meter.totalPostsScanned(), 0);

  ctx.meter.reset();
  const other = await storiesRoutes.request(`/?${WAW_SQ1}`, { headers: { Authorization: 'Bearer tok-2' } }, ctx.env);
  assert.equal(other.status, 200);
  const otherBody = (await other.json()) as { stories: Array<{ id: string; watched: boolean; disliked: boolean }> };
  assert.equal(otherBody.stories.find((s) => s.id === watchedId)?.watched, false);
  assert.equal(otherBody.stories.find((s) => s.id === dislikedId)?.disliked, false);
  assert.equal(ctx.meter.totalPostsScanned(), 0);
  return coldScanned;
}

async function measureCityAggregate(
  ctx: QuotaContext,
  path: string,
  tableNeedle: RegExp,
  maxScanned: number,
): Promise<number> {
  ctx.meter.reset();
  const res = await storiesRoutes.request(path, {}, ctx.env);
  assert.equal(res.status, 200);
  assertPlanUsesIndex(ctx.meter.log, tableNeedle, 'USING COVERING INDEX idx_posts_approved_events_tile_day');
  const scanned = ctx.meter.totalPostsScanned();
  assert.ok(scanned > 0 && scanned < maxScanned, `${path} scanned ${scanned} (>= ${maxScanned})`);
  return scanned;
}

async function verifyCalendarAndTagCounts(ctx: QuotaContext, endDay: string): Promise<{
  calLublin: number;
  calWarsaw: number;
  tcLublin: number;
  tcWarsaw: number;
}> {
  clearTagCountsCache();
  const calLublin = await measureCityAggregate(ctx, `/calendar?city=lublin&from=${BASE_DAY}&to=${endDay}`, /FROM posts/, 2_500);
  const calWarsaw = await measureCityAggregate(ctx, `/calendar?city=warszawa&from=${BASE_DAY}&to=${endDay}`, /FROM posts/, 6_000);
  const tcLublin = await measureCityAggregate(ctx, `/tag-counts?city=lublin&from=${BASE_DAY}&to=${endDay}`, /category = 'events'/, 2_500);
  const tcWarsaw = await measureCityAggregate(ctx, `/tag-counts?city=warszawa&from=${BASE_DAY}&to=${endDay}`, /category = 'events'/, 6_000);
  return { calLublin, calWarsaw, tcLublin, tcWarsaw };
}

async function fetchOneSparsePage(
  ctx: QuotaContext,
  endDay: string,
  cursor: string | null,
): Promise<{ ids: string[]; nextCursor: string | null; hasMore: boolean; scanned: number }> {
  ctx.meter.reset();
  const suffix = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
  const res = await storiesRoutes.request(`/?city=lublin&from=${BASE_DAY}&to=${endDay}&tags=komedia&limit=40${suffix}`, {}, ctx.env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { stories: Array<{ id: string }>; next_cursor: string | null; has_more: boolean };
  assertPlanUsesIndex(ctx.meter.log, /SELECT p\.id, p\.event_date/, 'USING COVERING INDEX idx_posts_approved_events_tile_day');
  const tempBTree = ctx.meter.log
    .filter((entry) => entry.sql.includes('FROM posts'))
    .some((entry) => entry.planDetails.some((d) => d.includes('USE TEMP B-TREE')));
  assert.equal(tempBTree, false, 'per-tile range query must avoid USE TEMP B-TREE');
  const scanned = ctx.meter.totalPostsScanned();
  assert.ok(scanned < 2_500, `sparse Lublin page scanned ${scanned}`);
  return { ids: body.stories.map((s) => s.id), nextCursor: body.next_cursor, hasMore: body.has_more, scanned };
}

async function verifyWarsawMultiTileRange(ctx: QuotaContext, endDay: string): Promise<void> {
  clearStoriesCache();
  ctx.meter.reset();
  const res = await storiesRoutes.request(`/?city=warszawa&from=${BASE_DAY}&to=${endDay}&limit=40`, {}, ctx.env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { stories: Array<{ id: string }>; next_cursor: string | null; has_more: boolean };
  assert.equal(body.stories.length, 40);
  assert.equal(body.has_more, true);
  assert.ok(body.next_cursor);
  assertPlanUsesIndex(ctx.meter.log, /SELECT p\.id, p\.event_date/, 'USING COVERING INDEX idx_posts_approved_events_tile_day');
  const hasTempBTree = ctx.meter.log
    .filter((entry) => entry.sql.includes('FROM posts'))
    .some((entry) => entry.planDetails.some((d) => d.includes('USE TEMP B-TREE')));
  assert.equal(hasTempBTree, false, 'Warsaw multi-tile range must not use TEMP B-TREE');
}

async function verifySparseLublinPagination(ctx: QuotaContext, endDay: string): Promise<number> {
  clearStoriesCache();
  const expected = ctx.sqlite
    .prepare(
      `SELECT id FROM posts
       WHERE status = 'approved' AND category = 'events'
         AND lat BETWEEN 51.0465 AND 51.4465 AND lng BETWEEN 22.3684 AND 22.7684
         AND tags LIKE '%"komedia"%'
         AND event_date >= ? AND event_date <= ?
       ORDER BY event_date ASC, id ASC`,
    )
    .all(BASE_DAY, endDay) as Array<{ id: string }>;
  assert.ok(expected.length > 40, `expected > 40 Lublin komedia events, got ${expected.length}`);

  const collected: string[] = [];
  let cursor: string | null = null;
  let pages = 0;
  let maxPageScan = 0;
  let hasMore = true;
  while (hasMore) {
    const page = await fetchOneSparsePage(ctx, endDay, cursor);
    collected.push(...page.ids);
    maxPageScan = Math.max(maxPageScan, page.scanned);
    cursor = page.nextCursor;
    hasMore = page.hasMore && cursor !== null;
    pages += 1;
    assert.ok(pages <= 5, 'pagination loop did not terminate');
  }
  assert.ok(pages >= 2);
  assert.equal(new Set(collected).size, collected.length);
  assert.deepEqual(collected, expected.map((r) => r.id));
  return maxPageScan;
}

async function verifySessionTokenAuth(ctx: QuotaContext): Promise<void> {
  ctx.meter.reset();
  const user = await authenticate({
    env: ctx.env,
    req: { header: (name: string) => (name === 'Authorization' ? 'Bearer tok-15' : undefined) },
  });
  assert.equal(user?.id, 'u15');
  assertPlanUsesIndex(ctx.meter.log, /FROM users WHERE session_token/, 'idx_users_session_token');
  assert.equal(ctx.meter.totalUsersScanned(), 1);
}

async function verifyAdminBoundedScans(ctx: QuotaContext): Promise<{ overviewScanned: number; eventsPageScanned: number }> {
  ctx.meter.reset();
  await overviewData(ctx.env, 5);
  const overviewScanned = ctx.meter.totalPostsScanned();
  assert.ok(overviewScanned < 10_000, `admin overview scanned ${overviewScanned}`);

  ctx.meter.reset();
  await eventStatusBreakdown(ctx.meter.db);
  await eventSourceBreakdown(ctx.meter.db);
  assert.ok(ctx.meter.totalPostsScanned() < 10_000);

  const adminApp = new Hono<{ Bindings: Env }>();
  registerEvents(adminApp);
  const cookie = await createSession(ctx.env);
  ctx.meter.reset();
  const res = await adminApp.request('http://test/events', { headers: { Cookie: `${COOKIE_NAME}=${cookie}` } }, ctx.env);
  assert.equal(res.status, 200);
  const eventsPageScanned = ctx.meter.totalPostsScanned();
  assert.ok(eventsPageScanned < 25_000, `/admin/events scanned ${eventsPageScanned}`);
  return { overviewScanned, eventsPageScanned };
}

async function runOldIosPolls(ctx: QuotaContext, headers: Record<string, string>): Promise<void> {
  for (let poll = 1; poll <= 6; poll++) {
    ctx.setNow(WARSAW_1400_MS + poll * 20_000);
    assert.equal((await storiesRoutes.request(`/?${WAW_SQ1}`, { headers }, ctx.env)).status, 200);
    assert.equal((await storiesRoutes.request(`/?${WAW_SQ2}`, { headers }, ctx.env)).status, 200);
  }
}

async function runOldIosEightDayFetch(ctx: QuotaContext, headers: Record<string, string>): Promise<void> {
  for (let d = 0; d < 8; d++) {
    const day = addDaysWarsaw(BASE_DAY, d);
    const res = await storiesRoutes.request(`/?city=warszawa&day=${day}&limit=1000`, { headers }, ctx.env);
    assert.equal(res.status, 200);
  }
}

async function runOldIosTravelWaves(ctx: QuotaContext, headers: Record<string, string>): Promise<void> {
  for (let wave = 0; wave < 13; wave++) {
    const wFrom = addDaysWarsaw(BASE_DAY, wave * 7);
    const wTo = addDaysWarsaw(BASE_DAY, wave * 7 + 6);
    const res = await travelRoutes.request(`/events?from=${wFrom}&to=${wTo}`, { headers }, ctx.env);
    assert.equal(res.status, 200);
  }
}

async function verifyOldIosTwoMinSession(ctx: QuotaContext): Promise<number> {
  clearTagCountsCache();
  clearCitiesCache();
  ctx.setNow(WARSAW_1400_MS);
  ctx.meter.reset();
  const headers = { Authorization: 'Bearer tok-1' };

  assert.equal((await storiesRoutes.request(`/?${WAW_SQ1}`, { headers }, ctx.env)).status, 200);
  assert.equal((await storiesRoutes.request(`/?${WAW_SQ2}`, { headers }, ctx.env)).status, 200);
  assert.equal((await storiesRoutes.request('/tags', { headers }, ctx.env)).status, 200);
  assert.equal((await storiesRoutes.request(`/tag-counts?city=warszawa&day=${BASE_DAY}`, { headers }, ctx.env)).status, 200);

  await runOldIosPolls(ctx, headers);
  await runOldIosEightDayFetch(ctx, headers);
  assert.equal((await travelRoutes.request(`/cities?origins=WAW,WMI&day=${BASE_DAY}`, { headers }, ctx.env)).status, 200);
  await runOldIosTravelWaves(ctx, headers);

  const sessionPostsScanned = ctx.meter.totalPostsScanned();
  assert.ok(sessionPostsScanned < 3_500, `Old-iOS v1.3.5 2-min session scanned ${sessionPostsScanned}`);
  assert.equal(ctx.meter.log.some((e) => e.planDetails.some((line) => /^SCAN (?:p|posts|u|users)\b/.test(line))), false);
  return sessionPostsScanned;
}

async function verifyZoomedOutFoodPreservation(ctx: QuotaContext): Promise<number> {
  clearStoriesCache();
  ctx.meter.reset();
  const futureDay = addDaysWarsaw(BASE_DAY, 5);
  const res = await storiesRoutes.request(
    `/?sw_lat=49&sw_lng=14&ne_lat=55&ne_lng=24&day=${futureDay}&limit=1000`,
    {},
    ctx.env,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { stories: Array<{ category: string }> };
  assert.equal(body.stories.filter((s) => s.category === 'food').length, RESTAURANTS.length);
  assert.ok(body.stories.length <= 150);
  assertPlanUsesIndex(ctx.meter.log, /category = 'food'/, 'idx_posts_approved_food_geo');
  const scanned = ctx.meter.totalPostsScanned();
  assert.ok(scanned < 500, `zoomed-out map scanned ${scanned} entries`);
  return scanned;
}

test('40k-row D1 quota budget: live map (04:30 & 14:00), calendar, tag-counts, sparse range pagination, auth, admin, and old-iOS v1.3.5 2-min session', async () => {
  clearTagCountsCache();
  clearCitiesCache();
  const sqlite = buildFortyThousandRowFixture();
  const meter = createMeteredSqliteD1(sqlite);
  const env = { DB: meter.db, ADMIN_COOKIE_SECRET: 'quota-sec' } as unknown as Env;

  try {
    await withMockedClock(WARSAW_0430_MS, async (setNow) => {
      const ctx: QuotaContext = { sqlite, meter, env, setNow };
      const endDay = addDaysWarsaw(BASE_DAY, 365);
      const early = await verifyEarlyMorningLiveMap(ctx);
      const zoomedOutScanned = await verifyZoomedOutFoodPreservation(ctx);
      const coldAfternoon = await verifyAfternoonAuthedPollCache(ctx, early.eventIds[0], early.eventIds[1] ?? early.eventIds[0]);
      const agg = await verifyCalendarAndTagCounts(ctx, endDay);
      const sparseMax = await verifySparseLublinPagination(ctx, endDay);
      await verifyWarsawMultiTileRange(ctx, endDay);
      await verifySessionTokenAuth(ctx);
      const admin = await verifyAdminBoundedScans(ctx);
      const sessionPosts = await verifyOldIosTwoMinSession(ctx);

      console.log(
        `[d1-quota-40k] 04:30=${early.scanned} | zoomed-out=${zoomedOutScanned} | 14:00-cold=${coldAfternoon} | 14:00-warm=0 | ` +
          `cal(lublin=${agg.calLublin},waw=${agg.calWarsaw}) | tc(lublin=${agg.tcLublin},waw=${agg.tcWarsaw}) | ` +
          `sparse-lublin=${sparseMax} | admin(overview=${admin.overviewScanned},events=${admin.eventsPageScanned}) | ` +
          `old-ios-2min-posts=${sessionPosts}`,
      );
    });
  } finally {
    clearTagCountsCache();
    clearCitiesCache();
    sqlite.close();
  }
});

function makeTicketmasterCandidate(day: string, idx: number): SeedCandidate {
  return {
    source: ProviderId.TICKETMASTER,
    externalId: `tm-guard-${String(idx).padStart(3, '0')}`,
    title: `BandGuard${idx} Live`,
    startMs: warsawMidnightMs(day) + 20 * HOUR_MS,
    lat: 52.23,
    lng: 21.01,
    city: 'Warszawa',
    venue: `HallGuard${idx}`,
    link: `https://ticketmaster.pl/guard/${idx}`,
    mediaUrl: `https://img.example.com/g-${idx}.jpg`,
    thumbUrl: null,
    times: ['20:00'],
  };
}

async function stageGuardCandidates(
  handle: ReturnType<typeof openLocalDb>,
  startDay: string,
  dayCount: number,
  perDay: number,
): Promise<void> {
  const venueSession = new VenueSession(handle.d1);
  for (let d = 0; d < dayCount; d++) {
    const day = addDaysWarsaw(startDay, d);
    const list = Array.from({ length: perDay }, (_, j) => makeTicketmasterCandidate(day, d * perDay + j));
    await writeRawRows(
      handle.d1,
      { day, batchId: 'b-guard', unitId: `u-${d}`, provider: ProviderId.TICKETMASTER, candidates: list },
      50,
      venueSession,
    );
  }
}

test('reconcile double-push guard enforces per-UTC-day ceiling across manual bootstrap + same-day cron', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-double-push-'));
  const prevFetch = globalThis.fetch;
  let pushedTotal = 0;
  let upsertCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/upsert')) {
      upsertCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { posts?: unknown[] };
      const count = body.posts?.length ?? 0;
      pushedTotal += count;
      return new Response(JSON.stringify({ ok: true, inserted: count, updated: 0, rejected: 0 }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/report')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  try {
    await stageGuardCandidates(handle, '2026-12-05', 6, 10);
    const baseOpts = {
      mode: 'reconcile' as const,
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: '',
      stateDir,
      providerFilter: null,
      maxPush: 25,
    };

    await runModeWithHandle(handle, { ...baseOpts, force: true, today: '2026-12-01', utcDay: '2026-12-01' });
    assert.equal(pushedTotal, 25);
    assert.equal(getLocalMeta(handle.sqlite, META_LAST_RECONCILE_PUSH_UTC_DAY), '2026-12-01');
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_PUSHED_TODAY), '25');
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_DAILY_CAP), '25');

    const callsAfterDay0Manual = upsertCalls;
    await runModeWithHandle(handle, { ...baseOpts, force: false, today: '2026-12-01', utcDay: '2026-12-01' });
    assert.equal(pushedTotal, 25);
    assert.equal(upsertCalls, callsAfterDay0Manual);

    await runModeWithHandle(handle, {
      ...baseOpts,
      force: false,
      maxPush: CONFIG.seed.defaultMaxPush,
      today: '2026-12-01',
      utcDay: '2026-12-01',
    });
    assert.equal(pushedTotal, 25);
    assert.equal(upsertCalls, callsAfterDay0Manual);

    await runModeWithHandle(handle, { ...baseOpts, force: false, today: '2026-12-02', utcDay: '2026-12-02' });
    assert.equal(pushedTotal, 50);
    assert.equal(getLocalMeta(handle.sqlite, META_LAST_RECONCILE_PUSH_UTC_DAY), '2026-12-02');
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_PUSHED_TODAY), '25');
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_DAILY_CAP), '25');

    await runModeWithHandle(handle, {
      ...baseOpts,
      force: true,
      ignoreDailyCap: true,
      today: '2026-12-02',
      utcDay: '2026-12-02',
    });
    assert.equal(pushedTotal, 60);
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_PUSHED_TODAY), '35');
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

interface MockSeedWorkerState {
  remoteLastSeedDay: string | null;
  upsertCalls: number;
  pushedTotal: number;
  reports: Array<{ markCadenceDay?: string }>;
}

function handleMockSeedReport(workerState: MockSeedWorkerState, init?: RequestInit): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as { markCadenceDay?: string };
  workerState.reports.push(body);
  if (body.markCadenceDay) workerState.remoteLastSeedDay = body.markCadenceDay;
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}

function createMockSeedWorkerFetch(workerState: MockSeedWorkerState): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/admin/seed/cadence')) {
      return new Response(JSON.stringify({ lastSeedDay: workerState.remoteLastSeedDay }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/upsert')) {
      workerState.upsertCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { posts?: unknown[] };
      const count = body.posts?.length ?? 0;
      workerState.pushedTotal += count;
      return new Response(JSON.stringify({ ok: true, inserted: count, updated: 0, rejected: 0 }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/report')) return handleMockSeedReport(workerState, init);
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
}

test('persisted reconcile_daily_cap blocks same-day default cron and resets on next UTC day', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-daily-cap-'));
  const prevFetch = globalThis.fetch;
  const workerState: MockSeedWorkerState = {
    remoteLastSeedDay: null,
    upsertCalls: 0,
    pushedTotal: 0,
    reports: [],
  };
  globalThis.fetch = createMockSeedWorkerFetch(workerState);

  try {
    await stageGuardCandidates(handle, '2026-12-05', 6, 10);
    const baseOpts = {
      mode: 'reconcile' as const,
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: 'adm-sec',
      stateDir,
      providerFilter: null,
    };

    await runModeWithHandle(handle, {
      ...baseOpts,
      force: true,
      maxPush: 20,
      today: '2026-12-01',
      utcDay: '2026-12-01',
    });
    assert.equal(workerState.pushedTotal, 20);
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_DAILY_CAP), '20');
    assert.equal(remainingDailyReconcileBudget(handle, CONFIG.seed.defaultMaxPush, '2026-12-01'), 0);

    await runModeWithHandle(handle, {
      ...baseOpts,
      force: false,
      maxPush: 20,
      today: '2026-12-01',
      utcDay: '2026-12-01',
    });
    assert.equal(workerState.pushedTotal, 20);

    await runModeWithHandle(handle, {
      ...baseOpts,
      force: false,
      maxPush: CONFIG.seed.defaultMaxPush,
      today: '2026-12-01',
      utcDay: '2026-12-01',
    });
    assert.equal(workerState.pushedTotal, 20);

    await runModeWithHandle(handle, {
      ...baseOpts,
      force: false,
      maxPush: CONFIG.seed.defaultMaxPush,
      today: '2026-12-02',
      utcDay: '2026-12-02',
    });
    assert.equal(workerState.pushedTotal, 60);
    assert.equal(getLocalMeta(handle.sqlite, META_LAST_RECONCILE_PUSH_UTC_DAY), '2026-12-02');
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_PUSHED_TODAY), '40');
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_DAILY_CAP), String(CONFIG.seed.defaultMaxPush));

    assert.equal(remainingDailyReconcileBudget(handle, 100, '2026-12-02'), 60);
    recordReconcilePushCount(handle, '2026-12-02', 60, 100);
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_DAILY_CAP), '100');
    assert.equal(remainingDailyReconcileBudget(handle, CONFIG.seed.defaultMaxPush, '2026-12-02'), 0);
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('capped reconcile on a due 3-day seed day still reports and stores markCadenceDay', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-cadence-capped-'));
  const prevFetch = globalThis.fetch;
  const workerState: MockSeedWorkerState = {
    remoteLastSeedDay: '2026-11-28',
    upsertCalls: 0,
    pushedTotal: 0,
    reports: [],
  };
  globalThis.fetch = createMockSeedWorkerFetch(workerState);

  try {
    await stageGuardCandidates(handle, '2026-12-02', 3, 10);
    setLocalMeta(handle.sqlite, 'last_seed_day', '2026-11-28');
    setLocalMeta(handle.sqlite, 'seed_run:2026-12-02', JSON.stringify({ batchId: 'b-due', day: '2026-12-02', runType: 'cron', providersTotal: 12, providersDone: 12, scopesTotal: 12, scopesDone: 12, errors: [] }));
    recordReconcilePushCount(handle, '2026-12-02', 20, 20);

    await runModeWithHandle(handle, {
      mode: 'reconcile',
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: 'adm-sec',
      stateDir,
      force: false,
      today: '2026-12-02',
      providerFilter: null,
      maxPush: CONFIG.seed.defaultMaxPush,
      utcDay: '2026-12-02',
    });

    assert.equal(workerState.upsertCalls, 0);
    assert.equal(workerState.pushedTotal, 0);
    assert.equal(workerState.reports.length, 1);
    assert.equal(workerState.reports[0]?.markCadenceDay, '2026-12-02');
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-12-02');

    await runModeWithHandle(handle, {
      mode: 'reconcile',
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: 'adm-sec',
      stateDir,
      force: false,
      today: '2026-12-02',
      providerFilter: null,
      maxPush: CONFIG.seed.defaultMaxPush,
      utcDay: '2026-12-02',
    });

    assert.equal(workerState.upsertCalls, 0);
    assert.equal(workerState.reports.length, 1);
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

function restoreIgnoreMemCheck(previous: string | undefined): void {
  if (previous === undefined) {
    delete process.env.IGNORE_MEM_CHECK;
    return;
  }
  process.env.IGNORE_MEM_CHECK = previous;
}

test('vps memory gate uses 24 MB post-boot floor and honors IGNORE_MEM_CHECK=1', () => {
  assert.equal(CONFIG.vps.minMemAvailableMb, 24);
  const prevIgnore = process.env.IGNORE_MEM_CHECK;

  try {
    delete process.env.IGNORE_MEM_CHECK;

    resetResourceCheck();
    assert.equal(resourcesOk('test-low', { platform: 'linux', readMemMb: () => 23, readLoad1: () => 0.2 }), false);

    resetResourceCheck();
    assert.equal(resourcesOk('test-floor', { platform: 'linux', readMemMb: () => 24, readLoad1: () => 0.2 }), true);

    resetResourceCheck();
    assert.equal(resourcesOk('test-post-boot', { platform: 'linux', readMemMb: () => 40, readLoad1: () => 0.5 }), true);

    resetResourceCheck();
    assert.equal(resourcesOk('test-cached-false', { platform: 'linux', readMemMb: () => 10, readLoad1: () => 0.2 }), false);

    process.env.IGNORE_MEM_CHECK = '1';
    let probeCalls = 0;
    const ok = resourcesOk('test-ignore', {
      platform: 'linux',
      readMemMb: () => {
        probeCalls += 1;
        return 1;
      },
      readLoad1: () => 9.9,
    });
    assert.equal(ok, true);
    assert.equal(probeCalls, 0);
  } finally {
    restoreIgnoreMemCheck(prevIgnore);
    resetResourceCheck();
  }
});

function buildPre0086Db(nowMs: number): DatabaseSync {
  const db = new DatabaseSync(':memory:');
  db.exec('CREATE TABLE d1_migrations (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE);');
  const preFiles = readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql') && f < '0086_').sort();
  const insMig = db.prepare('INSERT INTO d1_migrations (name) VALUES (?)');
  for (const file of preFiles) {
    db.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
    insMig.run(file);
  }
  db.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','dev-1','tok-1','user',?)").run(nowMs);
  const insPost = db.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date)
     VALUES (?, 'u1', 'photo', ?, ?, 'Test', 'approved', ?, 'events', '2026-12-05')`,
  );
  insPost.run('p_waw', 52.23, 21.01, nowMs);
  insPost.run('p_neg_frac', -33.86, -151.2, nowMs);
  insPost.run('p_neg_exact', -1.0, -0.5, nowMs);
  return db;
}

function assertReloaded0086Db(sql: string): void {
  const reloaded = new DatabaseSync(':memory:');
  try {
    reloaded.exec('PRAGMA foreign_keys = ON;');
    reloaded.exec(sql);
    assert.deepEqual(reloaded.prepare('PRAGMA foreign_key_check').all(), []);

    const rows = (reloaded.prepare('SELECT id, lat, lng, geo_tile FROM posts ORDER BY id').all() as Array<{
      id: string;
      lat: number;
      lng: number;
      geo_tile: string;
    }>).map((r) => ({ ...r }));
    assert.deepEqual(rows, [
      { id: 'p_neg_exact', lat: -1.0, lng: -0.5, geo_tile: geoTileId(-1.0, -0.5) },
      { id: 'p_neg_frac', lat: -33.86, lng: -151.2, geo_tile: geoTileId(-33.86, -151.2) },
      { id: 'p_waw', lat: 52.23, lng: 21.01, geo_tile: geoTileId(52.23, 21.01) },
    ]);
    const hasIndex = (name: string) =>
      Boolean(reloaded.prepare("SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = ?").get(name));
    assert.equal(hasIndex('idx_posts_approved_events_day_geo'), false);
    assert.equal(hasIndex('idx_posts_approved_events_tile_day'), true);
    assert.equal(hasIndex('idx_posts_approved_live_created'), true);
    assert.equal(hasIndex('idx_users_session_token'), true);
  } finally {
    reloaded.close();
  }
}

test('shrink-d1-dump applies 0086, backfills positive and negative geo_tile coords, and reloads with zero FK violations', async () => {
  const shrinkUrl = new URL('../scripts/shrink-d1-dump.mjs', import.meta.url).href;
  const mod = (await import(shrinkUrl)) as {
    shrinkSqliteDump: (opts: { inputSql: string; workDbPath: string; nowMs: number }) => {
      dbPath: string;
      applied0086: string[];
      foreignKeyViolations: number;
    };
    exportCleanSql: (dbOrPath: string | DatabaseSync) => { sql: string };
  };

  const nowMs = Date.parse('2026-12-01T12:00:00Z');
  const pre0086Db = buildPre0086Db(nowMs);
  const tmpDir = mkdtempSync(join(tmpdir(), 'pp-shrink-0086-'));
  try {
    const dumpSql = mod.exportCleanSql(pre0086Db).sql;
    const shrunk = mod.shrinkSqliteDump({
      inputSql: dumpSql,
      workDbPath: join(tmpDir, 'work.sqlite'),
      nowMs,
    });
    assert.equal(shrunk.foreignKeyViolations, 0);
    assert.ok(shrunk.applied0086.includes('posts.geo_tile'));
    assert.ok(shrunk.applied0086.includes('idx_posts_approved_events_tile_day'));
    assert.ok(shrunk.applied0086.includes('idx_users_session_token'));

    const exported = mod.exportCleanSql(shrunk.dbPath);
    assertReloaded0086Db(exported.sql);
  } finally {
    pre0086Db.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});
