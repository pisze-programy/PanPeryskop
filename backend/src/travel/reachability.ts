import { CONFIG } from '../config/index';
import { addDaysWarsaw, todayWarsaw, warsawDateOf } from '../seed/core/dates';
import { destinationsFrom, type Destination } from './airports';
import { fetchRyanairAvailabilities, fetchWizzairFlyingDays } from './flightsApi';
import {
  epochDay,
  fallbackFloorForTable,
  isWindowPastPublishedSchedule,
  loadRouteDays,
  windowHasFlightsEpochDay,
  type PackedSchedule,
  type RouteDaysEntry,
} from './routeDays';

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const NEARBY_KM = CONFIG.travel.reachability.nearbyKm;
// 1 degree latitude is ~111.2 km; 0.1 degree margin prevents false misses near the 200 km boundary.
const LAT_DELTA_DEG = NEARBY_KM / 111.0 + 0.1;

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

export function isWithinDeltaBox(lat: number, lng: number, destLat: number, destLng: number): boolean {
  if (Math.abs(destLat - lat) > LAT_DELTA_DEG) return false;
  const maxAbsLat = Math.min(80, Math.abs(lat) + LAT_DELTA_DEG);
  const cosLat = Math.max(0.15, Math.cos((maxAbsLat * Math.PI) / 180));
  return Math.abs(destLng - lng) <= LAT_DELTA_DEG / cosLat;
}

export function isAirportNearbyEvent(
  event: { lat: number; lng: number },
  dest: { lat: number; lng: number },
): boolean {
  if (!isWithinDeltaBox(event.lat, event.lng, dest.lat, dest.lng)) return false;
  return haversineKm(event.lat, event.lng, dest.lat, dest.lng) <= NEARBY_KM;
}

export interface TravelEventRow {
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
  reachableAirports?: string[];
  reachableCarriers?: Record<string, string[]>;
  scheduleConfirmed?: boolean;
}

export interface ReachableEvent extends TravelEventRow {
  reachableAirports: string[];
  reachableCarriers: Record<string, string[]>;
  scheduleConfirmed?: boolean;
}

export interface ReachabilityResult {
  events: ReachableEvent[];
  okRoutes: number;
  failedRoutes: number;
}

export function windowHasFlights(flyingDays: Set<string>, eventDay: string): boolean {
  const anyDay = (offsets: number[]) => offsets.some((o) => flyingDays.has(addDaysWarsaw(eventDay, o)));
  return anyDay([...CONFIG.travel.reachability.outboundOffsets]) && anyDay([...CONFIG.travel.reachability.returnOffsets]);
}

function addNearbyForEvent(
  candidates: Destination[],
  event: { lat: number; lng: number },
  byIata: Map<string, Destination>,
): void {
  for (const dest of candidates.filter((d) => isAirportNearbyEvent(event, d))) {
    byIata.set(dest.iata, dest);
  }
}

export function nearbyCandidates(candidates: Destination[], events: { lat: number; lng: number }[]): Destination[] {
  const byIata = new Map<string, Destination>();
  for (const e of events) {
    addNearbyForEvent(candidates, e, byIata);
  }
  return [...byIata.values()];
}

interface Route {
  dest: Destination;
  eventDay: string;
}

export function routeKey(route: Route): string {
  return `${route.dest.iata}|${route.eventDay}`;
}

interface RouteDays {
  ryanair: Set<string>;
  wizzair: Set<string>;
}

export function reachableCarriers(days: RouteDays, eventDay: string): Array<'ryanair' | 'wizzair'> {
  const out: Array<'ryanair' | 'wizzair'> = [];
  if (windowHasFlights(days.ryanair, eventDay)) out.push('ryanair');
  if (windowHasFlights(days.wizzair, eventDay)) out.push('wizzair');
  return out;
}

export interface CarrierScheduleMatch {
  carriers: Array<'ryanair' | 'wizzair'>;
  confirmed: boolean;
}

export interface CarrierFallbackFloors {
  ryanair: number;
  wizzair: number;
}

export function buildCarrierFallbackFloors(
  table: Map<string, RouteDaysEntry>,
  todayEpoch = epochDay(todayWarsaw()),
): CarrierFallbackFloors {
  return {
    ryanair: fallbackFloorForTable(table, 'ryanair', todayEpoch),
    wizzair: fallbackFloorForTable(table, 'wizzair', todayEpoch),
  };
}

