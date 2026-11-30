import { CONFIG } from '../config/index';
import { todayWarsaw, warsawMidnightMs } from '../seed/core/dates';
import { GeoStore } from '../seed/core/geo';
import { flatNorm } from '../seed/core/match';
import { resolveTravelGeo } from './geo';
import type { TravelSource } from './run';
import { googleAiSearchUrl, raceSearchQuery } from './searchLink';
import { normalizeLink, TravelEvent } from './store';

const MULTISPORT_RE = /(triathlon|swim|duathlon|aquathlon|swimrun)/i;
const TEST_EVENT_RE = /(marketplace-api-test|\bapi[\s-]*test\b|\btest[\s-]*event\b)/i;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface WmEvent {
  id?: string;
  title?: string;
  city?: string;
  country?: string;
  countryCode?: string;
  dateNextRace?: string;
  dateNextRaceLocal?: string;
  distance?: string;
  uniqueDistances?: string[];
  surface?: string;
  courseDifficulty?: string;
  minPriceFormatted?: string;
  website?: string;
  isTestEvent?: boolean;
  geoStartPoint?: { coordinates?: number[] };
}

export interface WmCoords {
  lat: number;
  lng: number;
}

export interface WmSearchPayload {
  count?: number;
  results?: WmEvent[];
}

export interface WmParseStats {
  raw: number;
  droppedNonEu: number;
  droppedTest: number;
  droppedMultisport: number;
  droppedPast: number;
  droppedInvalid: number;
  droppedNoGeo: number;
  geoRecovered: number;
  droppedDuplicate: number;
  kept: number;
}

export interface WmParseOptions {
  store?: GeoStore;
  minDay?: string;
  maxDay?: string;
  fallbackDay?: string;
  skipNetwork?: boolean;
  resolveGeo?: (city: string, title: string) => Promise<WmCoords | null>;
}

export interface WmParseResult {
  events: TravelEvent[];
  stats: WmParseStats;
}

export interface WmRangeOptions extends WmParseOptions {
  fetchWindow?: (fromDay: string, toDay: string) => Promise<WmSearchPayload>;
}

export function wmDate(day: string): string {
  const [y, m, d] = day.split('-');
  return `${d}-${m}-${y}`;
}

