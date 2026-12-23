import type {
  HolidayOfferWire,
  HolidayV2SeoMonthStat,
  HolidayV2SeoSliceSummary,
  HolidayV2SeoSummary,
} from '../../../config/holidays';
import { slugifyPl } from '../../domain/polish';
import { countryGrammarFor, type WakacjeThemeId } from './grammar';
import { isReservedWakacjeSlug } from './links';

const YEAR_MONTH_RE = /^\d{4}-\d{2}$/;

export interface SummaryMonthPoint {
  yearMonth: string;
  monthNumber: number;
  count: number;
  minPrice: number;
}

export interface SummaryCountryEntry {
  name: string;
  slug: string;
  slice: HolidayV2SeoSliceSummary;
}

function toMonthPoint(stat: HolidayV2SeoMonthStat): SummaryMonthPoint | null {
  if (!YEAR_MONTH_RE.test(stat.yearMonth)) return null;
  if (!Number.isFinite(stat.offerCount) || stat.offerCount <= 0) return null;
  if (!Number.isFinite(stat.minPricePln) || stat.minPricePln <= 0) return null;
  return {
    yearMonth: stat.yearMonth,
    monthNumber: Number(stat.yearMonth.slice(5, 7)),
    count: stat.offerCount,
    minPrice: stat.minPricePln,
  };
}

export function convertSummaryMonths(stats: readonly HolidayV2SeoMonthStat[]): SummaryMonthPoint[] {
  return stats
    .map(toMonthPoint)
    .filter((entry): entry is SummaryMonthPoint => entry !== null)
    .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
}

function sliceTopOffers(slice: HolidayV2SeoSliceSummary | undefined): readonly HolidayOfferWire[] {
  if (!slice || !Array.isArray(slice.topOffers)) return [];
  return slice.topOffers;
}

function collectMapSliceOffers(
  slices: Readonly<Record<string, HolidayV2SeoSliceSummary>>,
): HolidayOfferWire[] {
  return Object.values(slices).flatMap(sliceTopOffers);
}

export function collectSummaryOffers(summary: HolidayV2SeoSummary): HolidayOfferWire[] {
  return [
    ...sliceTopOffers(summary.overall),
    ...collectMapSliceOffers(summary.byOrigin),
    ...collectMapSliceOffers(summary.byCountry),
    ...collectMapSliceOffers(summary.byTheme),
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
  return new Date(summary.updatedAt).toISOString();
}
