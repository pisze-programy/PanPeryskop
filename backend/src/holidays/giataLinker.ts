import { stripDiacriticsLower } from './airports';
import type { HolidayRawOffer, HolidaySourceHost } from './types';

// Keep hotel sub-brand tokens (aqua, park, beach, club, suites, palace, royal, blu, vista).
const SAFE_HOTEL_STOPWORDS: ReadonlySet<string> = new Set([
  'hotel',
  'resort',
  'spa',
  'and',
  'by',
]);

const NON_DISTINCTIVE_CROSS_REGION_TOKENS: ReadonlySet<string> = new Set([
  'the',
  'a',
  'an',
  'la',
  'le',
  'el',
  'al',
  'blue',
  'blu',
  'park',
  'beach',
  'club',
  'sun',
  'sea',
  'star',
  'royal',
  'palace',
  'grand',
  'golden',
  'garden',
  'vista',
  'bay',
  'plaza',
  'suites',
  'suite',
  'villa',
  'villas',
  'inn',
  'house',
  'boutique',
  'city',
  'center',
  'central',
  'oasis',
  'paradise',
  'palm',
  'palms',
  'aqua',
  'mare',
  'mar',
  'sol',
  'mirage',
]);

const NUMERIC_MERLINX_RE = /^\d+$/;

export type FuzzyHotelDescriptor = Pick<
  HolidayRawOffer,
  'country' | 'regionCluster' | 'city' | 'stars' | 'hotelName'
>;

export type GiataLinkableOffer = Pick<
  HolidayRawOffer,
  | 'sourceHost'
  | 'hotelKey'
  | 'hotelName'
  | 'country'
  | 'regionCluster'
  | 'city'
  | 'stars'
  | 'giataCode'
  | 'merlinxId'
>;

export interface GiataRegistryStats {
  merlinxLinks: number;
  hotelKeyLinks: number;
  fuzzyIndexedHotels: number;
}

export interface GiataRegistry {
  observeOffer(offer: GiataLinkableOffer): void;
  observeBatch(offers: readonly GiataLinkableOffer[]): void;
  linkSourceHotel(sourceHost: HolidaySourceHost, hotelKey: string, giataCode: string): void;
  linkMerlinx(merlinxId: string, giataCode: string): void;
  resolveGiataCode(offer: GiataLinkableOffer): string | null;
  resolveBySourceHotel(sourceHost: HolidaySourceHost, hotelKey: string): string | null;
  applyToOffer<T extends GiataLinkableOffer>(offer: T): T;
  applyToOffers<T extends GiataLinkableOffer>(offers: readonly T[]): T[];
  stats(): GiataRegistryStats;
}

interface FuzzyGiataEntry {
  giataCode: string;
  regionCluster: string;
  city: string;
  stars: number;
  tokens: ReadonlySet<string>;
}

export function normalizeGiataCode(code: string | null | undefined): string | null {
  if (!code) return null;
  const trimmed = code.replace(/^giata:/i, '').trim().toUpperCase();
  if (!trimmed || trimmed === '0') return null;
  return trimmed;
}

export function normalizeMerlinxId(value: string | number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = String(value)
    .replace(/^merlinx:/i, '')
    .trim();
  if (!trimmed || trimmed === '0') return null;
  return trimmed;
}

export function extractOfferMerlinxId(
  offer: Pick<HolidayRawOffer, 'sourceHost' | 'hotelKey' | 'merlinxId'>,
): string | null {
  const explicit = normalizeMerlinxId(offer.merlinxId);
  if (explicit) return explicit;
  if (offer.sourceHost !== 'fly.pl') return null;
  const trimmedKey = offer.hotelKey.trim();
  return NUMERIC_MERLINX_RE.test(trimmedKey) && trimmedKey !== '0' ? trimmedKey : null;
}

