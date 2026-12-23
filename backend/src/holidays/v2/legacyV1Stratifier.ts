import {
  holidayWireOfferId,
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
  type HolidaySourceHost,
} from '../../config/holidayProviders';
import {
  AIRPORT_BY_CODE,
  HOLIDAY_ALL_ORIGIN,
  KNOWN_ORIGIN_IATAS,
  type HolidayOfferWire,
} from '../../config/holidays';
import { computeDaysUntilDeparture } from '../../config/holidaySignals';
import { compareByScoreDesc, toWireOffer } from '../scoring';
import type { HolidayScoredOffer } from '../types';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// Shipped legacy v1 iOS builds validate only wakacje.pl and tui.pl offer/image hosts.
export const LEGACY_V1_ALLOWED_HOSTS: ReadonlySet<HolidaySourceHost> = new Set([
  'wakacje.pl',
  'tui.pl',
]);

export const LEGACY_V1_ALLOWED_IMAGE_HOSTS: ReadonlySet<string> = new Set([
  'i.wakacje.pl',
  'r.cdn.redgalaxy.com',
]);

export interface LegacyV1StratifyOptions {
  todayIso: string;
  snapshotCap: number;
  v1CompatibleOnly?: boolean;
  maxMonths?: number;
  maxPerHotelMonth?: number;
}

interface MonthBucketCursor {
  yearMonth: string;
  offers: HolidayScoredOffer[];
  index: number;
}

