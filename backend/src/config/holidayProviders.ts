import { addDaysIso, isValidIsoDate } from './holidaySignals';

export type HolidaySourceHost =
  | 'fly.pl'
  | 'dreamtours.pl'
  | 'r.pl'
  | 'wakacje.pl'
  | 'urlop.pl'
  | 'tui.pl';

export type HolidaySourceIndex = 0 | 1 | 2 | 3 | 4 | 5;

export type HolidayQueryWhitelist = Readonly<Record<string, RegExp>>;

export interface HolidayProviderSpec {
  readonly host: HolidaySourceHost;
  readonly sourceIndex: HolidaySourceIndex;
  readonly idPrefix: string;
  readonly displayName: string;
  readonly canonicalOrigin: string;
  readonly offerUrlPattern: RegExp;
  readonly allowedQueryParams?: HolidayQueryWhitelist;
  readonly requiredQueryParams?: readonly string[];
  readonly repeatableQueryParams?: Readonly<Record<string, number>>;
  readonly validateRawQuery?: (rawQuery: string) => boolean;
  readonly imageCdnHosts: readonly string[];
  readonly imageUrlPattern: RegExp;
  readonly redirectHosts: readonly string[];
  readonly buildOfferUrl: (hotelSlug: string, offerToken: string) => string | null;
}

const BLOCKED_HOLIDAY_HOSTS: readonly string[] = ['fbsmaster.fly.pl'];
const BLOCKED_HOLIDAY_PATH_RE = /(?:^|\/)tester(?:\/|$)/i;

export const RAINBOW_OFFER_TOKEN_RE = /^[A-Za-z0-9_.:+/=-]{1,200}$/;

const ISO_DATE_QUERY_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

const RAINBOW_ALLOWED_QUERY_PARAMS: HolidayQueryWhitelist = {
  unikalnyKluczOferty: RAINBOW_OFFER_TOKEN_RE,
  data: ISO_DATE_QUERY_PATTERN,
  dlugoscPobytu: /^(?:[1-9]|[1-5]\d|6[01])$/,
  iataWyjazdu: /^[A-Z]{3}$/,
  wyzywienie: /^[a-z0-9-]{2,32}$/,
  liczbaPokoi: /^[1-6]$/,
  czyCenaZaWszystkich: /^[01]$/,
  wiek: ISO_DATE_QUERY_PATTERN,
};

const RAINBOW_REPEATABLE_QUERY_PARAMS: Readonly<Record<string, number>> = {
  wiek: 10,
};

const FLY_ALLOWED_QUERY_PARAMS: HolidayQueryWhitelist = {
  operator: /^[A-Z0-9_-]{2,16}$/,
  adults: /^[1-6]$/,
  children: ISO_DATE_QUERY_PATTERN,
};

const FLY_REQUIRED_QUERY_PARAMS: readonly string[] = ['adults'];

const FLY_REPEATABLE_QUERY_PARAMS: Readonly<Record<string, number>> = {
  children: 6,
};

const DREAMTOURS_ALLOWED_QUERY_PARAMS: HolidayQueryWhitelist = {
  dateF: ISO_DATE_QUERY_PATTERN,
  dateT: ISO_DATE_QUERY_PATTERN,
  durF: /^(?:[1-9]|[1-5]\d|60)$/,
  durT: /^(?:[1-9]|[1-5]\d|60)$/,
  dep: /^[A-Z]{3}$/,
  board: /^[A-Za-z0-9_-]{1,24}$/,
  adl: /^[1-6]$/,
  chd: /^(?:[0-9]|1[0-7])(?:,(?:[0-9]|1[0-7])){0,5}$/,
  drawer: /^(?:true|false)$/,
  departureAirports: /^[A-Z]{3}$/,
  duration: /^(?:[1-9]|[1-5]\d|60)$/,
  TO: /^[A-Z0-9_-]{2,16}$/,
  offerId: /^[A-Za-z0-9_.:-]{1,80}$/,
};

