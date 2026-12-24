import {
  EXOTIC_WAKACJE_COUNTRY_IDS,
  HOLIDAY_AIRPORTS,
  isExoticCountry,
  type HolidayAirportSpec,
} from '../airports';
import { normalizeRegionCluster } from '../dedup';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../provider';
import {
  isUltraOr24hAllInclusive,
  TG_AGENT_REVIEWED,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FIRST_MINUTE,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../signals';
import type { BoardGroup, HolidayRawOffer } from '../types';
import { buildWakacjeOfferUrl, canonicalizeWakacjeImageUrl } from '../urlSanitizer';
import {
  normalizeHolidayCountryName,
  resolveOfferOriginIata,
  ROUND_TRIP_REGION_RE,
} from './providerUtils';

export const WAKACJE_OFFERS_ENDPOINT = 'https://www.wakacje.pl/v2/api/offers';
export const WAKACJE_PAGE_LIMIT = 100;
export const WAKACJE_MAX_PAGE_NUMBER = 10;

export const DEFAULT_REQUEST_DELAY_MS = 2_200;
export const DEFAULT_REQUEST_JITTER_MS = 400;
export const DEFAULT_THROTTLE_BACKOFF_MS = 60_000;
const MAX_THROTTLE_BACKOFFS_PER_RUN = 3;
const REQUEST_TIMEOUT_MS = 20_000;

export interface WakacjeProviderOptions {
  delayMs?: number;
  jitterMs?: number;
  throttleBackoffMs?: number;
}

export interface WakacjeSliceSpec {
  originIata: string;
  departureId: number;
  departureDate: string;
  arrivalDate: string;
  sort: 1 | 11 | 13;
  order: 0 | 1;
  pageNumber: number;
  countryIds: readonly number[];
  attributes: readonly string[];
  isRoundTrip: boolean;
  durationMin: number;
  durationMax: number;
  label: string;
}

interface WakacjePlacePart {
  id?: number;
  name?: string;
  urlName?: string;
}

export interface WakacjeRawApiOffer {
  id?: number | string;
  offerId?: number | string;
  hotelId?: number | string;
  name?: string;
  urlName?: string;
  tourOperatorName?: string;
  tourOpCode?: string;
  offerType?: string;
  objType?: string;
  price?: number;
  priceOld?: number;
  promoLastMinute?: boolean;
  promoFirstMinute?: boolean;
  promoTop10?: boolean;
  photos?: Record<string, string[]>;
  ratingValue?: number;
  ratingReservationCount?: number;
  employeeRatingCount?: number;
  category?: number;
  place?: {
    country?: WakacjePlacePart;
    region?: WakacjePlacePart;
    city?: WakacjePlacePart;
  };
  departureDate?: string;
  durationNights?: number;
  duration?: number;
  departureType?: number;
  departurePlaceCode?: string;
  returnDestinationPlace?: string;
  service?: number;
  serviceDesc?: string;
}

interface WakacjeApiResponse {
  success?: boolean;
  data?: {
    count?: number;
    offers?: WakacjeRawApiOffer[];
  };
}

function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

function twoMonthWindows(todayIso: string): Array<{ from: string; to: string; idx: number }> {
  const ranges: Array<[number, number]> = [
    [1, 60],
    [61, 120],
    [121, 180],
    [181, 240],
    [241, 300],
    [301, 365],
  ];
  return ranges.map(([start, end], idx) => ({
    from: addDaysIso(todayIso, start),
    to: addDaysIso(todayIso, end),
    idx: idx + 1,
  }));
}

function sortOrderFor(sort: 1 | 11 | 13): 0 | 1 {
  return sort === 1 ? 0 : 1;
}

function makeSlice(
  airport: HolidayAirportSpec,
  from: string,
  to: string,
  sort: 1 | 11 | 13,
  opts: {
    pageNumber?: number;
    countryIds?: readonly number[];
    attributes?: readonly string[];
    isRoundTrip?: boolean;
    durationMin?: number;
    durationMax?: number;
    label: string;
  },
): WakacjeSliceSpec {
  return {
    originIata: airport.code,
    departureId: airport.wakacjeDepartureId,
    departureDate: from,
    arrivalDate: to,
    sort,
    order: sortOrderFor(sort),
    pageNumber: Math.min(WAKACJE_MAX_PAGE_NUMBER, opts.pageNumber ?? 1),
    countryIds: opts.countryIds ?? [],
    attributes: opts.attributes ?? [],
    isRoundTrip: opts.isRoundTrip ?? false,
    durationMin: opts.durationMin ?? 2,
    durationMax: opts.durationMax ?? 30,
    label: opts.label,
  };
}

function windowSortSlices(
  airport: HolidayAirportSpec,
  todayIso: string,
  sorts: ReadonlyArray<1 | 11 | 13>,
): WakacjeSliceSpec[] {
  return twoMonthWindows(todayIso).flatMap((win) =>
    sorts.map((sort) => makeSlice(airport, win.from, win.to, sort, { label: `w${win.idx}-s${sort}` })),
  );
}

function buildTier1Slices(airport: HolidayAirportSpec, todayIso: string): WakacjeSliceSpec[] {
  const slices = windowSortSlices(airport, todayIso, [1, 13, 11]);
  const yearStart = addDaysIso(todayIso, 1);
  const halfYear = addDaysIso(todayIso, 180);
  const halfYearNext = addDaysIso(todayIso, 181);
  const yearEnd = addDaysIso(todayIso, 365);
  slices.push(
    makeSlice(airport, yearStart, halfYear, 13, {
      countryIds: EXOTIC_WAKACJE_COUNTRY_IDS,
      label: 'exotic-h1',
    }),
  );
  slices.push(
    makeSlice(airport, halfYearNext, yearEnd, 13, {
      countryIds: EXOTIC_WAKACJE_COUNTRY_IDS,
      label: 'exotic-h2',
    }),
  );
  slices.push(makeSlice(airport, yearStart, yearEnd, 1, { durationMin: 9, durationMax: 15, label: 'dur-9-15' }));
  slices.push(makeSlice(airport, yearStart, yearEnd, 1, { durationMin: 16, durationMax: 30, label: 'dur-16+' }));
  return slices;
}

function buildTier15Slices(airport: HolidayAirportSpec, todayIso: string): WakacjeSliceSpec[] {
  const slices = windowSortSlices(airport, todayIso, [1, 13]);
  const yearStart = addDaysIso(todayIso, 1);
  const yearEnd = addDaysIso(todayIso, 365);
  slices.push(
    makeSlice(airport, yearStart, yearEnd, 13, {
      countryIds: EXOTIC_WAKACJE_COUNTRY_IDS,
      label: 'exotic-year',
    }),
  );
  slices.push(makeSlice(airport, yearStart, yearEnd, 1, { durationMin: 9, durationMax: 15, label: 'dur-9-15' }));
  slices.push(makeSlice(airport, yearStart, yearEnd, 1, { durationMin: 16, durationMax: 30, label: 'dur-16+' }));
  return slices;
}

function buildTier2Slices(airport: HolidayAirportSpec, todayIso: string): WakacjeSliceSpec[] {
  const slices: WakacjeSliceSpec[] = [];
  for (const win of twoMonthWindows(todayIso)) {
    slices.push(makeSlice(airport, win.from, win.to, 1, { label: `w${win.idx}-s1` }));
  }
  const yearStart = addDaysIso(todayIso, 1);
  const halfYear = addDaysIso(todayIso, 180);
  const halfYearNext = addDaysIso(todayIso, 181);
  const yearEnd = addDaysIso(todayIso, 365);
  slices.push(makeSlice(airport, yearStart, halfYear, 13, { label: 'h1-s13' }));
  slices.push(makeSlice(airport, halfYearNext, yearEnd, 13, { label: 'h2-s13' }));
  slices.push(makeSlice(airport, yearStart, yearEnd, 1, { durationMin: 9, durationMax: 15, label: 'dur-9-15' }));
  slices.push(makeSlice(airport, yearStart, yearEnd, 1, { durationMin: 16, durationMax: 30, label: 'dur-16+' }));
  return slices;
}

function buildMicroSlices(airport: HolidayAirportSpec, todayIso: string): WakacjeSliceSpec[] {
  const pages = airport.code === 'IEG' ? 4 : 2;
  const yearStart = addDaysIso(todayIso, 1);
  const yearEnd = addDaysIso(todayIso, 365);
  const slices: WakacjeSliceSpec[] = [];
  for (let page = 1; page <= pages; page++) {
    slices.push(makeSlice(airport, yearStart, yearEnd, 1, { pageNumber: page, label: `full-p${page}` }));
  }
  return slices;
}

function buildRoundTripSlice(airport: HolidayAirportSpec, todayIso: string): WakacjeSliceSpec {
  return makeSlice(airport, addDaysIso(todayIso, 1), addDaysIso(todayIso, 365), 13, {
    attributes: ['R'],
    isRoundTrip: true,
    label: 'round-trip',
  });
}

function baseSlicesForAirport(airport: HolidayAirportSpec, todayIso: string): WakacjeSliceSpec[] {
  if (airport.fetchTier === 't1') return buildTier1Slices(airport, todayIso);
  if (airport.fetchTier === 't1_5') return buildTier15Slices(airport, todayIso);
  if (airport.fetchTier === 't2') return buildTier2Slices(airport, todayIso);
  return buildMicroSlices(airport, todayIso);
}

function slicesForAirport(airport: HolidayAirportSpec, todayIso: string): WakacjeSliceSpec[] {
  return [...baseSlicesForAirport(airport, todayIso), buildRoundTripSlice(airport, todayIso)];
}

export function buildWakacjeSliceMatrix(todayIso: string): WakacjeSliceSpec[] {
  const matrix: WakacjeSliceSpec[] = [];
  for (const airport of HOLIDAY_AIRPORTS) {
    matrix.push(...slicesForAirport(airport, todayIso));
  }
  return matrix;
}

export function buildWakacjeRequestBody(slice: WakacjeSliceSpec): string {
  const payload = [
    {
      method: 'search.tripsSearch',
      params: {
        brand: 'WAK',
        cityId: [],
        countryId: [...slice.countryIds],
        cruiseId: [],
        firstMinuteTui: false,
        flatArray: true,
        hotelId: [],
        imageLimit: 10,
        imageSizes: ['570,428'],
        limit: WAKACJE_PAGE_LIMIT,
        multiSearch: true,
        offersAttributes: [],
        priceHistory: 1,
        qsVersion: 'cx',
        recommendationVersion: 'noTUI',
        regionId: [],
        roundTripId: [],
        searchType: 'wczasy',
        type: 'tours',
        withHotelRate: 1,
        withPromoOffer: 0,
        withPromotionsInfo: false,
        query: {
          arrivalDate: slice.arrivalDate,
          attribute: [...slice.attributes],
          campTypes: [],
          candy: false,
          catalog: null,
          category: false,
          dedicatedOffer: false,
          departure: [slice.departureId],
          departureDate: slice.departureDate,
          duration: { min: slice.durationMin, max: slice.durationMax },
          firstminute: null,
          flush: false,
          maxCategory: 50,
          maxPrice: null,
          minCategory: null,
          minPrice: null,
          month: null,
          'not-attribute': false,
          obj_type: null,
          offerCode: null,
          order: slice.order,
          pageNumber: slice.pageNumber,
          pok: null,
          pricePerPerson: true,
          promotion: [],
          qsVersion: 'cx',
          qsVersionLast: 0,
          quickFiltersDeparture: null,
          rangeDate: null,
          rank: null,
          rooms: [{ adult: 2, ages: [], kid: 0 }],
          roomType: null,
          search: null,
          service: [],
          sort: slice.sort,
          tab: false,
          test: null,
          totalPrice: false,
          tourId: null,
          tourOpAndCode: null,
          type: [1],
          withoutCountry: [],
          withoutLast: 0,
          withoutTours: [],
          withoutTrips: [],
          year: null,
        },
      },
    },
  ];
  return JSON.stringify(payload);
}

export function mapWakacjeBoardGroup(serviceCode: number | undefined): BoardGroup {
  if (serviceCode === 1) return 'all_inclusive';
  if (serviceCode === 6) return 'fb';
  if (serviceCode === 2) return 'hb';
  if (serviceCode === 3) return 'bb';
  if (serviceCode === 4) return 'ro';
  return 'prog';
}

function firstWakacjePhoto(photos: Record<string, string[]> | undefined): string | null {
  if (!photos) return null;
  const list = photos['570,428'] ?? Object.values(photos)[0];
  if (!Array.isArray(list)) return null;
  return (
    list
      .map((path) => canonicalizeWakacjeImageUrl(path))
      .find((url): url is string => url !== null) ?? null
  );
}

const ROUND_TRIP_REGION_LABEL = 'Wycieczka objazdowa';
const ROUND_TRIP_BARE_REGION_RE = /^(?:wyc\.?|wycieczk[ai])\s*objazdow[ae]$/i;

function isWakacjeRoundTrip(raw: WakacjeRawApiOffer, isRoundTripSlice: boolean): boolean {
  if (isRoundTripSlice) return true;
  if (raw.offerType?.trim().toLowerCase() === 'objazdowe') return true;
  if (raw.objType?.trim().toUpperCase() === 'R') return true;
  return ROUND_TRIP_REGION_RE.test(raw.place?.region?.name?.trim() ?? '');
}

function resolveWakacjeRegion(rawRegionName: string | undefined, isRoundTrip: boolean): string {
  const trimmed = rawRegionName?.trim() ?? '';
  if (!isRoundTrip) return trimmed;
  if (!trimmed || ROUND_TRIP_BARE_REGION_RE.test(trimmed)) return ROUND_TRIP_REGION_LABEL;
  return trimmed;
}

function buildWakacjeTags(
  raw: WakacjeRawApiOffer,
  boardGroup: BoardGroup,
  boardDesc: string,
  country: string,
  isRoundTrip: boolean,
): number {
  let mask = 0;
  if (raw.promoLastMinute === true) mask |= TG_LAST_MINUTE;
  if (raw.promoFirstMinute === true) mask |= TG_FIRST_MINUTE;
  if (raw.promoTop10 === true) mask |= TG_TOP_10;
  if (raw.offerType === 'city-break' || raw.objType === 'CB') mask |= TG_CITY_BREAK;
  if (isUltraOr24hAllInclusive(boardGroup, boardDesc)) mask |= TG_ULTRA_OR_24H_ALL_INCLUSIVE;
  if (isExoticCountry(country)) mask |= TG_EXOTIC;
  if ((raw.employeeRatingCount ?? 0) > 0) mask |= TG_AGENT_REVIEWED;
  if (isRoundTrip) mask |= TG_ROUND_TRIP;
  return mask;
}

function extractNumericOfferId(raw: WakacjeRawApiOffer): string | null {
  const id = raw.id ?? raw.offerId;
  if (id === undefined || id === null) return null;
  const text = String(id).trim();
  return /^\d+$/.test(text) ? text : null;
}

function buildWakacjeSourceOfferId(
  numericOfferId: string,
  originIata: string,
  departureDate: string,
  nights: number,
  serviceCode: number | undefined,
): string | null {
  const yyyymmdd = departureDate.replace(/-/g, '');
  const service = typeof serviceCode === 'number' && Number.isInteger(serviceCode) ? serviceCode : 0;
  const composite = `${numericOfferId}-${originIata}-${yyyymmdd}-${nights}-${service}`;
  return composite.length <= 90 ? composite : null;
}

export function mapWakacjeOffer(
  raw: WakacjeRawApiOffer,
  fallbackOrigin: string,
  todayIso: string,
  isRoundTripSlice = false,
): HolidayRawOffer | null {
  if (raw.departureType !== undefined && raw.departureType !== 1) return null;
  const numericOfferId = extractNumericOfferId(raw);
  const price = Math.round(Number(raw.price ?? 0));
  const nights = Math.round(Number(raw.durationNights ?? raw.duration ?? 0));
  const departureDate = (raw.departureDate ?? '').trim();
  if (!numericOfferId || price <= 0 || nights < 1 || nights > 60) return null;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(departureDate) || departureDate <= todayIso) return null;
  return buildMappedWakacjeOffer(
    raw,
    numericOfferId,
    price,
    nights,
    departureDate,
    fallbackOrigin,
    isRoundTripSlice,
  );
}

