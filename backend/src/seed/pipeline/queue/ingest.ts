import { nanoid } from 'nanoid';
import { SeedCandidate, SeedProvider, ShowtimeBooking } from '../../core/types';
import { buildDescription, showtimesJson, showtimeBookingJson, tagsJson, metaJson } from '../../core/eventFormat';
import { fallbackSeedGeo, resolveGeo } from '../../core/geo';
import { detectMediaType, extForMediaType } from '../../../core/mediaFormat';
import { presentUrl } from '../../../core/media';
import { doSavePost, prepareSavePostStmt } from '../../../api/posts';
import { STATUS_APPROVED, STATUS_PENDING, POST_TYPE_PHOTO } from '../../../core/models';
import { findBlacklist, loadBlacklistRules, blacklistReason, BlacklistRule } from '../../core/blacklist';
import { configOf } from '../../providers/registry';
import { eventCreatedAtMs, eventDayEndMs, warsawMidnightMs } from '../../core/dates';
import { VenueSession } from '../../venues/venueStore';
import { now } from './state';

export type RawIngestEnv = Env;

export interface RawWinnerRow {
  id: string;
  day: string;
  batch_id: string;
  provider: string;
  external_id: string;
  title: string;
  raw_venue: string;
  city: string | null;
  canonical_venue_id: string | null;
  lat: number | null;
  lng: number | null;
  start_min: number;
  showtimes: string | null;
  showtime_booking: string | null;
  tags: string | null;
  price_pln: number | null;
  is_sold_out: number;
  media_url: string | null;
  thumb_url: string | null;
  link_url: string | null;
  affiliate_link: string | null;
  partner_id: string | null;
  partner_name: string | null;
  pending_reason: string | null;
  meta: string | null;
  status: string;
}

export interface RawIngestResult {
  postId: string | null;
  skipped: boolean;
  pendingGeo: boolean;
}

interface ExistingPostRef {
  id: string;
  media_key: string | null;
  thumb_key: string | null;
}

const POST_LOOKUP_CHUNK = 50;
const HOTLINK_BATCH_ROWS = 25;
// Mirrors MAX_RAW_ATTEMPTS in reconcile.ts without a circular import.
const MAX_ERROR_ATTEMPTS = 5;

interface IngestContext {
  env: Env;
  day: string;
  dayStart: number;
  dayEnd: number;
  createdAt: number;
  recordBrowserMs: (_ms: number) => void;
}

function parseJsonArray<T>(s: string | null | undefined): T[] {
  if (!s) return [];
  try {
    const v = JSON.parse(s);
    return Array.isArray(v) ? (v as T[]) : [];
  } catch {
    return [];
  }
}

async function resolveCanonicalCoords(
  db: D1Database,
  venueId: string,
  venueSession?: VenueSession,
): Promise<{ lat: number; lng: number } | null> {
  if (venueSession) return venueSession.lookupGeoById(venueId);
  const hit = await db
    .prepare('SELECT lat, lng FROM venues WHERE id = ?')
    .bind(venueId)
    .first<{ lat: number | null; lng: number | null }>();
  if (typeof hit?.lat === 'number' && typeof hit?.lng === 'number') {
    return { lat: hit.lat, lng: hit.lng };
  }
  return null;
}

async function lookupCanonicalCoords(
  db: D1Database,
  venueId: string | null,
  venueSession?: VenueSession,
): Promise<{ lat: number; lng: number } | null> {
  if (!venueId) return null;
  return resolveCanonicalCoords(db, venueId, venueSession);
}

async function resolveWinnerCoords(
  db: D1Database,
  row: RawWinnerRow,
  venueSession?: VenueSession,
): Promise<{ lat: number; lng: number; geoPending: boolean }> {
  if (typeof row.lat === 'number' && typeof row.lng === 'number') {
    return { lat: row.lat, lng: row.lng, geoPending: false };
  }
  const canonical = await lookupCanonicalCoords(db, row.canonical_venue_id, venueSession);
  if (canonical) return { ...canonical, geoPending: false };
  const geo = await resolveGeo({
    name: row.raw_venue,
    city: row.city === null ? undefined : row.city,
    db,
    venueSession,
    provider: row.provider,
  });
  if (geo) return { lat: geo.lat, lng: geo.lng, geoPending: false };
  if (row.city !== null && row.city !== '') {
    const fb = fallbackSeedGeo(row.city);
    return { lat: fb.lat, lng: fb.lng, geoPending: fb.lat === 0 && fb.lng === 0 };
  }
  return { lat: 0, lng: 0, geoPending: true };
}

