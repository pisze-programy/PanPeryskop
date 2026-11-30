import { CONFIG } from '../config/index';
import { addDaysWarsaw, warsawMidnightMs } from '../seed/core/dates';
import { GeoStore } from '../seed/core/geo';
import { keepEuropeanCityEvent } from './airports';
import espnLeaguesJson from './data/espn-leagues.json';
import { resolveTravelGeo } from './geo';
import { localDateTime } from './localTime';
import type { TravelSource } from './run';
import { googleAiSearchUrl, matchSearchQuery } from './searchLink';
import { TravelEvent } from './store';

export const ESPN_NEAR_TERM_DAYS = 14;

const VALID_TEAM_ID = /^[a-zA-Z0-9_-]+$/;
const FETCH_CONCURRENCY = 4;

export function validTeamId(raw: string | undefined): string | null {
  if (!raw || !VALID_TEAM_ID.test(raw)) return null;
  return raw;
}

export interface EspnTeam {
  id?: string;
  displayName?: string;
  abbreviation?: string;
  color?: string;
  logo?: string;
}

export interface EspnCompetition {
  venue?: { fullName?: string; address?: { city?: string; country?: string } } | null;
  competitors?: Array<{ team?: EspnTeam }>;
}

export interface EspnEvent {
  id: string;
  uid?: string;
  date?: string;
  links?: Array<{ rel?: string[]; href?: string }>;
  competitions?: EspnCompetition[];
}

const espnLeagues = espnLeaguesJson as Record<string, string>;

export function leagueName(uid: string | undefined): string | null {
  const match = /~l:(\d+)~/.exec(uid ?? '');
  if (!match) return null;
  return espnLeagues[match[1]] ?? null;
}

export interface EspnFetchOptions {
  host?: string;
  timeoutMs?: number;
  retries?: number;
  retryDelayMs?: number;
}

export interface EspnRangeOptions extends EspnFetchOptions {
  store?: GeoStore;
  skipNetwork?: boolean;
  leagueSlugs?: readonly string[];
  nearTermDays?: number;
  fetchLeagueYear?: (slug: string, year: number) => Promise<EspnEvent[]>;
  fetchDayRaw?: (day: string) => Promise<EspnEvent[]>;
  resolveGeo?: (venueName: string, city: string) => Promise<{ lat: number; lng: number } | null>;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

type EspnFetchOutcome =
  | { kind: 'ok'; events: EspnEvent[] }
  | { kind: 'empty' }
  | { kind: 'retry'; status: number };

async function fetchEspnUrlOnce(
  url: string,
  timeoutMs: number,
  allowClientEmpty: boolean,
): Promise<EspnFetchOutcome> {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0', Accept: 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (res.ok) {
      const body = (await res.json()) as { events?: unknown };
      return { kind: 'ok', events: Array.isArray(body.events) ? (body.events as EspnEvent[]) : [] };
    }
    if (allowClientEmpty && (res.status === 400 || res.status === 404)) return { kind: 'empty' };
    return { kind: 'retry', status: res.status };
  } catch {
    return { kind: 'retry', status: 0 };
  }
}

async function fetchEspnPath(
  path: string,
  label: string,
  opts: EspnFetchOptions,
  allowClientEmpty: boolean,
  attempt = 0,
): Promise<EspnEvent[]> {
  const host = opts.host ?? CONFIG.travel.espn.host;
  const timeoutMs = opts.timeoutMs ?? CONFIG.travel.espn.timeoutMs;
  const retries = opts.retries ?? CONFIG.travel.espn.retries;
  const retryDelayMs = opts.retryDelayMs ?? CONFIG.travel.espn.retryDelayMs;
  const baseHost = attempt === 0 ? host : CONFIG.travel.espn.backupHost;
  const outcome = await fetchEspnUrlOnce(`${baseHost}${path}`, timeoutMs, allowClientEmpty);
  if (outcome.kind === 'ok') return outcome.events;
  if (outcome.kind === 'empty') return [];
  console.warn(`[travel-espn] ${label} attempt ${attempt + 1}: HTTP ${outcome.status} (${attempt === 0 ? 'primary' : 'backup'} host)`);
  if (attempt >= retries) throw new Error(`ESPN scoreboard ${label} failed after ${retries + 1} attempts`);
  await sleep(retryDelayMs * (attempt + 1));
  return fetchEspnPath(path, label, opts, allowClientEmpty, attempt + 1);
}

