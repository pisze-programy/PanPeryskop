import { stripDiacriticsLower } from './airports';
import { HOLIDAY_SIGNAL_MULTI_SOURCE } from './signals';
import type { HolidayRawOffer, HolidayScoredOffer, HolidaySourceHost } from './types';

// Keep hotel sub-brand tokens (aqua, park, beach, club, suites, palace, royal, blu, vista).
const SAFE_HOTEL_STOPWORDS: ReadonlySet<string> = new Set([
  'hotel',
  'resort',
  'spa',
  'and',
  'by',
]);

// Prefer direct tour operators over multi-operator aggregators on identical price.
const SOURCE_TIEBREAK_PRIORITY: Readonly<Record<HolidaySourceHost, number>> = {
  'r.pl': 0,
  'tui.pl': 1,
  'fly.pl': 2,
  'dreamtours.pl': 3,
  'wakacje.pl': 4,
  'urlop.pl': 5,
};

export function normalizeGiataCode(code: string | null | undefined): string | null {
  if (!code) return null;
  const trimmed = code.trim().toUpperCase();
  return trimmed.length > 0 ? trimmed : null;
}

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

function hotelTokensMatch(tokensA: ReadonlySet<string>, tokensB: ReadonlySet<string>): boolean {
  const jaccard = tokenJaccard(tokensA, tokensB);
  if (jaccard === 1) return tokensA.size >= 1;
  if (tokensA.size < 2 || tokensB.size < 2) return false;
  return jaccard >= 0.85;
}

function matchesTripTuple(a: HolidayScoredOffer, b: HolidayScoredOffer): boolean {
  if (a.originIata !== b.originIata) return false;
  if (a.departureDate !== b.departureDate) return false;
  if (a.nights !== b.nights) return false;
  return a.boardGroup === b.boardGroup;
}

function matchesFuzzyHotel(a: HolidayScoredOffer, b: HolidayScoredOffer): boolean {
  if (stripDiacriticsLower(a.country) !== stripDiacriticsLower(b.country)) return false;
  if (normalizeRegionCluster(a.regionCluster) !== normalizeRegionCluster(b.regionCluster)) {
    return false;
  }
  if (Math.abs(a.stars - b.stars) > 1) return false;
  return hotelTokensMatch(tokenizeHotelName(a.hotelName), tokenizeHotelName(b.hotelName));
}

export function canMergeCrossSourceHotels(
  a: HolidayScoredOffer,
  b: HolidayScoredOffer,
): boolean {
  if (a.sourceHost === b.sourceHost) return false;
  if (!matchesTripTuple(a, b)) return false;
  const giataA = normalizeGiataCode(a.giataCode);
  const giataB = normalizeGiataCode(b.giataCode);
  if (giataA && giataB) return giataA === giataB;
  return matchesFuzzyHotel(a, b);
}

function hasReliableRating(offer: Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>): boolean {
  return offer.rating5 !== null && offer.rating5 > 0 && (offer.reviewsCount ?? 0) > 0;
}

function hasAnyRating(offer: Pick<HolidayRawOffer, 'rating5'>): boolean {
  return offer.rating5 !== null && offer.rating5 > 0;
}

export function resolveAtomicRatingPair(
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

function comparePeerRatingDesc(
  a: Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>,
  b: Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>,
): number {
  const revDiff = (b.reviewsCount ?? 0) - (a.reviewsCount ?? 0);
  if (revDiff !== 0) return revDiff;
  return (b.rating5 ?? 0) - (a.rating5 ?? 0);
}

function resolveGroupRating(
  winner: Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>,
  group: readonly Pick<HolidayRawOffer, 'rating5' | 'reviewsCount'>[],
): { rating5: number | null; reviewsCount: number | null } {
  if (hasReliableRating(winner)) {
    return { rating5: winner.rating5, reviewsCount: winner.reviewsCount };
  }
  const peers = group.filter((item) => item !== winner).sort(comparePeerRatingDesc);
  return peers.reduce<{ rating5: number | null; reviewsCount: number | null }>(
    (acc, peer) => resolveAtomicRatingPair(acc, peer),
    { rating5: winner.rating5, reviewsCount: winner.reviewsCount },
  );
}

export function mergeRawOffers(existing: HolidayRawOffer, incoming: HolidayRawOffer): HolidayRawOffer {
  const winner = incoming.pricePln < existing.pricePln ? incoming : existing;
  const loser = winner === incoming ? existing : incoming;
  const rating = resolveAtomicRatingPair(winner, loser);
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: existing.tagsMask | incoming.tagsMask,
    flagsMask: existing.flagsMask | incoming.flagsMask,
    giataCode: normalizeGiataCode(winner.giataCode) ?? normalizeGiataCode(loser.giataCode),
  };
}

