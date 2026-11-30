import { CONFIG } from '../../config/index';
import { RunType } from '../core/types';
import { todayWarsaw, addDaysWarsaw } from '../core/dates';

const SEED_RETENTION_DAYS = CONFIG.seed.window.refillAhead + 6;
const SEED_RETENTION_MS = SEED_RETENTION_DAYS * CONFIG.time.dayMs;
const TELEMETRY_LONG_RETENTION_MS = 90 * CONFIG.time.dayMs;
const TELEMETRY_SHORT_RETENTION_MS = 30 * CONFIG.time.dayMs;
const VENUE_STUB_RETENTION_MS = 60 * CONFIG.time.dayMs;
const TRAVEL_EVENTS_RETENTION_MS = 7 * CONFIG.time.dayMs;
const DIGEST_INCOMPLETE_RETENTION_DAYS = 30;
const DEFAULT_BATCH_SIZE = 1000;
const DEFAULT_MAX_BATCHES = 5;
export const POST_DELETE_CHUNK = 90;
const CONTENT_DOC_DELETE_CHUNK = 90;
const VIATOR_DELETE_CHUNK = 50;
const MANIFEST_KEY_RE = /seed\/kupbilecik\/(\d{4}-\d{2}-\d{2})\.json$/;
const POLISH_MONTHS = [
  'styczen', 'luty', 'marzec', 'kwiecien', 'maj', 'czerwiec',
  'lipiec', 'sierpien', 'wrzesien', 'pazdziernik', 'listopad', 'grudzien',
];

export interface BatchDeleteResult {
  deleted: number;
  hasMore: boolean;
}

export interface PruneResult {
  removedUnits: number;
  removedRaw: number;
  removedBatches: number;
  removedRuns: number;
  hasMore: boolean;
  runType: RunType;
}

function combineResults(results: BatchDeleteResult[]): BatchDeleteResult {
  return {
    deleted: results.reduce((sum, item) => sum + item.deleted, 0),
    hasMore: results.some((item) => item.hasMore),
  };
}

async function runDeleteBatch(
  db: D1Database,
  sql: string,
  binds: unknown[],
  batchSize: number,
): Promise<number> {
  const res = await db.prepare(sql).bind(...binds, batchSize).run();
  return Number(res.meta?.changes ?? 0);
}

export async function deleteInBatchesResult(
  db: D1Database,
  sql: string,
  binds: unknown[],
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = DEFAULT_MAX_BATCHES,
): Promise<BatchDeleteResult> {
  if (batchSize <= 0 || maxBatches <= 0) return { deleted: 0, hasMore: false };
  let deleted = 0;
  let remaining = maxBatches;
  let lastChanges = batchSize;
  while (remaining > 0 && lastChanges >= batchSize) {
    lastChanges = await runDeleteBatch(db, sql, binds, batchSize);
    deleted += lastChanges;
    remaining -= 1;
  }
  return { deleted, hasMore: remaining === 0 && lastChanges >= batchSize };
}

export async function deleteInBatches(
  db: D1Database,
  sql: string,
  binds: unknown[],
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = DEFAULT_MAX_BATCHES,
): Promise<number> {
  const { deleted } = await deleteInBatchesResult(db, sql, binds, batchSize, maxBatches);
  return deleted;
}

