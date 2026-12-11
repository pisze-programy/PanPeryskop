import { isExoticCountry, normalizeOriginCode, stripDiacriticsLower } from '../airports';
import { normalizeRegionCluster } from '../dedup';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../provider';
import {
  isUltraOr24hAllInclusive,
  TG_BEACHFRONT,
  TG_CHARTER_DIRECT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_FIRST_MINUTE,
  TG_LAST_MINUTE,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../signals';
import type { BoardGroup, HolidayRawOffer } from '../types';
import { canonicalizeTuiOfferUrl, rewriteTuiImageUrl } from '../urlSanitizer';

export const TUI_BASE_URL = 'https://www.tui.pl';
const REQUEST_DELAY_MS = 500;
const REQUEST_TIMEOUT_MS = 20_000;
const NEXT_DATA_MARKER = '<script id="__NEXT_DATA__"';
const POLISH_DATE_RE = /^(\d{2})\.(\d{2})\.(\d{4})$/;
const FAMILY_FEATURE_RE = /rodzin|dziec/i;
const BEACHFRONT_FEATURE_RE = /przy.*pla[żz]y/i;

export const TUI_SSR_PATHS: readonly string[] = [
  '/all-inclusive',
  '/oferty-first-minute-lato',
  '/last-minute',
  '/wypoczynek/egipt',
  '/wypoczynek/egipt/hurghada',
  '/wypoczynek/egipt/marsa-alam',
  '/wypoczynek/egipt/sharm-el-sheikh',
  '/wypoczynek/turcja',
  '/wypoczynek/turcja/riwiera-turecka',
  '/wypoczynek/turcja/turcja-egejska',
  '/wypoczynek/grecja',
  '/wypoczynek/grecja/kreta',
  '/wypoczynek/grecja/rodos',
  '/wypoczynek/grecja/korfu',
  '/wypoczynek/grecja/kos',
  '/wypoczynek/grecja/zakynthos',
  '/wypoczynek/hiszpania',
  '/wypoczynek/hiszpania/majorka',
  '/wypoczynek/hiszpania/costa-brava',
  '/wypoczynek/hiszpania/costa-del-sol',
  '/wypoczynek/wyspy-kanaryjskie',
  '/wypoczynek/wyspy-kanaryjskie/teneryfa',
  '/wypoczynek/wyspy-kanaryjskie/gran-canaria',
  '/wypoczynek/wyspy-kanaryjskie/fuerteventura',
  '/wypoczynek/wyspy-kanaryjskie/lanzarote',
  '/wypoczynek/bulgaria',
  '/wypoczynek/tunezja',
  '/wypoczynek/cypr',
  '/wypoczynek/portugalia',
  '/wypoczynek/portugalia/madera',
  '/wypoczynek/wlochy',
  '/wypoczynek/wlochy/sycylia',
  '/wypoczynek/wlochy/sardynia',
  '/wypoczynek/malta',
  '/wypoczynek/albania',
  '/wypoczynek/chorwacja',
  '/wypoczynek/czarnogora',
  '/wypoczynek/maroko',
  '/wypoczynek/dominikana',
  '/wypoczynek/meksyk',
  '/wypoczynek/malediwy',
  '/wypoczynek/tanzania',
  '/wypoczynek/tajlandia',
  '/wypoczynek/wyspy-zielonego-przyladka',
  '/wypoczynek/zjednoczone-emiraty-arabskie',
  '/wypoczynek/oman',
  '/wypoczynek/kenia',
  '/wypoczynek/sri-lanka',
  '/city-break',
  '/city-break/wlochy',
];

export interface TuiFlightSegment {
  departureAirportCode?: string;
  arrivalAirportCode?: string;
}

export interface TuiFlightInfo {
  segments?: TuiFlightSegment[];
}

export interface TuiOfferAttribute {
  code?: string;
  label?: string;
}

export type TuiBreadcrumbItem = string | { label?: string; url?: string };

export interface TuiRawSsrOffer {
  offerCode?: string;
  hotelCode?: string;
  hotelName?: string;
  giataCode?: string | number | null;
  offerUrl?: string;
  soldOut?: boolean;
  discountPerPersonPrice?: string | number;
  originalPerPersonPrice?: string | number;
  tags?: string[];
  offerAttributes?: TuiOfferAttribute[];
  features?: string[];
  tripAdvisorRating?: number | string | null;
  tripAdvisorReviewsNo?: number | string | null;
  hotelStandard?: number | string | null;
  boardCode?: string;
  boardType?: string;
  breadcrumbs?: TuiBreadcrumbItem[];
  city?: string | null;
  destinationCode?: string | null;
  departureDate?: string;
  duration?: number | string;
  departureFlight?: TuiFlightInfo | null;
  imageUrl?: string;
}

function extractBreadcrumbLabel(item: TuiBreadcrumbItem | undefined): string {
  if (typeof item === 'string') return item.trim();
  return typeof item?.label === 'string' ? item.label.trim() : '';
}

export function parsePolishDateToIso(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const match = POLISH_DATE_RE.exec(trimmed);
  if (!match) return null;
  return `${match[3]}-${match[2]}-${match[1]}`;
}

export function normalizeTuiCountry(breadcrumbs: readonly TuiBreadcrumbItem[] | undefined): {
  country: string;
  region: string;
} | null {
  if (!breadcrumbs || breadcrumbs.length === 0) return null;
  const first = extractBreadcrumbLabel(breadcrumbs[0]);
  if (!first) return null;
  const second = extractBreadcrumbLabel(breadcrumbs[1]);
  const normFirst = stripDiacriticsLower(first);
  if (normFirst === 'wyspy kanaryjskie') {
    return { country: 'Hiszpania', region: second || 'Wyspy Kanaryjskie' };
  }
  return { country: first, region: second || first };
}

export function mapTuiBoardGroup(boardCode: string | undefined, boardType: string | undefined): BoardGroup {
  const code = (boardCode ?? '').trim().toUpperCase();
  const label = stripDiacriticsLower(boardType ?? '');
  if (code.includes('AI') || label.includes('all inclusive')) return 'all_inclusive';
  if (code.includes('FB') || label.includes('trzy posilki') || label.includes('pelne')) return 'fb';
  if (code.includes('HB') || label.includes('dwa posilki') || label.includes('half board')) return 'hb';
  if (code.includes('BB') || label.includes('sniadania') || label.includes('breakfast')) return 'bb';
  if (code.includes('OV') || code.includes('RO') || label.includes('bez wyzywienia') || label.includes('wlasne')) {
    return 'ro';
  }
  return 'prog';
}

export function resolveTuiOriginIata(raw: TuiRawSsrOffer): string | null {
  const segmentCode = raw.departureFlight?.segments?.[0]?.departureAirportCode;
  const fromFlight = normalizeOriginCode(segmentCode);
  if (fromFlight) return fromFlight;
  const prefix = (raw.offerCode ?? '').trim().slice(0, 3);
  return normalizeOriginCode(prefix);
}

function parseIntPrice(value: string | number | undefined): number {
  if (typeof value === 'number') return Math.round(value);
  if (typeof value !== 'string') return 0;
  const digits = value.replace(/[^\d]/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

function hasFamilySignal(raw: TuiRawSsrOffer): boolean {
  const attrs = raw.offerAttributes ?? [];
  if (attrs.some((attr) => attr.code === 'GT03#TUZ-FAM')) return true;
  const features = raw.features ?? [];
  return features.some((text) => FAMILY_FEATURE_RE.test(text));
}

function hasBeachfrontSignal(raw: TuiRawSsrOffer): boolean {
  const features = raw.features ?? [];
  return features.some((text) => BEACHFRONT_FEATURE_RE.test(text));
}

function buildTuiTags(
  raw: TuiRawSsrOffer,
  offerUrl: string,
  boardGroup: BoardGroup,
  boardDesc: string,
  country: string,
): number {
  const tags = raw.tags ?? [];
  let mask = 0;
  if (tags.includes('LAST_MINUTE')) mask |= TG_LAST_MINUTE;
  if (tags.includes('FIRST_MINUTE')) mask |= TG_FIRST_MINUTE;
  if (offerUrl.includes('/city-break/')) mask |= TG_CITY_BREAK;
  if (isUltraOr24hAllInclusive(boardGroup, boardDesc)) mask |= TG_ULTRA_OR_24H_ALL_INCLUSIVE;
  if (isExoticCountry(country)) mask |= TG_EXOTIC;
  if (tags.includes('CHARTER_FLIGHT') && (raw.departureFlight?.segments?.length ?? 0) === 1) {
    mask |= TG_CHARTER_DIRECT;
  }
  if (hasFamilySignal(raw)) mask |= TG_FAMILY;
  if (hasBeachfrontSignal(raw)) mask |= TG_BEACHFRONT;
  return mask;
}

export function mapTuiOffer(raw: TuiRawSsrOffer, todayIso: string): HolidayRawOffer | null {
  if (raw.soldOut === true) return null;
  if (!raw.departureFlight) return null;
  const originIata = resolveTuiOriginIata(raw);
  const departureDate = parsePolishDateToIso(raw.departureDate);
  const pricePln = parseIntPrice(raw.discountPerPersonPrice);
  const nights = Math.round(Number(raw.duration ?? 0));
  if (!originIata || !departureDate || departureDate <= todayIso) return null;
  if (pricePln <= 0 || nights < 1 || nights > 60) return null;
  return buildMappedTuiOffer(raw, originIata, departureDate, pricePln, nights);
}

function buildMappedTuiOffer(
  raw: TuiRawSsrOffer,
  originIata: string,
  departureDate: string,
  pricePln: number,
  nights: number,
): HolidayRawOffer | null {
  const geo = normalizeTuiCountry(raw.breadcrumbs);
  const hotelName = raw.hotelName?.trim() ?? '';
  const sourceOfferId = raw.offerCode?.trim() ?? '';
  if (!geo || !hotelName || !sourceOfferId) return null;
  const offerUrl = canonicalizeTuiOfferUrl(raw.offerUrl ?? '');
  const imageUrl = rewriteTuiImageUrl(raw.imageUrl ?? '', 360, 270, 80);
  if (!offerUrl || !imageUrl) return null;
  const boardGroup = mapTuiBoardGroup(raw.boardCode, raw.boardType);
  const boardDesc = raw.boardType?.trim() || boardGroup;
  const origPrice = parseIntPrice(raw.originalPerPersonPrice);
  const operatorRefPln = origPrice > pricePln ? origPrice : null;
  const ratingNum = Number(raw.tripAdvisorRating ?? 0);
  const rating5 = ratingNum > 0 && ratingNum <= 5 ? Math.round(ratingNum * 100) / 100 : null;
  const reviewsNum = Math.round(Number(raw.tripAdvisorReviewsNo ?? 0));
  const reviewsCount = reviewsNum > 0 ? reviewsNum : null;
  const stars = Math.min(5, Math.max(0, Math.round(Number(raw.hotelStandard ?? 0))));
  const hotelKey = (raw.hotelCode ?? raw.giataCode ?? sourceOfferId).toString().trim();
  const giataCode = raw.giataCode !== undefined && raw.giataCode !== null ? String(raw.giataCode).trim() : null;
  return {
    sourceHost: 'tui.pl',
    sourceOfferId,
    hotelKey,
    hotelName,
    country: geo.country,
    region: geo.region,
    city: raw.city?.trim() || null,
    tourOperator: 'TUI Poland',
    operatorCode: 'TUI',
    stars,
    rating5,
    reviewsCount,
    originIata,
    departureDate,
    nights,
    boardGroup,
    boardDesc,
    pricePln,
    operatorRefPln,
    imageUrl,
    offerUrl,
    tagsMask: buildTuiTags(raw, offerUrl, boardGroup, boardDesc, geo.country),
    flagsMask: 0,
    giataCode: giataCode || null,
    regionCluster: normalizeRegionCluster(geo.region),
  };
}

function safeMapTuiOffer(raw: TuiRawSsrOffer, todayIso: string): HolidayRawOffer | null {
  try {
    return mapTuiOffer(raw, todayIso);
  } catch {
    return null;
  }
}

export function extractTuiNextDataJson(html: string): unknown | null {
  const markerIdx = html.indexOf(NEXT_DATA_MARKER);
  if (markerIdx < 0) return null;
  const openEnd = html.indexOf('>', markerIdx);
  if (openEnd < 0) return null;
  const closeIdx = html.indexOf('</script>', openEnd + 1);
  if (closeIdx < 0) return null;
  const rawPayload = html.slice(openEnd + 1, closeIdx).trim();
  if (!rawPayload) return null;
  return decodeNextDataPayload(rawPayload);
}

function decodeNextDataPayload(rawPayload: string): unknown | null {
  try {
    if (rawPayload.startsWith('{')) return JSON.parse(rawPayload);
    const decoded = Buffer.from(rawPayload, 'base64').toString('utf8');
    return JSON.parse(decoded);
  } catch {
    return null;
  }
}

export function extractTuiOffersFromHtml(html: string): TuiRawSsrOffer[] {
  const parsed = extractTuiNextDataJson(html) as {
    props?: { pageProps?: { initialOffersData?: Array<{ offers?: TuiRawSsrOffer[] }> } };
  } | null;
  const groups = parsed?.props?.pageProps?.initialOffersData;
  if (!Array.isArray(groups)) return [];
  return groups.flatMap((group) => (Array.isArray(group?.offers) ? group.offers : []));
}

function isTuiWafBlocked(status: number, headers: Headers): boolean {
  if (status === 403 || status === 202 || status === 405) return true;
  const wafAction = headers.get('x-amzn-waf-action');
  if (wafAction && /challenge|captcha/i.test(wafAction)) return true;
  return false;
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

interface TuiRunState {
  requestsSent: number;
  offersEmitted: number;
  wafBlocked: boolean;
  errors: string[];
}

export class TuiSsrProvider implements HolidayProvider {
  readonly host = 'tui.pl' as const;

  async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
    const fetchImpl = ctx.fetchImpl ?? fetch;
    const sleepFn = ctx.sleepMs ?? defaultSleep;
    const state: TuiRunState = {
      requestsSent: 0,
      offersEmitted: 0,
      wafBlocked: false,
      errors: [],
    };
    await this.processPages(0, fetchImpl, sleepFn, ctx, state);
    return { host: this.host, ...state };
  }

  private async processPages(
    index: number,
    fetchImpl: typeof fetch,
    sleepFn: (ms: number) => Promise<void>,
    ctx: HolidayProviderContext,
    state: TuiRunState,
  ): Promise<void> {
    if (index >= TUI_SSR_PATHS.length) return;
    const path = TUI_SSR_PATHS[index];
    state.requestsSent++;
    const step = await this.fetchOnePage(path, fetchImpl, ctx);
    state.offersEmitted += step.emitted;
    if (step.error) state.errors.push(`${path}: ${step.error}`);
    if (step.wafBlocked) {
      state.wafBlocked = true;
      return;
    }
    if (index + 1 < TUI_SSR_PATHS.length) await sleepFn(REQUEST_DELAY_MS);
    await this.processPages(index + 1, fetchImpl, sleepFn, ctx, state);
  }

  private async fetchOnePage(
    path: string,
    fetchImpl: typeof fetch,
    ctx: HolidayProviderContext,
  ): Promise<{ emitted: number; wafBlocked: boolean; error: string | null }> {
    try {
      const res = await fetchImpl(`${TUI_BASE_URL}${path}`, {
        headers: {
          Accept: 'text/html,application/xhtml+xml',
          'Accept-Language': 'pl-PL,pl;q=0.9',
          'User-Agent':
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (isTuiWafBlocked(res.status, res.headers)) {
        ctx.onWafBlock?.(this.host, res.status, res.headers.get('x-is-bot'));
        return { emitted: 0, wafBlocked: true, error: `WAF block (${res.status})` };
      }
      if (!res.ok) return { emitted: 0, wafBlocked: false, error: `HTTP ${res.status}` };
      const html = await res.text();
      const rawOffers = extractTuiOffersFromHtml(html);
      const mapped = rawOffers
        .map((offer) => safeMapTuiOffer(offer, ctx.todayIso))
        .filter((offer): offer is HolidayRawOffer => offer !== null);
      if (mapped.length > 0) ctx.onOfferBatch(mapped);
      return { emitted: mapped.length, wafBlocked: false, error: null };
    } catch (err) {
      return { emitted: 0, wafBlocked: false, error: (err as Error).message };
    }
  }
}
