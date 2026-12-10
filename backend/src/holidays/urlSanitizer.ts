import { KNOWN_ORIGIN_IATAS } from './airports';
import { FL_MAX_MASK, TG_MAX_MASK } from './signals';
import {
  BOARD_GROUPS,
  HOLIDAY_CORNER_BADGES,
  HOLIDAY_DISCOUNT_SOURCES,
  HOLIDAY_SOURCE_HOSTS,
  type BoardGroup,
  type HolidayCornerBadge,
  type HolidayDiscountSource,
  type HolidayOfferWire,
  type HolidaySourceHost,
} from './types';

export const MAX_CHUNK_OFFERS = 200;
export const MAX_CHUNK_BYTES = 131_072;
export const GENERATION_RE = /^[a-f0-9]{8,32}$/;

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const WAKACJE_OFFER_URL_RE =
  /^https:\/\/www\.wakacje\.pl\/oferty\/[a-z0-9-]+(?:\/[a-z0-9-]+){0,2}\/[a-z0-9-]+-\d+\.html$/;
const TUI_OFFER_URL_RE =
  /^https:\/\/www\.tui\.pl\/(?:wypoczynek|city-break)\/[a-z0-9-]+(?:\/[a-z0-9-]+){0,3}\/[a-z0-9-]+\/OfferCodeWS\/[A-Za-z0-9]{16,128}$/;
const WAKACJE_IMAGE_URL_RE =
  /^https:\/\/i\.wakacje\.pl\/[A-Za-z0-9/_.-]+\.(?:jpg|jpeg|png|webp)$/i;
const TUI_IMAGE_URL_RE =
  /^https:\/\/r\.cdn\.redgalaxy\.com\/scale\/o2\/TUI\/hotels\/[A-Za-z0-9/_.-]+\.(?:jpg|jpeg|png|webp)\?dstw=\d+&dsth=\d+&type=1&quality=\d+$/i;
const TUI_RAW_CDN_RE = /^https?:\/\/r\.dcs\.redcdn\.pl\/http\/o2\/TUI\/hotels\/(.+)$/i;
const TUI_SCALE_CDN_RE = /^https?:\/\/r\.cdn\.redgalaxy\.com\/scale\/o2\/TUI\/hotels\/([^?]+)(?:\?.*)?$/i;

export function buildWakacjeOfferUrl(
  countrySlug: string,
  regionSlug: string | null | undefined,
  citySlug: string | null | undefined,
  hotelSlug: string,
  offerId: number | string,
): string | null {
  const cleanCountry = countrySlug.trim().toLowerCase();
  if (!cleanCountry) return null;
  const segments = [cleanCountry, regionSlug, citySlug]
    .map((part) => (part ?? '').trim().toLowerCase())
    .filter((part) => part.length > 0);
  const cleanHotel = hotelSlug.trim().toLowerCase();
  const idText = String(offerId).trim();
  if (!cleanHotel || !/^\d+$/.test(idText)) return null;
  const url = `https://www.wakacje.pl/oferty/${segments.join('/')}/${cleanHotel}-${idText}.html`;
  return isAllowedOfferUrl(url, 'wakacje.pl') ? url : null;
}

export function canonicalizeTuiOfferUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  const base = trimmed.startsWith('http') ? trimmed : `https://www.tui.pl${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  const withoutQuery = base.split('?')[0].split('#')[0];
  return isAllowedOfferUrl(withoutQuery, 'tui.pl') ? withoutQuery : null;
}

export function canonicalizeWakacjeImageUrl(rawPath: string): string | null {
  const trimmed = rawPath.trim();
  if (!trimmed) return null;
  const full = trimmed.startsWith('https://')
    ? trimmed.split('?')[0]
    : `https://i.wakacje.pl${trimmed.startsWith('/') ? '' : '/'}${trimmed.split('?')[0]}`;
  return WAKACJE_IMAGE_URL_RE.test(full) ? full : null;
}

export function rewriteTuiImageUrl(rawUrl: string, width = 360, height = 270, quality = 80): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const rawMatch = TUI_RAW_CDN_RE.exec(trimmed);
  if (rawMatch) {
    const scaled = `https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/${rawMatch[1]}?dstw=${width}&dsth=${height}&type=1&quality=${quality}`;
    return TUI_IMAGE_URL_RE.test(scaled) ? scaled : null;
  }
  const scaleMatch = TUI_SCALE_CDN_RE.exec(trimmed);
  if (!scaleMatch) return null;
  const scaled = `https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/${scaleMatch[1]}?dstw=${width}&dsth=${height}&type=1&quality=${quality}`;
  return TUI_IMAGE_URL_RE.test(scaled) ? scaled : null;
}