export function normalizeRegionCluster(value: string): string {
  return stripDiacriticsLower(value)
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function tokenizeHotelName(hotelName: string): Set<string> {
  const cleaned = stripDiacriticsLower(hotelName)
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
  const tokens = cleaned
    .split(/\s+/)
    .filter((token) => token.length > 0 && !SAFE_HOTEL_STOPWORDS.has(token));
  return new Set(tokens);
}

export function tokenJaccard(a: ReadonlySet<string>, b: ReadonlySet<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  const shared = [...a].filter((token) => b.has(token)).length;
  const union = a.size + b.size - shared;
  return union === 0 ? 0 : shared / union;
}

function hasDistinctiveCrossRegionToken(tokens: ReadonlySet<string>): boolean {
  return [...tokens].some(
    (token) => token.length >= 2 && !NON_DISTINCTIVE_CROSS_REGION_TOKENS.has(token),
  );
}

function hotelTokensMatchSameRegion(
  tokensA: ReadonlySet<string>,
  tokensB: ReadonlySet<string>,
): boolean {
  const jaccard = tokenJaccard(tokensA, tokensB);
  if (jaccard === 1) return tokensA.size >= 1;
  if (tokensA.size < 2 || tokensB.size < 2) return false;
  return jaccard >= 0.85;
}

function hotelTokensMatchCrossRegion(
  tokensA: ReadonlySet<string>,
  tokensB: ReadonlySet<string>,
): boolean {
  if (tokensA.size < 2 || tokensB.size < 2) return false;
  if (!hasDistinctiveCrossRegionToken(tokensA) || !hasDistinctiveCrossRegionToken(tokensB)) {
    return false;
  }
  return tokenJaccard(tokensA, tokensB) >= 0.85;
}

function starsCompatibleSameRegion(starsA: number, starsB: number): boolean {
  if (starsA === 0 || starsB === 0) return true;
  return Math.abs(starsA - starsB) <= 1;
}

function starsMatchOrMissing(starsA: number, starsB: number): boolean {
  return starsA === starsB || starsA === 0 || starsB === 0;
}

function hasConflictingCities(
  cityA: string,
  cityB: string,
  regionA: string,
  regionB: string,
): boolean {
  if (!cityA || !cityB || cityA === cityB) return false;
  return cityA !== regionB && cityB !== regionA;
}

function matchesPreparedHotelPair(
  regionA: string,
  cityA: string,
  starsA: number,
  tokensA: ReadonlySet<string>,
  regionB: string,
  cityB: string,
  starsB: number,
  tokensB: ReadonlySet<string>,
): boolean {
  if (regionA === regionB) {
    return (
      starsCompatibleSameRegion(starsA, starsB) && hotelTokensMatchSameRegion(tokensA, tokensB)
    );
  }
  if (!starsMatchOrMissing(starsA, starsB)) return false;
  if (hasConflictingCities(cityA, cityB, regionA, regionB)) return false;
  return hotelTokensMatchCrossRegion(tokensA, tokensB);
}

export function matchesFuzzyHotelPair(a: FuzzyHotelDescriptor, b: FuzzyHotelDescriptor): boolean {
  if (stripDiacriticsLower(a.country) !== stripDiacriticsLower(b.country)) return false;
  return matchesPreparedHotelPair(
    normalizeRegionCluster(a.regionCluster),
    normalizeRegionCluster(a.city ?? ''),
    a.stars,
    tokenizeHotelName(a.hotelName),
    normalizeRegionCluster(b.regionCluster),
    normalizeRegionCluster(b.city ?? ''),
    b.stars,
    tokenizeHotelName(b.hotelName),
  );
}

function buildSourceHotelKey(sourceHost: HolidaySourceHost, hotelKey: string): string | null {
  const trimmed = hotelKey.trim();
  return trimmed.length > 0 ? `${sourceHost}:${trimmed}` : null;
}

function buildFuzzySignature(
  giataCode: string,
  regionCluster: string,
  city: string,
  stars: number,
  tokens: ReadonlySet<string>,
): string {
  const sortedTokens = [...tokens].sort().join(' ');
  return `${giataCode}|${regionCluster}|${city}|${stars}|${sortedTokens}`;
}

function matchesEntryAgainstOffer(
  entry: FuzzyGiataEntry,
  region: string,
  city: string,
  stars: number,
  tokens: ReadonlySet<string>,
): boolean {
  return matchesPreparedHotelPair(
    entry.regionCluster,
    entry.city,
    entry.stars,
    entry.tokens,
    region,
    city,
    stars,
    tokens,
  );
}

function findUniqueFuzzyGiata(
  entries: readonly FuzzyGiataEntry[],
  offer: GiataLinkableOffer,
): string | null {
  const region = normalizeRegionCluster(offer.regionCluster);
  const city = normalizeRegionCluster(offer.city ?? '');
  const tokens = tokenizeHotelName(offer.hotelName);
  const matched = new Set<string>();
  entries
    .filter((entry) => matchesEntryAgainstOffer(entry, region, city, offer.stars, tokens))
    .forEach((entry) => matched.add(entry.giataCode));
  return matched.size === 1 ? [...matched][0] : null;
}

export function createGiataRegistry(
  initialOffers: readonly GiataLinkableOffer[] = [],
): GiataRegistry {
  const byMerlinx = new Map<string, string>();
  const bySourceHotel = new Map<string, string>();
  const byCountryFuzzy = new Map<string, FuzzyGiataEntry[]>();
  const fuzzySignatures = new Set<string>();

  const linkMerlinx = (rawMerlinxId: string, rawGiataCode: string): void => {
    const merlinxId = normalizeMerlinxId(rawMerlinxId);
    const giataCode = normalizeGiataCode(rawGiataCode);
    if (!merlinxId || !giataCode || byMerlinx.has(merlinxId)) return;
    byMerlinx.set(merlinxId, giataCode);
  };

  const linkSourceHotel = (
    sourceHost: HolidaySourceHost,
    hotelKey: string,
    rawGiataCode: string,
  ): void => {
    const key = buildSourceHotelKey(sourceHost, hotelKey);
    const giataCode = normalizeGiataCode(rawGiataCode);
    if (!key || !giataCode || bySourceHotel.has(key)) return;
    bySourceHotel.set(key, giataCode);
  };

  const indexFuzzyHotel = (offer: GiataLinkableOffer, giataCode: string): void => {
    const country = stripDiacriticsLower(offer.country);
    const tokens = tokenizeHotelName(offer.hotelName);
    if (!country || tokens.size === 0) return;
    const regionCluster = normalizeRegionCluster(offer.regionCluster);
    const city = normalizeRegionCluster(offer.city ?? '');
    const sig = buildFuzzySignature(giataCode, regionCluster, city, offer.stars, tokens);
    if (fuzzySignatures.has(sig)) return;
    fuzzySignatures.add(sig);
    const list = byCountryFuzzy.get(country);
    const entry: FuzzyGiataEntry = { giataCode, regionCluster, city, stars: offer.stars, tokens };
    if (list) {
      list.push(entry);
      return;
    }
    byCountryFuzzy.set(country, [entry]);
  };

  const observeOffer = (offer: GiataLinkableOffer): void => {
    const giataCode = normalizeGiataCode(offer.giataCode);
    if (!giataCode) return;
    linkSourceHotel(offer.sourceHost, offer.hotelKey, giataCode);
    const merlinxId = extractOfferMerlinxId(offer);
    if (merlinxId) linkMerlinx(merlinxId, giataCode);
    indexFuzzyHotel(offer, giataCode);
  };

  const observeBatch = (offers: readonly GiataLinkableOffer[]): void => {
    offers.forEach(observeOffer);
  };

  const resolveBySourceHotel = (
    sourceHost: HolidaySourceHost,
    hotelKey: string,
  ): string | null => {
    const key = buildSourceHotelKey(sourceHost, hotelKey);
    return key ? (bySourceHotel.get(key) ?? null) : null;
  };

  const cacheResolvedLink = (
    offer: GiataLinkableOffer,
    merlinxId: string | null,
    giataCode: string,
  ): string => {
    linkSourceHotel(offer.sourceHost, offer.hotelKey, giataCode);
    if (merlinxId) linkMerlinx(merlinxId, giataCode);
    return giataCode;
  };

  const resolveGiataCode = (offer: GiataLinkableOffer): string | null => {
    const direct = normalizeGiataCode(offer.giataCode);
    if (direct) return cacheResolvedLink(offer, extractOfferMerlinxId(offer), direct);
    const merlinxId = extractOfferMerlinxId(offer);
    const fromMerlinx = merlinxId ? (byMerlinx.get(merlinxId) ?? null) : null;
    if (fromMerlinx) return cacheResolvedLink(offer, merlinxId, fromMerlinx);
    const fromHotelKey = resolveBySourceHotel(offer.sourceHost, offer.hotelKey);
    if (fromHotelKey) return cacheResolvedLink(offer, merlinxId, fromHotelKey);
    const countryEntries = byCountryFuzzy.get(stripDiacriticsLower(offer.country));
    if (!countryEntries || countryEntries.length === 0) return null;
    const fuzzy = findUniqueFuzzyGiata(countryEntries, offer);
    return fuzzy ? cacheResolvedLink(offer, merlinxId, fuzzy) : null;
  };

  const applyToOffer = <T extends GiataLinkableOffer>(offer: T): T => {
    const resolved = resolveGiataCode(offer);
    if (!resolved || resolved === offer.giataCode) return offer;
    return { ...offer, giataCode: resolved };
  };

  const applyToOffers = <T extends GiataLinkableOffer>(offers: readonly T[]): T[] => {
    observeBatch(offers);
    return offers.map(applyToOffer);
  };

  const stats = (): GiataRegistryStats => ({
    merlinxLinks: byMerlinx.size,
    hotelKeyLinks: bySourceHotel.size,
    fuzzyIndexedHotels: fuzzySignatures.size,
  });

  observeBatch(initialOffers);

  return {
    observeOffer,
    observeBatch,
    linkSourceHotel,
    linkMerlinx,
    resolveGiataCode,
    resolveBySourceHotel,
    applyToOffer,
    applyToOffers,
    stats,
  };
}
