import type { HolidaySourceHost, HolidaySourceIndex } from './holidayProviders';

export type HolidayFetchTier = 't1' | 't1_5' | 't2' | 'micro';
export type HolidayQuotaTier = HolidayFetchTier | 'all' | 'all_sample';

export const SOURCE_PRIORITY: Readonly<Record<HolidaySourceHost, number>> = {
  'r.pl': 0,
  'tui.pl': 1,
  'fly.pl': 2,
  'dreamtours.pl': 3,
  'wakacje.pl': 4,
  'urlop.pl': 5,
};

export interface HolidayAirportSpec {
  code: string;
  city: string;
  name: string;
  country: string;
  tier: number;
  fetchTier: HolidayFetchTier;
  wakacjeDepartureId: number;
  snapshotCap: number;
}

export interface HolidayQuotaSpec {
  perWindowMin: number;
  nights1To5Min: number;
  nights9To15Min: number;
  nights16PlusMin: number;
  exoticMin: number;
  roundTripMin: number;
}

export const HOLIDAY_ALL_ORIGIN = {
  code: 'ALL',
  city: 'Wszystkie lotniska',
  name: 'Wszystkie lotniska',
  country: 'ALL',
  tier: 0,
  snapshotCap: 1200,
} as const;

export const HOLIDAY_PL15_ORIGIN = {
  code: 'PL15',
  city: 'Cała Polska',
  name: 'Cała Polska (15 lotnisk)',
  country: 'PL',
  tier: 0,
} as const;

export const HOLIDAY_AIRPORTS: readonly HolidayAirportSpec[] = [
  { code: 'WAW', city: 'Warszawa', name: 'Warszawa (Chopin)', country: 'PL', tier: 1, fetchTier: 't1', wakacjeDepartureId: 10119, snapshotCap: 1200 },
  { code: 'KTW', city: 'Katowice', name: 'Katowice', country: 'PL', tier: 1, fetchTier: 't1', wakacjeDepartureId: 2622, snapshotCap: 1200 },
  { code: 'GDN', city: 'Gdańsk', name: 'Gdańsk', country: 'PL', tier: 1, fetchTier: 't1', wakacjeDepartureId: 2880, snapshotCap: 1200 },
  { code: 'KRK', city: 'Kraków', name: 'Kraków', country: 'PL', tier: 1, fetchTier: 't1', wakacjeDepartureId: 2696, snapshotCap: 1200 },
  { code: 'WRO', city: 'Wrocław', name: 'Wrocław', country: 'PL', tier: 1, fetchTier: 't1', wakacjeDepartureId: 256, snapshotCap: 1200 },
  { code: 'POZ', city: 'Poznań', name: 'Poznań', country: 'PL', tier: 1, fetchTier: 't1', wakacjeDepartureId: 2632, snapshotCap: 1200 },
  { code: 'BER', city: 'Berlin', name: 'Berlin', country: 'DE', tier: 2, fetchTier: 't1_5', wakacjeDepartureId: 3301, snapshotCap: 800 },
  { code: 'WMI', city: 'Warszawa', name: 'Warszawa (Modlin)', country: 'PL', tier: 2, fetchTier: 't1_5', wakacjeDepartureId: 9758, snapshotCap: 800 },
  { code: 'RZE', city: 'Rzeszów', name: 'Rzeszów', country: 'PL', tier: 2, fetchTier: 't2', wakacjeDepartureId: 1909, snapshotCap: 600 },
  { code: 'LCJ', city: 'Łódź', name: 'Łódź', country: 'PL', tier: 2, fetchTier: 't2', wakacjeDepartureId: 2654, snapshotCap: 600 },
  { code: 'LUZ', city: 'Lublin', name: 'Lublin', country: 'PL', tier: 2, fetchTier: 't2', wakacjeDepartureId: 272, snapshotCap: 600 },
  // 2727 returns zero offers on wakacje.pl; live departure id for Warszawa-Radom is 11688.
  { code: 'RDO', city: 'Radom', name: 'Warszawa (Radom)', country: 'PL', tier: 2, fetchTier: 't2', wakacjeDepartureId: 11688, snapshotCap: 600 },
  { code: 'BZG', city: 'Bydgoszcz', name: 'Bydgoszcz', country: 'PL', tier: 2, fetchTier: 't2', wakacjeDepartureId: 269, snapshotCap: 600 },
  { code: 'PRG', city: 'Praga', name: 'Praga', country: 'CZ', tier: 2, fetchTier: 't2', wakacjeDepartureId: 7325, snapshotCap: 600 },
  { code: 'SZZ', city: 'Szczecin', name: 'Szczecin', country: 'PL', tier: 2, fetchTier: 't2', wakacjeDepartureId: 2904, snapshotCap: 600 },
  { code: 'IEG', city: 'Zielona Góra', name: 'Zielona Góra', country: 'PL', tier: 3, fetchTier: 'micro', wakacjeDepartureId: 306, snapshotCap: 400 },
  { code: 'SZY', city: 'Olsztyn', name: 'Olsztyn (Mazury)', country: 'PL', tier: 3, fetchTier: 'micro', wakacjeDepartureId: 2891, snapshotCap: 400 },
];

