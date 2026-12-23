import { isAllowedHolidayOfferUrl, type HolidaySourceHost } from '../../../config/holidayProviders';
import {
  computeDaysUntilDeparture,
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_EXOTIC,
  TG_FAMILY,
  TG_ROUND_TRIP,
} from '../../../config/holidaySignals';
import {
  isExoticCountry,
  KNOWN_ORIGIN_IATAS,
  type BoardGroup,
  type HolidayOfferWire,
  type HolidayV2SeoMonthStat,
  type HolidayV2SeoSliceSummary,
  type HolidayV2SeoSummary,
} from '../../../config/holidays';
import { slugifyPl } from '../../domain/polish';
import type { HolidayOriginSnapshot, LiveSiteData } from '../../domain/types';
import {
  CURATED_COUNTRY_SLUGS,
  CURATED_WAKACJE_COUNTRIES,
  WAKACJE_AIRPORT_BY_CODE,
  WAKACJE_AIRPORTS,
  WAKACJE_BOARD_QUERY_TOKEN,
  type WakacjeAirportMeta,
  type WakacjeThemeId,
} from './grammar';
import { isReservedWakacjeSlug } from './links';
import {
  formatHolidaySourcesComma,
  formatHolidaySourcesPl,
  resolveActiveHolidaySources,
} from './sourcesLabel';
import {
  collectSummaryOffers,
  convertSummaryMonths,
  indexSummaryCountries,
  lookupOriginSlice,
  lookupThemeSlice,
  summaryTimestampIso,
  type SummaryCountryEntry,
} from './summaryAdapter';

export const MIN_COUNTRY_OFFERS = 2;
export const MIN_REGION_OFFERS = 5;
export const MAX_REGION_PAGES = 50;
export const MIN_AIRPORT_COUNTRY_OFFERS = 5;
export const MAX_AIRPORT_COUNTRY_PAGES = 120;
export const LAST_MINUTE_MAX_DAYS = 14;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BOARD_ORDER: readonly BoardGroup[] = ['all_inclusive', 'fb', 'hb', 'bb', 'ro', 'prog'];

export interface BoardPriceSummary {
  group: BoardGroup;
  count: number;
  minPrice: number;
}

export interface MonthPriceSummary {
  yearMonth: string;
  monthNumber: number;
  count: number;
  minPrice: number;
}

export interface ThemeSummary {
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
  months: MonthPriceSummary[];
}

export interface RegionSummary {
  name: string;
  slug: string;
  countryName: string;
  countrySlug: string;
  key: string;
  offers: HolidayOfferWire[];
  offerCount: number;
  minPrice: number;
  maxPrice: number;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
  airports: string[];
}

export interface CountrySummary {
  name: string;
  slug: string;
  curated: boolean;
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
  months: MonthPriceSummary[];
  regions: RegionSummary[];
  airports: AirportRouteSummary[];
}

export interface AirportRouteSummary {
  airport: WakacjeAirportMeta;
  countryName: string;
  countrySlug: string;
  key: string;
  offers: HolidayOfferWire[];
  offerCount: number;
  minPrice: number;
  maxPrice: number;
  allInclusiveMinPrice: number | null;
  topRating: number | null;
}

export interface AirportSummary {
  airport: WakacjeAirportMeta;
  offers: HolidayOfferWire[];
  offerCount: number;
  hotelCount: number | null;
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  months: MonthPriceSummary[];
  countries: AirportRouteSummary[];
}

export interface WakacjeDataset {
  todayIso: string;
  lastmod: string;
  generatedAt: string;
  updatedAtIso: string;
  isLive: boolean;
  holidaySummary: HolidayV2SeoSummary | null;
  activeSources: readonly HolidaySourceHost[];
  sourcesLabel: string;
  sourcesCommaLabel: string;
  totalOfferCount: number;
  totalHotelCount: number | null;
  allOffers: HolidayOfferWire[];
  overallTopOffers: HolidayOfferWire[];
  overallMonths: MonthPriceSummary[];
  minPrice: number | null;
  maxPrice: number | null;
  allInclusiveMinPrice: number | null;
  verifiedDropCount: number;
  themeOffers: Record<WakacjeThemeId, HolidayOfferWire[]>;
  themeSummaries: Record<WakacjeThemeId, ThemeSummary>;
  airports: AirportSummary[];
  airportByCode: Map<string, AirportSummary>;
  countries: CountrySummary[];
  countryBySlug: Map<string, CountrySummary>;
  publishedCountries: CountrySummary[];
  publishedCountrySlugs: Set<string>;
  publishedRegions: RegionSummary[];
  publishedRegionKeys: Set<string>;
  publishedAirportCountries: AirportRouteSummary[];
  publishedAirportCountryKeys: Set<string>;
}

