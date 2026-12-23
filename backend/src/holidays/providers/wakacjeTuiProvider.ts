import { AIRPORT_BY_CODE } from '../airports';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../provider';
import type { HolidayRawOffer } from '../types';
import {
  addDaysIso,
  collectCompletedOrigins,
  DEFAULT_PROVIDER_PACE_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  fetchJsonWithWafGuard,
  paceRequest,
} from './providerUtils';
import {
  mapWakacjeOffer,
  WAKACJE_OFFERS_ENDPOINT,
  WAKACJE_PAGE_LIMIT,
  type WakacjeRawApiOffer,
} from './wakacjeProvider';

export const WAKACJE_TUI_TOUR_ID = 740;
export const WAKACJE_TUI_MAX_PAGE = 2;

export const WAKACJE_TUI_AIRPORTS: readonly string[] = [
  'WAW',
  'KTW',
  'GDN',
  'KRK',
  'WRO',
  'POZ',
  'RZE',
  'LCJ',
  'LUZ',
  'BZG',
  'SZZ',
];

export interface WakacjeTuiProviderOptions {
  paceMs?: number;
  timeoutMs?: number;
  maxPages?: number;
  origins?: readonly string[];
}

export interface WakacjeTuiSliceSpec {
  originIata: string;
  departureId: number;
  departureDate: string;
  arrivalDate: string;
}

interface WakacjeTuiApiResponse {
  success?: boolean;
  data?: {
    count?: number;
    offers?: WakacjeRawApiOffer[];
  };
}

function buildAirportTuiSlice(
  originIata: string,
  departureDate: string,
  arrivalDate: string,
): WakacjeTuiSliceSpec | null {
  const airport = AIRPORT_BY_CODE.get(originIata);
  if (!airport) return null;
  return {
    originIata: airport.code,
    departureId: airport.wakacjeDepartureId,
    departureDate,
    arrivalDate,
  };
}

export function buildWakacjeTuiSliceMatrix(
  todayIso: string,
  origins: readonly string[] = WAKACJE_TUI_AIRPORTS,
): WakacjeTuiSliceSpec[] {
  const departureDate = addDaysIso(todayIso, 1);
  const arrivalDate = addDaysIso(todayIso, 365);
  return origins
    .map((code) => buildAirportTuiSlice(code, departureDate, arrivalDate))
    .filter((slice): slice is WakacjeTuiSliceSpec => slice !== null);
}

export function buildWakacjeTuiRequestBody(slice: WakacjeTuiSliceSpec, pageNumber: number): string {
  const safePage = Math.min(WAKACJE_TUI_MAX_PAGE, Math.max(1, pageNumber));
  const payload = [
    {
      method: 'search.tripsSearch',
      params: {
        brand: 'WAK',
        cityId: [],
        countryId: [],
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
          attribute: [],
          campTypes: [],
          candy: false,
          catalog: null,
          category: false,
          dedicatedOffer: false,
          departure: [slice.departureId],
          departureDate: slice.departureDate,
          duration: { min: 2, max: 30 },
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
          order: 0,
          pageNumber: safePage,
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
          sort: 1,
          tab: false,
          test: null,
          totalPrice: false,
          tourId: [WAKACJE_TUI_TOUR_ID],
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

export function mapWakacjeTuiOffer(
  raw: WakacjeRawApiOffer,
  fallbackOrigin: string,
  todayIso: string,
): HolidayRawOffer | null {
  const mapped = mapWakacjeOffer(raw, fallbackOrigin, todayIso, false);
  if (!mapped) return null;
  return {
    ...mapped,
    tourOperator: 'TUI',
    operatorCode: 'TUI',
  };
}

interface WakacjeTuiRunState {
  requestsSent: number;
  offersEmitted: number;
  wafBlocked: boolean;
  errors: string[];
  completedByOrigin: Map<string, number>;
}

export class WakacjeTuiProvider implements HolidayProvider {
  readonly host = 'wakacje.pl' as const;
  private readonly paceMs: number;
  private readonly timeoutMs: number;
  private readonly maxPages: number;
  private readonly origins: readonly string[];

  constructor(options: WakacjeTuiProviderOptions = {}) {
    this.paceMs = options.paceMs ?? DEFAULT_PROVIDER_PACE_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.maxPages = Math.min(WAKACJE_TUI_MAX_PAGE, Math.max(1, options.maxPages ?? WAKACJE_TUI_MAX_PAGE));
    this.origins = options.origins ?? WAKACJE_TUI_AIRPORTS;
  }

  async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
    const slices = buildWakacjeTuiSliceMatrix(ctx.todayIso, this.origins);
    const expectedByOrigin = new Map(slices.map((slice) => [slice.originIata, 1]));
    const state: WakacjeTuiRunState = {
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
    slices: readonly WakacjeTuiSliceSpec[],
    index: number,
    ctx: HolidayProviderContext,
    state: WakacjeTuiRunState,
  ): Promise<void> {
    if (index >= slices.length || state.wafBlocked) return;
    const slice = slices[index];
    const ok = await this.fetchAirportPages(slice, 1, ctx, state);
    if (ok && !state.wafBlocked) state.completedByOrigin.set(slice.originIata, 1);
    await this.processSlices(slices, index + 1, ctx, state);
  }

  private async fetchAirportPages(
    slice: WakacjeTuiSliceSpec,
    pageNumber: number,
    ctx: HolidayProviderContext,
    state: WakacjeTuiRunState,
  ): Promise<boolean> {
    if (pageNumber > this.maxPages || state.wafBlocked) return true;
    if (state.requestsSent > 0) await paceRequest(ctx, this.paceMs);
    state.requestsSent++;
    const res = await fetchJsonWithWafGuard<WakacjeTuiApiResponse>(
      this.host,
      WAKACJE_OFFERS_ENDPOINT,
      ctx,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: buildWakacjeTuiRequestBody(slice, pageNumber),
        timeoutMs: this.timeoutMs,
      },
    );
    if (res.wafBlocked) {
      state.wafBlocked = true;
      state.errors.push(`${slice.originIata}/p${pageNumber}: ${res.error}`);
      return false;
    }
    if (!res.ok || !res.data) {
      state.errors.push(`${slice.originIata}/p${pageNumber}: ${res.error ?? 'empty response'}`);
      return false;
    }
    const rawOffers = Array.isArray(res.data.data?.offers) ? res.data.data.offers : [];
    const totalCount = typeof res.data.data?.count === 'number' ? res.data.data.count : null;
    const mapped = rawOffers
      .map((raw) => mapWakacjeTuiOffer(raw, slice.originIata, ctx.todayIso))
      .filter((offer): offer is HolidayRawOffer => offer !== null);
    if (mapped.length > 0) {
      ctx.onOfferBatch(mapped);
      state.offersEmitted += mapped.length;
    }
    const hasMore =
      rawOffers.length >= WAKACJE_PAGE_LIMIT &&
      (totalCount === null || pageNumber * WAKACJE_PAGE_LIMIT < totalCount);
    if (pageNumber >= this.maxPages || !hasMore) return true;
    return this.fetchAirportPages(slice, pageNumber + 1, ctx, state);
  }
}
