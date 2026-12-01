import { CONFIG } from '../config/index';
import { todayWarsaw } from '../seed/core/dates';
import { destinationsFrom } from './airports';
import { ORIGIN_AIRPORTS } from './catalogue';

const DAY_MS = 86_400_000;

export const SCHEDULE_FALLBACK_MIN_DAYS = 90;

export interface RouteKey {
  origin: string;
  dest: string;
  carrier: 'ryanair' | 'wizzair';
}

export type DbReader = Pick<D1Database, 'prepare'>;

export interface PackedSchedule {
  start: number;
  days: number;
  bytes: Uint8Array;
  lastFlightDay: number | null;
}

export interface RouteDaysEntry {
  ryanair: PackedSchedule | null;
  wizzair: PackedSchedule | null;
}

export interface RouteDaysSave {
  origin: string;
  dest: string;
  carrier: string;
  days: string[];
}

export function epochDay(date: string): number {
  return Math.floor(Date.parse(`${date}T00:00:00Z`) / DAY_MS);
}

export function dateOfEpochDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

function setDayBit(bytes: Uint8Array, day: string, start: number, count: number): void {
  const index = epochDay(day) - start;
  if (index < 0 || index >= count) return;
  bytes[index >> 3] |= 1 << (index & 7);
}

export function packMask(days: string[], start: number, count: number): string {
  const bytes = new Uint8Array(Math.ceil(count / 8));
  for (const day of days) {
    setDayBit(bytes, day, start, count);
  }
  return btoa(String.fromCharCode(...bytes));
}

