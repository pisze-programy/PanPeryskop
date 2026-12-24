import type { HolidaySourceHost } from '../../config/holidayProviders';
import {
  compareAscii,
  isExoticCountry,
  slugifyHolidayLabel,
  type HolidayV2SeoAirportCountrySummary,
  type HolidayV2SeoRegionSummary,
  type HolidayV2SeoSliceSummary,
  type HolidayV2SeoSummary,
} from '../../config/holidays';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
} from '../../config/holidaySignals';
import type { HolidayScoredOffer } from '../types';
import type { HolidayV2BuildOptions } from './manifestBuilder';
import type { EncodedV2OfferRow } from './rowEncoder';
import {
  addRowToSeoSliceStream,
  createSeoSliceStreamAccumulator,
  finalizeSeoSliceStream,
  offerArbitrageSaving,
  SEO_TOP_OFFERS_LIMIT,
  type SeoRankingMode,
  type SeoSliceStreamAccumulator,
} from './seoSliceAccumulator';

export {
  addRowToSeoSliceStream,
  createSeoSliceStreamAccumulator,
  finalizeSeoSliceStream,
  type SeoSliceStreamAccumulator,
};

const SEO_GEO_TOP_OFFERS_LIMIT = 16;
const MAX_SEO_REGION_TOP_OFFERS_ENTRIES = 80;
const MAX_SEO_AIRPORT_COUNTRY_TOP_OFFERS_ENTRIES = 160;

const SEO_THEME_IDS = [
  'all-inclusive',
  'last-minute',
  'egzotyka',
  'objazdowe',
  'dla-rodzin',
  'okazje',
] as const;

type SeoThemeId = (typeof SEO_THEME_IDS)[number];

interface RegionStreamBucket {
  countrySlug: string;
  countryName: string;
  regionSlug: string;
  regionName: string;
  airports: Set<string>;
  slice: SeoSliceStreamAccumulator;
}

interface AirportCountryStreamBucket {
  origin: string;
  countrySlug: string;
  countryName: string;
  slice: SeoSliceStreamAccumulator;
}

export interface OriginSeoStreamContext {
  readonly originCode: string;
  readonly originSlice: SeoSliceStreamAccumulator;
  readonly byCountry: Map<string, AirportCountryStreamBucket>;
}

export interface SeoSummaryStreamAccumulator {
  overall: SeoSliceStreamAccumulator;
  byOrigin: Record<string, HolidayV2SeoSliceSummary>;
  byCountry: Map<string, SeoSliceStreamAccumulator>;
  byTheme: Map<SeoThemeId, SeoSliceStreamAccumulator>;
  byRegion: Map<string, RegionStreamBucket>;
  byAirportCountry: Record<string, HolidayV2SeoAirportCountrySummary>;
}

function isFamilyRow(offer: HolidayScoredOffer): boolean {
  if ((offer.tagsMask & TG_FAMILY) !== 0) return true;
  if ((offer.tagsMask & TG_ROUND_TRIP) !== 0) return false;
  return offer.boardGroup === 'all_inclusive' && offer.stars >= 4;
}

function isDealOffer(offer: HolidayScoredOffer): boolean {
  if (offer.discountPercent !== null && offer.discountPercent >= 10) return true;
  if ((offer.flagsMask & (HOLIDAY_SIGNAL_LOWEST_30D | HOLIDAY_SIGNAL_HIST_DROP)) !== 0) return true;
  return offerArbitrageSaving(offer) > 0;
}

function matchesSeoTheme(row: EncodedV2OfferRow, theme: SeoThemeId): boolean {
  const offer = row.offer;
  if (theme === 'all-inclusive') return offer.boardGroup === 'all_inclusive';
  if (theme === 'last-minute') return row.dayOffsetFromToday >= 0 && row.dayOffsetFromToday <= 14;
  if (theme === 'egzotyka') {
    return (offer.tagsMask & TG_EXOTIC) !== 0 || isExoticCountry(offer.country);
  }
  if (theme === 'objazdowe') return (offer.tagsMask & TG_ROUND_TRIP) !== 0;
  if (theme === 'dla-rodzin') return isFamilyRow(offer);
  return isDealOffer(offer);
}

function rankingModeForTheme(theme: SeoThemeId): SeoRankingMode {
  if (theme === 'okazje') return 'deals';
  if (theme === 'dla-rodzin') return 'family';
  return 'default';
}

