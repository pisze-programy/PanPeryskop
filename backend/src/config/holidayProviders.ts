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
  readonly imageCdnHosts: readonly string[];
  readonly imageUrlPattern: RegExp;
  readonly redirectHosts: readonly string[];
  readonly buildOfferUrl: (hotelSlug: string, offerToken: string) => string | null;
}

const BLOCKED_HOLIDAY_HOSTS: readonly string[] = ['fbsmaster.fly.pl'];
const BLOCKED_HOLIDAY_PATH_RE = /(?:^|\/)tester(?:\/|$)/i;

const RAINBOW_ALLOWED_QUERY_PARAMS: HolidayQueryWhitelist = {
  unikalnyKluczOferty: /^[A-Za-z0-9_.:+/=-]{1,200}$/,
};

const DREAMTOURS_ALLOWED_QUERY_PARAMS: HolidayQueryWhitelist = {
  dateF: /^\d{4}-\d{2}-\d{2}$/,
  dateT: /^\d{4}-\d{2}-\d{2}$/,
  durF: /^(?:[1-9]|[1-5]\d|60)$/,
  durT: /^(?:[1-9]|[1-5]\d|60)$/,
  dep: /^[A-Z]{3}$/,
  board: /^[A-Za-z0-9_-]{1,24}$/,
  adl: /^[1-9]$/,
  drawer: /^(?:true|false)$/,
  departureAirports: /^[A-Z]{3}$/,
  duration: /^(?:[1-9]|[1-5]\d|60)$/,
  TO: /^[A-Z0-9_-]{2,16}$/,
  offerId: /^[A-Za-z0-9_.:-]{1,80}$/,
};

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

function isAllowedQuerySegment(
  segment: string,
  whitelist: HolidayQueryWhitelist,
  seenKeys: Set<string>,
): boolean {
  const eqIdx = segment.indexOf('=');
  if (eqIdx <= 0) return false;
  const key = segment.slice(0, eqIdx);
  if (seenKeys.has(key)) return false;
  if (!Object.prototype.hasOwnProperty.call(whitelist, key)) return false;
  const decodedValue = decodeQueryValueSafe(segment.slice(eqIdx + 1));
  if (decodedValue === null) return false;
  const pattern = whitelist[key];
  if (!pattern.test(decodedValue)) return false;
  seenKeys.add(key);
  return true;
}

function isAllowedQueryString(
  rawQuery: string,
  whitelist: HolidayQueryWhitelist | undefined,
): boolean {
  if (!whitelist || rawQuery.length === 0 || rawQuery.includes('?')) return false;
  const seenKeys = new Set<string>();
  return rawQuery
    .split('&')
    .every((segment) => isAllowedQuerySegment(segment, whitelist, seenKeys));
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
  return isAllowedQueryString(rawQuery, provider.allowedQueryParams);
}

export function isAllowedHolidayImageUrl(url: string): boolean {
  if (isBlockedHolidayUrl(url)) return false;
  return HOLIDAY_PROVIDERS.some((provider) => provider.imageUrlPattern.test(url));
}

export type DreamtoursBoardKey = 'all_inclusive' | 'fb' | 'hb' | 'bb' | 'ro' | 'prog';

export interface DreamtoursDeepLinkParams {
  originIata: string;
  departureDate: string;
  nights: number;
  boardGroup: DreamtoursBoardKey;
  adults?: number;
}

export const DREAMTOURS_BOARD_QUERY_TOKEN: Readonly<Record<DreamtoursBoardKey, string>> = {
  all_inclusive: 'AI',
  fb: 'FB',
  hb: 'HB',
  bb: 'BB',
  ro: 'RO',
  prog: 'PROG',
};

const MS_PER_DAY = 86_400_000;
const DREAMTOURS_IATA_RE = /^[A-Z]{3}$/;
const DREAMTOURS_ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function isValidIsoCalendarDate(value: string): boolean {
  if (!DREAMTOURS_ISO_DATE_RE.test(value)) return false;
  const parsed = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(parsed)) return false;
  return new Date(parsed).toISOString().slice(0, 10) === value;
}

function addIsoDaysUtc(isoDate: string, days: number): string {
  const baseMs = Date.parse(`${isoDate}T00:00:00Z`);
  return new Date(baseMs + days * MS_PER_DAY).toISOString().slice(0, 10);
}

function resolveDreamtoursAdults(adults: number | undefined): number | null {
  if (adults === undefined) return 2;
  const rounded = Math.round(adults);
  return Number.isFinite(rounded) && rounded >= 1 && rounded <= 9 ? rounded : null;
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
  const adults = resolveDreamtoursAdults(params.adults);
  const board = DREAMTOURS_BOARD_QUERY_TOKEN[params.boardGroup];
  if (!DREAMTOURS_IATA_RE.test(origin) || !isValidIsoCalendarDate(dateF) || !board) return null;
  if (!Number.isFinite(nights) || nights < 1 || nights > 60 || adults === null) return null;
  const query = new URLSearchParams();
  query.set('dateF', dateF);
  query.set('dateT', addIsoDaysUtc(dateF, nights));
  query.set('durF', String(nights));
  query.set('durT', String(nights));
  query.set('dep', origin);
  query.set('board', board);
  query.set('adl', String(adults));
  query.set('drawer', 'true');
  const built = `${cleanBase}?${query.toString()}`;
  return isAllowedHolidayOfferUrl(built, 'dreamtours.pl') ? built : null;
}

export function buildHolidayOfferUrl(
  host: HolidaySourceHost,
  hotelSlug: string,
  offerToken: string,
): string | null {
  return getHolidayProvider(host).buildOfferUrl(hotelSlug, offerToken);
}
