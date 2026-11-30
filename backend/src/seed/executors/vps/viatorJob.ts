#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { CONFIG } from '../../../config/index';
import {
  DEFAULT_VPS_STATE_DIR,
  loadVpsEnv,
  openLocalDb,
  upsertLocalViatorDestinations,
  type LocalDbHandle,
  type LocalViatorDestInput,
} from './localDb';
import { findRepoDir, sleep } from './runtime';

export const VIATOR_UPLOAD_CHUNK = 500;

export interface RawViatorDestination {
  destinationId?: number;
  name?: string;
  type?: string;
  parentDestinationId?: number | null;
  iataCodes?: string[] | null;
  center?: { latitude?: number; longitude?: number } | null;
  defaultCurrencyCode?: string | null;
  timeZone?: string | null;
  lookupId?: string | null;
}

export interface ViatorDestinationPayload extends LocalViatorDestInput {
  iata: string[] | null;
  lookup_id: string | null;
}

function log(msg: string): void {
  console.log(`[viator-job] ${new Date().toISOString()} ${msg}`);
}

function argValue(argv: string[], name: string): string | null {
  const prefix = `--${name}=`;
  const hit = argv.find((a) => a.startsWith(prefix));
  return hit ? hit.slice(prefix.length) : null;
}

function assertNoProxy(): void {
  if (!process.env.HTTPS_PROXY && !process.env.NODE_USE_ENV_PROXY) return;
  throw new Error('proxy env must not be set for viator-job; launch via no-proxy.sh');
}

function viatorCredentials(env: Record<string, string>): { base: string; key: string } {
  const sandbox = env.VIATOR_ENV === 'sandbox';
  const key = (sandbox ? env.VIATOR_API_KEY_SANDBOX : env.VIATOR_API_KEY)?.trim() ?? '';
  if (!key) throw new Error('VIATOR_API_KEY missing');
  const base = sandbox ? CONFIG.travel.viator.hosts.sandbox : CONFIG.travel.viator.hosts.production;
  return { base, key };
}

export function mapViatorDestination(raw: RawViatorDestination): ViatorDestinationPayload | null {
  if (typeof raw.destinationId !== 'number' || !Number.isInteger(raw.destinationId)) return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  if (!name) return null;
  const iata = Array.isArray(raw.iataCodes) && raw.iataCodes.length > 0 ? raw.iataCodes : null;
  return {
    destination_id: raw.destinationId,
    name,
    type: raw.type ?? '',
    parent_id: typeof raw.parentDestinationId === 'number' ? raw.parentDestinationId : null,
    iata,
    iata_codes: iata ? JSON.stringify(iata) : null,
    lat: typeof raw.center?.latitude === 'number' ? raw.center.latitude : null,
    lng: typeof raw.center?.longitude === 'number' ? raw.center.longitude : null,
    currency: raw.defaultCurrencyCode ?? null,
    time_zone: raw.timeZone ?? null,
    lookup_id: typeof raw.lookupId === 'string' ? raw.lookupId : null,
  };
}

export function chunkViatorItems<T>(items: T[], size = VIATOR_UPLOAD_CHUNK): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    out.push(items.slice(i, i + size));
  }
  return out;
}

function retryWaitMs(res: Response, attempt: number): number {
  const retryAfter = Number(res.headers.get('retry-after'));
  if (Number.isFinite(retryAfter) && retryAfter > 0) return retryAfter * 1000;
  return CONFIG.travel.viator.retryDelayMs * (attempt + 1);
}

async function fetchViatorAttempt(base: string, key: string): Promise<Response> {
  return fetch(`${base}/destinations`, {
    method: 'GET',
    headers: {
      'exp-api-key': key,
      Accept: `application/json;version=${CONFIG.travel.viator.apiVersion}`,
      'Accept-Language': CONFIG.travel.viator.language,
    },
    signal: AbortSignal.timeout(CONFIG.travel.viator.timeoutMs),
  });
}

