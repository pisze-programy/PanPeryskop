import {
  getHolidayProvider,
  HOLIDAY_PROVIDERS,
  holidayWireOfferId,
  type HolidaySourceHost,
  type HolidaySourceIndex,
} from '../../config/holidayProviders';
import {
  decadeBucketForDay,
  formatAggregateTermShardKey,
  HOLIDAY_AIRPORTS,
  HOLIDAY_ALL_ORIGIN,
  HOLIDAY_PL15_ORIGIN,
  HOLIDAY_PL15_ORIGIN_CODES,
  isExoticCountry,
  stripDiacriticsLower,
  v2AggregateTermsPath,
  v2BrowsePath,
  v2CalendarPath,
  v2CatalogPath,
  v2SeoSummaryPath,
  v2SingleOriginTermsPath,
  type HolidayAirportSpec,
  type HolidayOfferWire,
  type HolidayV2AggregateOrigin,
  type HolidayV2BoardIndex,
  type HolidayV2BrowseShard,
  type HolidayV2CalendarDayEntry,
  type HolidayV2CalendarShard,
  type HolidayV2DecadeBucket,
  type HolidayV2Manifest,
  type HolidayV2OriginManifestEntry,
  type HolidayV2SeoMonthStat,
  type HolidayV2SeoSliceSummary,
  type HolidayV2SeoSummary,
  type HolidayV2TermsShard,
} from '../../config/holidays';
import {
  computeDaysUntilDeparture,
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
} from '../../config/holidaySignals';
import { bayesianRating, toWireOffer } from '../scoring';
import type { HolidayScoredOffer } from '../types';
import {
  canonicalHotelIdForOffer,
  createHolidayV2CatalogAccumulator,
  encodeV2OfferToken,
  isEligibleV2Offer,
  toV2BoardIndex,
} from './catalogBuilder';

export type HolidayV2ArtifactEntry = readonly [objectPath: string, jsonString: string];

export interface HolidayV2BuildOptions {
  gen: string;
  todayIso: string;
  updatedAt: number;
  enabled?: boolean;
  disabledMessage?: string | null;
  computeEtag?: (jsonString: string) => string;
}

export interface HolidayV2AggregateDecadeKey {
  yearMonth: string;
  decade: HolidayV2DecadeBucket;
}

export interface HolidayV2OfferSource {
  iterateAllBatches(): Iterable<readonly HolidayScoredOffer[]>;
  listOriginMonths(origin: string): readonly string[];
  loadOriginMonth(origin: string, yearMonth: string): readonly HolidayScoredOffer[];
  listAggregateDecades(pl15Only: boolean): readonly HolidayV2AggregateDecadeKey[];
  loadAggregateDecade(
    yearMonth: string,
    decade: HolidayV2DecadeBucket,
    pl15Only: boolean,
  ): readonly HolidayScoredOffer[];
}

interface CatalogLookup {
  hotelIndexByKey: ReadonlyMap<string, number>;
  hotelSlugByIndex: readonly string[];
  operatorIndexByName: ReadonlyMap<string, number>;
  originIndexByCode: ReadonlyMap<string, number>;
  totalHotels: number;
}

interface EncodedOfferRow {
  offer: HolidayScoredOffer;
  hotelIdx: number;
  originIdx: number;
  srcIdx: HolidaySourceIndex;
  dayOffsetFromToday: number;
  dayOfMonth: number;
  yearMonth: string;
  boardIdx: HolidayV2BoardIndex;
  operatorIdx: number;
  pricePln: number;
  refPricePln: number;
  token: string;
  flagsMask: number;
  operatorCount: number;
  score: number;
  bayesRating: number;
  wireId: string;
}

interface CompactBrowseRow {
  hotelIdx: number;
  originIdx: number;
  srcIdx: HolidaySourceIndex;
  dayOffsetFromToday: number;
  nights: number;
  boardIdx: HolidayV2BoardIndex;
  operatorIdx: number;
  pricePln: number;
  refPricePln: number;
  token: string;
  flagsMask: number;
  operatorCount: number;
  score: number;
  bayesRating: number;
  wireId: string;
}

interface CompactBestHotelEntry {
  best: CompactBrowseRow;
  termCount: number;
}

interface MutableDayStat {
  count: number;
  minPrice: number;
  minAiPrice: number | null;
}

interface OriginShardStats {
  offerCount: number;
  hotelCount: number;
  minPricePln: number | null;
  termShards: string[];
}

interface OriginStreamAccumulator {
  offerCount: number;
  minPricePln: number | null;
  browseByHotel: Map<number, CompactBestHotelEntry>;
  calendarByDay: Map<string, MutableDayStat>;
}

interface SeoRankKey {
  primaryRank: number;
  secondaryRank: number;
  score: number;
  bayesRating: number;
  pricePln: number;
  wireId: string;
}

interface SeoTopCandidate {
  hotelIdx: number;
  countryKey: string;
  rank: SeoRankKey;
  wire: HolidayOfferWire;
}

type SeoRankingMode = 'default' | 'family' | 'deals';

interface SeoSliceStreamAccumulator {
  readonly maxPerCountry: number;
  readonly rankingMode: SeoRankingMode;
  offerCount: number;
  hotels: Set<number>;
  minPricePln: number | null;
  maxPricePln: number | null;
  allInclusiveMinPricePln: number | null;
  topRating: number | null;
  months: Map<string, MutableDayStat>;
  globalTop: SeoTopCandidate[];
  perCountryTop: Map<string, SeoTopCandidate[]>;
}

interface SeoSummaryStreamAccumulator {
  overall: SeoSliceStreamAccumulator;
  byOrigin: Record<string, HolidayV2SeoSliceSummary>;
  byCountry: Map<string, SeoSliceStreamAccumulator>;
  byTheme: Map<SeoThemeId, SeoSliceStreamAccumulator>;
}