export function createSeoSummaryStreamAccumulator(): SeoSummaryStreamAccumulator {
  const byTheme = new Map<SeoThemeId, SeoSliceStreamAccumulator>();
  SEO_THEME_IDS.forEach((theme) =>
    byTheme.set(
      theme,
      createSeoSliceStreamAccumulator(3, rankingModeForTheme(theme), SEO_TOP_OFFERS_LIMIT, true),
    ),
  );
  return {
    overall: createSeoSliceStreamAccumulator(3, 'default'),
    byOrigin: {},
    byCountry: new Map(),
    byTheme,
    byRegion: new Map(),
    byAirportCountry: {},
  };
}

export function createOriginSeoStreamContext(originCode: string): OriginSeoStreamContext {
  return {
    originCode,
    originSlice: createSeoSliceStreamAccumulator(3, 'default'),
    byCountry: new Map(),
  };
}

function addRowToOriginCountrySeo(ctx: OriginSeoStreamContext, row: EncodedV2OfferRow): void {
  const countrySlug = slugifyHolidayLabel(row.offer.country);
  if (!countrySlug) return;
  let bucket = ctx.byCountry.get(countrySlug);
  if (!bucket) {
    bucket = {
      origin: ctx.originCode,
      countrySlug,
      countryName: row.offer.country.trim(),
      slice: createSeoSliceStreamAccumulator(
        SEO_GEO_TOP_OFFERS_LIMIT,
        'default',
        SEO_GEO_TOP_OFFERS_LIMIT,
      ),
    };
    ctx.byCountry.set(countrySlug, bucket);
  }
  addRowToSeoSliceStream(bucket.slice, row);
}

export function addRowToOriginSeoContext(
  ctx: OriginSeoStreamContext,
  row: EncodedV2OfferRow,
): void {
  addRowToSeoSliceStream(ctx.originSlice, row);
  addRowToOriginCountrySeo(ctx, row);
}

export function commitOriginSeoContext(
  summaryAcc: SeoSummaryStreamAccumulator,
  ctx: OriginSeoStreamContext,
): void {
  if (ctx.originSlice.offerCount > 0) {
    summaryAcc.byOrigin[ctx.originCode] = finalizeSeoSliceStream(ctx.originSlice);
  }
  const slugs = [...ctx.byCountry.keys()].sort(compareAscii);
  for (const countrySlug of slugs) {
    const bucket = ctx.byCountry.get(countrySlug)!;
    const key = `${bucket.origin}/${countrySlug}`;
    summaryAcc.byAirportCountry[key] = {
      origin: bucket.origin,
      countrySlug: bucket.countrySlug,
      countryName: bucket.countryName,
      ...finalizeSeoSliceStream(bucket.slice),
    };
  }
  ctx.byCountry.clear();
}

function addRowToCountrySeo(acc: SeoSummaryStreamAccumulator, row: EncodedV2OfferRow): void {
  const slug = slugifyHolidayLabel(row.offer.country);
  if (!slug) return;
  let countryAcc = acc.byCountry.get(slug);
  if (!countryAcc) {
    countryAcc = createSeoSliceStreamAccumulator(SEO_TOP_OFFERS_LIMIT, 'default');
    acc.byCountry.set(slug, countryAcc);
  }
  addRowToSeoSliceStream(countryAcc, row);
}

function addRowToRegionSeo(acc: SeoSummaryStreamAccumulator, row: EncodedV2OfferRow): void {
  const countrySlug = slugifyHolidayLabel(row.offer.country);
  const regionSlug = slugifyHolidayLabel(row.offer.region);
  if (!countrySlug || !regionSlug) return;
  const key = `${countrySlug}/${regionSlug}`;
  let bucket = acc.byRegion.get(key);
  if (!bucket) {
    bucket = {
      countrySlug,
      countryName: row.offer.country.trim(),
      regionSlug,
      regionName: row.offer.region.trim(),
      airports: new Set<string>(),
      slice: createSeoSliceStreamAccumulator(
        SEO_GEO_TOP_OFFERS_LIMIT,
        'default',
        SEO_GEO_TOP_OFFERS_LIMIT,
      ),
    };
    acc.byRegion.set(key, bucket);
  }
  bucket.airports.add(row.offer.originIata);
  addRowToSeoSliceStream(bucket.slice, row);
}

function addRowToThemeSeo(
  acc: SeoSummaryStreamAccumulator,
  theme: SeoThemeId,
  row: EncodedV2OfferRow,
): void {
  if (!matchesSeoTheme(row, theme)) return;
  const themeAcc = acc.byTheme.get(theme);
  if (themeAcc) addRowToSeoSliceStream(themeAcc, row);
}

export function addRowToSeoSummaryStream(
  acc: SeoSummaryStreamAccumulator,
  row: EncodedV2OfferRow,
): void {
  addRowToSeoSliceStream(acc.overall, row);
  addRowToCountrySeo(acc, row);
  addRowToRegionSeo(acc, row);
  SEO_THEME_IDS.forEach((theme) => addRowToThemeSeo(acc, theme, row));
}

