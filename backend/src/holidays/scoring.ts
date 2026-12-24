import { holidayWireOfferId } from '../config/holidayProviders';
import { quotaForTier, stripDiacriticsLower, type HolidayQuotaTier } from './airports';
import {
  computeDaysUntilDeparture,
  HOLIDAY_SIGNAL_LAST_MINUTE,
  HOLIDAY_SIGNAL_LOWEST_30D,
  HOLIDAY_SIGNAL_MULTI_SOURCE,
  HOLIDAY_SIGNAL_NEW_OFFER,
  resolveCornerBadge,
  TG_AGENT_REVIEWED,
  TG_EXOTIC,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
} from './signals';
import type {
  HolidayDiscountSource,
  HolidayOfferWire,
  HolidayRawOffer,
  HolidayScoredOffer,
} from './types';

export const BAYES_PRIOR_MEAN = 3.8;
export const BAYES_PRIOR_WEIGHT = 50;

const NEUTRAL_RATING_PTS = 10.0;
const NEUTRAL_QUALITY_GATE = 0.55;
const NEUTRAL_PEER_VALUE_PTS = 6.0;
const MIN_PEER_BUCKET_SIZE = 8;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function normalizedReviewCount(reviewsCount: number | null): number {
  if (reviewsCount === null || !Number.isFinite(reviewsCount) || reviewsCount <= 0) return 0;
  return reviewsCount;
}

export function bayesianRating(
  rating5: number | null,
  reviewsCount: number | null,
): number | null {
  if (rating5 === null || !Number.isFinite(rating5) || rating5 <= 0) return null;
  const n = normalizedReviewCount(reviewsCount);
  return (n * rating5 + BAYES_PRIOR_WEIGHT * BAYES_PRIOR_MEAN) / (n + BAYES_PRIOR_WEIGHT);
}

export function qualityGateFor(bayes: number | null): number {
  if (bayes === null) return NEUTRAL_QUALITY_GATE;
  return clamp((bayes - 3.0) / 1.2, 0.25, 1);
}

function medianOf(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (sorted.length % 2 === 1) return sorted[mid];
  return (sorted[mid - 1] + sorted[mid]) / 2;
}

function starsBucket(stars: number): string {
  if (stars >= 5) return '5';
  if (stars === 4) return '4';
  return '1-3';
}

export type PeerMedianOfferInput = Pick<
  HolidayRawOffer,
  'country' | 'departureDate' | 'boardGroup' | 'stars' | 'pricePln' | 'nights'
>;

export interface PeerMedianIndex {
  strict: Map<string, number>;
  fallback: Map<string, number>;
  board: Map<string, number>;
}

export interface PeerMedianAccumulator {
  addOffer(offer: PeerMedianOfferInput): void;
  addBatch(offers: readonly PeerMedianOfferInput[]): void;
  finalize(): PeerMedianIndex;
}

interface StrictPeerBucket {
  fallbackKey: string;
  boardGroup: string;
  values: number[];
}

function peerBucketKey(offer: PeerMedianOfferInput): string {
  return [
    stripDiacriticsLower(offer.country),
    offer.departureDate.slice(0, 7),
    offer.boardGroup,
    starsBucket(offer.stars),
  ].join('|');
}

function peerFallbackKey(offer: PeerMedianOfferInput): string {
  return `${stripDiacriticsLower(offer.country)}|${offer.boardGroup}`;
}

function addStrictBucketValue(
  buckets: Map<string, StrictPeerBucket>,
  offer: PeerMedianOfferInput,
): void {
  const strictKey = peerBucketKey(offer);
  const ppn = offer.pricePln / Math.max(1, offer.nights);
  const existing = buckets.get(strictKey);
  if (existing) {
    existing.values.push(ppn);
    return;
  }
  buckets.set(strictKey, {
    fallbackKey: peerFallbackKey(offer),
    boardGroup: offer.boardGroup,
    values: [ppn],
  });
}

function pushGroupedBucket(
  grouped: Map<string, StrictPeerBucket[]>,
  key: string,
  bucket: StrictPeerBucket,
): void {
  const list = grouped.get(key);
  if (list) {
    list.push(bucket);
    return;
  }
  grouped.set(key, [bucket]);
}

function groupBucketsByKey(
  buckets: ReadonlyMap<string, StrictPeerBucket>,
  selectKey: (bucket: StrictPeerBucket) => string,
): Map<string, StrictPeerBucket[]> {
  const grouped = new Map<string, StrictPeerBucket[]>();
  buckets.forEach((bucket) => pushGroupedBucket(grouped, selectKey(bucket), bucket));
  return grouped;
}

