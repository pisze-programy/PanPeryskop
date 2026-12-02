#!/usr/bin/env node
import { mkdirSync, readFileSync, realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CONFIG, type TravelRunType } from '../../../config/index';
import { addDaysWarsaw, todayWarsaw } from '../../core/dates';
import type { GeoStore } from '../../core/geo';
import { ESPN_SOURCE } from '../../../travel/espn';
import {
  dedupeAgainstWorldsmarathons,
  MARATONYPOLSKIE_TRAVEL_PROVIDER,
  MARATONYPOLSKIE_TRAVEL_SOURCE,
} from '../../../travel/maratonypolskieTravel';
import { runTravelProvider, type TravelSource } from '../../../travel/run';
import type { TravelEvent, TravelManifest } from '../../../travel/store';
import {
  parseWorldsmarathonsPayload,
  WORLDSMARATHONS_SOURCE,
} from '../../../travel/worldsmarathons';
import {
  DEFAULT_VPS_STATE_DIR,
  diffTravelEvents,
  loadLocalTravelHashes,
  loadLocalWmPolandEvents,
  loadVpsEnv,
  openLocalDb,
  pruneLocalTravelEvents,
  recordLocalTravelPushed,
  type LocalDbHandle,
} from './localDb';
import { assertDirectNoProxy } from './proxyGuard';
import { runRouteDaysJob } from './routeDaysJob';
import { checkpointGeoStore, findRepoDir, loadCp, saveCp } from './runtime';

export const TRAVEL_INGEST_CHUNK = 500;

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = findRepoDir(__dirname);
const ALL_EVENT_PROVIDERS = ['worldsmarathons', MARATONYPOLSKIE_TRAVEL_PROVIDER, 'espn'] as const;

const SOURCES: Record<string, TravelSource> = {
  espn: ESPN_SOURCE,
  worldsmarathons: WORLDSMARATHONS_SOURCE,
  [MARATONYPOLSKIE_TRAVEL_PROVIDER]: MARATONYPOLSKIE_TRAVEL_SOURCE,
};

