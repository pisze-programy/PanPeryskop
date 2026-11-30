// Shared venue-geo resolution for seed providers. Every source uses the same
// path so behavior is uniform:
//   1. cache        — D1 `venues` store (Worker) or an injected store (local/VPS
//                     runner, e.g. a checkpoint JSON), keyed by venue name.
//   2. Nominatim    — OSM geocoding, paced to 1 req/s (usage policy), result is
//                     cached back into the store.
//   3. fallback     — the caller-provided point (city-center / bbox middle).
//                     ALWAYS the last resort, identical for all providers.
import { resolveVenueGeo, upsertVenue, type VenueSession } from '../venues/venueStore';
import { diacriticFold } from './match';
import { CITIES } from '../../admin/cities';

export interface GeoPoint {
  lat: number;
  lng: number;
  address: string;
}

/** Injectable cache — the Worker wraps D1 `venues`, local runners wrap a JSON checkpoint. */
export interface GeoStore {
  get(name: string, city?: string): Promise<GeoPoint | null>;
  set(name: string, city: string | null, geo: GeoPoint): Promise<void>;
}

export interface ResolveGeoOptions {
  name: string;
  address?: string;
  city?: string;
  db?: D1Database;
  venueSession?: VenueSession;
  /** Injected cache (local/VPS runner path). */
  store?: GeoStore;
  /** City-center / bbox middle — returned when cache + Nominatim both miss. */
  fallback?: { lat: number; lng: number };
  /** Provider tag recorded in the venues store (e.g. 'meetup'). */
  provider?: string;
}

const NOMINATIM_UA = 'PanPeryskop-seed/1.0 (PanPeryskop event seeder)';
// OSM usage policy: absolute max 1 req/s, but "scripts run at regular intervals"
// (our daily cron) are capped at 4 req/min. The VPS egresses through the Webshare
// ROTATING proxy (a fresh residential IP per request) so it can stay at 1/s; the
// Worker egresses from Cloudflare's shared datacenter IPs and must use 4/min.
// Each executor sets its pace at boot via configureNominatimPace().
let nominatimPaceMs = 1000;
export function configureNominatimPace(ms: number): void {
  nominatimPaceMs = ms;
}

// Module-level pacing so concurrent scopes (Worker queue) and sequential city
// loops (VPS runner) share one global throttle.
let lastNominatimMs = 0;

async function nominatim(q: string): Promise<GeoPoint | null> {
  const wait = nominatimPaceMs - (Date.now() - lastNominatimMs);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatimMs = Date.now();
  const url = `https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}`;
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': NOMINATIM_UA, 'Accept': 'application/json' },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const j = (await res.json()) as Array<{ lat?: string; lon?: string; display_name?: string }>;
    if (!j.length) return null;
    const lat = parseFloat(j[0].lat || '');
    const lng = parseFloat(j[0].lon || '');
    if (Number.isNaN(lat) || Number.isNaN(lng) || (lat === 0 && lng === 0)) return null;
    return { lat, lng, address: j[0].display_name || '' };
  } catch {
    return null;
  }
}

const fallbackPoint = (fb: { lat: number; lng: number }): GeoPoint => ({ lat: fb.lat, lng: fb.lng, address: '' });

/**
 * Default coordinates for a geo-less candidate — SAME for every provider: known
 * city → its center (CITIES, matches the admin "Fallback bbox" filter), unknown
 * city → (0,0). Never a random guess. Such events are ingested as PENDING so the
 * admin fixes geo / approves before anything appears in the app.
 */
export function fallbackSeedGeo(city: string | null | undefined): { lat: number; lng: number } {
  const c = diacriticFold(city || '').toLowerCase();
  if (!c) return { lat: 0, lng: 0 };
  const entry =
    CITIES.find((x) => diacriticFold(x.name).toLowerCase() === c) ||
    CITIES.find((x) => c.includes(diacriticFold(x.name).toLowerCase()));
  return entry ? { lat: entry.lat, lng: entry.lng } : { lat: 0, lng: 0 };
}

/**
 * Build the Nominatim candidate queries for a venue/address/city triple, in
 * order of preference. Two quirks of Nominatim's free-form parser are handled:
 *   - a query STARTING with a street-type prefix ("ul. Ratajczaka 18 …") returns
 *     nothing, while the bare street ("Ratajczaka 18 …") resolves — so leading
 *     `ul.`/`ulica`/`al.`/`aleja` are stripped from each part;
 *   - "|" separators (venue chains) break parsing — replaced with ",".
 * When a real address is present, the venue name is dropped from the retry query
 * (venue chains like "Targi | Hala nr 1A | Głogowska 18" pollute the street query).
 */
export function geoQueryCandidates(name: string, address: string, city: string): string[] {
  const normalize = (s: string): string =>
    (s || '')
      .trim()
      .replace(/^(ul\.|ulica|al\.|aleja)\s+/i, '')
      .replace(/\|/g, ',')
      .replace(/\s*,\s*/g, ', ')
      .trim();

  const nameQ = normalize(name);
  const addrQ = normalize(address);
  const cityQ = normalize(city);

  const candidates = [[nameQ, addrQ, cityQ]];
  if (addrQ) candidates.push([addrQ, cityQ]);
  return [...new Set(candidates.map((p) => [...new Set(p)].filter(Boolean).join(', ')))].filter(Boolean);
}

async function lookupCachedGeo(opts: ResolveGeoOptions, lookupName: string): Promise<GeoPoint | null> {
  if (opts.db) {
    const hit = await resolveVenueGeo(opts.db, lookupName, opts.city, opts.venueSession);
    return hit ? { lat: hit.lat, lng: hit.lng, address: '' } : null;
  }
  if (opts.store) return opts.store.get(lookupName, opts.city);
  return null;
}

async function cacheResolvedGeo(opts: ResolveGeoOptions, name: string, geo: GeoPoint): Promise<void> {
  if (opts.db && name) {
    await upsertVenue(
      opts.db,
      { name, lat: geo.lat, lng: geo.lng, city: opts.city || null, provider: opts.provider },
      opts.venueSession,
    );
    return;
  }
  if (opts.store) {
    await opts.store.set(name || opts.address!, opts.city || null, geo);
  }
}

async function findNominatimGeo(queries: string[], index = 0): Promise<GeoPoint | null> {
  if (index >= queries.length) return null;
  const geo = await nominatim(queries[index]);
  return geo ?? findNominatimGeo(queries, index + 1);
}

export async function resolveGeo(opts: ResolveGeoOptions): Promise<GeoPoint | null> {
  const name = (opts.name || '').trim();
  if (!name && !opts.address) return opts.fallback ? fallbackPoint(opts.fallback) : null;

  const cached = await lookupCachedGeo(opts, name || opts.address!);
  if (cached) return cached;

  const resolved = await findNominatimGeo(geoQueryCandidates(name, opts.address || '', opts.city || ''));
  if (resolved) {
    await cacheResolvedGeo(opts, name, resolved);
    return resolved;
  }

  return opts.fallback ? fallbackPoint(opts.fallback) : null;
}
