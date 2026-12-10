import { FLIGHT_AIRPORT_LINKS, fromAirportPhrase, type FlightAirportLink } from '../../config/seo';
import { foldCity } from '../../travel/airports';
import { buildCatalogue, type CatalogueAirport, type CatalogueDestination } from '../../travel/catalogue';
import { CITY_ENTRIES, type CityEntry, type CityView } from '../../travel/cities';
import { haversineKm } from '../../travel/reachability';
import { cleanLabel, displayCityName, polishCountry } from './polish';

export const USD_TO_PLN = 3.65;

const EXACT_CITY_MAX_KM = 140;
const PREFIX_CITY_MAX_KM = 110;
const NEARBY_CITY_MAX_KM = 45;
const CITY_SERVED_AIRPORT_MAX_KM = 50;
const CROSS_BORDER_AIRPORT_MAX_KM = 35;

export const AIRPORT_CITY_PL_OVERRIDES: Record<string, string> = {
  AGA: 'Agadir',
  AHO: 'Alghero',
  AMM: 'Amman',
  AOI: 'Ankona',
  AUH: 'Abu Zabi',
  BDS: 'Brindisi',
  BLL: 'Billund',
  CDT: 'Castellón',
  CFU: 'Korfu',
  CIY: 'Comiso (Sycylia)',
  DXB: 'Dubaj',
  FMM: 'Memmingen',
  HAU: 'Haugesund',
  HER: 'Heraklion',
  HRG: 'Hurghada',
  LDE: 'Lourdes',
  MST: 'Maastricht',
  OHD: 'Ochryda',
  OLB: 'Olbia',
  PEG: 'Perugia',
  PSR: 'Pescara',
  PUY: 'Pula',
  RAK: 'Marrakesz',
  RBA: 'Rabat',
  REG: 'Reggio Calabria',
  RMF: 'Marsa Alam',
  SCQ: 'Santiago de Compostela',
  SFT: 'Skellefteå',
  SNN: 'Shannon',
  SSH: 'Szarm el-Szejk',
  SUF: 'Lamezia Terme',
  SVG: 'Stavanger',
  TAT: 'Poprad-Tatry',
  TLV: 'Tel Awiw',
  TPS: 'Trapani',
  VXO: 'Växjö',
  ZTH: 'Zakintos',
};

export interface CityDirectFlight {
  origin: FlightAirportLink;
  fromPhrase: string;
  originHref: string;
  connectionsHref: string;
  destIata: string;
  destAirportName: string;
  carriers: Array<'ryanair' | 'wizzair'>;
  flightMinutes: number;
  isPrimaryForCity: boolean;
}

interface IndexedCityEntry {
  entry: CityEntry;
  countryPl: string;
  aliases: string[];
}

export interface CityLookup {
  byCountry: Map<string, IndexedCityEntry[]>;
  liveById: Map<string, CityView>;
}

export function dailyBudgetPln(costUsd: number): number {
  const dailyUsd = Math.max(1, Math.floor(costUsd / 30));
  return Math.round(dailyUsd * USD_TO_PLN);
}

export function monthlyBudgetPln(costUsd: number): number {
  return Math.round(Math.max(1, costUsd) * USD_TO_PLN);
}

export function estimateFlightMinutes(aLat: number, aLng: number, bLat: number, bLng: number): number {
  const km = haversineKm(aLat, aLng, bLat, bLng);
  const rawMinutes = (km / 780) * 60 + 35;
  return Math.max(50, Math.round(rawMinutes / 5) * 5);
}

export function formatFlightDuration(minutes: number): string {
  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours === 0) return `ok. ${mins} min`;
  if (mins === 0) return `ok. ${hours} h`;
  return `ok. ${hours} h ${mins} min`;
}

export function formatFlightRange(minMinutes: number, maxMinutes: number): string {
  if (minMinutes === maxMinutes) return formatFlightDuration(minMinutes);
  const minText = formatFlightDuration(minMinutes).replace(/^ok\. /, '');
  const maxText = formatFlightDuration(maxMinutes).replace(/^ok\. /, '');
  return `ok. ${minText} – ${maxText}`;
}

