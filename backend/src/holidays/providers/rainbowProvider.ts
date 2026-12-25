import {
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
} from '../../config/holidayProviders';
import { isExoticCountry, normalizeOriginCode } from '../airports';
import { normalizeRegionCluster } from '../dedup';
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
  buildTwelveMonthRanges,
  clampStars,
  collectCompletedOrigins,
  DEFAULT_PROVIDER_PACE_MS,
  DEFAULT_REQUEST_TIMEOUT_MS,
  defaultBoardDesc,
  fetchJsonWithWafGuard,
  isValidFutureIsoDate,
  normalizeBoardGroup,
  normalizeHolidayCountryName,
  paceRequest,
  stripUrlQueryAndHash,
  type DateRangeWindow,
  type JsonFetchResult,
} from './providerUtils';

export const RAINBOW_SEARCH_ENDPOINT = 'https://r.pl/api/wyszukiwarka/v5.0/wyszukaj';
export const RAINBOW_BLOCKS_ENDPOINT = 'https://r.pl/api/bloczki/v5.0/pobierz-bloczki';
export const RAINBOW_SEARCH_LIMIT = 3_000;
export const RAINBOW_MAX_PAGES_PER_SLICE = 10;
export const RAINBOW_BLOCKS_BATCH_SIZE = 250;
export const RAINBOW_BLOCKS_MAX_RETRIES = 2;
export const RAINBOW_DEFAULT_MAX_RETRIES = 2;
export const RAINBOW_MAX_RETRIES = 4;
export const RAINBOW_DEFAULT_RETRY_BASE_DELAY_MS = 1_000;
export const RAINBOW_ADULT_BIRTH_DATES: readonly [string, string] = ['1990-01-01', '1990-01-01'];

export const RAINBOW_AIRPORTS: readonly string[] = [
  'WAW',
  'KTW',
  'GDN',
  'KRK',
  'WRO',
  'POZ',
  'WMI',
  'RZE',
  'LCJ',
  'LUZ',
  'BZG',
  'SZZ',
  'IEG',
];

export interface RainbowProviderOptions {
  paceMs?: number;
  timeoutMs?: number;
  searchLimit?: number;
  maxPagesPerSlice?: number;
  blockBatchSize?: number;
  blockRetries?: number;
  maxRetries?: number;
  retryBaseDelayMs?: number;
  origins?: readonly string[];
}

export interface RainbowSliceSpec {
  originIata: string;
  yearMonth: string;
  fromIso: string;
  toIso: string;
}

export interface RainbowSearchItem {
  Id?: string;
  KluczGrupy?: string;
  Cena?: number;
  CenaBezPromocji?: number;
  LiczbaDni?: number;
  KategoriaWycieczki?: string;
  Promocje?: string[];
  TerminWyjazdu?: string;
  UnikalnyKluczOferty?: string;
  PodzialNaPokoje?: {
    Klienci?: Array<{ TypWyzywieniaId?: number }>;
  };
}

export interface RainbowSearchResponse {
  Count?: number;
  CzyCenaZaOsobe?: boolean;
  Wynik?: RainbowSearchItem[];
}

export interface RainbowBoardOption {
  Nazwa?: string;
  Url?: string;
  UslugiId?: number[];
}

export interface RainbowBloczek {
  Klucz?: string;
  HotelWCId?: number | string;
  UnikalnyKluczOferty?: string;
  BazoweInformacje?: {
    HotelId?: number | string;
    KluczProduktHotel?: string;
    LiczbaDni?: number;
    LiczbaNocy?: number;
    TypWycieczki?: string;
    Panstwa?: string[];
    Regiony?: string[];
    GwiazdkiHotelu?: number;
    NazwaHoteluWWW?: string;
    OfertaNazwa?: string;
    OfertaUrl?: string;
    OfertaUrlNoParams?: string;
  };
  Zdjecia?: string[];
  ZdjeciaZOpisami?: Array<{ Url?: string }>;
  Ocena?: {
    Ocena?: number;
    IloscOcen?: number;
  };
  Wyzywienia?: RainbowBoardOption[];
  Fiszki?: Array<{ Nazwa?: string }>;
  AtrybutyCharakterystyka?: string[];
}

