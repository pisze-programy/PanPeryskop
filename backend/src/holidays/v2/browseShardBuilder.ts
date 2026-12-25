import type { HolidaySourceIndex } from '../../config/holidayProviders';
import {
  compareAscii,
  type HolidayDiscountSource,
  type HolidayV2BoardIndex,
  type HolidayV2BrowseShard,
  type HolidayV2CalendarDayEntry,
  type HolidayV2CalendarShard,
} from '../../config/holidays';
import {
  HOLIDAY_SIGNAL_FIRST_MINUTE,
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_OP_PROMO,
  isVerifiedDropBadge,
  nightsBucketMaskForNights,
} from '../../config/holidaySignals';
import type { EncodedV2OfferRow } from './rowEncoder';

const BROWSE_LAST_MINUTE_MAX_DAYS = 30;
export const MAX_BROWSE_ROWS_PER_HOTEL = 8;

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

export interface BrowseBucketAccumulator {
  best: CompactBrowseRow;
  bestDiscounted: CompactBrowseRow | null;
  termCount: number;
  discountedCount: number;
}

export interface BrowseHotelAccumulator {
  buckets: Map<number, BrowseBucketAccumulator>;
  bestLastMinute: CompactBrowseRow | null;
  bestFirstMinute: CompactBrowseRow | null;
  termCount: number;
}

export interface OriginStreamAccumulator {
  offerCount: number;
  minPricePln: number | null;
  browseByHotel: Map<number, BrowseHotelAccumulator>;
  calendarByDay: Map<string, MutableDayStat>;
}

