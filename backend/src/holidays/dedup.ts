import { stripDiacriticsLower } from './airports';
import {
  createGiataRegistry,
  extractOfferMerlinxId,
  matchesFuzzyHotelPair,
  normalizeGiataCode,
  normalizeMerlinxId,
  normalizeRegionCluster,
  tokenJaccard,
  tokenizeHotelName,
  type FuzzyHotelDescriptor,
  type GiataLinkableOffer,
  type GiataRegistry,
  type GiataRegistryStats,
} from './giataLinker';
import {
  HOLIDAY_SIGNAL_MULTI_SOURCE,
  TG_AGENT_REVIEWED,
  TG_BEACHFRONT,
  TG_CHARTER_DIRECT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
  TG_TOP_10,
} from './signals';
import type { HolidayRawOffer, HolidayScoredOffer, HolidaySourceHost } from './types';

export {
  createGiataRegistry,
  extractOfferMerlinxId,
  matchesFuzzyHotelPair,
  normalizeGiataCode,
  normalizeMerlinxId,
  normalizeRegionCluster,
  tokenJaccard,
  tokenizeHotelName,
  type FuzzyHotelDescriptor,
  type GiataLinkableOffer,
  type GiataRegistry,
  type GiataRegistryStats,
};

export const HOTEL_LEVEL_TAGS_MASK =
  TG_TOP_10 |
  TG_CITY_BREAK |
  TG_EXOTIC |
  TG_AGENT_REVIEWED |
  TG_CHARTER_DIRECT |
  TG_FAMILY |
  TG_BEACHFRONT |
  TG_ROUND_TRIP;

// Prefer direct tour operators over multi-operator aggregators on identical price.
const SOURCE_TIEBREAK_PRIORITY: Readonly<Record<HolidaySourceHost, number>> = {
  'r.pl': 0,
  'tui.pl': 1,
  'fly.pl': 2,
  'dreamtours.pl': 3,
  'wakacje.pl': 4,
  'urlop.pl': 5,
};

