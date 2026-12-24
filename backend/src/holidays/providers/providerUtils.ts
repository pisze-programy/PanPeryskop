import {
  addDaysIso,
  diffIsoDays,
  isValidIsoDate,
} from '../../config/holidaySignals';
import { normalizeOriginCode, stripDiacriticsLower } from '../airports';
import type { HolidayProviderContext } from '../provider';
import type { BoardGroup, HolidaySourceHost } from '../types';

export { addDaysIso, diffIsoDays, isValidIsoDate };

export const DEFAULT_PROVIDER_PACE_MS = 1_200;
export const DEFAULT_REQUEST_TIMEOUT_MS = 45_000;

export const BROWSER_USER_AGENT =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const PLAN_B_HUB_IATAS: ReadonlySet<string> = new Set([
  'WAW',
  'KTW',
  'GDN',
  'KRK',
  'WRO',
  'POZ',
  'BER',
  'WMI',
]);

export const PLAN_B_PEAK_MONTHS: ReadonlySet<number> = new Set([5, 6, 7, 8, 9]);

export type HolidayPlanMode = 'plan_a' | 'plan_b';

export interface DateRangeWindow {
  yearMonth: string;
  fromIso: string;
  toIso: string;
  label: string;
}

export interface JsonFetchOptions {
  method?: 'GET' | 'POST';
  body?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  treat429AsTransient?: boolean;
}

export interface JsonFetchResult<T> {
  ok: boolean;
  status: number;
  wafBlocked: boolean;
  xIsBot: string | null;
  data: T | null;
  error: string | null;
}

const BOARD_ENUM_MAP: Readonly<Record<string, BoardGroup>> = {
  ai: 'all_inclusive',
  uai: 'all_inclusive',
  all_inclusive: 'all_inclusive',
  fb: 'fb',
  full_board: 'fb',
  hb: 'hb',
  hb_plus: 'hb',
  half_board: 'hb',
  breakfast_and_dinner: 'hb',
  bb: 'bb',
  breakfast: 'bb',
  ro: 'ro',
  ov: 'ro',
  without: 'ro',
  room_only: 'ro',
  prog: 'prog',
  according_to_program: 'prog',
};

const HOLIDAY_COUNTRY_ALIAS_MAP: Readonly<Record<string, string>> = {
  'tanzania i zanzibar': 'Tanzania',
  'emiraty arabskie': 'Emiraty Arabskie',
  'zjednoczone emiraty arabskie': 'Emiraty Arabskie',
  'katar bahrain': 'Katar',
  'katar bahrajn': 'Katar',
  wegry: 'Węgry',
  hu: 'Węgry',
  tuerkei: 'Turcja',
  turkei: 'Turcja',
  kroatien: 'Chorwacja',
  om: 'Oman',
  ie: 'Irlandia',
  spain: 'Hiszpania',
  'stany zjednoczone': 'USA',
  usa: 'USA',
  se: 'Szwecja',
  madera: 'Portugalia',
  macedonia: 'Macedonia Północna',
  'macedonia polnocna': 'Macedonia Północna',
};

export const ROUND_TRIP_REGION_RE = /\b(?:wyc\.?|wycieczk[ai])\s*objazdow[ae]\b/i;

const HTML_SPACE_ENTITY_RE = /&(?:nbsp|#160|#x0*a0);?/gi;
const AI_ABBREV_RE = /(?:^|[^a-z0-9])u?ai(?:$|[^a-z])/;
const LEGACY_ORIGIN_IATA_ALIASES: ReadonlyMap<string, string> = new Map([
  ['TXL', 'BER'],
  ['SXF', 'BER'],
]);

const DEFAULT_BOARD_LABELS: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'All Inclusive',
  fb: 'Trzy posiłki',
  hb: 'Śniadania i obiadokolacje',
  bb: 'Śniadania',
  ro: 'Bez wyżywienia',
  prog: 'Wg programu',
};

function padTwo(value: number): string {
  return String(value).padStart(2, '0');
}

export function daysInMonth(year: number, month1To12: number): number {
  return new Date(Date.UTC(year, month1To12, 0)).getUTCDate();
}

function buildSingleMonthRange(
  startYear: number,
  startMonth: number,
  offset: number,
  minFromIso: string,
): DateRangeWindow {
  const anchor = new Date(Date.UTC(startYear, startMonth - 1 + offset, 1));
  const year = anchor.getUTCFullYear();
  const month = anchor.getUTCMonth() + 1;
  const lastDay = daysInMonth(year, month);
  const yearMonth = `${year}-${padTwo(month)}`;
  const rawFrom = `${yearMonth}-01`;
  return {
    yearMonth,
    fromIso: rawFrom < minFromIso ? minFromIso : rawFrom,
    toIso: `${yearMonth}-${padTwo(lastDay)}`,
    label: yearMonth,
  };
}