function isUsableOffer(offer: HolidayOfferWire): boolean {
  if (!offer || typeof offer.id !== 'string' || !offer.id.trim()) return false;
  if (typeof offer.h !== 'string' || !offer.h.trim()) return false;
  if (typeof offer.c !== 'string' || !offer.c.trim()) return false;
  if (typeof offer.r !== 'string' || !offer.r.trim()) return false;
  if (typeof offer.z !== 'number' || !Number.isFinite(offer.z) || offer.z <= 0) return false;
  return typeof offer.or === 'string' && KNOWN_ORIGIN_IATAS.has(offer.or.toUpperCase());
}

function normalizeOfferOrigin(offer: HolidayOfferWire): HolidayOfferWire {
  const upper = offer.or.toUpperCase();
  return upper === offer.or ? offer : { ...offer, or: upper };
}

function insertDedupedOffer(map: Map<string, HolidayOfferWire>, raw: HolidayOfferWire): void {
  if (!isUsableOffer(raw)) return;
  const offer = normalizeOfferOrigin(raw);
  const existing = map.get(offer.id);
  if (!existing || offer.sc > existing.sc) map.set(offer.id, offer);
}

function collectUsableOffers(rawOffers: readonly HolidayOfferWire[]): HolidayOfferWire[] {
  const byId = new Map<string, HolidayOfferWire>();
  rawOffers.forEach((offer) => insertDedupedOffer(byId, offer));
  return Array.from(byId.values());
}

function mergeOfferLists(
  primary: readonly HolidayOfferWire[],
  secondary: readonly HolidayOfferWire[],
): HolidayOfferWire[] {
  const byId = new Map<string, HolidayOfferWire>();
  primary.forEach((offer) => insertDedupedOffer(byId, offer));
  secondary.forEach((offer) => insertDedupedOffer(byId, offer));
  return Array.from(byId.values());
}

function appendSnapshotOffers(map: Map<string, HolidayOfferWire>, snap: HolidayOriginSnapshot | undefined): void {
  if (!snap || !Array.isArray(snap.offers)) return;
  snap.offers.forEach((offer) => insertDedupedOffer(map, offer));
}

