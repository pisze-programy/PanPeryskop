import { FLIGHT_AIRPORT_LINKS } from '../../../config/seo';
import { foldCity } from '../../../travel/airports';
import { CITY_ENTRIES, type CityEntry, type CitySeasonMonth, type CityView } from '../../../travel/cities';
import qeeqPricesJson from '../../../travel/data/qeeq-prices.json';
import radicalCitiesJson from '../../../travel/data/radical-cities.json';
import radicalPricesJson from '../../../travel/data/radical-prices.json';
import { haversineKm, type TravelEventRow } from '../../../travel/reachability';
import {
  buildDirectFlightsByCityId,
  dailyBudgetPln,
  monthlyBudgetPln,
  type CityDirectFlight,
} from '../../domain/flightCatalog';
import { formatHolidaySourcesPl } from '../../domain/holidaySources';
import { displayCityName, polishCountry, targetMonthFromIso } from '../../domain/polish';
import type { LiveSiteData } from '../../domain/types';

const QEEQ_PRICES = qeeqPricesJson as Record<string, number>;
const RADICAL_CITIES = radicalCitiesJson as Record<string, string>;
const RADICAL_PRICES = radicalPricesJson as Record<string, number>;

const EVENT_RADIUS_KM = 40;
const EVENT_LAT_DELTA = 0.45;
const EVENT_LNG_DELTA = 0.9;
const MAX_EVENTS_PER_CITY = 12;

const EVERGREEN_WARM_CITY_IDS: readonly string[] = [
  'tenerife-canary-islands-spain',
  'gran-canaria-canary-islands-spain',
  'fuerteventura-canary-islands-spain',
  'lanzarote-canary-islands-spain',
  'malaga-spain',
  'alicante-spain',
  'seville-spain',
  'valencia-spain',
  'barcelona-spain',
  'larnaca-cyprus',
  'sliema-malta',
  'palermo-italy',
  'catania-italy',
  'athens-greece',
  'faro-portugal',
  'lisbon-portugal',
];

export interface CityCarRentalInfo {
  iata: string;
  pricePln: number;
}

export interface CityLuggageInfo {
  slug: string;
  pricePln: number;
}

export interface CityMatchedEvent {
  id: string;
  title: string;
  tag: string;
  startIso: string;
  startMs: number;
  city: string;
  countryPl: string;
  distanceKm: number;
  link: string | null;
}

export interface CityGuideModel {
  entry: CityEntry;
  slug: string;
  path: string;
  namePl: string;
  countryPl: string;
  dailyBudgetPln: number;
  monthlyBudgetPln: number;
  directFlights: CityDirectFlight[];
  directOriginCount: number;
  primaryDirectOriginCount: number;
  directOriginIatas: string[];
  minFlightMinutes: number | null;
  maxFlightMinutes: number | null;
  carRental: CityCarRentalInfo | null;
  luggage: CityLuggageInfo | null;
  season: CitySeasonMonth[];
  bestMonths: number[];
  targetMonthSeason: CitySeasonMonth | null;
  events: CityMatchedEvent[];
}

export interface CountryGuideGroup {
  countryPl: string;
  cities: CityGuideModel[];
  directCount: number;
  cheapestDailyPln: number;
  flagshipCity: CityGuideModel;
}

export interface CityBreakSnapshot {
  generatedAt: string;
  day: string;
  targetMonth: number;
  hasLiveSeason: boolean;
  holidaySourcesLabel: string;
  cities: CityGuideModel[];
  cityById: Map<string, CityGuideModel>;
  directReachableCount: number;
  totalPlAirports: number;
  countriesCount: number;
  totalMatchedEvents: number;
  topBudgetCities: CityGuideModel[];
  topConnectedCities: CityGuideModel[];
  warmestCities: CityGuideModel[];
  countryGroups: CountryGuideGroup[];
}

export function scoreWordLabel(value: number | null): string | null {
  if (value === null || !Number.isFinite(value)) return null;
  if (value < 2) return 'Słabo';
  if (value < 3) return 'Przeciętnie';
  if (value < 3.8) return 'Dobrze';
  if (value < 4.5) return 'Bardzo dobrze';
  return 'Świetnie';
}

export function airQualityWordLabel(aqi: number): string {
  if (aqi < 51) return 'Dobra';
  if (aqi < 101) return 'Umiarkowana';
  if (aqi < 151) return 'Niezdrowa';
  return 'Zła';
}