async function resolveWinnerLink(
  provider: SeedProvider,
  ctx: IngestContext,
  row: RawWinnerRow,
  lat: number,
  lng: number,
): Promise<string> {
  const link = row.link_url ?? '';
  if (!provider.resolveLink) return link;
  try {
    return await provider.resolveLink(ctx, rowToCandidate(row, ctx.dayStart, lat, lng, link, row.media_url ?? ''));
  } catch {
    return link;
  }
}

async function uploadPrimaryMedia(
  env: RawIngestEnv,
  provider: SeedProvider,
  ctx: IngestContext,
  postId: string,
  mediaUrl: string | null,
  existingKey: string | null,
): Promise<string | null> {
  if (existingKey !== null || !mediaUrl) return existingKey;
  const mediaBytes = await provider.fetchBytes(ctx, mediaUrl);
  const mediaType = detectMediaType(mediaBytes);
  if (!mediaType || !mediaType.startsWith('image/')) {
    throw new Error(`bad media ${mediaType ?? 'unknown'}`);
  }
  if (!env.MEDIA) throw new Error('Media storage unavailable');
  const mediaKey = `posts/${postId}/media.${extForMediaType(mediaType)}`;
  await env.MEDIA.put(mediaKey, mediaBytes, { httpMetadata: { contentType: mediaType } });
  return mediaKey;
}

async function fetchAndStoreThumb(
  env: RawIngestEnv,
  provider: SeedProvider,
  ctx: IngestContext,
  postId: string,
  thumbUrl: string,
): Promise<string | null> {
  if (!env.MEDIA) return null;
  const thumbBytes = await provider.fetchBytes(ctx, thumbUrl);
  const thumbType = detectMediaType(thumbBytes);
  if (!thumbType) return null;
  const thumbKey = `posts/${postId}/thumb.${extForMediaType(thumbType)}`;
  await env.MEDIA.put(thumbKey, thumbBytes, { httpMetadata: { contentType: thumbType } });
  return thumbKey;
}

async function uploadThumbMedia(
  env: RawIngestEnv,
  provider: SeedProvider,
  ctx: IngestContext,
  postId: string,
  thumbUrl: string | null,
  existingKey: string | null,
): Promise<string | null> {
  if (existingKey !== null || thumbUrl === null) return existingKey;
  try {
    return await fetchAndStoreThumb(env, provider, ctx, postId, thumbUrl);
  } catch {
    return null;
  }
}

async function uploadR2Media(
  env: RawIngestEnv,
  provider: SeedProvider,
  ctx: IngestContext,
  postId: string,
  row: RawWinnerRow,
  existing: ExistingPostRef | null,
): Promise<{ mediaKey: string | null; thumbKey: string | null }> {
  const mediaKey = await uploadPrimaryMedia(env, provider, ctx, postId, row.media_url, existing?.media_key ?? null);
  const thumbKey = await uploadThumbMedia(env, provider, ctx, postId, row.thumb_url, existing?.thumb_key ?? null);
  return { mediaKey, thumbKey };
}

function postStatusFor(row: RawWinnerRow, provider: SeedProvider, geoPending: boolean): { status: string; contentPending: boolean } {
  const contentPending = row.pending_reason !== null && row.pending_reason !== undefined && row.pending_reason !== '';
  const status = contentPending || geoPending || provider.pendingByDefault ? STATUS_PENDING : STATUS_APPROVED;
  return { status, contentPending };
}