export interface RainbowHotelMeta {
  hotelKey: string;
  hotelName: string;
  country: string;
  region: string;
  stars: number;
  rating5: number | null;
  reviewsCount: number | null;
  imageUrl: string;
  offerUrl: string;
  defaultBoardGroup: BoardGroup;
  defaultBoardDesc: string;
  boardByServiceId: ReadonlyMap<number, { group: BoardGroup; desc: string }>;
  metaTagsMask: number;
  tripType: string;
}

interface RainbowParsedSearchEntry {
  originIata: string;
  hotelKey: string;
  token: string;
  rawItem: RainbowSearchItem;
  departureDate: string;
  nights: number;
  pricePln: number;
  operatorRefPln: number | null;
  boardServiceId: number | null;
  category: string;
  promos: readonly string[];
}

export function buildRainbowSliceMatrix(
  todayIso: string,
  origins: readonly string[] = RAINBOW_AIRPORTS,
): RainbowSliceSpec[] {
  const months: DateRangeWindow[] = buildTwelveMonthRanges(todayIso);
  return origins.flatMap((originIata) =>
    months.map((win) => ({
      originIata,
      yearMonth: win.yearMonth,
      fromIso: win.fromIso,
      toIso: win.toIso,
    })),
  );
}

export function buildRainbowSearchPayload(
  slice: RainbowSliceSpec,
  limit = RAINBOW_SEARCH_LIMIT,
  page = 1,
): Record<string, unknown> {
  return {
    CzyWeekendowka: false,
    PowrotNaInneLotnisko: false,
    Strona: Math.max(1, page),
    Limit: limit,
    Atrybuty: {
      TypTransportu: ['AIR', 'dreamliner'],
      Miasta: [slice.originIata],
      TerminWyjazdu: [slice.fromIso, slice.toIso],
    },
    DatyUrodzenia: [...RAINBOW_ADULT_BIRTH_DATES],
    LiczbaPokoi: 1,
  };
}

export function buildRainbowBlocksPayload(
  items: readonly RainbowSearchItem[],
): Record<string, unknown> {
  return {
    Parametry: [...items],
    CzyCenaZaOsobe: false,
    CzyZmienicZdjecia: false,
    DatyUrodzenia: [...RAINBOW_ADULT_BIRTH_DATES],
    LiczbaPokoi: 1,
    Route: '/szukaj',
  };
}

export function extractRainbowHotelKey(rawId: string | undefined): string | null {
  const trimmed = (rawId ?? '').trim();
  if (!trimmed) return null;
  const key = trimmed.split(':')[0].trim();
  return key.length > 0 ? key : null;
}

export function canonicalizeRainbowOfferUrl(
  urlNoParams: string | undefined,
  urlWithParams: string | undefined,
): string | null {
  const raw = (urlNoParams ?? '').trim() || stripUrlQueryAndHash(urlWithParams ?? '');
  if (!raw) return null;
  const cleaned = stripUrlQueryAndHash(raw).toLowerCase();
  const absolute = cleaned.startsWith('http://') || cleaned.startsWith('https://')
    ? cleaned
    : `https://r.pl${cleaned.startsWith('/') ? '' : '/'}${cleaned}`;
  return isAllowedHolidayOfferUrl(absolute, 'r.pl') ? absolute : null;
}

function firstValidRainbowImage(bloczek: RainbowBloczek): string | null {
  const candidates: string[] = [
    ...(Array.isArray(bloczek.Zdjecia) ? bloczek.Zdjecia : []),
    ...(Array.isArray(bloczek.ZdjeciaZOpisami)
      ? bloczek.ZdjeciaZOpisami.map((item) => item?.Url ?? '')
      : []),
  ];
  return (
    candidates
      .map((raw) => stripUrlQueryAndHash(raw))
      .find((url) => url.length > 0 && isAllowedHolidayImageUrl(url)) ?? null
  );
}