const WAKACJE_DATE_TOKEN_RE = /^od-(\d{4}-\d{2}-\d{2})$/;
const WAKACJE_DURATION_TOKEN_RE = /^(?:[1-9]|[1-5]\d|60)-dni$/;
const WAKACJE_BOARD_TOKEN_RE = /^(?:all-inclusive|FB|HB|BB|wlasne|ZO)$/;
const WAKACJE_AIRPORT_TOKEN_RE = /^(?:z|ze)-[a-z]+(?:-[a-z]+){0,3}$/;
const WAKACJE_OCCUPANCY_ADULTS_RE = /^(?:dla-singli|[2-4]dorosle|[56]doroslych)$/;
const WAKACJE_OCCUPANCY_FAMILY_RE =
  /^(?:dla-singli|1dorosla|[2-4]dorosle|[56]doroslych)-(1dziecko|[2-4]dzieci)-((?:\d{8})(?:-\d{8}){0,3})$/;

function isCompactIsoDate(raw: string): boolean {
  if (raw.length !== 8) return false;
  return isValidIsoDate(`${raw.slice(0, 4)}-${raw.slice(4, 6)}-${raw.slice(6, 8)}`);
}

function isAllowedWakacjeOccupancyToken(token: string): boolean {
  if (WAKACJE_OCCUPANCY_ADULTS_RE.test(token)) return true;
  const match = WAKACJE_OCCUPANCY_FAMILY_RE.exec(token);
  if (!match) return false;
  const expectedChildren = Number(match[1][0]);
  const birthDates = match[2].split('-');
  if (birthDates.length !== expectedChildren) return false;
  return birthDates.every(isCompactIsoDate);
}

function isAllowedWakacjeQuery(rawQuery: string): boolean {
  if (!rawQuery || rawQuery.includes('?') || rawQuery.includes('&') || rawQuery.includes('=')) {
    return false;
  }
  const tokens = rawQuery.split(',');
  if (tokens.length !== 4 && tokens.length !== 5) return false;
  const dateMatch = WAKACJE_DATE_TOKEN_RE.exec(tokens[0]);
  if (!dateMatch || !isValidIsoDate(dateMatch[1])) return false;
  if (!WAKACJE_DURATION_TOKEN_RE.test(tokens[1])) return false;
  if (!WAKACJE_BOARD_TOKEN_RE.test(tokens[2])) return false;
  if (!WAKACJE_AIRPORT_TOKEN_RE.test(tokens[3])) return false;
  if (tokens.length === 4) return true;
  return isAllowedWakacjeOccupancyToken(tokens[4]);
}

const FLY_OFFER_URL_RE =
  /^https:\/\/(?:www\.)?fly\.pl\/wycieczka\/(?:[a-z0-9,-]|%[0-9a-fA-F]{2})+\/(?:[a-z0-9-]|%[0-9a-fA-F]{2})+\/[A-Za-z0-9_-]{16,320}\/?$/;
const FLY_IMAGE_URL_RE =
  /^https:\/\/cdn(?:-\d+)?\.fly\.pl\/[A-Za-z0-9/_.:,@-]+\.(?:jpg|jpeg|png|webp)(?:@webp)?$/i;

const DREAMTOURS_OFFER_TOKEN_RE = /^\d+(?:-m)?$/;
const DREAMTOURS_OFFER_URL_RE =
  /^https:\/\/(?:www\.)?dreamtours\.pl\/[a-z0-9][a-z0-9,-]*,\d+(?:-m)?\/?$/;
const DREAMTOURS_IMAGE_URL_RE =
  /^https:\/\/cdn\.dreamtours\.pl\/[A-Za-z0-9/_.-]+\.(?:jpg|jpeg|png|webp)$/i;

const RAINBOW_OFFER_URL_RE =
  /^https:\/\/(?:www\.)?r\.pl\/[a-z0-9-]+(?:\/[a-z0-9_.:-]+){1,4}\/?$/;
const RAINBOW_IMAGE_URL_RE =
  /^https:\/\/(?:(?:static|grafiki|media|ir|dist-cdn)\.)?r\.pl\/[A-Za-z0-9/_.,:-]+\.(?:jpg|jpeg|png|webp)$/i;

const WAKACJE_OFFER_URL_RE =
  /^https:\/\/www\.wakacje\.pl\/oferty\/[a-z0-9-]+(?:\/[a-z0-9-]+){0,2}\/[a-z0-9-]+-\d+\.html$/;
const WAKACJE_IMAGE_URL_RE =
  /^https:\/\/i\.wakacje\.pl\/[A-Za-z0-9/_.-]+\.(?:jpg|jpeg|png|webp)$/i;