export function decodeMaskBytes(mask: string): Uint8Array {
  const binary = atob(mask);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function isBitSet(bytes: Uint8Array, index: number): boolean {
  const byteIndex = index >> 3;
  if (byteIndex < 0 || byteIndex >= bytes.length) return false;
  return (bytes[byteIndex] & (1 << (index & 7))) !== 0;
}

function findLastSetBit(bytes: Uint8Array, count: number): number | null {
  if (count <= 0 || bytes.length === 0) return null;
  const maxByte = Math.min(bytes.length - 1, (count - 1) >> 3);
  const rem = count & 7;
  const topMask = rem === 0 ? 0xff : (1 << rem) - 1;
  let byteIdx = maxByte;
  let byte = bytes[byteIdx] & topMask;
  while (byte === 0 && byteIdx > 0) {
    byteIdx -= 1;
    byte = bytes[byteIdx];
  }
  if (byte === 0) return null;
  return (byteIdx << 3) + (31 - Math.clz32(byte));
}

export function decodePackedSchedule(mask: string, start: number, days: number): PackedSchedule {
  const bytes = decodeMaskBytes(mask);
  const lastBit = findLastSetBit(bytes, days);
  return {
    start,
    days,
    bytes,
    lastFlightDay: lastBit === null ? null : start + lastBit,
  };
}

export function maskHasEpochDay(schedule: PackedSchedule, day: number): boolean {
  const index = day - schedule.start;
  if (index < 0 || index >= schedule.days) return false;
  return isBitSet(schedule.bytes, index);
}

export function isPastPublishedSchedule(schedule: PackedSchedule, day: number): boolean {
  if (day >= schedule.start + schedule.days) return true;
  if (schedule.days <= SCHEDULE_FALLBACK_MIN_DAYS) return false;
  if (day < schedule.start + SCHEDULE_FALLBACK_MIN_DAYS) return false;
  return schedule.lastFlightDay === null || day > schedule.lastFlightDay;
}

export function windowHasFlightsEpochDay(schedule: PackedSchedule, eventEpochDay: number): boolean {
  const hasOut = CONFIG.travel.reachability.outboundOffsets.some((offset) =>
    maskHasEpochDay(schedule, eventEpochDay + offset),
  );
  if (!hasOut) return false;
  return CONFIG.travel.reachability.returnOffsets.some((offset) =>
    maskHasEpochDay(schedule, eventEpochDay + offset),
  );
}

export function isWindowPastPublishedSchedule(schedule: PackedSchedule, eventEpochDay: number): boolean {
  const maxReturnOffset = Math.max(...CONFIG.travel.reachability.returnOffsets);
  return isPastPublishedSchedule(schedule, eventEpochDay + maxReturnOffset);
}

function addSetBitDay(bytes: Uint8Array, index: number, start: number, out: Set<string>): void {
  if (!isBitSet(bytes, index)) return;
  out.add(dateOfEpochDay(start + index));
}

export function unpackMask(mask: string, start: number, count: number): Set<string> {
  const bytes = decodeMaskBytes(mask);
  const out = new Set<string>();
  for (let i = 0; i < count; i++) {
    addSetBitDay(bytes, i, start, out);
  }
  return out;
}

export function maskHas(mask: string, start: number, count: number, date: string): boolean {
  const schedule = decodePackedSchedule(mask, start, count);
  return maskHasEpochDay(schedule, epochDay(date));
}

function routesForOrigin(origin: string): RouteKey[] {
  return destinationsFrom(origin).flatMap((dest) =>
    [...dest.providers].map((carrier) => ({ origin, dest: dest.iata, carrier })),
  );
}

export function buildRouteList(): RouteKey[] {
  return ORIGIN_AIRPORTS.flatMap(routesForOrigin);
}

export function routeId(route: RouteKey): string {
  return `${route.origin}|${route.dest}|${route.carrier}`;
}

export async function buildDueRoutes(db: DbReader, limit: number): Promise<RouteKey[]> {
  const staleBefore = Date.now() - CONFIG.travel.routeDays.ttlMs;
  const { results } = await db
    .prepare('SELECT origin, dest, carrier, fetched_at FROM route_days')
    .all<{ origin: string; dest: string; carrier: string; fetched_at: number }>();
  const known = new Map((results ?? []).map((row) => [routeId(row as RouteKey), row.fetched_at]));
  return buildRouteList()
    .filter((route) => {
      const at = known.get(routeId(route));
      return at === undefined || at < staleBefore;
    })
    .slice(0, limit);
}

export function routeDaysHorizon(): { start: number; days: number } {
  return { start: epochDay(todayWarsaw()), days: CONFIG.travel.routeDays.horizonDays };
}

export async function saveRouteDays(db: D1Database, entries: RouteDaysSave[]): Promise<number> {
  const { start, days } = routeDaysHorizon();
  const now = Date.now();
  const statements = entries.map((entry) =>
    db
      .prepare(
        `INSERT INTO route_days (origin, dest, carrier, horizon_start, horizon_days, mask, fetched_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(origin, dest, carrier) DO UPDATE SET
           horizon_start=excluded.horizon_start, horizon_days=excluded.horizon_days,
           mask=excluded.mask, fetched_at=excluded.fetched_at`,
      )
      .bind(entry.origin, entry.dest, entry.carrier, start, days, packMask(entry.days, start, days), now),
  );
  for (let i = 0; i < statements.length; i += 50) {
    await db.batch(statements.slice(i, i + 50));
  }
  clearRouteDaysCache();
  return entries.length;
}

interface RawRouteDaysRow {
  origin?: string;
  dest: string;
  carrier: string;
  horizon_start: number;
  horizon_days: number;
  mask: string;
}

export interface DecodedRouteRow {
  dest: string;
  carrier: string;
  schedule: PackedSchedule;
}

export interface OriginScheduleCacheEntry {
  storedAt: number;
  byDest: Map<string, RouteDaysEntry>;
  rows: DecodedRouteRow[];
  minStart: number | null;
  maxPublishedEnd: number | null;
}

const ROUTE_DAYS_CACHE_TTL_MS = 15 * 60_000;
const MAX_ORIGIN_SCHEDULE_CACHE = 32;
const originScheduleCache = new Map<string, OriginScheduleCacheEntry>();

export function clearRouteDaysCache(): void {
  originScheduleCache.clear();
}

function storeDecodedSchedule(out: Map<string, RouteDaysEntry>, dest: string, carrier: string, schedule: PackedSchedule): void {
  const entry = out.get(dest) ?? { ryanair: null, wizzair: null };
  if (carrier === 'ryanair') {
    entry.ryanair = schedule;
    out.set(dest, entry);
    return;
  }
  entry.wizzair = schedule;
  out.set(dest, entry);
}

function storeScheduleRow(out: Map<string, RouteDaysEntry>, row: RawRouteDaysRow): void {
  const schedule = decodePackedSchedule(row.mask, row.horizon_start, row.horizon_days);
  storeDecodedSchedule(out, row.dest, row.carrier, schedule);
}

function isOriginCacheFresh(entry: OriginScheduleCacheEntry | undefined, now: number): entry is OriginScheduleCacheEntry {
  return entry !== undefined && now >= entry.storedAt && now - entry.storedAt < ROUTE_DAYS_CACHE_TTL_MS;
}

function evictOldestOriginCache(): void {
  const oldest = originScheduleCache.keys().next().value;
  if (oldest !== undefined) originScheduleCache.delete(oldest);
}

function createOriginScheduleEntry(storedAt: number): OriginScheduleCacheEntry {
  return {
    storedAt,
    byDest: new Map<string, RouteDaysEntry>(),
    rows: [],
    minStart: null,
    maxPublishedEnd: null,
  };
}

function appendDecodedOriginRow(
  fetched: Map<string, OriginScheduleCacheEntry>,
  row: RawRouteDaysRow,
  fallbackOrigin: string | null,
  storedAt: number,
): void {
  const origin = row.origin ?? fallbackOrigin;
  if (!origin) return;
  const entry = fetched.get(origin) ?? createOriginScheduleEntry(storedAt);
  const schedule = decodePackedSchedule(row.mask, row.horizon_start, row.horizon_days);
  entry.rows.push({ dest: row.dest, carrier: row.carrier, schedule });
  storeDecodedSchedule(entry.byDest, row.dest, row.carrier, schedule);
  entry.minStart = entry.minStart === null || schedule.start < entry.minStart ? schedule.start : entry.minStart;
  const pubEnd = publishedEndOfSchedule(schedule);
  entry.maxPublishedEnd = entry.maxPublishedEnd === null || pubEnd > entry.maxPublishedEnd ? pubEnd : entry.maxPublishedEnd;
  fetched.set(origin, entry);
}

function storeCachedOrigin(origin: string, entry: OriginScheduleCacheEntry): void {
  if (entry.rows.length === 0) return;
  originScheduleCache.delete(origin);
  if (originScheduleCache.size >= MAX_ORIGIN_SCHEDULE_CACHE) evictOldestOriginCache();
  originScheduleCache.set(origin, entry);
}

function collectCachedOrMissingOrigin(
  origin: string,
  now: number,
  out: Map<string, OriginScheduleCacheEntry>,
  missing: string[],
): void {
  const hit = originScheduleCache.get(origin);
  if (isOriginCacheFresh(hit, now)) {
    out.set(origin, hit);
    return;
  }
  missing.push(origin);
}

export async function loadOriginSchedules(
  db: DbReader,
  origins: string[],
): Promise<Map<string, OriginScheduleCacheEntry>> {
  const out = new Map<string, OriginScheduleCacheEntry>();
  if (origins.length === 0) return out;
  const now = Date.now();
  const missing: string[] = [];
  for (const origin of origins) {
    collectCachedOrMissingOrigin(origin, now, out, missing);
  }
  if (missing.length === 0) return out;
  const placeholders = missing.map(() => '?').join(',');
  const { results } = await db
    .prepare(
      `SELECT origin, dest, carrier, horizon_start, horizon_days, mask
       FROM route_days WHERE origin IN (${placeholders})`,
    )
    .bind(...missing)
    .all<RawRouteDaysRow>();
  const fetched = new Map<string, OriginScheduleCacheEntry>();
  const fallbackOrigin = missing.length === 1 ? missing[0] : null;
  for (const row of results ?? []) {
    appendDecodedOriginRow(fetched, row, fallbackOrigin, now);
  }
  for (const [origin, entry] of fetched) {
    storeCachedOrigin(origin, entry);
    out.set(origin, entry);
  }
  return out;
}

async function loadRouteDaysChunk(
  db: D1Database,
  origin: string,
  chunk: string[],
  out: Map<string, RouteDaysEntry>,
): Promise<void> {
  const placeholders = chunk.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT dest, carrier, horizon_start, horizon_days, mask FROM route_days WHERE origin = ? AND dest IN (${placeholders})`)
    .bind(origin, ...chunk)
    .all<RawRouteDaysRow>();
  for (const row of results ?? []) {
    storeScheduleRow(out, row);
  }
}

export async function loadRouteDays(db: D1Database, origin: string, dests: string[]): Promise<Map<string, RouteDaysEntry>> {
  const out = new Map<string, RouteDaysEntry>();
  if (dests.length === 0) return out;
  for (let i = 0; i < dests.length; i += 50) {
    await loadRouteDaysChunk(db, origin, dests.slice(i, i + 50), out);
  }
  return out;
}

function updateCarrierMax(current: number | null, value: number): number {
  return current === null || value > current ? value : current;
}

function publishedEndOfSchedule(schedule: PackedSchedule): number {
  const horizonEnd = schedule.start + schedule.days;
  if (schedule.days <= SCHEDULE_FALLBACK_MIN_DAYS) return horizonEnd;
  const floor = schedule.start + SCHEDULE_FALLBACK_MIN_DAYS;
  if (schedule.lastFlightDay === null) return floor;
  return Math.max(floor, schedule.lastFlightDay + 1);
}

function recordScheduleHorizon(
  schedule: PackedSchedule | null,
  acc: { minStart: number | null; maxPublishedEnd: number | null },
): void {
  if (!schedule) return;
  acc.minStart = acc.minStart === null || schedule.start < acc.minStart ? schedule.start : acc.minStart;
  acc.maxPublishedEnd = updateCarrierMax(acc.maxPublishedEnd, publishedEndOfSchedule(schedule));
}

export function fallbackFloorForTable(
  table: Map<string, RouteDaysEntry>,
  carrier: 'ryanair' | 'wizzair',
  todayEpoch: number,
): number {
  const carrierAcc = { minStart: null as number | null, maxPublishedEnd: null as number | null };
  const anyAcc = { minStart: null as number | null, maxPublishedEnd: null as number | null };
  for (const entry of table.values()) {
    recordScheduleHorizon(entry[carrier], carrierAcc);
    recordScheduleHorizon(entry.ryanair, anyAcc);
    recordScheduleHorizon(entry.wizzair, anyAcc);
  }
  if (carrierAcc.maxPublishedEnd !== null) return carrierAcc.maxPublishedEnd;
  if (anyAcc.minStart !== null) return anyAcc.minStart + SCHEDULE_FALLBACK_MIN_DAYS;
  return todayEpoch + SCHEDULE_FALLBACK_MIN_DAYS;
}