function buildMappedWakacjeOffer(
  raw: WakacjeRawApiOffer,
  numericOfferId: string,
  price: number,
  nights: number,
  departureDate: string,
  fallbackOrigin: string,
  isRoundTripSlice: boolean,
): HolidayRawOffer | null {
  const originIata = resolveOfferOriginIata(raw.departurePlaceCode, fallbackOrigin);
  const isRoundTrip = isWakacjeRoundTrip(raw, isRoundTripSlice);
  const country = normalizeHolidayCountryName(raw.place?.country?.name);
  const region = resolveWakacjeRegion(raw.place?.region?.name, isRoundTrip);
  const hotelName = raw.name?.trim() ?? '';
  if (!originIata || !country || !region || !hotelName) return null;
  const sourceOfferId = buildWakacjeSourceOfferId(
    numericOfferId,
    originIata,
    departureDate,
    nights,
    raw.service,
  );
  if (!sourceOfferId) return null;
  const offerUrl = buildWakacjeOfferUrl(
    raw.place?.country?.urlName ?? '',
    raw.place?.region?.urlName ?? '',
    raw.place?.city?.urlName ?? null,
    raw.urlName ?? '',
    numericOfferId,
  );
  const imageUrl = firstWakacjePhoto(raw.photos);
  if (!offerUrl || !imageUrl) return null;
  const boardGroup = mapWakacjeBoardGroup(raw.service);
  const boardDesc = raw.serviceDesc?.trim() || boardGroup;
  const ratingRaw = Number(raw.ratingValue ?? 0);
  const rating5 = ratingRaw > 0 && ratingRaw <= 10 ? Math.round((ratingRaw / 2) * 100) / 100 : null;
  const reviewsCount = Number(raw.ratingReservationCount ?? 0) > 0 ? Math.round(Number(raw.ratingReservationCount)) : null;
  const priceOld = Math.round(Number(raw.priceOld ?? 0));
  const operatorRefPln = priceOld > price ? priceOld : null;
  const stars = Math.min(5, Math.max(0, Math.round(Number(raw.category ?? 0))));
  const hotelKey = String(raw.hotelId ?? numericOfferId).trim();
  const operatorCode = (raw.tourOpCode ?? raw.tourOperatorName ?? 'WAK').trim().toUpperCase();
  const regionCluster = normalizeRegionCluster(region || country);
  return {
    sourceHost: 'wakacje.pl',
    sourceOfferId,
    hotelKey,
    hotelName,
    country,
    region,
    city: raw.place?.city?.name?.trim() || null,
    tourOperator: raw.tourOperatorName?.trim() || 'Wakacje.pl',
    operatorCode,
    stars,
    rating5,
    reviewsCount,
    originIata,
    departureDate,
    nights,
    boardGroup,
    boardDesc,
    pricePln: price,
    operatorRefPln,
    imageUrl,
    offerUrl,
    tagsMask: buildWakacjeTags(raw, boardGroup, boardDesc, country, isRoundTrip),
    flagsMask: 0,
    giataCode: null,
    regionCluster,
  };
}

