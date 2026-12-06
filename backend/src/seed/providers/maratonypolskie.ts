import { CONFIG } from '../../config/index';
// maratonypolskie.pl provider — 'fetch' transport, Worker executor. The site is a
// plain PHP calendar (no anti-bot, returns 200 from datacenter egress), so it runs
// on the CF Workers edge without a proxy. Content: Polish running events (grp=13).
//
// The list page (POST mp_index.php with a month/year) renders a table with one row
// per event: DYSC icon / DATE / PLACE (city [+distance]) / NAME + per-event `code`.
// There is no start hour and no geo on the site: startMs = 00:00 (showtimes null)
// and coordinates come from Nominatim via the city.
import { SeedProvider, SeedContext, SeedCandidate, ProviderId } from '../core/types';
import { warsawMidnightMs } from '../core/dates';
import { resolveGeo } from '../core/geo';
import type { VenueSession } from '../venues/venueStore';
import { UA_HEADERS } from './http';
import { snitchReport } from '../alert';

const MP_GRP = '13';
const MP_MONTHS = ['styczen', 'luty', 'marzec', 'kwiecien', 'maj', 'czerwiec', 'lipiec',
  'sierpien', 'wrzesien', 'pazdziernik', 'listopad', 'grudzien'];
const MP_TIMEOUT_MS = 10_000;

// iso-8859-2 (Latin-2) code points for bytes 0xA0..0xFF — the list/detail pages are
// served as charset=iso-8859-2 and the Workers TextDecoder only covers a limited
// set (no Latin-2), so decode manually (0x00-0x9F stay raw ASCII/control).
const LATIN2_HI = [
  0xa0, 0x0104, 0x02d8, 0x0141, 0x00a4, 0x013d, 0x015a, 0x00a7,
  0x00a8, 0x0160, 0x015e, 0x0164, 0x0179, 0x00ad, 0x017d, 0x017b,
  0x00b0, 0x0105, 0x02db, 0x0142, 0x00b4, 0x013e, 0x015b, 0x02c7,
  0x00b8, 0x0161, 0x015f, 0x0165, 0x017a, 0x02dd, 0x017e, 0x017c,
  0x0154, 0x00c1, 0x00c2, 0x0102, 0x00c4, 0x0139, 0x0106, 0x00c7,
  0x010c, 0x00c9, 0x0118, 0x00cb, 0x011a, 0x00cd, 0x00ce, 0x010e,
  0x0110, 0x0143, 0x0147, 0x00d3, 0x00d4, 0x0150, 0x00d6, 0x00d7,
  0x0158, 0x016e, 0x00da, 0x0170, 0x00dc, 0x00dd, 0x0162, 0x00df,
  0x0155, 0x00e1, 0x00e2, 0x0103, 0x00e4, 0x013a, 0x0107, 0x00e7,
  0x010d, 0x00e9, 0x0119, 0x00eb, 0x011b, 0x00ed, 0x00ee, 0x010f,
  0x0111, 0x0144, 0x0148, 0x00f3, 0x00f4, 0x0151, 0x00f6, 0x00f7,
  0x0159, 0x016f, 0x00fa, 0x0171, 0x00fc, 0x00fd, 0x0163, 0x02d9,
] as const;

function latin2Decode(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) {
    s += b >= 0xa0 ? String.fromCharCode(LATIN2_HI[b - 0xa0]) : String.fromCharCode(b);
  }
  return s;
}

function strip(html: string): string {
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
}

function decodeCodePoint(code: number, fallback: string): string {
  if (!Number.isFinite(code) || code <= 0 || code > 0x10ffff) return fallback;
  return String.fromCodePoint(code);
}

export function decodeEntities(s: string): string {
  return s
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, dec: string) => decodeCodePoint(parseInt(dec, 10), m))
    .replace(/&#x([0-9a-f]+);/gi, (m, hex: string) => decodeCodePoint(parseInt(hex, 16), m))
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function iso(y: number, m: number, d: number): string {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/** Parse the site's date formats: `2026.9.5`, `5.9.2026` and multi-day
 *  `19-20.09.2026` / `18-20.09.2026`. Drops the trailing `(so)` weekday. */
export function parseMpDate(raw: string): string[] {
  const s = raw.replace(/\s*\([a-z]{2}\)\s*$/i, '').trim();
  let m = s.match(/^(\d{4})\.(\d{1,2})\.(\d{1,2})$/);
  if (m) return [iso(+m[1], +m[2], +m[3])];
  m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})$/);
  if (m) return [iso(+m[3], +m[2], +m[1])];
  m = s.match(/^(\d{1,2})-(\d{1,2})(?:-(\d{1,2}))?\.(\d{1,2})\.(\d{4})$/);
  if (m) {
    const d1 = +m[1];
    const d2 = m[3] ? +m[3] : +m[2];
    const mon = +m[4];
    const y = +m[5];
    const out: string[] = [];
    for (let d = d1; d <= d2; d++) out.push(iso(y, mon, d));
    return out;
  }
  return [];
}