interface EmittedBrowseRow {
  row: CompactBrowseRow;
  termCount: number;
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

function resolveRowDiscountSource(flagsMask: number): HolidayDiscountSource | null {
  if ((flagsMask & HOLIDAY_SIGNAL_HIST_DROP) !== 0) return 'hist';
  if ((flagsMask & HOLIDAY_SIGNAL_OP_PROMO) !== 0) return 'op';
  return null;
}

function verifiedDiscountPercent(row: CompactBrowseRow): number {
  if (row.refPricePln <= row.pricePln) return 0;
  const source = resolveRowDiscountSource(row.flagsMask);
  if (!source) return 0;
  const diff = row.refPricePln - row.pricePln;
  const percent = Math.round((diff / row.refPricePln) * 100);
  return isVerifiedDropBadge(percent, source, diff) ? percent : 0;
}

function compareDiscountedCandidate(a: CompactBrowseRow, b: CompactBrowseRow): number {
  const pctDiff = verifiedDiscountPercent(b) - verifiedDiscountPercent(a);
  if (pctDiff !== 0) return pctDiff;
  return compareBrowseCandidateAsc(a, b);
}

function isSameBrowseRow(a: CompactBrowseRow, b: CompactBrowseRow): boolean {
  return (
    a.wireId === b.wireId &&
    a.token === b.token &&
    a.originIdx === b.originIdx &&
    a.dayOffsetFromToday === b.dayOffsetFromToday &&
    a.nights === b.nights &&
    a.pricePln === b.pricePln
  );
}

function isWithinLastMinute30d(dayOffsetFromToday: number): number {
  return dayOffsetFromToday >= 0 && dayOffsetFromToday <= BROWSE_LAST_MINUTE_MAX_DAYS ? 1 : 0;
}

function isLastMinuteRow(row: CompactBrowseRow): boolean {
  return isWithinLastMinute30d(row.dayOffsetFromToday) === 1;
}

function isFirstMinuteRow(row: CompactBrowseRow): boolean {
  return (row.flagsMask & HOLIDAY_SIGNAL_FIRST_MINUTE) !== 0;
}

function bucketKeyForCompactRow(row: Pick<CompactBrowseRow, 'boardIdx' | 'nights'>): number {
  return (row.boardIdx << 4) | nightsBucketMaskForNights(row.nights);
}

function createBrowseBucketAccumulator(candidate: CompactBrowseRow): BrowseBucketAccumulator {
  const isDiscounted = verifiedDiscountPercent(candidate) > 0;
  return {
    best: candidate,
    bestDiscounted: isDiscounted ? candidate : null,
    termCount: 1,
    discountedCount: isDiscounted ? 1 : 0,
  };
}

function updateBestDiscounted(
  bucket: BrowseBucketAccumulator,
  candidate: CompactBrowseRow,
): void {
  if (verifiedDiscountPercent(candidate) <= 0) return;
  bucket.discountedCount += 1;
  if (!bucket.bestDiscounted || compareDiscountedCandidate(candidate, bucket.bestDiscounted) < 0) {
    bucket.bestDiscounted = candidate;
  }
}

function updateBrowseBucketAccumulator(
  bucket: BrowseBucketAccumulator,
  candidate: CompactBrowseRow,
): void {
  bucket.termCount += 1;
  if (compareBrowseCandidateAsc(candidate, bucket.best) < 0) {
    bucket.best = candidate;
  }
  updateBestDiscounted(bucket, candidate);
}

function pickBetterCandidate(
  current: CompactBrowseRow | null,
  candidate: CompactBrowseRow,
): CompactBrowseRow {
  if (!current) return candidate;
  return compareBrowseCandidateAsc(candidate, current) < 0 ? candidate : current;
}

function updateHotelTripRepresentatives(
  acc: BrowseHotelAccumulator,
  candidate: CompactBrowseRow,
): void {
  if (isLastMinuteRow(candidate)) {
    acc.bestLastMinute = pickBetterCandidate(acc.bestLastMinute, candidate);
  }
  if (isFirstMinuteRow(candidate)) {
    acc.bestFirstMinute = pickBetterCandidate(acc.bestFirstMinute, candidate);
  }
}

function createBrowseHotelAccumulator(row: EncodedV2OfferRow): BrowseHotelAccumulator {
  const candidate = toCompactBrowseRow(row);
  const buckets = new Map<number, BrowseBucketAccumulator>();
  buckets.set(bucketKeyForCompactRow(candidate), createBrowseBucketAccumulator(candidate));
  const acc: BrowseHotelAccumulator = {
    buckets,
    bestLastMinute: null,
    bestFirstMinute: null,
    termCount: 1,
  };
  updateHotelTripRepresentatives(acc, candidate);
  return acc;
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
  const candidate = toCompactBrowseRow(row);
  updateHotelTripRepresentatives(current, candidate);
  const key = bucketKeyForCompactRow(candidate);
  const bucket = current.buckets.get(key);
  if (!bucket) {
    current.buckets.set(key, createBrowseBucketAccumulator(candidate));
    return;
  }
  updateBrowseBucketAccumulator(bucket, candidate);
}

function hasDistinctDiscountedRow(bucket: BrowseBucketAccumulator): boolean {
  return bucket.bestDiscounted !== null && !isSameBrowseRow(bucket.best, bucket.bestDiscounted);
}

interface HotelBrowseSelection {
  selectedRows: CompactBrowseRow[];
  extraDiscountBuckets: Set<BrowseBucketAccumulator>;
  extraRowsByBucket: Map<BrowseBucketAccumulator, CompactBrowseRow[]>;
}

function hasSameSelectedRow(
  selectedRows: readonly CompactBrowseRow[],
  target: CompactBrowseRow,
): boolean {
  return selectedRows.some((row) => isSameBrowseRow(row, target));
}

function appendBucketExtraRow(
  extraRowsByBucket: Map<BrowseBucketAccumulator, CompactBrowseRow[]>,
  bucket: BrowseBucketAccumulator,
  row: CompactBrowseRow,
): void {
  const existing = extraRowsByBucket.get(bucket);
  if (existing) {
    existing.push(row);
    return;
  }
  extraRowsByBucket.set(bucket, [row]);
}

function trySelectDiscountBucket(
  bucket: BrowseBucketAccumulator,
  selection: HotelBrowseSelection,
): void {
  if (selection.extraDiscountBuckets.has(bucket) || !hasDistinctDiscountedRow(bucket)) return;
  const candidate = bucket.bestDiscounted!;
  if (hasSameSelectedRow(selection.selectedRows, candidate)) return;
  selection.extraDiscountBuckets.add(bucket);
  selection.selectedRows.push(candidate);
}

function trySelectDiscountBucketWithinCap(
  bucket: BrowseBucketAccumulator,
  selection: HotelBrowseSelection,
): void {
  if (selection.selectedRows.length >= MAX_BROWSE_ROWS_PER_HOTEL) return;
  trySelectDiscountBucket(bucket, selection);
}

function selectPrimaryDiscountIfMissing(
  sortedDiscountBuckets: readonly BrowseBucketAccumulator[],
  selection: HotelBrowseSelection,
): void {
  if (sortedDiscountBuckets.length === 0) return;
  if (selection.selectedRows.some((row) => verifiedDiscountPercent(row) > 0)) return;
  trySelectDiscountBucket(sortedDiscountBuckets[0], selection);
}

function trySelectTripRepresentative(
  candidate: CompactBrowseRow | null,
  acc: BrowseHotelAccumulator,
  selection: HotelBrowseSelection,
): void {
  if (!candidate || selection.selectedRows.length >= MAX_BROWSE_ROWS_PER_HOTEL) return;
  if (hasSameSelectedRow(selection.selectedRows, candidate)) return;
  const bucket = acc.buckets.get(bucketKeyForCompactRow(candidate));
  if (!bucket) return;
  if (bucket.bestDiscounted && isSameBrowseRow(bucket.bestDiscounted, candidate)) {
    selection.extraDiscountBuckets.add(bucket);
    selection.selectedRows.push(candidate);
    return;
  }
  appendBucketExtraRow(selection.extraRowsByBucket, bucket, candidate);
  selection.selectedRows.push(candidate);
}

function selectMissingTripRepresentatives(
  acc: BrowseHotelAccumulator,
  selection: HotelBrowseSelection,
): void {
  if (!selection.selectedRows.some(isLastMinuteRow)) {
    trySelectTripRepresentative(acc.bestLastMinute, acc, selection);
  }
  if (!selection.selectedRows.some(isFirstMinuteRow)) {
    trySelectTripRepresentative(acc.bestFirstMinute, acc, selection);
  }
}

function selectHotelBrowseRows(
  acc: BrowseHotelAccumulator,
  buckets: readonly BrowseBucketAccumulator[],
): HotelBrowseSelection {
  const selection: HotelBrowseSelection = {
    selectedRows: buckets.map((bucket) => bucket.best),
    extraDiscountBuckets: new Set(),
    extraRowsByBucket: new Map(),
  };
  const sortedDiscountBuckets = buckets
    .filter(hasDistinctDiscountedRow)
    .sort((a, b) => compareDiscountedCandidate(a.bestDiscounted!, b.bestDiscounted!));
  selectPrimaryDiscountIfMissing(sortedDiscountBuckets, selection);
  selectMissingTripRepresentatives(acc, selection);
  sortedDiscountBuckets.forEach((bucket) => trySelectDiscountBucketWithinCap(bucket, selection));
  trySelectTripRepresentative(acc.bestLastMinute, acc, selection);
  trySelectTripRepresentative(acc.bestFirstMinute, acc, selection);
  return selection;
}

function emitBucketRows(
  bucket: BrowseBucketAccumulator,
  includeDiscounted: boolean,
  extras: readonly CompactBrowseRow[],
): EmittedBrowseRow[] {
  const extraEmitted = extras.map((row) => ({ row, termCount: 1 }));
  const remainingCount = bucket.termCount - extras.length;
  if (!includeDiscounted || !bucket.bestDiscounted) {
    return [{ row: bucket.best, termCount: remainingCount }, ...extraEmitted];
  }
  const discountedExtras = extras.filter((row) => verifiedDiscountPercent(row) > 0).length;
  const remainingDiscounted = Math.max(1, bucket.discountedCount - discountedExtras);
  const discountedTermCount =
    verifiedDiscountPercent(bucket.best) === 0
      ? Math.min(remainingCount - 1, remainingDiscounted)
      : 1;
  const bestTermCount = remainingCount - discountedTermCount;
  return [
    { row: bucket.best, termCount: bestTermCount },
    { row: bucket.bestDiscounted, termCount: discountedTermCount },
    ...extraEmitted,
  ];
}

function emitHotelBrowseRows(acc: BrowseHotelAccumulator): EmittedBrowseRow[] {
  const buckets = [...acc.buckets.values()];
  const selection = selectHotelBrowseRows(acc, buckets);
  return buckets.flatMap((bucket) =>
    emitBucketRows(
      bucket,
      selection.extraDiscountBuckets.has(bucket),
      selection.extraRowsByBucket.get(bucket) ?? [],
    ),
  );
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
  const emitted = [...byHotel.values()]
    .flatMap(emitHotelBrowseRows)
    .sort((a, b) => compareBrowseCandidateAsc(a.row, b.row));
  const hasPositiveMp = emitted.some((item) => item.row.maxOperatorPricePln > 0);
  const shard: HolidayV2BrowseShard = {
    v: 2,
    gen,
    origin,
    baseDay: todayIso,
    count: emitted.length,
    h: emitted.map((item) => item.row.hotelIdx),
    src: emitted.map((item) => item.row.srcIdx),
    d: emitted.map((item) => item.row.dayOffsetFromToday),
    ni: emitted.map((item) => item.row.nights),
    b: emitted.map((item) => item.row.boardIdx),
    op: emitted.map((item) => item.row.operatorIdx),
    z: emitted.map((item) => item.row.pricePln),
    r: emitted.map((item) => item.row.refPricePln),
    u: emitted.map((item) => item.row.token),
    fl: emitted.map((item) => item.row.flagsMask),
    oc: emitted.map((item) => item.row.operatorCount),
    sc: emitted.map((item) => item.row.scoreX10),
    tc: emitted.map((item) => item.termCount),
    bm: emitted.map((item) => 1 << item.row.boardIdx),
    fm: emitted.map((item) => item.row.flagsMask),
    nm: emitted.map((item) => nightsBucketMaskForNights(item.row.nights)),
    lm: emitted.map((item) => isWithinLastMinute30d(item.row.dayOffsetFromToday)),
  };
  if (includeOrigin) {
    shard.or = emitted.map((item) => item.row.originIdx);
  }
  if (hasPositiveMp) {
    shard.mp = emitted.map((item) => item.row.maxOperatorPricePln);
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
