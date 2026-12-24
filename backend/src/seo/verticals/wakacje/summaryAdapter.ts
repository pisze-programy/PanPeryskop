import {
  BOARD_GROUP_ORDER,
  BOARD_GROUPS,
  HOLIDAY_V2_SINGLE_SHARD_KEY_RE,
  KNOWN_ORIGIN_IATAS,
  type BoardGroup,
  type HolidayOfferWire,
  type HolidayV2SeoAirportCountrySummary,
  type HolidayV2SeoBoardStat,
  type HolidayV2SeoCountryStat,
  type HolidayV2SeoMonthStat,
  type HolidayV2SeoRegionSummary,
  type HolidayV2SeoSliceSummary,
  type HolidayV2SeoSummary,
} from '../../../config/holidays';
import { slugifyPl } from '../../domain/polish';
import { countryGrammarFor, CURATED_COUNTRY_SLUGS, type WakacjeThemeId } from './grammar';
import { isReservedWakacjeSlug } from './links';
import type { BoardPriceSummary, CountrySummary, MonthPriceSummary } from './types';

export interface SummaryCountryEntry {
  name: string;
  slug: string;
  slice: HolidayV2SeoSliceSummary;
}

function toMonthPoint(stat: HolidayV2SeoMonthStat): MonthPriceSummary | null {
  if (!HOLIDAY_V2_SINGLE_SHARD_KEY_RE.test(stat.yearMonth)) return null;
  const monthNumber = Number(stat.yearMonth.slice(5, 7));
  if (monthNumber < 1 || monthNumber > 12) return null;
  if (!Number.isFinite(stat.offerCount) || stat.offerCount <= 0) return null;
  if (!Number.isFinite(stat.minPricePln) || stat.minPricePln <= 0) return null;
  return {
    yearMonth: stat.yearMonth,
    monthNumber,
    count: stat.offerCount,
    minPrice: stat.minPricePln,
  };
}

export function convertSummaryMonths(
  stats: readonly HolidayV2SeoMonthStat[],
): MonthPriceSummary[] {
  return stats
    .map(toMonthPoint)
    .filter((entry): entry is MonthPriceSummary => entry !== null)
    .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
}

function recordSummaryBoard(
  buckets: Map<BoardGroup, { count: number; minPrice: number }>,
  stat: HolidayV2SeoBoardStat,
): void {
  if (!BOARD_GROUPS.has(stat.board)) return;
  if (!Number.isFinite(stat.offerCount) || stat.offerCount <= 0) return;
  if (!Number.isFinite(stat.minPricePln) || stat.minPricePln <= 0) return;
  const existing = buckets.get(stat.board);
  if (!existing) {
    buckets.set(stat.board, { count: stat.offerCount, minPrice: stat.minPricePln });
    return;
  }
  existing.count += stat.offerCount;
  if (stat.minPricePln < existing.minPrice) existing.minPrice = stat.minPricePln;
}

export function convertSummaryBoards(
  stats: readonly HolidayV2SeoBoardStat[],
): BoardPriceSummary[] {
  const buckets = new Map<BoardGroup, { count: number; minPrice: number }>();
  stats.forEach((stat) => recordSummaryBoard(buckets, stat));
  return BOARD_GROUP_ORDER.map((group) => {
    const entry = buckets.get(group);
    return entry ? { group, count: entry.count, minPrice: entry.minPrice } : null;
  }).filter((item): item is BoardPriceSummary => item !== null);
}

function sliceTopOffers(slice: HolidayV2SeoSliceSummary | undefined): readonly HolidayOfferWire[] {
  if (!slice || !Array.isArray(slice.topOffers)) return [];
  return slice.topOffers;
}

function collectMapSliceOffers(
  slices: Readonly<Record<string, HolidayV2SeoSliceSummary>> | undefined,
): HolidayOfferWire[] {
  if (!slices) return [];
  return Object.values(slices).flatMap(sliceTopOffers);
}

export function collectSummaryOffers(summary: HolidayV2SeoSummary): HolidayOfferWire[] {
  return [
    ...sliceTopOffers(summary.overall),
    ...collectMapSliceOffers(summary.byOrigin),
    ...collectMapSliceOffers(summary.byCountry),
    ...collectMapSliceOffers(summary.byTheme),
    ...collectMapSliceOffers(summary.byRegion),
    ...collectMapSliceOffers(summary.byAirportCountry),
  ];
}

function resolveCountryDisplayName(
  rawKey: string,
  slug: string,
  slice: HolidayV2SeoSliceSummary,
): string {
  const fromOffer = slice.topOffers[0]?.c?.trim();
  if (fromOffer) return fromOffer;
  const grammar = countryGrammarFor(rawKey, slug);
  if (grammar) return grammar.name;
  return rawKey.trim();
}

function insertCountryEntry(
  entries: Map<string, SummaryCountryEntry>,
  rawKey: string,
  slice: HolidayV2SeoSliceSummary,
): void {
  const slug = slugifyPl(rawKey);
  if (isReservedWakacjeSlug(slug)) return;
  const existing = entries.get(slug);
  if (existing && existing.slice.offerCount >= slice.offerCount) return;
  entries.set(slug, {
    name: resolveCountryDisplayName(rawKey, slug, slice),
    slug,
    slice,
  });
}

export function indexSummaryCountries(
  summary: HolidayV2SeoSummary | null,
): Map<string, SummaryCountryEntry> {
  const entries = new Map<string, SummaryCountryEntry>();
  if (!summary) return entries;
  Object.entries(summary.byCountry).forEach(([rawKey, slice]) =>
    insertCountryEntry(entries, rawKey, slice),
  );
  return entries;
}