export function dedupStage1ExactSource(offers: readonly HolidayRawOffer[]): HolidayRawOffer[] {
  const bySourceId = new Map<string, HolidayRawOffer>();
  for (const offer of offers) {
    const key = `${offer.sourceHost}:${offer.sourceOfferId}`;
    const existing = bySourceId.get(key);
    bySourceId.set(key, existing ? mergeRawOffers(existing, offer) : offer);
  }
  return [...bySourceId.values()];
}

function multiOperatorGroupKey(offer: HolidayScoredOffer): string {
  return [
    offer.sourceHost,
    offer.hotelKey,
    offer.originIata,
    offer.departureDate,
    String(offer.nights),
    offer.boardGroup,
  ].join(':');
}

function compareOfferPrecedence(a: HolidayScoredOffer, b: HolidayScoredOffer): HolidayScoredOffer {
  if (b.pricePln < a.pricePln) return b;
  if (b.pricePln > a.pricePln) return a;
  if (b.sourceOfferId < a.sourceOfferId) return b;
  return a;
}

function pickWinnerInGroup(group: readonly HolidayScoredOffer[]): HolidayScoredOffer {
  return group.reduce((best, candidate) => compareOfferPrecedence(best, candidate));
}

function normalizedOperatorCode(code: string): string {
  return code.trim().toUpperCase();
}

function computeSameTierArbitrage(
  winner: HolidayScoredOffer,
  group: readonly HolidayScoredOffer[],
): { operatorCount: number; maxOperatorPricePln: number | null; operatorCodes: string[] } {
  const sameTier = group.filter(
    (item) => item.stars === winner.stars && item.boardGroup === winner.boardGroup,
  );
  const operators = new Set(sameTier.map((item) => normalizedOperatorCode(item.operatorCode)).filter(Boolean));
  const operatorCodes = [...operators];
  if (operators.size < 2) {
    return { operatorCount: 1, maxOperatorPricePln: null, operatorCodes };
  }
  const maxPrice = Math.max(...sameTier.map((item) => item.pricePln));
  if (maxPrice <= winner.pricePln) {
    return { operatorCount: operators.size, maxOperatorPricePln: null, operatorCodes };
  }
  return { operatorCount: operators.size, maxOperatorPricePln: maxPrice, operatorCodes };
}

function bitwiseOrTags(group: readonly HolidayScoredOffer[]): number {
  return group.reduce((mask, item) => mask | item.tagsMask, 0);
}

function bitwiseOrFlags(group: readonly HolidayScoredOffer[]): number {
  return group.reduce((mask, item) => mask | item.flagsMask, 0);
}

function resolveGroupGiata(
  winner: HolidayScoredOffer,
  group: readonly HolidayScoredOffer[],
): string | null {
  const direct = normalizeGiataCode(winner.giataCode);
  if (direct) return direct;
  const fallback = group.map((item) => normalizeGiataCode(item.giataCode)).find((code) => code !== null);
  return fallback ?? null;
}

function collapseOperatorGroup(group: readonly HolidayScoredOffer[]): HolidayScoredOffer {
  if (group.length === 1) return group[0];
  const winner = pickWinnerInGroup(group);
  const arbitrage = computeSameTierArbitrage(winner, group);
  const rating = resolveGroupRating(winner, group);
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: bitwiseOrTags(group),
    giataCode: resolveGroupGiata(winner, group),
    operatorCount: arbitrage.operatorCount,
    maxOperatorPricePln: arbitrage.maxOperatorPricePln,
    operatorCodes: arbitrage.operatorCodes,
  };
}