function argValue(argv: string[], name: string): string | null {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function log(provider: string, msg: string): void {
  console.log(`[travel-${provider}] ${new Date().toISOString()} ${msg}`);
}

function assertNoProxy(provider: string): void {
  assertDirectNoProxy(`travel --provider=${provider}`);
}

function safeRealpath(target: string): string {
  try {
    return realpathSync(target);
  } catch {
    return resolve(target);
  }
}

export function isMainModule(metaUrl: string, argv1 = process.argv[1]): boolean {
  if (!argv1) return false;
  return safeRealpath(argv1) === safeRealpath(fileURLToPath(metaUrl));
}

async function postTravelChunk(
  base: string,
  secret: string,
  chunkManifest: TravelManifest,
): Promise<void> {
  const res = await fetch(`${base}/admin/travel/ingest`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${secret}` },
    body: JSON.stringify(chunkManifest),
  });
  if (!res.ok) throw new Error(`ingest ${res.status}: ${(await res.text()).slice(0, 300)}`);
}

export async function postTravelManifestChunked(
  base: string,
  secret: string,
  manifest: TravelManifest,
  chunkSize = TRAVEL_INGEST_CHUNK,
  sender: (base: string, secret: string, chunk: TravelManifest) => Promise<void> = postTravelChunk,
): Promise<number> {
  let chunks = 0;
  for (let i = 0; i < manifest.events.length; i += chunkSize) {
    const events = manifest.events.slice(i, i + chunkSize);
    await sender(base, secret, { ...manifest, events });
    chunks += 1;
  }
  return chunks;
}

export interface TravelSyncResult {
  provider: string;
  fetched: number;
  pushed: number;
  unchanged: number;
  chunks: number;
}

export async function syncTravelEventsToWorker(
  handle: LocalDbHandle,
  base: string,
  secret: string,
  manifest: TravelManifest,
  opts: {
    force?: boolean;
    chunkSize?: number;
    sender?: (base: string, secret: string, chunk: TravelManifest) => Promise<void>;
    nowMs?: number;
  } = {},
): Promise<TravelSyncResult> {
  const existing = loadLocalTravelHashes(handle.sqlite, manifest.provider);
  const { toPush, unchanged } = diffTravelEvents(manifest.events, existing, opts.force === true);
  if (toPush.length === 0) {
    return { provider: manifest.provider, fetched: manifest.events.length, pushed: 0, unchanged, chunks: 0 };
  }
  const deltaManifest: TravelManifest = {
    ...manifest,
    events: toPush.map((item) => item.event),
  };
  const chunks = await postTravelManifestChunked(base, secret, deltaManifest, opts.chunkSize, opts.sender);
  recordLocalTravelPushed(handle.sqlite, toPush, opts.nowMs);
  return {
    provider: manifest.provider,
    fetched: manifest.events.length,
    pushed: toPush.length,
    unchanged,
    chunks,
  };
}

async function loadWmFromFile(
  filePath: string,
  runType: TravelRunType,
  store: GeoStore,
  skipNetwork: boolean,
): Promise<TravelManifest> {
  const rawJson = JSON.parse(readFileSync(filePath, 'utf8')) as unknown;
  const today = todayWarsaw();
  const days = Array.from({ length: CONFIG.travel.backfillDays }, (_, i) => addDaysWarsaw(today, i));
  const parsed = await parseWorldsmarathonsPayload(rawJson, { store, minDay: today, skipNetwork });
  log(
    'worldsmarathons',
    `file=${filePath} raw=${parsed.stats.raw} kept=${parsed.stats.kept} geoRecovered=${parsed.stats.geoRecovered} droppedDup=${parsed.stats.droppedDuplicate}`,
  );
  return { provider: CONFIG.travel.worldsmarathons.provider, runType, days, events: parsed.events };
}

function dedupeMaratonyManifest(
  manifest: TravelManifest,
  handle: LocalDbHandle,
  freshWmEvents: TravelEvent[],
): TravelManifest {
  const knownWm = [...freshWmEvents, ...loadLocalWmPolandEvents(handle.sqlite)];
  const events = dedupeAgainstWorldsmarathons(manifest.events, knownWm);
  const dropped = manifest.events.length - events.length;
  if (dropped > 0) log(manifest.provider, `deduped ${dropped} PL race(s) against worldsmarathons`);
  return { ...manifest, events };
}

interface ProviderRunContext {
  handle: LocalDbHandle;
  stateLogDir: string;
  base: string;
  secret: string;
  runType: TravelRunType;
  force: boolean;
  offline: boolean;
  wmFile: string | null;
  wmEvents: TravelEvent[];
}

async function fetchProviderManifest(
  provider: string,
  store: GeoStore,
  ctx: ProviderRunContext,
): Promise<TravelManifest> {
  if (provider === 'worldsmarathons' && ctx.wmFile) {
    return loadWmFromFile(ctx.wmFile, ctx.runType, store, ctx.offline);
  }
  const source = SOURCES[provider];
  const manifest = await runTravelProvider(source, { runType: ctx.runType, store });
  if (provider !== MARATONYPOLSKIE_TRAVEL_PROVIDER) return manifest;
  const deduped = dedupeMaratonyManifest(manifest, ctx.handle, ctx.wmEvents);
  ctx.wmEvents = [];
  return deduped;
}

async function runSingleEventProvider(provider: string, ctx: ProviderRunContext): Promise<void> {
  const state = join(ctx.stateLogDir, `travel-${provider}.state`);
  const cp = loadCp(state);
  const store = checkpointGeoStore(cp);
  log(provider, `start ${ctx.runType}${ctx.force ? ' --force' : ''}`);

  const manifest = await fetchProviderManifest(provider, store, ctx);
  if (provider === 'worldsmarathons') ctx.wmEvents.push(...manifest.events);

  const synced = await syncTravelEventsToWorker(ctx.handle, ctx.base, ctx.secret, manifest, { force: ctx.force });
  log(
    provider,
    `fetched=${synced.fetched} pushed=${synced.pushed} unchanged=${synced.unchanged} chunks=${synced.chunks}`,
  );

  cp.target = ctx.runType;
  cp.completed = true;
  cp.completedAt = Date.now();
  mkdirSync(dirname(state), { recursive: true });
  saveCp(state, cp);
}

function resolveEventProviders(provider: string): readonly string[] | null {
  if (provider === 'all') return ALL_EVENT_PROVIDERS;
  if (SOURCES[provider]) return [provider];
  return null;
}

async function runRouteDaysProvider(argv: string[], base: string, secret: string, env: Record<string, string>): Promise<void> {
  const limit = Number(argValue(argv, 'limit'));
  const batches = Number(argValue(argv, 'batches'));
  const saved = await runRouteDaysJob(base, secret, env, {
    batchLimit: Number.isFinite(limit) && limit > 0 ? Math.floor(limit) : undefined,
    maxBatches: Number.isFinite(batches) && batches > 0 ? Math.floor(batches) : undefined,
  });
  log('route-days', `done (${saved} routes saved)`);
}

async function main(): Promise<void> {
  const argv = process.argv.slice(2);
  const provider = argValue(argv, 'provider') || 'espn';
  if (provider !== 'route-days') assertNoProxy(provider);
  const env = loadVpsEnv(join(ROOT, 'admin', 'vps', '.env'));
  const base = env.BASE_URL || 'https://api.panperyskop.app';
  const secret = env.ADMIN_SECRET;
  if (!secret) {
    log(provider, 'ADMIN_SECRET missing — abort');
    process.exit(1);
  }
  if (provider === 'route-days') {
    await runRouteDaysProvider(argv, base, secret, env);
    return;
  }
  const providers = resolveEventProviders(provider);
  if (!providers) {
    console.error(`[travel] unknown provider '${provider}' (expected ${Object.keys(SOURCES).join('|')}|all|route-days)`);
    process.exit(1);
  }

  const explicitStateDir = argValue(argv, 'state-dir');
  const stateDir = explicitStateDir || env.VPS_STATE_DIR || DEFAULT_VPS_STATE_DIR;
  const stateLogDir = explicitStateDir ?? join(ROOT, 'admin', 'vps', 'logs');
  const handle = openLocalDb(join(stateDir, 'state.sqlite'));
  try {
    pruneLocalTravelEvents(handle.sqlite);
    const ctx: ProviderRunContext = {
      handle,
      stateLogDir,
      base,
      secret,
      runType: argv.includes('--backfill') ? 'backfill' : 'replenish',
      force: argv.includes('--force'),
      offline: argv.includes('--offline'),
      wmFile: argValue(argv, 'wm-file'),
      wmEvents: [],
    };
    for (const item of providers) {
      await runSingleEventProvider(item, ctx);
    }
  } finally {
    handle.close();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((e) => {
    console.error(`[travel] FAILED: ${(e as Error).message}`);
    process.exit(1);
  });
}
