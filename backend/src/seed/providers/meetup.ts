import { CONFIG } from '../../config/index';
// meetup.com provider — 'fetch' transport. Apollo GraphQL behind Cloudflare Bot
// Management (no auth/cookies needed from a residential IP). Runs from a
// residential egress (local Mac / VPS via iPhone exit node) — the same class as
// multikino/cinemacity which 403 datacenter IPs.
//
// Uses a custom full-text query on the `recommendedEvents` root (NOT the
// persisted-query hash, which omits venue coordinates). The query returns venue
// lat/lon directly plus radius + startDateRange, so one request per city covers
// every upcoming PHYSICAL event (cursor-paginated, page size ~200). Venues that
// report (0,0) go through the shared geo resolver (venues cache → Nominatim →
// city-center fallback). The caller filters candidates by the seed day window.
import { SeedProvider, SeedFetchCtx, SeedContext, SeedCandidate, ProviderId } from '../core/types';
import { CITIES, cityById } from '../../admin/cities';
import { toWarsawIso } from '../core/dates';
import { resolveGeo, GeoStore } from '../core/geo';
import { roundRankScore, SIGNAL_POPULAR } from '../core/signals';

const MEETUP_SCORE_CAP = 30;
const MEETUP_LOG_FACTOR = 15;
const MEETUP_POPULAR_MIN = 25;

const MEETUP_HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:153.0) Gecko/20100101 Firefox/153.0',
  'Accept': '*/*',
  'Accept-Language': 'pl-PL,pl;q=0.9,en;q=0.8',
  'content-type': 'application/json',
  'apollographql-client-name': 'nextjs-web',
  'Origin': 'https://www.meetup.com',
  'Referer': 'https://www.meetup.com/pl-PL/find/',
  'DNT': '1',
  'Sec-Fetch-Mode': 'cors',
  'Sec-Fetch-Site': 'same-origin',
};

const MEETUP_QUERY = `query recommendedEventsWithSeries($first: Int, $after: String, $lat: Float!, $lon: Float!, $radius: Float, $startDateRange: String, $eventType: EventType) {
  result: recommendedEvents(filter: { lat: $lat, lon: $lon, radius: $radius, startDateRange: $startDateRange, eventType: $eventType }, sort: { sortField: RELEVANCE }, first: $first, after: $after) {
    totalCount
    pageInfo { hasNextPage endCursor __typename }
    edges { node { id title dateTime eventType status maxTickets rsvpSettings { rsvpsClosed } eventUrl going { totalCount } venue { id name address city state country lat lon __typename } featuredEventPhoto { id baseUrl highResUrl __typename } group { id name urlname timezone __typename } __typename } }
  }
}`;

interface MeetupNode {
  id?: string;
  title?: string;
  dateTime?: string;
  eventType?: string;
  status?: string | null;
  maxTickets?: number | null;
  rsvpSettings?: { rsvpsClosed?: boolean | null } | null;
  eventUrl?: string;
  going?: { totalCount?: number | null } | null;
  venue?: {
    id?: string; name?: string; address?: string; city?: string;
    state?: string; country?: string; lat?: number; lon?: number;
  };
  featuredEventPhoto?: { id?: string; baseUrl?: string; highResUrl?: string };
  group?: { id?: string; name?: string; urlname?: string; timezone?: string };
}

export interface MeetupFetchOptions {
  day: string;
  dayStart: number;
  dayEnd: number;
  geoStore?: GeoStore;
  // Defer Nominatim lookup to direct reconcile so proxy mode never spends quota on geo.
  deferGeo?: boolean;
  // Propagate page >= 1 errors so catalog sweeps never treat partial city fetches as clean.
  strictPages?: boolean;
}

// "0,0" is Meetup's "no coordinates" sentinel.
function hasCoords(v: MeetupNode['venue']): boolean {
  return !!v && typeof v.lat === 'number' && typeof v.lon === 'number' && (v.lat !== 0 || v.lon !== 0);
}