type SingleCarrierOutcome = 'confirmed' | 'fallback' | 'none';

function checkPublishedSchedule(schedule: PackedSchedule, eventEpochDay: number): SingleCarrierOutcome {
  if (windowHasFlightsEpochDay(schedule, eventEpochDay)) return 'confirmed';
  return isWindowPastPublishedSchedule(schedule, eventEpochDay) ? 'fallback' : 'none';
}

function checkSingleCarrierSchedule(
  dest: Destination,
  carrier: 'ryanair' | 'wizzair',
  schedule: PackedSchedule | null,
  eventEpochDay: number,
  fallbackFloor: number,
): SingleCarrierOutcome {
  if (!dest.providers.has(carrier)) return 'none';
  if (schedule) return checkPublishedSchedule(schedule, eventEpochDay);
  const maxReturn = eventEpochDay + Math.max(...CONFIG.travel.reachability.returnOffsets);
  return maxReturn >= fallbackFloor ? 'fallback' : 'none';
}

export function matchScheduleCarriers(
  dest: Destination,
  eventEpochDay: number,
  entry: RouteDaysEntry | undefined,
  floors: CarrierFallbackFloors,
): CarrierScheduleMatch {
  const ryanair = checkSingleCarrierSchedule(dest, 'ryanair', entry?.ryanair ?? null, eventEpochDay, floors.ryanair);
  const wizzair = checkSingleCarrierSchedule(dest, 'wizzair', entry?.wizzair ?? null, eventEpochDay, floors.wizzair);
  const carriers: Array<'ryanair' | 'wizzair'> = [];
  if (ryanair !== 'none') carriers.push('ryanair');
  if (wizzair !== 'none') carriers.push('wizzair');
  return { carriers, confirmed: ryanair === 'confirmed' || wizzair === 'confirmed' };
}

async function addCarrierDays(
  dest: Destination,
  carrier: 'ryanair' | 'wizzair',
  origin: string,
  eventDay: string,
  db: D1Database,
): Promise<Set<string>> {
  if (!dest.providers.has(carrier)) return new Set<string>();
  const days = carrier === 'ryanair'
    ? await fetchRyanairAvailabilities(db, origin, dest.iata)
    : await fetchWizzairFlyingDays(origin, dest.iata, eventDay, db);
  return new Set(days);
}

async function routeFlyingDays(origin: string, route: Route, db: D1Database): Promise<RouteDays> {
  const [ryanair, wizzair] = await Promise.all([
    addCarrierDays(route.dest, 'ryanair', origin, route.eventDay, db),
    addCarrierDays(route.dest, 'wizzair', origin, route.eventDay, db),
  ]);
  return { ryanair, wizzair };
}

async function withRetry<T>(fn: () => Promise<T>, attempt = 0): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    if (attempt >= CONFIG.travel.flights.routeRetries - 1) throw error;
    await sleep(300 * (attempt + 1) + Math.random() * 200);
    return withRetry(fn, attempt + 1);
  }
}

