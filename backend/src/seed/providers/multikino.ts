import { CONFIG } from '../../config/index';
import { MK_CINEMAS, mkCinemaById, mkScopes } from '../cinemas/index';
// multikino.pl provider — 'fetch' transport. Sitecore JSS SPA backed by a JSON
// microservice; no browser rendering needed. The per-cinema showings endpoint
// returns 401 unless an anonymous session token (microservicesToken cookie) is
// present — fetched once from /auth/token and reused (module-level cache) for
// every request in a run; refetched when a call starts returning 401.
//
// Granularity: ONE candidate per film×cinema×day (startMs = first session of the
// target day). Coordinates + city come from the STATIC MK_CINEMAS catalog — fixed
// cinema locations, never resolved at run time.
import { SeedProvider, SeedContext, SeedCandidate, ProviderId, ShowtimeBooking } from '../core/types';
import { getBytes, UA_HEADERS } from './http';

// Module-level token cache — valid across multiple scopes in one invocation;
// between invocations a fresh fetch is cheap (and idempotent).
let token: string | null = null;
let tokenExpMs = 0;

// D1-backed cache shared across queue invocations: the /auth/token endpoint is
// rate-limited per egress IP, and without a shared cache a burst of scopes
// (each hitting getMkToken in its own isolate) triggers 403. One token per ~12h.
async function loadCachedToken(db: D1Database): Promise<{ token: string | null; exp: number }> {
  const row = await db.prepare('SELECT token, exp FROM mk_session WHERE id=1').first<{ token: string | null; exp: number }>();
  return { token: row?.token ?? null, exp: row?.exp ?? 0 };
}
async function storeCachedToken(db: D1Database, t: string, exp: number): Promise<void> {
  await db.prepare('INSERT INTO mk_session (id, token, exp) VALUES (1, ?, ?) ON CONFLICT(id) DO UPDATE SET token=excluded.token, exp=excluded.exp')
    .bind(t, exp).run();
}

// Injectable caches so the SAME fetch path serves the Worker (D1-backed) and the
// LOCAL runner (module token cache + checkpoint geo store)
// without duplicating any fetch/parse logic.
export interface MkTokenStore {
  load(): Promise<{ token: string | null; exp: number }>;
  save(token: string, exp: number): Promise<void>;
}
export interface MkFetchOptions {
  /** Seed-window days to produce candidates for (one per film×cinema×day). */
  days: string[];
  /** D1 token cache (Worker). Omit for local — module-level cache only. */
  tokenStore?: MkTokenStore;
}

function d1TokenStore(db: D1Database): MkTokenStore {
  return {
    load: () => loadCachedToken(db),
    save: (t, exp) => storeCachedToken(db, t, exp),
  };
}

function isUsableImage(url: string | undefined | null): string {
  return url && /^https:\/\//.test(url) ? url : '';
}

// Parse "microservicesToken=..." out of Set-Cookie headers.
export function extractToken(cookies: string[]): string | null {
  for (const c of cookies) {
    const m = /(?:^|;\s*)microservicesToken=([^;]+)/.exec(c);
    if (m) return m[1];
  }
  return null;
}

// POST /auth/token, keep the anonymous session cookie. Cache until JWT exp —
// first in the module (per invocation), then in the given store when provided
// (the Worker shares it via D1 so the rate-limited endpoint is hit once per
// token lifetime; the local runner omits it and relies on the module cache).
async function getMkToken(store: MkTokenStore | null): Promise<string> {
  if (token && tokenExpMs > Date.now() + 60_000) return token;

  if (store) {
    const cached = await store.load();
    if (cached.token && cached.exp > Date.now() + 60_000) {
      token = cached.token;
      tokenExpMs = cached.exp;
      return cached.token;
    }
  }

  const res = await fetch(CONFIG.providers.multikino.auth, { method: 'POST', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8_000) });
  if (!res.ok) throw new Error(`multikino auth -> ${res.status}`);
  const cookies = typeof res.headers.getSetCookie === 'function'
    ? res.headers.getSetCookie()
    : [res.headers.get('set-cookie') || ''];
  const t = extractToken(cookies);
  if (!t) throw new Error('multikino auth: no microservicesToken cookie');
  // JWT payload has exp (seconds).
  const exp = (() => {
    try {
      const p = JSON.parse(Buffer.from(t.split('.')[1] || '', 'base64url').toString());
      return typeof p?.exp === 'number' ? p.exp * 1000 : 0;
    } catch { return 0; }
  })();
  token = t;
  tokenExpMs = exp || Date.now() + CONFIG.providers.multikino.tokenTtlMs;
  if (store) await store.save(token, tokenExpMs);
  return t;
}

