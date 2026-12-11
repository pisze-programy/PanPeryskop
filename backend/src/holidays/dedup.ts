import { stripDiacriticsLower } from './airports';
import { HOLIDAY_SIGNAL_MULTI_SOURCE, TG_ROUND_TRIP } from './signals';
import type { HolidayRawOffer, HolidayScoredOffer } from './types';

// Keep hotel sub-brand tokens (aqua, park, beach, club, suites, palace, royal, blu, vista).
const SAFE_HOTEL_STOPWORDS: ReadonlySet<string> = new Set([
  'hotel',
  'resort',
  'spa',
  'and',
  'by',
]);

export function normalizeRegionCluster(value: string): string {
  return stripDiacriticsLower(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenizeHotelName(hotelName: string): Set<string> {
  const cleaned = stripDiacriticsLower(hotelName)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const tokens = cleaned
    .split(/\s+/)
    .filter((token) => token.length > 0 && !SAFE_HOTEL_STOPWORDS.has(token));
  return new Set(tokens);
}

export function tokenJaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const shared = [...a].filter((token) => b.has(token)).length;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

export function canMergeCrossSourceHotels(
  a: HolidayScoredOffer,
  b: HolidayScoredOffer,
): boolean {
  if (a.sourceHost === b.sourceHost) return false;
  if (a.originIata !== b.originIata) return false;
  if (a.departureDate !== b.departureDate) return false;
  if (a.nights !== b.nights) return false;
  if (a.boardGroup !== b.boardGroup) return false;
  if (stripDiacriticsLower(a.country) !== stripDiacriticsLower(b.country)) return false;
  if (normalizeRegionCluster(a.regionCluster) !== normalizeRegionCluster(b.regionCluster)) {
    return false;
  }
  if (Math.abs(a.stars - b.stars) > 1) return false;
  return hotelTokensMatch(tokenizeHotelName(a.hotelName), tokenizeHotelName(b.hotelName));
}

function hotelTokensMatch(tokensA: ReadonlySet<string>, tokensB: ReadonlySet<string>): boolean {
  const jaccard = tokenJaccard(tokensA, tokensB);
  if (jaccard === 1) return tokensA.size >= 1;
  if (tokensA.size < 2 || tokensB.size < 2) return false;
  return jaccard >= 0.85;
}

function hasReliableRating(offer: Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>): boolean {
  return offer.rating5 !== null && offer.rating5 > 0 && (offer.reviewsCount ?? 0) > 0;
}

function hasAnyRating(offer: Pick<HolidayRawOffer, 'rating5'>): boolean {
  return offer.rating5 !== null && offer.rating5 > 0;
}

function resolveAtomicRatingPair(
  winner: Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>,
  loser: Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>,
): { rating5: number | null; reviewsCount: number | null } {
  if (hasReliableRating(winner)) {
    return { rating5: winner.rating5, reviewsCount: winner.reviewsCount };
  }
  if (hasReliableRating(loser)) {
    return { rating5: loser.rating5, reviewsCount: loser.reviewsCount };
  }
  if (hasAnyRating(winner)) {
    return { rating5: winner.rating5, reviewsCount: winner.reviewsCount };
  }
  if (hasAnyRating(loser)) {
    return { rating5: loser.rating5, reviewsCount: loser.reviewsCount };
  }
  return { rating5: null, reviewsCount: null };
}

function pickCheaperRaw(existing: HolidayRawOffer, incoming: HolidayRawOffer): HolidayRawOffer {
  const winner = incoming.pricePln < existing.pricePln ? incoming : existing;
  const loser = winner === incoming ? existing : incoming;
  const rating = resolveAtomicRatingPair(winner, loser);
  const mergedTags = existing.tagsMask | incoming.tagsMask;
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: mergedTags,
  };
}

export function dedupStage1ExactSource(offers: readonly HolidayRawOffer[]): HolidayRawOffer[] {
  const bySourceId = new Map<string, HolidayRawOffer>();
  for (const offer of offers) {
    const key = `${offer.sourceHost}:${offer.sourceOfferId}`;
    const existing = bySourceId.get(key);
    bySourceId.set(key, existing ? pickCheaperRaw(existing, offer) : offer);
  }
  return [...bySourceId.values()];
}

function multiOperatorGroupKey(offer: HolidayScoredOffer): string {
  return [
    offer.hotelKey,
    offer.originIata,
    offer.departureDate,
    String(offer.nights),
    offer.boardGroup,
  ].join(':');
}

function pickWinnerInGroup(group: readonly HolidayScoredOffer[]): HolidayScoredOffer {
  let winner = group[0];
  for (let i = 1; i < group.length; i++) {
    winner = compareOfferPrecedence(winner, group[i]);
  }
  return winner;
}

function compareOfferPrecedence(a: HolidayScoredOffer, b: HolidayScoredOffer): HolidayScoredOffer {
  if (b.pricePln < a.pricePln) return b;
  if (b.pricePln > a.pricePln) return a;
  if (b.sourceOfferId < a.sourceOfferId) return b;
  return a;
}

function computeSameTierArbitrage(
  winner: HolidayScoredOffer,
  group: readonly HolidayScoredOffer[],
): { operatorCount: number; maxOperatorPricePln: number | null } {
  const sameTier = group.filter(
    (item) => item.stars === winner.stars && item.boardGroup === winner.boardGroup,
  );
  const operators = new Set(sameTier.map((item) => item.operatorCode));
  if (operators.size < 2) return { operatorCount: 1, maxOperatorPricePln: null };
  const maxPrice = Math.max(...sameTier.map((item) => item.pricePln));
  if (maxPrice <= winner.pricePln) return { operatorCount: operators.size, maxOperatorPricePln: null };
  return { operatorCount: operators.size, maxOperatorPricePln: maxPrice };
}

function collapseOperatorGroup(group: readonly HolidayScoredOffer[]): HolidayScoredOffer {
  if (group.length === 1) return group[0];
  const winner = pickWinnerInGroup(group);
  const arbitrage = computeSameTierArbitrage(winner, group);
  const hasRoundTrip = group.some((item) => (item.tagsMask & TG_ROUND_TRIP) !== 0);
  const tagsMask = hasRoundTrip ? winner.tagsMask | TG_ROUND_TRIP : winner.tagsMask;
  return {
    ...winner,
    tagsMask,
    operatorCount: arbitrage.operatorCount,
    maxOperatorPricePln: arbitrage.maxOperatorPricePln,
  };
}

export function dedupStage2MultiOperator(
  offers: readonly HolidayScoredOffer[],
): HolidayScoredOffer[] {
  const wakacjeGroups = new Map<string, HolidayScoredOffer[]>();
  const passthrough: HolidayScoredOffer[] = [];
  for (const offer of offers) {
    assignStage2Bucket(offer, wakacjeGroups, passthrough);
  }
  const collapsed = [...wakacjeGroups.values()].map(collapseOperatorGroup);
  return [...collapsed, ...passthrough];
}

function assignStage2Bucket(
  offer: HolidayScoredOffer,
  wakacjeGroups: Map<string, HolidayScoredOffer[]>,
  passthrough: HolidayScoredOffer[],
): void {
  if (offer.sourceHost !== 'wakacje.pl') {
    passthrough.push(offer);
    return;
  }
  const key = multiOperatorGroupKey(offer);
  const list = wakacjeGroups.get(key) ?? [];
  list.push(offer);
  wakacjeGroups.set(key, list);
}

function crossSourceBucketKey(offer: HolidayScoredOffer): string {
  return [
    offer.originIata,
    offer.departureDate,
    String(offer.nights),
    offer.boardGroup,
    stripDiacriticsLower(offer.country),
    normalizeRegionCluster(offer.regionCluster),
  ].join('|');
}

function pickCrossSourceWinner(
  wk: HolidayScoredOffer,
  tui: HolidayScoredOffer,
): HolidayScoredOffer {
  const winner = tui.pricePln <= wk.pricePln ? tui : wk;
  const loser = winner === tui ? wk : tui;
  const rating = resolveAtomicRatingPair(winner, loser);
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: winner.tagsMask | loser.tagsMask,
    flagsMask: winner.flagsMask | loser.flagsMask | HOLIDAY_SIGNAL_MULTI_SOURCE,
    firstSeenAt: Math.min(winner.firstSeenAt, loser.firstSeenAt),
  };
}