function localTime(iso: unknown): string | null {
  if (typeof iso !== 'string') return null;
  const match = /T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[1]}:${match[2]}` : null;
}

function timeToMs(time: string | null): number {
  if (!time) return 0;
  const [h, m] = time.split(':').map(Number);
  return (h * 60 + m) * 60_000;
}

function isRetryableStatus(status: number): boolean {
  return status === 403 || status === 429 || status >= 500;
}

function buildSearchHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': CONFIG.travel.worldsmarathons.userAgent,
    Accept: 'application/json',
  };
  const cookie = typeof process !== 'undefined' ? process.env?.WM_COOKIE : undefined;
  if (cookie) headers.Cookie = cookie;
  return headers;
}

type SearchAttemptOutcome =
  | { ok: true; data: WmSearchPayload }
  | { ok: false; retryable: boolean; error: Error };

async function runSearchAttempt(url: string, headers: Record<string, string>): Promise<SearchAttemptOutcome> {
  try {
    const res = await fetch(url, { headers, signal: AbortSignal.timeout(CONFIG.travel.worldsmarathons.timeoutMs) });
    if (res.ok) return { ok: true, data: (await res.json()) as WmSearchPayload };
    return { ok: false, retryable: isRetryableStatus(res.status), error: new Error(`worldsmarathons ${res.status}`) };
  } catch (err) {
    return { ok: false, retryable: true, error: err as Error };
  }
}

async function fetchSearch(from: string, to: string, attempt = 0): Promise<WmSearchPayload> {
  const url = `${CONFIG.travel.worldsmarathons.host}/api/search?fromDate=${from}&toDate=${to}&search=&searchType=0&all=true&currency=EUR`;
  const outcome = await runSearchAttempt(url, buildSearchHeaders());
  if (outcome.ok) return outcome.data;
  if (!outcome.retryable || attempt >= CONFIG.travel.worldsmarathons.retries) throw outcome.error;
  await sleep(CONFIG.travel.worldsmarathons.retryDelayMs * (attempt + 1));
  return fetchSearch(from, to, attempt + 1);
}

function coordsOf(e: WmEvent): WmCoords | null {
  const coords = e?.geoStartPoint?.coordinates;
  if (!Array.isArray(coords) || coords.length < 2) return null;
  const [lng, lat] = coords;
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat === 0 && lng === 0) return null;
  return { lat, lng };
}

function fallbackLink(title: string, city: string, day: string): string {
  return googleAiSearchUrl(raceSearchQuery(title, city, day.slice(0, 4)));
}

export function isTestWmEvent(e: WmEvent): boolean {
  if (e?.isTestEvent === true) return true;
  const id = String(e?.id ?? '');
  const title = String(e?.title ?? '');
  return TEST_EVENT_RE.test(id) || TEST_EVENT_RE.test(title);
}

export function isMultisportWmEvent(e: WmEvent): boolean {
  const id = String(e?.id ?? '');
  const title = String(e?.title ?? '');
  return MULTISPORT_RE.test(title) || MULTISPORT_RE.test(id);
}

function extractRaceIso(e: WmEvent): string {
  // dateNextRaceLocal holds the venue wall clock; UTC dateNextRace shifts midnight races to the prior day.
  return String(e?.dateNextRaceLocal ?? e?.dateNextRace ?? '');
}

function extractRaceDate(e: WmEvent, fallbackDay?: string): string | null {
  const raceDate = extractRaceIso(e).slice(0, 10);
  if (ISO_DAY_RE.test(raceDate)) return raceDate;
  if (fallbackDay && ISO_DAY_RE.test(fallbackDay)) return fallbackDay;
  return null;
}

function normalizeWmWebsite(raw: unknown): string | null {
  return typeof raw === 'string' ? normalizeLink(raw) : null;
}

export function wmSemanticKey(title: string, raceDate: string, city: string): string {
  return `${flatNorm(title)}|${raceDate}|${flatNorm(city)}`;
}

export function parseWmEvent(e: WmEvent, fallbackDay: string, coords?: WmCoords | null): TravelEvent | null {
  const point = coords ?? coordsOf(e);
  if (!point) return null;
  const cc = String(e?.countryCode ?? '').toUpperCase();
  if (!CONFIG.travel.europe.isoCodes.has(cc)) return null;
  if (isTestWmEvent(e) || isMultisportWmEvent(e)) return null;
  const externalId = String(e?.id ?? '').trim();
  const title = String(e?.title ?? '').trim();
  const city = String(e?.city ?? '').trim();
  if (!externalId || !title || !city) return null;

  const localIso = extractRaceIso(e);
  const raceDate = extractRaceDate(e, fallbackDay);
  if (!raceDate) return null;
  const raceTime = localTime(localIso);
  // 00:00 is the provider date-only placeholder rather than a real start hour.
  const time = raceTime && raceTime !== '00:00' ? raceTime : null;
  const startMs = warsawMidnightMs(raceDate) + timeToMs(time);
  const website = normalizeWmWebsite(e?.website);

  const meta = {
    distance: e?.distance ?? null,
    distances: e?.uniqueDistances ?? null,
    surface: e?.surface ?? null,
    difficulty: e?.courseDifficulty ?? null,
    price: e?.minPriceFormatted ?? null,
    time,
    website,
    countryCode: cc,
  };

  return {
    provider: CONFIG.travel.worldsmarathons.provider,
    externalId,
    title,
    lat: point.lat,
    lng: point.lng,
    city,
    country: String(e?.country ?? '').trim(),
    startMs,
    tag: CONFIG.travel.tags.runs,
    link: website ?? fallbackLink(title, city, raceDate),
    meta: JSON.stringify(meta),
  };
}

interface ParseContext {
  minDay: string;
  maxDay?: string;
  fallbackDay?: string;
  store?: GeoStore;
  skipNetwork?: boolean;
  resolveGeo?: (city: string, title: string) => Promise<WmCoords | null>;
  seenIds: Set<string>;
  seenSemantic: Set<string>;
  stats: WmParseStats;
  events: TravelEvent[];
}

function extractRawRows(payload: unknown): WmEvent[] {
  if (Array.isArray(payload)) return payload as WmEvent[];
  if (!payload || typeof payload !== 'object') return [];
  const results = (payload as WmSearchPayload).results;
  return Array.isArray(results) ? results : [];
}

async function resolveMissingCoords(city: string, title: string, ctx: ParseContext): Promise<WmCoords | null> {
  if (ctx.resolveGeo) return ctx.resolveGeo(city, title);
  const geo = await resolveTravelGeo({
    name: city,
    city,
    store: ctx.store,
    provider: CONFIG.travel.worldsmarathons.provider,
    skipNetwork: ctx.skipNetwork,
  });
  return geo ? { lat: geo.lat, lng: geo.lng } : null;
}

function isOutOfDateRange(raceDate: string, ctx: ParseContext): boolean {
  if (raceDate < ctx.minDay) return true;
  return ctx.maxDay !== undefined && raceDate > ctx.maxDay;
}

async function processWmRow(e: WmEvent, ctx: ParseContext): Promise<void> {
  const cc = String(e?.countryCode ?? '').toUpperCase();
  if (!CONFIG.travel.europe.isoCodes.has(cc)) {
    ctx.stats.droppedNonEu += 1;
    return;
  }
  if (isTestWmEvent(e)) {
    ctx.stats.droppedTest += 1;
    return;
  }
  if (isMultisportWmEvent(e)) {
    ctx.stats.droppedMultisport += 1;
    return;
  }
  const externalId = String(e?.id ?? '').trim();
  const title = String(e?.title ?? '').trim();
  const city = String(e?.city ?? '').trim();
  const raceDate = extractRaceDate(e, ctx.fallbackDay);
  if (!externalId || !title || !city || !raceDate) {
    ctx.stats.droppedInvalid += 1;
    return;
  }
  if (isOutOfDateRange(raceDate, ctx)) {
    ctx.stats.droppedPast += 1;
    return;
  }
  const semanticKey = wmSemanticKey(title, raceDate, city);
  if (ctx.seenIds.has(externalId) || ctx.seenSemantic.has(semanticKey)) {
    ctx.stats.droppedDuplicate += 1;
    return;
  }
  const directPoint = coordsOf(e);
  const point = directPoint ?? (await resolveMissingCoords(city, title, ctx));
  if (!point) {
    ctx.stats.droppedNoGeo += 1;
    return;
  }
  if (!directPoint) ctx.stats.geoRecovered += 1;
  const event = parseWmEvent(e, raceDate, point);
  if (!event) {
    ctx.stats.droppedInvalid += 1;
    return;
  }
  ctx.seenIds.add(externalId);
  ctx.seenSemantic.add(semanticKey);
  ctx.events.push(event);
  ctx.stats.kept += 1;
}

export async function parseWorldsmarathonsPayload(
  payload: unknown,
  opts: WmParseOptions = {},
): Promise<WmParseResult> {
  const rows = extractRawRows(payload);
  const ctx: ParseContext = {
    minDay: opts.minDay ?? todayWarsaw(),
    maxDay: opts.maxDay,
    fallbackDay: opts.fallbackDay,
    store: opts.store,
    skipNetwork: opts.skipNetwork,
    resolveGeo: opts.resolveGeo,
    seenIds: new Set<string>(),
    seenSemantic: new Set<string>(),
    stats: {
      raw: rows.length,
      droppedNonEu: 0,
      droppedTest: 0,
      droppedMultisport: 0,
      droppedPast: 0,
      droppedInvalid: 0,
      droppedNoGeo: 0,
      geoRecovered: 0,
      droppedDuplicate: 0,
      kept: 0,
    },
    events: [],
  };
  for (const row of rows) {
    await processWmRow(row, ctx);
  }
  return { events: ctx.events, stats: ctx.stats };
}

function isoDate(year: number, month: number, day: number): string {
  return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
}

function monthLastDay(year: number, month: number): string {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return isoDate(year, month, last);
}

function monthRangeAt(startY: number, startM: number, offset: number, fromDay: string, toDay: string): { from: string; to: string } {
  const zeroBased = startM - 1 + offset;
  const y = startY + Math.floor(zeroBased / 12);
  const m = (zeroBased % 12) + 1;
  const first = isoDate(y, m, 1);
  const last = monthLastDay(y, m);
  return { from: first < fromDay ? fromDay : first, to: last > toDay ? toDay : last };
}

export function monthlyRanges(fromDay: string, toDay: string): Array<{ from: string; to: string }> {
  const [startY, startM] = fromDay.split('-').map(Number);
  const [endY, endM] = toDay.split('-').map(Number);
  const count = (endY - startY) * 12 + (endM - startM) + 1;
  if (count <= 0) return [];
  return Array.from({ length: count }, (_, idx) => monthRangeAt(startY, startM, idx, fromDay, toDay));
}

function midpointDay(fromDay: string, toDay: string): string {
  const startMs = Date.parse(`${fromDay}T00:00:00Z`);
  const endMs = Date.parse(`${toDay}T00:00:00Z`);
  const midMs = Math.floor((startMs + endMs) / 2 / 86_400_000) * 86_400_000;
  return new Date(midMs).toISOString().slice(0, 10);
}

function nextIsoDay(day: string): string {
  return new Date(Date.parse(`${day}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
}

