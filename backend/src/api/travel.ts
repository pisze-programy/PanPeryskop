import { CONFIG, type TravelTag } from '../config/index';
import { Hono, type Context } from 'hono';
import { isPlaceKind, type TravelPlace } from '../travel/places';
import { airportForCity, destinationsFrom, type Destination } from '../travel/airports';
import { fetchRyanairMonth, fetchRyanairWindow, fetchWizzairMonth, fetchWizzairWindow, readFlightCache, writeFlightCache } from '../travel/flightsApi';
import { busBookingUrl, fetchBusDay, resolveBusCity } from '../travel/flixbus';
import { signRedirect } from '../analytics/redirect';
import { haversineKm, nearbyCandidates, reachableCarriers, type ReachableEvent, type TravelEventRow } from '../travel/reachability';
import { loadRouteDays, type RouteDaysEntry } from '../travel/routeDays';
import { buildCatalogue } from '../travel/catalogue';
import { cityBreakForDay } from '../travel/cities';
import { viatorNearestCity, viatorProductsForCity, viatorConfigured, viatorWindowFor } from '../travel/viator';
import { staysWidgetUrl, type StayTheme, type StayView } from '../travel/stay22';
import { carRentalPrice, carRentalUrl } from '../travel/qeeq';
import { cityForAirport, cityIdFor, luggagePrice, luggageSlug, luggageUrl } from '../travel/radical';
import { alertFlightFailure } from '../travel/alerts';
import { addDaysWarsaw, todayWarsaw, warsawDateOf } from '../seed/core/dates';
import { captureException, isInitialized } from '@sentry/cloudflare';

export const travelRoutes = new Hono<{ Bindings: Env }>();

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

travelRoutes.get('/catalogue', (c) => {
  if (c.req.header('If-None-Match') === CATALOGUE_ETAG) return c.body(null, 304);
  c.header('ETag', CATALOGUE_ETAG);
  c.header('Cache-Control', 'no-cache');
  return c.json(CATALOGUE);
});

export const MAX_EVENTS_ORIGINS = 3;
export const MAX_CITIES_ORIGINS = 5;
const PLACES_MAX_DAYS_AHEAD = 90;

// Empty origins is a valid request: every city comes back unreachable, which is
// the "ignore the day" variant the app can switch to.
travelRoutes.get('/cities', async (c) => {
  const q = c.req.query();
  const origins = parseOrigins(q.origins ?? q.origin, MAX_CITIES_ORIGINS);
  const day = q.day ?? '';
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return c.json({ error: 'day required (YYYY-MM-DD)' }, 400);
  const { cities, airports } = await cityBreakForDay(c.env.DB, origins, day);
  return c.json({ cities, airports });
});

travelRoutes.get('/events', async (c) => {
  const q = c.req.query();
  const wantsBbox = ['sw_lat', 'sw_lng', 'ne_lat', 'ne_lng'].some((k) => q[k] !== undefined);
  const bbox = wantsBbox ? parseBBox(q) : null;
  if (wantsBbox && !bbox) return c.json({ error: 'Invalid bbox' }, 400);
  const from = Number(q.from);
  const to = Number(q.to);
  if (!isFinite(from) || !isFinite(to) || to <= from) return c.json({ error: 'Invalid or missing from/to (epoch ms)' }, 400);
  if (to - from > CONFIG.travel.api.maxWindowMs) return c.json({ error: 'Window too large' }, 400);
  const hasTagFilter = q.tags !== undefined || q.tag !== undefined;
  let tagCond = '';
  let tagBinds: string[] = [];
  if (hasTagFilter) {
    const requested = String(q.tags ?? q.tag ?? '')
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);
    const tags = requested.filter((t) => CONFIG.travel.tags.set.has(t as TravelTag));
    if (tags.length === 0) return c.json({ events: [] });
    tagCond = 'AND (' + tags.map(() => 'tag = ?').join(' OR ') + ')';
    tagBinds = tags;
  }
  const limit = parseLimit(q.limit);
  const origins = parseOrigins(q.origins ?? q.origin, MAX_EVENTS_ORIGINS);

  const bboxCond = bbox ? 'AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ?' : '';
  const bboxBinds = bbox ? [bbox.swLat, bbox.neLat, bbox.swLng, bbox.neLng] : [];
  const { results } = await c.env.DB
    .prepare(
      `SELECT provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta
       FROM travel_events
       WHERE 1=1 ${bboxCond}
       AND start_ms >= ? AND start_ms <= ?
       ${tagCond}
       ORDER BY start_ms
       LIMIT ${limit}`
    )
    .bind(...bboxBinds, from, to, ...tagBinds)
    .all<{ city: string }>();

  const events = ((results ?? []) as TravelEventRow[]).map(withVenueFlag);

  if (origins.length === 0) {
    return c.json({ events, enriched: true });
  }
  return await enrichedEvents(c, events, origins, from, to);
});

