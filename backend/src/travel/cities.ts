import { todayWarsaw } from '../seed/core/dates';
import { canonicalIata, destinationsFrom, type Destination } from './airports';
import citiesJson from './data/cities.json';
import {
  clearRouteDaysCache,
  epochDay,
  isPastPublishedSchedule,
  loadOriginSchedules,
  maskHasEpochDay,
  SCHEDULE_FALLBACK_MIN_DAYS,
  type DbReader,
  type DecodedRouteRow,
  type OriginScheduleCacheEntry,
} from './routeDays';

export interface CityFacts {
  costLocalUsd: number;
  internetMbps: number;
  tempNowC: number;
  humidityNow: number;
  airQualityNow: number;
  airQualityYear: number;
  safety: number | null;
  cleanliness: number | null;
  fun: number | null;
  nightlife: number | null;
  walkability: number | null;
  healthcare: number | null;
  english: number | null;
  lgbtFriendly: number | null;
  femaleFriendly: number | null;
  overall: number | null;
}

export interface CityEntry {
  id: string;
  name: string;
  namePl: string;
  country: string;
  countryCode: string;
  lat: number;
  lng: number;
  bandRank: number;
  costUsd: number;
  population: number;
  airports: string[];
  imageUrl: string;
  imageLargeUrl: string;
  imageCredit: ImageCredit | null;
  videoUrl: string | null;
  nearby: string[];
  next: string[];
  similar: string[];
  addressAliases?: string[];
  facts: CityFacts;
}

export interface ImageCredit {
  photoUrl: string;
  author: string;
  authorUrl: string;
}

export interface CityConnection {
  iata: string;
  carriers: string[];
}

export interface CityView {
  id: string;
  name: string;
  namePl: string;
  country: string;
  countryCode: string;
  lat: number;
  lng: number;
  bandRank: number;
  costUsd: number;
  population: number;
  imageUrl: string;
  imageLargeUrl: string;
  imageCredit: ImageCredit | null;
  videoUrl: string | null;
  nearby: string[];
  next: string[];
  similar: string[];
  facts: CityFacts;
  airports: string[];
  reachable: boolean;
  scheduleConfirmed?: boolean;
  connections: CityConnection[];
  season: CitySeasonMonth[];
}

export const CITY_ENTRIES = citiesJson as CityEntry[];

interface CityRow {
  id: string;
  name: string;
  name_pl: string;
  country: string;
  country_code: string;
  lat: number;
  lng: number;
  band_rank: number;
  cost_usd: number;
  population: number;
  airports: string;
  image_url: string;
  image_large_url: string;
  image_credit_name: string | null;
  image_credit_url: string | null;
  image_photo_url: string | null;
  video_url: string | null;
  nearby: string;
  next: string;
  similar: string;
  facts: string;
}

interface ReachableDestState {
  carriers: Set<string>;
  confirmed: boolean;
}

function parseList(raw: string): string[] {
  try {
    const value = JSON.parse(raw);
    return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
  } catch {
    return [];
  }
}

function creditFrom(row: CityRow): ImageCredit | null {
  if (!row.image_photo_url) return null;
  return {
    photoUrl: row.image_photo_url,
    author: row.image_credit_name ?? '',
    authorUrl: row.image_credit_url ?? '',
  };
}

function parseFacts(raw: string): CityFacts {
  try {
    return JSON.parse(raw) as CityFacts;
  } catch {
    return CITY_ENTRIES[0].facts;
  }
}