function isWafChallengeResponse(status: number, xIsBot: string | null): boolean {
  if (status === 403 || status === 202 || status === 405) return true;
  if (xIsBot !== null && xIsBot.trim() !== '0') return true;
  return false;
}

function isPureThrottle403(status: number, xIsBot: string | null): boolean {
  if (status !== 403) return false;
  return xIsBot === null || xIsBot.trim() === '' || xIsBot.trim() === '0';
}

export function computeWakacjeDelayMs(index: number, delayMs: number, jitterMs: number): number {
  if (delayMs <= 0) return 0;
  if (jitterMs <= 0) return delayMs;
  const jitterStep = (index * 73 + 19) % (jitterMs + 1);
  return delayMs + jitterStep;
}

function countSlicesPerOrigin(matrix: readonly WakacjeSliceSpec[]): Map<string, number> {
  const counts = new Map<string, number>();
  for (const slice of matrix) {
    counts.set(slice.originIata, (counts.get(slice.originIata) ?? 0) + 1);
  }
  return counts;
}

function collectCompletedOrigins(
  expectedByOrigin: ReadonlyMap<string, number>,
  completedByOrigin: ReadonlyMap<string, number>,
): string[] {
  return [...expectedByOrigin.entries()]
    .filter(([origin, expected]) => (completedByOrigin.get(origin) ?? 0) === expected)
    .map(([origin]) => origin);
}