interface Enrichment {
  airports: Record<string, string[]>;
  carriers: Record<string, Record<string, string[]>>;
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

function reachCacheKey(origins: string[], from: number, to: number): string {
  return `reach2:${origins.join('+')}:${from}:${to}`;
}

interface ReachCache {
  airports: Record<string, string[]>;
  carriers: Record<string, Record<string, string[]>>;
}

function recordNearbyEvent(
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

function collectNearbyByEvent(
  origin: string,
  events: TravelEventRow[],
): { nearbyByEvent: Map<TravelEventRow, Destination[]>; dests: string[] } {
  const candidates = destinationsFrom(origin).filter((d) => d.providers.has('ryanair') || d.providers.has('wizzair'));
  const nearbyByEvent = new Map<TravelEventRow, Destination[]>();
  const dests = new Set<string>();
  for (const event of events) recordNearbyEvent(event, candidates, nearbyByEvent, dests);
  return { nearbyByEvent, dests: [...dests] };
}

function matchDestinationCarriers(
  dest: Destination,
  eventDay: string,
  table: Map<string, RouteDaysEntry>,
  reachable: string[],
  carriers: Record<string, string[]>,
): void {
  const entry = table.get(dest.iata);
  if (!entry) return;
  const days = {
    ryanair: entry.ryanair ?? new Set<string>(),
    wizzair: entry.wizzair ?? new Set<string>(),
  };
  const serving = reachableCarriers(days, eventDay);
  if (serving.length === 0) return;
  reachable.push(dest.iata);
  carriers[dest.iata] = serving;
}

function resolveEventReachability(
  event: TravelEventRow,
  nearby: Destination[],
  table: Map<string, RouteDaysEntry>,
): ReachableEvent | null {
  const eventDay = warsawDateOf(event.start_ms);
  const reachable: string[] = [];
  const carriers: Record<string, string[]> = {};
  for (const dest of nearby) {
    matchDestinationCarriers(dest, eventDay, table, reachable, carriers);
  }
  if (reachable.length === 0) return null;
  return { ...event, reachableAirports: reachable, reachableCarriers: carriers };
}

// Worker Free tier relies only on VPS-populated route_days to avoid 50-subrequest and 10 ms CPU limits.
async function reachableEventsFromTable(
  origin: string,
  events: TravelEventRow[],
  db: D1Database,
): Promise<{ events: ReachableEvent[]; knownRoutes: number }> {
  const { nearbyByEvent, dests } = collectNearbyByEvent(origin, events);
  const table = await loadRouteDays(db, origin, dests);
  const out = [...nearbyByEvent.entries()]
    .map(([event, nearby]) => resolveEventReachability(event, nearby, table))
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

function mergeOriginEvents(
  airports: Record<string, string[]>,
  carriers: Record<string, Record<string, string[]>>,
  events: ReachableEvent[],
): void {
  for (const event of events) {
    const key = `${event.provider}:${event.external_id}`;
    airports[key] = [...new Set([...(airports[key] ?? []), ...event.reachableAirports])];
    const merged = carriers[key] ?? {};
    mergeEventCarriers(merged, event.reachableCarriers);
    carriers[key] = merged;
  }
}

async function enrich(origins: string[], events: TravelEventRow[], db: D1Database): Promise<Enrichment> {
  const airports: Record<string, string[]> = {};
  const carriers: Record<string, Record<string, string[]>> = {};
  for (const event of events) {
    const key = `${event.provider}:${event.external_id}`;
    airports[key] = [];
    carriers[key] = {};
  }
  const results = await Promise.all(origins.map((origin) => reachableEventsFromTable(origin, events, db)));
  let knownRoutes = 0;
  for (const result of results) {
    knownRoutes += result.knownRoutes;
    mergeOriginEvents(airports, carriers, result.events);
  }
  return { airports, carriers, knownRoutes };
}

function enrichSingleEvent(event: TravelEventRow, cache: ReachCache): ReachableEvent | null {
  const key = `${event.provider}:${event.external_id}`;
  const found = cache.airports[key];
  if (!found || found.length === 0) return null;
  return { ...event, reachableAirports: found, reachableCarriers: cache.carriers[key] ?? {} };
}

function applyEnrichment(events: TravelEventRow[], cache: ReachCache): ReachableEvent[] {
  return events
    .map((event) => enrichSingleEvent(event, cache))
    .filter((event): event is ReachableEvent => event !== null);
}

async function enrichedEvents(
  c: Context<{ Bindings: Env }>,
  events: TravelEventRow[],
  origins: string[],
  from: number,
  to: number,
): Promise<Response> {
  const db = c.env.DB;
  const cacheKey = reachCacheKey(origins, from, to);
  const cached = await readFlightCache(db, cacheKey);
  if (cached) return c.json({ events: applyEnrichment(events, cached as ReachCache), enriched: true });

  const result = await enrich(origins, events, db);
  if (result.knownRoutes > 0) {
    const payload: ReachCache = { airports: result.airports, carriers: result.carriers };
    await writeFlightCache(db, cacheKey, payload, CONFIG.travel.flights.enrichTtlMs);
  }
  return c.json({ events: applyEnrichment(events, { airports: result.airports, carriers: result.carriers }), enriched: true });
}

function parseLimit(raw: string | undefined): number {
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? Math.min(Math.floor(n), CONFIG.travel.api.maxLimit) : CONFIG.travel.api.maxLimit;
}

export function clampPlacesDay(raw: string | undefined): string {
  const today = todayWarsaw();
  if (!raw || !/^\d{4}-\d{2}-\d{2}$/.test(raw)) return today;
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
  const viator = await viatorAttractions(c.env, lat, lng, day, offset, limit);
  return c.json(viator);
});

const noPlaces = { places: [] as TravelPlace[], total: 0, hasMore: false };

// Attractions never fall back to the local catalogue: invented places with
// GetYourGuide links are worse than an empty section.
async function viatorAttractions(
  env: Env,
  lat: number,
  lng: number,
  day: string | undefined,
  offset: number,
  limit: number,
): Promise<{ places: TravelPlace[]; total: number; hasMore: boolean }> {
  if (!viatorConfigured(env)) return noPlaces;
  try {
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
  } catch (error) {
    console.error(`viator places failed: ${(error as Error).message}`);
    return noPlaces;
  }
}

function flightRoute(q: Record<string, string | undefined>): { origin: string; destination: string } | null {
  const origin = q.origin?.toUpperCase() ?? '';
  const destination = q.destination?.toUpperCase() ?? '';
  if (!CONFIG.travel.api.iataPattern.test(origin) || !CONFIG.travel.api.iataPattern.test(destination)) return null;
  return { origin, destination };
}

async function flightHandler(c: Context<{ Bindings: Env }>, airline: 'ryanair' | 'wizzair'): Promise<Response> {
  const q = c.req.query();
  const route = flightRoute(q);
  if (!route) return c.json({ error: 'origin and destination required (IATA)' }, 400);
  // `month` returns the whole month for the city-break calendar; `eventDay`
  // returns the ±7 day window around an event. Same response shape.
  const month = q.month ?? '';
  const eventDay = q.eventDay ?? '';
  if (!month && !/^\d{4}-\d{2}-\d{2}$/.test(eventDay)) return c.json({ error: 'eventDay or month required' }, 400);
  if (month && !/^\d{4}-\d{2}-01$/.test(month)) return c.json({ error: 'month must be YYYY-MM-01' }, 400);
  try {
    const window = month
      ? await (airline === 'ryanair'
        ? fetchRyanairMonth(route.origin, route.destination, month, c.env.DB)
        : fetchWizzairMonth(route.origin, route.destination, month, c.env.DB))
      : await (airline === 'ryanair'
        ? fetchRyanairWindow(route.origin, route.destination, eventDay, c.env.DB)
        : fetchWizzairWindow(route.origin, route.destination, eventDay, c.env.DB));
    return c.json(window);
  } catch (e) {
    const detail = (e as Error).message;
    // Sentry sees every live flight failure: the handler swallows the throw, so
    // without this the outage is invisible (only the Snitch alert records it).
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
  if (!fromCity || !toCity || !/^\d{4}-\d{2}-\d{2}$/.test(eventDay)) return null;
  return { fromCity, toCity, eventDay };
}

// Bus offers for one city pair around the event day. Empty is a valid answer
// (no route); a thrown failure is a 502 the app retries.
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
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);
}

// Stay22 hotel map widget URL. The app opens the URL, the widget does the rest.
travelRoutes.get('/stays-widget', async (c) => {
  const q = c.req.query();
  const aid = c.env.STAY22_AID;
  if (!aid) return c.json({ error: 'STAY22_AID is not configured' }, 500);

  const day = /^\d{4}-\d{2}-\d{2}$/;
  if (!day.test(q.checkin ?? '') || !day.test(q.checkout ?? '')) {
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

  // An address-only anchor ("Centrum") is resolved to the nearest catalogue city,
  // so the widget always has coordinates and shows its marker.
  let resolvedLat = hasCoordinates ? lat : undefined;
  let resolvedLng = hasCoordinates ? lng : undefined;
  let resolvedAddress = hasCoordinates ? undefined : address;
  if (!hasCoordinates && address) {
    const nearLat = Number(q.nearLat);
    const nearLng = Number(q.nearLng);
    const near = Number.isFinite(nearLat) && Number.isFinite(nearLng) && Math.abs(nearLat) <= 90 && Math.abs(nearLng) <= 180;
    if (near) {
      const city = await viatorNearestCity(c.env.DB, nearLat, nearLng);
      if (city?.lat != null && city?.lng != null) {
        resolvedLat = city.lat;
        resolvedLng = city.lng;
        resolvedAddress = undefined;
      }
    }
  }

  const theme: StayTheme = q.theme === 'dark' ? 'dark' : 'light';
  const view: StayView = q.view === 'full' ? 'full' : 'mini';
  const priceper = q.priceper === 'total' ? 'total' : q.priceper === 'nightly' ? 'nightly' : undefined;
  const minstars = clampInt(q.minstars, 0, 5);
  const minguest = clampInt(q.minguest, 0, 100);
  const adults = clampInt(q.adults, 0, 6) ?? 1;
  const minPrice = clampInt(q.min, 0, 100000);
  const maxPrice = clampInt(q.max, 0, 100000);
  const zoom = clampInt(q.zoom, 4, 16);
  const url = staysWidgetUrl(aid, {
    lat: resolvedLat,
    lng: resolvedLng,
    address: resolvedAddress,
    checkin,
    checkout,
    theme,
    view,
    priceper,
    minstars,
    minguest,
    adults,
    minPrice,
    maxPrice,
    zoom,
  });
  return c.json({ url });
});

function clampInt(raw: string | undefined, min: number, max: number): number | undefined {
  const value = Number(raw);
  if (!Number.isFinite(value)) return undefined;
  const rounded = Math.round(value);
  return rounded > min && rounded <= max ? rounded : undefined;
}