export async function saveCities(db: D1Database, entries: CityEntry[]): Promise<number> {
  const now = Date.now();
  const statements = entries.map((entry) =>
    db
      .prepare(
        `INSERT INTO travel_cities
           (id, name, name_pl, country, country_code, lat, lng, band_rank, cost_usd,
            population, airports, image_url, image_large_url,
            image_credit_name, image_credit_url, image_photo_url, video_url,
            nearby, next, similar, facts, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET
           name=excluded.name, name_pl=excluded.name_pl, country=excluded.country,
           country_code=excluded.country_code, lat=excluded.lat, lng=excluded.lng,
           band_rank=excluded.band_rank, cost_usd=excluded.cost_usd,
           population=excluded.population,
           airports=excluded.airports, image_url=excluded.image_url,
           image_large_url=excluded.image_large_url,
           image_credit_name=excluded.image_credit_name,
           image_credit_url=excluded.image_credit_url,
           image_photo_url=excluded.image_photo_url,
           video_url=excluded.video_url,
           nearby=excluded.nearby, next=excluded.next, similar=excluded.similar,
           facts=excluded.facts, updated_at=excluded.updated_at`,
      )
      .bind(
        entry.id, entry.name, entry.namePl, entry.country, entry.countryCode,
        entry.lat, entry.lng, entry.bandRank, entry.costUsd, entry.population,
        JSON.stringify(entry.airports),
        entry.imageUrl, entry.imageLargeUrl,
        entry.imageCredit?.author ?? null, entry.imageCredit?.authorUrl ?? null,
        entry.imageCredit?.photoUrl ?? null, entry.videoUrl,
        JSON.stringify(entry.nearby), JSON.stringify(entry.next), JSON.stringify(entry.similar),
        JSON.stringify(entry.facts), now,
      ),
  );
  for (let i = 0; i < statements.length; i += 50) {
    await db.batch(statements.slice(i, i + 50));
  }
  clearCitiesCache();
  return entries.length;
}

function addReachableCarrier(
  out: Map<string, ReachableDestState>,
  rawDest: string,
  carrier: string,
  confirmed: boolean,
): void {
  const dest = canonicalIata(rawDest);
  const state = out.get(dest) ?? { carriers: new Set<string>(), confirmed: false };
  state.carriers.add(carrier);
  if (confirmed) state.confirmed = true;
  out.set(dest, state);
}

function applyDecodedRouteRowForDay(
  row: DecodedRouteRow,
  targetDay: number,
  out: Map<string, ReachableDestState>,
  covered: Set<string>,
): void {
  covered.add(`${canonicalIata(row.dest)}|${row.carrier}`);
  if (maskHasEpochDay(row.schedule, targetDay)) {
    addReachableCarrier(out, row.dest, row.carrier, true);
    return;
  }
  if (isPastPublishedSchedule(row.schedule, targetDay)) {
    addReachableCarrier(out, row.dest, row.carrier, false);
  }
}

function applyOriginScheduleForDay(
  entry: OriginScheduleCacheEntry,
  targetDay: number,
  out: Map<string, ReachableDestState>,
  meta: { minStart: number | null; maxPublishedEnd: number | null; covered: Set<string>; totalRows: number },
): void {
  meta.totalRows += entry.rows.length;
  if (entry.minStart !== null) {
    meta.minStart = meta.minStart === null || entry.minStart < meta.minStart ? entry.minStart : meta.minStart;
  }
  if (entry.maxPublishedEnd !== null) {
    meta.maxPublishedEnd = meta.maxPublishedEnd === null || entry.maxPublishedEnd > meta.maxPublishedEnd
      ? entry.maxPublishedEnd
      : meta.maxPublishedEnd;
  }
  for (const row of entry.rows) {
    applyDecodedRouteRowForDay(row, targetDay, out, meta.covered);
  }
}

function addUncoveredCarrier(
  iata: string,
  carrier: string,
  covered: Set<string>,
  out: Map<string, ReachableDestState>,
): void {
  const key = `${canonicalIata(iata)}|${carrier}`;
  if (covered.has(key)) return;
  addReachableCarrier(out, iata, carrier, false);
}

function addStaticDestForFallback(
  dest: Destination,
  covered: Set<string>,
  out: Map<string, ReachableDestState>,
): void {
  for (const carrier of dest.providers) {
    addUncoveredCarrier(dest.iata, carrier, covered, out);
  }
}

function applyStaticFallbackForOrigins(
  origins: string[],
  covered: Set<string>,
  out: Map<string, ReachableDestState>,
): void {
  const dests = origins.flatMap((origin) => destinationsFrom(origin));
  for (const dest of dests) {
    addStaticDestForFallback(dest, covered, out);
  }
}

function computeCityFallbackFloor(
  minStart: number | null,
  maxPublishedEnd: number | null,
  todayEpoch: number,
): number {
  if (maxPublishedEnd !== null) return maxPublishedEnd;
  if (minStart !== null) return minStart + SCHEDULE_FALLBACK_MIN_DAYS;
  return todayEpoch + SCHEDULE_FALLBACK_MIN_DAYS;
}