/** The MIEJSCE cell glues distance(s) to the city ("Gdańsk 5 km.",
 *  "Warszawa 42.195 km, 10 km") — strip every trailing distance segment. */
function parseMiejsce(raw: string): { city: string; distance: string | null } {
  let city = raw.replace(/\s+/g, ' ').trim();
  const distances: string[] = [];
  for (;;) {
    const m = city.match(/(\d+(?:[.,]\d+)?)\s*km\.?$/i);
    if (!m) break;
    distances.unshift(`${m[1].replace(',', '.')} km`);
    city = city.slice(0, m.index).replace(/,\s*$/, '').replace(/\.$/, '').trim();
  }
  return { city, distance: distances.length > 0 ? distances[0] : null };
}

export interface MpEvent {
  code: string;
  dates: string[];
  city: string;
  distance: string | null;
  name: string;
}

export function parseList(html: string): MpEvent[] {
  const out: MpEvent[] = [];
  const rows = html.match(/<tr[^>]*>[\s\S]*?<\/tr>/gi) || [];
  for (const row of rows) {
    if (!/action=5&code=/i.test(row)) continue;
    const tds = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 4) continue;
    const codeM = row.match(/code=(\d+)/i);
    const dates = parseMpDate(strip(tds[1]));
    if (!codeM || !dates.length) continue; // nav/ad rows
    const { city, distance } = parseMiejsce(strip(tds[2]));
    out.push({ code: codeM[1], dates, city, distance, name: decodeEntities(strip(tds[3])) });
  }
  return out;
}

// Our shared poster, hosted in R2 (posts/defaults/) and served by the public
// /media route. The event's own logo is not ours to use, so it is never read.
const POSTER = 'https://api.panperyskop.app/media/posts/defaults/maratony-poster.jpg';
const POSTER_THUMB = 'https://api.panperyskop.app/media/posts/defaults/maratony-poster-thumb.jpg';

export function searchLink(name: string, city: string, year: string): string {
  const query = [name, city, year].filter(Boolean).join(' ');
  return `https://www.google.com/search?q=${encodeURIComponent(query)}`;
}

export interface MpDetail {
  distance: string | null;
  officialLink: string | null;
  loggedIn: boolean;
}

const EMPTY_DETAIL: MpDetail = { distance: null, officialLink: null, loggedIn: false };

function parseDetailDistance(html: string): string | null {
  const row = html.match(/pikto\/dyst2\.png[\s\S]*?(?:<\/TR>|pikto\/|$)/i)?.[0];
  if (!row) return null;
  const raw = row.match(/<FONT SIZE=5>([^<]+)/i)?.[1]?.trim() ?? '';
  if (!raw || /^dystanse$/i.test(raw)) return null;
  return raw;
}

