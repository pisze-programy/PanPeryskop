import {
  getHolidayProvider,
  HOLIDAY_PROVIDERS,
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
import { compareByScoreDesc, toWireOffer } from '../scoring';
import type { HolidayScoredOffer } from '../types';
import {
  buildHolidayV2Catalog,
  canonicalHotelIdForOffer,
  encodeV2OfferToken,
  isEligibleV2Offer,
  toV2BoardIndex,
  type HolidayV2CatalogBuildResult,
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
}

interface OriginShardStats {
  offerCount: number;
  hotelCount: number;
  minPricePln: number | null;
  termShards: string[];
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

function encodeOfferRow(
  offer: HolidayScoredOffer,
  catalogResult: HolidayV2CatalogBuildResult,
  todayIso: string,
): EncodedOfferRow | null {
  if (!isEligibleV2Offer(offer)) return null;
  const dayOffsetFromToday = computeDaysUntilDeparture(offer.departureDate, todayIso);
  if (dayOffsetFromToday < 0) return null;
  const hotelIdx = catalogResult.hotelIndexByKey.get(canonicalHotelIdForOffer(offer));
  const originIdx = catalogResult.originIndexByCode.get(offer.originIata);
  const operatorIdx = catalogResult.operatorIndexByName.get(offer.tourOperator.trim());
  if (hotelIdx === undefined || originIdx === undefined || operatorIdx === undefined) return null;
  const hotelSlug = catalogResult.hotelSlugByIndex[hotelIdx] ?? '';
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
  };
}

function pushGrouped<T>(map: Map<string, T[]>, key: string, value: T): void {
  const existing = map.get(key);
  if (existing) {
    existing.push(value);
    return;
  }
  map.set(key, [value]);
}

function compareRowsByPriceAsc(a: EncodedOfferRow, b: EncodedOfferRow): number {
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  if (a.dayOfMonth !== b.dayOfMonth) return a.dayOfMonth - b.dayOfMonth;
  if (a.offer.nights !== b.offer.nights) return a.offer.nights - b.offer.nights;
  if (a.hotelIdx !== b.hotelIdx) return a.hotelIdx - b.hotelIdx;
  if (a.originIdx !== b.originIdx) return a.originIdx - b.originIdx;
  return compareAscii(a.token, b.token);
}

interface BestHotelEntry {
  best: EncodedOfferRow;
  termCount: number;
}

function updateBestHotelRow(byHotel: Map<number, BestHotelEntry>, row: EncodedOfferRow): void {
  const current = byHotel.get(row.hotelIdx);
  if (!current) {
    byHotel.set(row.hotelIdx, { best: row, termCount: 1 });
    return;
  }
  current.termCount += 1;
  if (compareByScoreDesc(row.offer, current.best.offer) < 0) {
    current.best = row;
  }
}

function buildBrowseShard(
  origin: string,
  rows: readonly EncodedOfferRow[],
  gen: string,
  todayIso: string,
  includeOrigin: boolean,
): HolidayV2BrowseShard {
  const byHotel = new Map<number, BestHotelEntry>();
  rows.forEach((row) => updateBestHotelRow(byHotel, row));
  const winners = [...byHotel.values()].sort((a, b) => compareByScoreDesc(a.best.offer, b.best.offer));

  const shard: HolidayV2BrowseShard = {
    v: 2,
    gen,
    origin,
    baseDay: todayIso,
    count: winners.length,
    h: winners.map((item) => item.best.hotelIdx),
    src: winners.map((item) => item.best.srcIdx),
    d: winners.map((item) => item.best.dayOffsetFromToday),
    ni: winners.map((item) => item.best.offer.nights),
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

interface MutableDayStat {
  count: number;
  minPrice: number;
  minAiPrice: number | null;
}

function recordCalendarRow(byDay: Map<string, MutableDayStat>, row: EncodedOfferRow): void {
  const day = row.offer.departureDate;
  const isAi = row.offer.boardGroup === 'all_inclusive';
  const prev = byDay.get(day);
  if (!prev) {
    byDay.set(day, {
      count: 1,
      minPrice: row.pricePln,
      minAiPrice: isAi ? row.pricePln : null,
    });
    return;
  }
  prev.count += 1;
  if (row.pricePln < prev.minPrice) prev.minPrice = row.pricePln;
  if (isAi && (prev.minAiPrice === null || row.pricePln < prev.minAiPrice)) {
    prev.minAiPrice = row.pricePln;
  }
}

function buildCalendarShard(
  origin: string,
  rows: readonly EncodedOfferRow[],
  gen: string,
  updatedAt: number,
): HolidayV2CalendarShard {
  const byDay = new Map<string, MutableDayStat>();
  rows.forEach((row) => recordCalendarRow(byDay, row));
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

function collectOriginStats(
  rows: readonly EncodedOfferRow[],
  termShards: string[],
): OriginShardStats {
  const hotels = new Set(rows.map((row) => row.hotelIdx));
  const minPricePln = rows.reduce<number | null>(
    (min, row) => (min === null || row.pricePln < min ? row.pricePln : min),
    null,
  );
  return {
    offerCount: rows.length,
    hotelCount: hotels.size,
    minPricePln,
    termShards,
  };
}

function* emitSingleOriginShards(
  origin: string,
  rows: readonly EncodedOfferRow[],
  options: HolidayV2BuildOptions,
  statsOut: Map<string, OriginShardStats>,
): Generator<HolidayV2ArtifactEntry> {
  yield [
    v2BrowsePath(origin, options.gen),
    JSON.stringify(buildBrowseShard(origin, rows, options.gen, options.todayIso, false)),
  ];
  yield [
    v2CalendarPath(origin, options.gen),
    JSON.stringify(buildCalendarShard(origin, rows, options.gen, options.updatedAt)),
  ];
  const byMonth = new Map<string, EncodedOfferRow[]>();
  rows.forEach((row) => pushGrouped(byMonth, row.yearMonth, row));
  const sortedMonths = [...byMonth.keys()].sort(compareAscii);
  for (const yearMonth of sortedMonths) {
    const monthRows = byMonth.get(yearMonth) ?? [];
    const shard = buildTermsShard(origin, yearMonth, yearMonth, monthRows, options.gen, false);
    yield [v2SingleOriginTermsPath(origin, yearMonth, options.gen), JSON.stringify(shard)];
  }
  statsOut.set(origin, collectOriginStats(rows, sortedMonths));
}

function* emitAggregateOriginShards(
  origin: HolidayV2AggregateOrigin,
  rows: readonly EncodedOfferRow[],
  options: HolidayV2BuildOptions,
  statsOut: Map<string, OriginShardStats>,
): Generator<HolidayV2ArtifactEntry> {
  yield [
    v2BrowsePath(origin, options.gen),
    JSON.stringify(buildBrowseShard(origin, rows, options.gen, options.todayIso, true)),
  ];
  yield [
    v2CalendarPath(origin, options.gen),
    JSON.stringify(buildCalendarShard(origin, rows, options.gen, options.updatedAt)),
  ];
  const byShard = new Map<string, { yearMonth: string; decade: HolidayV2DecadeBucket; rows: EncodedOfferRow[] }>();
  for (const row of rows) {
    const decade = decadeBucketForDay(row.dayOfMonth);
    const key = formatAggregateTermShardKey(row.yearMonth, decade);
    addAggregateShardRow(byShard, key, row.yearMonth, decade, row);
  }
  const sortedBuckets = [...byShard.entries()].sort((a, b) => compareAscii(a[0], b[0]));
  for (const [key, bucket] of sortedBuckets) {
    const shard = buildTermsShard(origin, key, bucket.yearMonth, bucket.rows, options.gen, true);
    yield [
      v2AggregateTermsPath(origin, bucket.yearMonth, bucket.decade, options.gen),
      JSON.stringify(shard),
    ];
  }
  statsOut.set(
    origin,
    collectOriginStats(
      rows,
      sortedBuckets.map(([key]) => key),
    ),
  );
}

function addAggregateShardRow(
  byShard: Map<string, { yearMonth: string; decade: HolidayV2DecadeBucket; rows: EncodedOfferRow[] }>,
  key: string,
  yearMonth: string,
  decade: HolidayV2DecadeBucket,
  row: EncodedOfferRow,
): void {
  const existing = byShard.get(key);
  if (existing) {
    existing.rows.push(row);
    return;
  }
  byShard.set(key, { yearMonth, decade, rows: [row] });
}

function recordMonthStat(byMonth: Map<string, MutableDayStat>, row: EncodedOfferRow): void {
  const isAi = row.offer.boardGroup === 'all_inclusive';
  const prev = byMonth.get(row.yearMonth);
  if (!prev) {
    byMonth.set(row.yearMonth, {
      count: 1,
      minPrice: row.pricePln,
      minAiPrice: isAi ? row.pricePln : null,
    });
    return;
  }
  prev.count += 1;
  if (row.pricePln < prev.minPrice) prev.minPrice = row.pricePln;
  if (isAi && (prev.minAiPrice === null || row.pricePln < prev.minAiPrice)) {
    prev.minAiPrice = row.pricePln;
  }
}

function buildSeoMonthStats(rows: readonly EncodedOfferRow[]): HolidayV2SeoMonthStat[] {
  const byMonth = new Map<string, MutableDayStat>();
  rows.forEach((row) => recordMonthStat(byMonth, row));
  return [...byMonth.entries()]
    .sort((a, b) => compareAscii(a[0], b[0]))
    .map(([yearMonth, stat]) => ({
      yearMonth,
      offerCount: stat.count,
      minPricePln: stat.minPrice,
      minAiPricePln: stat.minAiPrice,
    }));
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

function compareSeoDealRows(a: EncodedOfferRow, b: EncodedOfferRow): number {
  const strengthDiff = dealStrength(b.offer) - dealStrength(a.offer);
  if (strengthDiff !== 0) return strengthDiff;
  const savingDiff = offerArbitrageSaving(b.offer) - offerArbitrageSaving(a.offer);
  if (savingDiff !== 0) return savingDiff;
  return compareByScoreDesc(a.offer, b.offer);
}

function compareSeoFamilyRows(a: EncodedOfferRow, b: EncodedOfferRow): number {
  const aExplicit = (a.offer.tagsMask & TG_FAMILY) !== 0 ? 1 : 0;
  const bExplicit = (b.offer.tagsMask & TG_FAMILY) !== 0 ? 1 : 0;
  if (bExplicit !== aExplicit) return bExplicit - aExplicit;
  return compareByScoreDesc(a.offer, b.offer);
}

function tryPickTopRow(
  row: EncodedOfferRow,
  limit: number,
  maxPerCountry: number,
  seenHotels: Set<number>,
  countryCounts: Map<string, number>,
  picked: EncodedOfferRow[],
): void {
  if (picked.length >= limit) return;
  if (seenHotels.has(row.hotelIdx)) return;
  const countryKey = stripDiacriticsLower(row.offer.country);
  if ((countryCounts.get(countryKey) ?? 0) >= maxPerCountry) return;
  seenHotels.add(row.hotelIdx);
  countryCounts.set(countryKey, (countryCounts.get(countryKey) ?? 0) + 1);
  picked.push(row);
}

function selectSeoTopOffers(
  rows: readonly EncodedOfferRow[],
  limit: number,
  maxPerCountry: number,
  comparator: (a: EncodedOfferRow, b: EncodedOfferRow) => number,
): HolidayOfferWire[] {
  const sorted = [...rows].sort(comparator);
  const seenHotels = new Set<number>();
  const countryCounts = new Map<string, number>();
  const picked: EncodedOfferRow[] = [];
  sorted.forEach((row) => tryPickTopRow(row, limit, maxPerCountry, seenHotels, countryCounts, picked));
  if (picked.length < limit && maxPerCountry < limit) {
    sorted.forEach((row) => tryPickTopRow(row, limit, limit, seenHotels, countryCounts, picked));
  }
  return picked.map((row) => toWireOffer(row.offer));
}

function roundRating2(value: number): number {
  return Math.round(value * 100) / 100;
}

interface SeoSliceAccumulator {
  hotels: Set<number>;
  minPricePln: number | null;
  maxPricePln: number | null;
  allInclusiveMinPricePln: number | null;
  topRating: number | null;
}

function updateSeoRating(acc: SeoSliceAccumulator, rating5: number | null): void {
  if (rating5 === null || rating5 <= 0) return;
  const rounded = roundRating2(rating5);
  if (acc.topRating === null || rounded > acc.topRating) acc.topRating = rounded;
}

function accumulateSeoRow(acc: SeoSliceAccumulator, row: EncodedOfferRow): void {
  acc.hotels.add(row.hotelIdx);
  if (acc.minPricePln === null || row.pricePln < acc.minPricePln) acc.minPricePln = row.pricePln;
  if (acc.maxPricePln === null || row.pricePln > acc.maxPricePln) acc.maxPricePln = row.pricePln;
  const isAi = row.offer.boardGroup === 'all_inclusive';
  if (isAi && (acc.allInclusiveMinPricePln === null || row.pricePln < acc.allInclusiveMinPricePln)) {
    acc.allInclusiveMinPricePln = row.pricePln;
  }
  updateSeoRating(acc, row.offer.rating5);
}

function summarizeSeoSlice(
  rows: readonly EncodedOfferRow[],
  maxPerCountry = 3,
  comparator: (a: EncodedOfferRow, b: EncodedOfferRow) => number = (a, b) =>
    compareByScoreDesc(a.offer, b.offer),
): HolidayV2SeoSliceSummary {
  const acc: SeoSliceAccumulator = {
    hotels: new Set<number>(),
    minPricePln: null,
    maxPricePln: null,
    allInclusiveMinPricePln: null,
    topRating: null,
  };
  rows.forEach((row) => accumulateSeoRow(acc, row));
  return {
    offerCount: rows.length,
    hotelCount: acc.hotels.size,
    minPricePln: acc.minPricePln,
    maxPricePln: acc.maxPricePln,
    allInclusiveMinPricePln: acc.allInclusiveMinPricePln,
    topRating: acc.topRating,
    months: buildSeoMonthStats(rows),
    topOffers: selectSeoTopOffers(rows, SEO_TOP_OFFERS_LIMIT, maxPerCountry, comparator),
  };
}

function isFamilyRow(offer: HolidayScoredOffer): boolean {
  if ((offer.tagsMask & TG_FAMILY) !== 0) return true;
  if ((offer.tagsMask & TG_ROUND_TRIP) !== 0) return false;
  return offer.boardGroup === 'all_inclusive' && offer.stars >= 4;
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

function isDealOffer(offer: HolidayScoredOffer): boolean {
  if (offer.discountPercent !== null && offer.discountPercent >= 10) return true;
  if ((offer.flagsMask & (HOLIDAY_SIGNAL_LOWEST_30D | HOLIDAY_SIGNAL_HIST_DROP)) !== 0) return true;
  return offerArbitrageSaving(offer) > 0;
}

function comparatorForTheme(
  theme: SeoThemeId,
): (a: EncodedOfferRow, b: EncodedOfferRow) => number {
  if (theme === 'okazje') return compareSeoDealRows;
  if (theme === 'dla-rodzin') return compareSeoFamilyRows;
  return (a, b) => compareByScoreDesc(a.offer, b.offer);
}

function collectActiveSources(rows: readonly EncodedOfferRow[]): HolidaySourceHost[] {
  const seen = new Set<HolidaySourceHost>(rows.map((row) => row.offer.sourceHost));
  return HOLIDAY_PROVIDERS.map((provider) => provider.host).filter((host) => seen.has(host));
}

function buildSeoByOrigin(
  rowsByOrigin: ReadonlyMap<string, EncodedOfferRow[]>,
): Record<string, HolidayV2SeoSliceSummary> {
  const byOrigin: Record<string, HolidayV2SeoSliceSummary> = {};
  const activeAirports = HOLIDAY_AIRPORTS.filter(
    (airport) => (rowsByOrigin.get(airport.code)?.length ?? 0) > 0,
  );
  for (const airport of activeAirports) {
    byOrigin[airport.code] = summarizeSeoSlice(rowsByOrigin.get(airport.code) ?? []);
  }
  return byOrigin;
}

function recordCountryRow(grouped: Map<string, EncodedOfferRow[]>, row: EncodedOfferRow): void {
  const slug = slugifyCountry(row.offer.country);
  if (!slug) return;
  pushGrouped(grouped, slug, row);
}

function buildSeoByCountry(rows: readonly EncodedOfferRow[]): Record<string, HolidayV2SeoSliceSummary> {
  const grouped = new Map<string, EncodedOfferRow[]>();
  rows.forEach((row) => recordCountryRow(grouped, row));
  const byCountry: Record<string, HolidayV2SeoSliceSummary> = {};
  const sortedSlugs = [...grouped.keys()].sort(compareAscii);
  for (const slug of sortedSlugs) {
    byCountry[slug] = summarizeSeoSlice(grouped.get(slug) ?? [], SEO_TOP_OFFERS_LIMIT);
  }
  return byCountry;
}

function buildSeoByTheme(rows: readonly EncodedOfferRow[]): Record<string, HolidayV2SeoSliceSummary> {
  const byTheme: Record<string, HolidayV2SeoSliceSummary> = {};
  for (const theme of SEO_THEME_IDS) {
    const matching = rows.filter((row) => matchesSeoTheme(row, theme));
    byTheme[theme] = summarizeSeoSlice(matching, 3, comparatorForTheme(theme));
  }
  return byTheme;
}

function buildSeoSummary(
  rows: readonly EncodedOfferRow[],
  rowsByOrigin: ReadonlyMap<string, EncodedOfferRow[]>,
  totalHotels: number,
  activeSources: readonly HolidaySourceHost[],
  options: HolidayV2BuildOptions,
): HolidayV2SeoSummary {
  const byOrigin = buildSeoByOrigin(rowsByOrigin);
  return {
    v: 2,
    gen: options.gen,
    updatedAt: options.updatedAt,
    totalOffers: rows.length,
    totalHotels,
    activeOrigins: Object.keys(byOrigin).length,
    activeSources,
    overall: summarizeSeoSlice(rows),
    byOrigin,
    byCountry: buildSeoByCountry(rows),
    byTheme: buildSeoByTheme(rows),
  };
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

function isActiveV2Offer(offer: HolidayScoredOffer, todayIso: string): boolean {
  if (!isEligibleV2Offer(offer)) return false;
  return computeDaysUntilDeparture(offer.departureDate, todayIso) >= 0;
}

function encodeAndRegisterOffer(
  offer: HolidayScoredOffer,
  catalogResult: HolidayV2CatalogBuildResult,
  todayIso: string,
  rows: EncodedOfferRow[],
  rowsByOrigin: Map<string, EncodedOfferRow[]>,
  pl15Rows: EncodedOfferRow[],
): void {
  const encoded = encodeOfferRow(offer, catalogResult, todayIso);
  if (!encoded) return;
  rows.push(encoded);
  pushGrouped(rowsByOrigin, encoded.offer.originIata, encoded);
  if (PL15_ORIGIN_SET.has(encoded.offer.originIata)) pl15Rows.push(encoded);
}

export function* iterateHolidayV2Artifacts(
  offers: readonly HolidayScoredOffer[],
  options: HolidayV2BuildOptions,
): Generator<HolidayV2ArtifactEntry> {
  const activeOffers = offers.filter((offer) => isActiveV2Offer(offer, options.todayIso));
  const catalogResult = buildHolidayV2Catalog(activeOffers, options.gen, options.updatedAt);
  const catalogJson = JSON.stringify(catalogResult.catalog);
  const catalogEtag = (options.computeEtag ?? computePureEtag)(catalogJson);
  yield [v2CatalogPath(options.gen), catalogJson];

  const rows: EncodedOfferRow[] = [];
  const rowsByOrigin = new Map<string, EncodedOfferRow[]>();
  const pl15Rows: EncodedOfferRow[] = [];

  for (const offer of activeOffers) {
    encodeAndRegisterOffer(offer, catalogResult, options.todayIso, rows, rowsByOrigin, pl15Rows);
  }

  const statsByOrigin = new Map<string, OriginShardStats>();
  for (const airport of HOLIDAY_AIRPORTS) {
    const originRows = rowsByOrigin.get(airport.code) ?? [];
    yield* emitSingleOriginShards(airport.code, originRows, options, statsByOrigin);
  }
  yield* emitAggregateOriginShards('PL15', pl15Rows, options, statsByOrigin);
  yield* emitAggregateOriginShards('ALL', rows, options, statsByOrigin);

  const activeSources = collectActiveSources(rows);
  const totalHotels = catalogResult.catalog.hotels.length;
  const seoSummary = buildSeoSummary(rows, rowsByOrigin, totalHotels, activeSources, options);
  yield [v2SeoSummaryPath(options.gen), JSON.stringify(seoSummary)];

  const manifest = buildManifest(
    statsByOrigin,
    rows.length,
    totalHotels,
    activeSources,
    catalogEtag,
    options,
  );
  yield ['manifest.json', JSON.stringify(manifest)];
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