async function reachableDests(
  db: DbReader,
  origins: string[],
  day: string,
): Promise<Map<string, ReachableDestState>> {
  const out = new Map<string, ReachableDestState>();
  if (origins.length === 0) return out;
  const targetDay = epochDay(day);
  const byOrigin = await loadOriginSchedules(db, origins);
  const meta = {
    minStart: null as number | null,
    maxPublishedEnd: null as number | null,
    covered: new Set<string>(),
    totalRows: 0,
  };
  for (const entry of byOrigin.values()) {
    applyOriginScheduleForDay(entry, targetDay, out, meta);
  }
  if (meta.totalRows === 0) {
    applyStaticFallbackForOrigins(origins, meta.covered, out);
    return out;
  }
  const fallbackFloor = computeCityFallbackFloor(meta.minStart, meta.maxPublishedEnd, epochDay(todayWarsaw()));
  if (targetDay >= fallbackFloor) {
    applyStaticFallbackForOrigins(origins, meta.covered, out);
  }
  return out;
}

export interface CityBreakView {
  cities: CityView[];
  airports: CityConnection[];
}

export interface CitySeasonMonth {
  month: number;
  nights: number;
  index: number;
  tempC: number;
  precipMm: number;
  sun: number;
  weather: number;
}

interface CitySeasonRow {
  city_id: string;
  month: number;
  nights: number;
  idx: number;
  temp_c: number;
  precip_mm: number;
  sun: number;
  weather: number;
}

const CITIES_CACHE_TTL_MS = 3_600_000;
const CITIES_RESPONSE_TTL_MS = 15 * 60_000;
const MAX_CITIES_RESPONSE_CACHE = 32;
const DEFAULT_FACTS_JSON = JSON.stringify(CITY_ENTRIES[0].facts);
const UNREACHABLE_CITY_SUFFIX = ',"reachable":false,"connections":[]}';

interface ParsedCityStatic {
  id: string;
  name: string;
  namePl: string;
  country: string;
  countryCode: string;
  lat: number;
  lng: number;
  bandRank: number;
  costUsd: number;
  population: number;
  imageUrl: string;
  imageLargeUrl: string;
  imageCredit: ImageCredit | null;
  videoUrl: string | null;
  nearby: string[];
  next: string[];
  similar: string[];
  facts: CityFacts;
  airports: string[];
  season: CitySeasonMonth[];
}

interface SerializedCityStatic {
  airports: string[];
  prefixJson: string;
  unreachableJson: string;
}

let citiesStaticCache: { storedAt: number; rows: ParsedCityStatic[] } | null = null;
let citiesJsonCache: { storedAt: number; rows: SerializedCityStatic[] } | null = null;
let seasonCache: { storedAt: number; data: Map<string, CitySeasonMonth[]> } | null = null;
const citiesResponseCache = new Map<string, { storedAt: number; json: string }>();

export function clearCitiesCache(): void {
  citiesStaticCache = null;
  citiesJsonCache = null;
  seasonCache = null;
  citiesResponseCache.clear();
  clearRouteDaysCache();
}

function parseCityStatic(row: CityRow, season: Map<string, CitySeasonMonth[]>): ParsedCityStatic {
  return {
    id: row.id,
    name: row.name,
    namePl: row.name_pl,
    country: row.country,
    countryCode: row.country_code,
    lat: row.lat,
    lng: row.lng,
    bandRank: row.band_rank,
    costUsd: row.cost_usd,
    population: row.population,
    imageUrl: row.image_url,
    imageLargeUrl: row.image_large_url,
    imageCredit: creditFrom(row),
    videoUrl: row.video_url,
    nearby: parseList(row.nearby),
    next: parseList(row.next),
    similar: parseList(row.similar),
    facts: parseFacts(row.facts),
    airports: parseList(row.airports),
    season: season.get(row.id) ?? [],
  };
}

function rawJsonArrayOrEmpty(raw: string): string {
  const trimmed = raw ? raw.trim() : '';
  return trimmed.startsWith('[') && trimmed.endsWith(']') ? trimmed : '[]';
}

function rawJsonObjectOrDefault(raw: string): string {
  const trimmed = raw ? raw.trim() : '';
  return trimmed.startsWith('{') && trimmed.endsWith('}') ? trimmed : DEFAULT_FACTS_JSON;
}