export async function pruneSeedData(
  env: Env,
  runType: RunType = 'cron',
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = 2,
): Promise<PruneResult> {
  const cutoff = Date.now() - SEED_RETENTION_MS;
  const today = todayWarsaw();
  const cutoffDay = addDaysWarsaw(today, -SEED_RETENTION_DAYS);
  const windowEnd = addDaysWarsaw(today, CONFIG.seed.window.refillAhead + 1);

  const oldRaw = await deleteInBatchesResult(
    env.DB,
    'DELETE FROM seed_raw WHERE id IN (SELECT id FROM seed_raw WHERE created_at < ? LIMIT ?)',
    [cutoff],
    batchSize,
    maxBatches,
  );
  const pastDayRaw = await deleteInBatchesResult(
    env.DB,
    'DELETE FROM seed_raw WHERE id IN (SELECT id FROM seed_raw WHERE day < ? LIMIT ?)',
    [cutoffDay],
    batchSize,
    maxBatches,
  );
  const futureRaw = await deleteInBatchesResult(
    env.DB,
    'DELETE FROM seed_raw WHERE id IN (SELECT id FROM seed_raw WHERE day > ? LIMIT ?)',
    [windowEnd],
    batchSize,
    maxBatches,
  );
  const reconFail = await deleteInBatchesResult(
    env.DB,
    'DELETE FROM reconciliation_failures WHERE id IN (SELECT id FROM reconciliation_failures WHERE created_at < ? LIMIT ?)',
    [cutoff],
    batchSize,
    maxBatches,
  );

  // Skip units still referenced by seed_raw to preserve the unit_id foreign key.
  const units = await deleteInBatchesResult(
    env.DB,
    `DELETE FROM seed_units
      WHERE id IN (
        SELECT su.id FROM seed_units su
        WHERE su.updated_at < ?
          AND su.status IN ('done','failed')
          AND NOT EXISTS (SELECT 1 FROM seed_raw r WHERE r.unit_id = su.id)
        LIMIT ?
      )`,
    [cutoff],
    batchSize,
    maxBatches,
  );

  await env.DB
    .prepare('DELETE FROM seed_days WHERE updated_at < ? AND reconciling = 0')
    .bind(cutoff)
    .run();

  const batches = await deleteInBatchesResult(
    env.DB,
    `DELETE FROM seed_batches
      WHERE id IN (
        SELECT sb.id FROM seed_batches sb
        WHERE sb.created_at < ?
          AND NOT EXISTS (SELECT 1 FROM seed_units u WHERE u.batch_id = sb.id)
          AND NOT EXISTS (SELECT 1 FROM seed_raw r WHERE r.batch_id = sb.id)
          AND NOT EXISTS (SELECT 1 FROM reconciliation_failures f WHERE f.batch_id = sb.id)
        LIMIT ?
      )`,
    [cutoff],
    batchSize,
    maxBatches,
  );

  const runs = await deleteInBatchesResult(
    env.DB,
    'DELETE FROM seed_runs WHERE id IN (SELECT id FROM seed_runs WHERE created_at < ? LIMIT ?)',
    [cutoff],
    batchSize,
    maxBatches,
  );

  const hasMore =
    oldRaw.hasMore ||
    pastDayRaw.hasMore ||
    futureRaw.hasMore ||
    reconFail.hasMore ||
    units.hasMore ||
    batches.hasMore ||
    runs.hasMore;

  const result: PruneResult = {
    removedUnits: units.deleted,
    removedRaw: oldRaw.deleted + pastDayRaw.deleted + futureRaw.deleted + reconFail.deleted,
    removedBatches: batches.deleted,
    removedRuns: runs.deleted,
    hasMore,
    runType,
  };
  console.log(`seed cleanup ${runType}: ${JSON.stringify(result)}`);
  return result;
}

function isExpiredManifestKey(key: string, cutoff: string): boolean {
  const match = MANIFEST_KEY_RE.exec(key);
  return match !== null && match[1] < cutoff;
}

async function pruneManifestPage(media: R2Bucket, objects: R2Object[], cutoff: string): Promise<number> {
  const keys = objects.map((obj) => obj.key).filter((key) => isExpiredManifestKey(key, cutoff));
  if (keys.length === 0) return 0;
  await media.delete(keys);
  return keys.length;
}