function parseRainbowRating5(ocena: RainbowBloczek['Ocena']): {
  rating5: number | null;
  reviewsCount: number | null;
} {
  const rawScore = Number(ocena?.Ocena ?? 0);
  // Rainbow uses a 0..6 rating scale; convert linearly to 0..5.
  const rating5 =
    Number.isFinite(rawScore) && rawScore > 0 && rawScore <= 6
      ? Math.round((rawScore / 6) * 5 * 100) / 100
      : null;
  const rawReviews = Math.round(Number(ocena?.IloscOcen ?? 0));
  return { rating5, reviewsCount: rawReviews > 0 ? rawReviews : null };
}

function registerBoardOption(
  map: Map<number, { group: BoardGroup; desc: string }>,
  option: RainbowBoardOption,
): void {
  const group = normalizeBoardGroup(option.Url, option.Nazwa);
  const desc = option.Nazwa?.trim() || defaultBoardDesc(group);
  const ids = Array.isArray(option.UslugiId) ? option.UslugiId : [];
  ids
    .filter((id): id is number => typeof id === 'number' && Number.isInteger(id))
    .forEach((id) => map.set(id, { group, desc }));
}

function buildRainbowBoardIndex(options: readonly RainbowBoardOption[] | undefined): {
  defaultBoardGroup: BoardGroup;
  defaultBoardDesc: string;
  boardByServiceId: Map<number, { group: BoardGroup; desc: string }>;
} {
  const list = Array.isArray(options) ? options : [];
  const boardByServiceId = new Map<number, { group: BoardGroup; desc: string }>();
  list.forEach((option) => registerBoardOption(boardByServiceId, option));
  const first = list[0];
  const defaultBoardGroup = first ? normalizeBoardGroup(first.Url, first.Nazwa) : 'prog';
  const defaultBoardDescLabel = first?.Nazwa?.trim() || defaultBoardDesc(defaultBoardGroup);
  return { defaultBoardGroup, defaultBoardDesc: defaultBoardDescLabel, boardByServiceId };
}

function buildRainbowMetaTags(bloczek: RainbowBloczek, country: string, tripType: string): number {
  let mask = 0;
  const attrs = (bloczek.AtrybutyCharakterystyka ?? []).join(' ');
  const badges = (bloczek.Fiszki ?? []).map((item) => item?.Nazwa ?? '').join(' ');
  if (/objazd/i.test(tripType)) mask |= TG_ROUND_TRIP;
  if (/city/i.test(tripType)) mask |= TG_CITY_BREAK;
  if (/rodzin/i.test(attrs)) mask |= TG_FAMILY;
  if (/pla[żz]/i.test(attrs)) mask |= TG_BEACHFRONT;
  if (/przedsprzeda|first.?minute/i.test(badges)) mask |= TG_FIRST_MINUTE;
  if (/last.?minute/i.test(badges)) mask |= TG_LAST_MINUTE;
  if (isExoticCountry(country)) mask |= TG_EXOTIC;
  return mask;
}

export function extractRainbowHotelMeta(bloczek: RainbowBloczek): RainbowHotelMeta | null {
  const info = bloczek.BazoweInformacje;
  const hotelKey =
    info?.KluczProduktHotel?.trim() ||
    extractRainbowHotelKey(bloczek.Klucz) ||
    (info?.HotelId !== undefined ? String(info.HotelId).trim() : '');
  const hotelName = info?.NazwaHoteluWWW?.trim() || info?.OfertaNazwa?.trim() || '';
  const country = normalizeHolidayCountryName(info?.Panstwa?.[0]);
  const region = info?.Regiony?.[0]?.trim() || country;
  if (!hotelKey || !hotelName || !country || !region) return null;
  const offerUrl = canonicalizeRainbowOfferUrl(info?.OfertaUrlNoParams, info?.OfertaUrl);
  const imageUrl = firstValidRainbowImage(bloczek);
  if (!offerUrl || !imageUrl) return null;
  const rating = parseRainbowRating5(bloczek.Ocena);
  const boards = buildRainbowBoardIndex(bloczek.Wyzywienia);
  const tripType = info?.TypWycieczki?.trim() ?? '';
  return {
    hotelKey,
    hotelName,
    country,
    region,
    stars: clampStars(Number(info?.GwiazdkiHotelu ?? 0)),
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    imageUrl,
    offerUrl,
    defaultBoardGroup: boards.defaultBoardGroup,
    defaultBoardDesc: boards.defaultBoardDesc,
    boardByServiceId: boards.boardByServiceId,
    metaTagsMask: buildRainbowMetaTags(bloczek, country, tripType),
    tripType,
  };
}