async function mapPool<T>(items: T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  let cursor = 0;
  const runner = async () => {
    while (cursor < items.length) {
      const index = cursor++;
      await worker(items[index]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runner));
}

function recordEventNearby(
  event: TravelEventRow,
  candidates: Destination[],
  nearbyByEvent: Map<TravelEventRow, Destination[]>,
  dests: Set<string>,
): void {
  const nearby = nearbyCandidates(candidates, [event]);
  if (nearby.length === 0) return;
  nearbyByEvent.set(event, nearby);
  nearby.forEach((d) => dests.add(d.iata));
}

function collectNearby(origin: string, events: TravelEventRow[]): {
  nearbyByEvent: Map<TravelEventRow, Destination[]>;
  dests: string[];
} {
  const candidates = destinationsFrom(origin).filter((d) => d.providers.has('ryanair') || d.providers.has('wizzair'));
  const nearbyByEvent = new Map<TravelEventRow, Destination[]>();
  const dests = new Set<string>();
  for (const event of events) {
    recordEventNearby(event, candidates, nearbyByEvent, dests);
  }
  return { nearbyByEvent, dests: [...dests] };
}

function isMissingSchedule(dest: Destination, entry: RouteDaysEntry | undefined): boolean {
  const missingRyanair = dest.providers.has('ryanair') && entry?.ryanair == null;
  const missingWizzair = dest.providers.has('wizzair') && entry?.wizzair == null;
  return missingRyanair || missingWizzair;
}

function addFallbackRouteForDest(
  dest: Destination,
  eventDay: string,
  table: Map<string, RouteDaysEntry>,
  seen: Set<string>,
  fallback: Route[],
): void {
  if (!isMissingSchedule(dest, table.get(dest.iata))) return;
  const route: Route = { dest, eventDay };
  const key = routeKey(route);
  if (seen.has(key)) return;
  seen.add(key);
  fallback.push(route);
}

function collectFallbackRoutesForEvent(
  event: TravelEventRow,
  nearby: Destination[],
  table: Map<string, RouteDaysEntry>,
  seen: Set<string>,
  fallback: Route[],
): void {
  const eventDay = warsawDateOf(event.start_ms);
  for (const dest of nearby) {
    addFallbackRouteForDest(dest, eventDay, table, seen, fallback);
  }
}

function resolveDestFromSources(
  dest: Destination,
  eventDay: string,
  eventEpochDay: number,
  table: Map<string, RouteDaysEntry>,
  floors: CarrierFallbackFloors,
  liveDays: Map<string, RouteDays | null>,
): CarrierScheduleMatch {
  const live = liveDays.get(routeKey({ dest, eventDay }));
  if (live) {
    const carriers = reachableCarriers(live, eventDay);
    return { carriers, confirmed: carriers.length > 0 };
  }
  return matchScheduleCarriers(dest, eventEpochDay, table.get(dest.iata), floors);
}

function applyDestReachability(
  dest: Destination,
  eventDay: string,
  eventEpoch: number,
  table: Map<string, RouteDaysEntry>,
  floors: CarrierFallbackFloors,
  liveDays: Map<string, RouteDays | null>,
  acc: { reachable: string[]; carriers: Record<string, string[]>; confirmed: boolean },
): void {
  const match = resolveDestFromSources(dest, eventDay, eventEpoch, table, floors, liveDays);
  if (match.carriers.length === 0) return;
  acc.reachable.push(dest.iata);
  acc.carriers[dest.iata] = match.carriers;
  if (match.confirmed) acc.confirmed = true;
}

function buildReachableEvent(
  event: TravelEventRow,
  nearby: Destination[],
  table: Map<string, RouteDaysEntry>,
  floors: CarrierFallbackFloors,
  liveDays: Map<string, RouteDays | null>,
): ReachableEvent | null {
  const eventDay = warsawDateOf(event.start_ms);
  const eventEpoch = epochDay(eventDay);
  const acc = { reachable: [] as string[], carriers: {} as Record<string, string[]>, confirmed: false };
  for (const dest of nearby) {
    applyDestReachability(dest, eventDay, eventEpoch, table, floors, liveDays, acc);
  }
  if (acc.reachable.length === 0) return null;
  return { ...event, reachableAirports: acc.reachable, reachableCarriers: acc.carriers, scheduleConfirmed: acc.confirmed };
}

export async function reachableEvents(origin: string, events: TravelEventRow[], db: D1Database): Promise<ReachabilityResult> {
  const { nearbyByEvent, dests } = collectNearby(origin, events);
  const table = await loadRouteDays(db, origin, dests);
  const floors = buildCarrierFallbackFloors(table);

  const fallback: Route[] = [];
  const seenFallback = new Set<string>();
  for (const [event, nearby] of nearbyByEvent) {
    collectFallbackRoutesForEvent(event, nearby, table, seenFallback, fallback);
  }

  const liveDays = new Map<string, RouteDays | null>();
  let okRoutes = table.size;
  let failedRoutes = 0;
  await mapPool(fallback, CONFIG.travel.flights.routeConcurrency, async (route) => {
    try {
      liveDays.set(routeKey(route), await withRetry(() => routeFlyingDays(origin, route, db)));
      okRoutes += 1;
    } catch {
      liveDays.set(routeKey(route), null);
      failedRoutes += 1;
    }
  });

  const out = [...nearbyByEvent.entries()]
    .map(([event, nearby]) => buildReachableEvent(event, nearby, table, floors, liveDays))
    .filter((resolved): resolved is ReachableEvent => resolved !== null);
  return { events: out, okRoutes, failedRoutes };
}
