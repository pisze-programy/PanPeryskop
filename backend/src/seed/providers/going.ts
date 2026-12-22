import { CONFIG } from '../../config/index';
import { SeedProvider, SeedContext, SeedCandidate, ProviderId } from '../core/types';
import { getJson } from './http';
import { upsertVenue } from '../venues/venueStore';
import { goingSlugKey } from '../core/goingTd';
import { roundRankScore, SIGNAL_POPULAR, SIGNAL_PROMOTED } from '../core/signals';
import { hasNonMusicSignal, isMusicTitle } from '../core/musicTag';
import { CITIES } from '../../admin/cities';

export const GOING_SLICE_MS = 30 * 86_400_000;
export const GOING_MIN_SLICE_MS = 3_600_000;
export const GOING_BISECT_THRESHOLD = 950;
export const GOING_ATTRIBUTES = [
  'name_pl',
  'start_date_timestamp',
  'place_slug',
  'place_name',
  'caption',
  'path',
  'thumbnail',
  'objectID',
  'slug',
  'rundate_slug',
  'category_slug',
  'tags_slugs',
  'partner_id',
  'partner_name',
  'resource_weight',
] as const;

const GOING_ATTRS_PARAM = encodeURIComponent(JSON.stringify(GOING_ATTRIBUTES));

interface GoingHit {
  name_pl?: string;
  start_date_timestamp?: number;
  place_slug?: string;
  place_name?: string;
  caption?: string;
  path?: string;
  thumbnail?: string;
  objectID?: string;
  slug?: string;
  rundate_slug?: string;
  category_name?: string;
  category_slug?: string;
  tags_slugs?: string[];
  tags_names?: string[];
  partner_id?: number;
  partner_name?: string;
  resource_weight?: number;
  _rankingInfo?: {
    promoted?: boolean;
    userScore?: number;
  };
}

export interface PlaceInfo {
  lat?: number;
  lon?: number;
  name?: string;
  address?: string;
  city?: { name?: string };
}

export interface GoingPlaceStore {
  get(slug: string): Promise<PlaceInfo | null> | PlaceInfo | null;
  set(slug: string, place: PlaceInfo): Promise<void> | void;
}

interface AlgoliaPageResult {
  hits: GoingHit[];
  nbHits: number;
  nbPages: number;
}

const placeCache = new Map<string, PlaceInfo>();

export function clearGoingPlaceCache(): void {
  placeCache.clear();
}

const GOING_FILM_KW = /(reż|film|pokaz|kino|dokument|seans|festiwal filmowy|premiera|dyrygent|serial)/i;
const GOING_COMEDY_TAG_RE = /^(stand-?up|kabaret|kabarety|komedia)$/i;
const GOING_MUSIC_TAG_RE =
  /^_?(klasyka|jazz|house|techno|hip-?hop(-\d+)?|elektroniczne-inspiracje|drum-n-bass|petarda-rock|rock|metal|punk-hc|punk|k-?pop|ambient|alternatywa|pop|rap|blues|reggae|funk|soul|folk|indie|r-?n-?b|muzyka-klasyczna|muzyka-filmowa|koncerty?|classics|disco|electronic|elektronika)$/i;
const GOING_PHILHARMONIC_RE = /filharmoni/i;
const GOING_GALA_RE = /(?:^|[^\p{L}\p{N}_])gala(?=$|[^\p{L}\p{N}_])/iu;
const GOING_POPULAR_WEIGHT_MIN = 5000;
const GOING_PROMOTED_SCORE = 35;
const GOING_WEIGHT_SCORE_CAP = 45;
const GOING_WEIGHT_LOG_FACTOR = 8;
const GOING_RAW_SCORE_CAP = 60;

function hasGoingComedyTag(tagSlugs: string[] | null | undefined): boolean {
  if (!Array.isArray(tagSlugs)) return false;
  return tagSlugs.some((slug) => typeof slug === 'string' && GOING_COMEDY_TAG_RE.test(slug.trim()));
}

function hasGoingMusicTag(tagSlugs: string[] | null | undefined): boolean {
  if (!Array.isArray(tagSlugs)) return false;
  return tagSlugs.some((slug) => typeof slug === 'string' && GOING_MUSIC_TAG_RE.test(slug.trim()));
}

function isGoingPhilharmonicGala(title: string | undefined, placeName: string | undefined): boolean {
  return Boolean(placeName && GOING_PHILHARMONIC_RE.test(placeName) && title && GOING_GALA_RE.test(title));
}

function classifyGoingMusic(
  title: string | undefined,
  tagSlugs: string[] | null | undefined,
  placeName: string | undefined,
): string[] | null {
  if (hasNonMusicSignal(title)) return null;
  if (hasGoingMusicTag(tagSlugs) || isMusicTitle(title)) return ['muzyka'];
  return isGoingPhilharmonicGala(title, placeName) ? ['muzyka'] : null;
}