function jsonFiniteNumber(value: number | null | undefined): string {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : 'null';
}

function appendSeasonJsonFragment(out: Map<string, string[]>, r: CitySeasonRow): void {
  const list = out.get(r.city_id) ?? [];
  list.push(
    `{"month":${jsonFiniteNumber(r.month)},"nights":${jsonFiniteNumber(r.nights)},"index":${jsonFiniteNumber(r.idx)},"tempC":${jsonFiniteNumber(r.temp_c)},"precipMm":${jsonFiniteNumber(r.precip_mm)},"sun":${jsonFiniteNumber(r.sun)},"weather":${jsonFiniteNumber(r.weather)}}`,
  );
  out.set(r.city_id, list);
}

function serializeCityStatic(row: CityRow, seasonJsonByCity: Map<string, string[]>): SerializedCityStatic {
  const airports = parseList(row.airports);
  const head = JSON.stringify({
    id: row.id,
    name: row.name,
    namePl: row.name_pl,
    country: row.country,
    countryCode: row.country_code,
    lat: row.lat,
    lng: row.lng,
    bandRank: row.band_rank,
    costUsd: row.cost_usd,
    population: row.population,
    imageUrl: row.image_url,
    imageLargeUrl: row.image_large_url,
    imageCredit: creditFrom(row),
    videoUrl: row.video_url,
  }).slice(0, -1);
  const seasonList = seasonJsonByCity.get(row.id);
  const seasonJson = seasonList ? `[${seasonList.join(',')}]` : '[]';
  const prefixJson = `${head},"nearby":${rawJsonArrayOrEmpty(row.nearby)},"next":${rawJsonArrayOrEmpty(row.next)},"similar":${rawJsonArrayOrEmpty(row.similar)},"facts":${rawJsonObjectOrDefault(row.facts)},"airports":${JSON.stringify(airports)},"season":${seasonJson}`;
  return { airports, prefixJson, unreachableJson: `${prefixJson}${UNREACHABLE_CITY_SUFFIX}` };
}

const SELECT_TRAVEL_CITIES_SQL = `SELECT id, name, name_pl, country, country_code, lat, lng, band_rank, cost_usd,
       population, airports, image_url, image_large_url,
       image_credit_name, image_credit_url, image_photo_url, video_url,
              nearby, next, similar, facts
       FROM travel_cities ORDER BY band_rank, cost_usd DESC`;

const SELECT_CITY_SEASON_SQL = 'SELECT city_id, month, nights, idx, temp_c, precip_mm, sun, weather FROM city_season ORDER BY month';

async function cachedCitiesStatic(db: DbReader): Promise<ParsedCityStatic[]> {
  if (citiesStaticCache && Date.now() - citiesStaticCache.storedAt < CITIES_CACHE_TTL_MS) {
    return citiesStaticCache.rows;
  }
  const [{ results }, season] = await Promise.all([
    db.prepare(SELECT_TRAVEL_CITIES_SQL).all<CityRow>(),
    citySeasonByCity(db),
  ]);
  const rows = (results ?? []).map((row) => parseCityStatic(row, season));
  citiesStaticCache = { storedAt: Date.now(), rows };
  return rows;
}

async function cachedCitiesJsonStatic(db: DbReader): Promise<SerializedCityStatic[]> {
  if (citiesJsonCache && Date.now() - citiesJsonCache.storedAt < CITIES_CACHE_TTL_MS) {
    return citiesJsonCache.rows;
  }
  const [citiesRes, seasonRes] = await Promise.all([
    db.prepare(SELECT_TRAVEL_CITIES_SQL).all<CityRow>(),
    db.prepare(SELECT_CITY_SEASON_SQL).all<CitySeasonRow>(),
  ]);
  const seasonJsonByCity = new Map<string, string[]>();
  for (const r of seasonRes.results ?? []) {
    appendSeasonJsonFragment(seasonJsonByCity, r);
  }
  const rows = (citiesRes.results ?? []).map((row) => serializeCityStatic(row, seasonJsonByCity));
  citiesJsonCache = { storedAt: Date.now(), rows };
  return rows;
}

