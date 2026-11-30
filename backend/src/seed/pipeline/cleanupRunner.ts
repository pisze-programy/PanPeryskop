import { captureException, isInitialized } from '@sentry/cloudflare';
import { pruneRedirectTokens } from '../../analytics/redirect';
import { pruneFlightCache, pruneFlightCacheResult } from '../../travel/flightsApi';
import {
  pruneContentData,
  pruneExpiredPosts,
  pruneSeedData,
  pruneSeedManifests,
  pruneStayCache,
  pruneStayCacheResult,
  pruneTelemetryData,
  pruneViatorCache,
} from './cleanup';

export type CleanupTaskName =
  | 'seed'
  | 'manifests'
  | 'flights'
  | 'stays'
  | 'redirects'
  | 'posts'
  | 'viator'
  | 'telemetry'
  | 'content';

export interface CleanupTaskReport {
  task: CleanupTaskName;
  deleted: number;
  ms: number;
  error?: string;
}

export interface CleanupCronReport {
  results: CleanupTaskReport[];
  totalDeleted: number;
  failed: string[];
}

export interface DrainTaskResult {
  task: CleanupTaskName;
  deleted: number;
  done: boolean;
}

interface TaskEntry {
  name: CleanupTaskName;
  run: () => Promise<number>;
}

const VALID_DRAIN_TASKS = new Set<CleanupTaskName>([
  'seed',
  'manifests',
  'flights',
  'stays',
  'redirects',
  'posts',
  'viator',
  'telemetry',
  'content',
]);

export function isCleanupTaskName(value: unknown): value is CleanupTaskName {
  return typeof value === 'string' && VALID_DRAIN_TASKS.has(value as CleanupTaskName);
}

function seedTotal(r: { removedUnits: number; removedRaw: number; removedBatches: number; removedRuns: number }): number {
  return r.removedUnits + r.removedRaw + r.removedBatches + r.removedRuns;
}

function captureCleanupError(task: CleanupTaskName, error: unknown): void {
  if (!isInitialized()) return;
  captureException(error, { tags: { area: 'cleanup', task } });
}

function buildErrorReport(task: CleanupTaskName, startedAt: number, error: unknown): CleanupTaskReport {
  const message = error instanceof Error ? error.message : String(error);
  captureCleanupError(task, error);
  const report: CleanupTaskReport = { task, deleted: 0, ms: Date.now() - startedAt, error: message };
  console.error(JSON.stringify({ event: 'cleanup_task_error', ...report }));
  return report;
}

async function runIsolatedTask(entry: TaskEntry): Promise<CleanupTaskReport> {
  const startedAt = Date.now();
  try {
    const deleted = await entry.run();
    const report: CleanupTaskReport = { task: entry.name, deleted, ms: Date.now() - startedAt };
    console.log(JSON.stringify({ event: 'cleanup_task', ...report }));
    return report;
  } catch (e) {
    return buildErrorReport(entry.name, startedAt, e);
  }
}

async function optimizeIfNeeded(db: D1Database, totalDeleted: number): Promise<void> {
  if (totalDeleted === 0) return;
  try {
    await db.prepare('PRAGMA optimize').run();
  } catch (e) {
    console.error(`cleanup optimize failed: ${(e as Error).message}`);
  }
}