function parseSearchItem(
  item: RainbowSearchItem,
  originIata: string,
  todayIso: string,
  priceDivisor: number,
): RainbowParsedSearchEntry | null {
  const normalizedOrigin = normalizeOriginCode(originIata);
  const hotelKey = extractRainbowHotelKey(item.Id);
  const token = (item.UnikalnyKluczOferty ?? '').trim();
  const departureDate = (item.TerminWyjazdu ?? '').trim().slice(0, 10);
  const rawDays = Math.round(Number(item.LiczbaDni ?? 0));
  const nights = rawDays > 1 ? rawDays - 1 : rawDays;
  const pricePln = Math.round(Number(item.Cena ?? 0) / priceDivisor);
  if (!normalizedOrigin || !hotelKey || !token) return null;
  if (!isValidFutureIsoDate(departureDate, todayIso) || nights < 1 || nights > 60 || pricePln <= 0) {
    return null;
  }
  const rawRef = Math.round(Number(item.CenaBezPromocji ?? 0) / priceDivisor);
  const boardServiceId = item.PodzialNaPokoje?.Klienci?.[0]?.TypWyzywieniaId ?? null;
  return {
    originIata: normalizedOrigin,
    hotelKey,
    token,
    rawItem: item,
    departureDate,
    nights,
    pricePln,
    operatorRefPln: rawRef > pricePln ? rawRef : null,
    boardServiceId: typeof boardServiceId === 'number' ? boardServiceId : null,
    category: (item.KategoriaWycieczki ?? '').trim(),
    promos: Array.isArray(item.Promocje) ? item.Promocje.filter(Boolean) : [],
  };
}

function resolveEntryBoard(
  entry: RainbowParsedSearchEntry,
  meta: RainbowHotelMeta,
): { group: BoardGroup; desc: string } {
  const matched =
    entry.boardServiceId !== null ? meta.boardByServiceId.get(entry.boardServiceId) : undefined;
  if (matched) return matched;
  return { group: meta.defaultBoardGroup, desc: meta.defaultBoardDesc };
}

function buildEntryTags(
  entry: RainbowParsedSearchEntry,
  meta: RainbowHotelMeta,
  boardGroup: BoardGroup,
  boardDesc: string,
): number {
  let mask = meta.metaTagsMask;
  const promoText = entry.promos.join(' ');
  if (/objazd/i.test(entry.category)) mask |= TG_ROUND_TRIP;
  if (/city/i.test(entry.category)) mask |= TG_CITY_BREAK;
  if (/first|przedsprzeda|lato-\d{4}/i.test(promoText)) mask |= TG_FIRST_MINUTE;
  if (/last/i.test(promoText)) mask |= TG_LAST_MINUTE;
  if (isUltraOr24hAllInclusive(boardGroup, boardDesc)) mask |= TG_ULTRA_OR_24H_ALL_INCLUSIVE;
  return mask;
}

export function buildRainbowOffer(
  entry: RainbowParsedSearchEntry,
  meta: RainbowHotelMeta,
): HolidayRawOffer {
  const board = resolveEntryBoard(entry, meta);
  const yyyymmdd = entry.departureDate.replace(/-/g, '');
  const boardKey =
    entry.boardServiceId !== null ? `${board.group}-${entry.boardServiceId}` : board.group;
  const sourceOfferId = `${meta.hotelKey}-${entry.originIata}-${yyyymmdd}-${entry.nights}-${boardKey}`.slice(0, 88);
  const offerUrl = stripUrlQueryAndHash(meta.offerUrl);
  return {
    sourceHost: 'r.pl',
    sourceOfferId,
    hotelKey: meta.hotelKey,
    hotelName: meta.hotelName,
    country: meta.country,
    region: meta.region,
    city: null,
    tourOperator: 'Rainbow',
    operatorCode: 'RNBW',
    stars: meta.stars,
    rating5: meta.rating5,
    reviewsCount: meta.reviewsCount,
    originIata: entry.originIata,
    departureDate: entry.departureDate,
    nights: entry.nights,
    boardGroup: board.group,
    boardDesc: board.desc,
    pricePln: entry.pricePln,
    operatorRefPln: entry.operatorRefPln,
    imageUrl: meta.imageUrl,
    offerUrl,
    tagsMask: buildEntryTags(entry, meta, board.group, board.desc),
    flagsMask: 0,
    giataCode: null,
    regionCluster: normalizeRegionCluster(meta.region),
  };
}

