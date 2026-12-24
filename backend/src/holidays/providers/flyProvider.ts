import { isAllowedHolidayImageUrl, isAllowedHolidayOfferUrl } from '../../config/holidayProviders';
import { HOLIDAY_AIRPORTS, isExoticCountry } from '../airports';
import { normalizeMerlinxId, normalizeRegionCluster } from '../dedup';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../provider';
import {
  isUltraOr24hAllInclusive,
  TG_BEACHFRONT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_FIRST_MINUTE,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../signals';
import type { BoardGroup, HolidayRawOffer } from '../types';
import {
  buildAirportDateWindows,
  clampStars,
  collectCompletedOrigins,
  DEFAULT_PROVIDER_PACE_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  defaultBoardDesc,
  diffIsoDays,
  fetchJsonWithWafGuard,
  fnv1aHex,
  isValidFutureIsoDate,
  normalizeBoardGroup,
  normalizeHolidayCountryName,
  paceRequest,
  resolveOfferOriginIata,
  ROUND_TRIP_REGION_RE,
  stripUrlQueryAndHash,
  type HolidayPlanMode,
  type JsonFetchResult,
} from './providerUtils';

export const FLY_SEARCH_ENDPOINT = 'https://fly.pl/api/fqs/v1/offers/search';
export const FLY_DEFAULT_PAGE_SIZE = 1_000;
export const FLY_MERLINX_SLICE_CAP = 3_500;
export const FLY_MAX_PAGES_PER_SLICE = 5;
export const FLY_DEFAULT_RATING_SCALE = 10;
export const FLY_DEFAULT_CONCURRENCY = 2;
export const FLY_MAX_CONCURRENCY = 4;
export const FLY_DEFAULT_MAX_RETRIES = 2;
export const FLY_MAX_RETRIES = 4;
export const FLY_DEFAULT_RETRY_BASE_DELAY_MS = 1_000;

const FLY_FAMILY_ATTR_RE = /rodzin/i;

export const FLY_DEPARTURE_LOCATION_BY_IATA: Readonly<Record<string, string>> = {
  WAW: 'Warszawa',
  KTW: 'Katowice',
  GDN: 'Gdańsk',
  KRK: 'Kraków',
  WRO: 'Wrocław',
  POZ: 'Poznań',
  BER: 'Berlin',
  WMI: 'Warszawa - Modlin',
  RZE: 'Rzeszów',
  LCJ: 'Łódź',
  LUZ: 'Lublin',
  RDO: 'Warszawa - Radom',
  BZG: 'Bydgoszcz',
  PRG: 'Praga',
  SZZ: 'Szczecin',
  IEG: 'Zielona Góra',
  SZY: 'Olsztyn - Mazury',
};

export interface FlyProviderOptions {
  planMode?: HolidayPlanMode;
  pageSize?: number;
  maxPagesPerSlice?: number;
  paceMs?: number;
  timeoutMs?: number;
  origins?: readonly string[];
  concurrency?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
}

export interface FlySliceSpec {
  originIata: string;
  departureLocation: string;
  yearMonth: string;
  fromIso: string;
  toIso: string;
  label: string;
}

export interface FlyRawCmsAttribute {
  name?: string;
}

export interface FlyRawCmsData {
  tripadvisorRating?: number;
  tripadvisorNumReviews?: number;
  googleRating?: number;
  googleUserRatingsTotal?: number;
  flyAttributes?: readonly FlyRawCmsAttribute[];
}

export interface FlyParsedRating {
  rating5: number | null;
  reviewsCount: number | null;
}

export interface FlyRawApiOffer {
  id?: string | number;
  objectId?: string | number;
  hotelId?: string | number;
  name?: string;
  country?: string;
  region?: string;
  city?: string;
  departureCode?: string;
  departureDate?: string;
  returnDate?: string;
  nights?: number;
  days?: number;
  catering?: string;
  cateringName?: string;
  serviceDesc?: string;
  objectType?: string;
  attributes?: readonly string[];
  operator?: string;
  operatorName?: string;
  price?: number;
  beforeDiscountPrice?: number;
  originalPrice?: number;
  categoryRating?: number;
  rating?: number;
  ratingScale?: number;
  maxRating?: number;
  reviewsCount?: number;
  cmsData?: FlyRawCmsData;
  thumbnailUrl?: string;
  publicUrl?: string;
  public_url?: string;
  isLastMinute?: boolean;
  isFirstMinute?: boolean;
}

interface FlyApiSearchResponse {
  data?: {
    count?: number;
    offers?: FlyRawApiOffer[];
  };
}

function resolveFlyConcurrency(optionValue: number | undefined): number {
  const raw = optionValue ?? FLY_DEFAULT_CONCURRENCY;
  if (!Number.isFinite(raw)) return FLY_DEFAULT_CONCURRENCY;
  return Math.min(FLY_MAX_CONCURRENCY, Math.max(1, Math.floor(raw)));
}

function resolveFlyMaxRetries(optionValue: number | undefined): number {
  const raw = optionValue ?? FLY_DEFAULT_MAX_RETRIES;
  if (!Number.isFinite(raw)) return FLY_DEFAULT_MAX_RETRIES;
  return Math.min(FLY_MAX_RETRIES, Math.max(0, Math.floor(raw)));
}

function resolveFlyRetryBaseDelayMs(optionValue: number | undefined): number {
  if (optionValue === undefined || !Number.isFinite(optionValue)) {
    return FLY_DEFAULT_RETRY_BASE_DELAY_MS;
  }
  return Math.max(0, Math.floor(optionValue));
}

function buildOriginFlySlices(
  originIata: string,
  todayIso: string,
  planMode: HolidayPlanMode,
): FlySliceSpec[] {
  const departureLocation = FLY_DEPARTURE_LOCATION_BY_IATA[originIata];
  if (!departureLocation) return [];
  return buildAirportDateWindows(originIata, todayIso, planMode).map((win) => ({
    originIata,
    departureLocation,
    yearMonth: win.yearMonth,
    fromIso: win.fromIso,
    toIso: win.toIso,
    label: win.label,
  }));
}

export function buildFlySliceMatrix(
  todayIso: string,
  planMode: HolidayPlanMode = 'plan_b',
  origins?: readonly string[],
): FlySliceSpec[] {
  const codes = origins ?? HOLIDAY_AIRPORTS.map((airport) => airport.code);
  return codes.flatMap((code) => buildOriginFlySlices(code, todayIso, planMode));
}

export function buildFlySearchUrl(slice: FlySliceSpec, page: number, pageSize: number): string {
  const params = new URLSearchParams();
  params.append('departureLocation[]', slice.departureLocation);
  params.set('startDate[min]', slice.fromIso);
  params.set('startDate[max]', slice.toIso);
  params.set('pager[group]', 'objects');
  params.set('pager[page]', String(page));
  params.set('pager[size]', String(pageSize));
  return `${FLY_SEARCH_ENDPOINT}?${params.toString()}`;
}

export function canonicalizeFlyOfferUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const cleaned = stripUrlQueryAndHash(rawUrl);
  if (!cleaned) return null;
  const absolute = cleaned.startsWith('http://') || cleaned.startsWith('https://')
    ? cleaned
    : `https://fly.pl${cleaned.startsWith('/') ? '' : '/'}${cleaned}`;
  return isAllowedHolidayOfferUrl(absolute, 'fly.pl') ? absolute : null;
}