export const HOLIDAY_PL15_ORIGIN_CODES: readonly string[] = HOLIDAY_AIRPORTS
  .filter((airport) => airport.country === 'PL')
  .map((airport) => airport.code);

export const HOLIDAY_BORDER_ORIGIN_CODES: readonly string[] = HOLIDAY_AIRPORTS
  .filter((airport) => airport.country !== 'PL')
  .map((airport) => airport.code);

export const HOLIDAY_TIER1_ORIGIN_CODES: readonly string[] = HOLIDAY_AIRPORTS
  .filter((airport) => airport.fetchTier === 't1')
  .map((airport) => airport.code);

export const AIRPORT_BY_CODE: ReadonlyMap<string, HolidayAirportSpec> = new Map(
  HOLIDAY_AIRPORTS.map((airport) => [airport.code, airport]),
);

export const KNOWN_ORIGIN_IATAS: ReadonlySet<string> = new Set(
  HOLIDAY_AIRPORTS.map((airport) => airport.code),
);

export const VALID_SNAPSHOT_ORIGINS: ReadonlySet<string> = new Set([
  HOLIDAY_ALL_ORIGIN.code,
  ...HOLIDAY_AIRPORTS.map((airport) => airport.code),
]);

export const VALID_V2_SHARD_ORIGINS: ReadonlySet<string> = new Set([
  HOLIDAY_ALL_ORIGIN.code,
  HOLIDAY_PL15_ORIGIN.code,
  ...HOLIDAY_AIRPORTS.map((airport) => airport.code),
]);

// Verified live against wakacje.pl POST /v2/api/offers because query.attribute:[35] is ignored.
export const EXOTIC_WAKACJE_COUNTRY_IDS: readonly number[] = [
  14, 26, 38, 39, 86, 87, 98, 105, 146, 211, 275, 375, 389, 416, 422,
];

export const EXOTIC_COUNTRY_NORMS: ReadonlySet<string> = new Set([
  'dominikana',
  'meksyk',
  'malediwy',
  'sri lanka',
  'tanzania',
  'zanzibar',
  'tajlandia',
  'wyspy zielonego przyladka',
  'zielony przyladek',
  'kenia',
  'kuba',
  'seszele',
  'mauritius',
  'oman',
  'emiraty arabskie',
  'zjednoczone emiraty arabskie',
  'zea',
  'wietnam',
  'madagaskar',
  'senegal',
  'indonezja',
  'malezja',
  'gambia',
  'kolumbia',
  'polinezja francuska',
  'indie',
  'jamajka',
  'kostaryka',
  'panama',
  'brazylia',
  'katar',
  'bahrajn',
  'karaiby',
]);

export function normalizeOriginCode(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  if (!KNOWN_ORIGIN_IATAS.has(trimmed)) return null;
  return trimmed;
}

export function normalizeSnapshotOrigin(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim().toUpperCase();
  if (!VALID_SNAPSHOT_ORIGINS.has(trimmed)) return null;
  return trimmed;
}