export function weatherWordLabel(weather: number, sun: number): string {
  if (weather === 0) return 'Słonecznie';
  if (weather === 1) return 'Częściowo słonecznie';
  if (weather === 2) return 'Deszczowo';
  if (weather === 3) return 'Zimowo';
  if (sun >= 4.5) return 'Słonecznie';
  if (sun >= 2.5) return 'Umiarkowanie';
  return 'Pochmurno';
}

export function crowdWordLabel(index: number): string {
  if (index < 0.75) return 'Spokojnie';
  if (index < 1.15) return 'Umiarkowanie';
  if (index < 1.45) return 'Duży ruch';
  return 'Szczyt sezonu';
}

export function formatDecimalPl(value: number, digits = 1): string {
  if (!Number.isFinite(value)) return '0';
  return value.toFixed(digits).replace('.', ',');
}

function findCarRentalInfo(airports: readonly string[]): CityCarRentalInfo | null {
  const candidates = airports
    .map((iata) => ({ iata, pricePln: QEEQ_PRICES[iata] }))
    .filter((item): item is CityCarRentalInfo => typeof item.pricePln === 'number' && item.pricePln > 0);
  if (candidates.length === 0) return null;
  return candidates.reduce((best, item) => (item.pricePln < best.pricePln ? item : best), candidates[0]);
}

function findLuggageInfo(cityId: string): CityLuggageInfo | null {
  const slug = RADICAL_CITIES[cityId];
  if (!slug) return null;
  const pricePln = RADICAL_PRICES[cityId] ?? RADICAL_PRICES.default ?? 20;
  return { slug, pricePln };
}

function sortSeasonMonths(season: readonly CitySeasonMonth[]): CitySeasonMonth[] {
  return [...season]
    .filter((item) => item.month >= 1 && item.month <= 12)
    .sort((a, b) => a.month - b.month);
}

function monthComfortScore(item: CitySeasonMonth): number {
  const tempPenalty = Math.abs(item.tempC - 22) * 1.4;
  const rainPenalty = item.precipMm * 3.5;
  const crowdPenalty = Math.max(0, item.index - 1.2) * 12;
  const sunBonus = item.weather === 0 ? 6 : item.weather === 1 ? 2 : 0;
  return 100 - tempPenalty - rainPenalty - crowdPenalty + sunBonus;
}

function pickBestMonths(season: readonly CitySeasonMonth[]): number[] {
  if (season.length === 0) return [];
  return [...season]
    .sort((a, b) => monthComfortScore(b) - monthComfortScore(a) || a.month - b.month)
    .slice(0, 3)
    .map((item) => item.month)
    .sort((a, b) => a - b);
}

function uniqueOriginIatas(flights: readonly CityDirectFlight[]): string[] {
  return [...new Set(flights.map((flight) => flight.origin.iata))];
}

function minFlightMinutesOf(flights: readonly CityDirectFlight[]): number | null {
  if (flights.length === 0) return null;
  return flights.reduce((min, item) => Math.min(min, item.flightMinutes), flights[0].flightMinutes);
}

function maxFlightMinutesOf(flights: readonly CityDirectFlight[]): number | null {
  if (flights.length === 0) return null;
  return flights.reduce((max, item) => Math.max(max, item.flightMinutes), flights[0].flightMinutes);
}

interface IndexedEvent {
  row: TravelEventRow;
  id: string;
  startIso: string;
  foldedCity: string;
  countryPl: string;
}

function toSafeEventLink(link: string | null): string | null {
  if (!link) return null;
  const trimmed = link.trim();
  if (trimmed.startsWith('https://') || trimmed.startsWith('http://')) return trimmed;
  return null;
}

function buildIndexedEvents(events: readonly TravelEventRow[], cutoffMs: number): IndexedEvent[] {
  return events
    .filter((row) => Number.isFinite(row.start_ms) && row.start_ms >= cutoffMs)
    .map((row) => ({
      row,
      id: `${row.provider}:${row.external_id}`,
      startIso: new Date(row.start_ms).toISOString().slice(0, 10),
      foldedCity: foldCity(row.city),
      countryPl: polishCountry(row.country),
    }))
    .sort((a, b) => a.row.start_ms - b.row.start_ms || a.id.localeCompare(b.id));
}

function distanceIfWithinEventBox(entry: CityEntry, event: IndexedEvent): number | null {
  const withinLat = Math.abs(event.row.lat - entry.lat) <= EVENT_LAT_DELTA;
  const withinLng = Math.abs(event.row.lng - entry.lng) <= EVENT_LNG_DELTA;
  if (!withinLat || !withinLng) return null;
  const km = Math.round(haversineKm(entry.lat, entry.lng, event.row.lat, event.row.lng));
  return km <= EVENT_RADIUS_KM ? km : null;
}

