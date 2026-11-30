#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { seedDue } from '../../cadence';
import { todayWarsaw } from '../../core/dates';
import {
  DEFAULT_VPS_STATE_DIR,
  getLocalMeta,
  loadVpsEnv,
  openLocalDb,
  pruneLocalDb,
  type LocalDbHandle,
} from './localDb';
import { findRepoDir, sleep } from './runtime';

export interface CleanupStep {
  task: string;
  batchSize: number;
  maxBatches: number;
  maxRounds: number;
}

export interface CleanupStepOutcome {
  task: string;
  deleted: number;
  rounds: number;
  done: boolean;
  error?: string;
}

const STEP_PAUSE_MS = 300;

const LIGHT_STEPS: CleanupStep[] = [
  { task: 'redirects', batchSize: 1000, maxBatches: 3, maxRounds: 2 },
  { task: 'flights', batchSize: 1000, maxBatches: 3, maxRounds: 2 },
  { task: 'stays', batchSize: 1000, maxBatches: 3, maxRounds: 2 },
  { task: 'viator', batchSize: 100, maxBatches: 1, maxRounds: 2 },
  { task: 'telemetry', batchSize: 1000, maxBatches: 3, maxRounds: 2 },
  { task: 'content', batchSize: 500, maxBatches: 2, maxRounds: 2 },
];

const NON_SEED_HEAVY_STEPS: CleanupStep[] = [
  { task: 'manifests', batchSize: 500, maxBatches: 1, maxRounds: 1 },
  { task: 'posts', batchSize: 900, maxBatches: 1, maxRounds: 3 },
  { task: 'seed', batchSize: 1000, maxBatches: 2, maxRounds: 2 },
];

const SEED_DAY_TINY_HEAVY_STEPS: CleanupStep[] = [
  { task: 'posts', batchSize: 300, maxBatches: 1, maxRounds: 1 },
  { task: 'seed', batchSize: 500, maxBatches: 1, maxRounds: 1 },
];

export function buildCleanupPlan(isSeedDay: boolean, includeHeavyOnSeedDay = false): CleanupStep[] {
  if (!isSeedDay) return [...LIGHT_STEPS, ...NON_SEED_HEAVY_STEPS];
  if (includeHeavyOnSeedDay) return [...LIGHT_STEPS, ...SEED_DAY_TINY_HEAVY_STEPS];
  return [...LIGHT_STEPS];
}

function log(msg: string): void {
  console.log(`[cleanup-job] ${new Date().toISOString()} ${msg}`);
}