function classifyGoingRozrywka(
  title: string | undefined,
  tagSlugs: string[] | null | undefined,
  placeName: string | undefined,
): string[] | null {
  if (hasGoingComedyTag(tagSlugs)) return ['komedia'];
  return classifyGoingMusic(title, tagSlugs, placeName);
}

function classifyGoingKultura(
  title: string | undefined,
  tagSlugs: string[] | null | undefined,
  placeName: string | undefined,
): string[] | null {
  if (GOING_FILM_KW.test(title || '') && !isMusicTitle(title)) return ['filmy'];
  return classifyGoingMusic(title, tagSlugs, placeName);
}

export function extractGoingSignals(
  hit: Pick<GoingHit, 'resource_weight' | '_rankingInfo'>,
): { rawRankScore: number; rawSignalFlags: number } {
  const promoted = hit._rankingInfo?.promoted === true;
  const rawWeight = hit.resource_weight;
  const weight = typeof rawWeight === 'number' && Number.isFinite(rawWeight) && rawWeight > 0 ? rawWeight : 0;
  const promoScore = promoted ? GOING_PROMOTED_SCORE : 0;
  const weightScore = weight > 0 ? Math.min(GOING_WEIGHT_SCORE_CAP, Math.log10(1 + weight) * GOING_WEIGHT_LOG_FACTOR) : 0;
  const rawSignalFlags = (promoted ? SIGNAL_PROMOTED : 0) | (weight >= GOING_POPULAR_WEIGHT_MIN ? SIGNAL_POPULAR : 0);
  return {
    rawRankScore: roundRankScore(Math.min(GOING_RAW_SCORE_CAP, promoScore + weightScore)),
    rawSignalFlags,
  };
}

export function goingTags(
  categorySlug: string | undefined,
  title: string | undefined,
  tagSlugs?: string[] | null,
  placeName?: string | null,
): string[] | null {
  if (categorySlug === 'koncert') return ['muzyka'];
  if (categorySlug === 'teatr') return ['teatr'];
  if (categorySlug === 'inne' || categorySlug === 'sport') return ['inne'];
  if (categorySlug === 'rozrywka') return classifyGoingRozrywka(title, tagSlugs, placeName ?? undefined);
  if (categorySlug === 'kultura') return classifyGoingKultura(title, tagSlugs, placeName ?? undefined);
  return null;
}

export function buildGoingSlices(startMs: number, endMs: number, sliceMs = GOING_SLICE_MS): Array<{ fromMs: number; toMs: number }> {
  if (endMs < startMs) return [];
  const step = Math.max(GOING_MIN_SLICE_MS, sliceMs);
  const slices: Array<{ fromMs: number; toMs: number }> = [];
  let cursor = startMs;
  while (cursor <= endMs) {
    const toMs = Math.min(cursor + step - 1, endMs);
    slices.push({ fromMs: cursor, toMs });
    cursor = toMs + 1;
  }
  return slices;
}

async function fetchAlgoliaSlicePage(
  algoliaUrl: string,
  fromMs: number,
  toMs: number,
  page: number,
): Promise<AlgoliaPageResult> {
  const params =
    `query=&filters=type%3Arundate` +
    `&numericFilters=start_date_timestamp%3E%3D${fromMs}%2Cstart_date_timestamp%3C%3D${toMs}` +
    `&attributesToRetrieve=${GOING_ATTRS_PARAM}&getRankingInfo=true&hitsPerPage=100&page=${page}`;
  const res = await fetch(algoliaUrl, {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded', Origin: CONFIG.providers.going.algoliaOrigin },
    body: JSON.stringify({ requests: [{ indexName: 'search-main', params }] }),
  });
  if (!res.ok) throw new Error(`going algolia -> ${res.status}`);
  const data = (await res.json()) as { results?: { hits?: GoingHit[]; nbHits?: number; nbPages?: number }[] };
  const first = data.results?.[0];
  const hits = first?.hits ?? [];
  return {
    hits,
    nbHits: first?.nbHits ?? hits.length,
    nbPages: first?.nbPages ?? 1,
  };
}

function appendUniqueGoingHit(hit: GoingHit, seen: Set<string>, out: GoingHit[]): void {
  const key = String(hit.objectID || hit.path || '');
  if (!key || seen.has(key)) return;
  seen.add(key);
  out.push(hit);
}

function appendUniqueGoingHits(pageHits: GoingHit[], seen: Set<string>, out: GoingHit[]): void {
  for (const h of pageHits) appendUniqueGoingHit(h, seen, out);
}