function parseDetailLink(html: string): string | null {
  const idx = html.search(/pikto\/inter2\.png/i);
  if (idx < 0) return null;
  const slice = html.slice(idx, idx + 600);
  const stop = slice.search(/ZAWODY DODAŁ/i);
  const cell = stop >= 0 ? slice.slice(0, stop) : slice;
  return cell.match(/<a[^>]+href=["']?(https?:\/\/[^"'\s>]+)/i)?.[1]?.trim() ?? null;
}

export function parseDetail(html: string): MpDetail {
  return {
    distance: parseDetailDistance(html),
    officialLink: parseDetailLink(html),
    loggedIn: /WYLOGUJ/i.test(html),
  };
}

export function fetchDetail(code: string, cookie: string | undefined): Promise<MpDetail> {
  const url = `${CONFIG.providers.maratonypolskie.list}?dzial=3&action=5&code=${code}&bieganie`;
  const headers: Record<string, string> = { ...UA_HEADERS };
  if (cookie) headers.Cookie = cookie;
  return fetch(url, { headers, signal: AbortSignal.timeout(MP_TIMEOUT_MS) })
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((buf) => (buf ? parseDetail(latin2Decode(new Uint8Array(buf))) : EMPTY_DETAIL))
    .catch(() => EMPTY_DETAIL);
}

function buildListBody(day: string): string {
  const [y, m] = day.split('-').map(Number);
  return new URLSearchParams({
    dzienp1: '1',
    dzienk1: '31',
    czasm1: MP_MONTHS[m - 1],
    czasr1: String(y),
    wojew: 'Wszystkie',
    mapa_nazwa: 'Polska',
    mapa_tryb2: 'Tekstowo',
    grp: MP_GRP,
    cykl: '',
    wielkosc: '2',
    dzial: '3',
    action: '1',
  }).toString();
}

export async function fetchListStrict(day: string): Promise<MpEvent[]> {
  const res = await fetch(CONFIG.providers.maratonypolskie.list, {
    method: 'POST',
    headers: { ...UA_HEADERS, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: buildListBody(day),
    signal: AbortSignal.timeout(MP_TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`maratonypolskie list ${day} -> ${res.status}`);
  const buf = await res.arrayBuffer();
  return parseList(latin2Decode(new Uint8Array(buf)));
}

export function fetchList(day: string): Promise<MpEvent[]> {
  return fetchListStrict(day).catch(() => []);
}

export interface MpCachedDetail {
  distance: string | null;
  officialLink: string | null;
}

export interface MpDetailCache {
  get(code: string): MpCachedDetail | null;
  set(code: string, detail: MpCachedDetail): void;
}

export interface MpRangeOptions {
  fromDay: string;
  toDay: string;
  detailCache?: MpDetailCache;
  venueSession?: VenueSession;
  fetchMonth?: (monthStartDay: string) => Promise<MpEvent[]>;
  fetchEventDetail?: (code: string, cookie: string | undefined) => Promise<MpDetail>;
  resolveCityGeo?: (city: string) => Promise<{ lat: number; lng: number } | null>;
}

export function monthsInRange(fromDay: string, toDay: string): string[] {
  const [startYear, startMonth] = fromDay.split('-').map(Number);
  const [endYear, endMonth] = toDay.split('-').map(Number);
  const firstIdx = startYear * 12 + (startMonth - 1);
  const lastIdx = endYear * 12 + (endMonth - 1);
  const out: string[] = [];
  for (let idx = firstIdx; idx <= lastIdx; idx++) {
    const year = Math.floor(idx / 12);
    const month = (idx % 12) + 1;
    out.push(`${year}-${String(month).padStart(2, '0')}-01`);
  }
  return out;
}

function mergeMpEventByCode(byCode: Map<string, MpEvent>, ev: MpEvent): void {
  const existing = byCode.get(ev.code);
  if (!existing) {
    byCode.set(ev.code, { ...ev, dates: [...ev.dates] });
    return;
  }
  const mergedDates = new Set([...existing.dates, ...ev.dates]);
  existing.dates = [...mergedDates].sort();
}

function collectMonthEvents(byCode: Map<string, MpEvent>, rows: MpEvent[]): void {
  for (const row of rows) mergeMpEventByCode(byCode, row);
}

async function resolveCachedMpDetail(
  code: string,
  cookie: string | undefined,
  opts: MpRangeOptions,
): Promise<{ detail: MpCachedDetail; expired: boolean }> {
  const cached = opts.detailCache?.get(code) ?? null;
  if (cached) return { detail: cached, expired: false };
  const fetcher = opts.fetchEventDetail ?? fetchDetail;
  const fresh = await fetcher(code, cookie);
  const expired = Boolean(cookie) && !fresh.loggedIn;
  const value: MpCachedDetail = { distance: fresh.distance, officialLink: fresh.officialLink };
  if (!expired) opts.detailCache?.set(code, value);
  return { detail: value, expired };
}

async function resolveMpCityGeoCached(
  city: string,
  cache: Map<string, { lat: number; lng: number } | null>,
  ctx: SeedContext,
  opts: MpRangeOptions,
): Promise<{ lat: number; lng: number } | null> {
  if (!city) return null;
  if (cache.has(city)) return cache.get(city) ?? null;
  const resolved = opts.resolveCityGeo
    ? await opts.resolveCityGeo(city)
    : await resolveGeo({
        name: city,
        city,
        db: ctx.env.DB,
        venueSession: opts.venueSession,
        provider: ProviderId.MARATONYPOLSKIE,
        fallback: undefined,
      });
  const point = resolved ? { lat: resolved.lat, lng: resolved.lng } : null;
  cache.set(city, point);
  return point;
}

function buildMpCandidateForDay(
  ev: MpEvent,
  day: string,
  distance: string | null,
  officialLink: string | null,
  geo: { lat: number; lng: number } | null,
): SeedCandidate {
  const year = day.slice(0, 4);
  return {
    source: ProviderId.MARATONYPOLSKIE,
    externalId: ev.dates.length > 1 ? `maratonypolskie-${ev.code}-${day}` : `maratonypolskie-${ev.code}`,
    title: ev.name,
    startMs: warsawMidnightMs(day),
    lat: geo ? geo.lat : null,
    lng: geo ? geo.lng : null,
    city: ev.city,
    venue: distance === null ? ev.city : `${ev.city} (${distance})`,
    address: '',
    link: officialLink === null ? searchLink(ev.name, ev.city, year) : officialLink,
    mediaUrl: POSTER,
    thumbUrl: POSTER_THUMB,
    tags: ['biegi'],
  };
}

async function processRangeMpEvent(
  ev: MpEvent,
  ctx: SeedContext,
  opts: MpRangeOptions,
  cityCache: Map<string, { lat: number; lng: number } | null>,
  out: SeedCandidate[],
): Promise<boolean> {
  const days = ev.dates.filter((d) => d >= opts.fromDay && d <= opts.toDay);
  if (days.length === 0) return false;
  const { detail, expired } = await resolveCachedMpDetail(ev.code, ctx.env.MARATONYPOLSKIE_COOKIE, opts);
  const distance = detail.distance === null ? ev.distance : detail.distance;
  const geo = await resolveMpCityGeoCached(ev.city, cityCache, ctx, opts);
  for (const day of days) out.push(buildMpCandidateForDay(ev, day, distance, detail.officialLink, geo));
  return expired;
}

export async function fetchMpRange(ctx: SeedContext, opts: MpRangeOptions): Promise<SeedCandidate[]> {
  const fetchMonth = opts.fetchMonth ?? fetchListStrict;
  const byCode = new Map<string, MpEvent>();
  for (const monthDay of monthsInRange(opts.fromDay, opts.toDay)) {
    collectMonthEvents(byCode, await fetchMonth(monthDay));
  }
  const cityCache = new Map<string, { lat: number; lng: number } | null>();
  const out: SeedCandidate[] = [];
  let cookieExpired = false;
  for (const ev of byCode.values()) {
    const expired = await processRangeMpEvent(ev, ctx, opts, cityCache, out);
    cookieExpired = cookieExpired || expired;
  }
  if (cookieExpired) {
    await snitchReport(ctx.env, 'panperyskop/seed/maratony-cookie', 'failed', {
      message: 'maratonypolskie session cookie expired',
      notify: 'on-error',
    });
  }
  return out;
}

export async function fetchMp(ctx: SeedContext): Promise<SeedCandidate[]> {
  const day = ctx.day;
  const cookie = ctx.env.MARATONYPOLSKIE_COOKIE;
  const year = day.slice(0, 4);
  const events = await fetchList(day);
  const out: SeedCandidate[] = [];
  let cookieExpired = false;
  for (const ev of events) {
    if (!ev.dates.includes(day)) continue;
    const detail = await fetchDetail(ev.code, cookie);
    if (cookie && !detail.loggedIn) cookieExpired = true;
    const distance = detail.distance === null ? ev.distance : detail.distance;
    let lat: number | null = null;
    let lng: number | null = null;
    if (ev.city) {
      const g = await resolveGeo({
        name: ev.city, city: ev.city, db: ctx.env.DB,
        provider: ProviderId.MARATONYPOLSKIE, fallback: undefined,
      });
      if (g) { lat = g.lat; lng = g.lng; }
    }
    out.push({
      source: ProviderId.MARATONYPOLSKIE,
      externalId: ev.dates.length > 1
        ? `maratonypolskie-${ev.code}-${day}`
        : `maratonypolskie-${ev.code}`,
      title: ev.name,
      startMs: ctx.dayStart,
      lat, lng,
      city: ev.city,
      venue: distance === null ? ev.city : `${ev.city} (${distance})`,
      address: '',
      link: detail.officialLink === null ? searchLink(ev.name, ev.city, year) : detail.officialLink,
      mediaUrl: POSTER,
      thumbUrl: POSTER_THUMB,
      tags: ['biegi'],
    });
  }
  if (cookieExpired) {
    await snitchReport(ctx.env, 'panperyskop/seed/maratony-cookie', 'failed', {
      message: 'maratonypolskie session cookie expired',
      notify: 'on-error',
    });
  }
  return out;
}

export const maratonypolskieProvider: SeedProvider = {
  id: ProviderId.MARATONYPOLSKIE,
  transport: 'fetch',
  fetchCandidates: fetchMp,
  fetchBytes: (ctx, url) => import('./http').then((m) => m.getBytes(url)),
  scopes: ['all'],
  fetchScope: (ctx, _scope) => fetchMp(ctx),
};
