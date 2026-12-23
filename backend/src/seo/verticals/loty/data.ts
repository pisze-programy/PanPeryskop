import {
  FLIGHT_AIRPORT_LINKS,
  fromAirportPhrase,
  holidayPathForAirport,
  type FlightAirportLink,
} from '../../../config/seo';
import { buildCatalogue, type CatalogueAirport, type CatalogueDestination } from '../../../travel/catalogue';
import type { CityView } from '../../../travel/cities';
import {
  buildCityLookup,
  dailyBudgetPln,
  destinationDisplayCity,
  estimateFlightMinutes,
  matchCityForDestination,
  originCoordsFromCatalogue,
  sortCarrierList,
  type CityLookup,
} from '../../domain/flightCatalog';
import { formatHolidaySourcesPl } from '../../domain/holidaySources';
import { cleanLabel, polishCountry, targetMonthFromIso } from '../../domain/polish';
import type { LiveSiteData } from '../../domain/types';

export interface LotyRoute {
  iata: string;
  airportName: string;
  cityName: string;
  countryPl: string;
  carriers: Array<'ryanair' | 'wizzair'>;
  flightMinutes: number;
  citySlug: string | null;
  dailyBudgetPln: number | null;
  liveTempC: number | null;
  scheduleConfirmed: boolean;
  population: number;
}

export interface OriginCountryGroup {
  countryPl: string;
  routeCount: number;
  carriers: Array<'ryanair' | 'wizzair'>;
  sampleCities: string[];
}

export interface OriginSummary {
  airport: FlightAirportLink;
  fromPhrase: string;
  originHref: string;
  connectionsHref: string;
  wakacjeHref: string;
  lat: number;
  lng: number;
  routes: LotyRoute[];
  topRoutes: LotyRoute[];
  countryGroups: OriginCountryGroup[];
  totalRoutes: number;
  ryanairCount: number;
  wizzairCount: number;
  bothCarriersCount: number;
  shortestRoute: LotyRoute | null;
  longestRoute: LotyRoute | null;
}

export interface PopularFlightCity {
  citySlug: string;
  cityName: string;
  countryPl: string;
  originCount: number;
  originIatas: string[];
  minFlightMinutes: number;
  maxFlightMinutes: number;
  dailyBudgetPln: number;
  liveTempC: number | null;
}

export interface LotySnapshot {
  generatedAt: string;
  day: string;
  targetMonth: number;
  holidaySourcesLabel: string;
  originsCanonical: OriginSummary[];
  originsByCount: OriginSummary[];
  totalRoutes: number;
  uniqueDestAirports: number;
  uniqueCountries: number;
  totalRyanairRoutes: number;
  totalWizzairRoutes: number;
  popularCities: PopularFlightCity[];
}

function liveTempForMonth(liveCity: CityView | undefined, month: number): number | null {
  if (!liveCity || liveCity.season.length === 0) return null;
  const found = liveCity.season.find((item) => item.month === month);
  if (!found || !Number.isFinite(found.tempC)) return null;
  return found.tempC;
}

function buildLotyRoute(
  originCoords: { lat: number; lng: number },
  dest: CatalogueDestination,
  lookup: CityLookup,
  targetMonth: number,
): LotyRoute {
  const matched = matchCityForDestination(dest, lookup);
  const liveCity = matched ? lookup.liveById.get(matched.id) : undefined;
  return {
    iata: dest.iata,
    airportName: cleanLabel(dest.name),
    cityName: destinationDisplayCity(dest, matched),
    countryPl: polishCountry(dest.country),
    carriers: sortCarrierList(dest.providers),
    flightMinutes: estimateFlightMinutes(originCoords.lat, originCoords.lng, dest.lat, dest.lng),
    citySlug: matched ? matched.id : null,
    dailyBudgetPln: matched ? dailyBudgetPln(matched.costUsd) : null,
    liveTempC: liveTempForMonth(liveCity, targetMonth),
    scheduleConfirmed: Boolean(liveCity?.scheduleConfirmed),
    population: matched?.population ?? 0,
  };
}