const URLOP_OFFER_URL_RE =
  /^https:\/\/(?:www\.)?urlop\.pl\/wakacje\/[a-z0-9-]+(?:\/[a-z0-9-]+){1,6}\/?$/;
const URLOP_IMAGE_URL_RE =
  /^https:\/\/(?:(?:www|cdn|img|static)\.)?urlop\.pl\/[A-Za-z0-9/_.-]+\.(?:jpg|jpeg|png|webp)$/i;

const TUI_OFFER_URL_RE =
  /^https:\/\/www\.tui\.pl\/(?:wypoczynek|city-break)\/[a-z0-9-]+(?:\/[a-z0-9-]+){0,3}\/[a-z0-9-]+\/OfferCodeWS\/[A-Za-z0-9]{16,128}$/;
const TUI_IMAGE_URL_RE =
  /^https:\/\/r\.cdn\.redgalaxy\.com\/scale\/o2\/TUI\/hotels\/[A-Za-z0-9/_.-]+\.(?:jpg|jpeg|png|webp)\?dstw=\d+&dsth=\d+&type=1&quality=\d+$/i;

function trimSlashes(value: string): string {
  return value.trim().replace(/^\/+|\/+$/g, '');
}

function validateBuiltUrl(url: string, pattern: RegExp): string | null {
  if (isBlockedHolidayUrl(url)) return null;
  return pattern.test(url) ? url : null;
}

function buildFlyOfferUrl(hotelSlug: string, offerToken: string): string | null {
  const slug = trimSlashes(hotelSlug).toLowerCase();
  const token = trimSlashes(offerToken);
  if (!slug || !token) return null;
  return validateBuiltUrl(`https://fly.pl/wycieczka/${slug}/${token}/`, FLY_OFFER_URL_RE);
}

function trimDreamtoursSlug(value: string): string {
  return trimSlashes(value)
    .toLowerCase()
    .replace(/^,+|,+$/g, '');
}

function buildDreamtoursOfferUrl(hotelSlug: string, offerToken: string): string | null {
  const token = trimSlashes(offerToken).toLowerCase();
  if (!DREAMTOURS_OFFER_TOKEN_RE.test(token)) return null;
  const prefix = trimDreamtoursSlug(hotelSlug) || 'hotel';
  return validateBuiltUrl(`https://dreamtours.pl/${prefix},${token}`, DREAMTOURS_OFFER_URL_RE);
}

function buildRainbowOfferUrl(hotelSlug: string, offerToken: string): string | null {
  const slug = trimSlashes(hotelSlug).toLowerCase();
  const token = trimSlashes(offerToken);
  if (!slug) return null;
  const suffix = token ? `/${token}` : '';
  return validateBuiltUrl(`https://r.pl/${slug}${suffix}`, RAINBOW_OFFER_URL_RE);
}

function buildWakacjeCanonicalUrl(hotelSlug: string, offerToken: string): string | null {
  const slug = trimSlashes(hotelSlug).toLowerCase();
  const token = offerToken.trim();
  if (!slug || !/^\d+$/.test(token)) return null;
  return validateBuiltUrl(`https://www.wakacje.pl/oferty/${slug}-${token}.html`, WAKACJE_OFFER_URL_RE);
}

function buildUrlopOfferUrl(hotelSlug: string, offerToken: string): string | null {
  const slug = trimSlashes(hotelSlug).toLowerCase();
  const token = trimSlashes(offerToken).toLowerCase();
  if (!slug || !token) return null;
  return validateBuiltUrl(`https://www.urlop.pl/wakacje/${slug}/${token}/`, URLOP_OFFER_URL_RE);
}

function buildTuiCanonicalUrl(hotelSlug: string, offerToken: string): string | null {
  const slug = trimSlashes(hotelSlug).toLowerCase();
  const token = offerToken.trim();
  if (!slug || !token) return null;
  return validateBuiltUrl(`https://www.tui.pl/${slug}/OfferCodeWS/${token}`, TUI_OFFER_URL_RE);
}