function pushToMapArray<T>(map: Map<string, T[]>, key: string, item: T): void {
  const list = map.get(key);
  if (list) {
    list.push(item);
    return;
  }
  map.set(key, [item]);
}

export function dedupStage2MultiOperator(
  offers: readonly HolidayScoredOffer[],
): HolidayScoredOffer[] {
  const groups = new Map<string, HolidayScoredOffer[]>();
  for (const offer of offers) {
    pushToMapArray(groups, multiOperatorGroupKey(offer), offer);
  }
  return [...groups.values()].map(collapseOperatorGroup);
}

function tripBucketKey(offer: HolidayScoredOffer): string {
  return [
    offer.originIata,
    offer.departureDate,
    String(offer.nights),
    offer.boardGroup,
  ].join('|');
}

function regionBucketKey(offer: HolidayScoredOffer): string {
  return `${stripDiacriticsLower(offer.country)}|${normalizeRegionCluster(offer.regionCluster)}`;
}

function compareCrossSourcePrecedence(
  a: HolidayScoredOffer,
  b: HolidayScoredOffer,
): HolidayScoredOffer {
  if (b.pricePln < a.pricePln) return b;
  if (b.pricePln > a.pricePln) return a;
  const prioA = SOURCE_TIEBREAK_PRIORITY[a.sourceHost];
  const prioB = SOURCE_TIEBREAK_PRIORITY[b.sourceHost];
  if (prioB < prioA) return b;
  if (prioB > prioA) return a;
  return b.sourceOfferId < a.sourceOfferId ? b : a;
}

function addItemOperatorCodes(codeSet: Set<string>, item: HolidayScoredOffer): number {
  const codes = item.operatorCodes && item.operatorCodes.length > 0
    ? item.operatorCodes
    : [item.operatorCode];
  codes.map(normalizedOperatorCode).filter(Boolean).forEach((code) => codeSet.add(code));
  if (item.operatorCodes && item.operatorCodes.length > 0) return 0;
  return Math.max(0, item.operatorCount - 1);
}

function collectClusterOperatorSpread(
  winner: HolidayScoredOffer,
  cluster: readonly HolidayScoredOffer[],
): { operatorCount: number; maxOperatorPricePln: number | null; operatorCodes: string[] } {
  const codeSet = new Set<string>();
  let uncodedExtra = 0;
  let maxPrice = winner.pricePln;
  for (const item of cluster) {
    uncodedExtra = Math.max(uncodedExtra, addItemOperatorCodes(codeSet, item));
    maxPrice = Math.max(maxPrice, item.pricePln, item.maxOperatorPricePln ?? item.pricePln);
  }
  const operatorCount = Math.min(100, Math.max(1, codeSet.size + uncodedExtra));
  const maxOperatorPricePln = operatorCount >= 2 && maxPrice > winner.pricePln ? maxPrice : null;
  return { operatorCount, maxOperatorPricePln, operatorCodes: [...codeSet] };
}

export function pickCrossSourceWinner(cluster: readonly HolidayScoredOffer[]): HolidayScoredOffer {
  if (cluster.length === 1) return cluster[0];
  const winner = cluster.reduce((best, candidate) => compareCrossSourcePrecedence(best, candidate));
  const rating = resolveGroupRating(winner, cluster);
  const spread = collectClusterOperatorSpread(winner, cluster);
  const firstSeenAt = cluster.reduce((min, item) => Math.min(min, item.firstSeenAt), winner.firstSeenAt);
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: bitwiseOrTags(cluster),
    flagsMask: bitwiseOrFlags(cluster) | HOLIDAY_SIGNAL_MULTI_SOURCE,
    firstSeenAt,
    giataCode: resolveGroupGiata(winner, cluster),
    operatorCount: spread.operatorCount,
    maxOperatorPricePln: spread.maxOperatorPricePln,
    operatorCodes: spread.operatorCodes,
  };
}

