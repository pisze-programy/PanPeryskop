import { FLIGHT_AIRPORT_LINKS, type FlightAirportLink } from '../../../config/seo';
import { RESTAURANTS, type RestaurantEntry } from '../../../seed/manual/restaurants';
import { buildCatalogue } from '../../../travel/catalogue';
import { grammarForCity, slugifyPl, type CityGrammar } from '../../domain/polish';

export type AllowedAwardCode = '3*' | '2*' | '1*' | 'bib';

export interface FactualRestaurant {
  id: string;
  name: string;
  city: string;
  citySlug: string;
  address: string;
  awardCode: AllowedAwardCode;
  awardLabel: string;
  awardRank: number;
  cuisine: string;
  lat: number;
  lng: number;
  websiteUrl: string | null;
  websiteLabel: string | null;
}

export interface MichelinCityGroup {
  city: string;
  citySlug: string;
  grammar: CityGrammar;
  restaurants: FactualRestaurant[];
  threeStarCount: number;
  twoStarCount: number;
  oneStarCount: number;
  bibCount: number;
  hasWydarzeniaPage: boolean;
  flightAirports: FlightAirportLink[];
}

export interface MichelinDataset {
  buildDay: string;
  restaurants: FactualRestaurant[];
  allCityGroups: MichelinCityGroup[];
  multiCityGroups: MichelinCityGroup[];
  singleCityGroups: MichelinCityGroup[];
  threeStarCount: number;
  twoStarCount: number;
  oneStarCount: number;
  bibCount: number;
}

export const MICHELIN_DISCLAIMER_PL =
  'Zestawienie prezentuje wyłącznie publicznie znane informacje faktograficzne (nazwę, adres, rodzaj kuchni, oficjalną stronę internetową oraz wyróżnienie). Pan Peryskop jest niezależnym serwisem i nie jest powiązany z firmą Michelin ani Przewodnikiem Michelin.';

const AWARD_META: Record<AllowedAwardCode, { label: string; rank: number }> = {
  '3*': { label: '3 gwiazdki', rank: 0 },
  '2*': { label: '2 gwiazdki', rank: 1 },
  '1*': { label: '1 gwiazdka', rank: 2 },
  bib: { label: 'Bib Gourmand', rank: 3 },
};

const AIRPORT_BY_IATA = new Map(FLIGHT_AIRPORT_LINKS.map((item) => [item.iata, item]));

function isAllowedAward(raw: string): raw is AllowedAwardCode {
  return raw === '3*' || raw === '2*' || raw === '1*' || raw === 'bib';
}