function appendBucketValues(target: number[], bucket: StrictPeerBucket): void {
  for (const value of bucket.values) {
    target.push(value);
  }
}

function computeGroupMedian(
  group: readonly StrictPeerBucket[],
  minSize: number,
): number | null {
  const totalCount = group.reduce((sum, bucket) => sum + bucket.values.length, 0);
  if (totalCount < minSize) return null;
  const combined: number[] = [];
  group.forEach((bucket) => appendBucketValues(combined, bucket));
  return medianOf(combined);
}

function finalizeGroupedMedians(
  buckets: ReadonlyMap<string, StrictPeerBucket>,
  selectKey: (bucket: StrictPeerBucket) => string,
  minSize: number,
): Map<string, number> {
  const result = new Map<string, number>();
  const grouped = groupBucketsByKey(buckets, selectKey);
  grouped.forEach((group, key) => {
    const median = computeGroupMedian(group, minSize);
    if (median !== null) result.set(key, median);
  });
  return result;
}

function finalizeStrictMedians(
  buckets: ReadonlyMap<string, StrictPeerBucket>,
): Map<string, number> {
  const result = new Map<string, number>();
  buckets.forEach((bucket, key) => {
    if (bucket.values.length < MIN_PEER_BUCKET_SIZE) return;
    result.set(key, medianOf(bucket.values));
  });
  return result;
}

export function createPeerMedianAccumulator(): PeerMedianAccumulator {
  const strictBuckets = new Map<string, StrictPeerBucket>();
  const addOffer = (offer: PeerMedianOfferInput): void => {
    addStrictBucketValue(strictBuckets, offer);
  };
  const addBatch = (offers: readonly PeerMedianOfferInput[]): void => {
    offers.forEach(addOffer);
  };
  const finalize = (): PeerMedianIndex => ({
    strict: finalizeStrictMedians(strictBuckets),
    fallback: finalizeGroupedMedians(strictBuckets, (bucket) => bucket.fallbackKey, MIN_PEER_BUCKET_SIZE),
    board: finalizeGroupedMedians(strictBuckets, (bucket) => bucket.boardGroup, 1),
  });
  return { addOffer, addBatch, finalize };
}

export function buildPeerMedianIndex(offers: readonly PeerMedianOfferInput[]): PeerMedianIndex {
  const acc = createPeerMedianAccumulator();
  acc.addBatch(offers);
  return acc.finalize();
}

function lookupPeerPpn(offer: HolidayScoredOffer, index: PeerMedianIndex): number | null {
  return (
    index.strict.get(peerBucketKey(offer)) ??
    index.fallback.get(peerFallbackKey(offer)) ??
    index.board.get(offer.boardGroup) ??
    null
  );
}

export interface DealScoreInput {
  discountPercent: number | null;
  discountSource: HolidayDiscountSource | null;
  flagsMask: number;
  pricePln: number;
  operatorCount: number;
  maxOperatorPricePln: number | null;
}

function discountSourcePoints(
  discountPercent: number | null,
  discountSource: HolidayDiscountSource | null,
): number {
  if (discountPercent === null || !Number.isFinite(discountPercent) || discountPercent <= 0) return 0;
  if (discountSource === 'hist') return Math.min(14, (discountPercent / 35) * 14);
  if (discountSource === 'op') return Math.min(7, (discountPercent / 40) * 7);
  return 0;
}

function arbitragePoints(
  pricePln: number,
  operatorCount: number,
  maxOperatorPricePln: number | null,
): number {
  if (operatorCount < 2 || maxOperatorPricePln === null || maxOperatorPricePln <= pricePln) return 0;
  return Math.min(3, ((maxOperatorPricePln - pricePln) / maxOperatorPricePln) * 20);
}

export function scoreDiscountComponent(input: DealScoreInput, qualityGate = 1): number {
  const discountPts = discountSourcePoints(input.discountPercent, input.discountSource);
  const lowestBonus = (input.flagsMask & HOLIDAY_SIGNAL_LOWEST_30D) !== 0 ? 4 : 0;
  const arbBonus = arbitragePoints(input.pricePln, input.operatorCount, input.maxOperatorPricePln);
  const rawDeals = Math.min(20, discountPts + lowestBonus + arbBonus);
  const dealGate = 0.4 + 0.6 * qualityGate;
  return rawDeals * dealGate;
}

