import { CONFIG } from '../../config/index';
// luma.com provider — 'fetch' transport. Private JSON API behind Cloudflare Bot
// Management (__cf_bm cookie; no auth). Runs from a residential egress (local
// Mac / VPS via iPhone exit node) — same class as multikino/cinemacity, which
// 403 datacenter IPs.
//
// Discovery: the bootstrap-page list has 87 launched city "places", only Warsaw
// among them. Warsaw → discover_place_api_id (1 request returns all upcoming
// events). Every other city → the map bbox (east/north/south/west), no category
// slug (all categories). One request per city returns ALL upcoming events
// (weeks ahead), cursor-paginated (page cap 50). No date-range filter exists —
// the caller filters candidates by the seed day window.
import { SeedProvider, SeedContext, SeedFetchCtx, SeedCandidate, ProviderId } from '../core/types';
import { CITIES, cityById } from '../../admin/cities';
import { resolveGeo, GeoStore } from '../core/geo';

const LUMA_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:153.0) Gecko/20100101 Firefox/153.0',
  'Accept': '*/*',
  'Accept-Language': 'en',
  'Origin': 'https://luma.com',
  'DNT': '1',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-site',
  'x-luma-client-type': 'luma-web',
  'x-luma-client-version': '2026-08-18T02:59:33Z|14c72203eec8',
  'x-luma-web-url': 'https://luma.com/',
};

interface LumaTicketInfo {
  spots_remaining?: number | null;
  is_near_capacity?: boolean;
  is_free?: boolean;
  price?: { cents?: number; currency?: string } | null;
}

interface LumaEntry {
  api_id?: string;
  start_at?: string;
  ticket_info?: LumaTicketInfo | null;
  waitlist_active?: boolean;
  registration_availability?: string | null;
  event?: {
    api_id?: string;
    name?: string;
    start_at?: string;
    end_at?: string;
    timezone?: string;
    url?: string; // short slug → https://lu.ma/<slug>
    location_type?: string; // 'offline' | 'online' | 'hybrid'
    coordinate?: { latitude?: number; longitude?: number };
    geo_address_info?: {
      city?: string;
      address?: string;
      full_address?: string;
      short_address?: string;
      sublocality?: string;
      mode?: string; // 'shown' | 'obfuscated' (organizer hid the address)
      place_coordinate?: { latitude?: number; longitude?: number };
    };
    cover_url?: string;
    social_image_url?: string;
  };
}

interface LumaPage {
  entries?: LumaEntry[];
  has_more?: boolean;
  next_cursor?: string | null;
}

function isUsableImage(url: string | undefined | null): string {
  return url && /^https:\/\//.test(url) ? url : '';
}

// "Adgar Wave, Wincentego Rzymowskiego 53, Warszawa" → venue "Adgar Wave",
// street "Wincentego Rzymowskiego 53". Falls back to the sublocality (e.g.
// "Poznań Old Town") when the organizer hid the address (geo.mode 'obfuscated').
function venueFromShort(geo: NonNullable<LumaEntry['event']>['geo_address_info'] | undefined): { venue: string; address: string } {
  const short = geo?.short_address;
  const address = geo?.address || '';
  if (!short) {
    const venue = geo?.sublocality || geo?.full_address || '';
    return { venue, address: '' };
  }
  const parts = short.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length >= 2) {
    const street = address || parts[parts.length - 2] || '';
    return { venue: parts[0], address: street };
  }
  return { venue: parts[0] || address, address };
}

export interface LumaFetchOptions {
  day: string;
  dayStart: number;
  dayEnd: number;
  geoStore?: GeoStore;
  // Defer Nominatim lookup to direct reconcile so proxy mode never spends quota on geo.
  deferGeo?: boolean;
  // Propagate page >= 1 errors so catalog sweeps never treat partial city fetches as clean.
  strictPages?: boolean;
}

async function resolveLumaEntryCoords(
  ev: NonNullable<LumaEntry['event']>,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: LumaFetchOptions,
): Promise<{ lat: number | null; lng: number | null; ok: boolean }> {
  const geo = ev.geo_address_info;
  const coord = ev.coordinate && typeof ev.coordinate.latitude === 'number'
    ? ev.coordinate
    : geo?.place_coordinate && typeof geo.place_coordinate.latitude === 'number'
      ? geo.place_coordinate
      : null;
  const lat = coord && typeof coord.latitude === 'number' ? coord.latitude : null;
  const lng = coord && typeof coord.longitude === 'number' ? coord.longitude : null;
  if (lat !== null && lng !== null) return { lat, lng, ok: true };
  if (opts.deferGeo) return { lat: null, lng: null, ok: true };
  const resolved = await resolveGeo({
    name: geo?.short_address || geo?.address || '',
    address: geo?.address || '',
    city: geo?.city || cityName,
    store: opts.geoStore,
    fallback,
    provider: ProviderId.LUMA,
  });
  if (!resolved) return { lat: null, lng: null, ok: false };
  return { lat: resolved.lat, lng: resolved.lng, ok: true };
}

