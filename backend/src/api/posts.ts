import { Hono } from 'hono';
import { geoTileId, gridCellId, TTL_MS, STATUS_APPROVED, STATUS_REJECTED, CATEGORY_EVENTS, CATEGORY_FOOD, StoryRow } from '../core/models';
import { warsawDateOf } from '../seed/core/dates';
import { storyJson } from './stories';

export const postsRoutes = new Hono<{ Bindings: Env }>();

export const UPSTREAM_REMOVED_REASON_PREFIX = 'removed upstream';

function rejectionReasonUpdateSql(incomingStatus: string): string {
  if (incomingStatus === STATUS_REJECTED) return 'rejection_reason';
  return `CASE WHEN status = '${STATUS_REJECTED}' AND COALESCE(rejection_reason, '') LIKE '${UPSTREAM_REMOVED_REASON_PREFIX}%' THEN NULL ELSE rejection_reason END`;
}

export interface SavePostInput {
  userId: string;
  postId: string;
  type: string;
  lat: number;
  lng: number;
  description: string;
  mediaKey: string | null;
  thumbKey: string | null;
  createdAt: number;
  isSponsored: boolean;
  linkUrl: string | null;
  externalId: string | null;
  isUpdate: boolean;
  isSoldOut?: boolean;
  showtimes?: string | null;
  showtimeBooking?: string | null;
  tags?: string | null;
  status?: string;
  partnerId?: string | null;
  partnerName?: string | null;
  price?: number | null;
  sourceUrl?: string | null;
  externalMediaUrl?: string | null;
  externalThumbUrl?: string | null;
  meta?: string | null;
  rankScore?: number;
  signalFlags?: number;
  sourcesCount?: number;
  firstSeenAt?: number | null;
}