export function quotaForTier(fetchTier: HolidayQuotaTier): HolidayQuotaSpec {
  if (fetchTier === 'all') {
    return {
      perWindowMin: 30,
      nights1To5Min: 15,
      nights9To15Min: 40,
      nights16PlusMin: 20,
      exoticMin: 30,
      roundTripMin: 40,
    };
  }
  if (fetchTier === 't1') {
    return {
      perWindowMin: 30,
      nights1To5Min: 15,
      nights9To15Min: 40,
      nights16PlusMin: 20,
      exoticMin: 30,
      roundTripMin: 20,
    };
  }
  if (fetchTier === 'all_sample') {
    return {
      perWindowMin: 12,
      nights1To5Min: 10,
      nights9To15Min: 15,
      nights16PlusMin: 10,
      exoticMin: 15,
      roundTripMin: 10,
    };
  }
  if (fetchTier === 't1_5' || fetchTier === 't2') {
    return {
      perWindowMin: 15,
      nights1To5Min: 10,
      nights9To15Min: 15,
      nights16PlusMin: 10,
      exoticMin: 15,
      roundTripMin: 10,
    };
  }
  return {
    perWindowMin: 5,
    nights1To5Min: 3,
    nights9To15Min: 5,
    nights16PlusMin: 3,
    exoticMin: 5,
    roundTripMin: 3,
  };
}

