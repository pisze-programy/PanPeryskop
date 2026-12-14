import { POST_CATEGORY_SET } from '../core/models';
import type { UsageEvent } from './ga4';

type DimName =
  | 'category'
  | 'city'
  | 'day'
  | 'destination'
  | 'eventDay'
  | 'fromCity'
  | 'iata'
  | 'kind'
  | 'month'
  | 'origin'
  | 'origins'
  | 'tags'
  | 'toCity';

type MatchMode = 'exact' | 'single-segment';

interface RouteSpec {
  method: string;
  path: string;
  match: MatchMode;
  event: string;
  dims: readonly DimName[];
  pathDim?: DimName;
}

const ISO_DAY_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_MONTH_RE = /^\d{4}-\d{2}-01$/;
const KIND_RE = /^[a-z]{3,20}$/;
const IATA_RE = /^[A-Z]{3}$/;
const TAG_SLUG_RE = /^[a-z0-9_-]{2,24}$/;
const CITY_NAME_RE = /^[\p{L}][\p{L}\s-]{1,39}$/u;
const MAX_LIST_ITEMS = 5;
const MAX_TAGS_LEN = 40;

const ROUTES: readonly RouteSpec[] = [
  { method: 'GET', path: '/travel/events', match: 'exact', event: 'events_browse', dims: ['tags', 'origins', 'origin'] },
  { method: 'GET', path: '/travel/cities', match: 'exact', event: 'cities_browse', dims: ['origins', 'origin', 'day'] },
  { method: 'GET', path: '/travel/flights/ryanair', match: 'exact', event: 'flight_request', dims: ['origin', 'destination', 'eventDay', 'month'] },
  { method: 'GET', path: '/travel/flights/wizzair', match: 'exact', event: 'flight_request', dims: ['origin', 'destination', 'eventDay', 'month'] },
  { method: 'GET', path: '/travel/bus/flixbus', match: 'exact', event: 'bus_request', dims: ['fromCity', 'toCity', 'eventDay'] },
  { method: 'GET', path: '/travel/places', match: 'exact', event: 'place_open', dims: ['kind', 'day'] },
  { method: 'GET', path: '/travel/stays-widget', match: 'exact', event: 'stays_open', dims: [] },
  { method: 'GET', path: '/travel/catalogue', match: 'exact', event: 'catalogue_fetch', dims: [] },
  { method: 'GET', path: '/travel/car-link', match: 'exact', event: 'car_link_request', dims: ['iata'] },
  { method: 'GET', path: '/travel/luggage-link', match: 'exact', event: 'luggage_link_request', dims: ['city', 'iata'] },
  { method: 'GET', path: '/stories/highlights', match: 'exact', event: 'stories_highlights', dims: ['city'] },
  { method: 'GET', path: '/stories/search-index', match: 'exact', event: 'stories_search_index', dims: ['city'] },
  { method: 'GET', path: '/stories', match: 'exact', event: 'stories_browse', dims: ['city', 'day', 'category'] },
  { method: 'GET', path: '/posts/', match: 'single-segment', event: 'post_open', dims: [] },
  { method: 'GET', path: '/holidays/manifest', match: 'exact', event: 'holidays_manifest', dims: [] },
  { method: 'GET', path: '/holidays/origins/', match: 'single-segment', event: 'holidays_browse', dims: [], pathDim: 'origin' },
];

function normalizePath(path: string): string {
  if (path.length > 1 && path.endsWith('/')) return path.slice(0, -1);
  return path;
}

function extractSingleSegment(path: string, prefix: string): string | null {
  if (!path.startsWith(prefix)) return null;
  const remainder = path.slice(prefix.length);
  if (!remainder || remainder.includes('/')) return null;
  return remainder;
}

function matchesRoute(route: RouteSpec, method: string, normalizedPath: string): boolean {
  if (route.method !== method) return false;
  if (route.match === 'exact') return normalizedPath === route.path;
  return extractSingleSegment(normalizedPath, route.path) !== null;
}

function coerceIata(raw: string): string | null {
  return IATA_RE.test(raw) ? raw : null;
}

function coerceIataList(raw: string): string | null {
  const valid = raw
    .split(',')
    .map((part) => part.trim().toUpperCase())
    .filter((code) => IATA_RE.test(code));
  const unique = [...new Set(valid)].slice(0, MAX_LIST_ITEMS);
  return unique.length > 0 ? unique.join(',') : null;
}

function coerceTagList(raw: string): string | null {
  const valid = raw
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((tag) => TAG_SLUG_RE.test(tag));
  const unique = [...new Set(valid)].slice(0, MAX_LIST_ITEMS);
  if (unique.length === 0) return null;
  const joined = unique.join(',');
  return joined.length <= MAX_TAGS_LEN ? joined : joined.slice(0, MAX_TAGS_LEN);
}

function coerceCity(raw: string): string | null {
  const trimmed = raw.trim();
  return CITY_NAME_RE.test(trimmed) ? trimmed : null;
}

function coerceDim(dim: DimName, raw: string | undefined): string | null {
  if (!raw) return null;
  if (dim === 'eventDay' || dim === 'day') return ISO_DAY_RE.test(raw) ? raw : null;
  if (dim === 'month') return ISO_MONTH_RE.test(raw) ? raw : null;
  if (dim === 'kind') return KIND_RE.test(raw) ? raw : null;
  if (dim === 'category') return POST_CATEGORY_SET.has(raw) ? raw : null;
  if (dim === 'origin' || dim === 'destination' || dim === 'iata') return coerceIata(raw);
  if (dim === 'origins') return coerceIataList(raw);
  if (dim === 'tags') return coerceTagList(raw);
  return coerceCity(raw);
}

function coercePathDim(dim: DimName, segment: string): string | null {
  if (dim === 'origin') return coerceIata(segment.trim().toUpperCase());
  return coerceDim(dim, segment);
}

function appendQueryDim(
  params: Record<string, string | number>,
  dim: DimName,
  query: Record<string, string | undefined>,
): void {
  const value = coerceDim(dim, query[dim]);
  if (value !== null) params[dim] = value;
}

function appendPathDim(
  params: Record<string, string | number>,
  route: RouteSpec,
  normalizedPath: string,
): void {
  if (!route.pathDim) return;
  const segment = extractSingleSegment(normalizedPath, route.path);
  if (!segment) return;
  const value = coercePathDim(route.pathDim, segment);
  if (value !== null) params[route.pathDim] = value;
}

export function classifyRequest(
  method: string,
  path: string,
  query: Record<string, string | undefined>,
): UsageEvent | null {
  const normalizedPath = normalizePath(path);
  const route = ROUTES.find((r) => matchesRoute(r, method, normalizedPath));
  if (!route) return null;
  const params: Record<string, string | number> = {};
  appendPathDim(params, route, normalizedPath);
  for (const dim of route.dims) {
    appendQueryDim(params, dim, query);
  }
  return { name: route.event, params };
}
