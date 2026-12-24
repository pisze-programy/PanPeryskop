import {
  HOLIDAY_AIRPORTS,
  type HolidayOfferWire,
  type HolidayV2SeoAirportCountrySummary,
  type HolidayV2SeoRegionSummary,
  type HolidayV2SeoSliceSummary,
  type HolidayV2SeoSummary,
} from '../../../config/holidays';
import {
  formatHolidaySourcesComma,
  formatHolidaySourcesPl,
  resolveActiveHolidaySources,
} from '../../domain/holidaySources';
import { slugifyPl } from '../../domain/polish';
import type { HolidayOriginSnapshot, LiveSiteData } from '../../domain/types';
import {
  buildRegionsForCountry,
  cheapestMonth,
  cheapestMonthFromSummaries,
  collectUsableOffers,
  countVerifiedDrops,
  highestOfferRating,
  insertDedupedOffer,
  maxOfferPrice,
  mergeAirportRoutesForCountry,
  mergeOfferLists,
  mergeRegionsForCountry,
  minAllInclusivePrice,
  minOfferPrice,
  pushGroupedOffer,
  resolveSliceBoards,
  resolveSliceMonths,
  summarizeByBoard,
  summarizeByMonth,
} from './aggregations';
import {
  CURATED_COUNTRY_SLUGS,
  CURATED_WAKACJE_COUNTRIES,
  WAKACJE_AIRPORT_BY_CODE,
  WAKACJE_AIRPORTS,
  type WakacjeAirportMeta,
  type WakacjeThemeId,
} from './grammar';
import { isReservedWakacjeSlug } from './links';
import {
  compareBestOffers,
  compareDealOffers,
  compareFamilyOffers,
  isDealOffer,
  isExoticOffer,
  isFamilyOffer,
  isLastMinuteOffer,
  isRoundTripOffer,
  isUsableOffer,
  LAST_MINUTE_MAX_DAYS,
  matchesTheme,
  offerArbitrageSaving,
  safeOfferLaunchUrl,
  selectDiverseOffers,
} from './offerValidation';
import {
  buildThemeCountriesFromSlice,
  collectSummaryOffers,
  indexSummaryAirportCountriesByCountry,
  indexSummaryCountries,
  indexSummaryRegionsByCountry,
  lookupOriginSlice,
  lookupThemeSlice,
  summaryTimestampIso,
  type SummaryCountryEntry,
} from './summaryAdapter';
import type {
  AirportRouteSummary,
  AirportSummary,
  BoardPriceSummary,
  CountrySummary,
  MonthPriceSummary,
  RegionSummary,
  ThemeSummary,
  WakacjeDataset,
} from './types';

export {
  buildRegionsForCountry,
  cheapestMonth,
  cheapestMonthFromSummaries,
  compareBestOffers,
  compareDealOffers,
  compareFamilyOffers,
  highestOfferRating,
  isDealOffer,
  isExoticOffer,
  isFamilyOffer,
  isLastMinuteOffer,
  isRoundTripOffer,
  isUsableOffer,
  LAST_MINUTE_MAX_DAYS,
  matchesTheme,
  maxOfferPrice,
  minAllInclusivePrice,
  minOfferPrice,
  offerArbitrageSaving,
  safeOfferLaunchUrl,
  selectDiverseOffers,
  summarizeByBoard,
  summarizeByMonth,
};
export type {
  AirportRouteSummary,
  AirportSummary,
  BoardPriceSummary,
  CountrySummary,
  MonthPriceSummary,
  RegionSummary,
  ThemeSummary,
  WakacjeDataset,
};

export const MIN_COUNTRY_OFFERS = 2;
export const MIN_REGION_OFFERS = 5;
export const MAX_REGION_PAGES = 50;
export const MIN_AIRPORT_COUNTRY_OFFERS = 5;
export const MAX_AIRPORT_COUNTRY_PAGES = 120;

interface CountryBucket {
  name: string;
  offers: HolidayOfferWire[];
}

function appendSnapshotOffers(
  map: Map<string, HolidayOfferWire>,
  snap: HolidayOriginSnapshot | undefined,
): void {
  if (!snap || !Array.isArray(snap.offers)) return;
  snap.offers.forEach((offer) => insertDedupedOffer(map, offer));
}