interface MkSession {
  startTime?: string;
  showTimeWithTimeZone?: string;
  isSoldOut?: boolean;
  /** Booking token for the session (e.g. "110205") — present when includesSession=true. */
  sessionId?: string;
}
interface MkShowingGroup { date?: string; sessions?: MkSession[] }
interface MkFilm {
  filmId?: string;
  filmTitle?: string;
  posterImageSrc?: string;
  filmUrl?: string;
  hasSessions?: boolean;
  showingGroups?: MkShowingGroup[];
}

interface ParsedMkSession {
  startMs: number;
  hhmm: string;
  sessionId: string | null;
  isSoldOut: boolean;
}

function parseMkSessionStartMs(session: MkSession): number | null {
  const parsed = Date.parse(session.showTimeWithTimeZone || '');
  if (!Number.isNaN(parsed)) return parsed;
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(session.startTime || '');
  if (!match) return null;
  const fallback = Date.parse(`${match[1]}T${match[2]}:00+02:00`);
  return Number.isNaN(fallback) ? null : fallback;
}

function parseMkSessionTime(session: MkSession): string | null {
  const match = /T(\d{2}:\d{2})/.exec(session.showTimeWithTimeZone || '')
    || /^.*T(\d{2}:\d{2})/.exec(session.startTime || '');
  return match ? match[1] : null;
}

function parseMkSession(session: MkSession): ParsedMkSession | null {
  const startMs = parseMkSessionStartMs(session);
  const hhmm = parseMkSessionTime(session);
  if (startMs === null || !hhmm) return null;
  return {
    startMs,
    hhmm,
    sessionId: session.sessionId || null,
    isSoldOut: session.isSoldOut === true,
  };
}

function selectActiveMkSessions(sessions: ParsedMkSession[]): { active: ParsedMkSession[]; isSoldOut: boolean } {
  const available = sessions.filter((s) => !s.isSoldOut);
  const isSoldOut = available.length === 0;
  const picked = isSoldOut ? sessions : available;
  return {
    active: [...picked].sort((a, b) => a.startMs - b.startMs),
    isSoldOut,
  };
}

function buildMkBookings(sessions: ParsedMkSession[], cinemaId: string, filmId: string): ShowtimeBooking[] {
  return sessions
    .filter((s): s is ParsedMkSession & { sessionId: string } => s.sessionId !== null)
    .map((s) => ({
      time: s.hhmm,
      kind: 'multikino',
      params: { cinemaId, filmId, sessionId: s.sessionId },
    }));
}