interface RainbowRunState {
  requestsSent: number;
  offersEmitted: number;
  wafBlocked: boolean;
  errors: string[];
  hydratedByHotelKey: Map<string, RainbowHotelMeta | null>;
  pendingItemsByHotelKey: Map<string, { token: string; rawItem: RainbowSearchItem }>;
  pendingEntries: RainbowParsedSearchEntry[];
  completedByOrigin: Map<string, number>;
  failedOrigins: Set<string>;
}

function countRainbowSlicesPerOrigin(slices: readonly RainbowSliceSpec[]): Map<string, number> {
  const counts = new Map<string, number>();
  slices.forEach((slice) => {
    counts.set(slice.originIata, (counts.get(slice.originIata) ?? 0) + 1);
  });
  return counts;
}

function appendCachedOffer(
  entry: RainbowParsedSearchEntry,
  meta: RainbowHotelMeta | null | undefined,
  readyOffers: HolidayRawOffer[],
): void {
  if (!meta) return;
  readyOffers.push(buildRainbowOffer(entry, meta));
}

function partitionSingleSearchEntry(
  entry: RainbowParsedSearchEntry,
  state: RainbowRunState,
  readyOffers: HolidayRawOffer[],
): void {
  if (state.hydratedByHotelKey.has(entry.hotelKey)) {
    appendCachedOffer(entry, state.hydratedByHotelKey.get(entry.hotelKey), readyOffers);
    return;
  }
  if (!state.pendingItemsByHotelKey.has(entry.hotelKey)) {
    state.pendingItemsByHotelKey.set(entry.hotelKey, {
      token: entry.token,
      rawItem: entry.rawItem,
    });
  }
  state.pendingEntries.push(entry);
}

function partitionCachedEntries(
  entries: readonly RainbowParsedSearchEntry[],
  state: RainbowRunState,
): HolidayRawOffer[] {
  const readyOffers: HolidayRawOffer[] = [];
  entries.forEach((entry) => partitionSingleSearchEntry(entry, state, readyOffers));
  return readyOffers;
}

function registerSingleBloczek(
  bloczek: RainbowBloczek,
  tokenToHotelKey: ReadonlyMap<string, string>,
  seenKeys: Set<string>,
  state: RainbowRunState,
): void {
  const meta = extractRainbowHotelMeta(bloczek);
  const key =
    tokenToHotelKey.get((bloczek.UnikalnyKluczOferty ?? '').trim()) ??
    extractRainbowHotelKey(bloczek.Klucz) ??
    meta?.hotelKey;
  if (!key) return;
  seenKeys.add(key);
  state.hydratedByHotelKey.set(key, meta ? { ...meta, hotelKey: key } : null);
}

function registerHydratedBatch(
  bloczki: readonly RainbowBloczek[],
  requestedHotelKeys: readonly string[],
  tokenToHotelKey: ReadonlyMap<string, string>,
  state: RainbowRunState,
): void {
  const seenKeys = new Set<string>();
  bloczki.forEach((bloczek) => registerSingleBloczek(bloczek, tokenToHotelKey, seenKeys, state));
  requestedHotelKeys
    .filter((key) => !seenKeys.has(key))
    .forEach((key) => state.hydratedByHotelKey.set(key, null));
}

function classifyPendingEntry(
  entry: RainbowParsedSearchEntry,
  state: RainbowRunState,
  ready: HolidayRawOffer[],
  remaining: RainbowParsedSearchEntry[],
): void {
  if (!state.hydratedByHotelKey.has(entry.hotelKey)) {
    remaining.push(entry);
    return;
  }
  const meta = state.hydratedByHotelKey.get(entry.hotelKey);
  if (meta) ready.push(buildRainbowOffer(entry, meta));
}