function parseUrlSafe(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function sanitizeOfficialWebsite(raw: string): { url: string | null; label: string | null } {
  const trimmed = raw.trim();
  if (!trimmed) return { url: null, label: null };
  const parsed = parseUrlSafe(trimmed);
  if (!parsed) return { url: null, label: null };
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return { url: null, label: null };
  const host = parsed.hostname.toLowerCase();
  if (host.includes('michelin.com')) return { url: null, label: null };
  const cleanHost = host.replace(/^www\./, '');
  const label = cleanHost === 'instagram.com' ? 'Instagram' : cleanHost;
  return { url: parsed.toString(), label };
}

function toFactualRestaurant(entry: RestaurantEntry): FactualRestaurant | null {
  if (!isAllowedAward(entry.award)) return null;
  const meta = AWARD_META[entry.award];
  const website = sanitizeOfficialWebsite(entry.website);
  return {
    id: entry.id,
    name: entry.name.trim(),
    city: entry.city.trim(),
    citySlug: slugifyPl(entry.city),
    address: entry.address.trim(),
    awardCode: entry.award,
    awardLabel: meta.label,
    awardRank: meta.rank,
    cuisine: entry.cuisine.trim(),
    lat: entry.lat,
    lng: entry.lng,
    websiteUrl: website.url,
    websiteLabel: website.label,
  };
}

function compareRestaurants(a: FactualRestaurant, b: FactualRestaurant): number {
  if (a.awardRank !== b.awardRank) return a.awardRank - b.awardRank;
  const cityCmp = a.city.localeCompare(b.city, 'pl');
  if (cityCmp !== 0) return cityCmp;
  return a.name.localeCompare(b.name, 'pl');
}

function addRestaurantToCityMap(
  bySlug: Map<string, { city: string; items: FactualRestaurant[] }>,
  restaurant: FactualRestaurant,
): void {
  const existing = bySlug.get(restaurant.citySlug);
  if (existing) {
    existing.items.push(restaurant);
    return;
  }
  bySlug.set(restaurant.citySlug, { city: restaurant.city, items: [restaurant] });
}

function airportsForCitySlug(
  citySlug: string,
  catalogueAirportsByCity: ReadonlyMap<string, string[]>,
): FlightAirportLink[] {
  const iatas = catalogueAirportsByCity.get(citySlug) ?? [];
  return iatas
    .map((iata) => AIRPORT_BY_IATA.get(iata))
    .filter((item): item is FlightAirportLink => item !== undefined);
}

function buildCityGroup(
  citySlug: string,
  city: string,
  items: FactualRestaurant[],
  catalogueCityIds: ReadonlySet<string>,
  catalogueAirportsByCity: ReadonlyMap<string, string[]>,
): MichelinCityGroup {
  const sorted = [...items].sort(compareRestaurants);
  return {
    city,
    citySlug,
    grammar: grammarForCity(citySlug, city),
    restaurants: sorted,
    threeStarCount: sorted.filter((r) => r.awardCode === '3*').length,
    twoStarCount: sorted.filter((r) => r.awardCode === '2*').length,
    oneStarCount: sorted.filter((r) => r.awardCode === '1*').length,
    bibCount: sorted.filter((r) => r.awardCode === 'bib').length,
    hasWydarzeniaPage: catalogueCityIds.has(citySlug),
    flightAirports: airportsForCitySlug(citySlug, catalogueAirportsByCity),
  };
}

export function buildMichelinDataset(
  generatedAt: string,
  entries: readonly RestaurantEntry[] = RESTAURANTS,
): MichelinDataset {
  const buildDay = generatedAt.slice(0, 10);
  const catalogue = buildCatalogue(generatedAt);
  const catalogueCityIds = new Set(catalogue.cities.map((c) => c.id));
  const catalogueAirportsByCity = new Map(catalogue.cities.map((c) => [c.id, c.airports]));
  const restaurants = entries
    .map(toFactualRestaurant)
    .filter((item): item is FactualRestaurant => item !== null)
    .sort(compareRestaurants);
  const bySlug = new Map<string, { city: string; items: FactualRestaurant[] }>();
  for (const item of restaurants) addRestaurantToCityMap(bySlug, item);
  const allCityGroups = [...bySlug.entries()]
    .map(([citySlug, bucket]) =>
      buildCityGroup(citySlug, bucket.city, bucket.items, catalogueCityIds, catalogueAirportsByCity),
    )
    .sort((a, b) => b.restaurants.length - a.restaurants.length || a.city.localeCompare(b.city, 'pl'));
  return {
    buildDay,
    restaurants,
    allCityGroups,
    multiCityGroups: allCityGroups.filter((group) => group.restaurants.length >= 2),
    singleCityGroups: allCityGroups
      .filter((group) => group.restaurants.length === 1)
      .sort((a, b) => a.city.localeCompare(b.city, 'pl')),
    threeStarCount: restaurants.filter((r) => r.awardCode === '3*').length,
    twoStarCount: restaurants.filter((r) => r.awardCode === '2*').length,
    oneStarCount: restaurants.filter((r) => r.awardCode === '1*').length,
    bibCount: restaurants.filter((r) => r.awardCode === 'bib').length,
  };
}