const PL15_ORIGIN_SET: ReadonlySet<string> = new Set(HOLIDAY_PL15_ORIGIN_CODES);
const SEO_TOP_OFFERS_LIMIT = 20;
const SEO_THEME_IDS = [
  'all-inclusive',
  'last-minute',
  'egzotyka',
  'objazdowe',
  'dla-rodzin',
  'okazje',
] as const;

type SeoThemeId = (typeof SEO_THEME_IDS)[number];

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function slugifyCountry(value: string): string {
  return stripDiacriticsLower(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function computePureEtag(content: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `"${part1}${part2}"`;
}

function resolveReferencePrice(offer: HolidayScoredOffer): number {
  if (offer.previousPricePln === null) return 0;
  if (!Number.isFinite(offer.previousPricePln) || offer.previousPricePln <= offer.pricePln) return 0;
  return Math.round(offer.previousPricePln);
}

function isActiveV2Offer(offer: HolidayScoredOffer, todayIso: string): boolean {
  if (!isEligibleV2Offer(offer)) return false;
  return computeDaysUntilDeparture(offer.departureDate, todayIso) >= 0;
}

function encodeOfferRow(
  offer: HolidayScoredOffer,
  lookup: CatalogLookup,
  todayIso: string,
): EncodedOfferRow | null {
  if (!isEligibleV2Offer(offer)) return null;
  const dayOffsetFromToday = computeDaysUntilDeparture(offer.departureDate, todayIso);
  if (dayOffsetFromToday < 0) return null;
  const hotelIdx = lookup.hotelIndexByKey.get(canonicalHotelIdForOffer(offer));
  const originIdx = lookup.originIndexByCode.get(offer.originIata);
  const operatorIdx = lookup.operatorIndexByName.get(offer.tourOperator.trim());
  if (hotelIdx === undefined || originIdx === undefined || operatorIdx === undefined) return null;
  const hotelSlug = lookup.hotelSlugByIndex[hotelIdx] ?? '';
  const token = encodeV2OfferToken(offer, hotelSlug);
  if (!token) return null;
  return {
    offer,
    hotelIdx,
    originIdx,
    srcIdx: getHolidayProvider(offer.sourceHost).sourceIndex,
    dayOffsetFromToday,
    dayOfMonth: Number(offer.departureDate.slice(8, 10)),
    yearMonth: offer.departureDate.slice(0, 7),
    boardIdx: toV2BoardIndex(offer.boardGroup, offer.boardDesc, offer.tagsMask),
    operatorIdx,
    pricePln: Math.round(offer.pricePln),
    refPricePln: resolveReferencePrice(offer),
    token,
    flagsMask: offer.flagsMask,
    operatorCount: Math.max(1, Math.round(offer.operatorCount)),
    score: offer.score,
    bayesRating: bayesianRating(offer.rating5, offer.reviewsCount) ?? -1,
    wireId: holidayWireOfferId(offer.sourceHost, offer.sourceOfferId),
  };
}

function encodeOfferBatch(
  offers: readonly HolidayScoredOffer[],
  lookup: CatalogLookup,
  todayIso: string,
): EncodedOfferRow[] {
  return offers
    .map((offer) => encodeOfferRow(offer, lookup, todayIso))
    .filter((row): row is EncodedOfferRow => row !== null);
}

function toCompactBrowseRow(row: EncodedOfferRow): CompactBrowseRow {
  return {
    hotelIdx: row.hotelIdx,
    originIdx: row.originIdx,
    srcIdx: row.srcIdx,
    dayOffsetFromToday: row.dayOffsetFromToday,
    nights: row.offer.nights,
    boardIdx: row.boardIdx,
    operatorIdx: row.operatorIdx,
    pricePln: row.pricePln,
    refPricePln: row.refPricePln,
    token: row.token,
    flagsMask: row.flagsMask,
    operatorCount: row.operatorCount,
    score: row.score,
    bayesRating: row.bayesRating,
    wireId: row.wireId,
  };
}

function compareCompactBrowseDesc(a: CompactBrowseRow, b: CompactBrowseRow): number {
  if (b.score !== a.score) return b.score - a.score;
  if (b.bayesRating !== a.bayesRating) return b.bayesRating - a.bayesRating;
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  return compareAscii(a.wireId, b.wireId);
}

function compareRowsByPriceAsc(a: EncodedOfferRow, b: EncodedOfferRow): number {
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  if (a.dayOfMonth !== b.dayOfMonth) return a.dayOfMonth - b.dayOfMonth;
  if (a.offer.nights !== b.offer.nights) return a.offer.nights - b.offer.nights;
  if (a.hotelIdx !== b.hotelIdx) return a.hotelIdx - b.hotelIdx;
  if (a.originIdx !== b.originIdx) return a.originIdx - b.originIdx;
  return compareAscii(a.token, b.token);
}

function updateCompactBestHotel(
  byHotel: Map<number, CompactBestHotelEntry>,
  row: EncodedOfferRow,
): void {
  const current = byHotel.get(row.hotelIdx);
  if (!current) {
    byHotel.set(row.hotelIdx, { best: toCompactBrowseRow(row), termCount: 1 });
    return;
  }
  current.termCount += 1;
  const candidate = toCompactBrowseRow(row);
  if (compareCompactBrowseDesc(candidate, current.best) < 0) {
    current.best = candidate;
  }
}

function buildBrowseShardFromMap(
  origin: string,
  byHotel: ReadonlyMap<number, CompactBestHotelEntry>,
  gen: string,
  todayIso: string,
  includeOrigin: boolean,
): HolidayV2BrowseShard {
  const winners = [...byHotel.values()].sort((a, b) => compareCompactBrowseDesc(a.best, b.best));
  const shard: HolidayV2BrowseShard = {
    v: 2,
    gen,
    origin,
    baseDay: todayIso,
    count: winners.length,
    h: winners.map((item) => item.best.hotelIdx),
    src: winners.map((item) => item.best.srcIdx),
    d: winners.map((item) => item.best.dayOffsetFromToday),
    ni: winners.map((item) => item.best.nights),
    b: winners.map((item) => item.best.boardIdx),
    op: winners.map((item) => item.best.operatorIdx),
    z: winners.map((item) => item.best.pricePln),
    r: winners.map((item) => item.best.refPricePln),
    u: winners.map((item) => item.best.token),
    fl: winners.map((item) => item.best.flagsMask),
    oc: winners.map((item) => item.best.operatorCount),
    sc: winners.map((item) => item.best.score),
    tc: winners.map((item) => item.termCount),
  };
  if (includeOrigin) {
    shard.or = winners.map((item) => item.best.originIdx);
  }
  return shard;
}

function recordDayStat(
  byKey: Map<string, MutableDayStat>,
  key: string,
  pricePln: number,
  isAi: boolean,
): void {
  const prev = byKey.get(key);
  if (!prev) {
    byKey.set(key, {
      count: 1,
      minPrice: pricePln,
      minAiPrice: isAi ? pricePln : null,
    });
    return;
  }
  prev.count += 1;
  if (pricePln < prev.minPrice) prev.minPrice = pricePln;
  if (isAi && (prev.minAiPrice === null || pricePln < prev.minAiPrice)) {
    prev.minAiPrice = pricePln;
  }
}

function buildCalendarShardFromMap(
  origin: string,
  byDay: ReadonlyMap<string, MutableDayStat>,
  gen: string,
  updatedAt: number,
): HolidayV2CalendarShard {
  const sortedDays = [...byDay.entries()].sort((a, b) => compareAscii(a[0], b[0]));
  const days: Record<string, HolidayV2CalendarDayEntry> = {};
  for (const [day, entry] of sortedDays) {
    days[day] = {
      count: entry.count,
      minPrice: entry.minPrice,
      minAiPrice: entry.minAiPrice,
    };
  }
  return { v: 2, gen, origin, updatedAt, days };
}

function buildTermsShard(
  origin: string,
  shardKey: string,
  yearMonth: string,
  rows: readonly EncodedOfferRow[],
  gen: string,
  includeOrigin: boolean,
): HolidayV2TermsShard {
  const sorted = [...rows].sort(compareRowsByPriceAsc);
  const shard: HolidayV2TermsShard = {
    v: 2,
    gen,
    origin,
    shardKey,
    baseDay: `${yearMonth}-01`,
    count: sorted.length,
    h: sorted.map((row) => row.hotelIdx),
    src: sorted.map((row) => row.srcIdx),
    d: sorted.map((row) => row.dayOfMonth - 1),
    ni: sorted.map((row) => row.offer.nights),
    b: sorted.map((row) => row.boardIdx),
    op: sorted.map((row) => row.operatorIdx),
    z: sorted.map((row) => row.pricePln),
    r: sorted.map((row) => row.refPricePln),
    u: sorted.map((row) => row.token),
    fl: sorted.map((row) => row.flagsMask),
    oc: sorted.map((row) => row.operatorCount),
  };
  if (includeOrigin) {
    shard.or = sorted.map((row) => row.originIdx);
  }
  return shard;
}

function createOriginStreamAccumulator(): OriginStreamAccumulator {
  return {
    offerCount: 0,
    minPricePln: null,
    browseByHotel: new Map(),
    calendarByDay: new Map(),
  };
}

function addRowToOriginStream(acc: OriginStreamAccumulator, row: EncodedOfferRow): void {
  acc.offerCount += 1;
  if (acc.minPricePln === null || row.pricePln < acc.minPricePln) {
    acc.minPricePln = row.pricePln;
  }
  updateCompactBestHotel(acc.browseByHotel, row);
  recordDayStat(
    acc.calendarByDay,
    row.offer.departureDate,
    row.pricePln,
    row.offer.boardGroup === 'all_inclusive',
  );
}

function offerArbitrageSaving(offer: HolidayScoredOffer): number {
  if (offer.operatorCount < 2 || offer.maxOperatorPricePln === null) return 0;
  return Math.max(0, offer.maxOperatorPricePln - offer.pricePln);
}

function dealStrength(offer: HolidayScoredOffer): number {
  if (offer.discountPercent !== null) return offer.discountPercent;
  const saving = offerArbitrageSaving(offer);
  if (saving > 0 && offer.maxOperatorPricePln) {
    return Math.round((saving / offer.maxOperatorPricePln) * 100);
  }
  return (offer.flagsMask & HOLIDAY_SIGNAL_LOWEST_30D) !== 0 ? 9 : 0;
}

function buildSeoRankKey(row: EncodedOfferRow, mode: SeoRankingMode): SeoRankKey {
  if (mode === 'deals') {
    return {
      primaryRank: dealStrength(row.offer),
      secondaryRank: offerArbitrageSaving(row.offer),
      score: row.score,
      bayesRating: row.bayesRating,
      pricePln: row.pricePln,
      wireId: row.wireId,
    };
  }
  if (mode === 'family') {
    return {
      primaryRank: (row.offer.tagsMask & TG_FAMILY) !== 0 ? 1 : 0,
      secondaryRank: 0,
      score: row.score,
      bayesRating: row.bayesRating,
      pricePln: row.pricePln,
      wireId: row.wireId,
    };
  }
  return {
    primaryRank: 0,
    secondaryRank: 0,
    score: row.score,
    bayesRating: row.bayesRating,
    pricePln: row.pricePln,
    wireId: row.wireId,
  };
}

function compareSeoRankDesc(a: SeoRankKey, b: SeoRankKey): number {
  if (b.primaryRank !== a.primaryRank) return b.primaryRank - a.primaryRank;
  if (b.secondaryRank !== a.secondaryRank) return b.secondaryRank - a.secondaryRank;
  if (b.score !== a.score) return b.score - a.score;
  if (b.bayesRating !== a.bayesRating) return b.bayesRating - a.bayesRating;
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  return compareAscii(a.wireId, b.wireId);
}

function replaceExistingTopCandidate(
  list: SeoTopCandidate[],
  existingIdx: number,
  row: EncodedOfferRow,
  countryKey: string,
  rank: SeoRankKey,
  lazyWire: { value: HolidayOfferWire | null },
): void {
  if (compareSeoRankDesc(rank, list[existingIdx].rank) >= 0) return;
  lazyWire.value = lazyWire.value ?? toWireOffer(row.offer);
  list[existingIdx] = { hotelIdx: row.hotelIdx, countryKey, rank, wire: lazyWire.value };
  list.sort((a, b) => compareSeoRankDesc(a.rank, b.rank));
}

function insertIntoBoundedTop(
  list: SeoTopCandidate[],
  limit: number,
  row: EncodedOfferRow,
  countryKey: string,
  rank: SeoRankKey,
  lazyWire: { value: HolidayOfferWire | null },
): void {
  const existingIdx = list.findIndex((item) => item.hotelIdx === row.hotelIdx);
  if (existingIdx >= 0) {
    replaceExistingTopCandidate(list, existingIdx, row, countryKey, rank, lazyWire);
    return;
  }
  if (list.length >= limit && compareSeoRankDesc(rank, list[list.length - 1].rank) >= 0) {
    return;
  }
  lazyWire.value = lazyWire.value ?? toWireOffer(row.offer);
  list.push({ hotelIdx: row.hotelIdx, countryKey, rank, wire: lazyWire.value });
  list.sort((a, b) => compareSeoRankDesc(a.rank, b.rank));
  if (list.length > limit) list.pop();
}

function getOrCreateCountryTopList(
  map: Map<string, SeoTopCandidate[]>,
  countryKey: string,
): SeoTopCandidate[] {
  const existing = map.get(countryKey);
  if (existing) return existing;
  const created: SeoTopCandidate[] = [];
  map.set(countryKey, created);
  return created;
}

function createSeoSliceStreamAccumulator(
  maxPerCountry: number,
  rankingMode: SeoRankingMode,
): SeoSliceStreamAccumulator {
  return {
    maxPerCountry,
    rankingMode,
    offerCount: 0,
    hotels: new Set<number>(),
    minPricePln: null,
    maxPricePln: null,
    allInclusiveMinPricePln: null,
    topRating: null,
    months: new Map<string, MutableDayStat>(),
    globalTop: [],
    perCountryTop: new Map<string, SeoTopCandidate[]>(),
  };
}

function roundRating2(value: number): number {
  return Math.round(value * 100) / 100;
}

function updateStreamSeoRating(acc: SeoSliceStreamAccumulator, rating5: number | null): void {
  if (rating5 === null || rating5 <= 0) return;
  const rounded = roundRating2(rating5);
  if (acc.topRating === null || rounded > acc.topRating) acc.topRating = rounded;
}

function addRowToSeoSliceStream(acc: SeoSliceStreamAccumulator, row: EncodedOfferRow): void {
  acc.offerCount += 1;
  acc.hotels.add(row.hotelIdx);
  if (acc.minPricePln === null || row.pricePln < acc.minPricePln) acc.minPricePln = row.pricePln;
  if (acc.maxPricePln === null || row.pricePln > acc.maxPricePln) acc.maxPricePln = row.pricePln;
  const isAi = row.offer.boardGroup === 'all_inclusive';
  if (isAi && (acc.allInclusiveMinPricePln === null || row.pricePln < acc.allInclusiveMinPricePln)) {
    acc.allInclusiveMinPricePln = row.pricePln;
  }
  updateStreamSeoRating(acc, row.offer.rating5);
  recordDayStat(acc.months, row.yearMonth, row.pricePln, isAi);

  const countryKey = stripDiacriticsLower(row.offer.country);
  const rank = buildSeoRankKey(row, acc.rankingMode);
  const lazyWire: { value: HolidayOfferWire | null } = { value: null };
  insertIntoBoundedTop(acc.globalTop, SEO_TOP_OFFERS_LIMIT, row, countryKey, rank, lazyWire);
  if (acc.maxPerCountry < SEO_TOP_OFFERS_LIMIT) {
    const countryList = getOrCreateCountryTopList(acc.perCountryTop, countryKey);
    insertIntoBoundedTop(countryList, acc.maxPerCountry, row, countryKey, rank, lazyWire);
  }
}

function mergeBestCandidate(
  byHotel: Map<number, SeoTopCandidate>,
  candidate: SeoTopCandidate,
): void {
  const existing = byHotel.get(candidate.hotelIdx);
  if (!existing || compareSeoRankDesc(candidate.rank, existing.rank) < 0) {
    byHotel.set(candidate.hotelIdx, candidate);
  }
}

function tryPickTopCandidate(
  candidate: SeoTopCandidate,
  limit: number,
  maxPerCountry: number,
  seenHotels: Set<number>,
  countryCounts: Map<string, number>,
  picked: SeoTopCandidate[],
): void {
  if (picked.length >= limit) return;
  if (seenHotels.has(candidate.hotelIdx)) return;
  if ((countryCounts.get(candidate.countryKey) ?? 0) >= maxPerCountry) return;
  seenHotels.add(candidate.hotelIdx);
  countryCounts.set(candidate.countryKey, (countryCounts.get(candidate.countryKey) ?? 0) + 1);
  picked.push(candidate);
}

function finalizeBoundedTopOffers(acc: SeoSliceStreamAccumulator): HolidayOfferWire[] {
  const byHotel = new Map<number, SeoTopCandidate>();
  acc.globalTop.forEach((candidate) => mergeBestCandidate(byHotel, candidate));
  acc.perCountryTop.forEach((list) =>
    list.forEach((candidate) => mergeBestCandidate(byHotel, candidate)),
  );
  const sorted = [...byHotel.values()].sort((a, b) => compareSeoRankDesc(a.rank, b.rank));
  const seenHotels = new Set<number>();
  const countryCounts = new Map<string, number>();
  const picked: SeoTopCandidate[] = [];
  sorted.forEach((candidate) =>
    tryPickTopCandidate(
      candidate,
      SEO_TOP_OFFERS_LIMIT,
      acc.maxPerCountry,
      seenHotels,
      countryCounts,
      picked,
    ),
  );
  if (picked.length < SEO_TOP_OFFERS_LIMIT && acc.maxPerCountry < SEO_TOP_OFFERS_LIMIT) {
    sorted.forEach((candidate) =>
      tryPickTopCandidate(
        candidate,
        SEO_TOP_OFFERS_LIMIT,
        SEO_TOP_OFFERS_LIMIT,
        seenHotels,
        countryCounts,
        picked,
      ),
    );
  }
  return picked.map((candidate) => candidate.wire);
}

function finalizeSeoMonthStats(months: ReadonlyMap<string, MutableDayStat>): HolidayV2SeoMonthStat[] {
  return [...months.entries()]
    .sort((a, b) => compareAscii(a[0], b[0]))
    .map(([yearMonth, stat]) => ({
      yearMonth,
      offerCount: stat.count,
      minPricePln: stat.minPrice,
      minAiPricePln: stat.minAiPrice,
    }));
}

function finalizeSeoSliceStream(acc: SeoSliceStreamAccumulator): HolidayV2SeoSliceSummary {
  return {
    offerCount: acc.offerCount,
    hotelCount: acc.hotels.size,
    minPricePln: acc.minPricePln,
    maxPricePln: acc.maxPricePln,
    allInclusiveMinPricePln: acc.allInclusiveMinPricePln,
    topRating: acc.topRating,
    months: finalizeSeoMonthStats(acc.months),
    topOffers: finalizeBoundedTopOffers(acc),
  };
}

function isFamilyRow(offer: HolidayScoredOffer): boolean {
  if ((offer.tagsMask & TG_FAMILY) !== 0) return true;
  if ((offer.tagsMask & TG_ROUND_TRIP) !== 0) return false;
  return offer.boardGroup === 'all_inclusive' && offer.stars >= 4;
}

function isDealOffer(offer: HolidayScoredOffer): boolean {
  if (offer.discountPercent !== null && offer.discountPercent >= 10) return true;
  if ((offer.flagsMask & (HOLIDAY_SIGNAL_LOWEST_30D | HOLIDAY_SIGNAL_HIST_DROP)) !== 0) return true;
  return offerArbitrageSaving(offer) > 0;
}

function matchesSeoTheme(row: EncodedOfferRow, theme: SeoThemeId): boolean {
  const offer = row.offer;
  if (theme === 'all-inclusive') return offer.boardGroup === 'all_inclusive';
  if (theme === 'last-minute') return row.dayOffsetFromToday >= 0 && row.dayOffsetFromToday <= 14;
  if (theme === 'egzotyka') {
    return (offer.tagsMask & TG_EXOTIC) !== 0 || isExoticCountry(offer.country);
  }
  if (theme === 'objazdowe') return (offer.tagsMask & TG_ROUND_TRIP) !== 0;
  if (theme === 'dla-rodzin') return isFamilyRow(offer);
  return isDealOffer(offer);
}

function rankingModeForTheme(theme: SeoThemeId): SeoRankingMode {
  if (theme === 'okazje') return 'deals';
  if (theme === 'dla-rodzin') return 'family';
  return 'default';
}

function createSeoSummaryStreamAccumulator(): SeoSummaryStreamAccumulator {
  const byTheme = new Map<SeoThemeId, SeoSliceStreamAccumulator>();
  SEO_THEME_IDS.forEach((theme) =>
    byTheme.set(theme, createSeoSliceStreamAccumulator(3, rankingModeForTheme(theme))),
  );
  return {
    overall: createSeoSliceStreamAccumulator(3, 'default'),
    byOrigin: {},
    byCountry: new Map(),
    byTheme,
  };
}

function addRowToCountrySeo(acc: SeoSummaryStreamAccumulator, row: EncodedOfferRow): void {
  const slug = slugifyCountry(row.offer.country);
  if (!slug) return;
  let countryAcc = acc.byCountry.get(slug);
  if (!countryAcc) {
    countryAcc = createSeoSliceStreamAccumulator(SEO_TOP_OFFERS_LIMIT, 'default');
    acc.byCountry.set(slug, countryAcc);
  }
  addRowToSeoSliceStream(countryAcc, row);
}

function addRowToThemeSeo(
  acc: SeoSummaryStreamAccumulator,
  theme: SeoThemeId,
  row: EncodedOfferRow,
): void {
  if (!matchesSeoTheme(row, theme)) return;
  const themeAcc = acc.byTheme.get(theme);
  if (themeAcc) addRowToSeoSliceStream(themeAcc, row);
}

function addRowToSeoSummaryStream(acc: SeoSummaryStreamAccumulator, row: EncodedOfferRow): void {
  addRowToSeoSliceStream(acc.overall, row);
  addRowToCountrySeo(acc, row);
  SEO_THEME_IDS.forEach((theme) => addRowToThemeSeo(acc, theme, row));
}

function finalizeSeoSummaryStream(
  acc: SeoSummaryStreamAccumulator,
  totalOffers: number,
  totalHotels: number,
  activeSources: readonly HolidaySourceHost[],
  options: HolidayV2BuildOptions,
): HolidayV2SeoSummary {
  const byCountry: Record<string, HolidayV2SeoSliceSummary> = {};
  const sortedSlugs = [...acc.byCountry.keys()].sort(compareAscii);
  for (const slug of sortedSlugs) {
    byCountry[slug] = finalizeSeoSliceStream(acc.byCountry.get(slug)!);
  }
  const byTheme: Record<string, HolidayV2SeoSliceSummary> = {};
  for (const theme of SEO_THEME_IDS) {
    byTheme[theme] = finalizeSeoSliceStream(acc.byTheme.get(theme)!);
  }
  return {
    v: 2,
    gen: options.gen,
    updatedAt: options.updatedAt,
    totalOffers,
    totalHotels,
    activeOrigins: Object.keys(acc.byOrigin).length,
    activeSources,
    overall: finalizeSeoSliceStream(acc.overall),
    byOrigin: acc.byOrigin,
    byCountry,
    byTheme,
  };
}

function orderedActiveSources(seen: ReadonlySet<HolidaySourceHost>): HolidaySourceHost[] {
  return HOLIDAY_PROVIDERS.map((provider) => provider.host).filter((host) => seen.has(host));
}

function toOriginManifestEntry(
  meta: Pick<HolidayAirportSpec, 'code' | 'city' | 'name' | 'country' | 'tier'>,
  stats: OriginShardStats | undefined,
  gen: string,
): HolidayV2OriginManifestEntry {
  return {
    code: meta.code,
    city: meta.city,
    name: meta.name,
    country: meta.country,
    tier: meta.tier,
    offerCount: stats?.offerCount ?? 0,
    hotelCount: stats?.hotelCount ?? 0,
    minPricePln: stats?.minPricePln ?? null,
    browsePath: v2BrowsePath(meta.code, gen),
    calendarPath: v2CalendarPath(meta.code, gen),
    termShards: stats?.termShards ?? [],
  };
}

function buildManifest(
  statsByOrigin: ReadonlyMap<string, OriginShardStats>,
  totalOffers: number,
  totalHotels: number,
  activeSources: readonly HolidaySourceHost[],
  catalogEtag: string,
  options: HolidayV2BuildOptions,
): HolidayV2Manifest {
  const origins: HolidayV2OriginManifestEntry[] = [
    toOriginManifestEntry(HOLIDAY_ALL_ORIGIN, statsByOrigin.get(HOLIDAY_ALL_ORIGIN.code), options.gen),
    toOriginManifestEntry(HOLIDAY_PL15_ORIGIN, statsByOrigin.get(HOLIDAY_PL15_ORIGIN.code), options.gen),
    ...HOLIDAY_AIRPORTS.map((airport) =>
      toOriginManifestEntry(airport, statsByOrigin.get(airport.code), options.gen),
    ),
  ];

  return {
    v: 2,
    enabled: options.enabled ?? true,
    disabledMessage: options.disabledMessage ?? null,
    gen: options.gen,
    updatedAt: options.updatedAt,
    catalogPath: v2CatalogPath(options.gen),
    catalogEtag,
    seoSummaryPath: v2SeoSummaryPath(options.gen),
    totalOffers,
    totalHotels,
    activeSources,
    origins,
  };
}

interface StreamBuildContext {
  readonly source: HolidayV2OfferSource;
  readonly lookup: CatalogLookup;
  readonly options: HolidayV2BuildOptions;
  readonly allAcc: OriginStreamAccumulator;
  readonly pl15Acc: OriginStreamAccumulator;
  readonly activeSourcesSet: Set<HolidaySourceHost>;
  readonly seoAcc: SeoSummaryStreamAccumulator;
  readonly statsByOrigin: Map<string, OriginShardStats>;
}

function ingestBatchIntoCatalog(
  catalogAcc: ReturnType<typeof createHolidayV2CatalogAccumulator>,
  batch: readonly HolidayScoredOffer[],
  todayIso: string,
): void {
  batch
    .filter((offer) => isActiveV2Offer(offer, todayIso))
    .forEach((offer) => catalogAcc.addOffer(offer));
}

function buildCatalogFromSource(
  source: HolidayV2OfferSource,
  options: HolidayV2BuildOptions,
): { catalogJson: string; catalogEtag: string; lookup: CatalogLookup } {
  const catalogAcc = createHolidayV2CatalogAccumulator();
  for (const batch of source.iterateAllBatches()) {
    ingestBatchIntoCatalog(catalogAcc, batch, options.todayIso);
  }
  const built = catalogAcc.finalize(options.gen, options.updatedAt);
  const catalogJson = JSON.stringify(built.catalog);
  const catalogEtag = (options.computeEtag ?? computePureEtag)(catalogJson);
  const lookup: CatalogLookup = {
    hotelIndexByKey: built.hotelIndexByKey,
    hotelSlugByIndex: built.hotelSlugByIndex,
    operatorIndexByName: built.operatorIndexByName,
    originIndexByCode: built.originIndexByCode,
    totalHotels: built.catalog.hotels.length,
  };
  return { catalogJson, catalogEtag, lookup };
}

function recordSingleMonthRow(
  row: EncodedOfferRow,
  isPl15: boolean,
  originAcc: OriginStreamAccumulator,
  originSeo: SeoSliceStreamAccumulator,
  ctx: StreamBuildContext,
): void {
  addRowToOriginStream(originAcc, row);
  addRowToSeoSliceStream(originSeo, row);
  addRowToOriginStream(ctx.allAcc, row);
  if (isPl15) addRowToOriginStream(ctx.pl15Acc, row);
  ctx.activeSourcesSet.add(row.offer.sourceHost);
  addRowToSeoSummaryStream(ctx.seoAcc, row);
}

function recordMonthRowsIntoAccumulators(
  rows: readonly EncodedOfferRow[],
  isPl15: boolean,
  originAcc: OriginStreamAccumulator,
  originSeo: SeoSliceStreamAccumulator,
  ctx: StreamBuildContext,
): void {
  rows.forEach((row) => recordSingleMonthRow(row, isPl15, originAcc, originSeo, ctx));
}

function* emitSingleOriginMonthIfNonEmpty(
  airportCode: string,
  yearMonth: string,
  isPl15: boolean,
  originAcc: OriginStreamAccumulator,
  originSeo: SeoSliceStreamAccumulator,
  emittedMonths: string[],
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const rawOffers = ctx.source.loadOriginMonth(airportCode, yearMonth);
  const encodedRows = encodeOfferBatch(rawOffers, ctx.lookup, ctx.options.todayIso);
  if (encodedRows.length === 0) return;
  emittedMonths.push(yearMonth);
  recordMonthRowsIntoAccumulators(encodedRows, isPl15, originAcc, originSeo, ctx);
  const shard = buildTermsShard(
    airportCode,
    yearMonth,
    yearMonth,
    encodedRows,
    ctx.options.gen,
    false,
  );
  yield [v2SingleOriginTermsPath(airportCode, yearMonth, ctx.options.gen), JSON.stringify(shard)];
}

function* emitStreamedSingleOrigin(
  airport: HolidayAirportSpec,
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const originAcc = createOriginStreamAccumulator();
  const originSeo = createSeoSliceStreamAccumulator(3, 'default');
  const isPl15 = PL15_ORIGIN_SET.has(airport.code);
  const months = [...ctx.source.listOriginMonths(airport.code)].sort(compareAscii);
  const emittedMonths: string[] = [];

  for (const yearMonth of months) {
    yield* emitSingleOriginMonthIfNonEmpty(
      airport.code,
      yearMonth,
      isPl15,
      originAcc,
      originSeo,
      emittedMonths,
      ctx,
    );
  }

  const hotelCount = originAcc.browseByHotel.size;
  yield [
    v2BrowsePath(airport.code, ctx.options.gen),
    JSON.stringify(
      buildBrowseShardFromMap(
        airport.code,
        originAcc.browseByHotel,
        ctx.options.gen,
        ctx.options.todayIso,
        false,
      ),
    ),
  ];
  yield [
    v2CalendarPath(airport.code, ctx.options.gen),
    JSON.stringify(
      buildCalendarShardFromMap(
        airport.code,
        originAcc.calendarByDay,
        ctx.options.gen,
        ctx.options.updatedAt,
      ),
    ),
  ];
  ctx.statsByOrigin.set(airport.code, {
    offerCount: originAcc.offerCount,
    hotelCount,
    minPricePln: originAcc.minPricePln,
    termShards: emittedMonths,
  });
  if (originSeo.offerCount > 0) {
    ctx.seoAcc.byOrigin[airport.code] = finalizeSeoSliceStream(originSeo);
  }
}

function compareDecadeKeyAsc(a: HolidayV2AggregateDecadeKey, b: HolidayV2AggregateDecadeKey): number {
  const monthDiff = compareAscii(a.yearMonth, b.yearMonth);
  if (monthDiff !== 0) return monthDiff;
  return a.decade - b.decade;
}

function* emitAggregateDecadeIfNonEmpty(
  origin: HolidayV2AggregateOrigin,
  bucket: HolidayV2AggregateDecadeKey,
  pl15Only: boolean,
  termShards: string[],
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const rawOffers = ctx.source.loadAggregateDecade(bucket.yearMonth, bucket.decade, pl15Only);
  const encodedRows = encodeOfferBatch(rawOffers, ctx.lookup, ctx.options.todayIso);
  if (encodedRows.length === 0) return;
  const shardKey = formatAggregateTermShardKey(bucket.yearMonth, bucket.decade);
  termShards.push(shardKey);
  const shard = buildTermsShard(
    origin,
    shardKey,
    bucket.yearMonth,
    encodedRows,
    ctx.options.gen,
    true,
  );
  yield [
    v2AggregateTermsPath(origin, bucket.yearMonth, bucket.decade, ctx.options.gen),
    JSON.stringify(shard),
  ];
}

function* emitStreamedAggregateOrigin(
  origin: HolidayV2AggregateOrigin,
  pl15Only: boolean,
  acc: OriginStreamAccumulator,
  ctx: StreamBuildContext,
): Generator<HolidayV2ArtifactEntry> {
  const hotelCount = acc.browseByHotel.size;
  yield [
    v2BrowsePath(origin, ctx.options.gen),
    JSON.stringify(
      buildBrowseShardFromMap(origin, acc.browseByHotel, ctx.options.gen, ctx.options.todayIso, true),
    ),
  ];
  acc.browseByHotel.clear();

  yield [
    v2CalendarPath(origin, ctx.options.gen),
    JSON.stringify(
      buildCalendarShardFromMap(origin, acc.calendarByDay, ctx.options.gen, ctx.options.updatedAt),
    ),
  ];
  acc.calendarByDay.clear();

  const decades = [...ctx.source.listAggregateDecades(pl15Only)].sort(compareDecadeKeyAsc);
  const termShards: string[] = [];
  for (const bucket of decades) {
    yield* emitAggregateDecadeIfNonEmpty(origin, bucket, pl15Only, termShards, ctx);
  }

  ctx.statsByOrigin.set(origin, {
    offerCount: acc.offerCount,
    hotelCount,
    minPricePln: acc.minPricePln,
    termShards,
  });
}

export function* iterateHolidayV2ArtifactsFromSource(
  source: HolidayV2OfferSource,
  options: HolidayV2BuildOptions,
): Generator<HolidayV2ArtifactEntry> {
  const { catalogJson, catalogEtag, lookup } = buildCatalogFromSource(source, options);
  yield [v2CatalogPath(options.gen), catalogJson];

  const ctx: StreamBuildContext = {
    source,
    lookup,
    options,
    allAcc: createOriginStreamAccumulator(),
    pl15Acc: createOriginStreamAccumulator(),
    activeSourcesSet: new Set(),
    seoAcc: createSeoSummaryStreamAccumulator(),
    statsByOrigin: new Map(),
  };

  for (const airport of HOLIDAY_AIRPORTS) {
    yield* emitStreamedSingleOrigin(airport, ctx);
  }
  yield* emitStreamedAggregateOrigin('PL15', true, ctx.pl15Acc, ctx);
  yield* emitStreamedAggregateOrigin('ALL', false, ctx.allAcc, ctx);

  const activeSources = orderedActiveSources(ctx.activeSourcesSet);
  const seoSummary = finalizeSeoSummaryStream(
    ctx.seoAcc,
    ctx.allAcc.offerCount,
    lookup.totalHotels,
    activeSources,
    options,
  );
  yield [v2SeoSummaryPath(options.gen), JSON.stringify(seoSummary)];

  const manifest = buildManifest(
    ctx.statsByOrigin,
    ctx.allAcc.offerCount,
    lookup.totalHotels,
    activeSources,
    catalogEtag,
    options,
  );
  yield ['manifest.json', JSON.stringify(manifest)];
}

function pushGroupedOffer(
  map: Map<string, HolidayScoredOffer[]>,
  key: string,
  offer: HolidayScoredOffer,
): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(offer);
    return;
  }
  map.set(key, [offer]);
}