async function resolveMeetupNodeCoords(
  n: MeetupNode,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: MeetupFetchOptions,
): Promise<{ lat: number | null; lng: number | null; ok: boolean }> {
  const venue = n.venue;
  if (hasCoords(venue)) return { lat: venue!.lat!, lng: venue!.lon!, ok: true };
  if (opts.deferGeo) return { lat: null, lng: null, ok: true };
  const resolved = await resolveGeo({
    name: venue?.name || n.group?.name || '',
    address: venue?.address || '',
    city: venue?.city || cityName,
    store: opts.geoStore,
    fallback,
    provider: ProviderId.MEETUP,
  });
  if (!resolved) return { lat: null, lng: null, ok: false };
  return { lat: resolved.lat, lng: resolved.lng, ok: true };
}

function meetupGoingCount(node: Pick<MeetupNode, 'going'>): number {
  const raw = node.going?.totalCount;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

function isMeetupSoldOut(node: MeetupNode): boolean {
  if (node.rsvpSettings?.rsvpsClosed === true) return true;
  const max = node.maxTickets;
  return typeof max === 'number' && max > 0 && meetupGoingCount(node) >= max;
}

export function extractMeetupSignals(
  node: Pick<MeetupNode, 'going'>,
): { rawRankScore: number; rawSignalFlags: number } {
  const count = meetupGoingCount(node);
  const rawRankScore = count > 0 ? roundRankScore(Math.min(MEETUP_SCORE_CAP, Math.log10(1 + count) * MEETUP_LOG_FACTOR)) : 0;
  return { rawRankScore, rawSignalFlags: count >= MEETUP_POPULAR_MIN ? SIGNAL_POPULAR : 0 };
}

export async function parseMeetupNode(
  n: MeetupNode,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: MeetupFetchOptions,
): Promise<SeedCandidate | null> {
  if (!n.id || !n.title) return null;
  if (n.eventType && n.eventType !== 'PHYSICAL') return null;
  if (n.status && n.status !== 'ACTIVE') return null;
  const startMs = Date.parse(n.dateTime || '');
  if (Number.isNaN(startMs)) return null;

  const coords = await resolveMeetupNodeCoords(n, cityName, fallback, opts);
  if (!coords.ok) return null;

  const venue = n.venue;
  const signals = extractMeetupSignals(n);
  return {
    source: ProviderId.MEETUP,
    externalId: `meetup-${n.id}`,
    title: n.title,
    startMs,
    lat: coords.lat,
    lng: coords.lng,
    city: venue?.city || cityName,
    venue: venue?.name || n.group?.name || '',
    address: venue?.address || '',
    link: n.eventUrl || `https://www.meetup.com/group/${n.group?.urlname || ''}/events/${n.id}/`,
    mediaUrl: n.featuredEventPhoto?.highResUrl || '',
    thumbUrl: null,
    tags: ['meetup'],
    isSoldOut: isMeetupSoldOut(n),
    rawRankScore: signals.rawRankScore,
    rawSignalFlags: signals.rawSignalFlags,
  };
}

async function fetchPage(opts: MeetupFetchOptions, lat: number, lon: number, after?: string): Promise<{ nodes: MeetupNode[]; hasNextPage: boolean; endCursor: string | null }> {
  const variables: Record<string, unknown> = {
    first: CONFIG.providers.meetup.first,
    lat,
    lon,
    radius: CONFIG.providers.meetup.radius,
    startDateRange: toWarsawIso(opts.dayStart), // events starting on/after today
    eventType: 'PHYSICAL',
  };
  if (after) variables.after = after;
  const res = await fetch(CONFIG.providers.meetup.gql, {
    method: 'POST',
    headers: MEETUP_HEADERS,
    body: JSON.stringify({ operationName: 'recommendedEventsWithSeries', variables, query: MEETUP_QUERY }),
    signal: AbortSignal.timeout(CONFIG.seed.fetchTimeoutMs),
  });
  if (!res.ok) throw new Error(`meetup gql2 -> ${res.status}`);
  const body = (await res.json()) as {
    errors?: Array<{ message?: string }>;
    data?: { result?: { edges?: Array<{ node?: MeetupNode }>; pageInfo?: { hasNextPage?: boolean; endCursor?: string } } };
  };
  if (body.errors?.length) throw new Error(`meetup gql2: ${body.errors[0]?.message || 'graphql error'}`);
  const result = body.data?.result;
  return {
    nodes: (result?.edges || []).map((e) => e.node || {}),
    hasNextPage: !!result?.pageInfo?.hasNextPage,
    endCursor: result?.pageInfo?.endCursor ?? null,
  };
}

interface MeetupPageResult {
  nodes: MeetupNode[];
  nextAfter: string | null;
}

function handleMeetupPageError(err: unknown, cityId: string, page: number, strict: boolean): null {
  if (page === 0 || strict) throw err;
  console.error(`meetup city=${cityId} page=${page} failed: ${(err as Error).message}`);
  return null;
}

async function loadMeetupPage(
  opts: MeetupFetchOptions,
  cityId: string,
  lat: number,
  lng: number,
  after: string | null,
  page: number,
  strict: boolean,
): Promise<MeetupPageResult | null> {
  try {
    const r = await fetchPage(opts, lat, lng, after ?? undefined);
    return {
      nodes: r.nodes,
      nextAfter: !r.hasNextPage || !r.endCursor ? null : r.endCursor,
    };
  } catch (e) {
    return handleMeetupPageError(e, cityId, page, strict);
  }
}

async function pushParsedMeetupNode(
  node: MeetupNode,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: MeetupFetchOptions,
  out: SeedCandidate[],
): Promise<void> {
  const cand = await parseMeetupNode(node, cityName, fallback, opts);
  if (cand) out.push(cand);
}

async function appendMeetupNodes(
  nodes: MeetupNode[],
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: MeetupFetchOptions,
  out: SeedCandidate[],
): Promise<void> {
  for (const node of nodes) {
    await pushParsedMeetupNode(node, cityName, fallback, opts, out);
  }
}

async function fetchMeetupPageStep(
  cityId: string,
  cityName: string,
  fallback: { lat: number; lng: number },
  opts: MeetupFetchOptions,
  page: number,
  after: string | null,
  out: SeedCandidate[],
): Promise<{ nextAfter: string | null; done: boolean }> {
  const strict = Boolean(opts.deferGeo || opts.strictPages);
  const data = await loadMeetupPage(opts, cityId, fallback.lat, fallback.lng, after, page, strict);
  if (!data) return { nextAfter: null, done: true };
  await appendMeetupNodes(data.nodes, cityName, fallback, opts, out);
  return { nextAfter: data.nextAfter, done: data.nextAfter === null };
}

export async function fetchMeetupCity(ctx: SeedFetchCtx, cityId: string, opts?: MeetupFetchOptions): Promise<SeedCandidate[]> {
  const city = cityById(cityId);
  if (!city) return [];
  const o: MeetupFetchOptions = opts ?? { day: ctx.day, dayStart: ctx.dayStart, dayEnd: ctx.dayEnd };
  const out: SeedCandidate[] = [];
  let after: string | null = null;
  let done = false;
  for (let page = 0; page < 10 && !done; page++) {
    const step = await fetchMeetupPageStep(cityId, city.name, { lat: city.lat, lng: city.lng }, o, page, after, out);
    after = step.nextAfter;
    done = step.done;
  }
  return out;
}

export async function fetchMeetup(ctx: SeedContext): Promise<SeedCandidate[]> {
  const out: SeedCandidate[] = [];
  for (const city of CITIES) {
    out.push(...await fetchMeetupCity(ctx, city.id));
  }
  return out;
}

export const meetupProvider: SeedProvider = {
  id: ProviderId.MEETUP,
  transport: 'fetch',
  // Runs on the VPS (registry: sites=['vps']): meetup.com sits behind Cloudflare
  // Bot Management and 403s the Worker's datacenter egress. The local runner
  // (src/seed/executors/vps/runners/meetup.ts) with residential egress is the
  // reliable source, uploaded via seed-ingest.
  fetchCandidates: fetchMeetup,
  fetchBytes: (ctx, url) => import('./http').then((m) => m.getBytes(url)),
  scopes: CITIES.map((c) => c.id),
  fetchScope: (ctx, scope) => fetchMeetupCity(ctx, scope),
};
