import {
  getHolidayProvider,
  HOLIDAY_PROVIDERS,
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
  type HolidaySourceHost,
} from '../../config/holidayProviders';
import {
  compareAscii,
  HOLIDAY_AIRPORTS,
  HOLIDAY_V2_BOARDS,
  ISO_DATE_RE,
  KNOWN_ORIGIN_IATAS,
  type BoardGroup,
  type HolidayV2BoardIndex,
  type HolidayV2Catalog,
  type HolidayV2CatalogHotelTuple,
} from '../../config/holidays';
import {
  FL_MAX_MASK,
  HOLIDAY_SIGNAL_FIRST_MINUTE,
  isUltraOr24hAllInclusive,
  TG_AGENT_REVIEWED,
  TG_BEACHFRONT,
  TG_CHARTER_DIRECT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_FIRST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../../config/holidaySignals';
import { normalizeGiataCode, resolveAtomicRatingPair } from '../dedup';
import type { HolidayRawOffer, HolidayScoredOffer } from '../types';

const HOTEL_LEVEL_TAGS_MASK =
  TG_TOP_10 |
  TG_CITY_BREAK |
  TG_EXOTIC |
  TG_AGENT_REVIEWED |
  TG_CHARTER_DIRECT |
  TG_FAMILY |
  TG_BEACHFRONT |
  TG_ROUND_TRIP;

const SOURCE_NAME_PRIORITY: Readonly<Record<HolidaySourceHost, number>> = {
  'r.pl': 0,
  'tui.pl': 1,
  'fly.pl': 2,
  'dreamtours.pl': 3,
  'wakacje.pl': 4,
  'urlop.pl': 5,
};

export interface HolidayV2CatalogBuildResult {
  catalog: HolidayV2Catalog;
  hotelIndexByKey: ReadonlyMap<string, number>;
  hotelSlugByIndex: readonly string[];
  operatorIndexByName: ReadonlyMap<string, number>;
  originIndexByCode: ReadonlyMap<string, number>;
}

export interface HolidayV2CatalogAccumulator {
  addOffer(offer: HolidayScoredOffer): void;
  addBatch(offers: readonly HolidayScoredOffer[]): void;
  finalize(gen: string, updatedAt: number): HolidayV2CatalogBuildResult;
}

interface HotelAccumulator {
  hotelId: string;
  name: string;
  nameSourcePrio: number;
  country: string;
  region: string;
  stars: number;
  rating5: number | null;
  reviewsCount: number | null;
  imgPath: string;
  hotelSlug: string;
  hotelTagsMask: number;
}

function parseUrlSafe(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function trimSlashes(value: string): string {
  return value.trim().replace(/^\/+|\/+$/g, '');
}

export function canonicalHotelIdForOffer(
  offer: Pick<HolidayRawOffer, 'giataCode' | 'sourceHost' | 'hotelKey'>,
): string {
  const giata = normalizeGiataCode(offer.giataCode);
  if (giata) return `giata:${giata}`;
  return `${offer.sourceHost}:${offer.hotelKey.trim()}`;
}

export function extractFlyHotelSlug(offerUrl: string): string {
  if (!isAllowedHolidayOfferUrl(offerUrl, 'fly.pl')) return '';
  const parsed = parseUrlSafe(offerUrl);
  if (!parsed) return '';
  const segments = parsed.pathname.split('/').filter((segment) => segment.length > 0);
  if (segments.length !== 4 || segments[0] !== 'wycieczka') return '';
  return `${segments[1]}/${segments[2]}`;
}

function extractBareFlyOfferToken(pathname: string, hotelSlug: string): string | null {
  const cleanSlug = trimSlashes(hotelSlug);
  if (!cleanSlug) return null;
  const prefix = `/wycieczka/${cleanSlug}/`;
  if (!pathname.startsWith(prefix) || !pathname.endsWith('/')) return null;
  const rawToken = pathname.slice(prefix.length, -1);
  if (!rawToken || rawToken.includes('/')) return null;
  return rawToken;
}

export function encodeV2OfferToken(
  offer: Pick<HolidayRawOffer, 'sourceHost' | 'offerUrl'>,
  hotelSlug: string,
): string | null {
  if (!isAllowedHolidayOfferUrl(offer.offerUrl, offer.sourceHost)) return null;
  const parsed = parseUrlSafe(offer.offerUrl);
  if (!parsed || !parsed.pathname.startsWith('/')) return null;
  const bareToken =
    offer.sourceHost === 'fly.pl' ? extractBareFlyOfferToken(parsed.pathname, hotelSlug) : null;
  return bareToken ?? `${parsed.pathname}${parsed.search}`;
}

export function decodeV2OfferUrl(
  sourceHost: HolidaySourceHost,
  hotelSlug: string,
  token: string,
): string | null {
  const trimmed = token.trim();
  if (!trimmed || /\s|#/.test(trimmed) || trimmed.startsWith('//')) return null;
  if (trimmed.startsWith('/')) {
    const candidate = `${getHolidayProvider(sourceHost).canonicalOrigin}${trimmed}`;
    return isAllowedHolidayOfferUrl(candidate, sourceHost) ? candidate : null;
  }
  if (sourceHost !== 'fly.pl' || trimmed.includes('?')) return null;
  const cleanSlug = trimSlashes(hotelSlug);
  if (!cleanSlug || trimmed.includes('/')) return null;
  const candidate = `https://fly.pl/wycieczka/${cleanSlug}/${trimmed}/`;
  return isAllowedHolidayOfferUrl(candidate, 'fly.pl') ? candidate : null;
}

export function toV2BoardIndex(
  boardGroup: BoardGroup,
  boardDesc: string,
  tagsMask: number,
): HolidayV2BoardIndex {
  if (boardGroup === 'all_inclusive') {
    const isUltra =
      (tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0 ||
      isUltraOr24hAllInclusive(boardGroup, boardDesc);
    return isUltra ? 5 : 0;
  }
  if (boardGroup === 'hb') return 1;
  if (boardGroup === 'bb') return 2;
  if (boardGroup === 'fb') return 3;
  if (boardGroup === 'prog') return 6;
  return 4;
}

export function encodeV2OfferFlags(flagsMask: number, tagsMask: number): number {
  const safeFlags = Number.isFinite(flagsMask) ? flagsMask & FL_MAX_MASK : 0;
  const firstMinuteBit = (tagsMask & TG_FIRST_MINUTE) !== 0 ? HOLIDAY_SIGNAL_FIRST_MINUTE : 0;
  return safeFlags | firstMinuteBit;
}

function hasNonEmptyText(value: string): boolean {
  return value.trim().length > 0;
}

export function isEligibleV2Offer(offer: HolidayScoredOffer): boolean {
  if (!hasNonEmptyText(offer.hotelKey) || !hasNonEmptyText(offer.hotelName)) return false;
  if (!hasNonEmptyText(offer.country) || !hasNonEmptyText(offer.region)) return false;
  if (!hasNonEmptyText(offer.tourOperator)) return false;
  if (!KNOWN_ORIGIN_IATAS.has(offer.originIata)) return false;
  if (!ISO_DATE_RE.test(offer.departureDate)) return false;
  if (!Number.isInteger(offer.nights) || offer.nights < 1 || offer.nights > 60) return false;
  if (!Number.isFinite(offer.pricePln) || offer.pricePln <= 0) return false;
  if (!isAllowedHolidayOfferUrl(offer.offerUrl, offer.sourceHost)) return false;
  return isAllowedHolidayImageUrl(offer.imageUrl);
}

function createHotelAccumulator(offer: HolidayScoredOffer, hotelId: string): HotelAccumulator {
  const hotelSlug = offer.sourceHost === 'fly.pl' ? extractFlyHotelSlug(offer.offerUrl) : '';
  return {
    hotelId,
    name: offer.hotelName.trim(),
    nameSourcePrio: SOURCE_NAME_PRIORITY[offer.sourceHost],
    country: offer.country.trim(),
    region: offer.region.trim(),
    stars: clampStars(offer.stars),
    rating5: offer.rating5,
    reviewsCount: offer.reviewsCount,
    imgPath: offer.imageUrl.trim(),
    hotelSlug,
    hotelTagsMask: offer.tagsMask & HOTEL_LEVEL_TAGS_MASK,
  };
}

function clampStars(stars: number): number {
  if (!Number.isFinite(stars)) return 0;
  return Math.max(0, Math.min(5, Math.round(stars)));
}

function selectBestRatingPair(
  current: Pick<HotelAccumulator, 'rating5' | 'reviewsCount'>,
  incoming: Pick<HolidayScoredOffer, 'rating5' | 'reviewsCount'>,
): { rating5: number | null; reviewsCount: number | null } {
  const currentRev = current.reviewsCount ?? 0;
  const incomingRev = incoming.reviewsCount ?? 0;
  if (incomingRev > currentRev && incoming.rating5 !== null && incoming.rating5 > 0) {
    return resolveAtomicRatingPair(incoming, current);
  }
  return resolveAtomicRatingPair(current, incoming);
}

function mergeHotelMetadata(acc: HotelAccumulator, offer: HolidayScoredOffer): void {
  const incomingPrio = SOURCE_NAME_PRIORITY[offer.sourceHost];
  if (incomingPrio < acc.nameSourcePrio && offer.hotelName.trim().length > 0) {
    acc.name = offer.hotelName.trim();
    acc.nameSourcePrio = incomingPrio;
  }
  acc.stars = Math.max(acc.stars, clampStars(offer.stars));
  const rating = selectBestRatingPair(acc, offer);
  acc.rating5 = rating.rating5;
  acc.reviewsCount = rating.reviewsCount;
  acc.hotelTagsMask |= offer.tagsMask & HOTEL_LEVEL_TAGS_MASK;
  if (!acc.hotelSlug && offer.sourceHost === 'fly.pl') {
    acc.hotelSlug = extractFlyHotelSlug(offer.offerUrl);
  }
}

function accumulateHotelOffer(
  hotelsByKey: Map<string, HotelAccumulator>,
  offer: HolidayScoredOffer,
): void {
  const hotelId = canonicalHotelIdForOffer(offer);
  const existing = hotelsByKey.get(hotelId);
  if (!existing) {
    hotelsByKey.set(hotelId, createHotelAccumulator(offer, hotelId));
    return;
  }
  mergeHotelMetadata(existing, offer);
}

function countLabel(counts: Map<string, number>, raw: string): void {
  const label = raw.trim();
  if (!label) return;
  counts.set(label, (counts.get(label) ?? 0) + 1);
}

function buildRankedLookup(counts: ReadonlyMap<string, number>): {
  values: string[];
  indexByValue: Map<string, number>;
} {
  const values = [...counts.entries()]
    .sort((a, b) => b[1] - a[1] || compareAscii(a[0], b[0]))
    .map(([value]) => value);
  const indexByValue = new Map(values.map((value, idx) => [value, idx]));
  return { values, indexByValue };
}

function toRatingX100(rating5: number | null): number {
  if (rating5 === null || !Number.isFinite(rating5) || rating5 <= 0) return 0;
  return Math.max(0, Math.min(500, Math.round(rating5 * 100)));
}

function toSafeReviewsCount(reviewsCount: number | null): number {
  if (reviewsCount === null || !Number.isFinite(reviewsCount) || reviewsCount <= 0) return 0;
  return Math.round(reviewsCount);
}

function compareHotelTuples(a: HolidayV2CatalogHotelTuple, b: HolidayV2CatalogHotelTuple): number {
  if (a[2] !== b[2]) return a[2] - b[2];
  if (a[3] !== b[3]) return a[3] - b[3];
  const slugDiff = compareAscii(a[8], b[8]);
  if (slugDiff !== 0) return slugDiff;
  return compareAscii(a[0], b[0]);
}

function toHotelTuple(
  acc: HotelAccumulator,
  countryIdxByValue: ReadonlyMap<string, number>,
  regionIdxByValue: ReadonlyMap<string, number>,
): HolidayV2CatalogHotelTuple {
  return [
    acc.hotelId,
    acc.name,
    countryIdxByValue.get(acc.country) ?? 0,
    regionIdxByValue.get(acc.region) ?? 0,
    acc.stars,
    toRatingX100(acc.rating5),
    toSafeReviewsCount(acc.reviewsCount),
    acc.imgPath,
    acc.hotelSlug,
    acc.hotelTagsMask,
  ];
}

export function createHolidayV2CatalogAccumulator(): HolidayV2CatalogAccumulator {
  const hotelsByKey = new Map<string, HotelAccumulator>();
  const countryCounts = new Map<string, number>();
  const regionCounts = new Map<string, number>();
  const operatorCounts = new Map<string, number>();

  const addOffer = (offer: HolidayScoredOffer): void => {
    if (!isEligibleV2Offer(offer)) return;
    accumulateHotelOffer(hotelsByKey, offer);
    countLabel(countryCounts, offer.country);
    countLabel(regionCounts, offer.region);
    countLabel(operatorCounts, offer.tourOperator);
  };

  const addBatch = (offers: readonly HolidayScoredOffer[]): void => {
    for (const offer of offers) {
      addOffer(offer);
    }
  };

  const finalize = (gen: string, updatedAt: number): HolidayV2CatalogBuildResult => {
    const countries = buildRankedLookup(countryCounts);
    const regions = buildRankedLookup(regionCounts);
    const operators = buildRankedLookup(operatorCounts);
    const origins = HOLIDAY_AIRPORTS.map((airport) => airport.code);
    const sources = HOLIDAY_PROVIDERS.map((provider) => provider.host);

    const tuples = [...hotelsByKey.values()]
      .map((acc) => toHotelTuple(acc, countries.indexByValue, regions.indexByValue))
      .sort(compareHotelTuples);

    const hotelIndexByKey = new Map(tuples.map((tuple, idx) => [tuple[0], idx]));
    const hotelSlugByIndex = tuples.map((tuple) => tuple[8]);
    const originIndexByCode = new Map(origins.map((code, idx) => [code, idx]));

    const catalog: HolidayV2Catalog = {
      v: 2,
      gen,
      updatedAt,
      countries: countries.values,
      regions: regions.values,
      operators: operators.values,
      boards: [...HOLIDAY_V2_BOARDS],
      origins,
      sources,
      hotels: tuples,
    };

    return {
      catalog,
      hotelIndexByKey,
      hotelSlugByIndex,
      operatorIndexByName: operators.indexByValue,
      originIndexByCode,
    };
  };

  return { addOffer, addBatch, finalize };
}

export function buildHolidayV2Catalog(
  offers: readonly HolidayScoredOffer[],
  gen: string,
  updatedAt: number,
): HolidayV2CatalogBuildResult {
  const acc = createHolidayV2CatalogAccumulator();
  acc.addBatch(offers);
  return acc.finalize(gen, updatedAt);
}
