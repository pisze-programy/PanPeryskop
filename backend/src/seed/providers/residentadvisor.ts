// Resident Advisor provider — 'fetch' transport (the open ra.co GraphQL API).
// Poland only for the pilot, the same shape as the Ticketmaster source.
//
// WINDOW scope: one query per city area returns the whole 90-day range, so a
// day unit would fire one request per day at once. The seed queue runs 10 units
// concurrently, and RA has no published rate limit, so the requests are also
// paced in one sequence.
//
// The event carries venue coordinates, so geo is NOT deferred. It also carries
// the LINEUP, the GENRES and the CLUB — the three fields the club night card
// shows. The flyer is theirs, so it is not used: the card composes its own
// background. Facts only.
//
// RA knows six Polish city areas. Katowice, Szczecin, Lublin, Bydgoszcz and
// Sopot have no area, so their nights are not reachable here.
import { SeedProvider, SeedContext, SeedCandidate, ProviderId } from '../core/types';
import { aggregateDayCandidates } from '../core/aggregate';
import { warsawMidnightMs, addDaysWarsaw } from '../core/dates';
import { CONFIG } from '../../config/index';
import { roundRankScore, SIGNAL_FESTIVAL, SIGNAL_POPULAR, SIGNAL_PROMOTED } from '../core/signals';

const RA_PICK_SCORE = 35;
const RA_INTEREST_CAP = 35;
const RA_INTEREST_LOG_FACTOR = 16;
const RA_FESTIVAL_SCORE = 20;
const RA_POPULAR_MIN = 25;
const RA_RAW_SCORE_CAP = 60;

const HOST = 'https://ra.co/graphql';
/** RA city area ids. The country area (69) is not used: it has no city. */
const AREAS: Record<string, number> = {
  Warsaw: 454,
  Krakow: 455,
  Poznan: 666,
  Gdansk: 667,
  Wroclaw: 668,
  Lodz: 677,
};
const TIMEOUT_MS = 20_000;
const PACE_MS = 700;
const PAGE_SIZE = 100;
const MAX_PAGES = 12;
const DEFAULT_MEDIA = 'https://api.panperyskop.app/media/posts/defaults/techno-party-club.jpg';
const DEFAULT_THUMB = 'https://api.panperyskop.app/media/posts/defaults/techno-party-club-thumb.jpg';

const QUERY = `query Events($areas: [Int!], $from: DateTime!, $to: DateTime!, $page: Int!) {
  eventListings(
    filters: { areas: { any: $areas }, listingDate: { gte: $from, lte: $to } }
    pageSize: ${PAGE_SIZE}
    page: $page
    sort: { listingDate: { order: ASCENDING } }
  ) {
    totalResults
    data {
      event {
        id
        title
        date
        startTime
        status
        live
        isTicketed
        isFestival
        attending
        interestedCount
        pick { id }
        ticketing { ticketStatus }
        cost
        minimumAge
        contentUrl
        venue {
          name
          capacity
          area { name }
          location { latitude longitude }
        }
        artists { name }
        genres { name }
      }
    }
  }
}`;

interface RaArtist { name?: string }
interface RaGenre { name?: string }
interface RaEvent {
  id?: string;
  title?: string;
  date?: string;
  startTime?: string;
  status?: string | null;
  live?: boolean | null;
  isTicketed?: boolean;
  isFestival?: boolean;
  attending?: number | null;
  interestedCount?: number | null;
  pick?: { id?: string } | null;
  ticketing?: { ticketStatus?: string | null } | null;
  cost?: string;
  minimumAge?: number;
  contentUrl?: string;
  venue?: {
    name?: string;
    capacity?: string;
    area?: { name?: string };
    location?: { latitude?: number; longitude?: number };
  };
  artists?: RaArtist[];
  genres?: RaGenre[];
}

/** A missing provider string reads as empty, never as a fallback value. */
function text(s: string | null | undefined): string {
  return s === undefined || s === null ? '' : s;
}

let lastCallMs = 0;

async function paced(paceMs = PACE_MS): Promise<void> {
  if (paceMs <= 0) return;
  const wait = paceMs - (Date.now() - lastCallMs);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastCallMs = Date.now();
}

/** The title a reader sees. Resident Advisor titles are the promoter's own, and
 *  most carry the lineup a second time. The band already shows the lineup, so
 *  the title keeps only the night's name. A title that is nothing but the lineup
 *  is left alone — a nameless night reads worse than a repeated one. */