function compareRoutesByCountryAndCity(a: LotyRoute, b: LotyRoute): number {
  const byCountry = a.countryPl.localeCompare(b.countryPl, 'pl');
  if (byCountry !== 0) return byCountry;
  const byCity = a.cityName.localeCompare(b.cityName, 'pl');
  if (byCity !== 0) return byCity;
  return a.iata.localeCompare(b.iata);
}

function scoreRouteForHighlight(route: LotyRoute): number {
  const guideScore = route.citySlug ? 100 : 0;
  const carrierScore = route.carriers.length * 25;
  const popScore = Math.min(40, Math.floor(route.population / 250_000));
  return guideScore + carrierScore + popScore;
}

function compareRoutesForHighlight(a: LotyRoute, b: LotyRoute): number {
  const diff = scoreRouteForHighlight(b) - scoreRouteForHighlight(a);
  if (diff !== 0) return diff;
  return a.cityName.localeCompare(b.cityName, 'pl');
}

interface CountryAccumulator {
  count: number;
  carriers: Set<'ryanair' | 'wizzair'>;
  cities: string[];
}

function addRouteToCountryMap(route: LotyRoute, byCountry: Map<string, CountryAccumulator>): void {
  const existing = byCountry.get(route.countryPl) ?? {
    count: 0,
    carriers: new Set<'ryanair' | 'wizzair'>(),
    cities: [],
  };
  existing.count += 1;
  for (const carrier of route.carriers) existing.carriers.add(carrier);
  if (!existing.cities.includes(route.cityName)) existing.cities.push(route.cityName);
  byCountry.set(route.countryPl, existing);
}

function buildCountryGroups(routes: readonly LotyRoute[]): OriginCountryGroup[] {
  const byCountry = new Map<string, CountryAccumulator>();
  for (const route of routes) addRouteToCountryMap(route, byCountry);
  return [...byCountry.entries()]
    .map(([countryPl, acc]) => ({
      countryPl,
      routeCount: acc.count,
      carriers: sortCarrierList([...acc.carriers]),
      sampleCities: acc.cities.slice(0, 4),
    }))
    .sort((a, b) => b.routeCount - a.routeCount || a.countryPl.localeCompare(b.countryPl, 'pl'));
}

function pickShortestRoute(routes: readonly LotyRoute[]): LotyRoute | null {
  if (routes.length === 0) return null;
  return routes.reduce((best, item) => (item.flightMinutes < best.flightMinutes ? item : best), routes[0]);
}

function pickLongestRoute(routes: readonly LotyRoute[]): LotyRoute | null {
  if (routes.length === 0) return null;
  return routes.reduce((best, item) => (item.flightMinutes > best.flightMinutes ? item : best), routes[0]);
}

function buildOriginSummary(
  airport: FlightAirportLink,
  airportsByIata: Map<string, CatalogueAirport>,
  destinationsByOrigin: Record<string, CatalogueDestination[]>,
  lookup: CityLookup,
  targetMonth: number,
): OriginSummary {
  const coords = originCoordsFromCatalogue(airport.iata, airportsByIata);
  const rawDests = destinationsByOrigin[airport.iata] ?? [];
  const routes = rawDests
    .map((dest) => buildLotyRoute(coords, dest, lookup, targetMonth))
    .sort(compareRoutesByCountryAndCity);
  const topRoutes = [...routes].sort(compareRoutesForHighlight);
  return {
    airport,
    fromPhrase: fromAirportPhrase(airport),
    originHref: `/${airport.slug}`,
    connectionsHref: `/${airport.slug}/polaczenia`,
    wakacjeHref: holidayPathForAirport(airport),
    lat: coords.lat,
    lng: coords.lng,
    routes,
    topRoutes,
    countryGroups: buildCountryGroups(routes),
    totalRoutes: routes.length,
    ryanairCount: routes.filter((route) => route.carriers.includes('ryanair')).length,
    wizzairCount: routes.filter((route) => route.carriers.includes('wizzair')).length,
    bothCarriersCount: routes.filter((route) => route.carriers.length === 2).length,
    shortestRoute: pickShortestRoute(routes),
    longestRoute: pickLongestRoute(routes),
  };
}

interface PopularAccumulator {
  citySlug: string;
  cityName: string;
  countryPl: string;
  originIatas: Set<string>;
  minFlightMinutes: number;
  maxFlightMinutes: number;
  dailyBudgetPln: number;
  liveTempC: number | null;
}

