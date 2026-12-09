import type { BoardGroup, HolidayCornerBadge, HolidayDiscountSource } from './types';

export const HOLIDAY_SIGNAL_OP_PROMO = 1;
export const HOLIDAY_SIGNAL_HIST_DROP = 2;
export const HOLIDAY_SIGNAL_LOWEST_30D = 4;
export const HOLIDAY_SIGNAL_LAST_MINUTE = 8;
export const HOLIDAY_SIGNAL_MULTI_SOURCE = 16;
export const HOLIDAY_SIGNAL_NEW_OFFER = 32;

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

export const TG_MAX_MASK = 1023;
export const FL_MAX_MASK = 63;

const ULTRA_OR_24H_RE = /24\s*h|ultra|luxury|maxx|plus|dine\s+around/i;

export function isUltraOr24hAllInclusive(boardGroup: BoardGroup, boardDesc: string): boolean {
  if (boardGroup !== 'all_inclusive') return false;
  return ULTRA_OR_24H_RE.test(boardDesc);
}

export interface CornerBadgeInput {
  discountPercent: number | null;
  discountSource: HolidayDiscountSource | null;
  priceDiffPln: number;
  tagsMask: number;
  daysUntilDeparture: number;
  boardGroup: BoardGroup;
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
  if (input.boardGroup === 'all_inclusive') return 'all_inclusive';
  return null;
}

export function computeDaysUntilDeparture(departureIso: string, todayIso: string): number {
  const depMs = Date.parse(`${departureIso}T00:00:00Z`);
  const todayMs = Date.parse(`${todayIso}T00:00:00Z`);
  if (!Number.isFinite(depMs) || !Number.isFinite(todayMs)) return 999;
  return Math.round((depMs - todayMs) / 86_400_000);
}
