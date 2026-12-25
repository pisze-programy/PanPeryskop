import {
  buildDreamtoursDeepLinkUrl,
  buildHolidayOfferUrl,
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
  type DreamtoursDeepLinkParams,
} from '../../config/holidayProviders';
import { HOLIDAY_AIRPORTS, isExoticCountry, stripDiacriticsLower } from '../airports';
import { normalizeMerlinxId, normalizeRegionCluster } from '../dedup';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../provider';
import {
  isUltraOr24hAllInclusive,
  TG_BEACHFRONT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../signals';
import type { BoardGroup, HolidayRawOffer } from '../types';
import {
  buildTwelveMonthRanges,
  clampStars,
  collectCompletedOrigins,
  DEFAULT_PROVIDER_PACE_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  defaultBoardDesc,
  diffIsoDays,
  fetchJsonWithWafGuard,
  isValidFutureIsoDate,
  normalizeBoardGroup,
  normalizeHolidayCountryName,
  paceRequest,
  PLAN_B_HUB_IATAS,
  resolveOfferOriginIata,
  ROUND_TRIP_REGION_RE,
  stripUrlQueryAndHash,
  type JsonFetchResult,
} from './providerUtils';

export const DREAMTOURS_SEARCH_ENDPOINT = 'https://dreamtours.pl/api/search';
export const DREAMTOURS_PAGE_LIMIT = 500;
export const DREAMTOURS_MAX_PAGE = 2;
export const DREAMTOURS_DEFAULT_MAX_RETRIES = 2;
export const DREAMTOURS_MAX_RETRIES = 4;
export const DREAMTOURS_DEFAULT_RETRY_BASE_DELAY_MS = 1_000;

export const DREAMTOURS_POLISH_OPERATOR_CODES: readonly string[] = [
  'OREX',
  'BVBX',
  'BVBE',
  'WEZY',
  'WEZX',
  'DERD',
  'DERW',
  'DERP',
  'ECCO',
  'ECTR',
  'EPTR',
  'EXIM',
  'GRCS',
  'ITAK',
  'ITAG',
  'VITG',
  'VITX',
  'JOIN',
  'NKRA',
  'PLES',
  'OASI',
  'ONHO',
  'BVPR',
  'RNBW',
  'SFPL',
  'XTOP',
  'TOPT',
];

export const DREAMTOURS_TO_QUERY_VALUE = DREAMTOURS_POLISH_OPERATOR_CODES.join(',');

export interface DreamtoursProviderOptions {
  paceMs?: number;
  timeoutMs?: number;
  maxPages?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  origins?: readonly string[];
  destCountries?: readonly string[];
  destSliceOrigins?: ReadonlySet<string>;
}

export interface DreamtoursSliceSpec {
  originIata: string;
  yearMonth: string;
  fromIso: string;
  toIso: string;
  destCountry: string | null;
  label: string;
}

export interface DreamtoursRawOffer {
  id?: string;
  provider?: string;
  providerOfferId?: string;
  durationDays?: number;
  tourOperator?: string;
  tourOperatorCode?: string;
  offerType?: string;
  tripType?: string;
  category?: string;
  isGerman?: boolean;
  isSuspicious?: boolean;
  hotel?: {
    id?: string;
    name?: string;
    stars?: number;
    country?: string;
    providerOriginalCountry?: string;
    region?: string;
    city?: string;
    destination?: string;
    imageUrl?: string;
    originalImageUrl?: string;
    galleryImages?: string[];
    mappedGiataId?: string | number | null;
    mappedMerlinxId?: string | number | null;
    seoSlug?: string;
    canonicalSlug?: string;
    tripAdvisor?: { rating?: number; reviewsCount?: number };
    tripadvisorScore?: number;
    tripadvisorReviews?: number;
    tags?: string[];
    categories?: string[];
    attributes?: string[];
  };
  transport?: {
    type?: string;
    departureAirport?: string;
    departureDateTime?: string;
    arrivalDateTime?: string;
    stops?: number;
  };
  accommodation?: {
    boardType?: string;
    boardDescription?: string;
  };
  price?: {
    totalPricePln?: number;
    pricePerPersonPln?: number;
    isAvailable?: boolean;
  };
}

interface DreamtoursSearchResponse {
  status?: string;
  offers?: DreamtoursRawOffer[];
  hasMore?: boolean;
}

function buildSlicesForOriginMonth(
  originIata: string,
  yearMonth: string,
  fromIso: string,
  toIso: string,
  destCountries: readonly string[],
  destSliceOrigins: ReadonlySet<string>,
): DreamtoursSliceSpec[] {
  const shouldSliceByDest = destCountries.length > 0 && destSliceOrigins.has(originIata);
  if (!shouldSliceByDest) {
    return [{ originIata, yearMonth, fromIso, toIso, destCountry: null, label: yearMonth }];
  }
  return destCountries.map((destCountry) => ({
    originIata,
    yearMonth,
    fromIso,
    toIso,
    destCountry,
    label: `${yearMonth}:${destCountry}`,
  }));
}

export function buildDreamtoursSliceMatrix(
  todayIso: string,
  options: Pick<DreamtoursProviderOptions, 'origins' | 'destCountries' | 'destSliceOrigins'> = {},
): DreamtoursSliceSpec[] {
  const origins = options.origins ?? HOLIDAY_AIRPORTS.map((airport) => airport.code);
  const destCountries = (options.destCountries ?? []).map((item) => item.trim()).filter(Boolean);
  const destSliceOrigins = options.destSliceOrigins ?? PLAN_B_HUB_IATAS;
  const months = buildTwelveMonthRanges(todayIso);
  return origins.flatMap((originIata) =>
    months.flatMap((win) =>
      buildSlicesForOriginMonth(originIata, win.yearMonth, win.fromIso, win.toIso, destCountries, destSliceOrigins),
    ),
  );
}

export function buildDreamtoursSearchUrl(slice: DreamtoursSliceSpec, page: number): string {
  const safePage = Math.min(DREAMTOURS_MAX_PAGE, Math.max(1, page));
  const params = new URLSearchParams();
  params.set('TO', DREAMTOURS_TO_QUERY_VALUE);
  params.set('departureAirports', slice.originIata);
  params.set('dateF', slice.fromIso);
  params.set('dateT', slice.toIso);
  params.set('limit', String(DREAMTOURS_PAGE_LIMIT));
  params.set('page', String(safePage));
  params.set('stream', 'false');
  if (slice.destCountry) params.set('dest', slice.destCountry);
  return `${DREAMTOURS_SEARCH_ENDPOINT}?${params.toString()}`;
}

export function extractDreamtoursGiataCode(hotel: DreamtoursRawOffer['hotel']): string | null {
  if (!hotel) return null;
  const mapped = String(hotel.mappedGiataId ?? '')
    .replace(/^giata:/i, '')
    .trim();
  if (mapped && mapped !== '0') return mapped;
  const rawId = (hotel.id ?? '').trim();
  if (!/^giata:/i.test(rawId)) return null;
  const suffix = rawId.slice(6).trim();
  return suffix && suffix !== '0' ? suffix : null;
}

export function extractDreamtoursMerlinxId(hotel: DreamtoursRawOffer['hotel']): string | null {
  if (!hotel) return null;
  const mapped = normalizeMerlinxId(hotel.mappedMerlinxId);
  if (mapped) return mapped;
  const rawId = (hotel.id ?? '').trim();
  return /^merlinx:/i.test(rawId) ? normalizeMerlinxId(rawId) : null;
}

function slugifySegment(value: string): string {
  return stripDiacriticsLower(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const DREAMTOURS_CANONICAL_PATH_RE = /^[a-z0-9][a-z0-9,-]*,\d+(?:-m)?\/?$/;
const DREAMTOURS_POSITIVE_DIGITS_RE = /^[1-9]\d*$/;
const DREAMTOURS_TRAILING_ID_RE = /,\d+(?:-m)?$/;

function sanitizeSeoSlug(rawSlug: string | undefined): string {
  if (!rawSlug) return '';
  return stripDiacriticsLower(rawSlug)
    .replace(/[^a-z0-9,-]+/g, '-')
    .replace(/,-+|-,/g, ',')
    .replace(/,+/g, ',')
    .replace(/^[-,]+|[-,]+$/g, '')
    .replace(DREAMTOURS_TRAILING_ID_RE, '')
    .replace(/^[-,]+|[-,]+$/g, '');
}

function tryCanonicalDreamtoursUrl(rawCanonicalSlug: string | undefined): string | null {
  const stripped = stripUrlQueryAndHash(rawCanonicalSlug ?? '').trim().toLowerCase();
  if (!stripped) return null;
  const relative = stripped.replace(/^https:\/\/(?:www\.)?dreamtours\.pl\//, '').replace(/^\/+/, '');
  if (!DREAMTOURS_CANONICAL_PATH_RE.test(relative)) return null;
  const direct = `https://dreamtours.pl/${relative.replace(/\/+$/, '')}`;
  return isAllowedHolidayOfferUrl(direct, 'dreamtours.pl') ? direct : null;
}

function resolveDreamtoursUrlToken(giataCode: string | null, merlinxId: string | null): string {
  if (giataCode && DREAMTOURS_POSITIVE_DIGITS_RE.test(giataCode)) return giataCode;
  if (merlinxId && DREAMTOURS_POSITIVE_DIGITS_RE.test(merlinxId)) return `${merlinxId}-m`;
  return '';
}

export { buildDreamtoursDeepLinkUrl, type DreamtoursDeepLinkParams };

function buildDreamtoursCanonicalUrl(
  hotel: NonNullable<DreamtoursRawOffer['hotel']>,
  country: string,
  region: string,
  hotelName: string,
  giataCode: string | null,
  merlinxId: string | null,
): string | null {
  const direct = tryCanonicalDreamtoursUrl(hotel.canonicalSlug);
  if (direct) return direct;
  const seoSlug =
    sanitizeSeoSlug(hotel.seoSlug) ||
    [country, region, hotelName].map(slugifySegment).filter(Boolean).join(',');
  return buildHolidayOfferUrl(
    'dreamtours.pl',
    seoSlug,
    resolveDreamtoursUrlToken(giataCode, merlinxId),
  );
}

function firstValidDreamtoursImage(hotel: NonNullable<DreamtoursRawOffer['hotel']>): string | null {
  const candidates: string[] = [
    hotel.imageUrl ?? '',
    hotel.originalImageUrl ?? '',
    ...(Array.isArray(hotel.galleryImages) ? hotel.galleryImages : []),
  ];
  return (
    candidates
      .map((raw) => stripUrlQueryAndHash(raw))
      .find((url) => url.length > 0 && isAllowedHolidayImageUrl(url)) ?? null
  );
}

function resolveDreamtoursPricePln(price: DreamtoursRawOffer['price']): number {
  const perPerson = Number(price?.pricePerPersonPln ?? 0);
  if (Number.isFinite(perPerson) && perPerson > 0) return Math.round(perPerson);
  // Dreamtours /api/search returns totalPricePln for 2 adults by default.
  const total = Number(price?.totalPricePln ?? 0);
  if (!Number.isFinite(total) || total <= 0) return 0;
  return Math.round(total / 2);
}

function resolveDreamtoursNights(raw: DreamtoursRawOffer, departureDate: string): number {
  const arrivalDate = (raw.transport?.arrivalDateTime ?? '').trim().slice(0, 10);
  const diff = diffIsoDays(departureDate, arrivalDate);
  if (diff !== null && diff >= 1 && diff <= 60) return diff;
  return Math.round(Number(raw.durationDays ?? 0));
}

function parseDreamtoursRating(hotel: NonNullable<DreamtoursRawOffer['hotel']>): {
  rating5: number | null;
  reviewsCount: number | null;
} {
  const score = Number(hotel.tripAdvisor?.rating ?? hotel.tripadvisorScore ?? 0);
  const rating5 = Number.isFinite(score) && score > 0 && score <= 5 ? Math.round(score * 100) / 100 : null;
  const reviews = Math.round(Number(hotel.tripAdvisor?.reviewsCount ?? hotel.tripadvisorReviews ?? 0));
  return { rating5, reviewsCount: reviews > 0 ? reviews : null };
}

const DREAMTOURS_BEACHFRONT_TAG_RE = /beach_direct|beachfront|przy[_\s-]*pla[żz]/i;
const DREAMTOURS_FAMILY_TAG_RE = /family|kids|rodzin/i;
const DREAMTOURS_CITY_BREAK_TAG_RE = /city[_\s-]*break/i;
const DREAMTOURS_ROUND_TRIP_TAG_RE = /round[_\s-]*trip|objazdow/i;

function buildDreamtoursTags(
  raw: DreamtoursRawOffer,
  hotel: NonNullable<DreamtoursRawOffer['hotel']>,
  boardGroup: BoardGroup,
  boardCheckText: string,
  country: string,
  region: string,
): number {
  let mask = 0;
  const tagText = [
    ...(hotel.tags ?? []),
    ...(hotel.categories ?? []),
    ...(hotel.attributes ?? []),
  ].join(' ');
  const tripText = [raw.offerType ?? '', raw.tripType ?? '', raw.category ?? '', tagText].join(' ');
  if (isUltraOr24hAllInclusive(boardGroup, boardCheckText)) mask |= TG_ULTRA_OR_24H_ALL_INCLUSIVE;
  if (isExoticCountry(country)) mask |= TG_EXOTIC;
  if (DREAMTOURS_BEACHFRONT_TAG_RE.test(tagText)) mask |= TG_BEACHFRONT;
  if (DREAMTOURS_FAMILY_TAG_RE.test(tagText)) mask |= TG_FAMILY;
  if (DREAMTOURS_CITY_BREAK_TAG_RE.test(tripText)) mask |= TG_CITY_BREAK;
  if (DREAMTOURS_ROUND_TRIP_TAG_RE.test(tripText) || ROUND_TRIP_REGION_RE.test(region)) {
    mask |= TG_ROUND_TRIP;
  }
  return mask;
}

function resolveDreamtoursGeo(hotel: NonNullable<DreamtoursRawOffer['hotel']>): {
  country: string;
  region: string;
  city: string | null;
} {
  const destParts = (hotel.destination ?? '')
    .split(',')
    .map((part) => part.trim())
    .filter(Boolean);
  const rawCountry =
    hotel.country?.trim() || hotel.providerOriginalCountry?.trim() || destParts[0] || '';
  const country = normalizeHolidayCountryName(rawCountry);
  const region = hotel.region?.trim() || destParts[1] || country;
  const city = hotel.city?.trim() || destParts[2] || null;
  return { country, region, city };
}

export function mapDreamtoursOffer(
  raw: DreamtoursRawOffer,
  fallbackOrigin: string,
  todayIso: string,
): HolidayRawOffer | null {
  if (raw.isGerman === true || raw.isSuspicious === true) return null;
  if (raw.price?.isAvailable === false) return null;
  if (raw.transport?.type && raw.transport.type.toLowerCase() !== 'flight') return null;
  const originIata = resolveOfferOriginIata(raw.transport?.departureAirport, fallbackOrigin);
  const departureDate = (raw.transport?.departureDateTime ?? '').trim().slice(0, 10);
  const pricePln = resolveDreamtoursPricePln(raw.price);
  if (!originIata || !isValidFutureIsoDate(departureDate, todayIso) || pricePln <= 0) return null;
  const nights = resolveDreamtoursNights(raw, departureDate);
  if (nights < 1 || nights > 60 || !raw.hotel) return null;
  return buildMappedDreamtoursOffer(raw, raw.hotel, originIata, departureDate, pricePln, nights);
}

function resolveDreamtoursHotelKey(
  hotel: NonNullable<DreamtoursRawOffer['hotel']>,
  giataCode: string | null,
  merlinxId: string | null,
  rawId: string | undefined,
): string {
  if (giataCode) return `giata:${giataCode}`;
  const trimmedId = hotel.id?.trim() ?? '';
  if (trimmedId) return trimmedId;
  if (merlinxId) return merlinxId;
  return (rawId ?? '').trim();
}

function buildMappedDreamtoursOffer(
  raw: DreamtoursRawOffer,
  hotel: NonNullable<DreamtoursRawOffer['hotel']>,
  originIata: string,
  departureDate: string,
  pricePln: number,
  nights: number,
): HolidayRawOffer | null {
  const hotelName = hotel.name?.trim() ?? '';
  const geo = resolveDreamtoursGeo(hotel);
  if (!hotelName || !geo.country || !geo.region) return null;
  const giataCode = extractDreamtoursGiataCode(hotel);
  const merlinxId = extractDreamtoursMerlinxId(hotel);
  const offerUrl = buildDreamtoursCanonicalUrl(
    hotel,
    geo.country,
    geo.region,
    hotelName,
    giataCode,
    merlinxId,
  );
  const imageUrl = firstValidDreamtoursImage(hotel);
  if (!offerUrl || !imageUrl) return null;
  const boardGroup = normalizeBoardGroup(raw.accommodation?.boardType, raw.accommodation?.boardDescription);
  const boardDesc = raw.accommodation?.boardDescription?.trim() || defaultBoardDesc(boardGroup);
  const operatorCode = (raw.tourOperatorCode ?? 'DT').trim().toUpperCase() || 'DT';
  const hotelKey = resolveDreamtoursHotelKey(hotel, giataCode, merlinxId, raw.id);
  if (!hotelKey) return null;
  const safeHotelId = hotelKey.replace(/[^a-zA-Z0-9_-]/g, '_');
  const yyyymmdd = departureDate.replace(/-/g, '');
  const sourceOfferId = `${safeHotelId}-${originIata}-${yyyymmdd}-${nights}-${boardGroup}-${operatorCode}`.slice(0, 88);
  const rating = parseDreamtoursRating(hotel);
  return {
    sourceHost: 'dreamtours.pl',
    sourceOfferId,
    hotelKey,
    hotelName,
    country: geo.country,
    region: geo.region,
    city: geo.city,
    tourOperator: raw.tourOperator?.trim() || operatorCode,
    operatorCode,
    stars: clampStars(Number(hotel.stars ?? 0)),
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    originIata,
    departureDate,
    nights,
    boardGroup,
    boardDesc,
    pricePln,
    operatorRefPln: null,
    imageUrl,
    offerUrl,
    tagsMask: buildDreamtoursTags(
      raw,
      hotel,
      boardGroup,
      `${raw.accommodation?.boardType ?? ''} ${boardDesc}`,
      geo.country,
      geo.region,
    ),
    flagsMask: 0,
    giataCode,
    ...(merlinxId ? { merlinxId } : {}),
    regionCluster: normalizeRegionCluster(geo.region),
  };
}

interface DreamtoursRunState {
  requestsSent: number;
  offersEmitted: number;
  wafBlocked: boolean;
  errors: string[];
  completedByOrigin: Map<string, number>;
}

function countDreamtoursSlicesPerOrigin(slices: readonly DreamtoursSliceSpec[]): Map<string, number> {
  const counts = new Map<string, number>();
  slices.forEach((slice) => {
    counts.set(slice.originIata, (counts.get(slice.originIata) ?? 0) + 1);
  });
  return counts;
}

function resolveDreamtoursMaxRetries(optionValue: number | undefined): number {
  const raw = optionValue ?? DREAMTOURS_DEFAULT_MAX_RETRIES;
  if (!Number.isFinite(raw)) return DREAMTOURS_DEFAULT_MAX_RETRIES;
  return Math.min(DREAMTOURS_MAX_RETRIES, Math.max(0, Math.floor(raw)));
}

function resolveDreamtoursRetryBaseDelayMs(optionValue: number | undefined): number {
  if (optionValue === undefined || !Number.isFinite(optionValue)) {
    return DREAMTOURS_DEFAULT_RETRY_BASE_DELAY_MS;
  }
  return Math.max(0, Math.floor(optionValue));
}

export class DreamtoursProvider implements HolidayProvider {
  readonly host = 'dreamtours.pl' as const;
  private readonly paceMs: number;
  private readonly timeoutMs: number;
  private readonly maxPages: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly origins?: readonly string[];
  private readonly destCountries?: readonly string[];
  private readonly destSliceOrigins?: ReadonlySet<string>;

  constructor(options: DreamtoursProviderOptions = {}) {
    this.paceMs = options.paceMs ?? DEFAULT_PROVIDER_PACE_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxPages = Math.min(DREAMTOURS_MAX_PAGE, Math.max(1, options.maxPages ?? DREAMTOURS_MAX_PAGE));
    this.maxRetries = resolveDreamtoursMaxRetries(options.maxRetries);
    this.retryBaseDelayMs = resolveDreamtoursRetryBaseDelayMs(options.retryBaseDelayMs);
    this.origins = options.origins;
    this.destCountries = options.destCountries;
    this.destSliceOrigins = options.destSliceOrigins;
  }

  async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
    const slices = buildDreamtoursSliceMatrix(ctx.todayIso, {
      origins: this.origins,
      destCountries: this.destCountries,
      destSliceOrigins: this.destSliceOrigins,
    });
    const expectedByOrigin = countDreamtoursSlicesPerOrigin(slices);
    const state: DreamtoursRunState = {
      requestsSent: 0,
      offersEmitted: 0,
      wafBlocked: false,
      errors: [],
      completedByOrigin: new Map(),
    };
    await this.processSlices(slices, 0, ctx, state);
    return {
      host: this.host,
      requestsSent: state.requestsSent,
      offersEmitted: state.offersEmitted,
      wafBlocked: state.wafBlocked,
      errors: state.errors,
      completedOrigins: collectCompletedOrigins(expectedByOrigin, state.completedByOrigin),
    };
  }

  private async processSlices(
    slices: readonly DreamtoursSliceSpec[],
    index: number,
    ctx: HolidayProviderContext,
    state: DreamtoursRunState,
  ): Promise<void> {
    if (index >= slices.length || state.wafBlocked) return;
    const slice = slices[index];
    const ok = await this.fetchSlicePages(slice, 1, ctx, state);
    if (ok && !state.wafBlocked) {
      state.completedByOrigin.set(slice.originIata, (state.completedByOrigin.get(slice.originIata) ?? 0) + 1);
    }
    await this.processSlices(slices, index + 1, ctx, state);
  }

  private async waitRetryBackoff(attempt: number, ctx: HolidayProviderContext): Promise<void> {
    const delayMs = this.retryBaseDelayMs * 2 ** attempt;
    if (delayMs > 0) await paceRequest(ctx, delayMs);
  }

  private escalateRateLimitResult(
    res: JsonFetchResult<DreamtoursSearchResponse>,
    ctx: HolidayProviderContext,
  ): JsonFetchResult<DreamtoursSearchResponse> {
    ctx.onWafBlock?.(this.host, res.status, res.xIsBot);
    return {
      ...res,
      wafBlocked: true,
      error: `WAF block (${res.status}, x-is-bot=${res.xIsBot})`,
    };
  }

  private async fetchSearchWithRateLimitRetries(
    url: string,
    attempt: number,
    ctx: HolidayProviderContext,
    state: DreamtoursRunState,
  ): Promise<JsonFetchResult<DreamtoursSearchResponse>> {
    if (attempt === 0 && state.requestsSent > 0) await paceRequest(ctx, this.paceMs);
    state.requestsSent++;
    const res = await fetchJsonWithWafGuard<DreamtoursSearchResponse>(this.host, url, ctx, {
      timeoutMs: this.timeoutMs,
      treat429AsTransient: true,
    });
    if (res.ok || res.wafBlocked || res.status !== 429) return res;
    if (attempt < this.maxRetries) {
      await this.waitRetryBackoff(attempt, ctx);
      return this.fetchSearchWithRateLimitRetries(url, attempt + 1, ctx, state);
    }
    return this.escalateRateLimitResult(res, ctx);
  }

  private async fetchSlicePages(
    slice: DreamtoursSliceSpec,
    page: number,
    ctx: HolidayProviderContext,
    state: DreamtoursRunState,
  ): Promise<boolean> {
    if (page > this.maxPages || state.wafBlocked) return true;
    const url = buildDreamtoursSearchUrl(slice, page);
    const res = await this.fetchSearchWithRateLimitRetries(url, 0, ctx, state);
    if (res.wafBlocked) {
      state.wafBlocked = true;
      state.errors.push(`${slice.originIata}/${slice.label}/p${page}: ${res.error}`);
      return false;
    }
    if (!res.ok || !res.data) {
      state.errors.push(`${slice.originIata}/${slice.label}/p${page}: ${res.error ?? 'empty response'}`);
      return false;
    }
    const rawOffers = Array.isArray(res.data.offers) ? res.data.offers : [];
    const mapped = rawOffers
      .map((raw) => mapDreamtoursOffer(raw, slice.originIata, ctx.todayIso))
      .filter((offer): offer is HolidayRawOffer => offer !== null);
    if (mapped.length > 0) {
      ctx.onOfferBatch(mapped);
      state.offersEmitted += mapped.length;
    }
    const hasMore = res.data.hasMore ?? rawOffers.length >= DREAMTOURS_PAGE_LIMIT;
    if (page >= this.maxPages || rawOffers.length === 0 || !hasMore) return true;
    return this.fetchSlicePages(slice, page + 1, ctx, state);
  }
}