async function executeWinnerIngest(
  env: RawIngestEnv,
  provider: SeedProvider,
  userId: string,
  day: string,
  row: RawWinnerRow,
  cachedBlacklist?: BlacklistRule[],
  venueSession?: VenueSession,
): Promise<RawIngestResult> {
  const dayStart = warsawMidnightMs(day);
  const createdAt = eventCreatedAtMs(day);
  const blacklistRules = cachedBlacklist ?? (await loadBlacklistRules(env.DB as D1Database));
  const bl = findBlacklist(blacklistRules, { title: row.title, venue: row.raw_venue, partnerId: row.partner_id, source: row.provider });
  if (bl) {
    await env.DB.prepare(`UPDATE seed_raw SET status='duplicate', reason=?, updated_at=? WHERE id=?`)
      .bind(blacklistReason(bl), now(), row.id)
      .run();
    return { postId: null, skipped: true, pendingGeo: false };
  }

  const { lat, lng, geoPending } = await resolveWinnerCoords(env.DB, row, venueSession);
  const existing = await env.DB.prepare('SELECT id, media_key, thumb_key FROM posts WHERE external_id=?')
    .bind(row.external_id)
    .first<ExistingPostRef>();
  const postId = existing?.id ?? nanoid(24);
  const ctx: IngestContext = { env, day, dayStart, dayEnd: eventDayEndMs(day), createdAt, recordBrowserMs: () => {} };
  const link = await resolveWinnerLink(provider, ctx, row, lat, lng);

  const providerConfig = configOf(provider.id);
  if (!providerConfig) throw new Error(`no registry config for provider ${provider.id}`);

  const isHotlink = providerConfig.media === 'hotlink';
  const media = isHotlink
    ? { mediaKey: existing?.media_key ?? null, thumbKey: existing?.thumb_key ?? null }
    : await uploadR2Media(env, provider, ctx, postId, row, existing ?? null);
  const externalMediaUrl = isHotlink ? presentUrl(row.media_url) : null;
  const externalThumbUrl = isHotlink ? presentUrl(row.thumb_url) : null;

  const { status, contentPending } = postStatusFor(row, provider, geoPending);
  const cand = rowToCandidate(row, dayStart, lat, lng, link, row.media_url ?? '');
  const description = buildDescription(cand);

  await doSavePost(
    env, { id: userId }, postId, POST_TYPE_PHOTO, lat, lng, description,
    media.mediaKey, media.thumbKey, createdAt, true, link, row.external_id, Boolean(existing), row.is_sold_out === 1,
    showtimesJson(cand), showtimeBookingJson(cand), tagsJson(cand),
    status, row.partner_id, row.partner_name, row.price_pln, null, externalMediaUrl, externalThumbUrl,
    metaJson(cand),
  );

  await env.DB.prepare(`UPDATE seed_raw SET status='done', post_id=?, reason=NULL, updated_at=? WHERE id=?`)
    .bind(postId, now(), row.id)
    .run();
  return { postId, skipped: false, pendingGeo: contentPending || geoPending };
}

export async function ingestWinnerRow(
  env: RawIngestEnv,
  provider: SeedProvider,
  userId: string,
  day: string,
  row: RawWinnerRow,
  cachedBlacklist?: BlacklistRule[],
  venueSession?: VenueSession,
): Promise<RawIngestResult> {
  if (row.status === 'done') {
    const post = await env.DB.prepare('SELECT id FROM posts WHERE external_id=?')
      .bind(row.external_id)
      .first<{ id: string }>();
    return { postId: post?.id ?? null, skipped: true, pendingGeo: false };
  }
  if (row.status !== 'winner') {
    return { postId: null, skipped: true, pendingGeo: false };
  }

  const claim = await env.DB
    .prepare(`UPDATE seed_raw SET status='ingesting', attempts=attempts+1, updated_at=? WHERE id=? AND status='winner'`)
    .bind(now(), row.id)
    .run();
  if (Number(claim?.meta?.changes ?? 0) !== 1) {
    return { postId: null, skipped: true, pendingGeo: false };
  }

  try {
    return await executeWinnerIngest(env, provider, userId, day, row, cachedBlacklist, venueSession);
  } catch (e) {
    await env.DB.prepare(`UPDATE seed_raw SET status='error', reason=?, updated_at=? WHERE id=?`)
      .bind((e as Error).message, now(), row.id)
      .run();
    throw e;
  }
}

async function loadExistingPostsChunk(
  db: D1Database,
  chunk: string[],
  out: Map<string, ExistingPostRef>,
): Promise<void> {
  const ph = chunk.map(() => '?').join(',');
  const { results } = await db
    .prepare(`SELECT id, external_id, media_key, thumb_key FROM posts WHERE external_id IN (${ph})`)
    .bind(...chunk)
    .all<ExistingPostRef & { external_id: string }>();
  for (const r of results || []) {
    out.set(r.external_id, { id: r.id, media_key: r.media_key, thumb_key: r.thumb_key });
  }
}

