import type { HolidaySourceIndex } from '../../config/holidayProviders';
import {
  compareAscii,
  type HolidayV2BoardIndex,
  type HolidayV2BrowseShard,
  type HolidayV2CalendarDayEntry,
  type HolidayV2CalendarShard,
} from '../../config/holidays';
import { nightsBucketMaskForNights } from '../../config/holidaySignals';
import type { EncodedV2OfferRow } from './rowEncoder';

const BROWSE_LAST_MINUTE_MAX_DAYS = 30;

export interface MutableDayStat {
  count: number;
  minPrice: number;
  minAiPrice: number | null;
}

export interface CompactBrowseRow {
  hotelIdx: number;
  originIdx: number;
  srcIdx: HolidaySourceIndex;
  dayOffsetFromToday: number;
  nights: number;
  boardIdx: HolidayV2BoardIndex;
  operatorIdx: number;
  pricePln: number;
  refPricePln: number;
  maxOperatorPricePln: number;
  token: string;
  flagsMask: number;
  operatorCount: number;
  score: number;
  scoreX10: number;
  bayesRating: number;
  wireId: string;
}

export interface BrowseHotelAccumulator {
  best: CompactBrowseRow;
  termCount: number;
  boardMask: number;
  flagsMask: number;
  nightsMask: number;
  hasLastMinute30d: number;
}

export interface OriginStreamAccumulator {
  offerCount: number;
  minPricePln: number | null;
  browseByHotel: Map<number, BrowseHotelAccumulator>;
  calendarByDay: Map<string, MutableDayStat>;
}

function toCompactBrowseRow(row: EncodedV2OfferRow): CompactBrowseRow {
  return {
    hotelIdx: row.hotelIdx,
    originIdx: row.originIdx,
    srcIdx: row.srcIdx,
    dayOffsetFromToday: row.dayOffsetFromToday,
    nights: row.nights,
    boardIdx: row.boardIdx,
    operatorIdx: row.operatorIdx,
    pricePln: row.pricePln,
    refPricePln: row.refPricePln,
    maxOperatorPricePln: row.maxOperatorPricePln,
    token: row.token,
    flagsMask: row.flagsMask,
    operatorCount: row.operatorCount,
    score: row.score,
    scoreX10: row.scoreX10,
    bayesRating: row.bayesRating,
    wireId: row.wireId,
  };
}

export function compareBrowseCandidateAsc(a: CompactBrowseRow, b: CompactBrowseRow): number {
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  if (b.score !== a.score) return b.score - a.score;
  if (a.dayOffsetFromToday !== b.dayOffsetFromToday) {
    return a.dayOffsetFromToday - b.dayOffsetFromToday;
  }
  if (b.bayesRating !== a.bayesRating) return b.bayesRating - a.bayesRating;
  return compareAscii(a.wireId, b.wireId);
}

function isWithinLastMinute30d(dayOffsetFromToday: number): number {
  return dayOffsetFromToday >= 0 && dayOffsetFromToday <= BROWSE_LAST_MINUTE_MAX_DAYS ? 1 : 0;
}

function createBrowseHotelAccumulator(row: EncodedV2OfferRow): BrowseHotelAccumulator {
  return {
    best: toCompactBrowseRow(row),
    termCount: 1,
    boardMask: 1 << row.boardIdx,
    flagsMask: row.flagsMask,
    nightsMask: nightsBucketMaskForNights(row.nights),
    hasLastMinute30d: isWithinLastMinute30d(row.dayOffsetFromToday),
  };
}

function updateBrowseHotelAccumulator(
  byHotel: Map<number, BrowseHotelAccumulator>,
  row: EncodedV2OfferRow,
): void {
  const current = byHotel.get(row.hotelIdx);
  if (!current) {
    byHotel.set(row.hotelIdx, createBrowseHotelAccumulator(row));
    return;
  }
  current.termCount += 1;
  current.boardMask |= 1 << row.boardIdx;
  current.flagsMask |= row.flagsMask;
  current.nightsMask |= nightsBucketMaskForNights(row.nights);
  current.hasLastMinute30d |= isWithinLastMinute30d(row.dayOffsetFromToday);
  const candidate = toCompactBrowseRow(row);
  if (compareBrowseCandidateAsc(candidate, current.best) < 0) {
    current.best = candidate;
  }
}

export function recordDayStat(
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

export function createOriginStreamAccumulator(): OriginStreamAccumulator {
  return {
    offerCount: 0,
    minPricePln: null,
    browseByHotel: new Map(),
    calendarByDay: new Map(),
  };
}

export function addRowToOriginStream(acc: OriginStreamAccumulator, row: EncodedV2OfferRow): void {
  acc.offerCount += 1;
  if (acc.minPricePln === null || row.pricePln < acc.minPricePln) {
    acc.minPricePln = row.pricePln;
  }
  updateBrowseHotelAccumulator(acc.browseByHotel, row);
  recordDayStat(
    acc.calendarByDay,
    row.offer.departureDate,
    row.pricePln,
    row.offer.boardGroup === 'all_inclusive',
  );
}

export function buildBrowseShardFromMap(
  origin: string,
  byHotel: ReadonlyMap<number, BrowseHotelAccumulator>,
  gen: string,
  todayIso: string,
  includeOrigin: boolean,
): HolidayV2BrowseShard {
  const winners = [...byHotel.values()].sort((a, b) => compareBrowseCandidateAsc(a.best, b.best));
  const hasPositiveMp = winners.some((item) => item.best.maxOperatorPricePln > 0);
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
    sc: winners.map((item) => item.best.scoreX10),
    tc: winners.map((item) => item.termCount),
    bm: winners.map((item) => item.boardMask),
    fm: winners.map((item) => item.flagsMask),
    nm: winners.map((item) => item.nightsMask),
    lm: winners.map((item) => item.hasLastMinute30d),
  };
  if (includeOrigin) {
    shard.or = winners.map((item) => item.best.originIdx);
  }
  if (hasPositiveMp) {
    shard.mp = winners.map((item) => item.best.maxOperatorPricePln);
  }
  return shard;
}

export function buildCalendarShardFromMap(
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