export function buildTwelveMonthRanges(todayIso: string): DateRangeWindow[] {
  const tomorrowIso = addDaysIso(todayIso, 1);
  const [startYear, startMonth] = tomorrowIso.split('-').map(Number);
  return Array.from({ length: 12 }, (_, offset) =>
    buildSingleMonthRange(startYear, startMonth, offset, tomorrowIso),
  );
}

function clampWindowToMinDate(
  window: DateRangeWindow,
  minFromIso: string,
): DateRangeWindow | null {
  if (window.toIso < minFromIso) return null;
  if (window.fromIso >= minFromIso) return window;
  return { ...window, fromIso: minFromIso };
}

export function buildMonthTenDayWindows(
  yearMonth: string,
  minFromIso?: string,
): DateRangeWindow[] {
  const [year, month] = yearMonth.split('-').map(Number);
  const lastDay = daysInMonth(year, month);
  const lastStr = padTwo(lastDay);
  const windows: DateRangeWindow[] = [
    { yearMonth, fromIso: `${yearMonth}-01`, toIso: `${yearMonth}-10`, label: `${yearMonth}_d1_10` },
    { yearMonth, fromIso: `${yearMonth}-11`, toIso: `${yearMonth}-20`, label: `${yearMonth}_d11_20` },
    {
      yearMonth,
      fromIso: `${yearMonth}-21`,
      toIso: `${yearMonth}-${lastStr}`,
      label: `${yearMonth}_d21_${lastStr}`,
    },
  ];
  if (!minFromIso) return windows;
  return windows
    .map((win) => clampWindowToMinDate(win, minFromIso))
    .filter((win): win is DateRangeWindow => win !== null);
}

export function isPlanBSplitTarget(originIata: string, yearMonth: string): boolean {
  if (!PLAN_B_HUB_IATAS.has(originIata.trim().toUpperCase())) return false;
  const month = Number(yearMonth.split('-')[1]);
  return PLAN_B_PEAK_MONTHS.has(month);
}

function expandWindowForPlan(
  window: DateRangeWindow,
  originIata: string,
  planMode: HolidayPlanMode,
  minFromIso: string,
): DateRangeWindow[] {
  if (planMode !== 'plan_b') return [window];
  if (!isPlanBSplitTarget(originIata, window.yearMonth)) return [window];
  return buildMonthTenDayWindows(window.yearMonth, minFromIso);
}

export function buildAirportDateWindows(
  originIata: string,
  todayIso: string,
  planMode: HolidayPlanMode = 'plan_b',
): DateRangeWindow[] {
  const tomorrowIso = addDaysIso(todayIso, 1);
  return buildTwelveMonthRanges(todayIso).flatMap((win) =>
    expandWindowForPlan(win, originIata, planMode, tomorrowIso),
  );
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

export async function paceRequest(
  ctx: HolidayProviderContext,
  delayMs = DEFAULT_PROVIDER_PACE_MS,
): Promise<void> {
  if (delayMs <= 0) return;
  const sleepFn = ctx.sleepMs ?? defaultSleep;
  await sleepFn(delayMs);
}

export function isWafResponse(
  status: number,
  xIsBot: string | null,
  treat429AsTransient = false,
): boolean {
  if (status === 403 || status === 202) return true;
  if (status === 429 && !treat429AsTransient) return true;
  if (xIsBot === null) return false;
  const trimmed = xIsBot.trim();
  return trimmed.length > 0 && trimmed !== '0';
}

function buildRequestHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    Accept: 'application/json',
    'Accept-Encoding': 'gzip, deflate, br',
    'Accept-Language': 'pl-PL,pl;q=0.9',
    'User-Agent': BROWSER_USER_AGENT,
    ...extra,
  };
}

async function parseJsonResponse<T>(
  res: Response,
  xIsBot: string | null,
): Promise<JsonFetchResult<T>> {
  try {
    const data = (await res.json()) as T;
    return { ok: true, status: res.status, wafBlocked: false, xIsBot, data, error: null };
  } catch (err) {
    return {
      ok: false,
      status: res.status,
      wafBlocked: false,
      xIsBot,
      data: null,
      error: `Invalid JSON: ${(err as Error).message}`,
    };
  }
}

async function handleJsonHttpResponse<T>(
  host: HolidaySourceHost,
  res: Response,
  ctx: HolidayProviderContext,
  treat429AsTransient: boolean,
): Promise<JsonFetchResult<T>> {
  const xIsBot = res.headers.get('x-is-bot');
  if (isWafResponse(res.status, xIsBot, treat429AsTransient)) {
    ctx.onWafBlock?.(host, res.status, xIsBot);
    return {
      ok: false,
      status: res.status,
      wafBlocked: true,
      xIsBot,
      data: null,
      error: `WAF block (${res.status}, x-is-bot=${xIsBot})`,
    };
  }
  if (!res.ok) {
    return {
      ok: false,
      status: res.status,
      wafBlocked: false,
      xIsBot,
      data: null,
      error: `HTTP ${res.status}`,
    };
  }
  return parseJsonResponse<T>(res, xIsBot);
}

