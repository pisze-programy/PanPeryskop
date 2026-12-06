export interface User {
  id: string;
  device_id: string;
  session_token: string;
  role: 'user' | 'admin';
  created_at: number;
  avatar_key: string | null;
  username: string | null;
  auth_provider: string;
  apple_id: string | null;
  google_id: string | null;
}

export interface Post {
  id: string;
  user_id: string;
  type: 'photo' | 'video';
  lat: number;
  lng: number;
  description: string;
  status: 'approved' | 'rejected';
  media_key: string | null;
  thumb_key: string | null;
  duration_ms: number | null;
  created_at: number;
  likes_count: number;
  views_count: number;
  shares_count: number;
  dislikes_count: number;
  grid_cell_id: string | null;
  is_sponsored: boolean;
  category: string;
  link_url: string | null;
  external_id: string | null;
  rejection_reason: string | null;
}

// D1 row shape — SQLite returns 0/1 for boolean columns.
export interface PostRow {
  id: string;
  user_id: string;
  type: string;
  lat: number;
  lng: number;
  description: string;
  status: string;
  media_key: string | null;
  thumb_key: string | null;
  duration_ms: number | null;
  created_at: number;
  likes_count: number;
  views_count: number;
  shares_count: number;
  dislikes_count: number;
  grid_cell_id: string | null;
  is_sponsored: number;
  category: string;
  link_url: string | null;
  external_id: string | null;
  rejection_reason: string | null;
  is_sold_out: number;
  event_date: string | null;
  showtime_booking?: string | null;
  tags?: string | null;
  price_pln: number | null;
  /** Curated restaurant distinction: '1*' | '2*' | '3*' | 'bib'. Null otherwise. */
  distinction?: string | null;
  /** Typed source payload (club lineup/genres, run distance, …). Null otherwise. */
  meta: string | null;
  geo_tile?: string | null;
}

// A post row joined with author info (and optional watched flag) for /stories.
export interface StoryRow extends PostRow {
  author_name: string;
  author_avatar_key: string | null;
  watched?: number;
  disliked?: number;
  showtimes?: string | null;
  rank_score?: number | null;
  signal_flags?: number | null;
  sources_count?: number | null;
  first_seen_at?: number | null;
}

export const CATEGORY_LIVE = 'live';
// Content category enum — NOT driven by is_sponsored (which is visual only).
export const CATEGORY_EVENTS = 'events';
/** Evergreen places (curated restaurants). No event_date — visible every day. */
export const CATEGORY_FOOD = 'food';
export const POST_CATEGORIES = [CATEGORY_LIVE, CATEGORY_EVENTS, CATEGORY_FOOD] as const;
export type PostCategory = (typeof POST_CATEGORIES)[number];
export const POST_CATEGORY_SET: ReadonlySet<string> = new Set<string>(POST_CATEGORIES);

// Media types and moderation statuses — single source of truth.
export const POST_TYPE_PHOTO = 'photo';
export const POST_TYPES = [POST_TYPE_PHOTO] as const;
export type PostType = (typeof POST_TYPES)[number];
export const POST_TYPE_SET: ReadonlySet<string> = new Set<string>(POST_TYPES);

export const STATUS_APPROVED = 'approved';
export const STATUS_REJECTED = 'rejected';
export const STATUS_PENDING = 'pending';
export const POST_STATUSES = [STATUS_PENDING, STATUS_APPROVED, STATUS_REJECTED] as const;
export type PostStatus = (typeof POST_STATUSES)[number];

export interface Story extends Omit<Post, 'status'> {
  liked: boolean;
  watched: boolean;
  author_name: string;
  media_url: string | null;
  thumb_url: string | null;
}

export interface HeatmapCell {
  grid_cell_id: string;
  lat: number;
  lng: number;
  heat: number;
}