function canonicalizeFlyImageUrl(rawUrl: string | undefined): string | null {
  if (!rawUrl) return null;
  const cleaned = stripUrlQueryAndHash(rawUrl);
  if (!cleaned) return null;
  return isAllowedHolidayImageUrl(cleaned) ? cleaned : null;
}

function parseFlyStars(categoryRating: number | undefined): number {
  const numeric = Number(categoryRating ?? 0);
  if (!Number.isFinite(numeric) || numeric <= 0) return 0;
  // fly.pl encodes stars in tenths (30 = 3 stars, 45 = 4.5 stars, 50 = 5 stars).
  return clampStars(numeric > 5 ? numeric / 10 : numeric);
}

function resolveFlyRatingScale(raw: Pick<FlyRawApiOffer, 'ratingScale' | 'maxRating'>): number {
  const explicit = Number(raw.ratingScale ?? raw.maxRating ?? FLY_DEFAULT_RATING_SCALE);
  if (!Number.isFinite(explicit) || explicit <= 0) return FLY_DEFAULT_RATING_SCALE;
  return explicit;
}

export function parseFlyRating5(
  rating: number | undefined,
  ratingScale = FLY_DEFAULT_RATING_SCALE,
): number | null {
  const numeric = Number(rating ?? 0);
  if (!Number.isFinite(numeric) || numeric <= 0) return null;
  if (!Number.isFinite(ratingScale) || ratingScale <= 0) return null;
  if (numeric > ratingScale) return null;
  return Math.round((numeric / ratingScale) * 5 * 100) / 100;
}

