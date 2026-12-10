export type HolidayFetchTier = 't1' | 't1_5' | 't2' | 'micro';
export type HolidayQuotaTier = HolidayFetchTier | 'all' | 'all_sample';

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
  country: 'PL',
  tier: 0,
  snapshotCap: 1200,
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

// Verified live against wakacje.pl POST /v2/api/offers because query.attribute:[35] is ignored.
export const EXOTIC_WAKACJE_COUNTRY_IDS: readonly number[] = [
  14,
  26,
  38,
  39,
  86,
  87,
  98,
  105,
  146,
  211,
  275,
  375,
  389,
  416,
  422,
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

export function stripDiacriticsLower(value: string): string {
  return value
    .replace(/ł/g, 'l')
    .replace(/Ł/g, 'l')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export function isExoticCountry(countryName: string): boolean {
  return EXOTIC_COUNTRY_NORMS.has(stripDiacriticsLower(countryName));
}