export async function runCleanupCron(env: Env): Promise<CleanupCronReport> {
  const tasks: TaskEntry[] = [
    { name: 'seed', run: async () => seedTotal(await pruneSeedData(env, 'cron', 1000, 2)) },
    { name: 'manifests', run: () => pruneSeedManifests(env) },
    { name: 'flights', run: () => pruneFlightCache(env.DB, 1000, 5) },
    { name: 'stays', run: () => pruneStayCache(env.DB, 1000, 5) },
    { name: 'redirects', run: () => pruneRedirectTokens(env, Date.now(), 1000, 5) },
    { name: 'posts', run: () => pruneExpiredPosts(env.DB, 7, 900) },
    { name: 'viator', run: () => pruneViatorCache(env.DB, 3, 100) },
    { name: 'telemetry', run: async () => (await pruneTelemetryData(env.DB, 1000, 3)).deleted },
    { name: 'content', run: async () => (await pruneContentData(env.DB, 500, 3, env.MEDIA)).deleted },
  ];

  const results: CleanupTaskReport[] = [];
  for (const task of tasks) {
    results.push(await runIsolatedTask(task));
  }

  const totalDeleted = results.reduce((sum, r) => sum + r.deleted, 0);
  await optimizeIfNeeded(env.DB, totalDeleted);

  const failed = results.filter((r) => r.error !== undefined).map((r) => `${r.task}: ${r.error}`);
  const summary: CleanupCronReport = { results, totalDeleted, failed };
  console.log(JSON.stringify({ event: 'cleanup_cron_done', totalDeleted, failedCount: failed.length }));
  if (failed.length > 0) {
    throw new Error(`cleanup cron failed (${failed.length}): ${failed.join('; ')}`);
  }
  return summary;
}

function clampInt(value: number | undefined, fallback: number, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

// Per-task caps keep every /admin/cleanup/drain call under Free's 50 D1 query and 10 ms CPU limits.
export async function drainCleanupTask(
  env: Env,
  task: CleanupTaskName,
  rawBatchSize?: number,
  rawMaxBatches?: number,
): Promise<DrainTaskResult> {
  if (task === 'seed') {
    const batchSize = clampInt(rawBatchSize, 1000, 100, 2000);
    const maxBatches = clampInt(rawMaxBatches, 2, 1, 3);
    const res = await pruneSeedData(env, 'manual', batchSize, maxBatches);
    return { task, deleted: seedTotal(res), done: !res.hasMore };
  }
  if (task === 'manifests') {
    const deleted = await pruneSeedManifests(env);
    return { task, deleted, done: true };
  }
  if (task === 'flights') {
    const batchSize = clampInt(rawBatchSize, 1000, 100, 2000);
    const maxBatches = clampInt(rawMaxBatches, 5, 1, 5);
    const res = await pruneFlightCacheResult(env.DB, batchSize, maxBatches);
    return { task, deleted: res.deleted, done: !res.hasMore };
  }
  if (task === 'stays') {
    const batchSize = clampInt(rawBatchSize, 1000, 100, 2000);
    const maxBatches = clampInt(rawMaxBatches, 5, 1, 5);
    const res = await pruneStayCacheResult(env.DB, batchSize, maxBatches);
    return { task, deleted: res.deleted, done: !res.hasMore };
  }
  if (task === 'redirects') {
    const batchSize = clampInt(rawBatchSize, 1000, 100, 2000);
    const maxBatches = clampInt(rawMaxBatches, 5, 1, 5);
    const deleted = await pruneRedirectTokens(env, Date.now(), batchSize, maxBatches);
    return { task, deleted, done: deleted < batchSize * maxBatches };
  }
  if (task === 'posts') {
    const limit = clampInt(rawBatchSize, 900, 90, 1800);
    const deleted = await pruneExpiredPosts(env.DB, 7, limit);
    return { task, deleted, done: deleted < limit };
  }
  if (task === 'telemetry') {
    const batchSize = clampInt(rawBatchSize, 1000, 100, 2000);
    const maxBatches = clampInt(rawMaxBatches, 3, 1, 3);
    const res = await pruneTelemetryData(env.DB, batchSize, maxBatches);
    return { task, deleted: res.deleted, done: !res.hasMore };
  }
  if (task === 'content') {
    const batchSize = clampInt(rawBatchSize, 500, 90, 1000);
    const maxBatches = clampInt(rawMaxBatches, 3, 1, 3);
    const res = await pruneContentData(env.DB, batchSize, maxBatches, env.MEDIA);
    return { task, deleted: res.deleted, done: !res.hasMore };
  }
  const limit = clampInt(rawBatchSize, 100, 50, 150);
  const deleted = await pruneViatorCache(env.DB, 3, limit);
  return { task, deleted, done: deleted < limit };
}