export const HOLIDAY_PROVIDERS: readonly HolidayProviderSpec[] = [
  {
    host: 'fly.pl',
    sourceIndex: 0,
    idPrefix: 'fly',
    displayName: 'Fly.pl',
    canonicalOrigin: 'https://fly.pl',
    offerUrlPattern: FLY_OFFER_URL_RE,
    allowedQueryParams: FLY_ALLOWED_QUERY_PARAMS,
    requiredQueryParams: FLY_REQUIRED_QUERY_PARAMS,
    repeatableQueryParams: FLY_REPEATABLE_QUERY_PARAMS,
    imageCdnHosts: ['cdn-1.fly.pl', 'cdn-2.fly.pl', 'cdn.fly.pl'],
    imageUrlPattern: FLY_IMAGE_URL_RE,
    redirectHosts: ['fly.pl'],
    buildOfferUrl: buildFlyOfferUrl,
  },
  {
    host: 'dreamtours.pl',
    sourceIndex: 1,
    idPrefix: 'dt',
    displayName: 'Dreamtours.pl',
    canonicalOrigin: 'https://dreamtours.pl',
    offerUrlPattern: DREAMTOURS_OFFER_URL_RE,
    allowedQueryParams: DREAMTOURS_ALLOWED_QUERY_PARAMS,
    imageCdnHosts: ['cdn.dreamtours.pl'],
    imageUrlPattern: DREAMTOURS_IMAGE_URL_RE,
    redirectHosts: ['dreamtours.pl'],
    buildOfferUrl: buildDreamtoursOfferUrl,
  },
  {
    host: 'r.pl',
    sourceIndex: 2,
    idPrefix: 'rpl',
    displayName: 'Rainbow',
    canonicalOrigin: 'https://r.pl',
    offerUrlPattern: RAINBOW_OFFER_URL_RE,
    allowedQueryParams: RAINBOW_ALLOWED_QUERY_PARAMS,
    repeatableQueryParams: RAINBOW_REPEATABLE_QUERY_PARAMS,
    imageCdnHosts: ['r.pl', 'static.r.pl', 'grafiki.r.pl', 'media.r.pl', 'ir.r.pl', 'dist-cdn.r.pl'],
    imageUrlPattern: RAINBOW_IMAGE_URL_RE,
    redirectHosts: ['r.pl'],
    buildOfferUrl: buildRainbowOfferUrl,
  },
  {
    host: 'wakacje.pl',
    sourceIndex: 3,
    idPrefix: 'wk',
    displayName: 'Wakacje.pl',
    canonicalOrigin: 'https://www.wakacje.pl',
    offerUrlPattern: WAKACJE_OFFER_URL_RE,
    validateRawQuery: isAllowedWakacjeQuery,
    imageCdnHosts: ['i.wakacje.pl'],
    imageUrlPattern: WAKACJE_IMAGE_URL_RE,
    redirectHosts: ['wakacje.pl'],
    buildOfferUrl: buildWakacjeCanonicalUrl,
  },
  {
    host: 'urlop.pl',
    sourceIndex: 4,
    idPrefix: 'urlop',
    displayName: 'Urlop.pl',
    canonicalOrigin: 'https://www.urlop.pl',
    offerUrlPattern: URLOP_OFFER_URL_RE,
    imageCdnHosts: ['www.urlop.pl', 'cdn.urlop.pl', 'img.urlop.pl', 'static.urlop.pl'],
    imageUrlPattern: URLOP_IMAGE_URL_RE,
    redirectHosts: ['urlop.pl'],
    buildOfferUrl: buildUrlopOfferUrl,
  },
  {
    host: 'tui.pl',
    sourceIndex: 5,
    idPrefix: 'tui',
    displayName: 'TUI',
    canonicalOrigin: 'https://www.tui.pl',
    offerUrlPattern: TUI_OFFER_URL_RE,
    imageCdnHosts: ['r.cdn.redgalaxy.com'],
    imageUrlPattern: TUI_IMAGE_URL_RE,
    redirectHosts: ['tui.pl'],
    buildOfferUrl: buildTuiCanonicalUrl,
  },
];

export const HOLIDAY_SOURCE_HOSTS: ReadonlySet<HolidaySourceHost> = new Set(
  HOLIDAY_PROVIDERS.map((provider) => provider.host),
);

export const HOLIDAY_PROVIDER_BY_HOST: ReadonlyMap<HolidaySourceHost, HolidayProviderSpec> = new Map(
  HOLIDAY_PROVIDERS.map((provider) => [provider.host, provider]),
);

export const HOLIDAY_PROVIDER_BY_INDEX: ReadonlyMap<HolidaySourceIndex, HolidayProviderSpec> = new Map(
  HOLIDAY_PROVIDERS.map((provider) => [provider.sourceIndex, provider]),
);