async function fetchWindowRows(
  fromDay: string,
  toDay: string,
  fetchWindow: (from: string, to: string) => Promise<WmSearchPayload>,
): Promise<WmEvent[]> {
  const payload = await fetchWindow(fromDay, toDay);
  const rows = Array.isArray(payload?.results) ? payload.results : [];
  const totalCount = typeof payload?.count === 'number' ? payload.count : rows.length;
  // Upstream /api/search caps every response at 1000 items, so bisect any truncated window.
  if (totalCount <= rows.length || fromDay >= toDay) return rows;
  const mid = midpointDay(fromDay, toDay);
  const left = await fetchWindowRows(fromDay, mid, fetchWindow);
  const right = await fetchWindowRows(nextIsoDay(mid), toDay, fetchWindow);
  return [...left, ...right];
}

export async function fetchWorldsmarathonsRangeWithStats(
  fromDay: string,
  toDay: string,
  opts: WmRangeOptions = {},
): Promise<WmParseResult> {
  const fetchWindow = opts.fetchWindow ?? ((f, t) => fetchSearch(wmDate(f), wmDate(t)));
  const raw: WmEvent[] = [];
  for (const range of monthlyRanges(fromDay, toDay)) {
    const rows = await fetchWindowRows(range.from, range.to, fetchWindow);
    raw.push(...rows);
  }
  return parseWorldsmarathonsPayload({ results: raw }, { ...opts, minDay: opts.minDay ?? fromDay, maxDay: opts.maxDay ?? toDay });
}

export async function fetchWorldsmarathonsRange(
  fromDay: string,
  toDay: string,
  opts: WmRangeOptions = {},
): Promise<TravelEvent[]> {
  const parsed = await fetchWorldsmarathonsRangeWithStats(fromDay, toDay, opts);
  return parsed.events;
}

export async function fetchWorldsmarathonsDay(day: string, opts?: { store?: GeoStore }): Promise<TravelEvent[]> {
  const payload = await fetchSearch(wmDate(day), wmDate(day));
  const parsed = await parseWorldsmarathonsPayload(payload, {
    store: opts?.store,
    minDay: day,
    maxDay: day,
    fallbackDay: day,
  });
  return parsed.events;
}

export const WORLDSMARATHONS_SOURCE: TravelSource = {
  id: CONFIG.travel.worldsmarathons.provider,
  fetchDay: (day, opts) => fetchWorldsmarathonsDay(day, opts),
  fetchRange: (fromDay, toDay, opts) => fetchWorldsmarathonsRange(fromDay, toDay, opts),
};