function compareSliceRankDesc(
  aKey: string,
  a: Pick<HolidayV2SeoSliceSummary, 'offerCount' | 'minPricePln'>,
  bKey: string,
  b: Pick<HolidayV2SeoSliceSummary, 'offerCount' | 'minPricePln'>,
): number {
  if (b.offerCount !== a.offerCount) return b.offerCount - a.offerCount;
  const aMin = a.minPricePln ?? Number.MAX_SAFE_INTEGER;
  const bMin = b.minPricePln ?? Number.MAX_SAFE_INTEGER;
  if (aMin !== bMin) return aMin - bMin;
  return compareAscii(aKey, bKey);
}

function selectTopRankedKeys<
  T extends Pick<HolidayV2SeoSliceSummary, 'offerCount' | 'minPricePln'>,
>(entries: ReadonlyArray<readonly [string, T]>, limit: number): Set<string> {
  const ranked = [...entries]
    .sort((a, b) => compareSliceRankDesc(a[0], a[1], b[0], b[1]))
    .slice(0, limit)
    .map(([key]) => key);
  return new Set(ranked);
}

function finalizeRegionsMap(
  byRegion: ReadonlyMap<string, RegionStreamBucket>,
): Record<string, HolidayV2SeoRegionSummary> {
  const rawEntries = [...byRegion.entries()].map(
    ([key, bucket]): readonly [string, HolidayV2SeoRegionSummary] => [
      key,
      {
        countrySlug: bucket.countrySlug,
        countryName: bucket.countryName,
        regionSlug: bucket.regionSlug,
        regionName: bucket.regionName,
        airports: [...bucket.airports].sort(compareAscii),
        ...finalizeSeoSliceStream(bucket.slice),
      },
    ],
  );
  const keepTopOffersKeys = selectTopRankedKeys(rawEntries, MAX_SEO_REGION_TOP_OFFERS_ENTRIES);
  const out: Record<string, HolidayV2SeoRegionSummary> = {};
  rawEntries
    .sort((a, b) => compareAscii(a[0], b[0]))
    .forEach(([key, entry]) => {
      out[key] = keepTopOffersKeys.has(key) ? entry : { ...entry, topOffers: [] };
    });
  return out;
}

function finalizeAirportCountriesMap(
  raw: Readonly<Record<string, HolidayV2SeoAirportCountrySummary>>,
): Record<string, HolidayV2SeoAirportCountrySummary> {
  const entries = Object.entries(raw) as Array<
    readonly [string, HolidayV2SeoAirportCountrySummary]
  >;
  const keepTopOffersKeys = selectTopRankedKeys(
    entries,
    MAX_SEO_AIRPORT_COUNTRY_TOP_OFFERS_ENTRIES,
  );
  const out: Record<string, HolidayV2SeoAirportCountrySummary> = {};
  entries
    .sort((a, b) => compareAscii(a[0], b[0]))
    .forEach(([key, entry]) => {
      out[key] = keepTopOffersKeys.has(key) ? entry : { ...entry, topOffers: [] };
    });
  return out;
}

export function finalizeSeoSummaryStream(
  acc: SeoSummaryStreamAccumulator,
  totalOffers: number,
  totalHotels: number,
  activeSources: readonly HolidaySourceHost[],
  options: HolidayV2BuildOptions,
): HolidayV2SeoSummary {
  const byCountry: Record<string, HolidayV2SeoSliceSummary> = {};
  const sortedSlugs = [...acc.byCountry.keys()].sort(compareAscii);
  for (const slug of sortedSlugs) {
    byCountry[slug] = finalizeSeoSliceStream(acc.byCountry.get(slug)!);
  }
  const byTheme: Record<string, HolidayV2SeoSliceSummary> = {};
  for (const theme of SEO_THEME_IDS) {
    byTheme[theme] = finalizeSeoSliceStream(acc.byTheme.get(theme)!);
  }
  const overall = finalizeSeoSliceStream(acc.overall);
  return {
    v: 2,
    gen: options.gen,
    updatedAt: options.updatedAt,
    totalOffers,
    totalHotels,
    activeOrigins: Object.keys(acc.byOrigin).length,
    activeSources,
    verifiedDropCount: overall.verifiedDropCount ?? 0,
    overall,
    byOrigin: acc.byOrigin,
    byCountry,
    byTheme,
    byRegion: finalizeRegionsMap(acc.byRegion),
    byAirportCountry: finalizeAirportCountriesMap(acc.byAirportCountry),
  };
}
