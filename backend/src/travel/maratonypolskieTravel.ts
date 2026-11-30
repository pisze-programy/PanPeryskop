import { CONFIG } from '../config/index';
import { warsawDateOf, warsawMidnightMs } from '../seed/core/dates';
import { GeoStore } from '../seed/core/geo';
import { containment, flatNorm, titleTokens } from '../seed/core/match';
import { fetchList, type MpEvent } from '../seed/providers/maratonypolskie';
import { resolveTravelGeo } from './geo';
import { haversineKm } from './reachability';
import type { TravelSource } from './run';
import { googleAiSearchUrl, raceSearchQuery } from './searchLink';
import { TravelEvent } from './store';
import { monthlyRanges } from './worldsmarathons';

export const MARATONYPOLSKIE_TRAVEL_PROVIDER = 'maratonypolskie';

const MULTISPORT_RE = /(triathlon|swim|duathlon|aquathlon|swimrun)/i;
const POLISH_CITY_ALIASES: Record<string, string> = {
  warsaw: 'warszawa',
  cracow: 'krakow',
  krakow: 'krakow',
  gdansk: 'gdansk',
  wroclaw: 'wroclaw',
  poznan: 'poznan',
  lodz: 'lodz',
  szczecin: 'szczecin',
  katowice: 'katowice',
};

export interface MpTravelOptions {
  store?: GeoStore;
  skipNetwork?: boolean;
  fetchMonth?: (monthStartDay: string) => Promise<MpEvent[]>;
  resolveGeo?: (city: string) => Promise<{ lat: number; lng: number } | null>;
  worldsmarathonsEvents?: TravelEvent[];
}

function canonicalPlCity(city: string): string {
  const folded = flatNorm(city);
  return POLISH_CITY_ALIASES[folded] ?? folded;
}

function raceDistanceKind(title: string, metaJson: string | null | undefined): string | null {
  const combined = flatNorm(`${title} ${metaJson ?? ''}`);
  if (/\b(polmaraton|half marathon|half_marathon|21\s*1|21\s*097|21\s*km)\b/.test(combined)) return 'half';
  if (/\b(ultra|50\s*km|100\s*km)\b/.test(combined)) return 'ultra';
  if (/\b(maraton|marathon|42\s*195|42\s*km)\b/.test(combined)) return 'marathon';
  if (/\b10\s*km\b/.test(combined)) return '10k';
  if (/\b5\s*km\b/.test(combined)) return '5k';
  return null;
}

function isPolishWmEvent(e: TravelEvent): boolean {
  if (e.provider !== CONFIG.travel.worldsmarathons.provider) return false;
  if (flatNorm(e.country) === 'poland' || flatNorm(e.country) === 'polska') return true;
  return (e.meta ?? '').includes('"countryCode":"PL"');
}

function citiesClosePl(a: TravelEvent, b: TravelEvent): boolean {
  if (canonicalPlCity(a.city) === canonicalPlCity(b.city)) return true;
  return haversineKm(a.lat, a.lng, b.lat, b.lng) <= 15;
}

function matchesWmRace(mp: TravelEvent, wm: TravelEvent): boolean {
  if (!citiesClosePl(mp, wm)) return false;
  const mpKind = raceDistanceKind(mp.title, mp.meta);
  const wmKind = raceDistanceKind(wm.title, wm.meta);
  if (mpKind && wmKind && mpKind === wmKind) return true;
  if (flatNorm(mp.title) === flatNorm(wm.title)) return true;
  return containment(titleTokens(mp.title, mp.city), titleTokens(wm.title, wm.city), 0.5);
}

function indexWmByDay(wmEvents: TravelEvent[]): Map<string, TravelEvent[]> {
  const byDay = new Map<string, TravelEvent[]>();
  for (const ev of wmEvents.filter(isPolishWmEvent)) {
    const day = warsawDateOf(ev.startMs);
    const list = byDay.get(day) ?? [];
    list.push(ev);
    byDay.set(day, list);
  }
  return byDay;
}

export function dedupeAgainstWorldsmarathons(mpEvents: TravelEvent[], wmEvents: TravelEvent[]): TravelEvent[] {
  const wmByDay = indexWmByDay(wmEvents);
  if (wmByDay.size === 0) return mpEvents;
  return mpEvents.filter((mp) => {
    const candidates = wmByDay.get(warsawDateOf(mp.startMs));
    if (!candidates) return true;
    return !candidates.some((wm) => matchesWmRace(mp, wm));
  });
}

