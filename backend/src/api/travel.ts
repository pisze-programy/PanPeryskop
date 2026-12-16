import { captureException, isInitialized } from '@sentry/cloudflare';
import { Hono, type Context } from 'hono';
import { signRedirect } from '../analytics/redirect';
import { CONFIG, type TravelTag } from '../config/index';
import { addDaysWarsaw, todayWarsaw, warsawDateOf } from '../seed/core/dates';
import { airportForCity, destinationsFrom, type Destination } from '../travel/airports';
import { alertFlightFailure } from '../travel/alerts';
import { buildCatalogue } from '../travel/catalogue';
import { cityBreakJsonForDay, clearCitiesCache } from '../travel/cities';
import {
  fetchRyanairMonth,
  fetchRyanairWindow,
  fetchWizzairMonth,
  fetchWizzairWindow,
} from '../travel/flightsApi';
import { busBookingUrl, fetchBusDay, resolveBusCity } from '../travel/flixbus';
import { isPlaceKind, type TravelPlace } from '../travel/places';
import { carRentalPrice, carRentalUrl } from '../travel/qeeq';
import { cityForAirport, cityIdFor, luggagePrice, luggageSlug, luggageUrl } from '../travel/radical';
import {
  buildCarrierFallbackFloors,
  haversineKm,
  isAirportNearbyEvent,
  matchScheduleCarriers,
  type CarrierFallbackFloors,
  type ReachableEvent,
  type TravelEventRow,
} from '../travel/reachability';
import {
  clearRouteDaysCache,
  dateOfEpochDay,
  epochDay,
  loadOriginSchedules,
  type OriginScheduleCacheEntry,
  type RouteDaysEntry,
} from '../travel/routeDays';
import { staysWidgetUrl, type StayTheme, type StayView } from '../travel/stay22';
import { viatorConfigured, viatorNearestCity, viatorProductsForCity, viatorWindowFor, type ViatorCity } from '../travel/viator';

export const travelRoutes = new Hono<{ Bindings: Env }>();

export const MAX_EVENTS_ORIGINS = 3;
export const MAX_CITIES_ORIGINS = 5;
const PLACES_MAX_DAYS_AHEAD = 90;
const DAY_MS = 86_400_000;
const HOUR_MS = 3_600_000;
const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const BASE64URL_RE = /^[A-Za-z0-9_-]+$/;
const EVENTS_CACHE_CONTROL = 'public, max-age=900';
const MAX_EPOCH_DAY_CACHE = 4096;
const REACH_MEMORY_TTL_MS = 15 * 60_000;
const REACH_MEMORY_MAX_ENTRIES = 200;

const hourEpochDayCache = new Map<number, number>();
const reachMemoryCache = new Map<string, { storedAt: number; data: ReachCache }>();
const originCandidatesCache = new Map<string, Destination[]>();

export function clearTravelMemoryCaches(): void {
  reachMemoryCache.clear();
  hourEpochDayCache.clear();
  originCandidatesCache.clear();
  clearRouteDaysCache();
  clearCitiesCache();
}

function warsawEpochDayOf(startMs: number): number {
  const hourKey = Math.floor(startMs / HOUR_MS);
  const cached = hourEpochDayCache.get(hourKey);
  if (cached !== undefined) return cached;
  const value = epochDay(warsawDateOf(startMs));
  if (hourEpochDayCache.size >= MAX_EPOCH_DAY_CACHE) hourEpochDayCache.clear();
  hourEpochDayCache.set(hourKey, value);
  return value;
}

export function isAirportGeo(tag: string, city: string, lat: number, lng: number): boolean {
  if (tag !== CONFIG.travel.tags.espn) return false;
  const airport = airportForCity(city);
  if (!airport) return false;
  return haversineKm(lat, lng, airport.lat, airport.lng) < CONFIG.travel.reachability.airportMatchKm;
}

function withVenueFlag(e: TravelEventRow): TravelEventRow & { venueIsAirport: boolean } {
  return { ...e, venueIsAirport: isAirportGeo(e.tag, e.city, e.lat, e.lng) };
}

interface BBox {
  swLat: number;
  swLng: number;
  neLat: number;
  neLng: number;
}