function matchEventToCity(
  entry: CityEntry,
  cityNames: ReadonlySet<string>,
  cityCountryPl: string,
  event: IndexedEvent,
): CityMatchedEvent | null {
  const boxKm = distanceIfWithinEventBox(entry, event);
  const sameName = cityNames.has(event.foldedCity) && event.countryPl === cityCountryPl;
  if (boxKm === null && !sameName) return null;
  const distanceKm = boxKm ?? Math.round(haversineKm(entry.lat, entry.lng, event.row.lat, event.row.lng));
  return {
    id: event.id,
    title: event.row.title,
    tag: event.row.tag,
    startIso: event.startIso,
    startMs: event.row.start_ms,
    city: event.row.city,
    countryPl: event.countryPl,
    distanceKm,
    link: toSafeEventLink(event.row.link),
  };
}

function appendUniqueMatchedEvent(
  candidate: CityMatchedEvent | null,
  seenIds: Set<string>,
  out: CityMatchedEvent[],
): void {
  if (!candidate || seenIds.has(candidate.id) || out.length >= MAX_EVENTS_PER_CITY) return;
  seenIds.add(candidate.id);
  out.push(candidate);
}

function collectCityEvents(
  entry: CityEntry,
  namePl: string,
  countryPl: string,
  indexedEvents: readonly IndexedEvent[],
): CityMatchedEvent[] {
  if (indexedEvents.length === 0) return [];
  const cityNames = new Set([foldCity(entry.name), foldCity(namePl)]);
  const seenIds = new Set<string>();
  const matched: CityMatchedEvent[] = [];
  for (const event of indexedEvents) {
    appendUniqueMatchedEvent(matchEventToCity(entry, cityNames, countryPl, event), seenIds, matched);
  }
  return matched;
}

function buildCityGuideModel(
  entry: CityEntry,
  directByCity: Map<string, CityDirectFlight[]>,
  liveById: Map<string, CityView>,
  indexedEvents: readonly IndexedEvent[],
  targetMonth: number,
): CityGuideModel {
  const namePl = displayCityName(entry);
  const countryPl = polishCountry(entry.country);
  const directFlights = directByCity.get(entry.id) ?? [];
  const originIatas = uniqueOriginIatas(directFlights);
  const primaryDirectOriginCount = uniqueOriginIatas(
    directFlights.filter((flight) => flight.isPrimaryForCity),
  ).length;
  const live = liveById.get(entry.id);
  const season = live ? sortSeasonMonths(live.season) : [];
  const targetMonthSeason = season.find((item) => item.month === targetMonth) ?? null;
  return {
    entry,
    slug: entry.id,
    path: `/city-break/${entry.id}`,
    namePl,
    countryPl,
    dailyBudgetPln: dailyBudgetPln(entry.costUsd),
    monthlyBudgetPln: monthlyBudgetPln(entry.costUsd),
    directFlights,
    directOriginCount: originIatas.length,
    primaryDirectOriginCount,
    directOriginIatas: originIatas,
    minFlightMinutes: minFlightMinutesOf(directFlights),
    maxFlightMinutes: maxFlightMinutesOf(directFlights),
    carRental: findCarRentalInfo(entry.airports),
    luggage: findLuggageInfo(entry.id),
    season,
    bestMonths: pickBestMonths(season),
    targetMonthSeason,
    events: collectCityEvents(entry, namePl, countryPl, indexedEvents),
  };
}

function pickTopBudgetCities(cities: readonly CityGuideModel[]): CityGuideModel[] {
  return cities
    .filter((city) => city.directOriginCount > 0 && city.entry.countryCode !== 'PL')
    .sort((a, b) => a.dailyBudgetPln - b.dailyBudgetPln || b.directOriginCount - a.directOriginCount)
    .slice(0, 12);
}

function pickTopConnectedCities(cities: readonly CityGuideModel[]): CityGuideModel[] {
  return cities
    .filter((city) => city.primaryDirectOriginCount > 0 && city.entry.countryCode !== 'PL')
    .sort(
      (a, b) =>
        b.primaryDirectOriginCount - a.primaryDirectOriginCount ||
        b.entry.population - a.entry.population ||
        a.namePl.localeCompare(b.namePl, 'pl'),
    )
    .slice(0, 12);
}

function pickWarmestLiveCities(cities: readonly CityGuideModel[]): CityGuideModel[] {
  return cities
    .filter(
      (city) =>
        city.directOriginCount > 0 &&
        city.entry.countryCode !== 'PL' &&
        city.targetMonthSeason !== null,
    )
    .sort(
      (a, b) =>
        (b.targetMonthSeason?.tempC ?? -99) - (a.targetMonthSeason?.tempC ?? -99) ||
        b.directOriginCount - a.directOriginCount,
    )
    .slice(0, 12);
}

