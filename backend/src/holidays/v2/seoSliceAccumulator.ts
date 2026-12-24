import {
  BOARD_GROUP_ORDER,
  compareAscii,
  slugifyHolidayLabel,
  stripDiacriticsLower,
  type BoardGroup,
  type HolidayOfferWire,
  type HolidayV2SeoBoardStat,
  type HolidayV2SeoCountryStat,
  type HolidayV2SeoMonthStat,
  type HolidayV2SeoSliceSummary,
} from '../../config/holidays';
import { HOLIDAY_SIGNAL_LOWEST_30D, TG_FAMILY } from '../../config/holidaySignals';
import { toWireOffer } from '../scoring';
import type { HolidayScoredOffer } from '../types';
import { recordDayStat, type MutableDayStat } from './browseShardBuilder';
import type { EncodedV2OfferRow } from './rowEncoder';

export const SEO_TOP_OFFERS_LIMIT = 20;

export type SeoRankingMode = 'default' | 'family' | 'deals';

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

interface MutableBoardStat {
  count: number;
  minPrice: number;
}

interface MutableThemeCountryStat {
  countryName: string;
  offerCount: number;
  hotels: Set<number>;
  minPricePln: number;
  maxPricePln: number;
  allInclusiveMinPricePln: number | null;
}

export interface SeoSliceStreamAccumulator {
  readonly topLimit: number;
  readonly maxPerCountry: number;
  readonly rankingMode: SeoRankingMode;
  offerCount: number;
  verifiedDropCount: number;
  hotels: Set<number>;
  minPricePln: number | null;
  maxPricePln: number | null;
  allInclusiveMinPricePln: number | null;
  topRating: number | null;
  months: Map<string, MutableDayStat>;
  boards: Map<BoardGroup, MutableBoardStat>;
  byCountry: Map<string, MutableThemeCountryStat> | null;
  globalTop: SeoTopCandidate[];
  perCountryTop: Map<string, SeoTopCandidate[]>;
}

export function offerArbitrageSaving(offer: HolidayScoredOffer): number {
  if (offer.operatorCount < 2 || offer.maxOperatorPricePln === null) return 0;
  return Math.max(0, offer.maxOperatorPricePln - offer.pricePln);
}

function isVerifiedSeoDrop(offer: HolidayScoredOffer): boolean {
  return (
    offer.discountPercent !== null &&
    offer.discountPercent >= 10 &&
    offer.previousPricePln !== null &&
    offer.discountSource !== null
  );
}

function dealStrength(offer: HolidayScoredOffer): number {
  if (offer.discountPercent !== null) return offer.discountPercent;
  const saving = offerArbitrageSaving(offer);
  if (saving > 0 && offer.maxOperatorPricePln) {
    return Math.round((saving / offer.maxOperatorPricePln) * 100);
  }
  return (offer.flagsMask & HOLIDAY_SIGNAL_LOWEST_30D) !== 0 ? 9 : 0;
}