function collectDeduplicatedOffers(
  data: LiveSiteData,
  summary: HolidayV2SeoSummary | null,
): HolidayOfferWire[] {
  const byId = new Map<string, HolidayOfferWire>();
  if (summary) collectSummaryOffers(summary).forEach((offer) => insertDedupedOffer(byId, offer));
  WAKACJE_AIRPORTS.forEach((airport) => appendSnapshotOffers(byId, data.holidaysByOrigin[airport.code]));
  appendSnapshotOffers(byId, data.holidaysByOrigin.ALL);
  const extraKeys = Object.keys(data.holidaysByOrigin).filter(
    (key) => key !== 'ALL' && !WAKACJE_AIRPORT_BY_CODE.has(key),
  );
  extraKeys.forEach((key) => appendSnapshotOffers(byId, data.holidaysByOrigin[key]));
  return Array.from(byId.values());
}

function latestSnapshotTimestamp(
  data: LiveSiteData,
  summary: HolidayV2SeoSummary | null,
  isDisabled: boolean,
): string {
  if (isDisabled) return data.generatedAt;
  const summaryIso = summaryTimestampIso(summary);
  if (summaryIso) return summaryIso;
  const stamps = Object.values(data.holidaysByOrigin)
    .map((snap) => snap.updatedAt)
    .filter((ts): ts is number => typeof ts === 'number' && Number.isFinite(ts) && ts > 0);
  if (stamps.length === 0) return data.generatedAt;
  return new Date(Math.max(...stamps)).toISOString();
}

function recordCountryOffer(grouped: Map<string, CountryBucket>, offer: HolidayOfferWire): void {
  const slug = slugifyPl(offer.c);
  if (isReservedWakacjeSlug(slug)) return;
  const existing = grouped.get(slug);
  if (!existing) {
    grouped.set(slug, { name: offer.c.trim(), offers: [offer] });
    return;
  }
  existing.offers.push(offer);
}

function resolveCountryNameFromSlices(
  slug: string,
  summaryEntry: SummaryCountryEntry | undefined,
  bucket: CountryBucket | undefined,
  summaryRegions: ReadonlyMap<string, HolidayV2SeoRegionSummary> | undefined,
  summaryRoutes: ReadonlyMap<string, HolidayV2SeoAirportCountrySummary> | undefined,
): string {
  if (summaryEntry?.name) return summaryEntry.name;
  if (bucket?.name) return bucket.name;
  const firstRegion = summaryRegions?.values().next().value as HolidayV2SeoRegionSummary | undefined;
  if (firstRegion?.countryName) return firstRegion.countryName.trim();
  const firstRoute = summaryRoutes?.values().next().value as HolidayV2SeoAirportCountrySummary | undefined;
  if (firstRoute?.countryName) return firstRoute.countryName.trim();
  return slug;
}

function buildSingleCountrySummary(
  slug: string,
  bucket: CountryBucket | undefined,
  summaryEntry: SummaryCountryEntry | undefined,
  summaryRegions: ReadonlyMap<string, HolidayV2SeoRegionSummary> | undefined,
  summaryRoutes: ReadonlyMap<string, HolidayV2SeoAirportCountrySummary> | undefined,
): CountrySummary | null {
  const slice = summaryEntry?.slice;
  const offers = slice
    ? mergeOfferLists(collectUsableOffers(slice.topOffers), bucket?.offers ?? [])
    : bucket?.offers ?? [];
  const name = resolveCountryNameFromSlices(slug, summaryEntry, bucket, summaryRegions, summaryRoutes);
  const regions = mergeRegionsForCountry(name, slug, offers, summaryRegions);
  const airports = mergeAirportRoutesForCountry(name, slug, offers, summaryRoutes);
  const fallbackCount = Math.max(
    offers.length,
    airports.reduce((sum, route) => sum + route.offerCount, 0),
  );
  const offerCount = slice ? slice.offerCount : fallbackCount;
  if (offerCount <= 0 && offers.length === 0) return null;
  return {
    name,
    slug,
    curated: CURATED_COUNTRY_SLUGS.has(slug),
    offers,
    offerCount,
    hotelCount: slice ? slice.hotelCount : null,
    minPrice: slice?.minPricePln ?? minOfferPrice(offers),
    maxPrice: slice?.maxPricePln ?? maxOfferPrice(offers),
    allInclusiveMinPrice: slice?.allInclusiveMinPricePln ?? minAllInclusivePrice(offers),
    topRating: slice?.topRating ?? highestOfferRating(offers),
    months: resolveSliceMonths(slice?.months, offers),
    boards: resolveSliceBoards(slice?.boards, offers),
    regions,
    airports,
  };
}