function firstDayInRange(dates: string[], fromDay: string, toDay: string): string | null {
  const sorted = [...dates].sort();
  return sorted.find((d) => d >= fromDay && d <= toDay) ?? null;
}

function detailUrl(code: string): string {
  return `${CONFIG.providers.maratonypolskie.list}?dzial=3&action=5&code=${code}&bieganie`;
}

async function resolveMpCoords(
  city: string,
  opts: MpTravelOptions,
): Promise<{ lat: number; lng: number } | null> {
  if (opts.resolveGeo) return opts.resolveGeo(city);
  const geo = await resolveTravelGeo({
    name: city,
    city,
    store: opts.store,
    provider: MARATONYPOLSKIE_TRAVEL_PROVIDER,
    skipNetwork: opts.skipNetwork,
  });
  return geo ? { lat: geo.lat, lng: geo.lng } : null;
}

async function toMpTravelEvent(
  raw: MpEvent,
  fromDay: string,
  toDay: string,
  opts: MpTravelOptions,
): Promise<TravelEvent | null> {
  const title = raw.name.trim();
  const city = raw.city.trim();
  if (!raw.code || !title || !city) return null;
  if (MULTISPORT_RE.test(title)) return null;
  const raceDay = firstDayInRange(raw.dates, fromDay, toDay);
  if (!raceDay) return null;
  const point = await resolveMpCoords(city, opts);
  if (!point) return null;
  const meta = {
    distance: raw.distance,
    distances: raw.distance ? [raw.distance] : null,
    surface: null,
    difficulty: null,
    price: null,
    time: null,
    website: null,
    countryCode: 'PL',
    sourceUrl: detailUrl(raw.code),
  };
  return {
    provider: MARATONYPOLSKIE_TRAVEL_PROVIDER,
    externalId: raw.code,
    title,
    lat: point.lat,
    lng: point.lng,
    city,
    country: 'Poland',
    startMs: warsawMidnightMs(raceDay),
    tag: CONFIG.travel.tags.runs,
    link: googleAiSearchUrl(raceSearchQuery(title, city, raceDay.slice(0, 4))),
    meta: JSON.stringify(meta),
  };
}

function monthsForRange(fromDay: string, toDay: string): string[] {
  return monthlyRanges(fromDay, toDay).map((r) => `${r.from.slice(0, 7)}-01`);
}

function addUniqueMpEvent(item: MpEvent, seen: Set<string>, out: MpEvent[]): void {
  if (seen.has(item.code)) return;
  seen.add(item.code);
  out.push(item);
}

function appendUniqueRawEvents(rawList: MpEvent[], seen: Set<string>, out: MpEvent[]): void {
  for (const item of rawList) {
    addUniqueMpEvent(item, seen, out);
  }
}

async function appendMpTravelEvent(
  raw: MpEvent,
  fromDay: string,
  toDay: string,
  opts: MpTravelOptions,
  out: TravelEvent[],
): Promise<void> {
  const event = await toMpTravelEvent(raw, fromDay, toDay, opts);
  if (event) out.push(event);
}

export async function fetchMaratonyPolskieRange(
  fromDay: string,
  toDay: string,
  opts: MpTravelOptions = {},
): Promise<TravelEvent[]> {
  const fetchMonth = opts.fetchMonth ?? fetchList;
  const seenCodes = new Set<string>();
  const rawEvents: MpEvent[] = [];
  for (const monthDay of monthsForRange(fromDay, toDay)) {
    const monthRows = await fetchMonth(monthDay);
    appendUniqueRawEvents(monthRows, seenCodes, rawEvents);
  }
  const built: TravelEvent[] = [];
  for (const raw of rawEvents) {
    await appendMpTravelEvent(raw, fromDay, toDay, opts, built);
  }
  return opts.worldsmarathonsEvents ? dedupeAgainstWorldsmarathons(built, opts.worldsmarathonsEvents) : built;
}

export const MARATONYPOLSKIE_TRAVEL_SOURCE: TravelSource = {
  id: MARATONYPOLSKIE_TRAVEL_PROVIDER,
  fetchDay: (day, opts) => fetchMaratonyPolskieRange(day, day, opts),
  fetchRange: (fromDay, toDay, opts) => fetchMaratonyPolskieRange(fromDay, toDay, opts),
};