function parseHostnameSafe(rawUrl: string): string | null {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function isLegacyV1CompatibleOffer(
  offer: Pick<HolidayScoredOffer, 'sourceHost' | 'offerUrl' | 'imageUrl'>,
): boolean {
  if (!LEGACY_V1_ALLOWED_HOSTS.has(offer.sourceHost)) return false;
  if (!isAllowedHolidayOfferUrl(offer.offerUrl, offer.sourceHost)) return false;
  if (!isAllowedHolidayImageUrl(offer.imageUrl)) return false;
  const imgHost = parseHostnameSafe(offer.imageUrl);
  return imgHost !== null && LEGACY_V1_ALLOWED_IMAGE_HOSTS.has(imgHost);
}

export function snapshotCapForOrigin(originCode: string): number {
  const upper = originCode.trim().toUpperCase();
  if (upper === HOLIDAY_ALL_ORIGIN.code) return HOLIDAY_ALL_ORIGIN.snapshotCap;
  return AIRPORT_BY_CODE.get(upper)?.snapshotCap ?? 400;
}

function isEligibleLegacyOffer(
  offer: HolidayScoredOffer,
  todayIso: string,
  v1CompatibleOnly: boolean,
): boolean {
  if (!KNOWN_ORIGIN_IATAS.has(offer.originIata)) return false;
  if (!ISO_DATE_RE.test(offer.departureDate)) return false;
  if (computeDaysUntilDeparture(offer.departureDate, todayIso) < 0) return false;
  if (v1CompatibleOnly) return isLegacyV1CompatibleOffer(offer);
  return (
    isAllowedHolidayOfferUrl(offer.offerUrl, offer.sourceHost) &&
    isAllowedHolidayImageUrl(offer.imageUrl)
  );
}

function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function appendToMonthMap(
  map: Map<string, HolidayScoredOffer[]>,
  offer: HolidayScoredOffer,
): void {
  const yearMonth = offer.departureDate.slice(0, 7);
  const bucket = map.get(yearMonth);
  if (bucket) {
    bucket.push(offer);
    return;
  }
  map.set(yearMonth, [offer]);
}

function tryKeepHotelMonthOffer(
  offer: HolidayScoredOffer,
  maxPerHotelMonth: number,
  hotelCounts: Map<string, number>,
  kept: HolidayScoredOffer[],
): void {
  const key = `${offer.sourceHost}:${offer.hotelKey}`;
  const seen = hotelCounts.get(key) ?? 0;
  if (seen >= maxPerHotelMonth) return;
  hotelCounts.set(key, seen + 1);
  kept.push(offer);
}

function filterMonthBucket(
  offers: readonly HolidayScoredOffer[],
  maxPerHotelMonth: number | undefined,
): HolidayScoredOffer[] {
  const sorted = [...offers].sort(compareByScoreDesc);
  if (maxPerHotelMonth === undefined) return sorted;
  const hotelCounts = new Map<string, number>();
  const kept: HolidayScoredOffer[] = [];
  sorted.forEach((offer) => tryKeepHotelMonthOffer(offer, maxPerHotelMonth, hotelCounts, kept));
  return kept;
}

function buildMonthCursors(
  offers: readonly HolidayScoredOffer[],
  options: LegacyV1StratifyOptions,
): MonthBucketCursor[] {
  const v1CompatibleOnly = options.v1CompatibleOnly ?? true;
  const maxMonths = Math.max(1, options.maxMonths ?? 12);
  const grouped = new Map<string, HolidayScoredOffer[]>();
  const eligible = offers.filter((offer) =>
    isEligibleLegacyOffer(offer, options.todayIso, v1CompatibleOnly),
  );
  eligible.forEach((offer) => appendToMonthMap(grouped, offer));
  const activeMonths = [...grouped.keys()].sort(compareAscii).slice(0, maxMonths);
  return activeMonths.map((yearMonth) => ({
    yearMonth,
    offers: filterMonthBucket(grouped.get(yearMonth) ?? [], options.maxPerHotelMonth),
    index: 0,
  }));
}

function tryAcceptCursorOffer(
  candidate: HolidayScoredOffer,
  seenWireIds: Set<string>,
  selected: HolidayScoredOffer[],
): boolean {
  const wireId = holidayWireOfferId(candidate.sourceHost, candidate.sourceOfferId);
  if (seenWireIds.has(wireId)) return false;
  seenWireIds.add(wireId);
  selected.push(candidate);
  return true;
}

function pickFromCursor(
  cursor: MonthBucketCursor,
  quota: number,
  seenWireIds: Set<string>,
  selected: HolidayScoredOffer[],
  cap: number,
): void {
  if (quota <= 0) return;
  let taken = 0;
  while (taken < quota && cursor.index < cursor.offers.length && selected.length < cap) {
    const candidate = cursor.offers[cursor.index];
    cursor.index += 1;
    taken += tryAcceptCursorOffer(candidate, seenWireIds, selected) ? 1 : 0;
  }
}

function runEqualMonthPass(
  activeCursors: readonly MonthBucketCursor[],
  seenWireIds: Set<string>,
  selected: HolidayScoredOffer[],
  cap: number,
): void {
  const remaining = cap - selected.length;
  const baseShare = Math.floor(remaining / activeCursors.length);
  const extraCount = remaining % activeCursors.length;
  activeCursors.forEach((cursor, idx) => {
    const quota = baseShare + (idx < extraCount ? 1 : 0);
    pickFromCursor(cursor, quota, seenWireIds, selected, cap);
  });
}

function hasRemainingCursorOffers(cursor: MonthBucketCursor): boolean {
  return cursor.index < cursor.offers.length;
}

export function selectLegacyV1Offers(
  offers: readonly HolidayScoredOffer[],
  options: LegacyV1StratifyOptions,
): HolidayScoredOffer[] {
  const cap = Math.max(0, Math.floor(options.snapshotCap));
  if (cap === 0 || offers.length === 0) return [];
  const cursors = buildMonthCursors(offers, options);
  const seenWireIds = new Set<string>();
  const selected: HolidayScoredOffer[] = [];
  let activeCursors = cursors.filter(hasRemainingCursorOffers);

  while (selected.length < cap && activeCursors.length > 0) {
    runEqualMonthPass(activeCursors, seenWireIds, selected, cap);
    activeCursors = cursors.filter(hasRemainingCursorOffers);
  }
  return selected.sort(compareByScoreDesc);
}

export function buildLegacyV1Snapshot(
  offers: readonly HolidayScoredOffer[],
  options: LegacyV1StratifyOptions,
): HolidayOfferWire[] {
  return selectLegacyV1Offers(offers, options).map(toWireOffer);
}
