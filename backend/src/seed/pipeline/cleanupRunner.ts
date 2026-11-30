import { captureException, isInitialized } from '@sentry/cloudflare';
import { pruneRedirectTokens } from '../../analytics/redirect';
import { pruneFlightCache, pruneFlightCacheResult } from '../../travel/flightsApi';
import {
  pruneExpiredPosts,
  pruneSeedData,
  pruneSeedManifests,
  pruneStayCache,
  pruneStayCacheResult,
  pruneViatorCache,
} from './cleanup';

export type CleanupTaskName =
  | 'seed'
  | 'manifests'
  | 'flights'
  | 'stays'
  | 'redirects'
  | 'posts'
  | 'viator';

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
    { name: 'seed', run: async () => seedTotal(await pruneSeedData(env, 'cron')) },
    { name: 'manifests', run: () => pruneSeedManifests(env) },
    { name: 'flights', run: () => pruneFlightCache(env.DB) },
    { name: 'stays', run: () => pruneStayCache(env.DB) },
    { name: 'redirects', run: () => pruneRedirectTokens(env) },
    { name: 'posts', run: () => pruneExpiredPosts(env.DB) },
    { name: 'viator', run: () => pruneViatorCache(env.DB) },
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

export async function drainCleanupTask(
  env: Env,
  task: CleanupTaskName,
  rawBatchSize?: number,
  rawMaxBatches?: number,
): Promise<DrainTaskResult> {
  const batchSize = clampInt(rawBatchSize, 2000, 100, 5000);
  const maxBatches = clampInt(rawMaxBatches, 10, 1, 25);

  if (task === 'seed') {
    const res = await pruneSeedData(env, 'manual', batchSize, maxBatches);
    return { task, deleted: seedTotal(res), done: !res.hasMore };
  }
  if (task === 'manifests') {
    const deleted = await pruneSeedManifests(env);
    return { task, deleted, done: true };
  }
  if (task === 'flights') {
    const res = await pruneFlightCacheResult(env.DB, batchSize, maxBatches);
    return { task, deleted: res.deleted, done: !res.hasMore };
  }
  if (task === 'stays') {
    const res = await pruneStayCacheResult(env.DB, batchSize, maxBatches);
    return { task, deleted: res.deleted, done: !res.hasMore };
  }
  if (task === 'redirects') {
    const deleted = await pruneRedirectTokens(env, Date.now(), batchSize, maxBatches);
    return { task, deleted, done: deleted < batchSize * maxBatches };
  }
  if (task === 'posts') {
    const limit = clampInt(rawBatchSize, 5000, 100, 10000);
    const deleted = await pruneExpiredPosts(env.DB, 7, limit);
    return { task, deleted, done: deleted < limit };
  }
  const limit = clampInt(rawBatchSize, 500, 50, 2000);
  const deleted = await pruneViatorCache(env.DB, 3, limit);
  return { task, deleted, done: deleted < limit };
}