function argValue(argv: string[], name: string): string | null {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function assertNoProxy(): void {
  if (!process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) return;
  throw new Error('proxy env must not be set for cleanup-job; launch via no-proxy.sh');
}

async function readRemoteCadenceDay(base: string, secret: string): Promise<string | null | undefined> {
  const res = await fetch(`${base}/admin/seed/cadence`, {
    headers: { Authorization: `Bearer ${secret}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) return undefined;
  const body = (await res.json()) as { lastSeedDay?: string | null };
  return body.lastSeedDay ?? null;
}

async function fetchRemoteLastSeedDay(base: string, secret: string): Promise<string | null | undefined> {
  try {
    return await readRemoteCadenceDay(base, secret);
  } catch {
    return undefined;
  }
}

async function checkIsSeedDay(handle: LocalDbHandle, base: string, secret: string, today: string): Promise<boolean> {
  const remote = await fetchRemoteLastSeedDay(base, secret);
  const lastDay = remote !== undefined ? remote : getLocalMeta(handle.sqlite, 'last_seed_day');
  return seedDue(lastDay, today) || lastDay === today;
}

async function callDrainOnce(
  base: string,
  secret: string,
  step: CleanupStep,
): Promise<{ deleted: number; done: boolean }> {
  const res = await fetch(`${base}/admin/cleanup/drain`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: step.task, batchSize: step.batchSize, maxBatches: step.maxBatches }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!res.ok) throw new Error(`${step.task} -> ${res.status} ${(await res.text()).slice(0, 150)}`);
  const body = (await res.json()) as { deleted?: number; done?: boolean };
  return { deleted: Number(body.deleted ?? 0), done: Boolean(body.done) };
}

async function pauseIfPending(done: boolean, moreRounds: boolean): Promise<void> {
  if (done || !moreRounds) return;
  await sleep(STEP_PAUSE_MS);
}

async function drainStepRounds(base: string, secret: string, step: CleanupStep): Promise<CleanupStepOutcome> {
  let deleted = 0;
  let rounds = 0;
  let done = false;
  while (!done && rounds < step.maxRounds) {
    const res = await callDrainOnce(base, secret, step);
    deleted += res.deleted;
    rounds += 1;
    done = res.done || res.deleted === 0;
    await pauseIfPending(done, rounds < step.maxRounds);
  }
  return { task: step.task, deleted, rounds, done };
}

async function runSingleCleanupStep(base: string, secret: string, step: CleanupStep): Promise<CleanupStepOutcome> {
  try {
    const outcome = await drainStepRounds(base, secret, step);
    log(`task=${outcome.task} deleted=${outcome.deleted} rounds=${outcome.rounds} done=${outcome.done}`);
    return outcome;
  } catch (err) {
    const message = (err as Error).message;
    console.error(`[cleanup-job] task=${step.task} failed: ${message}`);
    return { task: step.task, deleted: 0, rounds: 0, done: false, error: message };
  }
}

export async function runCleanupPlan(
  base: string,
  secret: string,
  steps: CleanupStep[],
  runner: (base: string, secret: string, step: CleanupStep) => Promise<CleanupStepOutcome> = runSingleCleanupStep,
): Promise<CleanupStepOutcome[]> {
  const outcomes: CleanupStepOutcome[] = [];
  for (const step of steps) {
    outcomes.push(await runner(base, secret, step));
    await sleep(STEP_PAUSE_MS);
  }
  return outcomes;
}

async function runDailyCleanup(
  handle: LocalDbHandle,
  base: string,
  secret: string,
  includeHeavyOnSeedDay: boolean,
): Promise<void> {
  const today = todayWarsaw();
  const isSeedDay = await checkIsSeedDay(handle, base, secret, today);
  const steps = buildCleanupPlan(isSeedDay, includeHeavyOnSeedDay);
  log(`start day=${today} isSeedDay=${isSeedDay} tasks=${steps.map((s) => s.task).join(',')}`);

  const outcomes = await runCleanupPlan(base, secret, steps);
  const local = pruneLocalDb(handle.sqlite);
  log(`localDb pruned: ${JSON.stringify(local)}`);

  const failed = outcomes.filter((o) => o.error !== undefined);
  const totalDeleted = outcomes.reduce((sum, o) => sum + o.deleted, 0);
  log(`done remoteDeleted=${totalDeleted} failed=${failed.length}`);
  if (failed.length > 0) {
    throw new Error(`cleanup tasks failed: ${failed.map((f) => f.task).join(', ')}`);
  }
}

function safeRealpath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return resolve(target);
  }
}

function isMainModule(metaUrl: string): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  return safeRealpath(arg) === safeRealpath(fileURLToPath(metaUrl));
}

async function main(): Promise<void> {
  assertNoProxy();
  const argv = process.argv.slice(2);
  const repoDir = findRepoDir(dirname(fileURLToPath(import.meta.url)));
  const env = loadVpsEnv(join(repoDir, 'admin', 'vps', '.env'));
  const base = env.BASE_URL || 'https://api.panperyskop.app';
  const secret = env.ADMIN_SECRET || '';
  if (!secret) throw new Error('ADMIN_SECRET missing');
  const stateDir = argValue(argv, 'state-dir') || env.VPS_STATE_DIR || DEFAULT_VPS_STATE_DIR;
  const includeHeavyOnSeedDay = argv.includes('--include-heavy');

  const handle = openLocalDb(join(stateDir, 'state.sqlite'));
  try {
    await runDailyCleanup(handle, base, secret, includeHeavyOnSeedDay);
  } finally {
    handle.close();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(`[cleanup-job] FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