export const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function compareAscii(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

export function stripDiacriticsLower(value: string): string {
  return value
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function slugifyHolidayLabel(value: string): string {
  return stripDiacriticsLower(value)
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function isExoticCountry(countryName: string): boolean {
  return EXOTIC_COUNTRY_NORMS.has(stripDiacriticsLower(countryName));
}

export type BoardGroup = 'all_inclusive' | 'fb' | 'hb' | 'bb' | 'ro' | 'prog';

export type HolidayDiscountSource = 'op' | 'hist';

export type HolidayCornerBadge = 'drop' | 'hot' | 'all_inclusive';

export interface HolidayOfferWire {
  id: string;
  h: string;
  c: string;
  r: string;
  o: string;
  s: number;
  rt?: number;
  rc?: number;
  or: string;
  d: string;
  n: number;
  b: BoardGroup;
  bd: string;
  z: number;
  im: string;
  u: string;
  sh: HolidaySourceHost;
  sc: number;
  fl?: number;
  tg?: number;
  dp?: number;
  pp?: number;
  ds?: HolidayDiscountSource;
  bg?: HolidayCornerBadge;
  oc?: number;
  mp?: number;
}

export interface HolidayOriginManifestItem {
  code: string;
  city: string;
  name: string;
  country: string;
  tier: number;
  gen: string;
  etag: string;
  offerCount: number;
  updatedAt: number;
}

export interface HolidayManifestResponse {
  v: number;
  enabled: boolean;
  disabledMessage: string | null;
  updatedAt: number;
  origins: HolidayOriginManifestItem[];
}

export const BOARD_GROUP_ORDER: readonly BoardGroup[] = [
  'all_inclusive',
  'fb',
  'hb',
  'bb',
  'ro',
  'prog',
];

export const BOARD_GROUPS: ReadonlySet<BoardGroup> = new Set(BOARD_GROUP_ORDER);

export const HOLIDAY_CORNER_BADGES: ReadonlySet<HolidayCornerBadge> = new Set([
  'drop',
  'hot',
  'all_inclusive',
]);

export const HOLIDAY_DISCOUNT_SOURCES: ReadonlySet<HolidayDiscountSource> = new Set([
  'op',
  'hist',
]);

export const HOLIDAY_DISABLED_MESSAGE_DEFAULT = 'Moduł Wycieczki jest chwilowo niedostępny.';

export const DEFAULT_HOLIDAYS_CDN_DIR = '/var/lib/panperyskop/holidays-cdn';
export const DEFAULT_HOLIDAYS_R2_BUCKET = 'panperyskop-holidays';
export const DEFAULT_GZIP_LEVEL = 6;
export const DEFAULT_MIN_KEPT_GENERATIONS = 4;
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';
export const MANIFEST_CACHE_CONTROL =
  'public, max-age=60, s-maxage=300, stale-while-revalidate=3600';
export const MANIFEST_OBJECT_PATH = 'manifest.json';
export const SAFE_V2_OBJECT_PATH_RE = /^v2\/(?:[A-Za-z0-9_-]+\/){1,4}[A-Za-z0-9._-]+\.json$/;
export const GENERATION_SUFFIX_RE = /\.([A-Za-z0-9_-]+)\.json(?:\.gz)?$/;

export function assertSafeCdnObjectPath(objectPath: string): void {
  if (objectPath === MANIFEST_OBJECT_PATH) return;
  if (objectPath.includes('..') || !SAFE_V2_OBJECT_PATH_RE.test(objectPath)) {
    throw new Error(`Invalid holiday CDN object path: ${objectPath}`);
  }
}

export function cacheControlForObjectPath(objectPath: string): string {
  return objectPath === MANIFEST_OBJECT_PATH ? MANIFEST_CACHE_CONTROL : IMMUTABLE_CACHE_CONTROL;
}

export function extractGenerationFromPath(filePath: string): string | null {
  const match = GENERATION_SUFFIX_RE.exec(filePath);
  return match ? match[1] : null;
}

export const HOLIDAY_V2_BOARDS = ['AI', 'HB', 'BB', 'FB', 'RO', 'UAI', 'PROG'] as const;
export type HolidayV2BoardCode = (typeof HOLIDAY_V2_BOARDS)[number];
export type HolidayV2BoardIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type HolidayV2DecadeBucket = 1 | 2 | 3;
export type HolidayV2AggregateOrigin = 'ALL' | 'PL15';

export const HOLIDAY_V2_SINGLE_SHARD_KEY_RE = /^\d{4}-\d{2}$/;
export const HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE = /^\d{4}-\d{2}-d[123]$/;

export function decadeBucketForDay(dayOfMonth: number): HolidayV2DecadeBucket {
  if (dayOfMonth <= 10) return 1;
  if (dayOfMonth <= 20) return 2;
  return 3;
}

export function formatAggregateTermShardKey(
  yearMonth: string,
  decade: HolidayV2DecadeBucket,
): string {
  return `${yearMonth}-d${decade}`;
}

export function v2CatalogPath(gen: string): string {
  return `v2/hotels/catalog.${gen}.json`;
}

export function v2BrowsePath(origin: string, gen: string): string {
  return `v2/browse/${origin}.${gen}.json`;
}

export function v2CalendarPath(origin: string, gen: string): string {
  return `v2/calendar/${origin}.${gen}.json`;
}

export function v2SingleOriginTermsPath(origin: string, yearMonth: string, gen: string): string {
  return `v2/terms/${origin}/${yearMonth}.${gen}.json`;
}

export function v2AggregateTermsPath(
  origin: HolidayV2AggregateOrigin,
  yearMonth: string,
  decade: HolidayV2DecadeBucket,
  gen: string,
): string {
  return `v2/terms/${origin}/${formatAggregateTermShardKey(yearMonth, decade)}.${gen}.json`;
}

export function v2SeoSummaryPath(gen: string): string {
  return `v2/seo/summary.${gen}.json`;
}

export interface HolidayV2OriginManifestEntry {
  code: string;
  city: string;
  name: string;
  country: string;
  tier: number;
  offerCount: number;
  hotelCount: number;
  minPricePln: number | null;
  browsePath: string;
  calendarPath: string;
  termShards: readonly string[];
}

export interface HolidayV2Manifest {
  v: 2;
  enabled: boolean;
  disabledMessage: string | null;
  gen: string;
  updatedAt: number;
  catalogPath: string;
  catalogEtag: string;
  seoSummaryPath: string;
  totalOffers: number;
  totalHotels: number;
  activeSources: readonly HolidaySourceHost[];
  origins: readonly HolidayV2OriginManifestEntry[];
}

// Catalog stores hotelSlug only (no per-offer URL) to keep gzip size near 2 MiB.
export type HolidayV2CatalogHotelTuple = readonly [
  hotelId: string,
  name: string,
  countryIdx: number,
  regionIdx: number,
  stars: number,
  ratingX100: number,
  reviewsCount: number,
  imgPath: string,
  hotelSlug: string,
  hotelTagsMask: number,
];

export interface HolidayV2Catalog {
  v: 2;
  gen: string;
  updatedAt: number;
  countries: readonly string[];
  regions: readonly string[];
  operators: readonly string[];
  boards: readonly HolidayV2BoardCode[];
  origins: readonly string[];
  sources: readonly HolidaySourceHost[];
  hotels: readonly HolidayV2CatalogHotelTuple[];
}

export interface HolidayV2TermsShard {
  v: 2;
  gen: string;
  origin: string;
  shardKey: string;
  baseDay: string;
  count: number;
  h: readonly number[];
  or?: readonly number[];
  src: readonly HolidaySourceIndex[];
  d: readonly number[];
  ni: readonly number[];
  b: readonly HolidayV2BoardIndex[];
  op: readonly number[];
  z: readonly number[];
  r: readonly number[];
  u: readonly string[];
  fl: readonly number[];
  oc: readonly number[];
  sc: readonly number[];
  mp?: readonly number[];
}

export interface HolidayV2BrowseShard {
  v: 2;
  gen: string;
  origin: string;
  baseDay: string;
  count: number;
  h: readonly number[];
  or?: readonly number[];
  src: readonly HolidaySourceIndex[];
  d: readonly number[];
  ni: readonly number[];
  b: readonly HolidayV2BoardIndex[];
  op: readonly number[];
  z: readonly number[];
  r: readonly number[];
  u: readonly string[];
  fl: readonly number[];
  oc: readonly number[];
  sc: readonly number[];
  mp?: readonly number[];
  tc: readonly number[];
  bm: readonly number[];
  fm: readonly number[];
  nm: readonly number[];
  lm: readonly number[];
}

export interface HolidayV2CalendarDayEntry {
  count: number;
  minPrice: number;
  minAiPrice: number | null;
}

export interface HolidayV2CalendarShard {
  v: 2;
  gen: string;
  origin: string;
  updatedAt: number;
  days: Readonly<Record<string, HolidayV2CalendarDayEntry>>;
}

export interface HolidayV2SeoMonthStat {
  yearMonth: string;
  offerCount: number;
  minPricePln: number;
  minAiPricePln: number | null;
}

export interface HolidayV2SeoBoardStat {
  board: BoardGroup;
  offerCount: number;
  minPricePln: number;
}

export interface HolidayV2SeoCountryStat {
  countryName: string;
  offerCount: number;
  hotelCount: number;
  minPricePln: number;
  maxPricePln: number;
  allInclusiveMinPricePln: number | null;
}

export interface HolidayV2SeoSliceSummary {
  offerCount: number;
  hotelCount: number;
  minPricePln: number | null;
  maxPricePln: number | null;
  allInclusiveMinPricePln: number | null;
  topRating: number | null;
  verifiedDropCount?: number;
  months: readonly HolidayV2SeoMonthStat[];
  boards?: readonly HolidayV2SeoBoardStat[];
  byCountry?: Readonly<Record<string, HolidayV2SeoCountryStat>>;
  topOffers: readonly HolidayOfferWire[];
}

export interface HolidayV2SeoRegionSummary extends HolidayV2SeoSliceSummary {
  countrySlug: string;
  countryName: string;
  regionSlug: string;
  regionName: string;
  airports: readonly string[];
}

export interface HolidayV2SeoAirportCountrySummary extends HolidayV2SeoSliceSummary {
  origin: string;
  countrySlug: string;
  countryName: string;
}

export interface HolidayV2SeoSummary {
  v: 2;
  gen: string;
  updatedAt: number;
  totalOffers: number;
  totalHotels: number;
  activeOrigins: number;
  activeSources: readonly HolidaySourceHost[];
  verifiedDropCount?: number;
  overall: HolidayV2SeoSliceSummary;
  byOrigin: Readonly<Record<string, HolidayV2SeoSliceSummary>>;
  byCountry: Readonly<Record<string, HolidayV2SeoSliceSummary>>;
  byTheme: Readonly<Record<string, HolidayV2SeoSliceSummary>>;
  byRegion?: Readonly<Record<string, HolidayV2SeoRegionSummary>>;
  byAirportCountry?: Readonly<Record<string, HolidayV2SeoAirportCountrySummary>>;
}