export function formatCarrierName(carrier: string): string {
  if (carrier === 'ryanair') return 'Ryanair';
  if (carrier === 'wizzair') return 'Wizz Air';
  return carrier;
}

export function formatCarriers(carriers: readonly string[]): string {
  return carriers.map(formatCarrierName).join(' / ');
}

export function sortCarrierList(providers: readonly ('ryanair' | 'wizzair')[]): Array<'ryanair' | 'wizzair'> {
  const out: Array<'ryanair' | 'wizzair'> = [];
  if (providers.includes('ryanair')) out.push('ryanair');
  if (providers.includes('wizzair')) out.push('wizzair');
  return out;
}

export function originCoordsFromCatalogue(
  iata: string,
  airportsByIata: Map<string, CatalogueAirport>,
): { lat: number; lng: number } {
  const found = airportsByIata.get(iata);
  if (found) return { lat: found.lat, lng: found.lng };
  return { lat: 52.23, lng: 21.01 };
}

function buildCityAliases(entry: CityEntry): string[] {
  const rawNames = [entry.name, entry.namePl, displayCityName(entry), ...(entry.addressAliases ?? [])];
  const folded = rawNames.filter(Boolean).map((name) => foldCity(cleanLabel(name))).filter(Boolean);
  return [...new Set(folded)];
}

function appendIndexedCity(item: IndexedCityEntry, byCountry: Map<string, IndexedCityEntry[]>): void {
  const list = byCountry.get(item.countryPl) ?? [];
  list.push(item);
  byCountry.set(item.countryPl, list);
}

export function buildCityLookup(liveCities: readonly CityView[]): CityLookup {
  const byCountry = new Map<string, IndexedCityEntry[]>();
  for (const entry of CITY_ENTRIES) {
    const item: IndexedCityEntry = {
      entry,
      countryPl: polishCountry(entry.country),
      aliases: buildCityAliases(entry),
    };
    appendIndexedCity(item, byCountry);
  }
  const liveById = new Map(liveCities.map((city) => [city.id, city]));
  return { byCountry, liveById };
}

function closestCandidate(
  candidates: readonly IndexedCityEntry[],
  dest: CatalogueDestination,
  maxKm: number,
): CityEntry | null {
  const scored = candidates
    .map((item) => ({ entry: item.entry, km: haversineKm(dest.lat, dest.lng, item.entry.lat, item.entry.lng) }))
    .filter((item) => item.km <= maxKm)
    .sort((a, b) => a.km - b.km);
  return scored[0]?.entry ?? null;
}

function matchesPrefixAlias(label: string, aliases: readonly string[]): boolean {
  return aliases.some((alias) => alias.length >= 4 && label.startsWith(`${alias} `));
}

export function matchCityForDestination(dest: CatalogueDestination, lookup: CityLookup): CityEntry | null {
  const sameCountry = lookup.byCountry.get(polishCountry(dest.country)) ?? [];
  if (sameCountry.length === 0) return null;

  const destCityFold = foldCity(cleanLabel(dest.city));
  const exactCity = closestCandidate(
    sameCountry.filter((item) => item.aliases.includes(destCityFold)),
    dest,
    EXACT_CITY_MAX_KM,
  );
  if (exactCity) return exactCity;

  const destNameFold = foldCity(cleanLabel(dest.name));
  const exactName = closestCandidate(
    sameCountry.filter((item) => item.aliases.includes(destNameFold)),
    dest,
    EXACT_CITY_MAX_KM,
  );
  if (exactName) return exactName;

  const prefixName = closestCandidate(
    sameCountry.filter(
      (item) => matchesPrefixAlias(destNameFold, item.aliases) || matchesPrefixAlias(destCityFold, item.aliases),
    ),
    dest,
    PREFIX_CITY_MAX_KM,
  );
  if (prefixName) return prefixName;

  return closestCandidate(sameCountry, dest, NEARBY_CITY_MAX_KM);
}

export function destinationDisplayCity(dest: CatalogueDestination, matched: CityEntry | null): string {
  if (matched) return displayCityName(matched);
  const override = AIRPORT_CITY_PL_OVERRIDES[dest.iata];
  if (override) return override;
  return cleanLabel(dest.city);
}

