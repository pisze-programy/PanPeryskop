import type { HolidaySourceHost } from '../../../../config/holidayProviders';
import {
  HOLIDAY_AIRPORTS,
  HOLIDAY_TIER1_ORIGIN_CODES,
  type HolidayAirportSpec,
} from '../../../../holidays/airports';
import type { HolidayProviderResult } from '../../../../holidays/provider';
import { LEGACY_V1_ALLOWED_HOSTS } from '../../../../holidays/v2';
import type { AllCommitGuardInput, V2PublishGuardInput } from './types';

export const ALL_HOLIDAY_AIRPORT_CODES: readonly string[] = HOLIDAY_AIRPORTS.map(
  (airport) => airport.code,
);
export const PRIMARY_V2_HOSTS: ReadonlySet<HolidaySourceHost> = new Set([
  'fly.pl',
  'dreamtours.pl',
  'r.pl',
]);
export const AUXILIARY_V2_HOSTS: ReadonlySet<HolidaySourceHost> = new Set(['wakacje.pl']);

const MIN_TIER1_FOR_ALL_AND_META = 6;
const MIN_PREVIOUS_ALL_FOR_GUARD = 20;
const MIN_PREVIOUS_V2_OFFERS_FOR_GUARD = 100;
const MIN_PREVIOUS_V2_ORIGIN_OFFERS_FOR_GUARD = 20;

export interface ProviderWafClassification {
  primaryWafBlocked: boolean;
  auxiliaryWafBlocked: boolean;
  blockedPrimaryHosts: HolidaySourceHost[];
  blockedAuxiliaryHosts: HolidaySourceHost[];
}

export function isAuxiliaryProviderHost(host: HolidaySourceHost): boolean {
  return AUXILIARY_V2_HOSTS.has(host);
}

function collectBlockedHosts(results: readonly HolidayProviderResult[]): HolidaySourceHost[] {
  return results.filter((res) => res.wafBlocked).map((res) => res.host);
}

export function classifyProviderWafState(
  results: readonly HolidayProviderResult[],
): ProviderWafClassification {
  const hasPrimaryProviders = results.some((res) => PRIMARY_V2_HOSTS.has(res.host));
  if (!hasPrimaryProviders) {
    const blockedPrimaryHosts = collectBlockedHosts(results);
    return {
      primaryWafBlocked: blockedPrimaryHosts.length > 0,
      auxiliaryWafBlocked: false,
      blockedPrimaryHosts,
      blockedAuxiliaryHosts: [],
    };
  }
  const blockedPrimaryHosts = collectBlockedHosts(
    results.filter((res) => PRIMARY_V2_HOSTS.has(res.host)),
  );
  const blockedAuxiliaryHosts = collectBlockedHosts(
    results.filter((res) => AUXILIARY_V2_HOSTS.has(res.host)),
  );
  return {
    primaryWafBlocked: blockedPrimaryHosts.length > 0,
    auxiliaryWafBlocked: blockedAuxiliaryHosts.length > 0,
    blockedPrimaryHosts,
    blockedAuxiliaryHosts,
  };
}

function findPrimaryFlyResult(
  results: readonly HolidayProviderResult[],
): HolidayProviderResult | undefined {
  return results.find((res) => res.host === 'fly.pl');
}

function findMissingOrigins(
  completedOrigins: readonly string[] | undefined,
  requiredOrigins: readonly string[],
): string[] {
  const completed = new Set(completedOrigins ?? []);
  return requiredOrigins.filter((code) => !completed.has(code));
}

function isPrimaryFlyDegraded(flyResult: HolidayProviderResult): boolean {
  if (flyResult.wafBlocked) return true;
  if (findMissingOrigins(flyResult.completedOrigins, ALL_HOLIDAY_AIRPORT_CODES).length > 0) {
    return true;
  }
  return flyResult.offersEmitted === 0 && flyResult.errors.length > 0;
}

function collectUnionOrigins(results: readonly HolidayProviderResult[]): string[] {
  return [...new Set(results.flatMap((res) => res.completedOrigins ?? []))];
}

export function resolveEligibleCompletedOrigins(
  results: readonly HolidayProviderResult[],
): string[] {
  const flyResult = findPrimaryFlyResult(results);
  if (flyResult && isPrimaryFlyDegraded(flyResult)) {
    return [...(flyResult.completedOrigins ?? [])];
  }
  const primaryResults = results.filter((res) => PRIMARY_V2_HOSTS.has(res.host));
  if (primaryResults.length > 0) {
    return collectUnionOrigins(primaryResults);
  }
  return collectUnionOrigins(results);
}

export function resolveLegacyV1CompletedOrigins(
  results: readonly HolidayProviderResult[],
): ReadonlySet<string> | null {
  const v1Results = results.filter((res) => LEGACY_V1_ALLOWED_HOSTS.has(res.host));
  if (v1Results.length === 0) return null;
  if (!v1Results.some((res) => res.wafBlocked)) return null;
  return new Set(collectUnionOrigins(v1Results));
}

export function selectAirportsForCommit(
  wafBlocked: boolean,
  completedOrigins: readonly string[] | undefined,
  providerResults?: readonly HolidayProviderResult[],
): HolidayAirportSpec[] {
  const flyResult = providerResults ? findPrimaryFlyResult(providerResults) : undefined;
  if (flyResult && isPrimaryFlyDegraded(flyResult)) {
    const flyCompleted = new Set(flyResult.completedOrigins ?? []);
    return HOLIDAY_AIRPORTS.filter((airport) => flyCompleted.has(airport.code));
  }
  if (!wafBlocked) return [...HOLIDAY_AIRPORTS];
  const completed = new Set(completedOrigins ?? []);
  return HOLIDAY_AIRPORTS.filter((airport) => completed.has(airport.code));
}