function mergeCrossSourceBucket(bucket: readonly HolidayScoredOffer[]): HolidayScoredOffer[] {
  const wakacje = bucket.filter((offer) => offer.sourceHost === 'wakacje.pl');
  const tui = bucket.filter((offer) => offer.sourceHost === 'tui.pl');
  if (wakacje.length === 0 || tui.length === 0) return [...bucket];
  const matchedTui = new Set<number>();
  const matched = wakacje.map((wkOffer) => matchOrKeepWakacje(wkOffer, tui, matchedTui));
  const unmatchedTui = tui.filter((_, idx) => !matchedTui.has(idx));
  return [...matched, ...unmatchedTui];
}

function matchOrKeepWakacje(
  wkOffer: HolidayScoredOffer,
  tuiList: readonly HolidayScoredOffer[],
  matchedTui: Set<number>,
): HolidayScoredOffer {
  const idx = findMatchingTuiIndex(wkOffer, tuiList, matchedTui);
  if (idx < 0) return wkOffer;
  matchedTui.add(idx);
  return pickCrossSourceWinner(wkOffer, tuiList[idx]);
}

function findMatchingTuiIndex(
  wkOffer: HolidayScoredOffer,
  tuiList: readonly HolidayScoredOffer[],
  matchedTui: ReadonlySet<number>,
): number {
  return tuiList.findIndex(
    (candidate, idx) => !matchedTui.has(idx) && canMergeCrossSourceHotels(wkOffer, candidate),
  );
}

function addToCrossSourceBuckets(
  buckets: Map<string, HolidayScoredOffer[]>,
  offer: HolidayScoredOffer,
): void {
  const key = crossSourceBucketKey(offer);
  const list = buckets.get(key) ?? [];
  list.push(offer);
  buckets.set(key, list);
}

export function dedupStage3CrossSource(
  offers: readonly HolidayScoredOffer[],
): HolidayScoredOffer[] {
  const buckets = new Map<string, HolidayScoredOffer[]>();
  for (const offer of offers) {
    addToCrossSourceBuckets(buckets, offer);
  }
  return [...buckets.values()].flatMap(mergeCrossSourceBucket);
}
