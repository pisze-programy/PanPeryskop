import {
  BOARD_GROUP_ORDER,
  ISO_DATE_RE,
  KNOWN_ORIGIN_IATAS,
  type BoardGroup,
  type HolidayOfferWire,
  type HolidayV2SeoAirportCountrySummary,
  type HolidayV2SeoBoardStat,
  type HolidayV2SeoMonthStat,
  type HolidayV2SeoRegionSummary,
} from '../../../config/holidays';
import { slugifyPl } from '../../domain/polish';
import { WAKACJE_AIRPORT_BY_CODE } from './grammar';
import { isUsableOffer } from './offerValidation';
import { convertSummaryBoards, convertSummaryMonths } from './summaryAdapter';
import type {
  AirportRouteSummary,
  BoardPriceSummary,
  MonthPriceSummary,
  RegionSummary,
} from './types';

function normalizeOfferOrigin(offer: HolidayOfferWire): HolidayOfferWire {
  const upper = offer.or.toUpperCase();
  return upper === offer.or ? offer : { ...offer, or: upper };
}

export function insertDedupedOffer(map: Map<string, HolidayOfferWire>, raw: HolidayOfferWire): void {
  if (!isUsableOffer(raw)) return;
  const offer = normalizeOfferOrigin(raw);
  const existing = map.get(offer.id);
  if (!existing || offer.sc > existing.sc) map.set(offer.id, offer);
}

export function collectUsableOffers(rawOffers: readonly HolidayOfferWire[]): HolidayOfferWire[] {
  const byId = new Map<string, HolidayOfferWire>();
  rawOffers.forEach((offer) => insertDedupedOffer(byId, offer));
  return Array.from(byId.values());
}

export function mergeOfferLists(
  primary: readonly HolidayOfferWire[],
  secondary: readonly HolidayOfferWire[],
): HolidayOfferWire[] {
  const byId = new Map<string, HolidayOfferWire>();
  primary.forEach((offer) => insertDedupedOffer(byId, offer));
  secondary.forEach((offer) => insertDedupedOffer(byId, offer));
  return Array.from(byId.values());
}

export function pushGroupedOffer(
  map: Map<string, HolidayOfferWire[]>,
  key: string,
  offer: HolidayOfferWire,
): void {
  const list = map.get(key);
  if (list) list.push(offer);
  else map.set(key, [offer]);
}

export function countVerifiedDrops(offers: readonly HolidayOfferWire[]): number {
  return offers.filter((offer) => offer.dp !== undefined && offer.dp >= 10).length;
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
  const ratings = offers
    .map((offer) => offer.rt)
    .filter((rt): rt is number => typeof rt === 'number' && Number.isFinite(rt) && rt > 0);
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
  return BOARD_GROUP_ORDER.map((group) => {
    const entry = buckets.get(group);
    return entry ? { group, count: entry.count, minPrice: entry.minPrice } : null;
  }).filter((item): item is BoardPriceSummary => item !== null);
}

export function resolveSliceBoards(
  stats: readonly HolidayV2SeoBoardStat[] | undefined,
  offers: readonly HolidayOfferWire[],
): BoardPriceSummary[] {
  const converted = stats ? convertSummaryBoards(stats) : [];
  return converted.length > 0 ? converted : summarizeByBoard(offers);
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

export function resolveSliceMonths(
  stats: readonly HolidayV2SeoMonthStat[] | undefined,
  offers: readonly HolidayOfferWire[],
): MonthPriceSummary[] {
  const converted = stats ? convertSummaryMonths(stats) : [];
  return converted.length > 0 ? converted : summarizeByMonth(offers);
}

export function cheapestMonthFromSummaries(
  months: readonly MonthPriceSummary[],
): MonthPriceSummary | null {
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
      hotelCount: null,
      minPrice: minOfferPrice(bucket.offers) ?? 0,
      maxPrice: maxOfferPrice(bucket.offers) ?? 0,
      allInclusiveMinPrice: minAllInclusivePrice(bucket.offers),
      topRating: highestOfferRating(bucket.offers),
      airports: Array.from(bucket.airports).sort(),
      months: summarizeByMonth(bucket.offers),
      boards: summarizeByBoard(bucket.offers),
    }))
    .sort((a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.slug.localeCompare(b.slug));
}

function normalizeKnownAirports(
  primary: readonly string[],
  secondary: readonly string[],
): string[] {
  const codes = new Set<string>();
  const addCode = (raw: string): void => {
    const upper = raw.trim().toUpperCase();
    if (KNOWN_ORIGIN_IATAS.has(upper)) codes.add(upper);
  };
  primary.forEach(addCode);
  secondary.forEach(addCode);
  return Array.from(codes).sort();
}