export async function fetchEspnScoreboardDay(day: string, opts: EspnFetchOptions = {}): Promise<EspnEvent[]> {
  // ESPN rejects hyphenated ISO dates with HTTP 400.
  const compact = day.replace(/-/g, '');
  const path = `/apis/site/v2/sports/soccer/all/scoreboard?dates=${compact}&limit=${CONFIG.travel.espn.limit}`;
  return fetchEspnPath(path, day, opts, false);
}

export async function fetchEspnLeagueYear(
  slug: string,
  year: number,
  opts: EspnFetchOptions = {},
): Promise<EspnEvent[]> {
  const path = `/apis/site/v2/sports/soccer/${encodeURIComponent(slug)}/scoreboard?dates=${year}&limit=${CONFIG.travel.espn.limit}`;
  return fetchEspnPath(path, `${slug}:${year}`, opts, true);
}

function eventLink(e: EspnEvent): string | null {
  const links = e.links ?? [];
  const tickets = links.find((l) => l.rel?.includes('tickets'))?.href;
  if (tickets) return tickets;
  return links.find((l) => l.rel?.includes('summary'))?.href ?? null;
}

function eventTitle(e: EspnEvent): string {
  const names = (e.competitions?.[0]?.competitors ?? []).map((c) => c.team?.displayName);
  const known = names.filter((n): n is string => typeof n === 'string' && n.length > 0);
  return known.length > 0 ? known.join(' vs ') : `Match ${e.id}`;
}

interface EspnGeo {
  city: string;
  country: string;
}

function eventGeo(e: EspnEvent): EspnGeo | null {
  const venue = e.competitions?.[0]?.venue;
  const city = venue?.address?.city?.trim();
  const country = venue?.address?.country?.trim();
  if (!city || !country) return null;
  return { city, country };
}

function eventStartMs(e: EspnEvent): number | null {
  const ms = e.date ? Date.parse(e.date) : NaN;
  return Number.isFinite(ms) ? ms : null;
}

function teamCrestId(team: EspnTeam | undefined): string | null {
  if (!team?.logo) return null;
  return validTeamId(team.id);
}

export function parseEspnEvent(e: EspnEvent): Omit<TravelEvent, 'lat' | 'lng'> | null {
  const geo = eventGeo(e);
  if (!geo || !keepEuropeanCityEvent(geo.country, geo.city)) return null;
  const startMs = eventStartMs(e);
  if (startMs === null) return null;
  // Store venue local wall clock because ESPN ships UTC timestamps.
  const local = localDateTime(startMs, geo.country, geo.city);
  const competitors = e.competitions?.[0]?.competitors ?? [];
  const home = competitors[0]?.team;
  const away = competitors[1]?.team;
  const venueName = e.competitions?.[0]?.venue?.fullName ?? null;
  const year = (local?.date ?? '').slice(0, 4) || String(new Date(startMs).getUTCFullYear());
  const title = eventTitle(e);
  const meta = {
    ...(local ?? {}),
    venue: venueName,
    league: leagueName(e.uid),
    homeCode: home?.abbreviation ?? null,
    awayCode: away?.abbreviation ?? null,
    homeColor: home?.color ?? null,
    awayColor: away?.color ?? null,
    homeId: teamCrestId(home),
    awayId: teamCrestId(away),
    matchUrl: eventLink(e),
  };
  return {
    provider: CONFIG.travel.provider,
    externalId: e.id,
    title,
    city: geo.city,
    country: geo.country,
    startMs,
    tag: CONFIG.travel.tags.espn,
    link: googleAiSearchUrl(matchSearchQuery(title, geo.city, year)),
    meta: JSON.stringify(meta),
  };
}

async function resolveEspnGeo(
  raw: EspnEvent,
  city: string,
  opts: { store?: GeoStore; skipNetwork?: boolean; resolveGeo?: EspnRangeOptions['resolveGeo'] },
): Promise<{ lat: number; lng: number } | null> {
  const venueName = raw.competitions?.[0]?.venue?.fullName ?? city;
  if (opts.resolveGeo) return opts.resolveGeo(venueName, city);
  const geo = await resolveTravelGeo({
    name: venueName,
    city,
    store: opts.store,
    provider: CONFIG.travel.provider,
    skipNetwork: opts.skipNetwork,
  });
  return geo ? { lat: geo.lat, lng: geo.lng } : null;
}

async function hydrateEspnEvent(
  raw: EspnEvent,
  opts: {
    store?: GeoStore;
    skipNetwork?: boolean;
    resolveGeo?: EspnRangeOptions['resolveGeo'];
    minMs?: number;
    maxMs?: number;
  },
): Promise<TravelEvent | null> {
  const parsed = parseEspnEvent(raw);
  if (!parsed) return null;
  if (opts.minMs !== undefined && parsed.startMs < opts.minMs) return null;
  if (opts.maxMs !== undefined && parsed.startMs > opts.maxMs) return null;
  const geo = await resolveEspnGeo(raw, parsed.city, opts);
  if (!geo) return null;
  return { ...parsed, lat: geo.lat, lng: geo.lng };
}