function drainHydratedPendingEntries(state: RainbowRunState): HolidayRawOffer[] {
  const ready: HolidayRawOffer[] = [];
  const remaining: RainbowParsedSearchEntry[] = [];
  state.pendingEntries.forEach((entry) => classifyPendingEntry(entry, state, ready, remaining));
  state.pendingEntries = remaining;
  return ready;
}

function collectPendingOriginSet(state: RainbowRunState): Set<string> {
  return new Set(state.pendingEntries.map((entry) => entry.originIata));
}

function markFailedOriginsForHotelKeys(
  hotelKeys: readonly string[],
  state: RainbowRunState,
): void {
  const keySet = new Set(hotelKeys);
  state.pendingEntries
    .filter((entry) => keySet.has(entry.hotelKey))
    .forEach((entry) => state.failedOrigins.add(entry.originIata));
}

function isTransientBlocksFailure(res: JsonFetchResult<RainbowBloczek[]>): boolean {
  if (res.wafBlocked || res.ok) return false;
  return res.status === 0 || res.status >= 500;
}

function resolveRainbowMaxRetries(optionValue: number | undefined): number {
  const raw = optionValue ?? RAINBOW_DEFAULT_MAX_RETRIES;
  if (!Number.isFinite(raw)) return RAINBOW_DEFAULT_MAX_RETRIES;
  return Math.min(RAINBOW_MAX_RETRIES, Math.max(0, Math.floor(raw)));
}

function resolveRainbowRetryBaseDelayMs(optionValue: number | undefined): number {
  if (optionValue === undefined || !Number.isFinite(optionValue)) {
    return RAINBOW_DEFAULT_RETRY_BASE_DELAY_MS;
  }
  return Math.max(0, Math.floor(optionValue));
}

function hasMoreRainbowPages(
  pageItemsCount: number,
  nextFetchedRaw: number,
  totalCount: number | null,
  searchLimit: number,
  page: number,
  maxPages: number,
): boolean {
  if (pageItemsCount === 0 || page >= maxPages) return false;
  if (totalCount !== null) return nextFetchedRaw < totalCount;
  return pageItemsCount >= searchLimit;
}

export class RainbowProvider implements HolidayProvider {
  readonly host = 'r.pl' as const;
  private readonly paceMs: number;
  private readonly timeoutMs: number;
  private readonly searchLimit: number;
  private readonly maxPagesPerSlice: number;
  private readonly blockBatchSize: number;
  private readonly blockRetries: number;
  private readonly maxRetries: number;
  private readonly retryBaseDelayMs: number;
  private readonly origins: readonly string[];

  constructor(options: RainbowProviderOptions = {}) {
    this.paceMs = options.paceMs ?? DEFAULT_PROVIDER_PACE_MS;
    this.timeoutMs = options.timeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS;
    this.searchLimit = Math.max(1, options.searchLimit ?? RAINBOW_SEARCH_LIMIT);
    this.maxPagesPerSlice = Math.max(1, options.maxPagesPerSlice ?? RAINBOW_MAX_PAGES_PER_SLICE);
    this.blockBatchSize = Math.max(
      1,
      Math.min(RAINBOW_BLOCKS_BATCH_SIZE, options.blockBatchSize ?? RAINBOW_BLOCKS_BATCH_SIZE),
    );
    this.blockRetries = Math.max(0, options.blockRetries ?? RAINBOW_BLOCKS_MAX_RETRIES);
    this.maxRetries = resolveRainbowMaxRetries(options.maxRetries);
    this.retryBaseDelayMs = resolveRainbowRetryBaseDelayMs(options.retryBaseDelayMs);
    this.origins = options.origins ?? RAINBOW_AIRPORTS;
  }