interface CrossSourceCluster {
  members: HolidayScoredOffer[];
  sources: Set<HolidaySourceHost>;
  giataCode: string | null;
  regionKeys: Set<string>;
}

interface TripClusterIndex {
  clusters: CrossSourceCluster[];
  byGiata: Map<string, CrossSourceCluster[]>;
  byRegion: Map<string, CrossSourceCluster[]>;
}

function registerClusterRegion(
  index: TripClusterIndex,
  cluster: CrossSourceCluster,
  regionKey: string,
): void {
  if (cluster.regionKeys.has(regionKey)) return;
  cluster.regionKeys.add(regionKey);
  pushToMapArray(index.byRegion, regionKey, cluster);
}

function appendToCluster(
  index: TripClusterIndex,
  cluster: CrossSourceCluster,
  offer: HolidayScoredOffer,
): void {
  cluster.members.push(offer);
  cluster.sources.add(offer.sourceHost);
  registerClusterRegion(index, cluster, regionBucketKey(offer));
}

function createCluster(
  index: TripClusterIndex,
  offer: HolidayScoredOffer,
  giataCode: string | null,
): void {
  const regionKey = regionBucketKey(offer);
  const cluster: CrossSourceCluster = {
    members: [offer],
    sources: new Set([offer.sourceHost]),
    giataCode,
    regionKeys: new Set([regionKey]),
  };
  index.clusters.push(cluster);
  if (giataCode) pushToMapArray(index.byGiata, giataCode, cluster);
  pushToMapArray(index.byRegion, regionKey, cluster);
}

function clusterGiataOffer(index: TripClusterIndex, offer: HolidayScoredOffer, giata: string): void {
  const candidates = index.byGiata.get(giata) ?? [];
  const target = candidates.find((cluster) => !cluster.sources.has(offer.sourceHost));
  if (target) {
    appendToCluster(index, target, offer);
    return;
  }
  createCluster(index, offer, giata);
}

function matchesClusterFuzzy(cluster: CrossSourceCluster, offer: HolidayScoredOffer): boolean {
  if (cluster.sources.has(offer.sourceHost)) return false;
  return cluster.members.some((member) => canMergeCrossSourceHotels(member, offer));
}

function clusterFuzzyOffer(index: TripClusterIndex, offer: HolidayScoredOffer): void {
  const candidates = index.byRegion.get(regionBucketKey(offer)) ?? [];
  const target = candidates.find((cluster) => matchesClusterFuzzy(cluster, offer));
  if (target) {
    appendToCluster(index, target, offer);
    return;
  }
  createCluster(index, offer, null);
}

function partitionGiataOffer(
  offer: HolidayScoredOffer,
  withGiata: Array<{ offer: HolidayScoredOffer; giata: string }>,
  withoutGiata: HolidayScoredOffer[],
): void {
  const giata = normalizeGiataCode(offer.giataCode);
  if (giata) {
    withGiata.push({ offer, giata });
    return;
  }
  withoutGiata.push(offer);
}

function mergeTripBucket(bucket: readonly HolidayScoredOffer[]): HolidayScoredOffer[] {
  const index: TripClusterIndex = {
    clusters: [],
    byGiata: new Map(),
    byRegion: new Map(),
  };
  const withGiata: Array<{ offer: HolidayScoredOffer; giata: string }> = [];
  const withoutGiata: HolidayScoredOffer[] = [];
  bucket.forEach((offer) => partitionGiataOffer(offer, withGiata, withoutGiata));
  withGiata.forEach(({ offer, giata }) => clusterGiataOffer(index, offer, giata));
  withoutGiata.forEach((offer) => clusterFuzzyOffer(index, offer));
  return index.clusters.map((cluster) => pickCrossSourceWinner(cluster.members));
}

export function dedupStage3CrossSource(
  offers: readonly HolidayScoredOffer[],
): HolidayScoredOffer[] {
  const buckets = new Map<string, HolidayScoredOffer[]>();
  for (const offer of offers) {
    pushToMapArray(buckets, tripBucketKey(offer), offer);
  }
  return [...buckets.values()].flatMap(mergeTripBucket);
}