export interface EventsCursor {
  startMs: number;
  provider: string;
  externalId: string;
}

function toBase64Url(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(token: string): string | null {
  if (!BASE64URL_RE.test(token)) return null;
  const padded = token.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((token.length + 3) % 4);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
}

export function encodeEventsCursor(startMs: number, provider: string, externalId: string): string {
  return toBase64Url(`${startMs}|${provider}|${externalId}`);
}

export function decodeEventsCursor(raw: string | undefined): EventsCursor | null {
  if (!raw) return null;
  const decoded = fromBase64Url(raw);
  if (!decoded) return null;
  const p1 = decoded.indexOf('|');
  if (p1 <= 0) return null;
  const p2 = decoded.indexOf('|', p1 + 1);
  if (p2 <= p1 + 1) return null;
  const startMs = Number(decoded.slice(0, p1));
  const provider = decoded.slice(p1 + 1, p2);
  const externalId = decoded.slice(p2 + 1);
  if (!Number.isFinite(startMs) || !provider || !externalId) return null;
  return { startMs, provider, externalId };
}

function parseEventBound(raw: string | undefined, endOfDay: boolean): number {
  if (!raw) return NaN;
  if (ISO_DAY_RE.test(raw)) {
    return Date.parse(endOfDay ? `${raw}T23:59:59.999Z` : `${raw}T00:00:00Z`);
  }
  return Number(raw);
}

function parseBBox(q: Record<string, string | undefined>): BBox | null {
  const num = (v: string | undefined) => {
    if (v === undefined) return NaN;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };
  const swLat = num(q.sw_lat), swLng = num(q.sw_lng), neLat = num(q.ne_lat), neLng = num(q.ne_lng);
  if (!isFinite(swLat) || !isFinite(swLng) || !isFinite(neLat) || !isFinite(neLng)) return null;
  if (neLat <= swLat || neLng <= swLng) return null;
  if (Math.abs(swLat) > 90 || Math.abs(neLat) > 90 || Math.abs(swLng) > 180 || Math.abs(neLng) > 180) return null;
  return { swLat, swLng, neLat, neLng };
}

const CATALOGUE = buildCatalogue(new Date().toISOString());
const CATALOGUE_ETAG = `"${CATALOGUE.version}"`;

function stripEtagQuotes(tag: string): string {
  const clean = tag.trim().replace(/^W\//i, '');
  if (clean.startsWith('"') && clean.endsWith('"') && clean.length >= 2) {
    return clean.slice(1, -1);
  }
  return clean;
}

function catalogueEtagMatches(header: string | undefined, version: string): boolean {
  if (!header) return false;
  return header.split(',').some((part) => stripEtagQuotes(part) === version);
}

travelRoutes.get('/catalogue', (c) => {
  c.header('ETag', CATALOGUE_ETAG);
  c.header('Cache-Control', 'no-cache');
  if (catalogueEtagMatches(c.req.header('If-None-Match'), CATALOGUE.version)) return c.body(null, 304);
  return c.json(CATALOGUE);
});

travelRoutes.get('/cities', async (c) => {
  const q = c.req.query();
  const origins = parseOrigins(q.origins ?? q.origin, MAX_CITIES_ORIGINS);
  const day = q.day ?? '';
  if (!ISO_DAY_RE.test(day)) return c.json({ error: 'day required (YYYY-MM-DD)' }, 400);
  const json = await cityBreakJsonForDay(c.env.DB, origins, day);
  c.header('Cache-Control', EVENTS_CACHE_CONTROL);
  return c.body(json, 200, { 'Content-Type': 'application/json; charset=UTF-8' });
});

interface TagFilterResult {
  requested: boolean;
  tags: string[];
}

function parseRequestedTags(q: Record<string, string | undefined>): TagFilterResult {
  if (q.tags === undefined && q.tag === undefined) return { requested: false, tags: [] };
  const raw = String(q.tags ?? q.tag ?? '')
    .split(',')
    .map((t) => t.trim())
    .filter(Boolean);
  const valid = [...new Set(raw.filter((t) => CONFIG.travel.tags.set.has(t as TravelTag)))].sort();
  return { requested: true, tags: valid };
}

function buildTagSql(tags: string[]): { clause: string; binds: string[] } {
  if (tags.length === 0) return { clause: '', binds: [] };
  if (tags.length === 1) return { clause: 'AND tag = ?', binds: tags };
  return { clause: `AND tag IN (${tags.map(() => '?').join(', ')})`, binds: tags };
}

function buildCursorSql(cursor: EventsCursor | null): { clause: string; binds: Array<number | string> } {
  if (!cursor) return { clause: '', binds: [] };
  return {
    clause: 'AND (start_ms > ? OR (start_ms = ? AND (provider > ? OR (provider = ? AND external_id > ?))))',
    binds: [cursor.startMs, cursor.startMs, cursor.provider, cursor.provider, cursor.externalId],
  };
}

function applyPublicCacheHeader(c: Context<{ Bindings: Env }>): void {
  if (!c.req.header('Authorization')) c.header('Cache-Control', EVENTS_CACHE_CONTROL);
}

function bboxCachePart(bbox: BBox | null): string {
  if (!bbox) return '';
  return `${bbox.swLat.toFixed(2)},${bbox.swLng.toFixed(2)},${bbox.neLat.toFixed(2)},${bbox.neLng.toFixed(2)}`;
}

interface EventsPageMeta {
  nextCursor: string | null;
  hasMore: boolean;
  cacheScope: string;
}

async function queryEventsPage(
  db: D1Database,
  from: number,
  to: number,
  bbox: BBox | null,
  tags: string[],
  cursor: EventsCursor | null,
  limit: number,
): Promise<{ rows: TravelEventRow[]; hasMore: boolean; nextCursor: string | null }> {
  const effectiveFrom = cursor ? Math.max(from, cursor.startMs) : from;
  const bboxClause = bbox ? 'AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?' : '';
  const bboxBinds = bbox ? [bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng] : [];
  const tagSql = buildTagSql(tags);
  const cursorSql = buildCursorSql(cursor);
  const { results } = await db
    .prepare(
      `SELECT provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta
       FROM travel_events
       WHERE start_ms >= ? AND start_ms <= ?
       ${tagSql.clause}
       ${bboxClause}
       ${cursorSql.clause}
       ORDER BY start_ms ASC, provider ASC, external_id ASC
       LIMIT ?`,
    )
    .bind(effectiveFrom, to, ...tagSql.binds, ...bboxBinds, ...cursorSql.binds, limit + 1)
    .all<TravelEventRow>();
  const all = results ?? [];
  const hasMore = all.length > limit;
  const rows = hasMore ? all.slice(0, limit) : all;
  const last = hasMore ? rows[rows.length - 1] : null;
  const nextCursor = last ? encodeEventsCursor(last.start_ms, last.provider, last.external_id) : null;
  return { rows, hasMore, nextCursor };
}

travelRoutes.get('/events', async (c) => {
  const q = c.req.query();
  const wantsBbox = ['sw_lat', 'sw_lng', 'ne_lat', 'ne_lng'].some((k) => q[k] !== undefined);
  const bbox = wantsBbox ? parseBBox(q) : null;
  if (wantsBbox && !bbox) return c.json({ error: 'Invalid bbox' }, 400);
  const from = parseEventBound(q.from, false);
  const to = parseEventBound(q.to, true);
  if (!isFinite(from) || !isFinite(to) || to <= from) {
    return c.json({ error: 'Invalid or missing from/to (epoch ms)' }, 400);
  }
  if (to - from > CONFIG.travel.api.maxWindowMs) return c.json({ error: 'Window too large' }, 400);
  const cursor = q.cursor !== undefined ? decodeEventsCursor(q.cursor) : null;
  if (q.cursor !== undefined && !cursor) return c.json({ error: 'Invalid cursor' }, 400);

  const tagFilter = parseRequestedTags(q);
  if (tagFilter.requested && tagFilter.tags.length === 0) {
    applyPublicCacheHeader(c);
    return c.json({ events: [], enriched: true, next_cursor: null, has_more: false });
  }
  const limit = parseLimit(q.limit);
  const origins = parseOrigins(q.origins ?? q.origin, MAX_EVENTS_ORIGINS);
  const page = await queryEventsPage(c.env.DB, from, to, bbox, tagFilter.tags, cursor, limit);
  const events = page.rows.map(withVenueFlag);

  if (origins.length === 0) {
    applyPublicCacheHeader(c);
    return c.json({ events, enriched: true, next_cursor: page.nextCursor, has_more: page.hasMore });
  }
  const cacheScope = `${q.cursor ?? ''}:${limit}:${tagFilter.tags.join(',')}:${bboxCachePart(bbox)}`;
  return await enrichedEvents(c, events, origins, from, to, {
    nextCursor: page.nextCursor,
    hasMore: page.hasMore,
    cacheScope,
  });
});

interface Enrichment {
  airports: Record<string, string[]>;
  carriers: Record<string, Record<string, string[]>>;
  confirmed: Record<string, boolean>;
  knownRoutes: number;
}

function parseOrigins(raw: string | undefined, max: number): string[] {
  if (!raw) return [];
  const valid = raw
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter((code) => CONFIG.travel.api.iataPattern.test(code));
  return [...new Set(valid)].slice(0, max);
}

function dayBucket(ms: number): string {
  return dateOfEpochDay(Math.floor(ms / DAY_MS));
}

export function reachCacheKey(
  origins: string[],
  from: number,
  to: number,
  cacheScope = '',
): string {
  const sortedOrigins = [...origins].sort().join('+');
  const base = `reach2:${sortedOrigins}:${dayBucket(from)}:${dayBucket(to)}`;
  return cacheScope ? `${base}:${cacheScope}` : base;
}

interface ReachCache {
  airports: Record<string, string[]>;
  carriers: Record<string, Record<string, string[]>>;
  confirmed?: Record<string, boolean>;
}

function eventKey(event: TravelEventRow): string {
  return `${event.provider}:${event.external_id}`;
}

function candidatesForOrigin(origin: string): Destination[] {
  const cached = originCandidatesCache.get(origin);
  if (cached) return cached;
  const list = destinationsFrom(origin).filter((d) => d.providers.has('ryanair') || d.providers.has('wizzair'));
  originCandidatesCache.set(origin, list);
  return list;
}

function appendNearbyDestination(
  event: TravelEventRow,
  dest: Destination,
  nearby: Destination[],
): void {
  if (isAirportNearbyEvent(event, dest)) nearby.push(dest);
}

function findNearbyDestinations(candidates: Destination[], event: TravelEventRow): Destination[] {
  const nearby: Destination[] = [];
  for (const dest of candidates) {
    appendNearbyDestination(event, dest, nearby);
  }
  return nearby;
}

function matchDestinationCarriers(
  dest: Destination,
  eventEpoch: number,
  table: Map<string, RouteDaysEntry>,
  floors: CarrierFallbackFloors,
  acc: { reachable: string[]; carriers: Record<string, string[]>; confirmed: boolean },
): void {
  const match = matchScheduleCarriers(dest, eventEpoch, table.get(dest.iata), floors);
  if (match.carriers.length === 0) return;
  acc.reachable.push(dest.iata);
  acc.carriers[dest.iata] = match.carriers;
  if (match.confirmed) acc.confirmed = true;
}

function resolveEventReachability(
  event: TravelEventRow,
  candidates: Destination[],
  table: Map<string, RouteDaysEntry>,
  floors: CarrierFallbackFloors,
): ReachableEvent | null {
  const nearby = findNearbyDestinations(candidates, event);
  if (nearby.length === 0) return null;
  const eventEpoch = warsawEpochDayOf(event.start_ms);
  const acc = { reachable: [] as string[], carriers: {} as Record<string, string[]>, confirmed: false };
  for (const dest of nearby) {
    matchDestinationCarriers(dest, eventEpoch, table, floors, acc);
  }
  if (acc.reachable.length === 0) return null;
  return {
    ...event,
    reachableAirports: acc.reachable,
    reachableCarriers: acc.carriers,
    scheduleConfirmed: acc.confirmed,
  };
}

// Worker Free tier relies only on VPS-populated route_days to avoid 50-subrequest and 10 ms CPU limits.
function reachableEventsFromSchedule(
  origin: string,
  events: TravelEventRow[],
  entry: OriginScheduleCacheEntry | undefined,
  todayEpoch: number,
): { events: ReachableEvent[]; knownRoutes: number } {
  const candidates = candidatesForOrigin(origin);
  const table = entry?.byDest ?? new Map<string, RouteDaysEntry>();
  const floors = buildCarrierFallbackFloors(table, todayEpoch);
  const out = events
    .map((event) => resolveEventReachability(event, candidates, table, floors))
    .filter((resolved): resolved is ReachableEvent => resolved !== null);
  return { events: out, knownRoutes: table.size };
}

function mergeEventCarriers(
  target: Record<string, string[]>,
  incoming: Record<string, string[]>,
): void {
  for (const [iata, list] of Object.entries(incoming)) {
    target[iata] = [...new Set([...(target[iata] ?? []), ...list])];
  }
}

function mergeSingleOriginEvent(
  airports: Record<string, string[]>,
  carriers: Record<string, Record<string, string[]>>,
  confirmed: Record<string, boolean>,
  event: ReachableEvent,
): void {
  const key = eventKey(event);
  airports[key] = [...new Set([...(airports[key] ?? []), ...event.reachableAirports])];
  const merged = carriers[key] ?? {};
  mergeEventCarriers(merged, event.reachableCarriers);
  carriers[key] = merged;
  if (event.scheduleConfirmed) confirmed[key] = true;
}

function mergeOriginEvents(
  airports: Record<string, string[]>,
  carriers: Record<string, Record<string, string[]>>,
  confirmed: Record<string, boolean>,
  events: ReachableEvent[],
): void {
  for (const event of events) {
    mergeSingleOriginEvent(airports, carriers, confirmed, event);
  }
}

async function enrich(origins: string[], events: TravelEventRow[], db: D1Database): Promise<Enrichment> {
  const airports: Record<string, string[]> = {};
  const carriers: Record<string, Record<string, string[]>> = {};
  const confirmed: Record<string, boolean> = {};
  for (const event of events) {
    const key = eventKey(event);
    airports[key] = [];
    carriers[key] = {};
    confirmed[key] = false;
  }
  const todayEpoch = epochDay(todayWarsaw());
  const byOrigin = await loadOriginSchedules(db, origins);
  let knownRoutes = 0;
  for (const origin of origins) {
    const result = reachableEventsFromSchedule(origin, events, byOrigin.get(origin), todayEpoch);
    knownRoutes += result.knownRoutes;
    mergeOriginEvents(airports, carriers, confirmed, result.events);
  }
  return { airports, carriers, confirmed, knownRoutes };
}

function enrichSingleEvent(event: TravelEventRow, cache: ReachCache): ReachableEvent | null {
  const key = eventKey(event);
  const found = cache.airports[key];
  if (!found || found.length === 0) return null;
  const scheduleConfirmed = cache.confirmed ? cache.confirmed[key] === true : true;
  return {
    ...event,
    reachableAirports: found,
    reachableCarriers: cache.carriers[key] ?? {},
    scheduleConfirmed,
  };
}

function applyEnrichment(events: TravelEventRow[], cache: ReachCache): ReachableEvent[] {
  return events
    .map((event) => enrichSingleEvent(event, cache))
    .filter((event): event is ReachableEvent => event !== null);
}

function cacheCoversEvents(cached: unknown, events: TravelEventRow[]): cached is ReachCache {
  if (!cached || typeof cached !== 'object') return false;
  const airports = (cached as ReachCache).airports;
  if (!airports || typeof airports !== 'object') return false;
  return events.every((event) => Object.prototype.hasOwnProperty.call(airports, eventKey(event)));
}

function readReachMemoryCache(key: string, now: number): ReachCache | null {
  const hit = reachMemoryCache.get(key);
  if (!hit || now < hit.storedAt || now - hit.storedAt >= REACH_MEMORY_TTL_MS) return null;
  return hit.data;
}

function evictOldestReachCache(): void {
  const oldest = reachMemoryCache.keys().next().value;
  if (oldest !== undefined) reachMemoryCache.delete(oldest);
}

function writeReachMemoryCache(key: string, data: ReachCache, now: number): void {
  reachMemoryCache.delete(key);
  if (reachMemoryCache.size >= REACH_MEMORY_MAX_ENTRIES) evictOldestReachCache();
  reachMemoryCache.set(key, { storedAt: now, data });
}

async function enrichedEvents(
  c: Context<{ Bindings: Env }>,
  events: TravelEventRow[],
  origins: string[],
  from: number,
  to: number,
  meta: EventsPageMeta,
): Promise<Response> {
  const now = Date.now();
  const cacheKey = reachCacheKey(origins, from, to, meta.cacheScope);
  const cached = readReachMemoryCache(cacheKey, now);
  if (cacheCoversEvents(cached, events)) {
    applyPublicCacheHeader(c);
    return c.json({
      events: applyEnrichment(events, cached),
      enriched: true,
      next_cursor: meta.nextCursor,
      has_more: meta.hasMore,
    });
  }

  const result = await enrich(origins, events, c.env.DB);
  const payload: ReachCache = {
    airports: result.airports,
    carriers: result.carriers,
    confirmed: result.confirmed,
  };
  if (result.knownRoutes > 0) {
    writeReachMemoryCache(cacheKey, payload, now);
  }
  applyPublicCacheHeader(c);
  return c.json({
    events: applyEnrichment(events, payload),
    enriched: true,
    next_cursor: meta.nextCursor,
    has_more: meta.hasMore,
  });
}

function parseLimit(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return CONFIG.travel.api.defaultLimit;
  return Math.min(Math.floor(n), CONFIG.travel.api.maxLimit);
}

export function clampPlacesDay(raw: string | undefined): string {
  const today = todayWarsaw();
  if (!raw || !ISO_DAY_RE.test(raw)) return today;
  if (raw < today) return today;
  const maxDay = addDaysWarsaw(today, PLACES_MAX_DAYS_AHEAD);
  return raw > maxDay ? maxDay : raw;
}

travelRoutes.get('/places', async (c) => {
  const q = c.req.query();
  const kind = q.kind ?? '';
  if (!isPlaceKind(kind)) {
    return c.json({ error: 'kind must be attraction' }, 400);
  }
  const lat = Number(q.lat);
  const lng = Number(q.lng);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180) {
    return c.json({ error: 'valid lat and lng required' }, 400);
  }
  const offset = Math.max(0, Number(q.offset) || 0);
  const limit = Number(q.limit) > 0 ? Math.floor(Number(q.limit)) : 15;
  const day = clampPlacesDay(q.day);
  try {
    const viator = await viatorAttractions(c.env, lat, lng, day, offset, limit);
    return c.json(viator);
  } catch (error) {
    console.error(`viator places failed: ${(error as Error).message}`);
    return c.json({ error: 'Places unavailable' }, 503);
  }
});

const noPlaces = { places: [] as TravelPlace[], total: 0, hasMore: false };

// Attractions never fall back to the local catalogue because invented places with external links are worse than an empty section.
async function viatorAttractions(
  env: Env,
  lat: number,
  lng: number,
  day: string | undefined,
  offset: number,
  limit: number,
): Promise<{ places: TravelPlace[]; total: number; hasMore: boolean }> {
  if (!viatorConfigured(env)) return noPlaces;
  const city = await viatorNearestCity(env.DB, lat, lng);
  if (!city) return noPlaces;
  const window = viatorWindowFor(day);
  const { places, total } = await viatorProductsForCity(env.DB, env, city.destinationId, window, offset, limit);
  return {
    places: places.map((p) => ({
      id: p.productCode,
      kind: 'attraction' as const,
      name: p.title,
      image: p.imageUrl ?? '',
      price: p.fromPrice === null ? 0 : Math.round(p.fromPrice),
      currency: p.currency ?? CONFIG.travel.viator.currency,
      address: city.name,
      lat: city.lat ?? lat,
      lng: city.lng ?? lng,
      link: p.productUrl,
      rating: p.rating ?? undefined,
      reviews: p.reviewCount ?? undefined,
      source: CONFIG.travel.viator.provider,
      durationMinutes: p.durationMinutes ?? undefined,
      badges: p.badges,
    })),
    total,
    hasMore: offset + places.length < total,
  };
}

function flightRoute(q: Record<string, string | undefined>): { origin: string; destination: string } | null {
  const origin = q.origin?.toUpperCase() ?? '';
  const destination = q.destination?.toUpperCase() ?? '';
  if (!CONFIG.travel.api.iataPattern.test(origin) || !CONFIG.travel.api.iataPattern.test(destination)) return null;
  return { origin, destination };
}

function fetchCarrierWindow(
  airline: 'ryanair' | 'wizzair',
  origin: string,
  destination: string,
  month: string,
  eventDay: string,
  db: D1Database,
) {
  if (month) {
    return airline === 'ryanair'
      ? fetchRyanairMonth(origin, destination, month, db)
      : fetchWizzairMonth(origin, destination, month, db);
  }
  return airline === 'ryanair'
    ? fetchRyanairWindow(origin, destination, eventDay, db)
    : fetchWizzairWindow(origin, destination, eventDay, db);
}

async function flightHandler(c: Context<{ Bindings: Env }>, airline: 'ryanair' | 'wizzair'): Promise<Response> {
  const q = c.req.query();
  const route = flightRoute(q);
  if (!route) return c.json({ error: 'origin and destination required (IATA)' }, 400);
  const month = q.month ?? '';
  const eventDay = q.eventDay ?? '';
  if (!month && !ISO_DAY_RE.test(eventDay)) return c.json({ error: 'eventDay or month required' }, 400);
  if (month && !/^\d{4}-\d{2}-01$/.test(month)) return c.json({ error: 'month must be YYYY-MM-01' }, 400);
  try {
    const window = await fetchCarrierWindow(airline, route.origin, route.destination, month, eventDay, c.env.DB);
    return c.json(window);
  } catch (e) {
    const detail = (e as Error).message;
    // Capture explicitly because this handler returns 502 instead of throwing to the Worker boundary.
    if (isInitialized()) captureException(e, { tags: { area: 'travel/flights', carrier: airline } });
    await alertFlightFailure(c.env, airline, detail);
    return c.json({ error: detail }, 502);
  }
}

travelRoutes.get('/flights/ryanair', (c) => flightHandler(c, 'ryanair'));
travelRoutes.get('/flights/wizzair', (c) => flightHandler(c, 'wizzair'));

interface BusParams {
  fromCity: string;
  toCity: string;
  eventDay: string;
}

function busParams(q: Record<string, string | undefined>): BusParams | null {
  const fromCity = (q.fromCity ?? '').trim();
  const toCity = (q.toCity ?? '').trim();
  const eventDay = q.eventDay ?? '';
  if (!fromCity || !toCity || !ISO_DAY_RE.test(eventDay)) return null;
  return { fromCity, toCity, eventDay };
}

travelRoutes.get('/bus/flixbus', async (c) => {
  const params = busParams(c.req.query());
  if (!params) return c.json({ error: 'fromCity, toCity and eventDay (YYYY-MM-DD) required' }, 400);
  try {
    const [from, to] = await Promise.all([resolveBusCity(c.env.DB, params.fromCity), resolveBusCity(c.env.DB, params.toCity)]);
    if (!from || !to) return c.json({ offers: [], from, to, available: false });
    const offers = await fetchBusDay(c.env.DB, from.id, to.id, params.eventDay);
    const bookUrl = await signRedirect(c.env, 'bus', busBookingUrl(from.id, to.id, params.eventDay));
    return c.json({ offers, from, to, bookUrl, available: offers.length > 0 });
  } catch (e) {
    await alertFlightFailure(c.env, 'flixbus', (e as Error).message);
    return c.json({ error: (e as Error).message }, 502);
  }
});

travelRoutes.get('/car-link', async (c) => {
  const q = c.req.query();
  const iata = (q.iata ?? '').toUpperCase();
  if (!/^[A-Z]{3}$/.test(iata)) return c.json({ error: 'iata required' }, 400);
  const url = await signRedirect(c.env, 'car', carRentalUrl(iata, q.from, q.to));
  return c.json({ url, price: carRentalPrice(iata) });
});

travelRoutes.get('/luggage-link', async (c) => {
  const q = c.req.query();
  const cityId = cityIdFor(q.city ?? '');
  const iata = (q.iata ?? '').toUpperCase();
  const airportCity = /^[A-Z]{3}$/.test(iata) ? cityForAirport(iata) : null;
  const from = isDay(q.from) ? q.from : undefined;
  const to = isDay(q.to) ? q.to : undefined;
  const order = q.prefer === 'airport' ? [airportCity, cityId] : [cityId, airportCity];
  const chosen = order.find((id) => id !== null && id !== '' && luggageSlug(id)) ?? null;
  const url = await signRedirect(c.env, 'luggage', luggageUrl(chosen, from, to));
  return c.json({ url, price: luggagePrice(chosen ?? cityId ?? '') });
});

function isDay(value: string | undefined): value is string {
  return typeof value === 'string' && ISO_DAY_RE.test(value);
}

interface StayAnchor {
  lat: number | undefined;
  lng: number | undefined;
  address: string | undefined;
}

function anchorFromCity(city: ViatorCity | null, address: string): StayAnchor {
  if (city?.lat == null || city?.lng == null) return { lat: undefined, lng: undefined, address };
  return { lat: city.lat, lng: city.lng, address: undefined };
}

async function resolveNearCityAnchor(
  db: D1Database,
  nearLat: number,
  nearLng: number,
  address: string,
): Promise<StayAnchor> {
  try {
    const city = await viatorNearestCity(db, nearLat, nearLng);
    return anchorFromCity(city, address);
  } catch (error) {
    console.error(`stays anchor lookup failed: ${(error as Error).message}`);
    return { lat: nearLat, lng: nearLng, address: undefined };
  }
}

async function resolveStayAnchor(
  db: D1Database,
  q: Record<string, string | undefined>,
  hasCoordinates: boolean,
  lat: number,
  lng: number,
  address: string,
): Promise<StayAnchor> {
  if (hasCoordinates) return { lat, lng, address: undefined };
  const nearLat = Number(q.nearLat);
  const nearLng = Number(q.nearLng);
  const nearValid = Number.isFinite(nearLat) && Number.isFinite(nearLng) && Math.abs(nearLat) <= 90 && Math.abs(nearLng) <= 180;
  if (!nearValid) return { lat: undefined, lng: undefined, address };
  return resolveNearCityAnchor(db, nearLat, nearLng, address);
}

travelRoutes.get('/stays-widget', async (c) => {
  const q = c.req.query();
  const aid = c.env.STAY22_AID;
  if (!aid) return c.json({ error: 'STAY22_AID is not configured' }, 500);

  if (!ISO_DAY_RE.test(q.checkin ?? '') || !ISO_DAY_RE.test(q.checkout ?? '')) {
    return c.json({ error: 'checkin and checkout must be YYYY-MM-DD' }, 400);
  }
  const checkin = q.checkin as string;
  const checkout = (q.checkout as string) > checkin ? (q.checkout as string) : addDaysWarsaw(checkin, 1);

  const lat = Number(q.lat);
  const lng = Number(q.lng);
  const hasCoordinates = Number.isFinite(lat) && Number.isFinite(lng) && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;
  const address = (q.address ?? '').trim().slice(0, 120);
  if (!hasCoordinates && !address) {
    return c.json({ error: 'lat/lng or address required' }, 400);
  }

  const anchor = await resolveStayAnchor(c.env.DB, q, hasCoordinates, lat, lng, address);
  const theme: StayTheme = q.theme === 'dark' ? 'dark' : 'light';
  const view: StayView = q.view === 'full' ? 'full' : 'mini';
  const priceper = q.priceper === 'total' ? 'total' : q.priceper === 'nightly' ? 'nightly' : undefined;
  const url = staysWidgetUrl(aid, {
    lat: anchor.lat,
    lng: anchor.lng,
    address: anchor.address,
    checkin,
    checkout,
    theme,
    view,
    priceper,
    minstars: clampInt(q.minstars, 0, 5),
    minguest: clampInt(q.minguest, 0, 100),
    adults: clampInt(q.adults, 0, 6) ?? 1,
    minPrice: clampInt(q.min, 0, 100000),
    maxPrice: clampInt(q.max, 0, 100000),
    zoom: clampInt(q.zoom, 4, 16),
  });
  return c.json({ url });
});

function clampInt(raw: string | undefined, min: number, max: number): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return rounded > min && rounded <= max ? rounded : undefined;
}