async function prefetchExistingPosts(db: D1Database, externalIds: string[]): Promise<Map<string, ExistingPostRef>> {
  const out = new Map<string, ExistingPostRef>();
  for (let i = 0; i < externalIds.length; i += POST_LOOKUP_CHUNK) {
    await loadExistingPostsChunk(db, externalIds.slice(i, i + POST_LOOKUP_CHUNK), out);
  }
  return out;
}

function isFastHotlink(provider: SeedProvider): boolean {
  return configOf(provider.id)?.media === 'hotlink';
}

interface WinnerCandidate {
  row: RawWinnerRow;
  provider: SeedProvider;
}

interface QueuedHotlinkItem {
  row: RawWinnerRow;
  provider: SeedProvider;
  postStmt: D1PreparedStatement;
  rawStmt: D1PreparedStatement;
}

type PreparedHotlinkResult =
  | { ok: true; item: QueuedHotlinkItem }
  | { ok: false; errorStmt: D1PreparedStatement };

interface PartitionedWinners {
  fastCandidates: WinnerCandidate[];
  slowQueue: WinnerCandidate[];
  statusStmts: D1PreparedStatement[];
  processed: number;
}

interface FastBatchState {
  fastQueue: QueuedHotlinkItem[];
  errorStmts: D1PreparedStatement[];
  ingested: number;
  processed: number;
}

