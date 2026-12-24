import { isHolidaySourceHost } from '../../config/holidayProviders';
import {
  BOARD_GROUPS,
  HOLIDAY_V2_SINGLE_SHARD_KEY_RE,
  SAFE_V2_OBJECT_PATH_RE,
  type BoardGroup,
  type HolidayV2Manifest,
  type HolidayV2SeoSummary,
} from '../../config/holidays';

export const DEFAULT_MAX_SUMMARY_AGE_MS = 72 * 60 * 60 * 1000;

const VALID_GEN_RE = /^[A-Za-z0-9_-]{1,64}$/;
const VALID_SLUG_RE = /^[a-z0-9-]+$/;
const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/;
const MIN_VALID_EPOCH_MS = Date.UTC(2020, 0, 1);
const MAX_VALID_EPOCH_MS = Date.UTC(2100, 0, 1);

export type V2SummaryValidationResult =
  | { ok: true; summary: HolidayV2SeoSummary }
  | { ok: false; reason: string };

export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isNonNegativeInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

function isFiniteNonNegativeNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0;
}

function isNullableNonNegativeNumber(value: unknown): boolean {
  return value === null || isFiniteNonNegativeNumber(value);
}

function isNullableRating(value: unknown): boolean {
  if (value === null) return true;
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 5;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isValidSlug(value: unknown): boolean {
  return typeof value === 'string' && VALID_SLUG_RE.test(value);
}

function isValidEpochTimestamp(value: unknown): value is number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return false;
  if (value < MIN_VALID_EPOCH_MS || value > MAX_VALID_EPOCH_MS) return false;
  return !Number.isNaN(new Date(value).getTime());
}

function hasForbiddenPathChars(raw: string): boolean {
  if (CONTROL_CHAR_RE.test(raw)) return true;
  if (raw.includes('%') || raw.includes('\\') || raw.includes('..')) return true;
  if (raw.includes('://') || raw.includes('//') || raw.includes('?') || raw.includes('#')) {
    return true;
  }
  return false;
}

export function isSafeRelativeSummaryPath(path: string): boolean {
  const trimmed = path.trim();
  if (!trimmed || hasForbiddenPathChars(trimmed)) return false;
  const normalized = trimmed.startsWith('/') ? trimmed.slice(1) : trimmed;
  if (!normalized.startsWith('v2/seo/')) return false;
  return SAFE_V2_OBJECT_PATH_RE.test(normalized);
}

export function isDisabledV2Manifest(
  value: unknown,
): value is { v: 2; enabled: false; disabledMessage?: string | null } {
  if (!isRecord(value)) return false;
  if (value.v !== 2 || value.enabled !== false) return false;
  return (
    value.disabledMessage === undefined ||
    value.disabledMessage === null ||
    typeof value.disabledMessage === 'string'
  );
}

export function isValidV2Manifest(value: unknown): value is HolidayV2Manifest {
  if (!isRecord(value)) return false;
  if (value.v !== 2 || typeof value.enabled !== 'boolean') return false;
  if (typeof value.gen !== 'string' || !VALID_GEN_RE.test(value.gen)) return false;
  if (!isValidEpochTimestamp(value.updatedAt)) return false;
  return (
    value.disabledMessage === undefined ||
    value.disabledMessage === null ||
    typeof value.disabledMessage === 'string'
  );
}

function isValidYearMonth(value: unknown): boolean {
  if (typeof value !== 'string' || !HOLIDAY_V2_SINGLE_SHARD_KEY_RE.test(value)) return false;
  const month = Number(value.slice(5, 7));
  return month >= 1 && month <= 12;
}

function isValidMonthStat(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!isValidYearMonth(value.yearMonth)) return false;
  if (!isNonNegativeInt(value.offerCount)) return false;
  if (!isFiniteNonNegativeNumber(value.minPricePln)) return false;
  return isNullableNonNegativeNumber(value.minAiPricePln);
}

function isValidBoardStat(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (typeof value.board !== 'string' || !BOARD_GROUPS.has(value.board as BoardGroup)) {
    return false;
  }
  return isNonNegativeInt(value.offerCount) && isFiniteNonNegativeNumber(value.minPricePln);
}

function isValidThemeCountryStat(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!isNonEmptyString(value.countryName)) return false;
  if (!isNonNegativeInt(value.offerCount) || !isNonNegativeInt(value.hotelCount)) return false;
  if (!isFiniteNonNegativeNumber(value.minPricePln)) return false;
  if (!isFiniteNonNegativeNumber(value.maxPricePln)) return false;
  return isNullableNonNegativeNumber(value.allInclusiveMinPricePln);
}

function isValidOptionalBoards(value: unknown): boolean {
  if (value === undefined) return true;
  return Array.isArray(value) && value.every(isValidBoardStat);
}