export async function citySeasonByCity(db: DbReader): Promise<Map<string, CitySeasonMonth[]>> {
  if (seasonCache && Date.now() - seasonCache.storedAt < CITIES_CACHE_TTL_MS) {
    return seasonCache.data;
  }
  const { results } = await db
    .prepare(SELECT_CITY_SEASON_SQL)
    .all<CitySeasonRow>();
  const out = new Map<string, CitySeasonMonth[]>();
  for (const r of results ?? []) {
    const list = out.get(r.city_id) ?? [];
    list.push({
      month: r.month,
      nights: r.nights,
      index: r.idx,
      tempC: r.temp_c,
      precipMm: r.precip_mm,
      sun: r.sun,
      weather: r.weather,
    });
    out.set(r.city_id, list);
  }
  seasonCache = { storedAt: Date.now(), data: out };
  return out;
}

function appendMatchedAirport(
  iata: string,
  reachable: Map<string, ReachableDestState>,
  acc: { connections: CityConnection[]; confirmed: boolean },
): void {
  const state = reachable.get(iata);
  if (!state) return;
  acc.connections.push({ iata, carriers: [...state.carriers].sort() });
  if (state.confirmed) acc.confirmed = true;
}

function matchCityAirports(
  airports: string[],
  reachable: Map<string, ReachableDestState>,
): { connections: CityConnection[]; confirmed: boolean } {
  const acc = { connections: [] as CityConnection[], confirmed: false };
  for (const iata of airports) {
    appendMatchedAirport(iata, reachable, acc);
  }
  return acc;
}

function buildCityView(city: ParsedCityStatic, reachable: Map<string, ReachableDestState>): CityView {
  const { connections, confirmed } = matchCityAirports(city.airports, reachable);
  const isReachable = connections.length > 0;
  const base: CityView = { ...city, reachable: isReachable, connections };
  if (!isReachable) return base;
  return { ...base, scheduleConfirmed: confirmed };
}

function buildCityJsonFragment(city: SerializedCityStatic, reachable: Map<string, ReachableDestState>): string {
  const { connections, confirmed } = matchCityAirports(city.airports, reachable);
  if (connections.length === 0) return city.unreachableJson;
  return `${city.prefixJson},"reachable":true,"connections":${JSON.stringify(connections)},"scheduleConfirmed":${confirmed}}`;
}

function evictOldestCitiesResponse(): void {
  const oldest = citiesResponseCache.keys().next().value;
  if (oldest !== undefined) citiesResponseCache.delete(oldest);
}

function storeCitiesResponse(key: string, json: string, now: number): void {
  citiesResponseCache.delete(key);
  if (citiesResponseCache.size >= MAX_CITIES_RESPONSE_CACHE) evictOldestCitiesResponse();
  citiesResponseCache.set(key, { storedAt: now, json });
}

export async function cityBreakForDay(db: DbReader, origins: string[], day: string): Promise<CityBreakView> {
  const [reachable, staticCities] = await Promise.all([
    reachableDests(db, origins, day),
    cachedCitiesStatic(db),
  ]);
  const airports = [...reachable.entries()]
    .map(([iata, state]) => ({ iata, carriers: [...state.carriers].sort() }))
    .sort((a, b) => a.iata.localeCompare(b.iata));
  const cities = staticCities.map((city) => buildCityView(city, reachable));
  return { cities, airports };
}

export async function cityBreakJsonForDay(db: DbReader, origins: string[], day: string): Promise<string> {
  const now = Date.now();
  const key = `${[...origins].sort().join(',')}|${day}`;
  const hit = citiesResponseCache.get(key);
  if (hit && now >= hit.storedAt && now - hit.storedAt < CITIES_RESPONSE_TTL_MS) {
    return hit.json;
  }
  const [reachable, staticCities] = await Promise.all([
    reachableDests(db, origins, day),
    cachedCitiesJsonStatic(db),
  ]);
  const airports = [...reachable.entries()]
    .map(([iata, state]) => ({ iata, carriers: [...state.carriers].sort() }))
    .sort((a, b) => a.iata.localeCompare(b.iata));
  const cityFragments = staticCities.map((city) => buildCityJsonFragment(city, reachable));
  const json = `{"cities":[${cityFragments.join(',')}],"airports":${JSON.stringify(airports)}}`;
  if (staticCities.length > 0) storeCitiesResponse(key, json, now);
  return json;
}