export function scorePeerValueComponent(
  pricePln: number,
  nights: number,
  peerPpn: number | null,
  qualityGate = 1,
): number {
  if (!Number.isFinite(pricePln) || pricePln <= 0) return 0;
  if (peerPpn === null || !Number.isFinite(peerPpn) || peerPpn <= 0) {
    return NEUTRAL_PEER_VALUE_PTS * qualityGate;
  }
  const safeNights = Number.isFinite(nights) && nights > 0 ? nights : 1;
  const ppn = pricePln / safeNights;
  const ratio = (peerPpn - ppn) / peerPpn;
  if (ratio < -0.15) return -clamp((-ratio - 0.15) / 0.65, 0, 1) * 8;
  return clamp((ratio + 0.15) / 0.55, 0, 1) * 24 * qualityGate;
}

export function scoreBayesianRatingComponent(
  rating5: number | null,
  reviewsCount: number | null,
): number {
  const bayes = bayesianRating(rating5, reviewsCount);
  if (bayes === null) return NEUTRAL_RATING_PTS;
  return clamp((bayes - 3.0) / 1.85, 0, 1) * 40;
}

export function scoreUrgencyComponent(daysUntilDeparture: number): number {
  if (daysUntilDeparture <= 0) return 0;
  if (daysUntilDeparture <= 14) return 6;
  if (daysUntilDeparture <= 30) return 4;
  if (daysUntilDeparture <= 60) return 2;
  return 0;
}

export function scoreTrustComponent(
  offer: HolidayScoredOffer,
  bayes: number | null,
): number {
  let pts = 0;
  if ((offer.flagsMask & HOLIDAY_SIGNAL_MULTI_SOURCE) !== 0) pts += 2;
  if (offer.stars >= 4 && bayes !== null && bayes >= 4.2) pts += 2;
  if (normalizedReviewCount(offer.reviewsCount) >= 100 && bayes !== null && bayes >= 4.3) pts += 2;
  if ((offer.tagsMask & TG_TOP_10) !== 0) pts += 2;
  if ((offer.tagsMask & TG_AGENT_REVIEWED) !== 0) pts += 1;
  if ((offer.flagsMask & HOLIDAY_SIGNAL_NEW_OFFER) !== 0) pts += 1;
  return Math.min(10, pts);
}

export function scoreHolidayOffers(
  offers: readonly HolidayScoredOffer[],
  todayIso: string,
  peerIndex?: PeerMedianIndex,
): HolidayScoredOffer[] {
  const resolvedPeerIndex = peerIndex ?? buildPeerMedianIndex(offers);
  return offers.map((offer) => scoreSingleOffer(offer, resolvedPeerIndex, todayIso));
}

function scoreSingleOffer(
  offer: HolidayScoredOffer,
  peerIndex: PeerMedianIndex,
  todayIso: string,
): HolidayScoredOffer {
  const days = computeDaysUntilDeparture(offer.departureDate, todayIso);
  const lastMinuteFlag =
    (offer.tagsMask & TG_LAST_MINUTE) !== 0 || days <= 14 ? HOLIDAY_SIGNAL_LAST_MINUTE : 0;
  const flagsMask = offer.flagsMask | lastMinuteFlag;
  const bayes = bayesianRating(offer.rating5, offer.reviewsCount);
  const qualityGate = qualityGateFor(bayes);
  const sum =
    scoreBayesianRatingComponent(offer.rating5, offer.reviewsCount) +
    scorePeerValueComponent(offer.pricePln, offer.nights, lookupPeerPpn(offer, peerIndex), qualityGate) +
    scoreDiscountComponent(
      {
        discountPercent: offer.discountPercent,
        discountSource: offer.discountSource,
        flagsMask,
        pricePln: offer.pricePln,
        operatorCount: offer.operatorCount,
        maxOperatorPricePln: offer.maxOperatorPricePln,
      },
      qualityGate,
    ) +
    scoreTrustComponent(offer, bayes) +
    scoreUrgencyComponent(days);
  const priceDiff =
    offer.previousPricePln !== null ? offer.previousPricePln - offer.pricePln : 0;
  const cornerBadge = resolveCornerBadge({
    discountPercent: offer.discountPercent,
    discountSource: offer.discountSource,
    priceDiffPln: priceDiff,
    tagsMask: offer.tagsMask,
    daysUntilDeparture: days,
  });
  return {
    ...offer,
    flagsMask,
    cornerBadge,
    score: round1(clamp(sum, 0, 100)),
  };
}

