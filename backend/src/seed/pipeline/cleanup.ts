import { CONFIG } from '../../config/index';
import { RunType } from '../core/types';
import { todayWarsaw, addDaysWarsaw } from '../core/dates';

const SEED_RETENTION_DAYS = CONFIG.seed.window.refillAhead + 6;
const SEED_RETENTION_MS = SEED_RETENTION_DAYS * CONFIG.time.dayMs;
const DEFAULT_BATCH_SIZE = 2000;
const DEFAULT_MAX_BATCHES = 10;
export const POST_DELETE_CHUNK = 90;
const VIATOR_DELETE_CHUNK = 50;
const MANIFEST_KEY_RE = /seed\/kupbilecik\/(\d{4}-\d{2}-\d{2})\.json$/;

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
  maxBatches = DEFAULT_MAX_BATCHES,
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

export async function pruneSeedManifests(env: Env, keepDays = 10): Promise<number> {
  const cutoff = new Date(Date.now() - keepDays * CONFIG.time.dayMs).toISOString().slice(0, 10);
  let cursor: string | undefined;
  let removed = 0;
  do {
    const page = await env.MEDIA.list({ prefix: 'seed/kupbilecik/', cursor });
    removed += await pruneManifestPage(env.MEDIA, page.objects, cutoff);
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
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

export async function pruneExpiredPosts(db: D1Database, keepPastDays = 7, limit = 5000): Promise<number> {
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

export async function pruneViatorCache(db: D1Database, keepPastDays = 3, limit = 500): Promise<number> {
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