export function prepareSavePostStmt(db: D1Database, input: SavePostInput): D1PreparedStatement {
  const sponsored = input.isSponsored ? 1 : 0;
  const soldOut = input.isSoldOut ? 1 : 0;
  const category = CATEGORY_EVENTS;
  const eventDate = warsawDateOf(input.createdAt);
  const status = input.status ?? STATUS_APPROVED;
  const showtimes = input.showtimes ?? null;
  const showtimeBooking = input.showtimeBooking ?? null;
  const tags = input.tags ?? null;
  const partnerId = input.partnerId ?? null;
  const partnerName = input.partnerName ?? null;
  const price = input.price ?? null;
  const sourceUrl = input.sourceUrl ?? null;
  const externalMediaUrl = input.externalMediaUrl ?? null;
  const externalThumbUrl = input.externalThumbUrl ?? null;
  const meta = input.meta ?? null;
  const geoTile = geoTileId(input.lat, input.lng);
  const firstSeenAt = input.firstSeenAt ?? null;

  if (input.isUpdate) {
    const rankScore = input.rankScore ?? null;
    const signalFlags = input.signalFlags ?? null;
    const sourcesCount = input.sourcesCount ?? null;
    return db
      .prepare(
        `UPDATE posts
         SET type = ?, lat = CASE WHEN geo_locked = 1 THEN lat ELSE ? END,
             lng = CASE WHEN geo_locked = 1 THEN lng ELSE ? END,
             description = CASE WHEN geo_locked = 1 OR time_locked = 1 THEN description ELSE ? END,
             media_key = COALESCE(?, media_key), thumb_key = COALESCE(?, thumb_key),
             external_media_url = ?, external_thumb_url = ?,
             is_sponsored = ?, category = ?, link_url = ?,
             created_at = CASE WHEN time_locked = 1 THEN created_at ELSE ? END, external_id = ?,
             status = CASE WHEN status = '${STATUS_REJECTED}' AND COALESCE(rejection_reason, '') NOT LIKE '${UPSTREAM_REMOVED_REASON_PREFIX}%' THEN status ELSE ? END,
             rejection_reason = ${rejectionReasonUpdateSql(status)},
             is_sold_out = CASE WHEN sold_out_locked = 1 THEN is_sold_out ELSE ? END,
             event_date = CASE WHEN time_locked = 1 THEN event_date ELSE ? END,
             showtimes = CASE WHEN time_locked = 1 THEN showtimes ELSE ? END,
             showtime_booking = CASE WHEN time_locked = 1 THEN showtime_booking ELSE ? END,
             tags = CASE WHEN tags_locked = 1 THEN tags ELSE ? END,
             partner_id = ?, partner_name = ?, price_pln = ?, source_url = ?, meta = ?,
             geo_tile = CASE WHEN geo_locked = 1 THEN geo_tile ELSE ? END,
             rank_score = COALESCE(?, rank_score),
             signal_flags = COALESCE(?, signal_flags),
             sources_count = COALESCE(?, sources_count),
             first_seen_at = COALESCE(first_seen_at, ?)
         WHERE id = ?`,
      )
      .bind(
        input.type, input.lat, input.lng, input.description, input.mediaKey, input.thumbKey,
        externalMediaUrl, externalThumbUrl, sponsored, category, input.linkUrl, input.createdAt,
        input.externalId, status, soldOut, eventDate, showtimes, showtimeBooking, tags,
        partnerId, partnerName, price, sourceUrl, meta, geoTile,
        rankScore, signalFlags, sourcesCount, firstSeenAt, input.postId,
      );
  }

  const cellId = gridCellId(input.lat, input.lng);
  const rankScore = input.rankScore ?? 0;
  const signalFlags = input.signalFlags ?? 0;
  const sourcesCount = input.sourcesCount ?? 1;
  return db
    .prepare(
      `INSERT INTO posts (id, user_id, type, lat, lng, description, status, media_key, thumb_key, external_media_url, external_thumb_url, created_at, grid_cell_id, is_sponsored, category, link_url, source_url, external_id, is_sold_out, event_date, showtimes, showtime_booking, tags, partner_id, partner_name, price_pln, meta, geo_tile, rank_score, signal_flags, sources_count, first_seen_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(
      input.postId, input.userId, input.type, input.lat, input.lng, input.description, status,
      input.mediaKey, input.thumbKey, externalMediaUrl, externalThumbUrl, input.createdAt, cellId,
      sponsored, category, input.linkUrl, sourceUrl, input.externalId, soldOut, eventDate,
      showtimes, showtimeBooking, tags, partnerId, partnerName, price, meta, geoTile,
      rankScore, signalFlags, sourcesCount, firstSeenAt,
    );
}

export async function doSavePost(
  env: Env,
  user: { id: string },
  postId: string,
  type: string,
  lat: number,
  lng: number,
  description: string,
  mediaKey: string | null,
  thumbKey: string | null,
  createdAt: number,
  isSponsored: boolean,
  linkUrl: string | null,
  externalId: string | null,
  isUpdate: boolean,
  isSoldOut = false,
  showtimes: string | null = null,
  showtimeBooking: string | null = null,
  tags: string | null = null,
  status: string = STATUS_APPROVED,
  partnerId: string | null = null,
  partnerName: string | null = null,
  price: number | null = null,
  sourceUrl: string | null = null,
  externalMediaUrl: string | null = null,
  externalThumbUrl: string | null = null,
  meta: string | null = null,
) {
  const soldOut = isSoldOut ? 1 : 0;
  const eventDate = warsawDateOf(createdAt);
  await prepareSavePostStmt(env.DB, {
    userId: user.id,
    postId,
    type,
    lat,
    lng,
    description,
    mediaKey,
    thumbKey,
    createdAt,
    isSponsored,
    linkUrl,
    externalId,
    isUpdate,
    isSoldOut,
    showtimes,
    showtimeBooking,
    tags,
    status,
    partnerId,
    partnerName,
    price,
    sourceUrl,
    externalMediaUrl,
    externalThumbUrl,
    meta,
  }).run();

  return {
    id: postId,
    type,
    lat,
    lng,
    description,
    status,
    media_key: mediaKey,
    thumb_key: thumbKey,
    external_media_url: externalMediaUrl,
    external_thumb_url: externalThumbUrl,
    created_at: createdAt,
    is_sponsored: isSponsored,
    category: CATEGORY_EVENTS,
    link_url: linkUrl,
    source_url: sourceUrl,
    external_id: externalId,
    is_sold_out: soldOut,
    event_date: eventDate,
    showtimes: showtimes ? (JSON.parse(showtimes) as string[]) : null,
    showtime_booking: showtimeBooking ? JSON.parse(showtimeBooking) : null,
    tags: tags ? JSON.parse(tags) : null,
    price_pln: price,
  };
}

postsRoutes.get('/:id', async (c) => {
  const db = c.env.DB;
  const now = Date.now();
  const post = await db
    .prepare(
      `SELECT p.*, COALESCE(NULLIF(u.username, ''), 'unknown') as author_name,
              u.avatar_key as author_avatar_key
       FROM posts p
       JOIN users u ON p.user_id = u.id
       WHERE p.id = ? AND p.status = '${STATUS_APPROVED}'
       AND (p.created_at >= ? OR p.category = '${CATEGORY_FOOD}')`,
    )
    .bind(c.req.param('id'), now - TTL_MS)
    .first<StoryRow>();

  if (!post) return c.json({ error: 'Not found' }, 404);

  if (post.category === CATEGORY_EVENTS || post.category === CATEGORY_FOOD) {
    c.header('Cache-Control', 'public, max-age=300');
  }
  return c.json(storyJson({ ...post, author_name: post.author_name || 'unknown', disliked: 0, watched: 0 }, c));
});
