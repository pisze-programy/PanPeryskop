import { quotaForTier, stripDiacriticsLower, type HolidayFetchTier } from './airports';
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
  TG_TOP_10,
} from './signals';
import type { HolidayOfferWire, HolidayScoredOffer } from './types';

const BAYES_PRIOR_MEAN = 3.8;
const BAYES_PRIOR_WEIGHT = 40;
const NEUTRAL_RATING_PTS = 6.0;
const MIN_PEER_BUCKET_SIZE = 8;

function clamp(value: number, min: number, max: number): number {
  if (value < min) return min;
  if (value > max) return max;
  return value;
}

function round1(value: number): number {
  return Math.round(value * 10) / 10;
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

function peerBucketKey(offer: HolidayScoredOffer): string {
  return [
    stripDiacriticsLower(offer.country),
    offer.departureDate.slice(0, 7),
    offer.boardGroup,
    starsBucket(offer.stars),
  ].join('|');
}

function peerFallbackKey(offer: HolidayScoredOffer): string {
  return `${stripDiacriticsLower(offer.country)}|${offer.boardGroup}`;
}

export interface PeerMedianIndex {
  strict: Map<string, number>;
  fallback: Map<string, number>;
  board: Map<string, number>;
}

function addPpn(map: Map<string, number[]>, key: string, ppn: number): void {
  const list = map.get(key) ?? [];
  list.push(ppn);
  map.set(key, list);
}

function toMedians(map: Map<string, number[]>, minSize: number): Map<string, number> {
  const entries = [...map.entries()]
    .filter(([, values]) => values.length >= minSize)
    .map(([key, values]): [string, number] => [key, medianOf(values)]);
  return new Map(entries);
}

export function buildPeerMedianIndex(offers: readonly HolidayScoredOffer[]): PeerMedianIndex {
  const strict = new Map<string, number[]>();
  const fallback = new Map<string, number[]>();
  const board = new Map<string, number[]>();
  for (const offer of offers) {
    const ppn = offer.pricePln / Math.max(1, offer.nights);
    addPpn(strict, peerBucketKey(offer), ppn);
    addPpn(fallback, peerFallbackKey(offer), ppn);
    addPpn(board, offer.boardGroup, ppn);
  }
  return {
    strict: toMedians(strict, MIN_PEER_BUCKET_SIZE),
    fallback: toMedians(fallback, MIN_PEER_BUCKET_SIZE),
    board: toMedians(board, 1),
  };
}

function lookupPeerPpn(offer: HolidayScoredOffer, index: PeerMedianIndex): number | null {
  return (
    index.strict.get(peerBucketKey(offer)) ??
    index.fallback.get(peerFallbackKey(offer)) ??
    index.board.get(offer.boardGroup) ??
    null
  );
}

export function scoreDiscountComponent(
  discountPercent: number | null,
  flagsMask: number,
): number {
  const base = discountPercent === null ? 0 : Math.min(30, (discountPercent / 40) * 30);
  const lowestBonus = (flagsMask & HOLIDAY_SIGNAL_LOWEST_30D) !== 0 ? 5 : 0;
  return base + lowestBonus;
}

export function scorePeerValueComponent(
  pricePln: number,
  nights: number,
  peerPpn: number | null,
): number {
  if (peerPpn === null || peerPpn <= 0) return 5;
  const ppn = pricePln / Math.max(1, nights);
  const ratio = (peerPpn - ppn) / peerPpn;
  return clamp((ratio + 0.1) / 0.5, 0, 1) * 25;
}

export function scoreBayesianRatingComponent(
  rating5: number | null,
  reviewsCount: number | null,
): number {
  if (rating5 === null || rating5 <= 0) return NEUTRAL_RATING_PTS;
  const n = Math.max(0, reviewsCount ?? 0);
  const bayes = (n * rating5 + BAYES_PRIOR_WEIGHT * BAYES_PRIOR_MEAN) / (n + BAYES_PRIOR_WEIGHT);
  return clamp((bayes - 2.5) / 2.5, 0, 1) * 20;
}

export function scoreUrgencyComponent(daysUntilDeparture: number): number {
  if (daysUntilDeparture <= 0) return 0;
  if (daysUntilDeparture <= 7) return 15;
  if (daysUntilDeparture <= 14) return 11;
  if (daysUntilDeparture <= 21) return 6;
  if (daysUntilDeparture <= 35) return 3;
  return 0;
}

export function scoreTrustComponent(
  offer: HolidayScoredOffer,
  coldStartNoHist: boolean,
): number {
  let pts = 0;
  if ((offer.flagsMask & HOLIDAY_SIGNAL_MULTI_SOURCE) !== 0) pts += 2;
  if (offer.stars >= 4 && (offer.rating5 ?? 0) >= 4.0) pts += 2;
  if ((offer.flagsMask & HOLIDAY_SIGNAL_NEW_OFFER) !== 0) pts += 1;
  if (!coldStartNoHist) return Math.min(5, pts);
  if ((offer.tagsMask & TG_TOP_10) !== 0) pts += 4;
  if ((offer.tagsMask & TG_AGENT_REVIEWED) !== 0) pts += 2;
  return Math.min(8, pts);
}

export function scoreHolidayOffers(
  offers: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayScoredOffer[] {
  const peerIndex = buildPeerMedianIndex(offers);
  const coldStartNoHist = !offers.some((offer) => offer.discountSource === 'hist');
  return offers.map((offer) => scoreSingleOffer(offer, peerIndex, todayIso, coldStartNoHist));
}

function scoreSingleOffer(
  offer: HolidayScoredOffer,
  peerIndex: PeerMedianIndex,
  todayIso: string,
  coldStartNoHist: boolean,
): HolidayScoredOffer {
  const days = computeDaysUntilDeparture(offer.departureDate, todayIso);
  const lastMinuteFlag =
    (offer.tagsMask & TG_LAST_MINUTE) !== 0 || days <= 14 ? HOLIDAY_SIGNAL_LAST_MINUTE : 0;
  const flagsMask = offer.flagsMask | lastMinuteFlag;
  const sum =
    scoreDiscountComponent(offer.discountPercent, flagsMask) +
    scorePeerValueComponent(offer.pricePln, offer.nights, lookupPeerPpn(offer, peerIndex)) +
    scoreBayesianRatingComponent(offer.rating5, offer.reviewsCount) +
    scoreUrgencyComponent(days) +
    scoreTrustComponent(offer, coldStartNoHist);
  const priceDiff =
    offer.previousPricePln !== null ? offer.previousPricePln - offer.pricePln : 0;
  const cornerBadge = resolveCornerBadge({
    discountPercent: offer.discountPercent,
    discountSource: offer.discountSource,
    priceDiffPln: priceDiff,
    tagsMask: offer.tagsMask,
    daysUntilDeparture: days,
    boardGroup: offer.boardGroup,
  });
  return {
    ...offer,
    flagsMask,
    cornerBadge,
    score: round1(clamp(sum, 0, 100)),
  };
}

function compareByScoreDesc(a: HolidayScoredOffer, b: HolidayScoredOffer): number {
  if (b.score !== a.score) return b.score - a.score;
  if (a.pricePln !== b.pricePln) return a.pricePln - b.pricePln;
  return a.sourceOfferId.localeCompare(b.sourceOfferId);
}

function windowIndexForOffer(offer: HolidayScoredOffer, todayIso: string): number {
  const days = computeDaysUntilDeparture(offer.departureDate, todayIso);
  if (days < 0) return -1;
  return Math.min(5, Math.floor(days / 60));
}

function pickQuotaSlice(
  sorted: readonly HolidayScoredOffer[],
  selectedIds: Set<string>,
  selected: HolidayScoredOffer[],
  predicate: (offer: HolidayScoredOffer) => boolean,
  target: number,
  cap: number,
): void {
  const remaining = Math.min(target, cap - selected.length);
  if (remaining <= 0) return;
  const picked = sorted
    .filter((offer) => !selectedIds.has(offer.offerKey) && predicate(offer))
    .slice(0, remaining);
  for (const offer of picked) {
    selectedIds.add(offer.offerKey);
    selected.push(offer);
  }
}

export function selectStratifiedSnapshot(
  offers: readonly HolidayScoredOffer[],
  cap: number,
  fetchTier: HolidayFetchTier,
  todayIso: string,
): HolidayScoredOffer[] {
  const sorted = [...offers].sort(compareByScoreDesc);
  if (sorted.length <= cap) return sorted;
  const quota = quotaForTier(fetchTier);
  const selectedIds = new Set<string>();
  const selected: HolidayScoredOffer[] = [];
  for (let w = 0; w < 6; w++) {
    pickQuotaSlice(
      sorted,
      selectedIds,
      selected,
      (offer) => windowIndexForOffer(offer, todayIso) === w,
      quota.perWindowMin,
      cap,
    );
  }
  pickQuotaSlice(
    sorted,
    selectedIds,
    selected,
    (offer) => offer.nights >= 1 && offer.nights <= 5,
    quota.nights1To5Min,
    cap,
  );
  pickQuotaSlice(
    sorted,
    selectedIds,
    selected,
    (offer) => offer.nights >= 9 && offer.nights <= 15,
    quota.nights9To15Min,
    cap,
  );
  pickQuotaSlice(
    sorted,
    selectedIds,
    selected,
    (offer) => offer.nights >= 16,
    quota.nights16PlusMin,
    cap,
  );
  pickQuotaSlice(
    sorted,
    selectedIds,
    selected,
    (offer) => (offer.tagsMask & TG_EXOTIC) !== 0,
    quota.exoticMin,
    cap,
  );
  pickQuotaSlice(sorted, selectedIds, selected, () => true, cap, cap);
  return selected.sort(compareByScoreDesc);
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
  const prefix = offer.sourceHost === 'wakacje.pl' ? 'wk' : 'tui';
  return `${prefix}:${offer.sourceOfferId}`;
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
  if (offer.rating5 !== null && offer.rating5 > 0) wire.rt = round1(offer.rating5);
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