export function isAllowedOfferUrl(url: string, host: HolidaySourceHost): boolean {
  if (url.includes('?') || url.includes('#')) return false;
  if (host === 'wakacje.pl') return WAKACJE_OFFER_URL_RE.test(url);
  return TUI_OFFER_URL_RE.test(url);
}

export function isAllowedImageUrl(url: string): boolean {
  return WAKACJE_IMAGE_URL_RE.test(url) || TUI_IMAGE_URL_RE.test(url);
}

function isNonEmptyString(value: unknown, maxLen: number): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= maxLen;
}

function isIntInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isFiniteInRange(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value >= min && value <= max;
}

function validateRequiredStrings(o: Record<string, unknown>): string | null {
  if (!isNonEmptyString(o.id, 96)) return 'invalid id';
  if (!isNonEmptyString(o.h, 200)) return 'invalid hotel name';
  if (!isNonEmptyString(o.c, 80)) return 'invalid country';
  if (!isNonEmptyString(o.r, 120)) return 'invalid region';
  if (!isNonEmptyString(o.o, 80)) return 'invalid tour operator';
  if (!isNonEmptyString(o.bd, 120)) return 'invalid board description';
  return null;
}

function validateCoreFields(o: Record<string, unknown>): string | null {
  const strErr = validateRequiredStrings(o);
  if (strErr) return strErr;
  if (!isIntInRange(o.s, 0, 5)) return 'invalid stars';
  if (typeof o.or !== 'string' || !KNOWN_ORIGIN_IATAS.has(o.or)) return 'invalid origin IATA';
  if (typeof o.d !== 'string' || !ISO_DATE_RE.test(o.d)) return 'invalid departure date';
  if (!isIntInRange(o.n, 1, 60)) return 'invalid nights';
  if (typeof o.b !== 'string' || !BOARD_GROUPS.has(o.b as BoardGroup)) return 'invalid board group';
  if (!isIntInRange(o.z, 1, 1_000_000)) return 'invalid price';
  if (!isFiniteInRange(o.sc, 0, 100)) return 'invalid score';
  return null;
}

function validateSourceAndUrls(o: Record<string, unknown>): string | null {
  if (typeof o.sh !== 'string' || !HOLIDAY_SOURCE_HOSTS.has(o.sh as HolidaySourceHost)) {
    return 'invalid source host';
  }
  if (typeof o.u !== 'string' || !isAllowedOfferUrl(o.u, o.sh as HolidaySourceHost)) {
    return 'invalid offer url';
  }
  if (typeof o.im !== 'string' || !isAllowedImageUrl(o.im)) {
    return 'invalid image url';
  }
  return null;
}

function validateOptionalRatingAndMasks(o: Record<string, unknown>): string | null {
  if (o.rt !== undefined && !isFiniteInRange(o.rt, 0, 5)) return 'invalid rating';
  if (o.rc !== undefined && !isIntInRange(o.rc, 1, 10_000_000)) return 'invalid reviews count';
  if (o.fl !== undefined && !isIntInRange(o.fl, 1, FL_MAX_MASK)) return 'invalid signal flags';
  if (o.tg !== undefined && !isIntInRange(o.tg, 1, TG_MAX_MASK)) return 'invalid tags mask';
  return null;
}

function validateOptionalDiscount(o: Record<string, unknown>): string | null {
  const hasAny = o.dp !== undefined || o.pp !== undefined || o.ds !== undefined;
  if (!hasAny) return null;
  if (!isIntInRange(o.dp, 10, 75)) return 'invalid discount percent';
  if (typeof o.ds !== 'string' || !HOLIDAY_DISCOUNT_SOURCES.has(o.ds as HolidayDiscountSource)) {
    return 'invalid discount source';
  }
  if (!isIntInRange(o.pp, 1, 2_000_000) || (o.pp as number) <= (o.z as number)) {
    return 'invalid previous price';
  }
  if (o.ds === 'hist' && (o.dp as number) > 60) return 'hist discount above 60';
  return null;
}

function validateCornerBadge(o: Record<string, unknown>): string | null {
  if (o.bg === undefined) return null;
  if (typeof o.bg !== 'string' || !HOLIDAY_CORNER_BADGES.has(o.bg as HolidayCornerBadge)) {
    return 'invalid corner badge';
  }
  if (o.bg === 'drop' && (o.dp === undefined || (o.ds !== 'op' && o.ds !== 'hist'))) {
    return 'drop badge requires verified discount';
  }
  return null;
}