export function gridCellId(lat: number, lng: number, cellSize: number = 0.002): string {
  const latIx = Math.floor(lat / cellSize);
  const lngIx = Math.floor(lng / cellSize);
  return `${latIx}:${lngIx}`;
}

export const GEO_TILE_SCALE = 2;
export const MAX_GEO_TILES = 16;

export function geoTileId(lat: number, lng: number): string {
  const latIdx = Math.floor(lat * GEO_TILE_SCALE);
  const lngIdx = Math.floor(lng * GEO_TILE_SCALE);
  return `${latIdx}:${lngIdx}`;
}

function appendLngTiles(tiles: string[], latIdx: number, minLng: number, maxLng: number): void {
  for (let lngIdx = minLng; lngIdx <= maxLng; lngIdx++) {
    tiles.push(`${latIdx}:${lngIdx}`);
  }
}

export function geoTilesForBbox(
  swLat: number,
  swLng: number,
  neLat: number,
  neLng: number,
  maxTiles = MAX_GEO_TILES,
): string[] | null {
  if (!Number.isFinite(swLat) || !Number.isFinite(swLng) || !Number.isFinite(neLat) || !Number.isFinite(neLng)) {
    return null;
  }
  if (neLat < swLat || neLng < swLng) return [];
  const minLat = Math.floor(swLat * GEO_TILE_SCALE);
  const maxLat = Math.floor(neLat * GEO_TILE_SCALE);
  const minLng = Math.floor(swLng * GEO_TILE_SCALE);
  const maxLng = Math.floor(neLng * GEO_TILE_SCALE);
  if ((maxLat - minLat + 1) * (maxLng - minLng + 1) > maxTiles) return null;
  const tiles: string[] = [];
  for (let latIdx = minLat; latIdx <= maxLat; latIdx++) {
    appendLngTiles(tiles, latIdx, minLng, maxLng);
  }
  return tiles;
}

export const POPULARITY_WEIGHTS = {
  views: 1,
  likes: 5,
  shares: 6,
  dislikes: 2,
  decay: 0.99,
};

export const ENGAGEMENT_BONUS_FACTOR = 1.0;

const HOUR_MS = 3_600_000;

export function engagementRatio(post: Post): number {
  const views = Math.max(post.views_count, 1);
  return post.likes_count / views;
}

export function popularityScore(post: Post): number {
  const ageH = Math.max(0, (Date.now() - post.created_at) / HOUR_MS);
  const raw =
    POPULARITY_WEIGHTS.views * post.views_count +
    POPULARITY_WEIGHTS.likes * post.likes_count +
    POPULARITY_WEIGHTS.shares * post.shares_count -
    POPULARITY_WEIGHTS.dislikes * post.dislikes_count;
  const engagement = 1 + ENGAGEMENT_BONUS_FACTOR * engagementRatio(post);
  return Math.max(0, raw) * engagement * Math.pow(POPULARITY_WEIGHTS.decay, ageH);
}

export const TTL_HOURS = 24;
export const TTL_MS = TTL_HOURS * HOUR_MS;

// Media request pins: ask-others-for-a-live-view marker.
export const MEDIA_REQUEST_TTL_MS = 4 * HOUR_MS;
export const MEDIA_REQUEST_COOLDOWN_MS = 30 * 60_000;

// Seed may schedule posts up to this far into the future (created_at window).
export const MAX_LOOKAHEAD_MS = 366 * 24 * HOUR_MS;

export const USERNAME_MIN_LEN = 3;
export const USERNAME_MAX_LEN = 30;
// Seed external_id length cap (shared by the ingest API and the manual FB import).
export const MAX_EXTERNAL_ID_LEN = 200;

export function defaultUsername(): string {
  return `Peryskop no.${String(Math.floor(1000 + Math.random() * 9000))}`;
}

export function normalizeUsername(raw: string): string | null {
  const name = raw.trim();
  if (name.length < USERNAME_MIN_LEN || name.length > USERNAME_MAX_LEN) return null;
  return name;
}