function recordPopularRoute(
  originIata: string,
  route: LotyRoute,
  byCity: Map<string, PopularAccumulator>,
): void {
  if (!route.citySlug || route.dailyBudgetPln === null) return;
  if (route.countryPl === 'Polska') return;
  const existing = byCity.get(route.citySlug);
  if (!existing) {
    byCity.set(route.citySlug, {
      citySlug: route.citySlug,
      cityName: route.cityName,
      countryPl: route.countryPl,
      originIatas: new Set([originIata]),
      minFlightMinutes: route.flightMinutes,
      maxFlightMinutes: route.flightMinutes,
      dailyBudgetPln: route.dailyBudgetPln,
      liveTempC: route.liveTempC,
    });
    return;
  }
  existing.originIatas.add(originIata);
  if (route.flightMinutes < existing.minFlightMinutes) existing.minFlightMinutes = route.flightMinutes;
  if (route.flightMinutes > existing.maxFlightMinutes) existing.maxFlightMinutes = route.flightMinutes;
}

function collectPopularFromOrigin(origin: OriginSummary, byCity: Map<string, PopularAccumulator>): void {
  for (const route of origin.routes) recordPopularRoute(origin.airport.iata, route, byCity);
}

function buildPopularCities(origins: readonly OriginSummary[]): PopularFlightCity[] {
  const byCity = new Map<string, PopularAccumulator>();
  for (const origin of origins) collectPopularFromOrigin(origin, byCity);
  return [...byCity.values()]
    .map((acc) => ({
      citySlug: acc.citySlug,
      cityName: acc.cityName,
      countryPl: acc.countryPl,
      originCount: acc.originIatas.size,
      originIatas: [...acc.originIatas],
      minFlightMinutes: acc.minFlightMinutes,
      maxFlightMinutes: acc.maxFlightMinutes,
      dailyBudgetPln: acc.dailyBudgetPln,
      liveTempC: acc.liveTempC,
    }))
    .sort((a, b) => b.originCount - a.originCount || a.cityName.localeCompare(b.cityName, 'pl'));
}

function addOriginRoutesToSets(origin: OriginSummary, dests: Set<string>, countries: Set<string>): void {
  for (const route of origin.routes) {
    dests.add(route.iata);
    countries.add(route.countryPl);
  }
}

function collectUniqueRouteSets(origins: readonly OriginSummary[]): { dests: Set<string>; countries: Set<string> } {
  const dests = new Set<string>();
  const countries = new Set<string>();
  for (const origin of origins) addOriginRoutesToSets(origin, dests, countries);
  return { dests, countries };
}

export function buildLotySnapshot(data: LiveSiteData): LotySnapshot {
  const catalogue = buildCatalogue(data.generatedAt);
  const airportsByIata = new Map(catalogue.airports.map((airport) => [airport.iata, airport]));
  const lookup = buildCityLookup(data.travelCities);
  const targetMonth = targetMonthFromIso(data.generatedAt);
  const originsCanonical = FLIGHT_AIRPORT_LINKS.map((airport) =>
    buildOriginSummary(airport, airportsByIata, catalogue.destinations, lookup, targetMonth),
  );
  const originsByCount = [...originsCanonical].sort(
    (a, b) => b.totalRoutes - a.totalRoutes || a.airport.name.localeCompare(b.airport.name, 'pl'),
  );
  const sets = collectUniqueRouteSets(originsCanonical);
  return {
    generatedAt: data.generatedAt,
    day: data.generatedAt.slice(0, 10),
    targetMonth,
    holidaySourcesLabel: formatHolidaySourcesPl(data.holidaySummary?.activeSources),
    originsCanonical,
    originsByCount,
    totalRoutes: originsCanonical.reduce((sum, item) => sum + item.totalRoutes, 0),
    uniqueDestAirports: sets.dests.size,
    uniqueCountries: sets.countries.size,
    totalRyanairRoutes: originsCanonical.reduce((sum, item) => sum + item.ryanairCount, 0),
    totalWizzairRoutes: originsCanonical.reduce((sum, item) => sum + item.wizzairCount, 0),
    popularCities: buildPopularCities(originsCanonical),
  };
}