function buildRegionFromSummarySlice(
  countryName: string,
  countrySlug: string,
  regionSlug: string,
  slice: HolidayV2SeoRegionSummary,
  fallback: RegionSummary | undefined,
): RegionSummary {
  const mergedOffers = mergeOfferLists(collectUsableOffers(slice.topOffers), fallback?.offers ?? []);
  return {
    name: slice.regionName.trim() || fallback?.name || regionSlug,
    slug: regionSlug,
    countryName,
    countrySlug,
    key: `${countrySlug}/${regionSlug}`,
    offers: mergedOffers,
    offerCount: slice.offerCount,
    hotelCount: slice.hotelCount,
    minPrice: slice.minPricePln ?? minOfferPrice(mergedOffers) ?? 0,
    maxPrice: slice.maxPricePln ?? maxOfferPrice(mergedOffers) ?? 0,
    allInclusiveMinPrice: slice.allInclusiveMinPricePln ?? minAllInclusivePrice(mergedOffers),
    topRating: slice.topRating ?? highestOfferRating(mergedOffers),
    airports: normalizeKnownAirports(slice.airports, fallback?.airports ?? []),
    months: resolveSliceMonths(slice.months, mergedOffers),
    boards: resolveSliceBoards(slice.boards, mergedOffers),
  };
}

export function mergeRegionsForCountry(
  countryName: string,
  countrySlug: string,
  offers: readonly HolidayOfferWire[],
  summaryRegions: ReadonlyMap<string, HolidayV2SeoRegionSummary> | undefined,
): RegionSummary[] {
  const offerRegions = buildRegionsForCountry(countryName, countrySlug, offers);
  if (!summaryRegions || summaryRegions.size === 0) return offerRegions;
  const offerBySlug = new Map(offerRegions.map((region) => [region.slug, region]));
  const allSlugs = new Set([...summaryRegions.keys(), ...offerBySlug.keys()]);
  return Array.from(allSlugs)
    .map((regionSlug) => {
      const slice = summaryRegions.get(regionSlug);
      const fallback = offerBySlug.get(regionSlug);
      return slice
        ? buildRegionFromSummarySlice(countryName, countrySlug, regionSlug, slice, fallback)
        : fallback!;
    })
    .sort((a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.slug.localeCompare(b.slug));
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
    hotelCount: null,
    minPrice: minOfferPrice(list) ?? 0,
    maxPrice: maxOfferPrice(list) ?? 0,
    allInclusiveMinPrice: minAllInclusivePrice(list),
    topRating: highestOfferRating(list),
    months: summarizeByMonth(list),
    boards: summarizeByBoard(list),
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

function buildRouteFromSummarySlice(
  countryName: string,
  countrySlug: string,
  originCode: string,
  slice: HolidayV2SeoAirportCountrySummary,
  fallback: AirportRouteSummary | undefined,
): AirportRouteSummary | null {
  const airport = WAKACJE_AIRPORT_BY_CODE.get(originCode);
  if (!airport) return null;
  const mergedOffers = mergeOfferLists(collectUsableOffers(slice.topOffers), fallback?.offers ?? []);
  return {
    airport,
    countryName,
    countrySlug,
    key: `${airport.slug}/${countrySlug}`,
    offers: mergedOffers,
    offerCount: slice.offerCount,
    hotelCount: slice.hotelCount,
    minPrice: slice.minPricePln ?? minOfferPrice(mergedOffers) ?? 0,
    maxPrice: slice.maxPricePln ?? maxOfferPrice(mergedOffers) ?? 0,
    allInclusiveMinPrice: slice.allInclusiveMinPricePln ?? minAllInclusivePrice(mergedOffers),
    topRating: slice.topRating ?? highestOfferRating(mergedOffers),
    months: resolveSliceMonths(slice.months, mergedOffers),
    boards: resolveSliceBoards(slice.boards, mergedOffers),
  };
}

export function mergeAirportRoutesForCountry(
  countryName: string,
  countrySlug: string,
  offers: readonly HolidayOfferWire[],
  summaryRoutes: ReadonlyMap<string, HolidayV2SeoAirportCountrySummary> | undefined,
): AirportRouteSummary[] {
  const offerRoutes = buildAirportRoutesForCountry(countryName, countrySlug, offers);
  if (!summaryRoutes || summaryRoutes.size === 0) return offerRoutes;
  const offerByCode = new Map(offerRoutes.map((route) => [route.airport.code, route]));
  const allCodes = new Set([...summaryRoutes.keys(), ...offerByCode.keys()]);
  return Array.from(allCodes)
    .map((code) => {
      const slice = summaryRoutes.get(code);
      const fallback = offerByCode.get(code);
      return slice
        ? buildRouteFromSummarySlice(countryName, countrySlug, code, slice, fallback)
        : fallback ?? null;
    })
    .filter((route): route is AirportRouteSummary => route !== null)
    .sort((a, b) => b.offerCount - a.offerCount || a.minPrice - b.minPrice || a.airport.code.localeCompare(b.airport.code));
}