function pickEvergreenWarmCities(cityById: Map<string, CityGuideModel>): CityGuideModel[] {
  return EVERGREEN_WARM_CITY_IDS.map((id) => cityById.get(id))
    .filter((city): city is CityGuideModel => city !== undefined && city.directOriginCount > 0)
    .slice(0, 12);
}

function addCityToCountryMap(city: CityGuideModel, byCountry: Map<string, CityGuideModel[]>): void {
  const list = byCountry.get(city.countryPl) ?? [];
  list.push(city);
  byCountry.set(city.countryPl, list);
}

function buildCountryGroup(countryPl: string, rawCities: CityGuideModel[]): CountryGuideGroup {
  const sorted = [...rawCities].sort(
    (a, b) =>
      b.directOriginCount - a.directOriginCount ||
      b.entry.population - a.entry.population ||
      a.namePl.localeCompare(b.namePl, 'pl'),
  );
  const directCount = sorted.filter((city) => city.directOriginCount > 0).length;
  const cheapestDailyPln = sorted.reduce(
    (min, city) => Math.min(min, city.dailyBudgetPln),
    sorted[0].dailyBudgetPln,
  );
  return { countryPl, cities: sorted, directCount, cheapestDailyPln, flagshipCity: sorted[0] };
}

function buildCountryGroups(cities: readonly CityGuideModel[]): CountryGuideGroup[] {
  const byCountry = new Map<string, CityGuideModel[]>();
  for (const city of cities) addCityToCountryMap(city, byCountry);
  return [...byCountry.entries()]
    .map(([countryPl, list]) => buildCountryGroup(countryPl, list))
    .sort((a, b) => b.cities.length - a.cities.length || a.countryPl.localeCompare(b.countryPl, 'pl'));
}

function parseDayCutoffMs(day: string): number {
  const parsed = Date.parse(`${day}T00:00:00Z`);
  return Number.isFinite(parsed) ? parsed : 0;
}

export function buildCityBreakSnapshot(data: LiveSiteData): CityBreakSnapshot {
  const day = data.generatedAt.slice(0, 10);
  const targetMonth = targetMonthFromIso(data.generatedAt);
  const directByCity = buildDirectFlightsByCityId(data.generatedAt);
  const liveById = new Map(data.travelCities.map((city) => [city.id, city]));
  const indexedEvents = buildIndexedEvents(data.travelEvents, parseDayCutoffMs(day));
  const cities = CITY_ENTRIES.map((entry) =>
    buildCityGuideModel(entry, directByCity, liveById, indexedEvents, targetMonth),
  );
  const cityById = new Map(cities.map((city) => [city.slug, city]));
  const warmestLive = pickWarmestLiveCities(cities);
  const hasLiveSeason = warmestLive.length > 0;
  const countryGroups = buildCountryGroups(cities);
  return {
    generatedAt: data.generatedAt,
    day,
    targetMonth,
    hasLiveSeason,
    holidaySourcesLabel: formatHolidaySourcesPl(data.holidaySummary?.activeSources),
    cities,
    cityById,
    directReachableCount: cities.filter((city) => city.directOriginCount > 0).length,
    totalPlAirports: FLIGHT_AIRPORT_LINKS.length,
    countriesCount: countryGroups.length,
    totalMatchedEvents: cities.reduce((sum, city) => sum + city.events.length, 0),
    topBudgetCities: pickTopBudgetCities(cities),
    topConnectedCities: pickTopConnectedCities(cities),
    warmestCities: hasLiveSeason ? warmestLive : pickEvergreenWarmCities(cityById),
    countryGroups,
  };
}

function appendRelatedCity(
  id: string,
  cityById: Map<string, CityGuideModel>,
  seen: Set<string>,
  limit: number,
  out: CityGuideModel[],
): void {
  if (seen.has(id) || out.length >= limit) return;
  const found = cityById.get(id);
  if (!found) return;
  seen.add(id);
  out.push(found);
}

export function resolveRelatedCities(
  ids: readonly string[],
  cityById: Map<string, CityGuideModel>,
  excludeIds: ReadonlySet<string>,
  limit: number,
): CityGuideModel[] {
  const seen = new Set<string>(excludeIds);
  const out: CityGuideModel[] = [];
  for (const id of ids) appendRelatedCity(id, cityById, seen, limit, out);
  return out;
}