function registerMemorySourceOffer(
  offer: HolidayScoredOffer,
  byOriginMonth: Map<string, Map<string, HolidayScoredOffer[]>>,
  allDecades: Map<string, HolidayScoredOffer[]>,
  pl15Decades: Map<string, HolidayScoredOffer[]>,
): void {
  const yearMonth = offer.departureDate.slice(0, 7);
  const day = Number(offer.departureDate.slice(8, 10));
  const decade = decadeBucketForDay(day);
  const decadeKey = formatAggregateTermShardKey(yearMonth, decade);

  let originMap = byOriginMonth.get(offer.originIata);
  if (!originMap) {
    originMap = new Map();
    byOriginMonth.set(offer.originIata, originMap);
  }
  pushGroupedOffer(originMap, yearMonth, offer);
  pushGroupedOffer(allDecades, decadeKey, offer);
  if (PL15_ORIGIN_SET.has(offer.originIata)) {
    pushGroupedOffer(pl15Decades, decadeKey, offer);
  }
}

function parseAggregateDecadeKey(key: string): HolidayV2AggregateDecadeKey {
  return {
    yearMonth: key.slice(0, 7),
    decade: Number(key.slice(-1)) as HolidayV2DecadeBucket,
  };
}

function createInMemoryOfferSource(
  offers: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayV2OfferSource {
  const activeOffers = offers.filter((offer) => isActiveV2Offer(offer, todayIso));
  const byOriginMonth = new Map<string, Map<string, HolidayScoredOffer[]>>();
  const allDecades = new Map<string, HolidayScoredOffer[]>();
  const pl15Decades = new Map<string, HolidayScoredOffer[]>();

  for (const offer of activeOffers) {
    registerMemorySourceOffer(offer, byOriginMonth, allDecades, pl15Decades);
  }

  return {
    iterateAllBatches: () => (activeOffers.length > 0 ? [activeOffers] : []),
    listOriginMonths: (origin) => [...(byOriginMonth.get(origin)?.keys() ?? [])].sort(compareAscii),
    loadOriginMonth: (origin, yearMonth) => byOriginMonth.get(origin)?.get(yearMonth) ?? [],
    listAggregateDecades: (pl15Only) =>
      [...(pl15Only ? pl15Decades : allDecades).keys()]
        .sort(compareAscii)
        .map(parseAggregateDecadeKey),
    loadAggregateDecade: (yearMonth, decade, pl15Only) =>
      (pl15Only ? pl15Decades : allDecades).get(formatAggregateTermShardKey(yearMonth, decade)) ??
      [],
  };
}

export function* iterateHolidayV2Artifacts(
  offers: readonly HolidayScoredOffer[],
  options: HolidayV2BuildOptions,
): Generator<HolidayV2ArtifactEntry> {
  const source = createInMemoryOfferSource(offers, options.todayIso);
  yield* iterateHolidayV2ArtifactsFromSource(source, options);
}

export function collectHolidayV2Artifacts(
  offers: readonly HolidayScoredOffer[],
  options: HolidayV2BuildOptions,
): Map<string, string> {
  const artifacts = new Map<string, string>();
  for (const [objectPath, jsonString] of iterateHolidayV2Artifacts(offers, options)) {
    artifacts.set(objectPath, jsonString);
  }
  return artifacts;
}