async function appendHydratedEspn(
  raw: EspnEvent,
  opts: {
    store?: GeoStore;
    skipNetwork?: boolean;
    resolveGeo?: EspnRangeOptions['resolveGeo'];
    minMs?: number;
    maxMs?: number;
  },
  out: TravelEvent[],
): Promise<void> {
  const event = await hydrateEspnEvent(raw, opts);
  if (event) out.push(event);
}

export async function fetchEspnDay(
  day: string,
  opts: EspnFetchOptions & { store?: GeoStore; skipNetwork?: boolean; resolveGeo?: EspnRangeOptions['resolveGeo'] } = {},
): Promise<TravelEvent[]> {
  const events = await fetchEspnScoreboardDay(day, opts);
  const out: TravelEvent[] = [];
  for (const raw of events) {
    await appendHydratedEspn(raw, opts, out);
  }
  return out;
}

function yearsInRange(fromDay: string, toDay: string): number[] {
  const startYear = Number(fromDay.slice(0, 4));
  const endYear = Number(toDay.slice(0, 4));
  const count = endYear - startYear + 1;
  if (count <= 0) return [];
  return Array.from({ length: count }, (_, idx) => startYear + idx);
}

function nearTermDayList(fromDay: string, toDay: string, maxDays: number): string[] {
  if (maxDays <= 0 || fromDay > toDay) return [];
  return Array.from({ length: maxDays }, (_, i) => addDaysWarsaw(fromDay, i)).filter((day) => day <= toDay);
}

async function runPool<T, R>(items: T[], limit: number, worker: (item: T) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runWorker = async () => {
    while (cursor < items.length) {
      const idx = cursor++;
      results[idx] = await worker(items[idx]);
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, runWorker));
  return results;
}

function addUniqueRawEspn(ev: EspnEvent, seen: Set<string>, out: EspnEvent[]): void {
  if (!ev?.id || seen.has(ev.id)) return;
  seen.add(ev.id);
  out.push(ev);
}

function flattenUniqueEspn(batches: EspnEvent[][]): EspnEvent[] {
  const seen = new Set<string>();
  const out: EspnEvent[] = [];
  for (const ev of batches.flat()) {
    addUniqueRawEspn(ev, seen, out);
  }
  return out;
}

function buildLeagueYearTasks(slugs: readonly string[], years: number[]): Array<{ slug: string; year: number }> {
  return slugs.flatMap((slug) => years.map((year) => ({ slug, year })));
}

export async function fetchEspnRange(
  fromDay: string,
  toDay: string,
  opts: EspnRangeOptions = {},
): Promise<TravelEvent[]> {
  const slugs = opts.leagueSlugs ?? CONFIG.travel.espn.crests.europeanLeagueSlugs;
  const nearDays = opts.nearTermDays ?? ESPN_NEAR_TERM_DAYS;
  const fetchLeague = opts.fetchLeagueYear ?? ((slug, year) => fetchEspnLeagueYear(slug, year, opts));
  const fetchDayRaw = opts.fetchDayRaw ?? ((day) => fetchEspnScoreboardDay(day, opts));

  const leagueTasks = buildLeagueYearTasks(slugs, yearsInRange(fromDay, toDay));
  const nearDayList = nearTermDayList(fromDay, toDay, nearDays);

  const [leagueBatches, nearBatches] = await Promise.all([
    runPool(leagueTasks, FETCH_CONCURRENCY, (task) => fetchLeague(task.slug, task.year)),
    runPool(nearDayList, FETCH_CONCURRENCY, (day) => fetchDayRaw(day)),
  ]);

  const uniqueRaw = flattenUniqueEspn([...leagueBatches, ...nearBatches]);
  const minMs = warsawMidnightMs(fromDay);
  const maxMs = warsawMidnightMs(addDaysWarsaw(toDay, 1)) - 1;
  const out: TravelEvent[] = [];
  for (const raw of uniqueRaw) {
    await appendHydratedEspn(raw, { ...opts, minMs, maxMs }, out);
  }
  return out;
}

export const ESPN_SOURCE: TravelSource = {
  id: CONFIG.travel.provider,
  fetchDay: (day, opts) => fetchEspnDay(day, { store: opts.store }),
  fetchRange: (fromDay, toDay, opts) => fetchEspnRange(fromDay, toDay, { store: opts.store }),
};