export const HOLIDAY_ALLOWED_IMAGE_CDN_HOSTS: ReadonlySet<string> = new Set(
  HOLIDAY_PROVIDERS.flatMap((provider) => provider.imageCdnHosts),
);

export const HOLIDAY_REDIRECT_HOSTS: readonly string[] = [
  ...new Set(HOLIDAY_PROVIDERS.flatMap((provider) => provider.redirectHosts)),
];

export function isHolidaySourceHost(value: unknown): value is HolidaySourceHost {
  return typeof value === 'string' && HOLIDAY_SOURCE_HOSTS.has(value as HolidaySourceHost);
}

export function getHolidayProvider(host: HolidaySourceHost): HolidayProviderSpec {
  const provider = HOLIDAY_PROVIDER_BY_HOST.get(host);
  if (!provider) throw new Error(`Unknown holiday provider host: ${host}`);
  return provider;
}

export function getHolidayProviderByIndex(index: number): HolidayProviderSpec | null {
  return HOLIDAY_PROVIDER_BY_INDEX.get(index as HolidaySourceIndex) ?? null;
}

export function holidayWireOfferId(host: HolidaySourceHost, sourceOfferId: string): string {
  return `${getHolidayProvider(host).idPrefix}:${sourceOfferId}`;
}

export function holidayProviderDisplayName(host: HolidaySourceHost): string {
  return getHolidayProvider(host).displayName;
}

function parseUrlSafe(raw: string): URL | null {
  try {
    return new URL(raw);
  } catch {
    return null;
  }
}

function isBlockedHolidayHost(host: string): boolean {
  return BLOCKED_HOLIDAY_HOSTS.some(
    (blocked) => host === blocked || host.endsWith(`.${blocked}`),
  );
}

function decodePercentMatch(match: string): string {
  try {
    return decodeURIComponent(match);
  } catch {
    return match;
  }
}

function decodePercentOnce(value: string): string {
  return value.replace(/%[0-9a-fA-F]{2}(?:%[0-9a-fA-F]{2})*/g, decodePercentMatch);
}

function decodePathSafe(rawPathname: string): string {
  const pass1 = decodePercentOnce(rawPathname);
  if (pass1 === rawPathname) return pass1;
  return decodePercentOnce(pass1);
}

function decodeQueryValueSafe(rawValue: string): string | null {
  if (rawValue.length === 0 || rawValue.includes('=')) return null;
  try {
    return decodeURIComponent(rawValue);
  } catch {
    return null;
  }
}

function maxOccurrencesForKey(
  key: string,
  repeatable: Readonly<Record<string, number>> | undefined,
): number {
  if (!repeatable || !Object.prototype.hasOwnProperty.call(repeatable, key)) return 1;
  return repeatable[key];
}

function isAllowedQueryValue(pattern: RegExp, decodedValue: string): boolean {
  if (!pattern.test(decodedValue)) return false;
  if (pattern === ISO_DATE_QUERY_PATTERN) return isValidIsoDate(decodedValue);
  return true;
}

function isAllowedQuerySegment(
  segment: string,
  whitelist: HolidayQueryWhitelist,
  repeatable: Readonly<Record<string, number>> | undefined,
  seenCounts: Map<string, number>,
): boolean {
  const eqIdx = segment.indexOf('=');
  if (eqIdx <= 0) return false;
  const key = segment.slice(0, eqIdx);
  if (!Object.prototype.hasOwnProperty.call(whitelist, key)) return false;
  const nextCount = (seenCounts.get(key) ?? 0) + 1;
  if (nextCount > maxOccurrencesForKey(key, repeatable)) return false;
  const decodedValue = decodeQueryValueSafe(segment.slice(eqIdx + 1));
  if (decodedValue === null) return false;
  if (!isAllowedQueryValue(whitelist[key], decodedValue)) return false;
  seenCounts.set(key, nextCount);
  return true;
}

function hasRequiredQueryParams(
  seenCounts: ReadonlyMap<string, number>,
  required: readonly string[] | undefined,
): boolean {
  if (!required || required.length === 0) return true;
  return required.every((key) => (seenCounts.get(key) ?? 0) > 0);
}