export async function parseLumaEntry(
  e: LumaEntry,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: LumaFetchOptions,
): Promise<SeedCandidate | null> {
  const ev = e.event;
  if (!ev || !ev.api_id || !ev.name) return null;
  if (ev.location_type === 'online') return null;

  const startMs = Date.parse(e.start_at || ev.start_at || '');
  if (Number.isNaN(startMs)) return null;

  const coords = await resolveLumaEntryCoords(ev, cityName, fallback, opts);
  if (!coords.ok) return null;

  const geo = ev.geo_address_info;
  const { venue, address } = venueFromShort(geo);
  return {
    source: ProviderId.LUMA,
    externalId: `luma-${ev.api_id}`,
    title: ev.name,
    startMs,
    lat: coords.lat,
    lng: coords.lng,
    city: geo?.city || cityName,
    venue,
    address,
    link: `${CONFIG.providers.luma.eventWeb}/${ev.url || ev.api_id}`,
    mediaUrl: isUsableImage(ev.cover_url) || isUsableImage(ev.social_image_url),
    thumbUrl: null,
    tags: ['meetup'],
    isSoldOut: e.ticket_info?.spots_remaining === 0,
  };
}

async function fetchPage(url: string): Promise<LumaPage> {
  const res = await fetch(url, { headers: LUMA_HEADERS, signal: AbortSignal.timeout(CONFIG.seed.fetchTimeoutMs) });
  if (!res.ok) throw new Error(`luma get-paginated-events -> ${res.status}`);
  return (await res.json()) as LumaPage;
}

function handleLumaPageError(err: unknown, cityId: string, page: number, strict: boolean): null {
  if (page === 0 || strict) throw err;
  console.error(`luma city=${cityId} page=${page} failed: ${(err as Error).message}`);
  return null;
}

async function loadLumaPage(url: string, cityId: string, page: number, strict: boolean): Promise<LumaPage | null> {
  try {
    return await fetchPage(url);
  } catch (e) {
    return handleLumaPageError(e, cityId, page, strict);
  }
}

async function pushParsedLumaEntry(
  entry: LumaEntry,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: LumaFetchOptions,
  out: SeedCandidate[],
): Promise<void> {
  const cand = await parseLumaEntry(entry, cityName, fallback, opts);
  if (cand) out.push(cand);
}

async function appendLumaEntries(
  entries: LumaEntry[],
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: LumaFetchOptions,
  out: SeedCandidate[],
): Promise<void> {
  for (const entry of entries) {
    await pushParsedLumaEntry(entry, cityName, fallback, opts, out);
  }
}

async function fetchLumaPageStep(
  base: string,
  cityId: string,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: LumaFetchOptions,
  page: number,
  cursor: string | null,
  out: SeedCandidate[],
): Promise<{ nextCursor: string | null; done: boolean }> {
  const cursorParam = cursor ? `&pagination_cursor=${encodeURIComponent(cursor)}` : '';
  const url = `${CONFIG.providers.luma.api}/get-paginated-events?${base}&pagination_limit=${CONFIG.providers.luma.limit}${cursorParam}`;
  const strict = Boolean(opts.deferGeo || opts.strictPages);
  const data = await loadLumaPage(url, cityId, page, strict);
  if (!data) return { nextCursor: null, done: true };
  await appendLumaEntries(data.entries || [], cityName, fallback, opts, out);
  const nextCursor = data.has_more && data.next_cursor ? data.next_cursor : null;
  return { nextCursor, done: nextCursor === null };
}

export async function fetchLumaCity(ctx: SeedFetchCtx, cityId: string, opts?: LumaFetchOptions): Promise<SeedCandidate[]> {
  const city = cityById(cityId);
  if (!city) return [];
  const o: LumaFetchOptions = opts ?? { day: ctx.day, dayStart: ctx.dayStart, dayEnd: ctx.dayEnd };
  const base = cityId === 'warszawa'
    ? `discover_place_api_id=${CONFIG.providers.luma.placeWarsaw}`
    : `east=${(city.lng + CONFIG.providers.luma.bboxRadius).toFixed(5)}&north=${(city.lat + CONFIG.providers.luma.bboxRadius).toFixed(5)}&south=${(city.lat - CONFIG.providers.luma.bboxRadius).toFixed(5)}&west=${(city.lng - CONFIG.providers.luma.bboxRadius).toFixed(5)}`;

  const out: SeedCandidate[] = [];
  let cursor: string | null = null;
  let done = false;
  for (let page = 0; page < 10 && !done; page++) {
    const step = await fetchLumaPageStep(base, cityId, city.name, { lat: city.lat, lng: city.lng }, o, page, cursor, out);
    cursor = step.nextCursor;
    done = step.done;
  }
  return out;
}

export async function fetchLuma(ctx: SeedContext): Promise<SeedCandidate[]> {
  const out: SeedCandidate[] = [];
  for (const city of CITIES) {
    out.push(...await fetchLumaCity(ctx, city.id));
  }
  return out;
}

export const lumaProvider: SeedProvider = {
  id: ProviderId.LUMA,
  transport: 'fetch',
  // Runs on the VPS (registry: sites=['vps']): api.luma.com sits behind Cloudflare
  // Bot Management and 403s the Worker's datacenter egress. The local runner
  // (src/seed/executors/vps/runners/luma.ts) with residential egress is the
  // reliable source, uploaded via seed-ingest.
  fetchCandidates: fetchLuma,
  fetchBytes: (ctx, url) => import('./http').then((m) => m.getBytes(url)),
  scopes: CITIES.map((c) => c.id),
  fetchScope: (ctx, scope) => fetchLumaCity(ctx, scope),
};