export function normalizeTitle(
  raw: string,
  isTicketed: boolean,
  lineup: string[] = [],
  venue = ''
): string {
  let title = text(raw).replace(/\s+/g, ' ').trim();
  if (!isTicketed) {
    title = title.replace(/\s*[-–—|]?\s*free\s*entr(y|y\b)?(\s*(till|until)\s*\d{1,2}([:.]\d{2})?)?\s*$/i, '').trim();
  }
  const withoutDate = title.replace(/\s*[-–—|]\s*\d{1,2}[.\-/]\d{1,2}([.\-/]\d{2,4})?.*$/, '').trim();
  if (withoutDate) title = withoutDate;
  const withoutLineup = dropLineup(title, lineup, venue);
  const cleaned = withoutLineup.replace(/\s*[-–—|,]\s*$/, '').trim();
  return cleaned === '' ? text(raw).trim() : cleaned;
}

/** Cut the title at the first artist name, and keep what stands before it. Two
 *  titles stay whole: one that opens with an artist (the title is the lineup
 *  alone) and one that opens with the club (the rest is the night's name, not a
 *  lineup, even when an artist stands in it). */
function dropLineup(title: string, lineup: string[], venue: string): string {
  const lower = title.toLowerCase();
  let cut = title.length;
  for (const name of lineup) {
    const needle = text(name).trim().toLowerCase();
    if (needle.length < 3) continue;
    const at = lower.indexOf(needle);
    if (at > 0 && at < cut) cut = at;
  }
  if (cut === title.length) return title;
  const head = title.slice(0, cut).replace(/\s*[-–—|,:]\s*$/, '').trim();
  if (!head) return title;
  if (opensWithArtist(lower, lineup) || opensWithVenue(lower, venue)) return title;
  return head;
}

function opensWithArtist(lower: string, lineup: string[]): boolean {
  return lineup.some((n) => {
    const needle = text(n).trim().toLowerCase();
    return needle.length >= 3 && lower.startsWith(needle);
  });
}

function opensWithVenue(lower: string, venue: string): boolean {
  const needle = text(venue).trim().toLowerCase();
  if (needle.length < 3) return false;
  const sep = lower.indexOf(needle);
  if (sep !== 0) return false;
  const rest = lower.slice(needle.length).trimStart();
  return rest.startsWith(':') || rest.startsWith('-') || rest.startsWith('–') || rest.startsWith('—');
}

/** The price in whole zloty, or null. `cost` is free text and may list several
 *  tiers: "0", "10", "Free", "10-20", "30,40,50". Take the FIRST number, never
 *  concatenate the digits ("30,40,50" must read 30, not 304050). A value of zero
 *  or a text without a number gives null, and the card shows no price. */
export function parseCost(cost: string | undefined | null): number | null {
  const raw = text(cost).trim();
  if (!raw) return null;
  // A dot is a decimal ("12.50"); a comma separates price tiers ("30,40,50").
  const match = raw.match(/\d+(?:\.\d+)?/);
  if (!match) return null;
  const value = Number(match[0]);
  if (!Number.isFinite(value) || value <= 0) return null;
  return Math.round(value);
}

/** The lineup, or an empty list. The order is the provider's order. */
export function lineupOf(artists: RaArtist[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const artist of artists ?? []) {
    const name = text(artist?.name).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out;
}

/** The genre words, capped at two, in the provider's order. */
export function genresOf(genres: RaGenre[] | undefined): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const genre of genres ?? []) {
    const name = text(genre?.name).trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
    if (out.length === 2) break;
  }
  return out;
}

function positiveRaCount(value: number | null | undefined): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

export function extractRaSignals(
  e: Pick<RaEvent, 'isFestival' | 'attending' | 'interestedCount' | 'pick'>,
): { rawRankScore: number; rawSignalFlags: number } {
  const hasPick = e.pick !== null && e.pick !== undefined;
  const attending = positiveRaCount(e.attending);
  const interested = positiveRaCount(e.interestedCount);
  const peakCount = Math.max(attending, interested);
  const isPopular = attending >= RA_POPULAR_MIN || interested >= RA_POPULAR_MIN;
  const isFestival = e.isFestival === true;
  const score =
    (hasPick ? RA_PICK_SCORE : 0) +
    (peakCount > 0 ? Math.min(RA_INTEREST_CAP, Math.log10(1 + peakCount) * RA_INTEREST_LOG_FACTOR) : 0) +
    (isFestival ? RA_FESTIVAL_SCORE : 0);
  const rawSignalFlags =
    (hasPick ? SIGNAL_PROMOTED : 0) |
    (isPopular ? SIGNAL_POPULAR : 0) |
    (isFestival ? SIGNAL_FESTIVAL : 0);
  return { rawRankScore: roundRankScore(Math.min(RA_RAW_SCORE_CAP, score)), rawSignalFlags };
}

const DROPPED_RA_TICKET_STATUSES = new Set(['cancelled', 'deleted']);

function isRaEventInactive(e: RaEvent): boolean {
  if (e.live === false) return true;
  const status = text(e.status).trim().toUpperCase();
  if (status && status !== 'LIVE') return true;
  const ticketStatus = text(e.ticketing?.ticketStatus).trim().toLowerCase();
  return DROPPED_RA_TICKET_STATUSES.has(ticketStatus);
}