async function fetchWakacjeSlice(
  slice: WakacjeSliceSpec,
  fetchImpl: typeof fetch,
): Promise<{ status: number; xIsBot: string | null; offers: WakacjeRawApiOffer[]; error: string | null }> {
  const res = await fetchImpl(WAKACJE_OFFERS_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'Accept-Language': 'pl-PL,pl;q=0.9',
      'User-Agent':
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    },
    body: buildWakacjeRequestBody(slice),
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  const xIsBot = res.headers.get('x-is-bot');
  if (isWafChallengeResponse(res.status, xIsBot)) {
    return { status: res.status, xIsBot, offers: [], error: `WAF block (${res.status}, x-is-bot=${xIsBot})` };
  }
  if (!res.ok) {
    return { status: res.status, xIsBot, offers: [], error: `HTTP ${res.status}` };
  }
  const body = (await res.json()) as WakacjeApiResponse;
  return { status: res.status, xIsBot, offers: body.data?.offers ?? [], error: null };
}

async function defaultSleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

interface WakacjeRunState {
  requestsSent: number;
  offersEmitted: number;
  wafBlocked: boolean;
  errors: string[];
  throttleBackoffsUsed: number;
  completedSlicesByOrigin: Map<string, number>;
}

interface WakacjeSliceResult {
  emitted: number;
  wafBlocked: boolean;
  error: string | null;
}

