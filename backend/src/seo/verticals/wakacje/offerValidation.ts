import {
  buildDreamtoursDeepLinkUrl,
  isAllowedHolidayOfferUrl,
  isHolidaySourceHost,
} from '../../../config/holidayProviders';
import {
  computeDaysUntilDeparture,
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
} from '../../../config/holidaySignals';
import {
  BOARD_GROUPS,
  isExoticCountry,
  ISO_DATE_RE,
  KNOWN_ORIGIN_IATAS,
  type HolidayOfferWire,
} from '../../../config/holidays';
import {
  WAKACJE_AIRPORT_BY_CODE,
  WAKACJE_BOARD_QUERY_TOKEN,
  type WakacjeThemeId,
} from './grammar';

export const LAST_MINUTE_MAX_DAYS = 14;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidOptionalRating(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5;
}

function isValidOptionalPositiveInt(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isInteger(value) && value >= 1;
}

function isValidOptionalNonNegInt(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isValidOptionalPositiveNumber(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function isValidOptionalDiscountPercent(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100;
}

function hasValidOfferIdentity(offer: HolidayOfferWire): boolean {
  if (!isNonEmptyString(offer.id) || !isNonEmptyString(offer.h)) return false;
  if (!isNonEmptyString(offer.c) || !isNonEmptyString(offer.r)) return false;
  if (typeof offer.o !== 'string') return false;
  return typeof offer.or === 'string' && KNOWN_ORIGIN_IATAS.has(offer.or.toUpperCase());
}

function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

function hasValidOfferMetrics(offer: HolidayOfferWire): boolean {
  if (typeof offer.z !== 'number' || !Number.isFinite(offer.z) || offer.z <= 0) return false;
  if (typeof offer.n !== 'number' || !Number.isInteger(offer.n) || offer.n < 1 || offer.n > 60) {
    return false;
  }
  if (!isValidIsoDate(offer.d)) return false;
  if (typeof offer.b !== 'string' || !BOARD_GROUPS.has(offer.b)) return false;
  if (typeof offer.s !== 'number' || !Number.isFinite(offer.s) || offer.s < 0 || offer.s > 6) {
    return false;
  }
  return typeof offer.sc === 'number' && Number.isFinite(offer.sc);
}

function hasValidOfferSourceAndOptionalFields(offer: HolidayOfferWire): boolean {
  if (!isHolidaySourceHost(offer.sh)) return false;
  if (typeof offer.u !== 'string' || !isAllowedHolidayOfferUrl(offer.u, offer.sh)) return false;
  if (!isValidOptionalRating(offer.rt) || !isValidOptionalPositiveInt(offer.oc)) return false;
  if (!isValidOptionalDiscountPercent(offer.dp) || !isValidOptionalPositiveNumber(offer.pp)) {
    return false;
  }
  if (!isValidOptionalPositiveNumber(offer.mp) || !isValidOptionalNonNegInt(offer.rc)) {
    return false;
  }
  return isValidOptionalNonNegInt(offer.fl) && isValidOptionalNonNegInt(offer.tg);
}

export function isUsableOffer(offer: HolidayOfferWire): boolean {
  if (!offer || typeof offer !== 'object') return false;
  if (!hasValidOfferIdentity(offer) || !hasValidOfferMetrics(offer)) return false;
  return hasValidOfferSourceAndOptionalFields(offer);
}

function decorateWakacjeLaunchUrl(offer: HolidayOfferWire): string {
  if (!isValidIsoDate(offer.d) || !Number.isInteger(offer.n) || offer.n <= 0) return offer.u;
  const airport = WAKACJE_AIRPORT_BY_CODE.get(offer.or);
  if (!airport) return offer.u;
  const boardToken = WAKACJE_BOARD_QUERY_TOKEN[offer.b];
  return `${offer.u}?od-${offer.d},${offer.n}-dni,${boardToken},${airport.wakacjeQueryToken}`;
}

function decorateDreamtoursLaunchUrl(offer: HolidayOfferWire): string {
  if (typeof offer.d !== 'string' || !Number.isInteger(offer.n)) return offer.u;
  const origin = typeof offer.or === 'string' ? offer.or.trim().toUpperCase() : '';
  if (!KNOWN_ORIGIN_IATAS.has(origin)) return offer.u;
  return (
    buildDreamtoursDeepLinkUrl(offer.u, {
      originIata: origin,
      departureDate: offer.d,
      nights: offer.n,
      boardGroup: offer.b,
    }) ?? offer.u
  );
}

export function safeOfferLaunchUrl(offer: HolidayOfferWire): string | null {
  if (!isHolidaySourceHost(offer.sh) || typeof offer.u !== 'string') return null;
  if (!isAllowedHolidayOfferUrl(offer.u, offer.sh)) return null;
  if (offer.sh === 'wakacje.pl') return decorateWakacjeLaunchUrl(offer);
  if (offer.sh === 'dreamtours.pl') return decorateDreamtoursLaunchUrl(offer);
  return offer.u;
}

export function offerArbitrageSaving(offer: HolidayOfferWire): number {
  if (typeof offer.oc !== 'number' || !Number.isFinite(offer.oc) || offer.oc < 2) return 0;
  if (typeof offer.mp !== 'number' || !Number.isFinite(offer.mp) || offer.mp <= offer.z) return 0;
  return offer.mp - offer.z;
}

export function isLastMinuteOffer(offer: HolidayOfferWire, todayIso: string): boolean {
  const days = computeDaysUntilDeparture(offer.d, todayIso);
  return days >= 0 && days <= LAST_MINUTE_MAX_DAYS;
}

export function isExoticOffer(offer: HolidayOfferWire): boolean {
  if (((offer.tg ?? 0) & TG_EXOTIC) !== 0) return true;
  return isExoticCountry(offer.c);
}

export function isRoundTripOffer(offer: HolidayOfferWire): boolean {
  return ((offer.tg ?? 0) & TG_ROUND_TRIP) !== 0;
}

export function isFamilyOffer(offer: HolidayOfferWire): boolean {
  if (((offer.tg ?? 0) & TG_FAMILY) !== 0) return true;
  if (isRoundTripOffer(offer)) return false;
  return offer.b === 'all_inclusive' && offer.s >= 4;
}

export function isDealOffer(offer: HolidayOfferWire): boolean {
  if (offer.dp !== undefined && offer.dp >= 10) return true;
  const flags = offer.fl ?? 0;
  if ((flags & HOLIDAY_SIGNAL_LOWEST_30D) !== 0) return true;
  if ((flags & HOLIDAY_SIGNAL_HIST_DROP) !== 0) return true;
  return offerArbitrageSaving(offer) > 0;
}

export function matchesTheme(
  offer: HolidayOfferWire,
  themeId: WakacjeThemeId,
  todayIso: string,
): boolean {
  if (themeId === 'all-inclusive') return offer.b === 'all_inclusive';
  if (themeId === 'last-minute') return isLastMinuteOffer(offer, todayIso);
  if (themeId === 'egzotyka') return isExoticOffer(offer);
  if (themeId === 'objazdowe') return isRoundTripOffer(offer);
  if (themeId === 'dla-rodzin') return isFamilyOffer(offer);
  return isDealOffer(offer);
}

function dealStrength(offer: HolidayOfferWire): number {
  if (offer.dp !== undefined) return offer.dp;
  const saving = offerArbitrageSaving(offer);
  if (saving > 0 && offer.mp) return Math.round((saving / offer.mp) * 100);
  if (((offer.fl ?? 0) & HOLIDAY_SIGNAL_LOWEST_30D) !== 0) return 9;
  return 0;
}

export function compareBestOffers(a: HolidayOfferWire, b: HolidayOfferWire): number {
  const dropDiff = (b.dp ?? 0) - (a.dp ?? 0);
  if (dropDiff !== 0 && (a.dp !== undefined || b.dp !== undefined)) return dropDiff;
  if (b.sc !== a.sc) return b.sc - a.sc;
  if (a.z !== b.z) return a.z - b.z;
  return a.id.localeCompare(b.id);
}

export function compareDealOffers(a: HolidayOfferWire, b: HolidayOfferWire): number {
  const strengthDiff = dealStrength(b) - dealStrength(a);
  if (strengthDiff !== 0) return strengthDiff;
  const savingDiff = offerArbitrageSaving(b) - offerArbitrageSaving(a);
  if (savingDiff !== 0) return savingDiff;
  if (b.sc !== a.sc) return b.sc - a.sc;
  return a.z - b.z;
}

export function compareFamilyOffers(a: HolidayOfferWire, b: HolidayOfferWire): number {
  const aExplicit = ((a.tg ?? 0) & TG_FAMILY) !== 0 ? 1 : 0;
  const bExplicit = ((b.tg ?? 0) & TG_FAMILY) !== 0 ? 1 : 0;
  if (bExplicit !== aExplicit) return bExplicit - aExplicit;
  return compareBestOffers(a, b);
}

function tryPickDiverseOffer(
  offer: HolidayOfferWire,
  hotelCounts: Map<string, number>,
  picked: HolidayOfferWire[],
  limit: number,
  maxPerHotel: number,
): void {
  if (picked.length >= limit) return;
  const hotelKey = offer.h.trim().toLowerCase();
  const seen = hotelCounts.get(hotelKey) ?? 0;
  if (seen >= maxPerHotel) return;
  hotelCounts.set(hotelKey, seen + 1);
  picked.push(offer);
}

export function selectDiverseOffers(
  offers: readonly HolidayOfferWire[],
  limit: number,
  comparator: (a: HolidayOfferWire, b: HolidayOfferWire) => number = compareBestOffers,
  maxPerHotel = 2,
): HolidayOfferWire[] {
  const sorted = [...offers].sort(comparator);
  const hotelCounts = new Map<string, number>();
  const picked: HolidayOfferWire[] = [];
  sorted.forEach((offer) => tryPickDiverseOffer(offer, hotelCounts, picked, limit, maxPerHotel));
  return picked;
}