function validateArbitrageFields(o: Record<string, unknown>): string | null {
  if (o.oc !== undefined && !isIntInRange(o.oc, 2, 100)) return 'invalid operator count';
  if (o.mp === undefined) return null;
  if (!isIntInRange(o.mp, 1, 2_000_000) || (o.mp as number) <= (o.z as number)) {
    return 'invalid max operator price';
  }
  if (o.oc === undefined) return 'mp requires oc';
  return null;
}

export function validateOfferWire(raw: unknown): string | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return 'offer must be an object';
  const o = raw as Record<string, unknown>;
  return (
    validateCoreFields(o) ??
    validateSourceAndUrls(o) ??
    validateOptionalRatingAndMasks(o) ??
    validateOptionalDiscount(o) ??
    validateCornerBadge(o) ??
    validateArbitrageFields(o)
  );
}

export interface ValidatedChunk {
  offers: HolidayOfferWire[];
  innerPayload: string;
  rawBytes: number;
}

function findFirstOfferError(rawOffers: unknown[]): string | null {
  const badIdx = rawOffers.findIndex((offer) => validateOfferWire(offer) !== null);
  if (badIdx < 0) return null;
  return `offer[${badIdx}]: ${validateOfferWire(rawOffers[badIdx])}`;
}

function attachOptionalValidatedFields(clean: HolidayOfferWire, o: Record<string, unknown>): void {
  if (o.rt !== undefined) clean.rt = o.rt as number;
  if (o.rc !== undefined) clean.rc = o.rc as number;
  if (o.fl !== undefined) clean.fl = o.fl as number;
  if (o.tg !== undefined) clean.tg = o.tg as number;
  if (o.dp !== undefined) clean.dp = o.dp as number;
  if (o.pp !== undefined) clean.pp = o.pp as number;
  if (o.ds !== undefined) clean.ds = o.ds as HolidayDiscountSource;
  if (o.bg !== undefined) clean.bg = o.bg as HolidayCornerBadge;
  if (o.oc !== undefined) clean.oc = o.oc as number;
  if (o.mp !== undefined) clean.mp = o.mp as number;
}

function stripOfferWire(o: Record<string, unknown>): HolidayOfferWire {
  const clean: HolidayOfferWire = {
    id: o.id as string,
    h: o.h as string,
    c: o.c as string,
    r: o.r as string,
    o: o.o as string,
    s: o.s as number,
    or: o.or as string,
    d: o.d as string,
    n: o.n as number,
    b: o.b as BoardGroup,
    bd: o.bd as string,
    z: o.z as number,
    im: o.im as string,
    u: o.u as string,
    sh: o.sh as HolidaySourceHost,
    sc: o.sc as number,
  };
  attachOptionalValidatedFields(clean, o);
  return clean;
}

function findDuplicateOfferId(offers: readonly HolidayOfferWire[]): string | null {
  const seen = new Set<string>();
  const duplicate = offers.find((offer) => {
    if (seen.has(offer.id)) return true;
    seen.add(offer.id);
    return false;
  });
  return duplicate ? duplicate.id : null;
}

export function validateAndStripChunk(
  rawOffers: unknown,
): { ok: true; value: ValidatedChunk } | { ok: false; error: string } {
  if (!Array.isArray(rawOffers)) return { ok: false, error: 'offers must be an array' };
  if (rawOffers.length === 0) return { ok: false, error: 'offers array must not be empty' };
  if (rawOffers.length > MAX_CHUNK_OFFERS) {
    return { ok: false, error: `chunk exceeds ${MAX_CHUNK_OFFERS} offers` };
  }
  const offerErr = findFirstOfferError(rawOffers);
  if (offerErr) return { ok: false, error: offerErr };
  const stripped = rawOffers.map((item) => stripOfferWire(item as Record<string, unknown>));
  const duplicateId = findDuplicateOfferId(stripped);
  if (duplicateId) return { ok: false, error: `duplicate offer id: ${duplicateId}` };
  const serialized = JSON.stringify(stripped);
  const rawBytes = new TextEncoder().encode(serialized).byteLength;
  if (rawBytes > MAX_CHUNK_BYTES) {
    return { ok: false, error: `chunk exceeds ${MAX_CHUNK_BYTES} bytes` };
  }
  const innerPayload = serialized.slice(1, -1);
  return {
    ok: true,
    value: { offers: stripped, innerPayload, rawBytes },
  };
}
