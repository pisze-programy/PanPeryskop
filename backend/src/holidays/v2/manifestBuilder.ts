import { HOLIDAY_PROVIDERS, type HolidaySourceHost } from '../../config/holidayProviders';
import {
  HOLIDAY_AIRPORTS,
  HOLIDAY_ALL_ORIGIN,
  HOLIDAY_DISABLED_MESSAGE_DEFAULT,
  HOLIDAY_PL15_ORIGIN,
  v2BrowsePath,
  v2CalendarPath,
  v2CatalogPath,
  v2SeoSummaryPath,
  type HolidayAirportSpec,
  type HolidayV2Manifest,
  type HolidayV2OriginManifestEntry,
} from '../../config/holidays';

export interface HolidayV2BuildOptions {
  gen: string;
  todayIso: string;
  updatedAt: number;
  enabled?: boolean;
  disabledMessage?: string | null;
  computeEtag?: (jsonString: string) => string;
}

export type ShardBuildOptions = HolidayV2BuildOptions;

export interface HolidayV2ManifestToggleOptions {
  enabled: boolean;
  disabledMessage?: string | null;
  updatedAt?: number;
}

export interface OriginShardStats {
  offerCount: number;
  hotelCount: number;
  minPricePln: number | null;
  termShards: string[];
}

export function computePureEtag(content: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < content.length; i++) {
    const code = content.charCodeAt(i);
    h1 = Math.imul(h1 ^ code, 0x01000193);
    h2 = Math.imul(h2 ^ (code + i), 0x85ebca6b);
  }
  const part1 = (h1 >>> 0).toString(16).padStart(8, '0');
  const part2 = (h2 >>> 0).toString(16).padStart(8, '0');
  return `"${part1}${part2}"`;
}

export function resolveManifestDisabledMessage(
  enabled: boolean,
  disabledMessage: string | null | undefined,
): string | null {
  if (enabled) return null;
  const trimmed = typeof disabledMessage === 'string' ? disabledMessage.trim() : '';
  return trimmed.length > 0 ? trimmed : HOLIDAY_DISABLED_MESSAGE_DEFAULT;
}

export function orderedActiveSources(
  seen: ReadonlySet<HolidaySourceHost>,
): HolidaySourceHost[] {
  return HOLIDAY_PROVIDERS.map((provider) => provider.host).filter((host) => seen.has(host));
}

function toOriginManifestEntry(
  meta: Pick<HolidayAirportSpec, 'code' | 'city' | 'name' | 'country' | 'tier'>,
  stats: OriginShardStats | undefined,
  gen: string,
): HolidayV2OriginManifestEntry {
  return {
    code: meta.code,
    city: meta.city,
    name: meta.name,
    country: meta.country,
    tier: meta.tier,
    offerCount: stats?.offerCount ?? 0,
    hotelCount: stats?.hotelCount ?? 0,
    minPricePln: stats?.minPricePln ?? null,
    browsePath: v2BrowsePath(meta.code, gen),
    calendarPath: v2CalendarPath(meta.code, gen),
    termShards: stats?.termShards ?? [],
  };
}

export function buildHolidayV2Manifest(
  statsByOrigin: ReadonlyMap<string, OriginShardStats>,
  totalOffers: number,
  totalHotels: number,
  activeSources: readonly HolidaySourceHost[],
  catalogEtag: string,
  options: HolidayV2BuildOptions,
): HolidayV2Manifest {
  const enabled = options.enabled ?? true;
  const origins: HolidayV2OriginManifestEntry[] = [
    toOriginManifestEntry(HOLIDAY_ALL_ORIGIN, statsByOrigin.get(HOLIDAY_ALL_ORIGIN.code), options.gen),
    toOriginManifestEntry(HOLIDAY_PL15_ORIGIN, statsByOrigin.get(HOLIDAY_PL15_ORIGIN.code), options.gen),
    ...HOLIDAY_AIRPORTS.map((airport) =>
      toOriginManifestEntry(airport, statsByOrigin.get(airport.code), options.gen),
    ),
  ];

  return {
    v: 2,
    enabled,
    disabledMessage: resolveManifestDisabledMessage(enabled, options.disabledMessage),
    gen: options.gen,
    updatedAt: options.updatedAt,
    catalogPath: v2CatalogPath(options.gen),
    catalogEtag,
    seoSummaryPath: v2SeoSummaryPath(options.gen),
    totalOffers,
    totalHotels,
    activeSources,
    origins,
  };
}

export function withManifestEnabledState(
  manifest: HolidayV2Manifest,
  options: HolidayV2ManifestToggleOptions,
): HolidayV2Manifest {
  return {
    ...manifest,
    enabled: options.enabled,
    disabledMessage: resolveManifestDisabledMessage(options.enabled, options.disabledMessage),
    updatedAt: options.updatedAt ?? manifest.updatedAt,
  };
}

function isValidV2ManifestPayload(value: unknown): value is HolidayV2Manifest {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const obj = value as Record<string, unknown>;
  if (obj.v !== 2) return false;
  if (typeof obj.gen !== 'string' || obj.gen.trim().length === 0) return false;
  return Array.isArray(obj.origins);
}

export function rebuildManifestJsonWithEnabledState(
  manifestJson: string,
  options: HolidayV2ManifestToggleOptions,
): string {
  const parsed: unknown = JSON.parse(manifestJson);
  if (!isValidV2ManifestPayload(parsed)) {
    throw new Error('Invalid holiday v2 manifest JSON');
  }
  return JSON.stringify(withManifestEnabledState(parsed, options));
}
