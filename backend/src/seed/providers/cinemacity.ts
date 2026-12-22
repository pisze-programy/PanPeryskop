import { CONFIG } from '../../config/index';
import { CC_CINEMAS, ccScopes } from '../cinemas/index';
// cinema-city.pl provider — 'fetch' transport. Public quickbook JSON API: one
// call per cinema×day returns films + events (title, poster, showtimes). Geo and
// the venue come from the static CC_CINEMAS catalog (constants.ts), which was
// captured once from the site's apiSitesList blob.
//
// Granularity: ONE candidate per film×cinema×day (startMs = earliest showtime).
// Queue scope = cinema (externalCode); each scope is one API call.
import { SeedProvider, SeedContext, SeedCandidate, ProviderId, ShowtimeBooking } from '../core/types';
import { getBytes } from './http';
import { warsawMidnightMs } from '../core/dates';

function cinemaById(code: string) {
  return CC_CINEMAS.find((c) => c.id === code);
}

interface CcFilm {
  id?: string;
  name?: string;
  posterLink?: string;
  link?: string;
}

interface CcEvent {
  id?: string | number;
  filmId?: string;
  eventDateTime?: string;
  soldOut?: boolean;
}

interface CcScreening {
  id: string | null;
  hhmm: string;
  minutes: number;
  soldOut: boolean;
}

function parseCcScreening(event: CcEvent): CcScreening | null {
  const match = /T(\d{2}):(\d{2})/.exec(event.eventDateTime || '');
  if (!match) return null;
  const hours = parseInt(match[1], 10);
  const mins = parseInt(match[2], 10);
  return {
    id: event.id ? String(event.id) : null,
    hhmm: `${match[1]}:${match[2]}`,
    minutes: hours * 60 + mins,
    soldOut: event.soldOut === true,
  };
}

function selectActiveCcScreenings(screenings: CcScreening[]): { active: CcScreening[]; isSoldOut: boolean } {
  const available = screenings.filter((s) => !s.soldOut);
  const isSoldOut = available.length === 0;
  const picked = isSoldOut ? screenings : available;
  return {
    active: [...picked].sort((a, b) => a.minutes - b.minutes),
    isSoldOut,
  };
}

function buildCcBookings(screenings: CcScreening[], code: string): ShowtimeBooking[] {
  return screenings
    .filter((s): s is CcScreening & { id: string } => s.id !== null)
    .map((s) => ({
      time: s.hhmm,
      kind: 'cinemacity',
      params: { order: s.id, cinema: code },
    }));
}

function buildCcCandidate(
  film: CcFilm,
  events: CcEvent[],
  code: string,
  day: string,
  dayStart: number,
): SeedCandidate | null {
  if (!film.id || !film.name || !film.posterLink) return null;
  const screenings = events
    .filter((e) => e.filmId === film.id)
    .map(parseCcScreening)
    .filter((s): s is CcScreening => s !== null);
  if (screenings.length === 0) return null;
  const { active, isSoldOut } = selectActiveCcScreenings(screenings);
  const cinema = cinemaById(code);
  return {
    source: ProviderId.CINEMACITY,
    externalId: `cinemacity-${film.id}-${code}-${day}`,
    title: film.name,
    startMs: dayStart + active[0].minutes * 60_000,
    times: [...new Set(active.map((s) => s.hhmm))].sort(),
    showtimeBooking: buildCcBookings(active, code),
    tags: ['filmy'],
    lat: cinema?.lat ?? null,
    lng: cinema?.lng ?? null,
    city: cinema?.city || '',
    venue: `Cinema City ${cinema?.name || code}`,
    venueId: `cinemacity-${code}`,
    link: film.link || CONFIG.providers.cinemacity.filmUrl(film.id),
    mediaUrl: film.posterLink,
    thumbUrl: null,
    isSoldOut,
  };
}

// Wall-clock showtimes carry no timezone offset, so anchor them via warsawMidnightMs.
export function parseCcScope(data: unknown, code: string, day: string): SeedCandidate[] {
  const body = (data as { body?: { films?: CcFilm[]; events?: CcEvent[] } } | null)?.body;
  const films = body?.films || [];
  const events = body?.events || [];
  const dayStart = warsawMidnightMs(day);
  return films
    .map((film) => buildCcCandidate(film, events, code, day, dayStart))
    .filter((cand): cand is SeedCandidate => cand !== null);
}

// Fetch one cinema (queue scope = externalCode).
export async function fetchCcCinema(day: string, code: string): Promise<SeedCandidate[]> {
  const res = await fetch(CONFIG.providers.cinemacity.filmEvents(code, day), {
    headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
    signal: AbortSignal.timeout(CONFIG.providers.cinemacity.timeoutMs),
  });
  if (!res.ok) throw new Error(`cinemacity ${code} -> ${res.status}`);
  return parseCcScope(await res.json(), code, day);
}

export const cinemacityProvider: SeedProvider = {
  id: ProviderId.CINEMACITY,
  transport: 'fetch',
  // Runs on the VPS (registry: sites=['vps']): like multikino, cinema-city.pl is
  // behind Cloudflare Bot Management (__cf_bm on the data-api) and 403s the
  // Worker's datacenter egress. The VPS executor runner
  // (src/seed/executors/vps/runners/cinemacity.ts) with residential egress is
  // the reliable source.
  fetchCandidates: async (ctx) => {
    const out: SeedCandidate[] = [];
    for (const code of ccScopes()) {
      try { out.push(...await fetchCcCinema(ctx.day, code)); }
      catch (e) { console.error(`cinemacity scope ${code} failed: ${(e as Error).message}`); }
    }
    return out;
  },
  fetchBytes: (_ctx, url) => getBytes(url),
  scopes: ccScopes(),
  fetchScope: (ctx, scope) => fetchCcCinema(ctx.day, scope),
};