async function fetchRemainingAlgoliaPages(
  algoliaUrl: string,
  fromMs: number,
  toMs: number,
  nbPages: number,
  seen: Set<string>,
  out: GoingHit[],
): Promise<void> {
  let page = 1;
  let more = page < nbPages;
  while (more) {
    const res = await fetchAlgoliaSlicePage(algoliaUrl, fromMs, toMs, page);
    appendUniqueGoingHits(res.hits, seen, out);
    page += 1;
    more = res.hits.length >= 100 && page < res.nbPages;
  }
}

async function fetchAlgoliaSliceRecursive(
  algoliaUrl: string,
  fromMs: number,
  toMs: number,
  seen: Set<string>,
  out: GoingHit[],
): Promise<void> {
  const first = await fetchAlgoliaSlicePage(algoliaUrl, fromMs, toMs, 0);
  // Algolia caps paginationLimitedTo at 1000 hits, so bisect busy windows before paging.
  if (first.nbHits >= GOING_BISECT_THRESHOLD && toMs - fromMs > GOING_MIN_SLICE_MS) {
    const mid = Math.floor((fromMs + toMs) / 2);
    await fetchAlgoliaSliceRecursive(algoliaUrl, fromMs, mid, seen, out);
    await fetchAlgoliaSliceRecursive(algoliaUrl, mid + 1, toMs, seen, out);
    return;
  }
  appendUniqueGoingHits(first.hits, seen, out);
  if (first.hits.length < 100 || first.nbPages <= 1) return;
  await fetchRemainingAlgoliaPages(algoliaUrl, fromMs, toMs, first.nbPages, seen, out);
}

async function fetchGoingPlaceRemote(slug: string): Promise<PlaceInfo | null> {
  try {
    return (await getJson(CONFIG.providers.going.place(slug))) as PlaceInfo;
  } catch {
    return null;
  }
}

const CITIES_BY_SLUG_LEN = [...CITIES].sort((a, b) => b.id.length - a.id.length);

function cityFromGoingCaption(caption: string | undefined, placeName: string | undefined): string {
  const raw = (caption || '').trim();
  const place = (placeName || '').trim();
  if (!raw || raw.toLowerCase() === place.toLowerCase()) return '';
  if (place && raw.toLowerCase().startsWith(`${place.toLowerCase()},`)) {
    return raw.slice(place.length + 1).trim();
  }
  const commaIdx = raw.lastIndexOf(',');
  return commaIdx >= 0 ? raw.slice(commaIdx + 1).trim() : '';
}

function cityFromGoingRundateSlug(rundateSlug: string | undefined): string {
  const slug = (rundateSlug || '').trim().toLowerCase();
  if (!slug) return '';
  const match = CITIES_BY_SLUG_LEN.find((c) => slug === c.id || slug.startsWith(`${c.id}-`));
  return match ? match.name : '';
}

export function extractGoingCity(hit: Pick<GoingHit, 'caption' | 'place_name' | 'rundate_slug'>): string {
  return cityFromGoingCaption(hit.caption, hit.place_name) || cityFromGoingRundateSlug(hit.rundate_slug);
}

async function resolveGoingPlace(
  slug: string | undefined,
  store: GoingPlaceStore | undefined,
  failedSlugs: Set<string>,
): Promise<PlaceInfo> {
  if (!slug || failedSlugs.has(slug)) return {};
  const memHit = placeCache.get(slug);
  if (memHit) return memHit;
  const persisted = store ? await store.get(slug) : null;
  if (persisted) {
    placeCache.set(slug, persisted);
    return persisted;
  }
  const fetched = await fetchGoingPlaceRemote(slug);
  if (!fetched) {
    failedSlugs.add(slug);
    return {};
  }
  placeCache.set(slug, fetched);
  if (store) await store.set(slug, fetched);
  return fetched;
}

async function maybeUpsertGoingVenue(db: D1Database | undefined, place: PlaceInfo): Promise<void> {
  if (!db) return;
  if (typeof place.lat !== 'number' || typeof place.lon !== 'number' || !place.name) return;
  await upsertVenue(db, {
    name: place.name,
    lat: place.lat,
    lng: place.lon,
    city: place.city?.name || '',
    provider: ProviderId.GOING,
  });
}

function resolveGoingAffiliate(hit: GoingHit, tdMap: Record<string, string> | undefined): string | undefined {
  if (!hit.slug || !hit.rundate_slug || !tdMap) return undefined;
  return tdMap[goingSlugKey(hit.slug, hit.rundate_slug)];
}