function buildSeoRankKey(row: EncodedV2OfferRow, mode: SeoRankingMode): SeoRankKey {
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
  row: EncodedV2OfferRow,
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
  row: EncodedV2OfferRow,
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

function recordBoardStat(
  boards: Map<BoardGroup, MutableBoardStat>,
  board: BoardGroup,
  pricePln: number,
): void {
  const existing = boards.get(board);
  if (!existing) {
    boards.set(board, { count: 1, minPrice: pricePln });
    return;
  }
  existing.count += 1;
  if (pricePln < existing.minPrice) existing.minPrice = pricePln;
}

function recordThemeCountryStat(
  map: Map<string, MutableThemeCountryStat>,
  row: EncodedV2OfferRow,
  isAi: boolean,
): void {
  const slug = slugifyHolidayLabel(row.offer.country);
  if (!slug) return;
  const existing = map.get(slug);
  if (!existing) {
    map.set(slug, {
      countryName: row.offer.country.trim(),
      offerCount: 1,
      hotels: new Set([row.hotelIdx]),
      minPricePln: row.pricePln,
      maxPricePln: row.pricePln,
      allInclusiveMinPricePln: isAi ? row.pricePln : null,
    });
    return;
  }
  existing.offerCount += 1;
  existing.hotels.add(row.hotelIdx);
  if (row.pricePln < existing.minPricePln) existing.minPricePln = row.pricePln;
  if (row.pricePln > existing.maxPricePln) existing.maxPricePln = row.pricePln;
  if (
    isAi &&
    (existing.allInclusiveMinPricePln === null || row.pricePln < existing.allInclusiveMinPricePln)
  ) {
    existing.allInclusiveMinPricePln = row.pricePln;
  }
}

export function createSeoSliceStreamAccumulator(
  maxPerCountry: number,
  rankingMode: SeoRankingMode,
  topLimit = SEO_TOP_OFFERS_LIMIT,
  trackCountries = false,
): SeoSliceStreamAccumulator {
  return {
    topLimit,
    maxPerCountry,
    rankingMode,
    offerCount: 0,
    verifiedDropCount: 0,
    hotels: new Set<number>(),
    minPricePln: null,
    maxPricePln: null,
    allInclusiveMinPricePln: null,
    topRating: null,
    months: new Map<string, MutableDayStat>(),
    boards: new Map<BoardGroup, MutableBoardStat>(),
    byCountry: trackCountries ? new Map<string, MutableThemeCountryStat>() : null,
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

export function addRowToSeoSliceStream(
  acc: SeoSliceStreamAccumulator,
  row: EncodedV2OfferRow,
): void {
  acc.offerCount += 1;
  if (isVerifiedSeoDrop(row.offer)) acc.verifiedDropCount += 1;
  acc.hotels.add(row.hotelIdx);
  if (acc.minPricePln === null || row.pricePln < acc.minPricePln) acc.minPricePln = row.pricePln;
  if (acc.maxPricePln === null || row.pricePln > acc.maxPricePln) acc.maxPricePln = row.pricePln;
  const isAi = row.offer.boardGroup === 'all_inclusive';
  if (isAi && (acc.allInclusiveMinPricePln === null || row.pricePln < acc.allInclusiveMinPricePln)) {
    acc.allInclusiveMinPricePln = row.pricePln;
  }
  updateStreamSeoRating(acc, row.offer.rating5);
  recordDayStat(acc.months, row.yearMonth, row.pricePln, isAi);
  recordBoardStat(acc.boards, row.offer.boardGroup, row.pricePln);
  if (acc.byCountry) recordThemeCountryStat(acc.byCountry, row, isAi);

  const countryKey = stripDiacriticsLower(row.offer.country);
  const rank = buildSeoRankKey(row, acc.rankingMode);
  const lazyWire: { value: HolidayOfferWire | null } = { value: null };
  insertIntoBoundedTop(acc.globalTop, acc.topLimit, row, countryKey, rank, lazyWire);
  if (acc.maxPerCountry < acc.topLimit) {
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
      acc.topLimit,
      acc.maxPerCountry,
      seenHotels,
      countryCounts,
      picked,
    ),
  );
  if (picked.length < acc.topLimit && acc.maxPerCountry < acc.topLimit) {
    sorted.forEach((candidate) =>
      tryPickTopCandidate(
        candidate,
        acc.topLimit,
        acc.topLimit,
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

function finalizeSeoBoardStats(
  boards: ReadonlyMap<BoardGroup, MutableBoardStat>,
): HolidayV2SeoBoardStat[] {
  return BOARD_GROUP_ORDER.map((board) => {
    const stat = boards.get(board);
    return stat ? { board, offerCount: stat.count, minPricePln: stat.minPrice } : null;
  }).filter((item): item is HolidayV2SeoBoardStat => item !== null);
}

function finalizeThemeCountryStats(
  map: ReadonlyMap<string, MutableThemeCountryStat>,
): Record<string, HolidayV2SeoCountryStat> {
  const out: Record<string, HolidayV2SeoCountryStat> = {};
  const slugs = [...map.keys()].sort(compareAscii);
  for (const slug of slugs) {
    const stat = map.get(slug)!;
    out[slug] = {
      countryName: stat.countryName,
      offerCount: stat.offerCount,
      hotelCount: stat.hotels.size,
      minPricePln: stat.minPricePln,
      maxPricePln: stat.maxPricePln,
      allInclusiveMinPricePln: stat.allInclusiveMinPricePln,
    };
  }
  return out;
}

export function finalizeSeoSliceStream(acc: SeoSliceStreamAccumulator): HolidayV2SeoSliceSummary {
  const result: HolidayV2SeoSliceSummary = {
    offerCount: acc.offerCount,
    hotelCount: acc.hotels.size,
    minPricePln: acc.minPricePln,
    maxPricePln: acc.maxPricePln,
    allInclusiveMinPricePln: acc.allInclusiveMinPricePln,
    topRating: acc.topRating,
    verifiedDropCount: acc.verifiedDropCount,
    months: finalizeSeoMonthStats(acc.months),
    boards: finalizeSeoBoardStats(acc.boards),
    topOffers: finalizeBoundedTopOffers(acc),
  };
  if (acc.byCountry) {
    result.byCountry = finalizeThemeCountryStats(acc.byCountry);
  }
  return result;
}