  async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
    const slices = buildRainbowSliceMatrix(ctx.todayIso, this.origins);
    const expectedByOrigin = countRainbowSlicesPerOrigin(slices);
    const state: RainbowRunState = {
      requestsSent: 0,
      offersEmitted: 0,
      wafBlocked: false,
      errors: [],
      hydratedByHotelKey: new Map(),
      pendingItemsByHotelKey: new Map(),
      pendingEntries: [],
      completedByOrigin: new Map(),
      failedOrigins: new Set(),
    };
    await this.processSlices(slices, 0, ctx, state);
    await this.flushAllPendingHydrations(ctx, state);
    const unhydratedOrigins = collectPendingOriginSet(state);
    const completedOrigins = collectCompletedOrigins(expectedByOrigin, state.completedByOrigin).filter(
      (origin) => !state.failedOrigins.has(origin) && !unhydratedOrigins.has(origin),
    );
    return {
      host: this.host,
      requestsSent: state.requestsSent,
      offersEmitted: state.offersEmitted,
      wafBlocked: state.wafBlocked,
      errors: state.errors,
      completedOrigins,
    };
  }

  private async processSlices(
    slices: readonly RainbowSliceSpec[],
    index: number,
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): Promise<void> {
    if (index >= slices.length || state.wafBlocked) return;
    const slice = slices[index];
    const ok = await this.fetchSearchSlicePages(slice, 1, 0, ctx, state);
    if (ok && !state.wafBlocked) {
      state.completedByOrigin.set(
        slice.originIata,
        (state.completedByOrigin.get(slice.originIata) ?? 0) + 1,
      );
    }
    await this.flushFullHydrationBatches(ctx, state);
    await this.processSlices(slices, index + 1, ctx, state);
  }

  private async waitRetryBackoff(attempt: number, ctx: HolidayProviderContext): Promise<void> {
    const delayMs = this.retryBaseDelayMs * 2 ** attempt;
    if (delayMs > 0) await paceRequest(ctx, delayMs);
  }

  private escalateRateLimitResult<T>(
    res: JsonFetchResult<T>,
    ctx: HolidayProviderContext,
  ): JsonFetchResult<T> {
    ctx.onWafBlock?.(this.host, res.status, res.xIsBot);
    return {
      ...res,
      wafBlocked: true,
      error: `WAF block (${res.status}, x-is-bot=${res.xIsBot})`,
    };
  }

  private async fetchSearchWithRateLimitRetries(
    slice: RainbowSliceSpec,
    page: number,
    attempt: number,
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): Promise<JsonFetchResult<RainbowSearchResponse>> {
    if (attempt === 0 && state.requestsSent > 0) await paceRequest(ctx, this.paceMs);
    state.requestsSent++;
    const res = await fetchJsonWithWafGuard<RainbowSearchResponse>(
      this.host,
      RAINBOW_SEARCH_ENDPOINT,
      ctx,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRainbowSearchPayload(slice, this.searchLimit, page)),
        timeoutMs: this.timeoutMs,
        treat429AsTransient: true,
      },
    );
    if (res.ok || res.wafBlocked || res.status !== 429) return res;
    if (attempt < this.maxRetries) {
      await this.waitRetryBackoff(attempt, ctx);
      return this.fetchSearchWithRateLimitRetries(slice, page, attempt + 1, ctx, state);
    }
    return this.escalateRateLimitResult(res, ctx);
  }

  private async fetchSearchSlicePages(
    slice: RainbowSliceSpec,
    page: number,
    fetchedRaw: number,
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): Promise<boolean> {
    if (page > this.maxPagesPerSlice || state.wafBlocked) return true;
    const res = await this.fetchSearchWithRateLimitRetries(slice, page, 0, ctx, state);
    if (res.wafBlocked) {
      state.wafBlocked = true;
      state.failedOrigins.add(slice.originIata);
      state.errors.push(`${slice.originIata}/${slice.yearMonth}/p${page}: ${res.error}`);
      return false;
    }
    if (!res.ok || !res.data) {
      state.failedOrigins.add(slice.originIata);
      state.errors.push(
        `${slice.originIata}/${slice.yearMonth}/p${page}: ${res.error ?? 'empty response'}`,
      );
      return false;
    }
    const itemsCount = this.ingestSearchPage(res.data, slice, ctx, state);
    const nextFetchedRaw = fetchedRaw + itemsCount;
    const totalCount = typeof res.data.Count === 'number' ? res.data.Count : null;
    if (!hasMoreRainbowPages(itemsCount, nextFetchedRaw, totalCount, this.searchLimit, page, this.maxPagesPerSlice)) {
      return true;
    }
    await this.flushFullHydrationBatches(ctx, state);
    return this.fetchSearchSlicePages(slice, page + 1, nextFetchedRaw, ctx, state);
  }

  private ingestSearchPage(
    body: RainbowSearchResponse,
    slice: RainbowSliceSpec,
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): number {
    const items = Array.isArray(body.Wynik) ? body.Wynik : [];
    const priceDivisor = body.CzyCenaZaOsobe === true ? 1 : 2;
    const parsed = items
      .map((item) => parseSearchItem(item, slice.originIata, ctx.todayIso, priceDivisor))
      .filter((entry): entry is RainbowParsedSearchEntry => entry !== null);
    const immediateOffers = partitionCachedEntries(parsed, state);
    if (immediateOffers.length > 0) {
      ctx.onOfferBatch(immediateOffers);
      state.offersEmitted += immediateOffers.length;
    }
    return items.length;
  }

  private async flushFullHydrationBatches(
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): Promise<void> {
    if (state.wafBlocked || state.pendingItemsByHotelKey.size < this.blockBatchSize) return;
    await this.hydrateOneBatch(ctx, state);
    await this.flushFullHydrationBatches(ctx, state);
  }

  private async flushAllPendingHydrations(
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): Promise<void> {
    if (state.wafBlocked || state.pendingItemsByHotelKey.size === 0) return;
    await this.hydrateOneBatch(ctx, state);
    await this.flushAllPendingHydrations(ctx, state);
  }

  private async fetchBlocksWithRetries(
    items: readonly RainbowSearchItem[],
    attempt: number,
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): Promise<JsonFetchResult<RainbowBloczek[]>> {
    if (attempt === 0 && state.requestsSent > 0) await paceRequest(ctx, this.paceMs);
    state.requestsSent++;
    const res = await fetchJsonWithWafGuard<RainbowBloczek[]>(
      this.host,
      RAINBOW_BLOCKS_ENDPOINT,
      ctx,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildRainbowBlocksPayload(items)),
        timeoutMs: this.timeoutMs,
        treat429AsTransient: true,
      },
    );
    if (res.ok || res.wafBlocked) return res;
    if (res.status === 429 && attempt < this.maxRetries) {
      await this.waitRetryBackoff(attempt, ctx);
      return this.fetchBlocksWithRetries(items, attempt + 1, ctx, state);
    }
    if (res.status === 429) {
      return this.escalateRateLimitResult(res, ctx);
    }
    if (isTransientBlocksFailure(res) && attempt < this.blockRetries) {
      await paceRequest(ctx, this.paceMs * (attempt + 1));
      return this.fetchBlocksWithRetries(items, attempt + 1, ctx, state);
    }
    return res;
  }

  private async hydrateOneBatch(
    ctx: HolidayProviderContext,
    state: RainbowRunState,
  ): Promise<void> {
    const batchEntries = [...state.pendingItemsByHotelKey.entries()].slice(0, this.blockBatchSize);
    if (batchEntries.length === 0) return;
    batchEntries.forEach(([hotelKey]) => state.pendingItemsByHotelKey.delete(hotelKey));
    const items = batchEntries.map(([, pending]) => pending.rawItem);
    const hotelKeys = batchEntries.map(([hotelKey]) => hotelKey);
    const tokenToHotelKey = new Map(
      batchEntries.map(([hotelKey, pending]) => [pending.token, hotelKey]),
    );
    const res = await this.fetchBlocksWithRetries(items, 0, ctx, state);
    if (res.wafBlocked) {
      state.wafBlocked = true;
      markFailedOriginsForHotelKeys(hotelKeys, state);
      state.errors.push(`bloczki(${items.length}): ${res.error}`);
      return;
    }
    if (!res.ok || !Array.isArray(res.data)) {
      markFailedOriginsForHotelKeys(hotelKeys, state);
      state.errors.push(`bloczki(${items.length}): ${res.error ?? 'invalid blocks response'}`);
      return;
    }
    registerHydratedBatch(res.data, hotelKeys, tokenToHotelKey, state);
    const ready = drainHydratedPendingEntries(state);
    if (ready.length > 0) {
      ctx.onOfferBatch(ready);
      state.offersEmitted += ready.length;
    }
  }
}