export async function fetchJsonWithWafGuard<T>(
  host: HolidaySourceHost,
  url: string,
  ctx: HolidayProviderContext,
  options: JsonFetchOptions = {},
): Promise<JsonFetchResult<T>> {
  const fetchImpl = ctx.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(url, {
      method: options.method ?? 'GET',
      headers: buildRequestHeaders(options.headers),
      body: options.body,
      signal: AbortSignal.timeout(options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS),
    });
    return handleJsonHttpResponse<T>(host, res, ctx, options.treat429AsTransient === true);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      wafBlocked: false,
      xIsBot: null,
      data: null,
      error: (err as Error).message,
    };
  }
}

function isAllInclusiveBoardText(norm: string): boolean {
  if (
    norm.startsWith('all_inclusive') ||
    norm.includes('all inclusive') ||
    norm.includes('all-inclusive')
  ) {
    return true;
  }
  return AI_ABBREV_RE.test(norm);
}

function classifyNormalizedBoardText(norm: string): BoardGroup | null {
  if (!norm) return null;
  const exact = BOARD_ENUM_MAP[norm];
  if (exact) return exact;
  if (isAllInclusiveBoardText(norm)) {
    return 'all_inclusive';
  }
  if (norm.includes('full_board') || norm.includes('full board') || norm.includes('trzy posilki') || norm.includes('3 posilki') || norm.includes('pelne wyzywienie')) {
    return 'fb';
  }
  if (norm.includes('breakfast_and_dinner') || norm.includes('half_board') || norm.includes('half board') || norm.includes('dwa posilki') || norm.includes('2 posilki') || norm.includes('obiadokolacj')) {
    return 'hb';
  }
  if (norm.includes('bed & breakfast') || norm.includes('bed and breakfast') || norm.includes('breakfast') || norm.includes('sniadani')) {
    return 'bb';
  }
  if (norm.includes('room_only') || norm.includes('room only') || norm.includes('bez wyzywienia') || norm.includes('tylko nocleg') || norm.includes('wlasne') || norm === 'without') {
    return 'ro';
  }
  if (norm.includes('program')) return 'prog';
  return null;
}

export function normalizeHolidayCountryName(raw: string | null | undefined): string {
  const collapsed = (raw ?? '')
    .replace(HTML_SPACE_ENTITY_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!collapsed) return '';
  const key = stripDiacriticsLower(collapsed).replace(/[-_]+/g, ' ').replace(/\s+/g, ' ');
  return HOLIDAY_COUNTRY_ALIAS_MAP[key] ?? collapsed;
}

export function normalizeBoardGroup(
  rawCode: string | null | undefined,
  rawDesc?: string | null,
): BoardGroup {
  const fromCode = classifyNormalizedBoardText(stripDiacriticsLower(rawCode ?? ''));
  if (fromCode) return fromCode;
  const fromDesc = classifyNormalizedBoardText(stripDiacriticsLower(rawDesc ?? ''));
  return fromDesc ?? 'prog';
}

export function defaultBoardDesc(boardGroup: BoardGroup): string {
  return DEFAULT_BOARD_LABELS[boardGroup];
}

export function stripUrlQueryAndHash(rawUrl: string): string {
  return rawUrl.trim().split('#')[0].split('?')[0];
}

export function isValidFutureIsoDate(isoDate: string, todayIso: string): boolean {
  return isValidIsoDate(isoDate) && isoDate > todayIso;
}

export function clampStars(rawStars: number): number {
  if (!Number.isFinite(rawStars) || rawStars <= 0) return 0;
  return Math.min(5, Math.max(0, Math.round(rawStars)));
}

export function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function resolveOfferOriginIata(
  rawDepartureCode: string | null | undefined,
  fallbackOrigin: string,
): string | null {
  const trimmed = (rawDepartureCode ?? '').trim().toUpperCase();
  if (trimmed.length > 0) {
    return normalizeOriginCode(LEGACY_ORIGIN_IATA_ALIASES.get(trimmed) ?? trimmed);
  }
  return normalizeOriginCode(fallbackOrigin);
}

export function collectCompletedOrigins(
  expectedByOrigin: ReadonlyMap<string, number>,
  completedByOrigin: ReadonlyMap<string, number>,
): string[] {
  return [...expectedByOrigin.entries()]
    .filter(([origin, expected]) => expected > 0 && (completedByOrigin.get(origin) ?? 0) === expected)
    .map(([origin]) => origin);
}