function isAllowedQueryString(
  rawQuery: string,
  whitelist: HolidayQueryWhitelist | undefined,
  repeatable: Readonly<Record<string, number>> | undefined,
  required: readonly string[] | undefined,
): boolean {
  if (!whitelist || rawQuery.length === 0 || rawQuery.includes('?')) return false;
  const seenCounts = new Map<string, number>();
  const segmentsValid = rawQuery
    .split('&')
    .every((segment) => isAllowedQuerySegment(segment, whitelist, repeatable, seenCounts));
  if (!segmentsValid) return false;
  return hasRequiredQueryParams(seenCounts, required);
}

export function isBlockedHolidayUrl(rawUrl: string): boolean {
  const parsed = parseUrlSafe(rawUrl);
  if (!parsed) return true;
  const host = parsed.hostname.toLowerCase();
  if (isBlockedHolidayHost(host)) return true;
  if (BLOCKED_HOLIDAY_PATH_RE.test(parsed.pathname)) return true;
  return BLOCKED_HOLIDAY_PATH_RE.test(decodePathSafe(parsed.pathname));
}

export function isAllowedHolidayOfferUrl(url: string, host: HolidaySourceHost): boolean {
  if (url.includes('#')) return false;
  if (isBlockedHolidayUrl(url)) return false;
  const provider = getHolidayProvider(host);
  const queryIdx = url.indexOf('?');
  if (queryIdx < 0) return provider.offerUrlPattern.test(url);
  const baseUrl = url.slice(0, queryIdx);
  const rawQuery = url.slice(queryIdx + 1);
  if (!provider.offerUrlPattern.test(baseUrl)) return false;
  if (provider.validateRawQuery) return provider.validateRawQuery(rawQuery);
  return isAllowedQueryString(
    rawQuery,
    provider.allowedQueryParams,
    provider.repeatableQueryParams,
    provider.requiredQueryParams,
  );
}

export function isAllowedHolidayImageUrl(url: string): boolean {
  if (isBlockedHolidayUrl(url)) return false;
  return HOLIDAY_PROVIDERS.some((provider) => provider.imageUrlPattern.test(url));
}

export type HolidayDeepLinkBoardKey = 'all_inclusive' | 'fb' | 'hb' | 'bb' | 'ro' | 'prog';
export type DreamtoursBoardKey = HolidayDeepLinkBoardKey;
export type RainbowBoardKey = HolidayDeepLinkBoardKey;

export interface DreamtoursDeepLinkParams {
  originIata: string;
  departureDate: string;
  nights: number;
  boardGroup: DreamtoursBoardKey;
  adults?: number;
  childrenAges?: readonly number[];
}

export interface RainbowDeepLinkParams {
  originIata: string;
  departureDate: string;
  nights: number;
  boardGroup: RainbowBoardKey;
  adults?: number;
  childBirthDates?: readonly string[];
}

export const DREAMTOURS_BOARD_QUERY_TOKEN: Readonly<Record<DreamtoursBoardKey, string>> = {
  all_inclusive: 'AI',
  fb: 'FB',
  hb: 'HB',
  bb: 'BB',
  ro: 'RO',
  prog: 'PROG',
};

export const RAINBOW_BOARD_QUERY_SLUG: Readonly<Record<RainbowBoardKey, string>> = {
  all_inclusive: 'all-inclusive',
  fb: '3-posilki',
  hb: '2-posilki',
  bb: 'sniadania',
  ro: 'bez-wyzywienia',
  prog: '',
};

const IATA_CODE_RE = /^[A-Z]{3}$/;
const RAINBOW_DEFAULT_ADULT_BIRTH_DATE = '1990-01-01';
const MAX_DEEP_LINK_ADULTS = 6;
const MAX_DEEP_LINK_CHILDREN = 6;

function resolveTravelerAdults(adults: number | undefined): number | null {
  if (adults === undefined) return 2;
  const rounded = Math.round(adults);
  return Number.isFinite(rounded) && rounded >= 1 && rounded <= MAX_DEEP_LINK_ADULTS ? rounded : null;
}

function resolveDreamtoursChildrenAges(
  childrenAges: readonly number[] | undefined,
): readonly number[] | null {
  if (!childrenAges || childrenAges.length === 0) return [];
  if (childrenAges.length > MAX_DEEP_LINK_CHILDREN) return null;
  const normalized = childrenAges.map((age) => Math.round(age));
  const allValid = normalized.every((age) => Number.isFinite(age) && age >= 0 && age <= 17);
  return allValid ? normalized : null;
}

