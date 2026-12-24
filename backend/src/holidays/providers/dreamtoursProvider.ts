import {
  buildHolidayOfferUrl,
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
  isBlockedHolidayUrl,
} from '../../config/holidayProviders';
import { HOLIDAY_AIRPORTS, isExoticCountry, stripDiacriticsLower } from '../airports';
import { normalizeMerlinxId, normalizeRegionCluster } from '../dedup';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../provider';
import {
  isUltraOr24hAllInclusive,
  TG_BEACHFRONT,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../signals';
import type { BoardGroup, HolidayRawOffer } from '../types';
import {
  addDaysIso,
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
  paceRequest,
  PLAN_B_HUB_IATAS,
  resolveOfferOriginIata,
  stripUrlQueryAndHash,
} from './providerUtils';

export const DREAMTOURS_SEARCH_ENDPOINT = 'https://dreamtours.pl/api/search';
export const DREAMTOURS_PAGE_LIMIT = 500;
export const DREAMTOURS_MAX_PAGE = 2;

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

function sanitizeSeoSlug(rawSlug: string | undefined): string {
  if (!rawSlug) return '';
  return stripDiacriticsLower(rawSlug)
    .replace(/[^a-z0-9,-]+/g, '-')
    .replace(/,-+|-,/g, ',')
    .replace(/^-+|-+$/g, '');
}

function sanitizeUrlToken(rawToken: string): string {
  return rawToken
    .replace(/^(?:giata|merlinx|urania):/i, '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9,._-]/g, '');
}

function tryCanonicalDreamtoursUrl(rawCanonicalSlug: string | undefined): string | null {
  const canonical = stripUrlQueryAndHash(rawCanonicalSlug ?? '').replace(/^\/+/, '').toLowerCase();
  if (!/^(?:wakacje|oferty|hotele)\//.test(canonical)) return null;
  const direct = `https://dreamtours.pl/${canonical}`;
  return isAllowedHolidayOfferUrl(direct, 'dreamtours.pl') ? direct : null;
}

function resolveDreamtoursUrlToken(
  hotel: NonNullable<DreamtoursRawOffer['hotel']>,
  giataCode: string | null,
): string {
  const candidates = [giataCode ?? '', String(hotel.mappedMerlinxId ?? ''), hotel.id ?? ''];
  return candidates.map(sanitizeUrlToken).find((token) => token.length > 0 && token !== '0') ?? '';
}

export interface DreamtoursDeepLinkParams {
  originIata: string;
  departureDate: string;
  nights: number;
  boardGroup: BoardGroup;
  boardType?: string;
  operatorCode?: string;
  providerOfferId?: string;
}

const DREAMTOURS_BOARD_BY_GROUP: Readonly<Record<BoardGroup, string>> = {
  all_inclusive: 'AI',
  fb: 'FB',
  hb: 'HB',
  bb: 'BB',
  ro: 'RO',
  prog: 'PROG',
};

const DREAMTOURS_IATA_RE = /^[A-Z]{3}$/;
const DREAMTOURS_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const DREAMTOURS_BOARD_RE = /^[A-Za-z0-9_-]{1,24}$/;
const DREAMTOURS_TO_RE = /^[A-Z0-9_-]{2,16}$/;
const DREAMTOURS_OFFER_ID_RE = /^[A-Za-z0-9_.:-]{1,80}$/;

function resolveDreamtoursBoardParam(boardGroup: BoardGroup, rawBoardType?: string): string {
  const trimmed = (rawBoardType ?? '').trim();
  if (DREAMTOURS_BOARD_RE.test(trimmed)) return trimmed;
  return DREAMTOURS_BOARD_BY_GROUP[boardGroup];
}

export function buildDreamtoursDeepLinkUrl(
  baseOfferUrl: string,
  params: DreamtoursDeepLinkParams,
): string | null {
  const cleanBase = stripUrlQueryAndHash(baseOfferUrl);
  if (!isAllowedHolidayOfferUrl(cleanBase, 'dreamtours.pl')) return null;
  const origin = params.originIata.trim().toUpperCase();
  const dateF = params.departureDate.trim();
  const nights = Math.round(params.nights);
  if (!DREAMTOURS_IATA_RE.test(origin) || !DREAMTOURS_ISO_DATE_RE.test(dateF)) return null;
  if (nights < 1 || nights > 60) return null;
  const query = new URLSearchParams();
  query.set('departureAirports', origin);
  query.set('dateF', dateF);
  query.set('dateT', addDaysIso(dateF, nights));
  query.set('duration', String(nights));
  query.set('board', resolveDreamtoursBoardParam(params.boardGroup, params.boardType));
  const operatorCode = (params.operatorCode ?? '').trim().toUpperCase();
  if (DREAMTOURS_TO_RE.test(operatorCode)) query.set('TO', operatorCode);
  const providerOfferId = (params.providerOfferId ?? '').trim();
  if (DREAMTOURS_OFFER_ID_RE.test(providerOfferId)) query.set('offerId', providerOfferId);
  const built = `${cleanBase}?${query.toString()}`;
  return isBlockedHolidayUrl(built) ? null : built;
}

function buildDreamtoursCanonicalUrl(
  hotel: NonNullable<DreamtoursRawOffer['hotel']>,
  country: string,
  region: string,
  hotelName: string,
  giataCode: string | null,
): string | null {
  const direct = tryCanonicalDreamtoursUrl(hotel.canonicalSlug);
  if (direct) return direct;
  const seoSlug =
    sanitizeSeoSlug(hotel.seoSlug) ||
    [country, region, hotelName].map(slugifySegment).filter(Boolean).join(',');
  return buildHolidayOfferUrl('dreamtours.pl', seoSlug, resolveDreamtoursUrlToken(hotel, giataCode));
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

function buildDreamtoursTags(
  hotel: NonNullable<DreamtoursRawOffer['hotel']>,
  boardGroup: BoardGroup,
  boardCheckText: string,
  country: string,
): number {
  let mask = 0;
  const tagText = (hotel.tags ?? []).join(' ');
  if (isUltraOr24hAllInclusive(boardGroup, boardCheckText)) mask |= TG_ULTRA_OR_24H_ALL_INCLUSIVE;
  if (isExoticCountry(country)) mask |= TG_EXOTIC;
  if (/beach_direct|beachfront/i.test(tagText)) mask |= TG_BEACHFRONT;
  if (/family|kids/i.test(tagText)) mask |= TG_FAMILY;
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
  const country = hotel.country?.trim() || hotel.providerOriginalCountry?.trim() || destParts[0] || '';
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
  const baseOfferUrl = buildDreamtoursCanonicalUrl(hotel, geo.country, geo.region, hotelName, giataCode);
  const imageUrl = firstValidDreamtoursImage(hotel);
  if (!baseOfferUrl || !imageUrl) return null;
  const boardGroup = normalizeBoardGroup(raw.accommodation?.boardType, raw.accommodation?.boardDescription);
  const boardDesc = raw.accommodation?.boardDescription?.trim() || defaultBoardDesc(boardGroup);
  const operatorCode = (raw.tourOperatorCode ?? 'DT').trim().toUpperCase() || 'DT';
  const offerUrl =
    buildDreamtoursDeepLinkUrl(baseOfferUrl, {
      originIata,
      departureDate,
      nights,
      boardGroup,
      boardType: raw.accommodation?.boardType,
      operatorCode,
      providerOfferId: raw.providerOfferId?.trim() || raw.id?.trim(),
    }) ?? baseOfferUrl;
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
    tagsMask: buildDreamtoursTags(hotel, boardGroup, `${raw.accommodation?.boardType ?? ''} ${boardDesc}`, geo.country),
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

export class DreamtoursProvider implements HolidayProvider {
  readonly host = 'dreamtours.pl' as const;
  private readonly paceMs: number;
  private readonly timeoutMs: number;
  private readonly maxPages: number;
  private readonly origins?: readonly string[];
  private readonly destCountries?: readonly string[];
  private readonly destSliceOrigins?: ReadonlySet<string>;

  constructor(options: DreamtoursProviderOptions = {}) {
    this.paceMs = options.paceMs ?? DEFAULT_PROVIDER_PACE_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxPages = Math.min(DREAMTOURS_MAX_PAGE, Math.max(1, options.maxPages ?? DREAMTOURS_MAX_PAGE));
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

  private async fetchSlicePages(
    slice: DreamtoursSliceSpec,
    page: number,
    ctx: HolidayProviderContext,
    state: DreamtoursRunState,
  ): Promise<boolean> {
    if (page > this.maxPages || state.wafBlocked) return true;
    if (state.requestsSent > 0) await paceRequest(ctx, this.paceMs);
    state.requestsSent++;
    const url = buildDreamtoursSearchUrl(slice, page);
    const res = await fetchJsonWithWafGuard<DreamtoursSearchResponse>(this.host, url, ctx, {
      timeoutMs: this.timeoutMs,
    });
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