function buildGoingCandidate(
  h: GoingHit,
  place: PlaceInfo,
  cloudSig: string,
  tdMap: Record<string, string> | undefined,
  rejected: string[],
): SeedCandidate | null {
  const id = String(h.objectID || h.path || '').replace(/^rundates\//, '');
  if (id === '') {
    rejected.push('missing id');
    return null;
  }
  const cloudPath = h.thumbnail;
  if (cloudPath === undefined || cloudPath === '') {
    rejected.push(`${id}: missing image`);
    return null;
  }
  if (h.name_pl === undefined || h.name_pl === '') {
    rejected.push(`${id}: missing title`);
    return null;
  }
  const startMs = h.start_date_timestamp;
  if (typeof startMs !== 'number' || startMs <= 0) {
    rejected.push(`${id}: missing/invalid date`);
    return null;
  }
  const enc = encodeURIComponent(cloudPath).replace(/%2F/g, '/');
  const venue = place.name || h.place_name || '';
  const goingTagList = goingTags(h.category_slug, h.name_pl, h.tags_slugs ?? h.tags_names, venue);
  const signals = extractGoingSignals(h);
  return {
    source: ProviderId.GOING,
    externalId: `going-${id}`,
    title: h.name_pl,
    startMs,
    lat: typeof place.lat === 'number' ? place.lat : null,
    lng: typeof place.lon === 'number' ? place.lon : null,
    city: place.city?.name?.trim() || extractGoingCity(h),
    venue,
    address: place.address ?? '',
    link: h.slug && h.rundate_slug
      ? `${CONFIG.providers.going.base}/wydarzenie/${h.slug}/${h.rundate_slug}`
      : `${CONFIG.providers.going.base}/${h.path}`,
    affiliateLink: resolveGoingAffiliate(h, tdMap),
    mediaUrl: CONFIG.providers.going.poster(enc, cloudSig),
    thumbUrl: CONFIG.providers.going.thumb(enc, cloudSig),
    tags: goingTagList === null ? undefined : goingTagList,
    partnerId: h.partner_id != null ? String(h.partner_id) : undefined,
    partnerName: h.partner_name,
    rawRankScore: signals.rawRankScore,
    rawSignalFlags: signals.rawSignalFlags,
  };
}

async function processGoingHit(
  hit: GoingHit,
  ctx: SeedContext,
  cloudSig: string,
  tdMap: Record<string, string> | undefined,
  failedSlugs: Set<string>,
  rejected: string[],
  out: SeedCandidate[],
): Promise<void> {
  const place = await resolveGoingPlace(hit.place_slug, ctx.env.GOING_PLACE_STORE, failedSlugs);
  await maybeUpsertGoingVenue(ctx.env.DB, place);
  const cand = buildGoingCandidate(hit, place, cloudSig, tdMap, rejected);
  if (cand) out.push(cand);
}

export async function fetchGoing(ctx: SeedContext): Promise<SeedCandidate[]> {
  const appId = ctx.env.ALGOLIA_APP_ID;
  const apiKey = ctx.env.ALGOLIA_API_KEY;
  const cloudSig = ctx.env.CLOUDINARY_SIG || '';
  if (!appId || !apiKey) throw new Error('going: ALGOLIA_APP_ID/ALGOLIA_API_KEY not configured');
  const tdMap = ctx.env.GOING_TD_MAP;
  const algoliaUrl = `https://${appId}-dsn.algolia.net/1/indexes/*/queries?x-algolia-api-key=${encodeURIComponent(apiKey)}&x-algolia-application-id=${encodeURIComponent(appId)}`;

  const hits: GoingHit[] = [];
  const seen = new Set<string>();
  for (const slice of buildGoingSlices(ctx.dayStart, ctx.dayEnd)) {
    await fetchAlgoliaSliceRecursive(algoliaUrl, slice.fromMs, slice.toMs, seen, hits);
  }

  const out: SeedCandidate[] = [];
  const rejected: string[] = [];
  const failedSlugs = new Set<string>();
  for (const h of hits) {
    await processGoingHit(h, ctx, cloudSig, tdMap, failedSlugs, rejected, out);
  }
  if (failedSlugs.size > 0) {
    console.warn(`going: place lookup failed for ${failedSlugs.size} venue(s), using Algolia city fallback`);
  }
  if (rejected.length) {
    console.warn(`going: rejected ${rejected.length} malformed hit(s): ${rejected.slice(0, 5).join('; ')}${rejected.length > 5 ? ' …' : ''}`);
  }
  if (tdMap && out.length > 0) {
    const matched = out.filter((c) => c.affiliateLink).length;
    console.log(`going affiliate: ${matched}/${out.length} candidates matched`);
  }
  return out;
}

export const goingProvider: SeedProvider = {
  id: ProviderId.GOING,
  transport: 'fetch',
  fetchCandidates: fetchGoing,
  fetchBytes: (ctx, url) => import('./http').then((m) => m.getBytes(url)),
  scopes: ['all'],
  fetchScope: (ctx, _scope) => fetchGoing(ctx),
  resolveLink: (_ctx, cand) => Promise.resolve(cand.affiliateLink || cand.link),
};