type ViatorAttemptResult =
  | { ok: true; destinations: RawViatorDestination[] }
  | { ok: false; error: string; retryWaitMs: number | null };

async function runViatorAttempt(base: string, key: string, attempt: number): Promise<ViatorAttemptResult> {
  const res = await fetchViatorAttempt(base, key);
  if (res.ok) {
    const body = (await res.json()) as { destinations?: RawViatorDestination[] };
    return { ok: true, destinations: body.destinations ?? [] };
  }
  const detail = (await res.text().catch(() => '')).slice(0, 200);
  const error = `viator ${res.status} ${detail}`;
  const retryable = res.status === 429 || res.status >= 500;
  const canRetry = retryable && attempt < CONFIG.travel.viator.retries;
  return { ok: false, error, retryWaitMs: canRetry ? retryWaitMs(res, attempt) : null };
}

async function fetchRawDestinations(base: string, key: string, attempt = 0): Promise<RawViatorDestination[]> {
  const res = await runViatorAttempt(base, key, attempt);
  if (res.ok) return res.destinations;
  if (res.retryWaitMs === null) throw new Error(res.error);
  await sleep(res.retryWaitMs);
  return fetchRawDestinations(base, key, attempt + 1);
}

async function postViatorChunk(
  apiBase: string,
  secret: string,
  body: { items: ViatorDestinationPayload[]; pruneMissing?: boolean; syncTs: number },
): Promise<{ upserted: number; pruned: number }> {
  const res = await fetch(`${apiBase}/admin/travel/viator/destinations`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${secret}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) throw new Error(`viator/destinations -> ${res.status} ${(await res.text()).slice(0, 200)}`);
  return (await res.json()) as { upserted: number; pruned: number };
}

export async function pushViatorDestinations(
  items: ViatorDestinationPayload[],
  postChunk: (body: { items: ViatorDestinationPayload[]; pruneMissing?: boolean; syncTs: number }) => Promise<{
    upserted: number;
    pruned: number;
  }>,
  syncTs = Date.now(),
): Promise<{ upserted: number; pruned: number; chunks: number }> {
  if (items.length === 0) throw new Error('viator /destinations returned 0 valid items; refusing to prune');
  const chunks = chunkViatorItems(items, VIATOR_UPLOAD_CHUNK);
  let upserted = 0;
  for (const chunk of chunks) {
    const res = await postChunk({ items: chunk, syncTs });
    upserted += res.upserted;
  }
  const pruneRes = await postChunk({ items: [], pruneMissing: true, syncTs });
  return { upserted, pruned: pruneRes.pruned, chunks: chunks.length };
}

async function syncViatorRun(handle: LocalDbHandle, env: Record<string, string>, apiBase: string, secret: string): Promise<void> {
  const cred = viatorCredentials(env);
  const rawList = await fetchRawDestinations(cred.base, cred.key);
  const items = rawList.map(mapViatorDestination).filter((item): item is ViatorDestinationPayload => item !== null);
  const syncTs = Date.now();
  const res = await pushViatorDestinations(items, (body) => postViatorChunk(apiBase, secret, body), syncTs);
  upsertLocalViatorDestinations(handle.sqlite, items, syncTs);
  log(`synced ${res.upserted} destinations in ${res.chunks} chunks, pruned=${res.pruned}`);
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
  const apiBase = env.BASE_URL || 'https://api.panperyskop.app';
  const secret = env.ADMIN_SECRET || '';
  if (!secret) throw new Error('ADMIN_SECRET missing');
  const stateDir = argValue(argv, 'state-dir') || env.VPS_STATE_DIR || DEFAULT_VPS_STATE_DIR;

  const handle = openLocalDb(join(stateDir, 'state.sqlite'));
  try {
    await syncViatorRun(handle, env, apiBase, secret);
  } finally {
    handle.close();
  }
}

if (isMainModule(import.meta.url)) {
  main().catch((err) => {
    console.error(`[viator-job] FAILED: ${(err as Error).message}`);
    process.exit(1);
  });
}