function buildCountrySummaries(
  allOffers: readonly HolidayOfferWire[],
  summary: HolidayV2SeoSummary | null,
): CountrySummary[] {
  const grouped = new Map<string, CountryBucket>();
  allOffers.forEach((offer) => recordCountryOffer(grouped, offer));
  const summaryCountries = indexSummaryCountries(summary);
  const summaryRegionsByCountry = indexSummaryRegionsByCountry(summary);
  const summaryRoutesByCountry = indexSummaryAirportCountriesByCountry(summary);
  const slugs = new Set([
    ...grouped.keys(),
    ...summaryCountries.keys(),
    ...summaryRegionsByCountry.keys(),
    ...summaryRoutesByCountry.keys(),
  ]);
  return Array.from(slugs)
    .map((slug) =>
      buildSingleCountrySummary(
        slug,
        grouped.get(slug),
        summaryCountries.get(slug),
        summaryRegionsByCountry.get(slug),
        summaryRoutesByCountry.get(slug),
      ),
    )
    .filter((entry): entry is CountrySummary => entry !== null)
    .sort((a, b) => b.offerCount - a.offerCount || (a.minPrice ?? 0) - (b.minPrice ?? 0) || a.slug.localeCompare(b.slug));
}

function buildOfflineCountries(): CountrySummary[] {
  return CURATED_WAKACJE_COUNTRIES.map((item) => ({
    name: item.name,
    slug: item.slug,
    curated: true,
    offers: [],
    offerCount: 0,
    hotelCount: null,
    minPrice: null,
    maxPrice: null,
    allInclusiveMinPrice: null,
    topRating: null,
    months: [],
    boards: [],
    regions: [],
    airports: [],
  }));
}

function pushAirportRoute(
  map: Map<string, AirportRouteSummary[]>,
  route: AirportRouteSummary,
): void {
  const list = map.get(route.airport.code);
  if (list) list.push(route);
  else map.set(route.airport.code, [route]);
}

