import { CITIES } from '../admin/cities';
import { resolveGeo, GeoStore } from '../seed/core/geo';
import { diacriticFold } from '../seed/core/match';
import { airportForCity } from './airports';
import citiesJson from './data/cities.json';

interface CityCoordEntry {
  name: string;
  namePl: string;
  lat: number;
  lng: number;
  addressAliases?: string[];
}

export interface TravelGeoInput {
  name: string;
  city: string;
  db?: D1Database;
  store?: GeoStore;
  provider?: string;
  skipNetwork?: boolean;
}

export interface TravelGeoResult {
  lat: number;
  lng: number;
  source: 'venue' | 'airport';
}

function indexCityKey(map: Map<string, { lat: number; lng: number }>, label: string, lat: number, lng: number): void {
  const key = diacriticFold(label).trim();
  if (!key || map.has(key)) return;
  map.set(key, { lat, lng });
}

function indexCityEntry(map: Map<string, { lat: number; lng: number }>, entry: CityCoordEntry): void {
  indexCityKey(map, entry.name, entry.lat, entry.lng);
  indexCityKey(map, entry.namePl, entry.lat, entry.lng);
  for (const alias of entry.addressAliases ?? []) {
    indexCityKey(map, alias, entry.lat, entry.lng);
  }
}

function buildCityGeoIndex(): Map<string, { lat: number; lng: number }> {
  const map = new Map<string, { lat: number; lng: number }>();
  for (const city of CITIES) {
    indexCityKey(map, city.name, city.lat, city.lng);
  }
  for (const entry of citiesJson as CityCoordEntry[]) {
    indexCityEntry(map, entry);
  }
  return map;
}

const CITY_GEO_INDEX = buildCityGeoIndex();

export function lookupCatalogCityGeo(city: string): { lat: number; lng: number } | null {
  const key = diacriticFold(city).trim();
  if (!key) return null;
  return CITY_GEO_INDEX.get(key) ?? null;
}

async function lookupStoreGeo(store: GeoStore | undefined, name: string, city: string): Promise<TravelGeoResult | null> {
  if (!store) return null;
  const cached = await store.get(name, city);
  return cached ? { lat: cached.lat, lng: cached.lng, source: 'venue' } : null;
}

function lookupStaticFallback(city: string): TravelGeoResult | null {
  const catalogHit = lookupCatalogCityGeo(city);
  if (catalogHit) return { lat: catalogHit.lat, lng: catalogHit.lng, source: 'venue' };
  const airport = airportForCity(city);
  return airport ? { lat: airport.lat, lng: airport.lng, source: 'airport' } : null;
}

async function resolveCachedOnly(input: TravelGeoInput, name: string): Promise<TravelGeoResult | null> {
  const cached = await lookupStoreGeo(input.store, name, input.city);
  if (cached) return cached;
  return lookupStaticFallback(input.city);
}

function lookupCityOnlyCatalog(name: string, city: string): TravelGeoResult | null {
  const isCityOnly = name.length === 0 || diacriticFold(name) === diacriticFold(city);
  if (!isCityOnly) return null;
  const catalogHit = lookupCatalogCityGeo(city);
  return catalogHit ? { lat: catalogHit.lat, lng: catalogHit.lng, source: 'venue' } : null;
}

export async function resolveTravelGeo(input: TravelGeoInput): Promise<TravelGeoResult | null> {
  const trimmedName = input.name.trim();
  const trimmedCity = input.city.trim();
  if (input.skipNetwork) return resolveCachedOnly(input, trimmedName || trimmedCity);
  const cityHit = lookupCityOnlyCatalog(trimmedName, trimmedCity);
  if (cityHit) return cityHit;
  const geo = await resolveGeo({
    name: trimmedName,
    city: trimmedCity,
    db: input.db,
    store: input.store,
    provider: input.provider,
  });
  if (geo) return { lat: geo.lat, lng: geo.lng, source: 'venue' };
  const airport = airportForCity(trimmedCity);
  if (airport) return { lat: airport.lat, lng: airport.lng, source: 'airport' };
  const fallbackCity = lookupCatalogCityGeo(trimmedCity);
  return fallbackCity ? { lat: fallbackCity.lat, lng: fallbackCity.lng, source: 'venue' } : null;
}