function parseDirectFiveScaleRating(rawRating: number | undefined): number | null {
  if (rawRating === undefined || rawRating === null) return null;
  const numeric = Number(rawRating);
  if (!Number.isFinite(numeric) || numeric <= 0 || numeric > 5) return null;
  const rounded = Math.round(numeric * 100) / 100;
  return rounded > 0 && rounded <= 5 ? rounded : null;
}

function parsePositiveReviewCount(rawCount: number | undefined): number | null {
  if (rawCount === undefined || rawCount === null) return null;
  const numeric = Math.round(Number(rawCount));
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function buildFlyRatingCandidates(
  raw: Pick<FlyRawApiOffer, 'cmsData' | 'rating' | 'ratingScale' | 'maxRating' | 'reviewsCount'>,
): readonly FlyParsedRating[] {
  const legacyRating = parseFlyRating5(raw.rating, resolveFlyRatingScale(raw));
  return [
    {
      rating5: parseDirectFiveScaleRating(raw.cmsData?.tripadvisorRating),
      reviewsCount: parsePositiveReviewCount(raw.cmsData?.tripadvisorNumReviews),
    },
    {
      rating5: parseDirectFiveScaleRating(raw.cmsData?.googleRating),
      reviewsCount: parsePositiveReviewCount(raw.cmsData?.googleUserRatingsTotal),
    },
    {
      rating5: legacyRating !== null && legacyRating > 0 && legacyRating <= 5 ? legacyRating : null,
      reviewsCount: parsePositiveReviewCount(raw.reviewsCount),
    },
  ];
}

export function parseFlyCmsRating(
  raw: Pick<FlyRawApiOffer, 'cmsData' | 'rating' | 'ratingScale' | 'maxRating' | 'reviewsCount'>,
): FlyParsedRating {
  const candidates = buildFlyRatingCandidates(raw);
  const reliable = candidates.find((item) => item.rating5 !== null && item.reviewsCount !== null);
  if (reliable) return reliable;
  const fallback = candidates.find((item) => item.rating5 !== null);
  return fallback
    ? { rating5: fallback.rating5, reviewsCount: null }
    : { rating5: null, reviewsCount: null };
}

function resolveFlyBoardName(
  raw: Pick<FlyRawApiOffer, 'serviceDesc' | 'cateringName'>,
): string | undefined {
  const serviceDesc = raw.serviceDesc?.trim();
  if (serviceDesc) return serviceDesc;
  const cateringName = raw.cateringName?.trim();
  return cateringName || undefined;
}

function hasFlyAttribute(raw: Pick<FlyRawApiOffer, 'attributes'>, target: string): boolean {
  if (!Array.isArray(raw.attributes)) return false;
  return raw.attributes.some((entry) => typeof entry === 'string' && entry.trim().toLowerCase() === target);
}

function hasFlyCmsAttributeMatch(
  raw: Pick<FlyRawApiOffer, 'cmsData'>,
  pattern: RegExp,
): boolean {
  const flyAttributes = raw.cmsData?.flyAttributes;
  if (!Array.isArray(flyAttributes)) return false;
  return flyAttributes.some((entry) => typeof entry?.name === 'string' && pattern.test(entry.name));
}

function resolveFlyNights(raw: FlyRawApiOffer, departureDate: string): number {
  const direct = Math.round(Number(raw.nights ?? 0));
  if (direct >= 1 && direct <= 60) return direct;
  const returnDate = (raw.returnDate ?? '').trim().slice(0, 10);
  const diff = diffIsoDays(departureDate, returnDate);
  if (diff !== null && diff >= 1 && diff <= 60) return diff;
  const days = Math.round(Number(raw.days ?? 0));
  return days >= 2 ? days - 1 : days;
}

function buildFlySourceOfferId(
  rawId: string,
  hotelKey: string,
  originIata: string,
  departureDate: string,
  nights: number,
  operatorCode: string,
): string {
  if (rawId.length > 0 && rawId.length <= 80 && /^[A-Za-z0-9_.:-]+$/.test(rawId)) {
    return rawId;
  }
  const yyyymmdd = departureDate.replace(/-/g, '');
  const hashSeed = rawId || `${hotelKey}:${originIata}:${yyyymmdd}:${nights}:${operatorCode}`;
  return `${hotelKey}-${originIata}-${yyyymmdd}-${nights}-${fnv1aHex(hashSeed)}`.slice(0, 88);
}

function buildFlyTags(
  raw: FlyRawApiOffer,
  boardGroup: BoardGroup,
  boardCheckText: string,
  country: string,
  region: string,
): number {
  const objectType = raw.objectType?.trim().toLowerCase() ?? '';
  let mask = 0;
  if (raw.isLastMinute === true) mask |= TG_LAST_MINUTE;
  if (raw.isFirstMinute === true) mask |= TG_FIRST_MINUTE;
  if (isUltraOr24hAllInclusive(boardGroup, boardCheckText)) mask |= TG_ULTRA_OR_24H_ALL_INCLUSIVE;
  if (isExoticCountry(country)) mask |= TG_EXOTIC;
  if (objectType === 'round_trip' || ROUND_TRIP_REGION_RE.test(region.trim())) {
    mask |= TG_ROUND_TRIP;
  }
  if (objectType === 'city_break' || hasFlyAttribute(raw, 'city_break')) {
    mask |= TG_CITY_BREAK;
  }
  if (hasFlyCmsAttributeMatch(raw, FLY_FAMILY_ATTR_RE)) {
    mask |= TG_FAMILY;
  }
  if (hasFlyAttribute(raw, 'beach_access')) {
    mask |= TG_BEACHFRONT;
  }
  return mask;
}

export function mapFlyOffer(
  raw: FlyRawApiOffer,
  fallbackOrigin: string,
  todayIso: string,
): HolidayRawOffer | null {
  const originIata = resolveOfferOriginIata(raw.departureCode, fallbackOrigin);
  const departureDate = (raw.departureDate ?? '').trim().slice(0, 10);
  const pricePln = Math.round(Number(raw.price ?? 0));
  if (!originIata || !isValidFutureIsoDate(departureDate, todayIso) || pricePln <= 0) return null;
  const nights = resolveFlyNights(raw, departureDate);
  if (nights < 1 || nights > 60) return null;
  return buildMappedFlyOffer(raw, originIata, departureDate, pricePln, nights);
}

function buildMappedFlyOffer(
  raw: FlyRawApiOffer,
  originIata: string,
  departureDate: string,
  pricePln: number,
  nights: number,
): HolidayRawOffer | null {
  const hotelName = raw.name?.trim() ?? '';
  const country = normalizeHolidayCountryName(raw.country);
  const region = raw.region?.trim() || raw.city?.trim() || country;
  if (!hotelName || !country || !region) return null;
  const offerUrl = canonicalizeFlyOfferUrl(raw.publicUrl ?? raw.public_url);
  const imageUrl = canonicalizeFlyImageUrl(raw.thumbnailUrl);
  if (!offerUrl || !imageUrl) return null;
  const boardName = resolveFlyBoardName(raw);
  const boardGroup = normalizeBoardGroup(raw.catering, boardName);
  const boardDesc = boardName || defaultBoardDesc(boardGroup);
  const hotelKey = String(raw.objectId ?? raw.hotelId ?? '').trim() || fnv1aHex(`${country}:${hotelName}`);
  const merlinxId = normalizeMerlinxId(raw.objectId);
  const operatorCode = (raw.operator ?? 'FLY').trim().toUpperCase() || 'FLY';
  const rawId = String(raw.id ?? '').trim();
  const rawRef = Math.round(Number(raw.beforeDiscountPrice ?? raw.originalPrice ?? 0));
  const parsedRating = parseFlyCmsRating(raw);
  const boardCheckText = `${raw.catering ?? ''} ${boardDesc}`;
  return {
    sourceHost: 'fly.pl',
    sourceOfferId: buildFlySourceOfferId(rawId, hotelKey, originIata, departureDate, nights, operatorCode),
    hotelKey,
    hotelName,
    country,
    region,
    city: raw.city?.trim() || null,
    tourOperator: raw.operatorName?.trim() || operatorCode,
    operatorCode,
    stars: parseFlyStars(raw.categoryRating),
    rating5: parsedRating.rating5,
    reviewsCount: parsedRating.reviewsCount,
    originIata,
    departureDate,
    nights,
    boardGroup,
    boardDesc,
    pricePln,
    operatorRefPln: rawRef > pricePln ? rawRef : null,
    imageUrl,
    offerUrl,
    tagsMask: buildFlyTags(raw, boardGroup, boardCheckText, country, region),
    flagsMask: 0,
    giataCode: null,
    ...(merlinxId ? { merlinxId } : {}),
    regionCluster: normalizeRegionCluster(region),
  };
}

export function isTransientFlyFetchError(
  res: Pick<JsonFetchResult<unknown>, 'ok' | 'status' | 'wafBlocked'>,
): boolean {
  if (res.ok || res.wafBlocked) return false;
  if (res.status === 0 || res.status === 408 || res.status === 429) return true;
  return res.status >= 500 && res.status <= 599;
}

interface FlyRunState {
  requestsSent: number;
  offersEmitted: number;
  wafBlocked: boolean;
  errors: string[];
  completedByOrigin: Map<string, number>;
  nextSliceIndex: number;
  paceTail: Promise<void>;
  paceSlotCount: number;
  startGate: Promise<void>;
  startGateReleased: boolean;
  resolveStartGate: () => void;
}

interface FlyPageStepResult {
  stop: boolean;
  failed: boolean;
  nextFetchedRaw: number;
  reportedTotal: number | null;
}

function createFlyRunState(): FlyRunState {
  let resolveStartGate = () => {};
  const startGate = new Promise<void>((resolve) => {
    resolveStartGate = resolve;
  });
  return {
    requestsSent: 0,
    offersEmitted: 0,
    wafBlocked: false,
    errors: [],
    completedByOrigin: new Map(),
    nextSliceIndex: 0,
    paceTail: Promise.resolve(),
    paceSlotCount: 0,
    startGate,
    startGateReleased: false,
    resolveStartGate,
  };
}

function releaseFlyStartGate(state: FlyRunState): void {
  if (state.startGateReleased) return;
  state.startGateReleased = true;
  state.resolveStartGate();
}

function countFlySlicesPerOrigin(slices: readonly FlySliceSpec[]): Map<string, number> {
  const counts = new Map<string, number>();
  slices.forEach((slice) => {
    counts.set(slice.originIata, (counts.get(slice.originIata) ?? 0) + 1);
  });
  return counts;
}

export class FlyProvider implements HolidayProvider {
  readonly host = 'fly.pl' as const;
  private readonly planMode: HolidayPlanMode;
  private readonly pageSize: number;
  private readonly maxPagesPerSlice: number;
  private readonly paceMs: number;
  private readonly timeoutMs: number;
  private readonly origins?: readonly string[];
  private readonly concurrency: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;

  constructor(options: FlyProviderOptions = {}) {
    this.planMode = options.planMode ?? 'plan_b';
    this.pageSize = Math.max(1, options.pageSize ?? FLY_DEFAULT_PAGE_SIZE);
    const defaultMaxPages = Math.max(
      FLY_MAX_PAGES_PER_SLICE,
      Math.ceil(FLY_MERLINX_SLICE_CAP / this.pageSize) + 1,
    );
    this.maxPagesPerSlice = Math.max(1, options.maxPagesPerSlice ?? defaultMaxPages);
    this.paceMs = options.paceMs ?? DEFAULT_PROVIDER_PACE_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.origins = options.origins;
    this.concurrency = resolveFlyConcurrency(options.concurrency);
    this.maxRetries = resolveFlyMaxRetries(options.maxRetries);
    this.retryBaseDelayMs = resolveFlyRetryBaseDelayMs(options.retryBaseDelayMs);
  }

  async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
    const slices = buildFlySliceMatrix(ctx.todayIso, this.planMode, this.origins);
    const expectedByOrigin = countFlySlicesPerOrigin(slices);
    const state = createFlyRunState();
    const workerCount = Math.min(this.concurrency, slices.length);
    await Promise.all(
      Array.from({ length: workerCount }, (_, workerIndex) =>
        this.runWorker(workerIndex, slices, ctx, state),
      ),
    );
    return {
      host: this.host,
      requestsSent: state.requestsSent,
      offersEmitted: state.offersEmitted,
      wafBlocked: state.wafBlocked,
      errors: state.errors,
      completedOrigins: collectCompletedOrigins(expectedByOrigin, state.completedByOrigin),
    };
  }

  private async runWorker(
    workerIndex: number,
    slices: readonly FlySliceSpec[],
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): Promise<void> {
    if (workerIndex > 0) await state.startGate;
    while (!state.wafBlocked && state.nextSliceIndex < slices.length) {
      const slice = slices[state.nextSliceIndex++];
      await this.runSingleSlice(slice, ctx, state);
    }
  }

  private async runSingleSlice(
    slice: FlySliceSpec,
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): Promise<void> {
    const ok = await this.fetchSlicePages(slice, 1, 0, null, ctx, state);
    if (!ok || state.wafBlocked) return;
    state.completedByOrigin.set(
      slice.originIata,
      (state.completedByOrigin.get(slice.originIata) ?? 0) + 1,
    );
  }

  private async fetchSlicePages(
    slice: FlySliceSpec,
    page: number,
    fetchedRaw: number,
    knownTotal: number | null,
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): Promise<boolean> {
    if (page > this.maxPagesPerSlice || state.wafBlocked) return true;
    const step = await this.fetchSinglePage(slice, page, fetchedRaw, knownTotal, ctx, state);
    if (step.failed || state.wafBlocked) return false;
    if (step.stop) return true;
    return this.fetchSlicePages(slice, page + 1, step.nextFetchedRaw, step.reportedTotal, ctx, state);
  }

  private async fetchSinglePage(
    slice: FlySliceSpec,
    page: number,
    fetchedRaw: number,
    knownTotal: number | null,
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): Promise<FlyPageStepResult> {
    try {
      return await this.fetchPageAttempt(slice, page, fetchedRaw, knownTotal, 0, ctx, state);
    } finally {
      releaseFlyStartGate(state);
    }
  }

  private async acquireRequestPace(
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): Promise<boolean> {
    let allowed = false;
    const next = state.paceTail.then(async () => {
      if (state.wafBlocked) return;
      if (state.paceSlotCount > 0 && this.paceMs > 0) {
        await paceRequest(ctx, this.paceMs);
      }
      if (state.wafBlocked) return;
      state.paceSlotCount += 1;
      allowed = true;
    });
    state.paceTail = next.catch(() => {});
    await next;
    return allowed;
  }

  private async waitRetryBackoff(attempt: number, ctx: HolidayProviderContext): Promise<void> {
    const delayMs = this.retryBaseDelayMs * 2 ** attempt;
    if (delayMs > 0) await paceRequest(ctx, delayMs);
  }

  private escalateExhaustedRateLimit(
    slice: FlySliceSpec,
    page: number,
    res: JsonFetchResult<FlyApiSearchResponse>,
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): void {
    if (state.wafBlocked) return;
    state.wafBlocked = true;
    ctx.onWafBlock?.(this.host, res.status, res.xIsBot);
    state.errors.push(
      `${slice.originIata}/${slice.label}/p${page}: WAF block (${res.status}, x-is-bot=${res.xIsBot})`,
    );
  }

  private async fetchPageAttempt(
    slice: FlySliceSpec,
    page: number,
    fetchedRaw: number,
    knownTotal: number | null,
    attempt: number,
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): Promise<FlyPageStepResult> {
    const allowed = await this.acquireRequestPace(ctx, state);
    if (!allowed) {
      return { stop: true, failed: true, nextFetchedRaw: fetchedRaw, reportedTotal: knownTotal };
    }
    state.requestsSent++;
    const url = buildFlySearchUrl(slice, page, this.pageSize);
    const res = await fetchJsonWithWafGuard<FlyApiSearchResponse>(this.host, url, ctx, {
      timeoutMs: this.timeoutMs,
      treat429AsTransient: true,
    });
    if (res.wafBlocked) {
      state.wafBlocked = true;
      state.errors.push(`${slice.originIata}/${slice.label}/p${page}: ${res.error}`);
      return { stop: true, failed: true, nextFetchedRaw: fetchedRaw, reportedTotal: knownTotal };
    }
    if (res.ok && res.data) {
      return this.emitFlyPageOffers(res.data, slice, page, fetchedRaw, knownTotal, ctx, state);
    }
    if (attempt < this.maxRetries && isTransientFlyFetchError(res)) {
      return this.retryPageAttempt(slice, page, fetchedRaw, knownTotal, attempt, ctx, state);
    }
    if (res.status === 429) {
      this.escalateExhaustedRateLimit(slice, page, res, ctx, state);
      return { stop: true, failed: true, nextFetchedRaw: fetchedRaw, reportedTotal: knownTotal };
    }
    state.errors.push(`${slice.originIata}/${slice.label}/p${page}: ${res.error ?? 'empty response'}`);
    return { stop: true, failed: true, nextFetchedRaw: fetchedRaw, reportedTotal: knownTotal };
  }

  private async retryPageAttempt(
    slice: FlySliceSpec,
    page: number,
    fetchedRaw: number,
    knownTotal: number | null,
    attempt: number,
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): Promise<FlyPageStepResult> {
    if (state.wafBlocked) {
      return { stop: true, failed: true, nextFetchedRaw: fetchedRaw, reportedTotal: knownTotal };
    }
    await this.waitRetryBackoff(attempt, ctx);
    if (state.wafBlocked) {
      return { stop: true, failed: true, nextFetchedRaw: fetchedRaw, reportedTotal: knownTotal };
    }
    return this.fetchPageAttempt(slice, page, fetchedRaw, knownTotal, attempt + 1, ctx, state);
  }

  private emitFlyPageOffers(
    body: FlyApiSearchResponse,
    slice: FlySliceSpec,
    page: number,
    fetchedRaw: number,
    knownTotal: number | null,
    ctx: HolidayProviderContext,
    state: FlyRunState,
  ): FlyPageStepResult {
    const rawOffers = Array.isArray(body.data?.offers) ? body.data.offers : [];
    const total = typeof body.data?.count === 'number' ? body.data.count : knownTotal;
    const mapped = rawOffers
      .map((raw) => mapFlyOffer(raw, slice.originIata, ctx.todayIso))
      .filter((offer): offer is HolidayRawOffer => offer !== null);
    if (mapped.length > 0) {
      ctx.onOfferBatch(mapped);
      state.offersEmitted += mapped.length;
    }
    const nextFetchedRaw = fetchedRaw + rawOffers.length;
    const exhaustedByCount = total !== null && nextFetchedRaw >= total;
    const stop =
      rawOffers.length === 0 ||
      rawOffers.length < this.pageSize ||
      exhaustedByCount ||
      page >= this.maxPagesPerSlice;
    return { stop, failed: false, nextFetchedRaw, reportedTotal: total };
  }
}