export function shouldCommitAllAndMeta(
  wafBlocked: boolean,
  airports: readonly HolidayAirportSpec[],
): boolean {
  if (!wafBlocked) return true;
  const completedTier1 = airports.filter((airport) => airport.fetchTier === 't1').length;
  return completedTier1 >= MIN_TIER1_FOR_ALL_AND_META;
}

export function countWakacjeErrorsByOrigin(errors: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  const origins = errors
    .map((entry) => entry.split('/')[0]?.trim().toUpperCase() ?? '')
    .filter((code) => /^[A-Z]{3}$/.test(code));
  for (const origin of origins) {
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  return counts;
}

export function collectLegacyV1SliceErrors(
  results: readonly HolidayProviderResult[],
): Map<string, number> {
  const v1Errors = results
    .filter((res) => LEGACY_V1_ALLOWED_HOSTS.has(res.host))
    .flatMap((res) => res.errors);
  return countWakacjeErrorsByOrigin(v1Errors);
}

export function shouldSkipThinOriginCommit(
  sliceErrors: number,
  previousOfferCount: number,
  nextOfferCount: number,
): string | null {
  if (sliceErrors > 0) {
    return `slice errors (${sliceErrors})`;
  }
  const minExpected = Math.floor(previousOfferCount * 0.5);
  if (previousOfferCount >= 20 && nextOfferCount < minExpected) {
    return `thin snapshot (${nextOfferCount} < ${minExpected}, prev=${previousOfferCount})`;
  }
  return null;
}

export function shouldSkipAllCommit(input: AllCommitGuardInput): string | null {
  const missingTier1 = HOLIDAY_TIER1_ORIGIN_CODES.filter(
    (code) => !input.committedOrigins.has(code),
  );
  if (missingTier1.length > 0) {
    return `missing Tier-1 origin(s): ${missingTier1.join(', ')}`;
  }
  if (
    input.previousAllOfferCount >= MIN_PREVIOUS_ALL_FOR_GUARD &&
    input.nextAllOfferCount * 10 < input.previousAllOfferCount * 7
  ) {
    const minAllowed = Math.ceil(input.previousAllOfferCount * 0.7);
    return `ALL dropped >30% (${input.nextAllOfferCount} < ${minAllowed}, prev=${input.previousAllOfferCount})`;
  }
  return null;
}

function checkPrimaryFlyGuard(
  providerResults: readonly HolidayProviderResult[],
  hasPreviousGeneration: boolean,
  requiredOrigins: readonly string[],
): string | null {
  const flyResult = findPrimaryFlyResult(providerResults);
  if (!flyResult) return null;
  if (flyResult.wafBlocked) {
    return 'primary fly.pl WAF-blocked';
  }
  const missing = findMissingOrigins(flyResult.completedOrigins, requiredOrigins);
  if (missing.length > 0) {
    const completedCount = requiredOrigins.length - missing.length;
    return `primary fly.pl incomplete (${completedCount}/${requiredOrigins.length} airports; missing ${missing.slice(0, 5).join(', ')})`;
  }
  if (flyResult.offersEmitted === 0 && flyResult.errors.length > 0 && hasPreviousGeneration) {
    return 'primary fly.pl emitted 0 offers with errors while prior v2 generation exists';
  }
  return null;
}

function findDroppedAirportReason(
  airportCode: string,
  previousCounts: ReadonlyMap<string, number>,
  nextCounts: ReadonlyMap<string, number>,
): string | null {
  const prev = previousCounts.get(airportCode) ?? 0;
  if (prev < MIN_PREVIOUS_V2_ORIGIN_OFFERS_FOR_GUARD) return null;
  const next = nextCounts.get(airportCode) ?? 0;
  if (next * 10 >= prev * 5) return null;
  const minAllowed = Math.ceil(prev * 0.5);
  return `v2 airport ${airportCode} dropped >50% (${next} < ${minAllowed}, prev=${prev})`;
}

function checkPerAirportRetentionGuard(
  previousCounts: ReadonlyMap<string, number> | undefined,
  nextCounts: ReadonlyMap<string, number> | undefined,
): string | null {
  if (!previousCounts || !nextCounts) return null;
  const droppedReason = ALL_HOLIDAY_AIRPORT_CODES.map((code) =>
    findDroppedAirportReason(code, previousCounts, nextCounts),
  ).find((reason): reason is string => reason !== null);
  return droppedReason ?? null;
}

export function shouldSkipV2Publish(input: V2PublishGuardInput): string | null {
  if (input.nextOfferCount <= 0) {
    return 'zero eligible v2 offers';
  }
  const requiredOrigins = input.requiredPrimaryOrigins ?? ALL_HOLIDAY_AIRPORT_CODES;
  const flyReason = checkPrimaryFlyGuard(
    input.providerResults,
    input.hasPreviousGeneration,
    requiredOrigins,
  );
  if (flyReason) return flyReason;
  if (
    input.previousOfferCount >= MIN_PREVIOUS_V2_OFFERS_FOR_GUARD &&
    input.nextOfferCount * 10 < input.previousOfferCount * 5
  ) {
    const minAllowed = Math.ceil(input.previousOfferCount * 0.5);
    return `v2 offer count dropped >50% (${input.nextOfferCount} < ${minAllowed}, prev=${input.previousOfferCount})`;
  }
  return checkPerAirportRetentionGuard(input.previousOriginCounts, input.nextOriginCounts);
}