function destServesCity(
  city: CityEntry,
  cityCountryPl: string,
  dest: CatalogueDestination,
  matchedCityIdByIata: ReadonlyMap<string, string | null>,
): boolean {
  if (matchedCityIdByIata.get(dest.iata) === city.id) return true;
  if (!city.airports.includes(dest.iata)) return false;
  const km = haversineKm(city.lat, city.lng, dest.lat, dest.lng);
  if (km > CITY_SERVED_AIRPORT_MAX_KM) return false;
  if (polishCountry(dest.country) === cityCountryPl) return true;
  return km <= CROSS_BORDER_AIRPORT_MAX_KM;
}

function appendCityFlightForAirport(
  city: CityEntry,
  cityCountryPl: string,
  origin: FlightAirportLink,
  originCoords: { lat: number; lng: number },
  dests: readonly CatalogueDestination[],
  matchedCityIdByIata: ReadonlyMap<string, string | null>,
  out: CityDirectFlight[],
): void {
  if (city.airports.includes(origin.iata)) return;
  const matched = dests.filter((dest) => destServesCity(city, cityCountryPl, dest, matchedCityIdByIata));
  for (const dest of matched) {
    out.push({
      origin,
      fromPhrase: fromAirportPhrase(origin),
      originHref: `/${origin.slug}`,
      connectionsHref: `/${origin.slug}/polaczenia`,
      destIata: dest.iata,
      destAirportName: cleanLabel(dest.name),
      carriers: sortCarrierList(dest.providers),
      flightMinutes: estimateFlightMinutes(originCoords.lat, originCoords.lng, dest.lat, dest.lng),
      isPrimaryForCity: matchedCityIdByIata.get(dest.iata) === city.id,
    });
  }
}

function buildDirectFlightsForCity(
  city: CityEntry,
  originTables: ReadonlyArray<{
    airport: FlightAirportLink;
    coords: { lat: number; lng: number };
    dests: readonly CatalogueDestination[];
  }>,
  matchedCityIdByIata: ReadonlyMap<string, string | null>,
): CityDirectFlight[] {
  const cityCountryPl = polishCountry(city.country);
  const flights: CityDirectFlight[] = [];
  for (const entry of originTables) {
    appendCityFlightForAirport(
      city,
      cityCountryPl,
      entry.airport,
      entry.coords,
      entry.dests,
      matchedCityIdByIata,
      flights,
    );
  }
  return flights.sort(
    (a, b) => a.flightMinutes - b.flightMinutes || a.origin.name.localeCompare(b.origin.name, 'pl'),
  );
}

function recordDestinationCityMatch(
  dest: CatalogueDestination,
  lookup: CityLookup,
  out: Map<string, string | null>,
): void {
  if (out.has(dest.iata)) return;
  const matched = matchCityForDestination(dest, lookup);
  out.set(dest.iata, matched ? matched.id : null);
}

function buildMatchedCityIdByIata(
  destinationsByOrigin: Record<string, CatalogueDestination[]>,
  lookup: CityLookup,
): Map<string, string | null> {
  const out = new Map<string, string | null>();
  for (const dest of Object.values(destinationsByOrigin).flat()) {
    recordDestinationCityMatch(dest, lookup, out);
  }
  return out;
}

export function buildDirectFlightsByCityId(generatedAt: string): Map<string, CityDirectFlight[]> {
  const catalogue = buildCatalogue(generatedAt);
  const airportsByIata = new Map(catalogue.airports.map((airport) => [airport.iata, airport]));
  const lookup = buildCityLookup([]);
  const matchedCityIdByIata = buildMatchedCityIdByIata(catalogue.destinations, lookup);
  const originTables = FLIGHT_AIRPORT_LINKS.map((airport) => ({
    airport,
    coords: originCoordsFromCatalogue(airport.iata, airportsByIata),
    dests: catalogue.destinations[airport.iata] ?? [],
  }));
  const map = new Map<string, CityDirectFlight[]>();
  for (const city of CITY_ENTRIES) {
    map.set(city.id, buildDirectFlightsForCity(city, originTables, matchedCityIdByIata));
  }
  return map;
}