function buildSingleAirportSummary(
  airport: WakacjeAirportMeta,
  offersByCode: Map<string, HolidayOfferWire[]>,
  routesByCode: Map<string, AirportRouteSummary[]>,
  summary: HolidayV2SeoSummary | null,
): AirportSummary {
  const slice = lookupOriginSlice(summary, airport.code);
  const pooled = offersByCode.get(airport.code) ?? [];
  const offers = slice ? mergeOfferLists(collectUsableOffers(slice.topOffers), pooled) : pooled;
  const routes = (routesByCode.get(airport.code) ?? []).sort(
    (a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.countrySlug.localeCompare(b.countrySlug),
  );
  return {
    airport,
    offers,
    offerCount: slice ? slice.offerCount : offers.length,
    hotelCount: slice ? slice.hotelCount : null,
    minPrice: slice?.minPricePln ?? minOfferPrice(offers),
    maxPrice: slice?.maxPricePln ?? maxOfferPrice(offers),
    allInclusiveMinPrice: slice?.allInclusiveMinPricePln ?? minAllInclusivePrice(offers),
    months: resolveSliceMonths(slice?.months, offers),
    boards: resolveSliceBoards(slice?.boards, offers),
    countries: routes,
  };
}

function buildAirportSummaries(
  allOffers: readonly HolidayOfferWire[],
  countries: readonly CountrySummary[],
  summary: HolidayV2SeoSummary | null,
): AirportSummary[] {
  const offersByCode = new Map<string, HolidayOfferWire[]>();
  allOffers.forEach((offer) => pushGroupedOffer(offersByCode, offer.or, offer));
  const routesByCode = new Map<string, AirportRouteSummary[]>();
  countries.flatMap((country) => country.airports).forEach((route) => pushAirportRoute(routesByCode, route));
  return WAKACJE_AIRPORTS.map((airport) =>
    buildSingleAirportSummary(airport, offersByCode, routesByCode, summary),
  );
}

function shouldPublishCountry(country: CountrySummary): boolean {
  if (country.offerCount >= MIN_COUNTRY_OFFERS) return true;
  return country.curated && country.offerCount >= 1;
}

function selectPublishedRegions(countries: readonly CountrySummary[]): RegionSummary[] {
  return countries
    .flatMap((country) => country.regions.filter((region) => region.offerCount >= MIN_REGION_OFFERS))
    .sort((a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.key.localeCompare(b.key))
    .slice(0, MAX_REGION_PAGES);
}

function selectPublishedAirportCountries(countries: readonly CountrySummary[]): AirportRouteSummary[] {
  return countries
    .flatMap((country) => country.airports.filter((route) => route.offerCount >= MIN_AIRPORT_COUNTRY_OFFERS))
    .sort((a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.key.localeCompare(b.key))
    .slice(0, MAX_AIRPORT_COUNTRY_PAGES);
}

function summarizeCountriesFromOffers(
  offers: readonly HolidayOfferWire[],
  countryBySlug: ReadonlyMap<string, CountrySummary>,
): CountrySummary[] {
  const bySlug = new Map<string, HolidayOfferWire[]>();
  offers.forEach((offer) => {
    const slug = slugifyPl(offer.c);
    if (!isReservedWakacjeSlug(slug)) pushGroupedOffer(bySlug, slug, offer);
  });
  return Array.from(bySlug.entries())
    .map(([slug, list]) => {
      const parent = countryBySlug.get(slug);
      return {
        name: parent?.name ?? list[0].c.trim(),
        slug,
        curated: parent?.curated ?? CURATED_COUNTRY_SLUGS.has(slug),
        offers: list,
        offerCount: list.length,
        hotelCount: null,
        minPrice: minOfferPrice(list),
        maxPrice: maxOfferPrice(list),
        allInclusiveMinPrice: minAllInclusivePrice(list),
        topRating: parent?.topRating ?? highestOfferRating(list),
        months: summarizeByMonth(list),
        boards: summarizeByBoard(list),
        regions: [],
        airports: [],
      };
    })
    .sort((a, b) => b.offerCount - a.offerCount || (a.minPrice ?? 0) - (b.minPrice ?? 0) || a.slug.localeCompare(b.slug));
}

function buildThemeSummary(
  themeId: WakacjeThemeId,
  allOffers: readonly HolidayOfferWire[],
  todayIso: string,
  summary: HolidayV2SeoSummary | null,
  countryBySlug: ReadonlyMap<string, CountrySummary>,
): ThemeSummary {
  const matched = allOffers.filter((offer) => matchesTheme(offer, themeId, todayIso));
  const slice: HolidayV2SeoSliceSummary | null = lookupThemeSlice(summary, themeId);
  const offers = slice ? mergeOfferLists(collectUsableOffers(slice.topOffers), matched) : matched;
  const fullCountries = buildThemeCountriesFromSlice(slice, countryBySlug);
  const countries =
    fullCountries.length > 0 ? fullCountries : summarizeCountriesFromOffers(offers, countryBySlug);
  return {
    offers,
    offerCount: slice ? slice.offerCount : offers.length,
    hotelCount: slice ? slice.hotelCount : null,
    minPrice: slice?.minPricePln ?? minOfferPrice(offers),
    maxPrice: slice?.maxPricePln ?? maxOfferPrice(offers),
    allInclusiveMinPrice: slice?.allInclusiveMinPricePln ?? minAllInclusivePrice(offers),
    topRating: slice?.topRating ?? highestOfferRating(offers),
    verifiedDropCount: slice?.verifiedDropCount ?? countVerifiedDrops(offers),
    months: resolveSliceMonths(slice?.months, offers),
    boards: resolveSliceBoards(slice?.boards, offers),
    countries,
  };
}

function buildThemeSummaries(
  allOffers: readonly HolidayOfferWire[],
  todayIso: string,
  summary: HolidayV2SeoSummary | null,
  countryBySlug: ReadonlyMap<string, CountrySummary>,
): Record<WakacjeThemeId, ThemeSummary> {
  return {
    'all-inclusive': buildThemeSummary('all-inclusive', allOffers, todayIso, summary, countryBySlug),
    'last-minute': buildThemeSummary('last-minute', allOffers, todayIso, summary, countryBySlug),
    egzotyka: buildThemeSummary('egzotyka', allOffers, todayIso, summary, countryBySlug),
    objazdowe: buildThemeSummary('objazdowe', allOffers, todayIso, summary, countryBySlug),
    'dla-rodzin': buildThemeSummary('dla-rodzin', allOffers, todayIso, summary, countryBySlug),
    okazje: buildThemeSummary('okazje', allOffers, todayIso, summary, countryBySlug),
  };
}

function extractThemeOfferLists(
  summaries: Record<WakacjeThemeId, ThemeSummary>,
): Record<WakacjeThemeId, HolidayOfferWire[]> {
  return {
    'all-inclusive': summaries['all-inclusive'].offers,
    'last-minute': summaries['last-minute'].offers,
    egzotyka: summaries.egzotyka.offers,
    objazdowe: summaries.objazdowe.offers,
    'dla-rodzin': summaries['dla-rodzin'].offers,
    okazje: summaries.okazje.offers,
  };
}

function resolveOverallTopOffers(
  summary: HolidayV2SeoSummary | null,
  allOffers: readonly HolidayOfferWire[],
): HolidayOfferWire[] {
  if (!summary) return [...allOffers];
  const primary = collectUsableOffers(summary.overall.topOffers);
  return primary.length > 0 ? primary : [...allOffers];
}

function resolveTotalOfferCount(
  summary: HolidayV2SeoSummary | null,
  allOffers: readonly HolidayOfferWire[],
): number {
  if (!summary) return allOffers.length;
  return summary.totalOffers > 0 ? summary.totalOffers : summary.overall.offerCount;
}

function resolveActiveOriginCount(
  summary: HolidayV2SeoSummary | null,
  airports: readonly AirportSummary[],
): number {
  if (summary && summary.activeOrigins > 0) return summary.activeOrigins;
  const liveAirports = airports.filter((item) => item.offerCount > 0).length;
  return liveAirports > 0 ? liveAirports : HOLIDAY_AIRPORTS.length;
}

function resolveVerifiedDropCount(
  summary: HolidayV2SeoSummary | null,
  allOffers: readonly HolidayOfferWire[],
): number {
  if (summary?.verifiedDropCount !== undefined) return summary.verifiedDropCount;
  if (summary?.overall.verifiedDropCount !== undefined) return summary.overall.verifiedDropCount;
  return countVerifiedDrops(allOffers);
}

export function buildWakacjeDataset(data: LiveSiteData): WakacjeDataset {
  const isDisabled = data.holidaysDisabled === true || data.holidaysManifest?.enabled === false;
  const disabledMessage = isDisabled
    ? data.holidaysDisabledMessage ?? data.holidaysManifest?.disabledMessage ?? null
    : null;
  const summary = isDisabled ? null : data.holidaySummary ?? null;
  const todayIso = data.generatedAt.slice(0, 10);
  const updatedAtIso = latestSnapshotTimestamp(data, summary, isDisabled);
  const allOffers = isDisabled ? [] : collectDeduplicatedOffers(data, summary);
  const totalOfferCount = resolveTotalOfferCount(summary, allOffers);
  const isLive = !isDisabled && (totalOfferCount > 0 || allOffers.length > 0);
  const countries = isLive ? buildCountrySummaries(allOffers, summary) : buildOfflineCountries();
  const countryBySlug = new Map(countries.map((item) => [item.slug, item]));
  const publishedCountries = isLive ? countries.filter(shouldPublishCountry) : countries;
  const publishedRegions = isLive ? selectPublishedRegions(publishedCountries) : [];
  const publishedAirportCountries = isLive ? selectPublishedAirportCountries(publishedCountries) : [];
  const airports = buildAirportSummaries(allOffers, countries, summary);
  const themeSummaries = buildThemeSummaries(allOffers, todayIso, summary, countryBySlug);
  const activeSources = resolveActiveHolidaySources(summary?.activeSources);

  return {
    todayIso,
    lastmod: updatedAtIso.slice(0, 10),
    generatedAt: data.generatedAt,
    updatedAtIso,
    isLive,
    isDisabled,
    disabledMessage,
    activeOriginCount: resolveActiveOriginCount(summary, airports),
    holidaySummary: summary,
    activeSources,
    sourcesLabel: formatHolidaySourcesPl(activeSources),
    sourcesCommaLabel: formatHolidaySourcesComma(activeSources),
    totalOfferCount,
    totalHotelCount: summary ? summary.totalHotels : null,
    allOffers,
    overallTopOffers: resolveOverallTopOffers(summary, allOffers),
    overallMonths: resolveSliceMonths(summary?.overall.months, allOffers),
    overallBoards: resolveSliceBoards(summary?.overall.boards, allOffers),
    minPrice: summary?.overall.minPricePln ?? minOfferPrice(allOffers),
    maxPrice: summary?.overall.maxPricePln ?? maxOfferPrice(allOffers),
    allInclusiveMinPrice: summary?.overall.allInclusiveMinPricePln ?? minAllInclusivePrice(allOffers),
    verifiedDropCount: resolveVerifiedDropCount(summary, allOffers),
    themeOffers: extractThemeOfferLists(themeSummaries),
    themeSummaries,
    airports,
    airportByCode: new Map(airports.map((item) => [item.airport.code, item])),
    countries,
    countryBySlug,
    publishedCountries,
    publishedCountrySlugs: new Set(publishedCountries.map((item) => item.slug)),
    publishedRegions,
    publishedRegionKeys: new Set(publishedRegions.map((item) => item.key)),
    publishedAirportCountries,
    publishedAirportCountryKeys: new Set(publishedAirportCountries.map((item) => item.key)),
  };
}