function resolveRainbowChildBirthDates(
  childBirthDates: readonly string[] | undefined,
  adults: number,
): readonly string[] | null {
  if (!childBirthDates || childBirthDates.length === 0) return [];
  if (childBirthDates.length > MAX_DEEP_LINK_CHILDREN || adults + childBirthDates.length > 10) {
    return null;
  }
  const normalized = childBirthDates.map((dob) => dob.trim());
  return normalized.every(isValidIsoDate) ? normalized : null;
}

export function buildDreamtoursDeepLinkUrl(
  baseOfferUrl: string,
  params: DreamtoursDeepLinkParams,
): string | null {
  const cleanBase = baseOfferUrl.trim().split('#')[0].split('?')[0];
  if (!isAllowedHolidayOfferUrl(cleanBase, 'dreamtours.pl')) return null;
  const origin = params.originIata.trim().toUpperCase();
  const dateF = params.departureDate.trim();
  const nights = Math.round(params.nights);
  const adults = resolveTravelerAdults(params.adults);
  const childrenAges = resolveDreamtoursChildrenAges(params.childrenAges);
  const board = DREAMTOURS_BOARD_QUERY_TOKEN[params.boardGroup];
  if (!IATA_CODE_RE.test(origin) || !isValidIsoDate(dateF) || !board) return null;
  if (!Number.isFinite(nights) || nights < 1 || nights > 60 || adults === null || childrenAges === null) {
    return null;
  }
  const pairs = [
    `dateF=${dateF}`,
    `dateT=${addDaysIso(dateF, nights)}`,
    `durF=${nights}`,
    `durT=${nights}`,
    `dep=${origin}`,
    `board=${board}`,
    `adl=${adults}`,
  ];
  if (childrenAges.length > 0) pairs.push(`chd=${childrenAges.join(',')}`);
  pairs.push('drawer=true');
  const built = `${cleanBase}?${pairs.join('&')}`;
  return isAllowedHolidayOfferUrl(built, 'dreamtours.pl') ? built : null;
}

function appendRainbowTravelerAges(
  query: URLSearchParams,
  adults: number,
  childBirthDates: readonly string[],
): void {
  Array.from({ length: adults }).forEach(() =>
    query.append('wiek', RAINBOW_DEFAULT_ADULT_BIRTH_DATE),
  );
  childBirthDates.forEach((dob) => query.append('wiek', dob));
}

export function buildRainbowDeepLinkUrl(
  baseOfferUrl: string,
  params: RainbowDeepLinkParams,
): string | null {
  const cleanBase = baseOfferUrl.trim().split('#')[0].split('?')[0];
  if (!isAllowedHolidayOfferUrl(cleanBase, 'r.pl')) return null;
  const origin = params.originIata.trim().toUpperCase();
  const departureDate = params.departureDate.trim();
  const nights = Math.round(params.nights);
  const adults = resolveTravelerAdults(params.adults);
  if (!IATA_CODE_RE.test(origin) || !isValidIsoDate(departureDate)) return null;
  if (!Number.isFinite(nights) || nights < 1 || nights > 60 || adults === null) return null;
  if (!Object.prototype.hasOwnProperty.call(RAINBOW_BOARD_QUERY_SLUG, params.boardGroup)) {
    return null;
  }
  const childBirthDates = resolveRainbowChildBirthDates(params.childBirthDates, adults);
  if (childBirthDates === null) return null;
  const boardSlug = RAINBOW_BOARD_QUERY_SLUG[params.boardGroup];
  const query = new URLSearchParams();
  query.set('data', departureDate);
  query.set('dlugoscPobytu', String(nights + 1));
  query.set('iataWyjazdu', origin);
  if (boardSlug) query.set('wyzywienie', boardSlug);
  query.set('liczbaPokoi', '1');
  query.set('czyCenaZaWszystkich', '1');
  appendRainbowTravelerAges(query, adults, childBirthDates);
  const built = `${cleanBase}?${query.toString()}`;
  return isAllowedHolidayOfferUrl(built, 'r.pl') ? built : null;
}

export function buildHolidayOfferUrl(
  host: HolidaySourceHost,
  hotelSlug: string,
  offerToken: string,
): string | null {
  return getHolidayProvider(host).buildOfferUrl(hotelSlug, offerToken);
}