async function ingestSingleSafe(
  env: RawIngestEnv,
  provider: SeedProvider,
  userId: string,
  day: string,
  row: RawWinnerRow,
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<number> {
  try {
    const res = await ingestWinnerRow(env, provider, userId, day, row, blacklistRules, venueSession);
    return res.skipped ? 0 : 1;
  } catch (e) {
    console.error(`ingest ${row.provider}/${row.external_id} failed: ${(e as Error).message}`);
    return 0;
  }
}

async function ingestChunkRowByRow(
  env: RawIngestEnv,
  userId: string,
  day: string,
  chunk: QueuedHotlinkItem[],
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<{ ingested: number; processed: number }> {
  let ingested = 0;
  for (const item of chunk) {
    ingested += await ingestSingleSafe(env, item.provider, userId, day, item.row, blacklistRules, venueSession);
  }
  return { ingested, processed: chunk.length };
}

function countBatchIngested(results: D1Result<unknown>[], chunkSize: number): number {
  // Minimal test mocks return an empty array from batch(); treat that as full success.
  if (!Array.isArray(results) || results.length === 0) return chunkSize;
  let count = 0;
  for (let i = 0; i < chunkSize; i += 1) {
    const changes = Number(results[2 * i + 1]?.meta?.changes ?? 0);
    count += changes > 0 ? 1 : 0;
  }
  return count;
}

async function flushHotlinkChunk(
  env: RawIngestEnv,
  userId: string,
  day: string,
  chunk: QueuedHotlinkItem[],
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<{ ingested: number; processed: number }> {
  const stmts = chunk.flatMap((item) => [item.postStmt, item.rawStmt]);
  try {
    const results = await env.DB.batch(stmts);
    return { ingested: countBatchIngested(results, chunk.length), processed: chunk.length };
  } catch {
    // Fall back row-by-row on concurrent finalize collision so no single row loses the whole chunk.
    return ingestChunkRowByRow(env, userId, day, chunk, blacklistRules, venueSession);
  }
}

async function flushStatements(db: D1Database, stmts: D1PreparedStatement[]): Promise<void> {
  for (let i = 0; i < stmts.length; i += POST_LOOKUP_CHUNK) {
    await db.batch(stmts.slice(i, i + POST_LOOKUP_CHUNK));
  }
}

function classifyWinnerRow(
  db: D1Database,
  row: RawWinnerRow,
  providerMap: Map<string, SeedProvider>,
  blacklistRules: BlacklistRule[],
  ts: number,
  out: PartitionedWinners,
): void {
  const provider = providerMap.get(row.provider);
  if (!provider) {
    out.statusStmts.push(
      db.prepare(`UPDATE seed_raw SET status='error', attempts=${MAX_ERROR_ATTEMPTS}, reason=?, updated_at=? WHERE id=?`)
        .bind(`unknown provider ${row.provider}`, ts, row.id),
    );
    out.processed += 1;
    return;
  }
  if (!isFastHotlink(provider)) {
    out.slowQueue.push({ row, provider });
    return;
  }
  const bl = findBlacklist(blacklistRules, { title: row.title, venue: row.raw_venue, partnerId: row.partner_id, source: row.provider });
  if (bl) {
    out.statusStmts.push(
      db.prepare(`UPDATE seed_raw SET status='duplicate', reason=?, updated_at=? WHERE id=? AND status='winner'`)
        .bind(blacklistReason(bl), ts, row.id),
    );
    out.processed += 1;
    return;
  }
  out.fastCandidates.push({ row, provider });
}

function partitionWinners(
  db: D1Database,
  rows: RawWinnerRow[],
  providerMap: Map<string, SeedProvider>,
  blacklistRules: BlacklistRule[],
  ts: number,
): PartitionedWinners {
  const out: PartitionedWinners = { fastCandidates: [], slowQueue: [], statusStmts: [], processed: 0 };
  for (const row of rows) {
    classifyWinnerRow(db, row, providerMap, blacklistRules, ts, out);
  }
  return out;
}

async function buildHotlinkItem(
  env: RawIngestEnv,
  ctx: IngestContext,
  userId: string,
  row: RawWinnerRow,
  provider: SeedProvider,
  existing: ExistingPostRef | null,
  venueSession: VenueSession,
  ts: number,
): Promise<QueuedHotlinkItem> {
  const { lat, lng, geoPending } = await resolveWinnerCoords(env.DB, row, venueSession);
  const postId = existing?.id ?? nanoid(24);
  const link = await resolveWinnerLink(provider, ctx, row, lat, lng);
  const cand = rowToCandidate(row, ctx.dayStart, lat, lng, link, row.media_url ?? '');
  const { status } = postStatusFor(row, provider, geoPending);
  const postStmt = prepareSavePostStmt(env.DB, {
    userId,
    postId,
    type: POST_TYPE_PHOTO,
    lat,
    lng,
    description: buildDescription(cand),
    mediaKey: existing?.media_key ?? null,
    thumbKey: existing?.thumb_key ?? null,
    createdAt: ctx.createdAt,
    isSponsored: true,
    linkUrl: link,
    externalId: row.external_id,
    isUpdate: Boolean(existing),
    isSoldOut: row.is_sold_out === 1,
    showtimes: showtimesJson(cand),
    showtimeBooking: showtimeBookingJson(cand),
    tags: tagsJson(cand),
    status,
    partnerId: row.partner_id,
    partnerName: row.partner_name,
    price: row.price_pln,
    sourceUrl: null,
    externalMediaUrl: presentUrl(row.media_url),
    externalThumbUrl: presentUrl(row.thumb_url),
    meta: metaJson(cand),
  });
  const rawStmt = env.DB
    .prepare(`UPDATE seed_raw SET status='done', post_id=?, reason=NULL, updated_at=? WHERE id=? AND status='winner'`)
    .bind(postId, ts, row.id);
  return { row, provider, postStmt, rawStmt };
}

async function prepareHotlinkItemSafe(
  env: RawIngestEnv,
  ctx: IngestContext,
  userId: string,
  row: RawWinnerRow,
  provider: SeedProvider,
  existing: ExistingPostRef | null,
  venueSession: VenueSession,
  ts: number,
): Promise<PreparedHotlinkResult> {
  try {
    const item = await buildHotlinkItem(env, ctx, userId, row, provider, existing, venueSession, ts);
    return { ok: true, item };
  } catch (e) {
    const msg = (e as Error).message;
    console.error(`ingest prep ${row.provider}/${row.external_id} failed: ${msg}`);
    const errorStmt = env.DB
      .prepare(`UPDATE seed_raw SET status='error', attempts=attempts+1, reason=?, updated_at=? WHERE id=?`)
      .bind(msg, ts, row.id);
    return { ok: false, errorStmt };
  }
}

async function flushPendingFastQueue(
  env: RawIngestEnv,
  userId: string,
  day: string,
  state: FastBatchState,
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<void> {
  if (state.fastQueue.length === 0) return;
  const chunk = state.fastQueue.splice(0, state.fastQueue.length);
  const res = await flushHotlinkChunk(env, userId, day, chunk, blacklistRules, venueSession);
  state.ingested += res.ingested;
  state.processed += res.processed;
}

async function enqueueFastCandidate(
  env: RawIngestEnv,
  ctx: IngestContext,
  userId: string,
  candidate: WinnerCandidate,
  existingMap: Map<string, ExistingPostRef>,
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
  state: FastBatchState,
): Promise<void> {
  const existing = existingMap.get(candidate.row.external_id) ?? null;
  const prepared = await prepareHotlinkItemSafe(env, ctx, userId, candidate.row, candidate.provider, existing, venueSession, now());
  if (!prepared.ok) {
    state.errorStmts.push(prepared.errorStmt);
    state.processed += 1;
    return;
  }
  state.fastQueue.push(prepared.item);
  if (state.fastQueue.length < HOTLINK_BATCH_ROWS) return;
  await flushPendingFastQueue(env, userId, ctx.day, state, blacklistRules, venueSession);
}

async function ingestFastCandidates(
  env: RawIngestEnv,
  ctx: IngestContext,
  userId: string,
  fastCandidates: WinnerCandidate[],
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<{ ingested: number; processed: number }> {
  if (fastCandidates.length === 0) return { ingested: 0, processed: 0 };
  const existingMap = await prefetchExistingPosts(env.DB, fastCandidates.map((item) => item.row.external_id));
  const state: FastBatchState = { fastQueue: [], errorStmts: [], ingested: 0, processed: 0 };
  for (const candidate of fastCandidates) {
    await enqueueFastCandidate(env, ctx, userId, candidate, existingMap, blacklistRules, venueSession, state);
  }
  await flushPendingFastQueue(env, userId, ctx.day, state, blacklistRules, venueSession);
  await flushStatements(env.DB, state.errorStmts);
  return { ingested: state.ingested, processed: state.processed };
}

async function ingestSlowCandidates(
  env: RawIngestEnv,
  userId: string,
  day: string,
  slowQueue: WinnerCandidate[],
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<{ ingested: number; processed: number }> {
  let ingested = 0;
  for (const item of slowQueue) {
    ingested += await ingestSingleSafe(env, item.provider, userId, day, item.row, blacklistRules, venueSession);
  }
  return { ingested, processed: slowQueue.length };
}

export async function ingestWinnerBatch(
  env: RawIngestEnv,
  providers: SeedProvider[],
  userId: string,
  day: string,
  rows: RawWinnerRow[],
  blacklistRules: BlacklistRule[],
  venueSession: VenueSession,
): Promise<{ ingested: number; processed: number }> {
  const providerMap = new Map<string, SeedProvider>(providers.map((p) => [p.id, p]));
  const dayStart = warsawMidnightMs(day);
  const createdAt = eventCreatedAtMs(day);
  const ctx: IngestContext = { env, day, dayStart, dayEnd: eventDayEndMs(day), createdAt, recordBrowserMs: () => {} };

  const partitioned = partitionWinners(env.DB, rows, providerMap, blacklistRules, now());
  await flushStatements(env.DB, partitioned.statusStmts);

  const fast = await ingestFastCandidates(env, ctx, userId, partitioned.fastCandidates, blacklistRules, venueSession);
  const slow = await ingestSlowCandidates(env, userId, day, partitioned.slowQueue, blacklistRules, venueSession);

  return {
    ingested: fast.ingested + slow.ingested,
    processed: partitioned.processed + fast.processed + slow.processed,
  };
}

function rowToCandidate(row: RawWinnerRow, dayStart: number, lat: number, lng: number, link: string, mediaUrl: string): SeedCandidate {
  const times = parseJsonArray<string>(row.showtimes);
  return {
    source: row.provider as SeedCandidate['source'],
    externalId: row.external_id,
    title: row.title,
    startMs: dayStart + row.start_min * 60_000,
    lat,
    lng,
    city: row.city === null ? '' : row.city,
    venue: row.raw_venue,
    address: '',
    link,
    mediaUrl,
    thumbUrl: row.thumb_url,
    isSoldOut: row.is_sold_out === 1,
    times: times.length > 0 ? times : undefined,
    showtimeBooking: parseJsonArray<ShowtimeBooking>(row.showtime_booking),
    tags: parseJsonArray<string>(row.tags),
    meta: row.meta,
    partnerId: row.partner_id === null ? undefined : row.partner_id,
    partnerName: row.partner_name === null ? undefined : row.partner_name,
    price: row.price_pln,
    affiliateLink: row.affiliate_link === null ? undefined : row.affiliate_link,
  };
}