/** Build the candidate for one night. Returns [] when the row cannot form a
 *  post: no id, no title, no start, or no position. */
export function parseRaEvent(e: RaEvent): SeedCandidate[] {
  const id = text(e.id).trim();
  const rawTitle = text(e.title).trim();
  if (!id || !rawTitle || isRaEventInactive(e)) return [];
  const startMs = e.startTime ? Date.parse(e.startTime) : NaN;
  if (!Number.isFinite(startMs)) return [];

  const venue = e.venue;
  const lat = Number(venue?.location?.latitude);
  const lng = Number(venue?.location?.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat === 0 || lng === 0) return [];

  const isTicketed = e.isTicketed === true;
  const lineup = lineupOf(e.artists);
  const genres = genresOf(e.genres);
  const price = parseCost(e.cost);
  const age = Number(e.minimumAge);
  const capacity = Number(venue?.capacity);
  const venueName = text(venue?.name).trim();
  const clubCity = text(venue?.area?.name).trim();
  const meta = {
    date: e.date === undefined ? null : e.date.slice(0, 10),
    lineup,
    genres,
    venue: venueName,
    clubCity,
    capacity: Number.isFinite(capacity) && capacity > 0 ? capacity : null,
    price,
    minimumAge: Number.isFinite(age) && age > 0 ? age : null,
    isTicketed,
  };

  const signals = extractRaSignals(e);
  return [{
    source: ProviderId.RESIDENTADVISOR,
    externalId: `ra-${id}`,
    title: normalizeTitle(rawTitle, isTicketed, lineup, venueName),
    startMs,
    lat,
    lng,
    city: clubCity,
    venue: venueName,
    link: e.contentUrl ? `https://ra.co${e.contentUrl}` : `https://ra.co/events/${id}`,
    mediaUrl: DEFAULT_MEDIA,
    thumbUrl: DEFAULT_THUMB,
    price,
    times: e.startTime ? [e.startTime.slice(11, 16)] : [],
    tags: ['muzyka'],
    meta: JSON.stringify(meta),
    rawRankScore: signals.rawRankScore,
    rawSignalFlags: signals.rawSignalFlags,
  }];
}

async function fetchRaPage(from: string, to: string, page: number, paceMs: number): Promise<RaEvent[]> {
  const body = JSON.stringify({
    query: QUERY,
    variables: { areas: Object.values(AREAS), from, to, page },
  });
  await paced(paceMs);
  const res = await fetch(HOST, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'PanPeryskop/1.0 (event seed; contact: dev@panperyskop.app)',
      Referer: 'https://ra.co/events/pl',
    },
    body,
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`residentadvisor ${res.status}`);
  const json = (await res.json()) as {
    data?: { eventListings?: { data?: { event?: RaEvent }[] } };
    errors?: unknown;
  };
  if (json.errors) throw new Error('residentadvisor graphql error');
  const rows = json.data?.eventListings?.data ?? [];
  return rows.map((row) => row.event).filter((ev): ev is RaEvent => Boolean(ev));
}

async function fetchAreas(from: string, to: string, paceMs: number): Promise<RaEvent[]> {
  const out: RaEvent[] = [];
  let page = 1;
  let more = true;
  while (more && page <= MAX_PAGES) {
    const events = await fetchRaPage(from, to, page, paceMs);
    out.push(...events);
    more = events.length >= PAGE_SIZE;
    page += 1;
  }
  return out;
}

export async function fetchResidentadvisorWindow(
  ctx: SeedContext,
  opts?: { horizonDays?: number; paceMs?: number },
): Promise<SeedCandidate[]> {
  const horizonDays = opts?.horizonDays ?? CONFIG.seed.catalogHorizonDays;
  const paceMs = opts?.paceMs ?? PACE_MS;
  const from = new Date(warsawMidnightMs(ctx.day)).toISOString();
  const to = new Date(warsawMidnightMs(addDaysWarsaw(ctx.day, horizonDays + 1))).toISOString();
  const events = await fetchAreas(from, to, paceMs);
  const out: SeedCandidate[] = [];
  for (const e of events) out.push(...parseRaEvent(e));
  return aggregateDayCandidates(out);
}

export const residentadvisorProvider: SeedProvider = {
  id: ProviderId.RESIDENTADVISOR,
  transport: 'fetch',
  fetchCandidates: fetchResidentadvisorWindow,
  fetchBytes: (ctx, url) => import('./http').then((m) => m.getBytes(url)),
  scopes: ['pl'],
  fetchScope: (ctx) => fetchResidentadvisorWindow(ctx),
  resolveLink: (_ctx, cand) => Promise.resolve(cand.link),
};