function compareStringAsc(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function compareByScoreDesc(a: HolidayScoredOffer, b: HolidayScoredOffer): number {
  if (b.score !== a.score) return b.score - a.score;
  const aBayes = bayesianRating(a.rating5, a.reviewsCount) ?? -1;
  const bBayes = bayesianRating(b.rating5, b.reviewsCount) ?? -1;
  if (bBayes !== aBayes) return bBayes - aBayes;
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  return compareStringAsc(wireOfferId(a), wireOfferId(b));
}

export function compareHighestRated(a: HolidayScoredOffer, b: HolidayScoredOffer): number {
  const aBayes = bayesianRating(a.rating5, a.reviewsCount) ?? -1;
  const bBayes = bayesianRating(b.rating5, b.reviewsCount) ?? -1;
  if (bBayes !== aBayes) return bBayes - aBayes;
  const aRev = normalizedReviewCount(a.reviewsCount);
  const bRev = normalizedReviewCount(b.reviewsCount);
  if (bRev !== aRev) return bRev - aRev;
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  if (b.score !== a.score) return b.score - a.score;
  return compareStringAsc(wireOfferId(a), wireOfferId(b));
}

export function windowIndexForOffer(
  offer: Pick<HolidayScoredOffer, 'departureDate'>,
  todayIso: string,
): number {
  const days = computeDaysUntilDeparture(offer.departureDate, todayIso);
  if (days <= 0) return -1;
  return Math.min(5, Math.floor((days - 1) / 60));
}

export interface SnapshotDiversityLimits {
  maxPerCountry?: number;
  maxPerHotelMonth?: number;
}

interface StratifiedSelectionState {
  selectedIds: Set<string>;
  selectedWireIds: Set<string>;
  countryCounts: Map<string, number>;
  hotelMonthCounts: Map<string, number>;
  selected: HolidayScoredOffer[];
  cap: number;
  limits: SnapshotDiversityLimits | undefined;
}

function hotelMonthKey(offer: HolidayScoredOffer): string {
  return `${offer.sourceHost}:${offer.hotelKey}:${offer.departureDate.slice(0, 7)}`;
}

function exceedsLimit(
  counts: ReadonlyMap<string, number>,
  key: string,
  max: number | undefined,
): boolean {
  if (max === undefined) return false;
  return (counts.get(key) ?? 0) >= max;
}

function incrementCount(counts: Map<string, number>, key: string): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function canAcceptStratifiedOffer(
  state: StratifiedSelectionState,
  offer: HolidayScoredOffer,
): boolean {
  if (state.selectedIds.has(offer.offerKey)) return false;
  if (state.selectedWireIds.has(wireOfferId(offer))) return false;
  if (!state.limits) return true;
  if (exceedsLimit(state.hotelMonthCounts, hotelMonthKey(offer), state.limits.maxPerHotelMonth)) {
    return false;
  }
  if (exceedsLimit(state.countryCounts, stripDiacriticsLower(offer.country), state.limits.maxPerCountry)) {
    return false;
  }
  return true;
}

function recordStratifiedOffer(
  state: StratifiedSelectionState,
  offer: HolidayScoredOffer,
): void {
  state.selectedIds.add(offer.offerKey);
  state.selectedWireIds.add(wireOfferId(offer));
  state.selected.push(offer);
  if (!state.limits) return;
  incrementCount(state.hotelMonthCounts, hotelMonthKey(offer));
  incrementCount(state.countryCounts, stripDiacriticsLower(offer.country));
}

function tryPickStratifiedOffer(
  state: StratifiedSelectionState,
  offer: HolidayScoredOffer,
  predicate: (offer: HolidayScoredOffer) => boolean,
  maxTotal: number,
): boolean {
  if (state.selected.length >= maxTotal) return true;
  if (!predicate(offer)) return false;
  if (!canAcceptStratifiedOffer(state, offer)) return false;
  recordStratifiedOffer(state, offer);
  return state.selected.length >= maxTotal;
}

function pickQuotaSlice(
  sorted: readonly HolidayScoredOffer[],
  state: StratifiedSelectionState,
  predicate: (offer: HolidayScoredOffer) => boolean,
  target: number,
): void {
  const maxTotal = Math.min(state.cap, state.selected.length + target);
  if (maxTotal <= state.selected.length) return;
  sorted.some((offer) => tryPickStratifiedOffer(state, offer, predicate, maxTotal));
}

export function selectStratifiedSnapshot(
  offers: readonly HolidayScoredOffer[],
  cap: number,
  fetchTier: HolidayQuotaTier,
  todayIso: string,
  limits?: SnapshotDiversityLimits,
): HolidayScoredOffer[] {
  const sorted = [...offers].sort(compareByScoreDesc);
  if (!limits && sorted.length <= cap) return sorted;
  const quota = quotaForTier(fetchTier);
  const state: StratifiedSelectionState = {
    selectedIds: new Set(),
    selectedWireIds: new Set(),
    countryCounts: new Map(),
    hotelMonthCounts: new Map(),
    selected: [],
    cap,
    limits,
  };
  for (let w = 0; w < 6; w++) {
    pickQuotaSlice(
      sorted,
      state,
      (offer) => windowIndexForOffer(offer, todayIso) === w,
      quota.perWindowMin,
    );
  }
  pickQuotaSlice(
    sorted,
    state,
    (offer) => offer.nights >= 1 && offer.nights <= 5,
    quota.nights1To5Min,
  );
  pickQuotaSlice(
    sorted,
    state,
    (offer) => offer.nights >= 9 && offer.nights <= 15,
    quota.nights9To15Min,
  );
  pickQuotaSlice(
    sorted,
    state,
    (offer) => offer.nights >= 16,
    quota.nights16PlusMin,
  );
  pickQuotaSlice(
    sorted,
    state,
    (offer) => (offer.tagsMask & TG_EXOTIC) !== 0,
    quota.exoticMin,
  );
  pickQuotaSlice(
    sorted,
    state,
    (offer) => (offer.tagsMask & TG_ROUND_TRIP) !== 0,
    quota.roundTripMin,
  );
  pickQuotaSlice(sorted, state, () => true, cap);
  return state.selected.sort(compareByScoreDesc);
}

function tryPickDiverseOffer(
  offer: HolidayScoredOffer,
  limit: number,
  maxPerHotel: number,
  maxPerCountry: number,
  hotelCounts: Map<string, number>,
  countryCounts: Map<string, number>,
  picked: HolidayScoredOffer[],
): void {
  if (picked.length >= limit) return;
  const hotelKey = `${offer.sourceHost}:${offer.hotelKey}`;
  const countryKey = stripDiacriticsLower(offer.country);
  if ((hotelCounts.get(hotelKey) ?? 0) >= maxPerHotel) return;
  if ((countryCounts.get(countryKey) ?? 0) >= maxPerCountry) return;
  hotelCounts.set(hotelKey, (hotelCounts.get(hotelKey) ?? 0) + 1);
  countryCounts.set(countryKey, (countryCounts.get(countryKey) ?? 0) + 1);
  picked.push(offer);
}

export function selectDiverse(
  offers: readonly HolidayScoredOffer[],
  limit: number,
  maxPerHotel = 1,
  maxPerCountry = 2,
): HolidayScoredOffer[] {
  const sorted = [...offers].sort(compareByScoreDesc);
  const hotelCounts = new Map<string, number>();
  const countryCounts = new Map<string, number>();
  const picked: HolidayScoredOffer[] = [];
  for (const offer of sorted) {
    tryPickDiverseOffer(offer, limit, maxPerHotel, maxPerCountry, hotelCounts, countryCounts, picked);
  }
  return picked;
}

function wireOfferId(offer: HolidayScoredOffer): string {
  return holidayWireOfferId(offer.sourceHost, offer.sourceOfferId);
}

export function toWireOffer(offer: HolidayScoredOffer): HolidayOfferWire {
  const wire: HolidayOfferWire = {
    id: wireOfferId(offer),
    h: offer.hotelName,
    c: offer.country,
    r: offer.region,
    o: offer.tourOperator,
    s: offer.stars,
    or: offer.originIata,
    d: offer.departureDate,
    n: offer.nights,
    b: offer.boardGroup,
    bd: offer.boardDesc,
    z: offer.pricePln,
    im: offer.imageUrl,
    u: offer.offerUrl,
    sh: offer.sourceHost,
    sc: offer.score,
  };
  attachOptionalWireFields(wire, offer);
  return wire;
}

function attachOptionalWireFields(wire: HolidayOfferWire, offer: HolidayScoredOffer): void {
  if (offer.rating5 !== null && offer.rating5 > 0) wire.rt = round2(offer.rating5);
  if (offer.reviewsCount !== null && offer.reviewsCount > 0) wire.rc = offer.reviewsCount;
  if (offer.flagsMask > 0) wire.fl = offer.flagsMask;
  if (offer.tagsMask > 0) wire.tg = offer.tagsMask;
  if (
    offer.discountPercent !== null &&
    offer.previousPricePln !== null &&
    offer.discountSource !== null
  ) {
    wire.dp = offer.discountPercent;
    wire.pp = offer.previousPricePln;
    wire.ds = offer.discountSource;
  }
  if (offer.cornerBadge !== null) wire.bg = offer.cornerBadge;
  if (offer.operatorCount >= 2 && offer.maxOperatorPricePln !== null) {
    wire.oc = offer.operatorCount;
    wire.mp = offer.maxOperatorPricePln;
  }
}
