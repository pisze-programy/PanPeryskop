import { CONFIG } from '../../config/index';

// formatToParts avoids locale short-date drift in Node 24; singletons avoid 55ms/1k CPU overhead.
const WARSAW_YMD_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Warsaw',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const WARSAW_OFFSET_FMT = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Warsaw',
  timeZoneName: 'shortOffset',
});

const WARSAW_ISO_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Warsaw',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hour12: false,
});

const MAX_MIDNIGHT_CACHE = 512;
const MAX_LOCAL_MS_CACHE = 1024;
const HHMM_RE = /^(\d{2}):(\d{2})$/;
const midnightCache = new Map<string, number>();
const localMsCache = new Map<string, number>();

function partValue(parts: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string {
  return parts.find((p) => p.type === type)?.value ?? '';
}

function warsawYmd(ms: number): string {
  const parts = WARSAW_YMD_FMT.formatToParts(new Date(ms));
  return `${partValue(parts, 'year')}-${partValue(parts, 'month')}-${partValue(parts, 'day')}`;
}

export function todayWarsaw(): string {
  return warsawYmd(Date.now());
}

export function tomorrowWarsaw(day = todayWarsaw()): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

export function addDaysWarsaw(day: string, n: number): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

export function warsawDateOf(ms: number): string {
  return warsawYmd(ms);
}

function computeWarsawMidnightMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map(Number);
  let t = Date.UTC(y, m - 1, d);
  while (warsawYmd(t) === isoDate) t -= CONFIG.time.hourMs;
  return t + CONFIG.time.hourMs;
}

function evictOldestKey(cache: Map<string, number>): void {
  const oldest = cache.keys().next().value;
  if (oldest !== undefined) cache.delete(oldest);
}

export function warsawMidnightMs(isoDate: string): number {
  const cached = midnightCache.get(isoDate);
  if (cached !== undefined) return cached;
  const value = computeWarsawMidnightMs(isoDate);
  if (midnightCache.size >= MAX_MIDNIGHT_CACHE) evictOldestKey(midnightCache);
  midnightCache.set(isoDate, value);
  return value;
}

function warsawOffsetMs(ms: number): number {
  return parseInt(warsawOffset(ms), 10) * CONFIG.time.hourMs;
}

function computeWarsawLocalMs(isoDate: string, hhmm: string): number {
  if (!HHMM_RE.test(hhmm)) return warsawMidnightMs(isoDate);
  const utcMs = Date.parse(`${isoDate}T${hhmm}:00Z`);
  if (!Number.isFinite(utcMs)) return warsawMidnightMs(isoDate);
  const firstGuess = utcMs - warsawOffsetMs(utcMs);
  return utcMs - warsawOffsetMs(firstGuess);
}

export function warsawLocalMs(isoDate: string, hhmm: string): number {
  const key = `${isoDate}|${hhmm}`;
  const cached = localMsCache.get(key);
  if (cached !== undefined) return cached;
  const value = computeWarsawLocalMs(isoDate, hhmm);
  if (localMsCache.size >= MAX_LOCAL_MS_CACHE) evictOldestKey(localMsCache);
  localMsCache.set(key, value);
  return value;
}

export function eventCreatedAtMs(isoDate: string): number {
  return warsawMidnightMs(isoDate) + CONFIG.time.visibilityOffsetMs;
}

export function eventDayEndMs(isoDate: string): number {
  return warsawMidnightMs(isoDate) + CONFIG.time.dayMs - 1;
}

export function warsawOffset(ms = Date.now()): string {
  const raw = partValue(WARSAW_OFFSET_FMT.formatToParts(new Date(ms)), 'timeZoneName');
  const off = raw.replace('GMT', '');
  const sign = off[0] === '-' ? '-' : '+';
  return `${sign}${off.replace(/^[+-]/, '').padStart(2, '0')}:00`;
}

export function toWarsawIso(ms: number): string {
  const parts = Object.fromEntries(
    WARSAW_ISO_FMT.formatToParts(new Date(ms))
      .filter((p) => p.type !== 'literal')
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}${warsawOffset(ms)}`;
}