function isValidOptionalByCountry(value: unknown): boolean {
  if (value === undefined) return true;
  return isRecord(value) && Object.values(value).every(isValidThemeCountryStat);
}

function isValidOptionalSliceFields(value: Record<string, unknown>): boolean {
  if (value.verifiedDropCount !== undefined && !isNonNegativeInt(value.verifiedDropCount)) {
    return false;
  }
  return isValidOptionalBoards(value.boards) && isValidOptionalByCountry(value.byCountry);
}

export function isValidSeoSlice(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (!isNonNegativeInt(value.offerCount) || !isNonNegativeInt(value.hotelCount)) return false;
  if (!isNullableNonNegativeNumber(value.minPricePln)) return false;
  if (!isNullableNonNegativeNumber(value.maxPricePln)) return false;
  if (!isNullableNonNegativeNumber(value.allInclusiveMinPricePln)) return false;
  if (!isNullableRating(value.topRating)) return false;
  if (!Array.isArray(value.months) || !value.months.every(isValidMonthStat)) return false;
  if (!Array.isArray(value.topOffers) || !value.topOffers.every(isRecord)) return false;
  return isValidOptionalSliceFields(value);
}

function isValidSeoRegionSlice(value: unknown): boolean {
  if (!isValidSeoSlice(value) || !isRecord(value)) return false;
  if (!isValidSlug(value.countrySlug) || !isNonEmptyString(value.countryName)) return false;
  if (!isValidSlug(value.regionSlug) || !isNonEmptyString(value.regionName)) return false;
  return Array.isArray(value.airports) && value.airports.every(isNonEmptyString);
}

function isValidSeoAirportCountrySlice(value: unknown): boolean {
  if (!isValidSeoSlice(value) || !isRecord(value)) return false;
  if (!isNonEmptyString(value.origin)) return false;
  return isValidSlug(value.countrySlug) && isNonEmptyString(value.countryName);
}

function isValidSliceMap(
  value: unknown,
  validator: (entry: unknown) => boolean,
): boolean {
  if (!isRecord(value)) return false;
  return Object.values(value).every(validator);
}

function validateSummaryHeader(
  value: Record<string, unknown>,
  expectedGen: string,
  nowMs: number,
  maxAgeMs: number,
): string | null {
  if (value.v !== 2) return 'unsupported summary version';
  if (value.gen !== expectedGen) return 'summary generation mismatch';
  if (!isValidEpochTimestamp(value.updatedAt)) return 'invalid updatedAt timestamp';
  if (nowMs - value.updatedAt > maxAgeMs) return 'stale updatedAt timestamp';
  if (!isNonNegativeInt(value.totalOffers) || !isNonNegativeInt(value.totalHotels)) {
    return 'invalid summary totals';
  }
  if (!isNonNegativeInt(value.activeOrigins)) return 'invalid activeOrigins count';
  if (!Array.isArray(value.activeSources) || !value.activeSources.every(isHolidaySourceHost)) {
    return 'invalid activeSources list';
  }
  if (value.verifiedDropCount !== undefined && !isNonNegativeInt(value.verifiedDropCount)) {
    return 'invalid verifiedDropCount';
  }
  return null;
}

function validateSummarySlices(value: Record<string, unknown>): string | null {
  if (!isValidSeoSlice(value.overall)) return 'invalid overall slice';
  if (!isValidSliceMap(value.byOrigin, isValidSeoSlice)) return 'invalid byOrigin slice';
  if (!isValidSliceMap(value.byCountry, isValidSeoSlice)) return 'invalid byCountry slice';
  if (!isValidSliceMap(value.byTheme, isValidSeoSlice)) return 'invalid byTheme slice';
  if (value.byRegion !== undefined && !isValidSliceMap(value.byRegion, isValidSeoRegionSlice)) {
    return 'invalid byRegion slice';
  }
  if (
    value.byAirportCountry !== undefined &&
    !isValidSliceMap(value.byAirportCountry, isValidSeoAirportCountrySlice)
  ) {
    return 'invalid byAirportCountry slice';
  }
  return null;
}

export function validateV2SeoSummary(
  value: unknown,
  expectedGen: string,
  nowMs: number,
  maxAgeMs = DEFAULT_MAX_SUMMARY_AGE_MS,
): V2SummaryValidationResult {
  if (!isRecord(value)) return { ok: false, reason: 'summary is not an object' };
  const headerError = validateSummaryHeader(value, expectedGen, nowMs, maxAgeMs);
  if (headerError) return { ok: false, reason: headerError };
  const sliceError = validateSummarySlices(value);
  if (sliceError) return { ok: false, reason: sliceError };
  return { ok: true, summary: value as unknown as HolidayV2SeoSummary };
}
