import {
  ISO_DATE_RE,
  type BoardGroup,
  type HolidayCornerBadge,
  type HolidayDiscountSource,
} from './holidays';

export const HOLIDAY_SIGNAL_OP_PROMO = 1;
export const HOLIDAY_SIGNAL_HIST_DROP = 2;
export const HOLIDAY_SIGNAL_LOWEST_30D = 4;
export const HOLIDAY_SIGNAL_LAST_MINUTE = 8;
export const HOLIDAY_SIGNAL_MULTI_SOURCE = 16;
export const HOLIDAY_SIGNAL_NEW_OFFER = 32;
export const HOLIDAY_SIGNAL_FIRST_MINUTE = 64;
// Bit 7 (128) stays unused to keep wire bits 0..7 unchanged.
export const HOLIDAY_SIGNAL_CITY_BREAK = 256;
export const HOLIDAY_SIGNAL_ROUND_TRIP = 512;

export const TG_LAST_MINUTE = 1;
export const TG_FIRST_MINUTE = 2;
export const TG_TOP_10 = 4;
export const TG_CITY_BREAK = 8;
export const TG_ULTRA_OR_24H_ALL_INCLUSIVE = 16;
export const TG_EXOTIC = 32;
export const TG_AGENT_REVIEWED = 64;
export const TG_CHARTER_DIRECT = 128;
export const TG_FAMILY = 256;
export const TG_BEACHFRONT = 512;
export const TG_ROUND_TRIP = 1024;

export const HOTEL_LEVEL_TAGS_MASK =
  TG_TOP_10 |
  TG_EXOTIC |
  TG_AGENT_REVIEWED |
  TG_CHARTER_DIRECT |
  TG_FAMILY |
  TG_BEACHFRONT;

export const TG_MAX_MASK = 4095;
export const FL_MAX_MASK = 1023;

export const HOLIDAY_NIGHTS_BUCKET_1_5 = 1;
export const HOLIDAY_NIGHTS_BUCKET_6_8 = 2;
export const HOLIDAY_NIGHTS_BUCKET_9_15 = 4;
export const HOLIDAY_NIGHTS_BUCKET_16_PLUS = 8;

export function nightsBucketMaskForNights(nights: number): number {
  if (!Number.isFinite(nights) || nights < 1) return 0;
  if (nights <= 5) return HOLIDAY_NIGHTS_BUCKET_1_5;
  if (nights <= 8) return HOLIDAY_NIGHTS_BUCKET_6_8;
  if (nights <= 15) return HOLIDAY_NIGHTS_BUCKET_9_15;
  return HOLIDAY_NIGHTS_BUCKET_16_PLUS;
}

const ULTRA_OR_24H_RE =
  /\b(?:24\s*h|ultra|uai|luxury|maxx|dine\s+around)\b|\b(?:all\s+inclusive|u?ai)(?:\+(?=$|[\s),;/])|\s+\+(?=$|[),;/])|\s+(?:plus|24)\b)/i;
const MS_PER_DAY = 86_400_000;

export function isUltraOr24hAllInclusive(boardGroup: BoardGroup, boardDesc: string): boolean {
  if (boardGroup !== 'all_inclusive') return false;
  const normalized = boardDesc.replace(/[_-]+/g, ' ');
  return ULTRA_OR_24H_RE.test(normalized);
}

export interface CornerBadgeInput {
  discountPercent: number | null;
  discountSource: HolidayDiscountSource | null;
  priceDiffPln: number;
  tagsMask: number;
  daysUntilDeparture: number;
}

export function isVerifiedDropBadge(
  discountPercent: number | null,
  discountSource: HolidayDiscountSource | null,
  priceDiffPln: number,
): boolean {
  if (discountPercent === null || discountSource === null) return false;
  if (discountSource !== 'hist' && discountSource !== 'op') return false;
  if (priceDiffPln < 100) return false;
  if (discountSource === 'hist') return discountPercent >= 10 && discountPercent <= 60;
  return discountPercent >= 10 && discountPercent <= 75;
}

export function resolveCornerBadge(input: CornerBadgeInput): HolidayCornerBadge | null {
  if (isVerifiedDropBadge(input.discountPercent, input.discountSource, input.priceDiffPln)) {
    return 'drop';
  }
  if ((input.tagsMask & TG_TOP_10) !== 0) return 'hot';
  if ((input.tagsMask & TG_LAST_MINUTE) !== 0 && input.daysUntilDeparture <= 14) return 'hot';
  return null;
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_RE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

export function addDaysIso(isoDate: string, days: number): string {
  const [y, m, d] = isoDate.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
}

export function diffIsoDays(fromIso: string, toIso: string): number | null {
  if (!isValidIsoDate(fromIso) || !isValidIsoDate(toIso)) return null;
  const fromMs = Date.parse(`${fromIso}T00:00:00Z`);
  const toMs = Date.parse(`${toIso}T00:00:00Z`);
  return Math.round((toMs - fromMs) / MS_PER_DAY);
}

export function computeDaysUntilDeparture(departureIso: string, todayIso: string): number {
  return diffIsoDays(todayIso, departureIso) ?? 999;
}