export class WakacjeProvider implements HolidayProvider {
  readonly host = 'wakacje.pl' as const;
  private readonly delayMs: number;
  private readonly jitterMs: number;
  private readonly throttleBackoffMs: number;

  constructor(options: WakacjeProviderOptions = {}) {
    this.delayMs = options.delayMs ?? DEFAULT_REQUEST_DELAY_MS;
    this.jitterMs = options.jitterMs ?? DEFAULT_REQUEST_JITTER_MS;
    this.throttleBackoffMs = options.throttleBackoffMs ?? DEFAULT_THROTTLE_BACKOFF_MS;
  }

  async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
    const fetchImpl = ctx.fetchImpl ?? fetch;
    const sleepFn = ctx.sleepMs ?? defaultSleep;
    const matrix = buildWakacjeSliceMatrix(ctx.todayIso);
    const expectedByOrigin = countSlicesPerOrigin(matrix);
    const state: WakacjeRunState = {
      requestsSent: 0,
      offersEmitted: 0,
      wafBlocked: false,
      errors: [],
      throttleBackoffsUsed: 0,
      completedSlicesByOrigin: new Map(),
    };
    await this.processMatrix(matrix, 0, fetchImpl, sleepFn, ctx, state);
    return {
      host: this.host,
      requestsSent: state.requestsSent,
      offersEmitted: state.offersEmitted,
      wafBlocked: state.wafBlocked,
      errors: state.errors,
      completedOrigins: collectCompletedOrigins(expectedByOrigin, state.completedSlicesByOrigin),
    };
  }

  private async processMatrix(
    matrix: readonly WakacjeSliceSpec[],
    index: number,
    fetchImpl: typeof fetch,
    sleepFn: (ms: number) => Promise<void>,
    ctx: HolidayProviderContext,
    state: WakacjeRunState,
  ): Promise<void> {
    if (index >= matrix.length) return;
    const slice = matrix[index];
    const step = await this.runOneSlice(slice, fetchImpl, sleepFn, ctx, state);
    state.offersEmitted += step.emitted;
    if (step.error) state.errors.push(`${slice.originIata}/${slice.label}: ${step.error}`);
    if (step.wafBlocked) {
      state.wafBlocked = true;
      return;
    }
    const prev = state.completedSlicesByOrigin.get(slice.originIata) ?? 0;
    state.completedSlicesByOrigin.set(slice.originIata, prev + 1);
    const pauseMs = computeWakacjeDelayMs(index, this.delayMs, this.jitterMs);
    if (index + 1 < matrix.length && pauseMs > 0) await sleepFn(pauseMs);
    await this.processMatrix(matrix, index + 1, fetchImpl, sleepFn, ctx, state);
  }

  private async fetchWithSingleThrottleBackoff(
    slice: WakacjeSliceSpec,
    fetchImpl: typeof fetch,
    sleepFn: (ms: number) => Promise<void>,
    state: WakacjeRunState,
  ): Promise<{ status: number; xIsBot: string | null; offers: WakacjeRawApiOffer[]; error: string | null }> {
    state.requestsSent++;
    const first = await fetchWakacjeSlice(slice, fetchImpl);
    const canBackoff =
      isPureThrottle403(first.status, first.xIsBot) &&
      state.throttleBackoffsUsed < MAX_THROTTLE_BACKOFFS_PER_RUN;
    if (!canBackoff) return first;
    state.throttleBackoffsUsed++;
    if (this.throttleBackoffMs > 0) await sleepFn(this.throttleBackoffMs);
    state.requestsSent++;
    return fetchWakacjeSlice(slice, fetchImpl);
  }

  private async runOneSlice(
    slice: WakacjeSliceSpec,
    fetchImpl: typeof fetch,
    sleepFn: (ms: number) => Promise<void>,
    ctx: HolidayProviderContext,
    state: WakacjeRunState,
  ): Promise<WakacjeSliceResult> {
    try {
      const res = await this.fetchWithSingleThrottleBackoff(slice, fetchImpl, sleepFn, state);
      if (isWafChallengeResponse(res.status, res.xIsBot)) {
        ctx.onWafBlock?.(this.host, res.status, res.xIsBot);
        return { emitted: 0, wafBlocked: true, error: res.error };
      }
      if (res.error) return { emitted: 0, wafBlocked: false, error: res.error };
      const mapped = res.offers
        .map((raw) => mapWakacjeOffer(raw, slice.originIata, ctx.todayIso, slice.isRoundTrip))
        .filter((offer): offer is HolidayRawOffer => offer !== null);
      if (mapped.length > 0) ctx.onOfferBatch(mapped);
      return { emitted: mapped.length, wafBlocked: false, error: null };
    } catch (err) {
      return { emitted: 0, wafBlocked: false, error: (err as Error).message };
    }
  }
}