function collectDeduplicatedOffers(data: LiveSiteData, summary: HolidayV2SeoSummary | null): HolidayOfferWire[] {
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

function latestSnapshotTimestamp(data: LiveSiteData, summary: HolidayV2SeoSummary | null): string {
  const summaryIso = summaryTimestampIso(summary);
  if (summaryIso) return summaryIso;
  const stamps = Object.values(data.holidaysByOrigin)
    .map((snap) => snap.updatedAt)
    .filter((ts): ts is number => typeof ts === 'number' && Number.isFinite(ts) && ts > 0);
  if (stamps.length === 0) return data.generatedAt;
  return new Date(Math.max(...stamps)).toISOString();
}

export function safeOfferLaunchUrl(offer: HolidayOfferWire): string | null {
  if (!isAllowedHolidayOfferUrl(offer.u, offer.sh)) return null;
  if (offer.sh !== 'wakacje.pl') return offer.u;
  if (!ISO_DATE_RE.test(offer.d) || offer.n <= 0) return offer.u;
  const airport = WAKACJE_AIRPORT_BY_CODE.get(offer.or);
  if (!airport) return offer.u;
  const boardToken = WAKACJE_BOARD_QUERY_TOKEN[offer.b];
  return `${offer.u}?od-${offer.d},${offer.n}-dni,${boardToken},${airport.wakacjeQueryToken}`;
}

export function offerArbitrageSaving(offer: HolidayOfferWire): number {
  if (!offer.oc || offer.oc < 2 || !offer.mp || offer.mp <= offer.z) return 0;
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

export function matchesTheme(offer: HolidayOfferWire, themeId: WakacjeThemeId, todayIso: string): boolean {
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

export function minOfferPrice(offers: readonly HolidayOfferWire[]): number | null {
  if (offers.length === 0) return null;
  return offers.reduce((min, offer) => (offer.z < min ? offer.z : min), offers[0].z);
}

export function maxOfferPrice(offers: readonly HolidayOfferWire[]): number | null {
  if (offers.length === 0) return null;
  return offers.reduce((max, offer) => (offer.z > max ? offer.z : max), offers[0].z);
}

export function minAllInclusivePrice(offers: readonly HolidayOfferWire[]): number | null {
  return minOfferPrice(offers.filter((offer) => offer.b === 'all_inclusive'));
}

export function highestOfferRating(offers: readonly HolidayOfferWire[]): number | null {
  const ratings = offers.map((offer) => offer.rt).filter((rt): rt is number => rt !== undefined);
  if (ratings.length === 0) return null;
  return ratings.reduce((best, value) => (value > best ? value : best), ratings[0]);
}

function recordBoardOffer(
  buckets: Map<BoardGroup, { count: number; minPrice: number }>,
  offer: HolidayOfferWire,
): void {
  const prev = buckets.get(offer.b);
  if (!prev) {
    buckets.set(offer.b, { count: 1, minPrice: offer.z });
    return;
  }
  prev.count += 1;
  if (offer.z < prev.minPrice) prev.minPrice = offer.z;
}

export function summarizeByBoard(offers: readonly HolidayOfferWire[]): BoardPriceSummary[] {
  const buckets = new Map<BoardGroup, { count: number; minPrice: number }>();
  offers.forEach((offer) => recordBoardOffer(buckets, offer));
  return BOARD_ORDER.map((group) => {
    const entry = buckets.get(group);
    return entry ? { group, count: entry.count, minPrice: entry.minPrice } : null;
  }).filter((item): item is BoardPriceSummary => item !== null);
}

function recordMonthOffer(
  buckets: Map<string, { monthNumber: number; count: number; minPrice: number }>,
  offer: HolidayOfferWire,
): void {
  if (!ISO_DATE_RE.test(offer.d)) return;
  const yearMonth = offer.d.slice(0, 7);
  const monthNumber = Number(offer.d.slice(5, 7));
  const prev = buckets.get(yearMonth);
  if (!prev) {
    buckets.set(yearMonth, { monthNumber, count: 1, minPrice: offer.z });
    return;
  }
  prev.count += 1;
  if (offer.z < prev.minPrice) prev.minPrice = offer.z;
}

export function summarizeByMonth(offers: readonly HolidayOfferWire[]): MonthPriceSummary[] {
  const buckets = new Map<string, { monthNumber: number; count: number; minPrice: number }>();
  offers.forEach((offer) => recordMonthOffer(buckets, offer));
  return Array.from(buckets.entries())
    .map(([yearMonth, entry]) => ({ yearMonth, ...entry }))
    .sort((a, b) => a.yearMonth.localeCompare(b.yearMonth));
}

function resolveSliceMonths(
  stats: readonly HolidayV2SeoMonthStat[] | undefined,
  offers: readonly HolidayOfferWire[],
): MonthPriceSummary[] {
  const converted = stats ? convertSummaryMonths(stats) : [];
  return converted.length > 0 ? converted : summarizeByMonth(offers);
}

export function cheapestMonthFromSummaries(months: readonly MonthPriceSummary[]): MonthPriceSummary | null {
  if (months.length === 0) return null;
  return [...months].sort((a, b) => a.minPrice - b.minPrice || b.count - a.count)[0];
}

export function cheapestMonth(offers: readonly HolidayOfferWire[]): MonthPriceSummary | null {
  return cheapestMonthFromSummaries(summarizeByMonth(offers));
}

interface RegionBucket {
  name: string;
  offers: HolidayOfferWire[];
  airports: Set<string>;
}

function recordRegionOffer(grouped: Map<string, RegionBucket>, offer: HolidayOfferWire): void {
  const regionSlug = slugifyPl(offer.r);
  if (!regionSlug) return;
  const existing = grouped.get(regionSlug);
  if (!existing) {
    grouped.set(regionSlug, { name: offer.r.trim(), offers: [offer], airports: new Set([offer.or]) });
    return;
  }
  existing.offers.push(offer);
  existing.airports.add(offer.or);
}

export function buildRegionsForCountry(
  countryName: string,
  countrySlug: string,
  offers: readonly HolidayOfferWire[],
): RegionSummary[] {
  const grouped = new Map<string, RegionBucket>();
  offers.forEach((offer) => recordRegionOffer(grouped, offer));
  return Array.from(grouped.entries())
    .map(([slug, bucket]) => ({
      name: bucket.name,
      slug,
      countryName,
      countrySlug,
      key: `${countrySlug}/${slug}`,
      offers: bucket.offers,
      offerCount: bucket.offers.length,
      minPrice: minOfferPrice(bucket.offers) ?? 0,
      maxPrice: maxOfferPrice(bucket.offers) ?? 0,
      allInclusiveMinPrice: minAllInclusivePrice(bucket.offers),
      topRating: highestOfferRating(bucket.offers),
      airports: Array.from(bucket.airports).sort(),
    }))
    .sort((a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.slug.localeCompare(b.slug));
}

function pushGroupedOffer(map: Map<string, HolidayOfferWire[]>, key: string, offer: HolidayOfferWire): void {
  const list = map.get(key);
  if (list) list.push(offer);
  else map.set(key, [offer]);
}

function buildSingleAirportRoute(
  code: string,
  list: HolidayOfferWire[],
  countryName: string,
  countrySlug: string,
): AirportRouteSummary | null {
  const airport = WAKACJE_AIRPORT_BY_CODE.get(code);
  if (!airport) return null;
  return {
    airport,
    countryName,
    countrySlug,
    key: `${airport.slug}/${countrySlug}`,
    offers: list,
    offerCount: list.length,
    minPrice: minOfferPrice(list) ?? 0,
    maxPrice: maxOfferPrice(list) ?? 0,
    allInclusiveMinPrice: minAllInclusivePrice(list),
    topRating: highestOfferRating(list),
  };
}

function buildAirportRoutesForCountry(
  countryName: string,
  countrySlug: string,
  offers: readonly HolidayOfferWire[],
): AirportRouteSummary[] {
  const grouped = new Map<string, HolidayOfferWire[]>();
  offers.forEach((offer) => pushGroupedOffer(grouped, offer.or, offer));
  return Array.from(grouped.entries())
    .map(([code, list]) => buildSingleAirportRoute(code, list, countryName, countrySlug))
    .filter((route): route is AirportRouteSummary => route !== null)
    .sort((a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.airport.code.localeCompare(b.airport.code));
}

interface CountryBucket {
  name: string;
  offers: HolidayOfferWire[];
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

function buildSingleCountrySummary(
  slug: string,
  bucket: CountryBucket | undefined,
  summaryEntry: SummaryCountryEntry | undefined,
): CountrySummary | null {
  const slice = summaryEntry?.slice;
  const offers = slice
    ? mergeOfferLists(collectUsableOffers(slice.topOffers), bucket?.offers ?? [])
    : bucket?.offers ?? [];
  const offerCount = slice ? slice.offerCount : offers.length;
  if (offerCount <= 0 && offers.length === 0) return null;
  const name = summaryEntry?.name ?? bucket?.name ?? slug;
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
    regions: buildRegionsForCountry(name, slug, offers),
    airports: buildAirportRoutesForCountry(name, slug, offers),
  };
}

function buildCountrySummaries(
  allOffers: readonly HolidayOfferWire[],
  summary: HolidayV2SeoSummary | null,
): CountrySummary[] {
  const grouped = new Map<string, CountryBucket>();
  allOffers.forEach((offer) => recordCountryOffer(grouped, offer));
  const summaryCountries = indexSummaryCountries(summary);
  const slugs = new Set([...grouped.keys(), ...summaryCountries.keys()]);
  return Array.from(slugs)
    .map((slug) => buildSingleCountrySummary(slug, grouped.get(slug), summaryCountries.get(slug)))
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
    regions: [],
    airports: [],
  }));
}

function pushAirportRoute(map: Map<string, AirportRouteSummary[]>, route: AirportRouteSummary): void {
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

function buildThemeSummary(
  themeId: WakacjeThemeId,
  allOffers: readonly HolidayOfferWire[],
  todayIso: string,
  summary: HolidayV2SeoSummary | null,
): ThemeSummary {
  const matched = allOffers.filter((offer) => matchesTheme(offer, themeId, todayIso));
  const slice: HolidayV2SeoSliceSummary | null = lookupThemeSlice(summary, themeId);
  const offers = slice ? mergeOfferLists(collectUsableOffers(slice.topOffers), matched) : matched;
  return {
    offers,
    offerCount: slice ? slice.offerCount : offers.length,
    hotelCount: slice ? slice.hotelCount : null,
    minPrice: slice?.minPricePln ?? minOfferPrice(offers),
    maxPrice: slice?.maxPricePln ?? maxOfferPrice(offers),
    allInclusiveMinPrice: slice?.allInclusiveMinPricePln ?? minAllInclusivePrice(offers),
    topRating: slice?.topRating ?? highestOfferRating(offers),
    months: resolveSliceMonths(slice?.months, offers),
  };
}

function buildThemeSummaries(
  allOffers: readonly HolidayOfferWire[],
  todayIso: string,
  summary: HolidayV2SeoSummary | null,
): Record<WakacjeThemeId, ThemeSummary> {
  return {
    'all-inclusive': buildThemeSummary('all-inclusive', allOffers, todayIso, summary),
    'last-minute': buildThemeSummary('last-minute', allOffers, todayIso, summary),
    egzotyka: buildThemeSummary('egzotyka', allOffers, todayIso, summary),
    objazdowe: buildThemeSummary('objazdowe', allOffers, todayIso, summary),
    'dla-rodzin': buildThemeSummary('dla-rodzin', allOffers, todayIso, summary),
    okazje: buildThemeSummary('okazje', allOffers, todayIso, summary),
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

export function buildWakacjeDataset(data: LiveSiteData): WakacjeDataset {
  const summary = data.holidaySummary ?? null;
  const todayIso = data.generatedAt.slice(0, 10);
  const updatedAtIso = latestSnapshotTimestamp(data, summary);
  const allOffers = collectDeduplicatedOffers(data, summary);
  const totalOfferCount = resolveTotalOfferCount(summary, allOffers);
  const isLive = totalOfferCount > 0 || allOffers.length > 0;
  const countries = isLive ? buildCountrySummaries(allOffers, summary) : buildOfflineCountries();
  const publishedCountries = isLive ? countries.filter(shouldPublishCountry) : countries;
  const publishedRegions = isLive ? selectPublishedRegions(publishedCountries) : [];
  const publishedAirportCountries = isLive ? selectPublishedAirportCountries(publishedCountries) : [];
  const airports = buildAirportSummaries(allOffers, countries, summary);
  const themeSummaries = buildThemeSummaries(allOffers, todayIso, summary);
  const activeSources = resolveActiveHolidaySources(summary?.activeSources);

  return {
    todayIso,
    lastmod: updatedAtIso.slice(0, 10),
    generatedAt: data.generatedAt,
    updatedAtIso,
    isLive,
    holidaySummary: summary,
    activeSources,
    sourcesLabel: formatHolidaySourcesPl(activeSources),
    sourcesCommaLabel: formatHolidaySourcesComma(activeSources),
    totalOfferCount,
    totalHotelCount: summary ? summary.totalHotels : null,
    allOffers,
    overallTopOffers: resolveOverallTopOffers(summary, allOffers),
    overallMonths: resolveSliceMonths(summary?.overall.months, allOffers),
    minPrice: summary?.overall.minPricePln ?? minOfferPrice(allOffers),
    maxPrice: summary?.overall.maxPricePln ?? maxOfferPrice(allOffers),
    allInclusiveMinPrice: summary?.overall.allInclusiveMinPricePln ?? minAllInclusivePrice(allOffers),
    verifiedDropCount: allOffers.filter((offer) => offer.dp !== undefined && offer.dp >= 10).length,
    themeOffers: extractThemeOfferLists(themeSummaries),
    themeSummaries,
    airports,
    airportByCode: new Map(airports.map((item) => [item.airport.code, item])),
    countries,
    countryBySlug: new Map(countries.map((item) => [item.slug, item])),
    publishedCountries,
    publishedCountrySlugs: new Set(publishedCountries.map((item) => item.slug)),
    publishedRegions,
    publishedRegionKeys: new Set(publishedRegions.map((item) => item.key)),
    publishedAirportCountries,
    publishedAirportCountryKeys: new Set(publishedAirportCountries.map((item) => item.key)),
  };
}