function resolveMkFilmLink(film: MkFilm, cinemaId: string): string {
  const filmSlug = (film.filmUrl || '').split('/filmy/')[1]?.split(/[?#]/)[0]?.replace(/\/$/, '') || '';
  const cinema = cinemaById(cinemaId);
  if (cinema?.urlCinemaSlug && filmSlug) {
    return `${CONFIG.providers.multikino.base}/repertuar/${cinema.urlCinemaSlug}/filmy/${filmSlug}`;
  }
  return film.filmUrl || `${CONFIG.providers.multikino.base}/filmy`;
}

function buildMkDayCandidate(
  film: MkFilm,
  cinemaId: string,
  day: string,
  poster: string,
  link: string,
): SeedCandidate | null {
  const groups = (film.showingGroups || []).filter((g) => (g.date || '').slice(0, 10) === day);
  const parsed = groups
    .flatMap((g) => g.sessions || [])
    .map(parseMkSession)
    .filter((s): s is ParsedMkSession => s !== null);
  if (parsed.length === 0) return null;
  const { active, isSoldOut } = selectActiveMkSessions(parsed);
  const filmId = film.filmId!;
  return {
    source: ProviderId.MULTIKINO,
    externalId: `multikino-${cinemaId}-${filmId}-${day}`,
    title: film.filmTitle!,
    startMs: active[0].startMs,
    times: [...new Set(active.map((s) => s.hhmm))].sort(),
    showtimeBooking: buildMkBookings(active, cinemaId, filmId),
    tags: ['filmy'],
    lat: null,
    lng: null,
    city: cinemaCity(cinemaId),
    venue: `Multikino ${cinemaName(cinemaId)}`,
    address: '',
    link,
    mediaUrl: poster,
    thumbUrl: `${poster}${CONFIG.providers.multikino.thumbQuery}`,
    isSoldOut,
  };
}

function buildMkFilmCandidates(film: MkFilm, cinemaId: string, days: string[]): SeedCandidate[] {
  if (!film.hasSessions || !film.filmId || !film.filmTitle) return [];
  const poster = isUsableImage(film.posterImageSrc);
  if (!poster) return [];
  const link = resolveMkFilmLink(film, cinemaId);
  return days
    .map((day) => buildMkDayCandidate(film, cinemaId, day, poster, link))
    .filter((cand): cand is SeedCandidate => cand !== null);
}

export function parseMkFilms(data: unknown, cinemaId: string, days: string[]): SeedCandidate[] {
  const films = ((data as { result?: MkFilm[] } | null)?.result) || [];
  return films.flatMap((film) => buildMkFilmCandidates(film, cinemaId, days));
}

function cinemaById(id: string) {
  return MK_CINEMAS.find((c) => c.id === id);
}
function cinemaName(id: string): string {
  return cinemaById(id)?.name || id;
}
function cinemaCity(id: string): string {
  return cinemaById(id)?.city || '';
}

// Fetch one cinema (a queue fetch scope = cinemaId). ONE request WITHOUT the
// showingDate param returns the WHOLE programme (all days), so the seed window is
// covered in a single call per cinema. Retries once with a fresh token on 401.
export async function fetchMkCinema(opts: MkFetchOptions, cinemaId: string): Promise<SeedCandidate[]> {
  const t = await getMkToken(opts.tokenStore ?? null);
  const url = `${CONFIG.providers.multikino.api}/showings/cinemas/${cinemaId}/films?minEmbargoLevel=${CONFIG.providers.multikino.embargo}&includesSession=true&includeSessionAttributes=true`;
  // Clean browser-ish headers WITHOUT a foreign Referer — UA_HEADERS carries
  // `Referer: https://goingapp.pl/` (shared with the going provider) which
  // multikino's Cloudflare rejects with 403.
  const mkHeaders = { 'User-Agent': UA_HEADERS['User-Agent'], Accept: 'application/json', Referer: CONFIG.providers.multikino.base };
  let res = await fetch(url, { headers: { ...mkHeaders, Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(CONFIG.seed.fetchTimeoutMs) });
  if (res.status === 401) {
    token = null;
    const t2 = await getMkToken(opts.tokenStore ?? null);
    res = await fetch(url, { headers: { ...mkHeaders, Authorization: `Bearer ${t2}` }, signal: AbortSignal.timeout(CONFIG.seed.fetchTimeoutMs) });
  }
  if (!res.ok) throw new Error(`multikino ${cinemaId} -> ${res.status}`);
  const out = parseMkFilms(await res.json(), cinemaId, opts.days);

  // Static coordinates from the catalog — fixed cinema locations, never resolved
  // at run time (no venue cache, no Nominatim). Unknown id → no coords → the
  // ingest city-center fallback / PENDING path.
  const cinema = mkCinemaById(cinemaId);
  for (const c of out) {
    if (cinema?.lat !== undefined && cinema?.lng !== undefined) { c.lat = cinema.lat; c.lng = cinema.lng; }
    if (cinema?.city) c.city = cinema.city;
    c.venueId = `multikino-${cinemaId}`;
  }
  console.log(`multikino cinema ${cinemaId} -> ${out.length} candidates (${opts.days.length} days)`);
  return out;
}

// Multikino's API rate-limits bursts per egress IP (both /auth/token and the
// showings endpoint return 403 after ~dozens of rapid calls). The seed therefore
// fetches cinemas SEQUENTIALLY with a small inter-request delay instead of the
// queue fanning out per-cinema scopes in parallel. One queue scope ('all') per batch.
const MK_SCOPE_DELAY_MS = 1000;

export async function fetchMultikino(ctx: SeedContext): Promise<SeedCandidate[]> {
  const out: SeedCandidate[] = [];
  const opts: MkFetchOptions = { days: [ctx.day], tokenStore: d1TokenStore(ctx.env.DB) };
  for (const id of mkScopes()) {
    try { out.push(...await fetchMkCinema(opts, id)); }
    catch (e) { console.error(`multikino scope ${id} failed: ${(e as Error).message}`); }
    if (MK_SCOPE_DELAY_MS) await new Promise((r) => setTimeout(r, MK_SCOPE_DELAY_MS));
  }
  return out;
}

export const multikinoProvider: SeedProvider = {
  id: ProviderId.MULTIKINO,
  transport: 'fetch',
  // Runs on the VPS (registry: sites=['vps']): the API sits behind Cloudflare
  // Bot Management and 403s automated datacenter egress. The local runner
  // (src/seed/executors/vps/runners/multikino.ts) with residential egress is
  // the reliable source, uploaded via seed-ingest.
  fetchCandidates: fetchMultikino,
  fetchBytes: (ctx, url) => getBytes(url),
  // One v2 work unit per cinema (window granularity): the VPS runner fetches one
  // cinema per unit. Must match the runner's scope ids (mkScopes()).
  scopes: mkScopes(),
  fetchScope: (ctx, scope) => fetchMkCinema({ days: [ctx.day], tokenStore: d1TokenStore(ctx.env.DB) }, scope),
};