function matchesTripTuple(a: HolidayScoredOffer, b: HolidayScoredOffer): boolean {
  if (a.originIata !== b.originIata) return false;
  if (a.departureDate !== b.departureDate) return false;
  if (a.nights !== b.nights) return false;
  return a.boardGroup === b.boardGroup;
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
  return matchesFuzzyHotelPair(a, b);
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

function mergeHotelLevelTags(
  winnerTagsMask: number,
  group: readonly Pick<HolidayRawOffer, 'tagsMask'>[],
): number {
  const hotelTags = group.reduce((mask, item) => mask | (item.tagsMask & HOTEL_LEVEL_TAGS_MASK), 0);
  return winnerTagsMask | hotelTags;
}

export function mergeRawOffers(existing: HolidayRawOffer, incoming: HolidayRawOffer): HolidayRawOffer {
  const winner = incoming.pricePln < existing.pricePln ? incoming : existing;
  const loser = winner === incoming ? existing : incoming;
  const rating = resolveAtomicRatingPair(winner, loser);
  const merlinxId = normalizeMerlinxId(winner.merlinxId) ?? normalizeMerlinxId(loser.merlinxId);
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: winner.tagsMask | (loser.tagsMask & HOTEL_LEVEL_TAGS_MASK),
    flagsMask: winner.flagsMask,
    giataCode: normalizeGiataCode(winner.giataCode) ?? normalizeGiataCode(loser.giataCode),
    ...(merlinxId ? { merlinxId } : {}),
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

function resolveGroupGiata(
  winner: HolidayScoredOffer,
  group: readonly HolidayScoredOffer[],
): string | null {
  const direct = normalizeGiataCode(winner.giataCode);
  if (direct) return direct;
  const fallback = group.map((item) => normalizeGiataCode(item.giataCode)).find((code) => code !== null);
  return fallback ?? null;
}

function resolveGroupMerlinx(
  winner: HolidayScoredOffer,
  group: readonly HolidayScoredOffer[],
): string | null {
  const direct = normalizeMerlinxId(winner.merlinxId);
  if (direct) return direct;
  const fallback = group.map((item) => normalizeMerlinxId(item.merlinxId)).find((id) => id !== null);
  return fallback ?? null;
}

function collapseOperatorGroup(group: readonly HolidayScoredOffer[]): HolidayScoredOffer {
  if (group.length === 1) return group[0];
  const winner = pickWinnerInGroup(group);
  const arbitrage = computeSameTierArbitrage(winner, group);
  const rating = resolveGroupRating(winner, group);
  const merlinxId = resolveGroupMerlinx(winner, group);
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: mergeHotelLevelTags(winner.tagsMask, group),
    giataCode: resolveGroupGiata(winner, group),
    ...(merlinxId ? { merlinxId } : {}),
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

function countryBucketKey(offer: HolidayScoredOffer): string {
  return stripDiacriticsLower(offer.country);
}

function regionBucketKey(offer: HolidayScoredOffer): string {
  return `${countryBucketKey(offer)}|${normalizeRegionCluster(offer.regionCluster)}`;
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

function hasMultipleSources(cluster: readonly HolidayScoredOffer[]): boolean {
  return new Set(cluster.map((item) => item.sourceHost)).size >= 2;
}

export function pickCrossSourceWinner(cluster: readonly HolidayScoredOffer[]): HolidayScoredOffer {
  if (cluster.length === 1) return cluster[0];
  const winner = cluster.reduce((best, candidate) => compareCrossSourcePrecedence(best, candidate));
  const rating = resolveGroupRating(winner, cluster);
  const spread = collectClusterOperatorSpread(winner, cluster);
  const firstSeenAt = cluster.reduce((min, item) => Math.min(min, item.firstSeenAt), winner.firstSeenAt);
  const merlinxId = resolveGroupMerlinx(winner, cluster);
  const multiSourceFlag =
    hasMultipleSources(cluster) || spread.operatorCount >= 2 ? HOLIDAY_SIGNAL_MULTI_SOURCE : 0;
  return {
    ...winner,
    rating5: rating.rating5,
    reviewsCount: rating.reviewsCount,
    tagsMask: mergeHotelLevelTags(winner.tagsMask, cluster),
    flagsMask: winner.flagsMask | multiSourceFlag,
    firstSeenAt,
    giataCode: resolveGroupGiata(winner, cluster),
    ...(merlinxId ? { merlinxId } : {}),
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
  countryKeys: Set<string>;
}

interface TripClusterIndex {
  clusters: CrossSourceCluster[];
  byGiata: Map<string, CrossSourceCluster[]>;
  byRegion: Map<string, CrossSourceCluster[]>;
  byCountry: Map<string, CrossSourceCluster[]>;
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

function registerClusterCountry(
  index: TripClusterIndex,
  cluster: CrossSourceCluster,
  countryKey: string,
): void {
  if (cluster.countryKeys.has(countryKey)) return;
  cluster.countryKeys.add(countryKey);
  pushToMapArray(index.byCountry, countryKey, cluster);
}

function appendToCluster(
  index: TripClusterIndex,
  cluster: CrossSourceCluster,
  offer: HolidayScoredOffer,
): void {
  cluster.members.push(offer);
  cluster.sources.add(offer.sourceHost);
  registerClusterRegion(index, cluster, regionBucketKey(offer));
  registerClusterCountry(index, cluster, countryBucketKey(offer));
}

function createCluster(
  index: TripClusterIndex,
  offer: HolidayScoredOffer,
  giataCode: string | null,
): void {
  const regionKey = regionBucketKey(offer);
  const countryKey = countryBucketKey(offer);
  const cluster: CrossSourceCluster = {
    members: [offer],
    sources: new Set([offer.sourceHost]),
    giataCode,
    regionKeys: new Set([regionKey]),
    countryKeys: new Set([countryKey]),
  };
  index.clusters.push(cluster);
  if (giataCode) pushToMapArray(index.byGiata, giataCode, cluster);
  pushToMapArray(index.byRegion, regionKey, cluster);
  pushToMapArray(index.byCountry, countryKey, cluster);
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

function findFuzzyClusterTarget(
  index: TripClusterIndex,
  offer: HolidayScoredOffer,
): CrossSourceCluster | undefined {
  const regional = index.byRegion.get(regionBucketKey(offer)) ?? [];
  const regionalMatch = regional.find((cluster) => matchesClusterFuzzy(cluster, offer));
  if (regionalMatch) return regionalMatch;
  const countryWide = index.byCountry.get(countryBucketKey(offer)) ?? [];
  return countryWide.find((cluster) => matchesClusterFuzzy(cluster, offer));
}

function clusterFuzzyOffer(index: TripClusterIndex, offer: HolidayScoredOffer): void {
  const target = findFuzzyClusterTarget(index, offer);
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

function linkClusterMemberGiata(
  member: HolidayScoredOffer,
  giata: string,
  registry: GiataRegistry,
): void {
  registry.linkSourceHotel(member.sourceHost, member.hotelKey, giata);
  const merlinx = extractOfferMerlinxId(member);
  if (merlinx) registry.linkMerlinx(merlinx, giata);
}

function recordClusterGiataLinks(
  cluster: readonly HolidayScoredOffer[],
  winner: HolidayScoredOffer,
  registry: GiataRegistry,
): void {
  const giata = normalizeGiataCode(winner.giataCode);
  if (!giata || cluster.length < 2) return;
  cluster.forEach((member) => linkClusterMemberGiata(member, giata, registry));
}

function finalizeCluster(
  cluster: CrossSourceCluster,
  registry: GiataRegistry,
): HolidayScoredOffer {
  const winner = pickCrossSourceWinner(cluster.members);
  recordClusterGiataLinks(cluster.members, winner, registry);
  return winner;
}

function mergeTripBucket(
  bucket: readonly HolidayScoredOffer[],
  registry: GiataRegistry,
): HolidayScoredOffer[] {
  const index: TripClusterIndex = {
    clusters: [],
    byGiata: new Map(),
    byRegion: new Map(),
    byCountry: new Map(),
  };
  const withGiata: Array<{ offer: HolidayScoredOffer; giata: string }> = [];
  const withoutGiata: HolidayScoredOffer[] = [];
  bucket.forEach((offer) => partitionGiataOffer(offer, withGiata, withoutGiata));
  withGiata.forEach(({ offer, giata }) => clusterGiataOffer(index, offer, giata));
  withoutGiata.forEach((offer) => clusterFuzzyOffer(index, offer));
  return index.clusters.map((cluster) => finalizeCluster(cluster, registry));
}

function propagateKnownHotelGiata(
  offer: HolidayScoredOffer,
  registry: GiataRegistry,
): HolidayScoredOffer {
  if (normalizeGiataCode(offer.giataCode)) return offer;
  const resolved = registry.resolveBySourceHotel(offer.sourceHost, offer.hotelKey);
  return resolved ? { ...offer, giataCode: resolved } : offer;
}

export function dedupStage3CrossSource(
  offers: readonly HolidayScoredOffer[],
  registry?: GiataRegistry,
): HolidayScoredOffer[] {
  const activeRegistry = registry ?? createGiataRegistry();
  const linked = activeRegistry.applyToOffers(offers);
  const buckets = new Map<string, HolidayScoredOffer[]>();
  for (const offer of linked) {
    pushToMapArray(buckets, tripBucketKey(offer), offer);
  }
  const merged = [...buckets.values()].flatMap((bucket) => mergeTripBucket(bucket, activeRegistry));
  return merged.map((offer) => propagateKnownHotelGiata(offer, activeRegistry));
}