async function drainManifestPages(media: R2Bucket, cutoff: string): Promise<number> {
  let cursor: string | undefined;
  let removed = 0;
  do {
    const page = await media.list({ prefix: 'seed/kupbilecik/', cursor });
    removed += await pruneManifestPage(media, page.objects, cutoff);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return removed;
}

export async function pruneSeedManifests(env: Env, keepDays = 10): Promise<number> {
  if (!env.MEDIA) return 0;
  const cutoff = new Date(Date.now() - keepDays * CONFIG.time.dayMs).toISOString().slice(0, 10);
  const removed = await drainManifestPages(env.MEDIA, cutoff).catch(() => 0);
  if (removed) console.log(`seed manifests pruned: ${removed} (kept last ${keepDays} days)`);
  return removed;
}

export async function pruneStayCacheResult(
  db: D1Database,
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = DEFAULT_MAX_BATCHES,
): Promise<BatchDeleteResult> {
  return deleteInBatchesResult(
    db,
    'DELETE FROM stay_cache WHERE cache_key IN (SELECT cache_key FROM stay_cache WHERE expires_at < ? LIMIT ?)',
    [Date.now()],
    batchSize,
    maxBatches,
  );
}

export async function pruneStayCache(
  db: D1Database,
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = DEFAULT_MAX_BATCHES,
): Promise<number> {
  const { deleted } = await pruneStayCacheResult(db, batchSize, maxBatches);
  return deleted;
}

async function deletePostChunk(db: D1Database, chunk: string[]): Promise<void> {
  const ph = chunk.map(() => '?').join(',');
  await db.batch([
    db.prepare(`DELETE FROM views WHERE post_id IN (${ph})`).bind(...chunk),
    db.prepare(`DELETE FROM likes WHERE post_id IN (${ph})`).bind(...chunk),
    db.prepare(`DELETE FROM dislikes WHERE post_id IN (${ph})`).bind(...chunk),
    db.prepare(`DELETE FROM shares WHERE post_id IN (${ph})`).bind(...chunk),
    db.prepare(`DELETE FROM reports WHERE post_id IN (${ph})`).bind(...chunk),
    db.prepare(`DELETE FROM posts WHERE id IN (${ph})`).bind(...chunk),
  ]);
}

export async function pruneExpiredPosts(db: D1Database, keepPastDays = 7, limit = 900): Promise<number> {
  const cutoffDate = addDaysWarsaw(todayWarsaw(), -keepPastDays);
  const rows = await db
    .prepare(
      `SELECT id FROM posts
       WHERE event_date < ?
         AND geo_locked = 0 AND tags_locked = 0 AND time_locked = 0 AND sold_out_locked = 0
       LIMIT ?`,
    )
    .bind(cutoffDate, limit)
    .all<{ id: string }>();
  const ids = (rows.results || []).map((r) => r.id);
  if (ids.length === 0) return 0;
  for (let i = 0; i < ids.length; i += POST_DELETE_CHUNK) {
    await deletePostChunk(db, ids.slice(i, i + POST_DELETE_CHUNK));
  }
  return ids.length;
}

async function deleteViatorChunk(db: D1Database, chunk: string[]): Promise<void> {
  const ph = chunk.map(() => '?').join(',');
  await db.batch([
    db.prepare(`DELETE FROM viator_products WHERE cache_key IN (${ph})`).bind(...chunk),
    db.prepare(`DELETE FROM viator_city_cache WHERE cache_key IN (${ph})`).bind(...chunk),
  ]);
}

export async function pruneViatorCache(db: D1Database, keepPastDays = 3, limit = 100): Promise<number> {
  const cutoffDate = addDaysWarsaw(todayWarsaw(), -keepPastDays);
  const expired = await db
    .prepare('SELECT cache_key FROM viator_city_cache WHERE window_end < ? LIMIT ?')
    .bind(cutoffDate, limit)
    .all<{ cache_key: string }>();
  const keys = (expired.results || []).map((r) => r.cache_key);
  if (keys.length === 0) return 0;
  for (let i = 0; i < keys.length; i += VIATOR_DELETE_CHUNK) {
    await deleteViatorChunk(db, keys.slice(i, i + VIATOR_DELETE_CHUNK));
  }
  return keys.length;
}

export async function pruneStaleVenueStubs(
  db: D1Database,
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = 3,
  now = Date.now(),
): Promise<BatchDeleteResult> {
  return deleteInBatchesResult(
    db,
    `DELETE FROM venues
      WHERE id IN (
        SELECT id FROM venues
        WHERE lat IS NULL AND lng IS NULL AND hit_count = 0 AND last_seen < ?
        LIMIT ?
      )`,
    [now - VENUE_STUB_RETENTION_MS],
    batchSize,
    maxBatches,
  );
}

export async function pruneTelemetryData(
  db: D1Database,
  batchSize = DEFAULT_BATCH_SIZE,
  maxBatches = 3,
  includeVenueStubs = true,
  now = Date.now(),
): Promise<BatchDeleteResult> {
  const cutoff90d = now - TELEMETRY_LONG_RETENTION_MS;
  const cutoff30d = now - TELEMETRY_SHORT_RETENTION_MS;
  const digestCutoffDay = addDaysWarsaw(todayWarsaw(), -DIGEST_INCOMPLETE_RETENTION_DAYS);

  const clicks = await deleteInBatchesResult(
    db,
    'DELETE FROM click_events WHERE id IN (SELECT id FROM click_events WHERE created_at < ? LIMIT ?)',
    [cutoff90d],
    batchSize,
    maxBatches,
  );
  const auth = await deleteInBatchesResult(
    db,
    'DELETE FROM auth_events WHERE id IN (SELECT id FROM auth_events WHERE created_at < ? LIMIT ?)',
    [cutoff90d],
    batchSize,
    maxBatches,
  );
  const clientErrors = await deleteInBatchesResult(
    db,
    'DELETE FROM client_errors WHERE id IN (SELECT id FROM client_errors WHERE created_at < ? LIMIT ?)',
    [cutoff30d],
    batchSize,
    maxBatches,
  );
  const loginAttempts = await deleteInBatchesResult(
    db,
    'DELETE FROM admin_login_attempts WHERE rowid IN (SELECT rowid FROM admin_login_attempts WHERE attempted_at < ? LIMIT ?)',
    [cutoff30d],
    batchSize,
    maxBatches,
  );
  const digestIncomplete = await deleteInBatchesResult(
    db,
    'DELETE FROM seed_digest_incomplete WHERE day IN (SELECT day FROM seed_digest_incomplete WHERE day < ? LIMIT ?)',
    [digestCutoffDay],
    batchSize,
    maxBatches,
  );
  const venueStubs = includeVenueStubs
    ? await pruneStaleVenueStubs(db, batchSize, maxBatches, now)
    : { deleted: 0, hasMore: false };

  return combineResults([clicks, auth, clientErrors, loginAttempts, digestIncomplete, venueStubs]);
}

export function contentDocMonthKey(slug: string): string | null {
  const tail = slug.split('/').pop() ?? '';
  const match = /^([a-z]+)-(\d{4})$/.exec(tail);
  if (!match) return null;
  const monthIndex = POLISH_MONTHS.indexOf(match[1]);
  if (monthIndex < 0) return null;
  return `${match[2]}-${String(monthIndex + 1).padStart(2, '0')}`;
}

function isExpiredContentDocSlug(slug: string, currentMonth: string): boolean {
  const monthKey = contentDocMonthKey(slug);
  return monthKey !== null && monthKey < currentMonth;
}

async function deleteMediaKeysSafe(media: R2Bucket | undefined, keys: string[]): Promise<void> {
  if (!media || keys.length === 0) return;
  try {
    await media.delete(keys);
  } catch {
    return;
  }
}

async function deleteContentDocChunk(db: D1Database, slugs: string[], media?: R2Bucket): Promise<void> {
  const ph = slugs.map(() => '?').join(',');
  await db.prepare(`DELETE FROM content_docs WHERE slug IN (${ph})`).bind(...slugs).run();
  await deleteMediaKeysSafe(media, slugs.map((slug) => `plan/${slug}.html`));
}

export async function pruneExpiredContentDocs(
  db: D1Database,
  limit = 200,
  media?: R2Bucket,
  currentMonth = todayWarsaw().slice(0, 7),
): Promise<BatchDeleteResult> {
  if (limit <= 0) return { deleted: 0, hasMore: false };
  const rows = await db
    .prepare("SELECT slug FROM content_docs WHERE kind IN ('month', 'deal')")
    .all<{ slug: string }>();
  const expired = (rows.results || [])
    .map((r) => r.slug)
    .filter((slug) => isExpiredContentDocSlug(slug, currentMonth));
  const target = expired.slice(0, limit);
  if (target.length === 0) return { deleted: 0, hasMore: false };
  for (let i = 0; i < target.length; i += CONTENT_DOC_DELETE_CHUNK) {
    await deleteContentDocChunk(db, target.slice(i, i + CONTENT_DOC_DELETE_CHUNK), media);
  }
  return { deleted: target.length, hasMore: expired.length > target.length };
}

export async function pruneContentData(
  db: D1Database,
  batchSize = 500,
  maxBatches = 3,
  media?: R2Bucket,
  now = Date.now(),
): Promise<BatchDeleteResult> {
  const imageCache = await deleteInBatchesResult(
    db,
    'DELETE FROM image_cache WHERE cache_key IN (SELECT cache_key FROM image_cache WHERE expires_at < ? LIMIT ?)',
    [now],
    batchSize,
    maxBatches,
  );
  const travelEvents = await deleteInBatchesResult(
    db,
    'DELETE FROM travel_events WHERE rowid IN (SELECT rowid FROM travel_events WHERE start_ms < ? LIMIT ?)',
    [now - TRAVEL_EVENTS_RETENTION_MS],
    batchSize,
    maxBatches,
  );
  const docLimit = Math.min(batchSize, CONTENT_DOC_DELETE_CHUNK * 5);
  const contentDocs = await pruneExpiredContentDocs(db, docLimit, media);

  return combineResults([imageCache, travelEvents, contentDocs]);
}