function getOrCreateNestedMap<V>(outer: Map<string, Map<string, V>>, key: string): Map<string, V> {
  const existing = outer.get(key);
  if (existing) return existing;
  const created = new Map<string, V>();
  outer.set(key, created);
  return created;
}

function insertRegionEntry(
  byCountry: Map<string, Map<string, HolidayV2SeoRegionSummary>>,
  entry: HolidayV2SeoRegionSummary,
): void {
  const countrySlug = slugifyPl(entry.countrySlug || entry.countryName);
  const regionSlug = slugifyPl(entry.regionSlug || entry.regionName);
  if (isReservedWakacjeSlug(countrySlug) || !regionSlug) return;
  if (!Number.isFinite(entry.offerCount) || entry.offerCount <= 0) return;
  const countryMap = getOrCreateNestedMap(byCountry, countrySlug);
  const existing = countryMap.get(regionSlug);
  if (existing && existing.offerCount >= entry.offerCount) return;
  countryMap.set(regionSlug, { ...entry, countrySlug, regionSlug });
}

export function indexSummaryRegionsByCountry(
  summary: HolidayV2SeoSummary | null,
): Map<string, Map<string, HolidayV2SeoRegionSummary>> {
  const byCountry = new Map<string, Map<string, HolidayV2SeoRegionSummary>>();
  if (!summary?.byRegion) return byCountry;
  Object.values(summary.byRegion).forEach((entry) => insertRegionEntry(byCountry, entry));
  return byCountry;
}

function insertAirportCountryEntry(
  byCountry: Map<string, Map<string, HolidayV2SeoAirportCountrySummary>>,
  entry: HolidayV2SeoAirportCountrySummary,
): void {
  const origin = entry.origin.trim().toUpperCase();
  const countrySlug = slugifyPl(entry.countrySlug || entry.countryName);
  if (!KNOWN_ORIGIN_IATAS.has(origin) || isReservedWakacjeSlug(countrySlug)) return;
  if (!Number.isFinite(entry.offerCount) || entry.offerCount <= 0) return;
  const countryMap = getOrCreateNestedMap(byCountry, countrySlug);
  const existing = countryMap.get(origin);
  if (existing && existing.offerCount >= entry.offerCount) return;
  countryMap.set(origin, { ...entry, origin, countrySlug });
}

export function indexSummaryAirportCountriesByCountry(
  summary: HolidayV2SeoSummary | null,
): Map<string, Map<string, HolidayV2SeoAirportCountrySummary>> {
  const byCountry = new Map<string, Map<string, HolidayV2SeoAirportCountrySummary>>();
  if (!summary?.byAirportCountry) return byCountry;
  Object.values(summary.byAirportCountry).forEach((entry) =>
    insertAirportCountryEntry(byCountry, entry),
  );
  return byCountry;
}

function buildThemeCountryRow(
  rawSlug: string,
  stat: HolidayV2SeoCountryStat,
  countryBySlug: ReadonlyMap<string, CountrySummary>,
): CountrySummary | null {
  const slug = slugifyPl(rawSlug || stat.countryName);
  if (isReservedWakacjeSlug(slug)) return null;
  if (!Number.isFinite(stat.offerCount) || stat.offerCount <= 0) return null;
  const parent = countryBySlug.get(slug);
  return {
    name: parent?.name ?? stat.countryName.trim(),
    slug,
    curated: parent?.curated ?? CURATED_COUNTRY_SLUGS.has(slug),
    offers: [],
    offerCount: stat.offerCount,
    hotelCount: stat.hotelCount,
    minPrice: stat.minPricePln,
    maxPrice: stat.maxPricePln,
    allInclusiveMinPrice: stat.allInclusiveMinPricePln,
    topRating: parent?.topRating ?? null,
    months: [],
    boards: [],
    regions: [],
    airports: [],
  };
}

export function buildThemeCountriesFromSlice(
  slice: HolidayV2SeoSliceSummary | null,
  countryBySlug: ReadonlyMap<string, CountrySummary>,
): CountrySummary[] {
  if (!slice?.byCountry) return [];
  return Object.entries(slice.byCountry)
    .map(([rawSlug, stat]) => buildThemeCountryRow(rawSlug, stat, countryBySlug))
    .filter((entry): entry is CountrySummary => entry !== null)
    .sort((a, b) => b.offerCount - a.offerCount || (a.minPrice ?? 0) - (b.minPrice ?? 0) || a.slug.localeCompare(b.slug));
}

export function lookupOriginSlice(
  summary: HolidayV2SeoSummary | null,
  code: string,
): HolidayV2SeoSliceSummary | null {
  if (!summary) return null;
  const direct = summary.byOrigin[code];
  if (direct) return direct;
  const upper = code.toUpperCase();
  const matched = Object.entries(summary.byOrigin).find(([key]) => key.toUpperCase() === upper);
  return matched ? matched[1] : null;
}

export function lookupThemeSlice(
  summary: HolidayV2SeoSummary | null,
  themeId: WakacjeThemeId,
): HolidayV2SeoSliceSummary | null {
  if (!summary) return null;
  const direct = summary.byTheme[themeId];
  if (direct) return direct;
  const snakeKey = themeId.replace(/-/g, '_');
  return summary.byTheme[snakeKey] ?? null;
}

export function summaryTimestampIso(summary: HolidayV2SeoSummary | null): string | null {
  if (!summary || !Number.isFinite(summary.updatedAt) || summary.updatedAt <= 0) return null;
  const date = new Date(summary.updatedAt);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString();
}
