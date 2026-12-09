#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import {
  HOLIDAY_AIRPORTS,
  HOLIDAY_ALL_ORIGIN,
  type HolidayAirportSpec,
} from '../../../holidays/airports';
import {
  dedupStage1ExactSource,
  dedupStage2MultiOperator,
  dedupStage3CrossSource,
} from '../../../holidays/dedup';
import {
  clearStagedRawOffers,
  DEFAULT_HOLIDAYS_DB_PATH,
  getCachedImageCheck,
  loadStagedOffersForOrigin,
  openHolidaysLocalDb,
  pruneAndCheckpointHolidaysDb,
  saveImageCheck,
  stageRawOfferBatch,
  type HolidaysLocalDb,
} from '../../../holidays/holidaysLocalDb';
import {
  epochDayFromIso,
  recordAndEvaluateBatch,
  refreshRouteMonthBaselines,
  type OfferHistoryEvaluation,
} from '../../../holidays/priceHistory';
import { TuiSsrProvider } from '../../../holidays/providers/tuiSsrProvider';
import { WakacjeProvider } from '../../../holidays/providers/wakacjeProvider';
import {
  scoreHolidayOffers,
  selectDiverse,
  selectStratifiedSnapshot,
  toWireOffer,
} from '../../../holidays/scoring';
import type { HolidayOfferWire, HolidayRawOffer, HolidayScoredOffer } from '../../../holidays/types';
import { MAX_CHUNK_BYTES, MAX_CHUNK_OFFERS } from '../../../holidays/urlSanitizer';
import { snitchReport, type SnitchEnv } from '../../alert';
import { todayWarsaw } from '../../core/dates';
import { loadVpsEnv } from './localDb';
import { assertDirectNoProxy } from './proxyGuard';
import { findRepoDir } from './runtime';

const IMAGE_HEAD_TIMEOUT_MS = 8_000;
const WORKER_TIMEOUT_MS = 30_000;
const IMAGE_CHECK_CONCURRENCY = 4;

export interface OfferChunk {
  idx: number;
  offers: HolidayOfferWire[];
  rawBytes: number;
}

export interface OriginUploadSummary {
  originCode: string;
  generation: string;
  offerCount: number;
  chunkCount: number;
  rawBytes: number;
}

export interface HolidaysJobOptions {
  baseUrl: string;
  token: string;
  dbPath: string;
  todayIso: string;
  nowMs: number;
  dryRun: boolean;
  skipImageHead: boolean;
  snitchEnv: SnitchEnv;
  fetchImpl?: typeof fetch;
}

function log(message: string): void {
  console.log(`[holidays-job] ${new Date().toISOString()} ${message}`);
}

interface ChunkBuilderState {
  chunks: OfferChunk[];
  current: HolidayOfferWire[];
  currentBytes: number;
  encoder: TextEncoder;
}

function appendOfferToChunkState(state: ChunkBuilderState, offer: HolidayOfferWire): void {
  const itemBytes = state.encoder.encode(JSON.stringify(offer)).byteLength;
  const separator = state.current.length > 0 ? 1 : 0;
  const exceedsCount = state.current.length >= MAX_CHUNK_OFFERS;
  const exceedsBytes = state.current.length > 0 && state.currentBytes + separator + itemBytes > MAX_CHUNK_BYTES;
  if (exceedsCount || exceedsBytes) {
    state.chunks.push({ idx: state.chunks.length, offers: state.current, rawBytes: state.currentBytes });
    state.current = [];
    state.currentBytes = 2;
  }
  state.current.push(offer);
  state.currentBytes += (state.current.length > 1 ? 1 : 0) + itemBytes;
}

export function splitOffersIntoChunks(offers: readonly HolidayOfferWire[]): OfferChunk[] {
  const state: ChunkBuilderState = {
    chunks: [],
    current: [],
    currentBytes: 2,
    encoder: new TextEncoder(),
  };
  for (const offer of offers) {
    appendOfferToChunkState(state, offer);
  }
  if (state.current.length > 0) {
    state.chunks.push({ idx: state.chunks.length, offers: state.current, rawBytes: state.currentBytes });
  }
  return state.chunks;
}

export function computeGenerationHash(chunks: readonly OfferChunk[]): string {
  const hash = createHash('sha256');
  for (const chunk of chunks) {
    hash.update(JSON.stringify(chunk.offers));
  }
  return hash.digest('hex').slice(0, 16);
}

function attachHistoryEvaluation(
  offer: HolidayRawOffer,
  evalMap: ReadonlyMap<string, OfferHistoryEvaluation>,
): HolidayScoredOffer | null {
  const key = [
    offer.sourceHost,
    offer.hotelKey,
    offer.operatorCode,
    offer.originIata,
    offer.departureDate,
    String(offer.nights),
    offer.boardGroup,
  ].join(':');
  const hist = evalMap.get(key);
  if (!hist) return null;
  return {
    ...offer,
    offerKey: hist.offerKey,
    routeMonthKey: hist.routeMonthKey,
    firstSeenAt: hist.firstSeenAt,
    discountPercent: hist.discountPercent,
    previousPricePln: hist.previousPricePln,
    discountSource: hist.discountSource,
    flagsMask: offer.flagsMask | hist.extraFlags,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 0,
  };
}

async function probeImageHead(url: string, fetchImpl: typeof fetch): Promise<boolean> {
  try {
    const res = await fetchImpl(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(IMAGE_HEAD_TIMEOUT_MS),
    });
    return res.status === 200;
  } catch {
    return false;
  }
}

function partitionCachedImages(
  db: HolidaysLocalDb,
  uniqueUrls: readonly string[],
  nowMs: number,
  statusMap: Map<string, boolean>,
): string[] {
  const toProbe: string[] = [];
  for (const url of uniqueUrls) {
    classifyImageUrl(db, url, nowMs, statusMap, toProbe);
  }
  return toProbe;
}

function classifyImageUrl(
  db: HolidaysLocalDb,
  url: string,
  nowMs: number,
  statusMap: Map<string, boolean>,
  toProbe: string[],
): void {
  const cached = getCachedImageCheck(db.sqlite, url, nowMs);
  if (cached !== null) {
    statusMap.set(url, cached);
    return;
  }
  toProbe.push(url);
}

async function verifyOfferImages(
  db: HolidaysLocalDb,
  offers: readonly HolidayScoredOffer[],
  nowMs: number,
  skipHead: boolean,
  fetchImpl: typeof fetch,
): Promise<HolidayScoredOffer[]> {
  if (skipHead) return [...offers];
  const uniqueUrls = [...new Set(offers.map((offer) => offer.imageUrl))];
  const statusMap = new Map<string, boolean>();
  const toProbe = partitionCachedImages(db, uniqueUrls, nowMs, statusMap);

  for (let i = 0; i < toProbe.length; i += IMAGE_CHECK_CONCURRENCY) {
    const slice = toProbe.slice(i, i + IMAGE_CHECK_CONCURRENCY);
    const results = await Promise.all(slice.map((url) => probeImageHead(url, fetchImpl)));
    recordImageProbeBatch(db, slice, results, nowMs, statusMap);
  }

  return offers.filter((offer) => statusMap.get(offer.imageUrl) === true);
}

function recordImageProbeBatch(
  db: HolidaysLocalDb,
  urls: readonly string[],
  results: readonly boolean[],
  nowMs: number,
  statusMap: Map<string, boolean>,
): void {
  for (let i = 0; i < urls.length; i++) {
    statusMap.set(urls[i], results[i]);
    saveImageCheck(db.sqlite, urls[i], results[i], nowMs);
  }
}

async function postWorkerJson(
  url: string,
  token: string,
  payload: unknown,
  fetchImpl: typeof fetch,
): Promise<void> {
  const res = await fetchImpl(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
  });
  if (!res.ok) {
    const text = (await res.text()).slice(0, 200);
    throw new Error(`Worker POST ${url} failed (${res.status}): ${text}`);
  }
}

async function uploadOriginSnapshot(
  originCode: string,
  wireOffers: readonly HolidayOfferWire[],
  opts: HolidaysJobOptions,
): Promise<OriginUploadSummary | null> {
  if (wireOffers.length === 0) return null;
  const fetchImpl = opts.fetchImpl ?? fetch;
  const chunks = splitOffersIntoChunks(wireOffers);
  const generation = computeGenerationHash(chunks);
  const totalBytes = chunks.reduce((sum, chunk) => sum + chunk.rawBytes, 0);
  if (opts.dryRun) {
    return {
      originCode,
      generation,
      offerCount: wireOffers.length,
      chunkCount: chunks.length,
      rawBytes: totalBytes,
    };
  }
  for (const chunk of chunks) {
    await postWorkerJson(
      `${opts.baseUrl}/admin/holidays/origins/${originCode}/chunks/${chunk.idx}`,
      opts.token,
      { generation, offers: chunk.offers },
      fetchImpl,
    );
  }
  await postWorkerJson(
    `${opts.baseUrl}/admin/holidays/origins/${originCode}/commit`,
    opts.token,
    {
      generation,
      chunkCount: chunks.length,
      offerCount: wireOffers.length,
      rawBytes: totalBytes,
      sourceUpdatedAt: opts.nowMs,
    },
    fetchImpl,
  );
  return {
    originCode,
    generation,
    offerCount: wireOffers.length,
    chunkCount: chunks.length,
    rawBytes: totalBytes,
  };
}

async function processOrigin(
  db: HolidaysLocalDb,
  airport: HolidayAirportSpec,
  runDay: number,
  opts: HolidaysJobOptions,
): Promise<{ selected: HolidayScoredOffer[]; upload: OriginUploadSummary | null }> {
  const staged = loadStagedOffersForOrigin(db.sqlite, airport.code);
  if (staged.length === 0) return { selected: [], upload: null };
  const stage1 = dedupStage1ExactSource(staged);
  const evalMap = recordAndEvaluateBatch(db.sqlite, stage1, runDay, opts.nowMs);
  const withHistory = stage1
    .map((offer) => attachHistoryEvaluation(offer, evalMap))
    .filter((offer): offer is HolidayScoredOffer => offer !== null);
  const stage2 = dedupStage2MultiOperator(withHistory);
  const stage3 = dedupStage3CrossSource(stage2);
  const verified = await verifyOfferImages(
    db,
    stage3,
    opts.nowMs,
    opts.skipImageHead,
    opts.fetchImpl ?? fetch,
  );
  const scored = scoreHolidayOffers(verified, opts.todayIso);
  const selected = selectStratifiedSnapshot(scored, airport.snapshotCap, airport.fetchTier, opts.todayIso);
  const wireOffers = selected.map(toWireOffer);
  const upload = await uploadOriginSnapshot(airport.code, wireOffers, opts);
  return { selected, upload };
}

async function commitManifestSummary(
  uploads: readonly OriginUploadSummary[],
  opts: HolidaysJobOptions,
): Promise<void> {
  if (opts.dryRun || uploads.length === 0) return;
  const manifestGen = createHash('sha256')
    .update(uploads.map((u) => `${u.originCode}:${u.generation}`).join('|'))
    .digest('hex')
    .slice(0, 16);
  const offerCount = uploads.reduce((sum, u) => sum + u.offerCount, 0);
  const chunkCount = uploads.reduce((sum, u) => sum + u.chunkCount, 0);
  const rawBytes = uploads.reduce((sum, u) => sum + u.rawBytes, 0);
  await postWorkerJson(
    `${opts.baseUrl}/admin/holidays/manifest`,
    opts.token,
    {
      generation: manifestGen,
      offerCount,
      chunkCount,
      rawBytes,
      sourceUpdatedAt: opts.nowMs,
    },
    opts.fetchImpl ?? fetch,
  );
}

const MIN_TIER1_FOR_ALL_AND_META = 6;

export function selectAirportsForCommit(
  wafBlocked: boolean,
  completedOrigins: readonly string[] | undefined,
): HolidayAirportSpec[] {
  if (!wafBlocked) return [...HOLIDAY_AIRPORTS];
  const completed = new Set(completedOrigins ?? []);
  return HOLIDAY_AIRPORTS.filter((airport) => completed.has(airport.code));
}

export function shouldCommitAllAndMeta(
  wafBlocked: boolean,
  airports: readonly HolidayAirportSpec[],
): boolean {
  if (!wafBlocked) return true;
  const completedTier1 = airports.filter((airport) => airport.fetchTier === 't1').length;
  return completedTier1 >= MIN_TIER1_FOR_ALL_AND_META;
}

async function uploadAllAndCommitManifest(
  allCandidates: readonly HolidayScoredOffer[],
  uploads: OriginUploadSummary[],
  opts: HolidaysJobOptions,
): Promise<void> {
  const allSelected = selectDiverse(allCandidates, HOLIDAY_ALL_ORIGIN.snapshotCap, 1, 20);
  const allUpload = await uploadOriginSnapshot(
    HOLIDAY_ALL_ORIGIN.code,
    allSelected.map(toWireOffer),
    opts,
  );
  if (allUpload) uploads.push(allUpload);
  await commitManifestSummary(uploads, opts);
}

async function processEligibleOrigins(
  db: HolidaysLocalDb,
  airports: readonly HolidayAirportSpec[],
  runDay: number,
  opts: HolidaysJobOptions,
): Promise<{ uploads: OriginUploadSummary[]; allCandidates: HolidayScoredOffer[] }> {
  const uploads: OriginUploadSummary[] = [];
  const allCandidates: HolidayScoredOffer[] = [];
  for (const airport of airports) {
    const { selected, upload } = await processOrigin(db, airport, runDay, opts);
    allCandidates.push(...selected.slice(0, 60));
    if (upload) uploads.push(upload);
  }
  return { uploads, allCandidates };
}

export async function runHolidaysJob(opts: HolidaysJobOptions): Promise<{
  wafBlocked: boolean;
  uploads: OriginUploadSummary[];
}> {
  const db = openHolidaysLocalDb(opts.dbPath);
  try {
    return await executeHolidaysPipeline(db, opts);
  } finally {
    db.close();
  }
}

async function executeHolidaysPipeline(
  db: HolidaysLocalDb,
  opts: HolidaysJobOptions,
): Promise<{ wafBlocked: boolean; uploads: OriginUploadSummary[] }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  clearStagedRawOffers(db.sqlite);
  const wakacje = new WakacjeProvider();
  const tui = new TuiSsrProvider();
  const wkRes = await wakacje.fetchOffers({
    todayIso: opts.todayIso,
    fetchImpl,
    onOfferBatch: (batch) => {
      stageRawOfferBatch(db.sqlite, batch);
    },
    onWafBlock: (host, status, xIsBot) => {
      log(`WAF block detected on ${host} (status=${status}, x-is-bot=${xIsBot ?? 'none'})`);
    },
  });
  const completedOrigins = wkRes.completedOrigins ?? [];
  log(
    `wakacje.pl done: reqs=${wkRes.requestsSent} offers=${wkRes.offersEmitted} waf=${wkRes.wafBlocked} completedOrigins=${completedOrigins.length}`,
  );
  if (wkRes.wafBlocked) {
    await snitchReport(opts.snitchEnv, 'panperyskop/holidays/waf-block', 'failed', {
      message: 'WAF block detected on wakacje.pl; committing completed origins only',
      data: {
        host: 'wakacje.pl',
        requestsSent: wkRes.requestsSent,
        completedOrigins,
        errors: wkRes.errors.slice(0, 5),
      },
    });
  }
  const eligibleAirports = selectAirportsForCommit(wkRes.wafBlocked, completedOrigins);
  if (eligibleAirports.length === 0) {
    return { wafBlocked: wkRes.wafBlocked, uploads: [] };
  }
  const tuiRes = await tui.fetchOffers({
    todayIso: opts.todayIso,
    fetchImpl,
    onOfferBatch: (batch) => {
      stageRawOfferBatch(db.sqlite, batch);
    },
    onWafBlock: (host, status) => {
      log(`WAF block detected on ${host} (status=${status}); continuing with wakacje.pl`);
    },
  });
  log(`tui.pl done: reqs=${tuiRes.requestsSent} offers=${tuiRes.offersEmitted} waf=${tuiRes.wafBlocked}`);

  const runDay = epochDayFromIso(opts.todayIso);
  const { uploads, allCandidates } = await processEligibleOrigins(db, eligibleAirports, runDay, opts);
  if (shouldCommitAllAndMeta(wkRes.wafBlocked, eligibleAirports)) {
    await uploadAllAndCommitManifest(allCandidates, uploads, opts);
  }
  const baselines = refreshRouteMonthBaselines(db.sqlite, runDay);
  const pruned = pruneAndCheckpointHolidaysDb(db.sqlite, runDay, opts.nowMs);
  log(
    `complete: origins=${uploads.length} baselines=${baselines} prunedHist=${pruned.historyDeleted} wafBlocked=${wkRes.wafBlocked}`,
  );
  return { wafBlocked: wkRes.wafBlocked, uploads };
}

export function resolveHolidaysEnvFile(
  repoDir: string,
  envFileOverride?: string | null,
): string {
  const override = envFileOverride?.trim();
  if (override) return override;
  const dedicated = join(repoDir, 'admin', 'vps', '.env.holidays');
  if (existsSync(dedicated)) return dedicated;
  return join(repoDir, 'admin', 'vps', '.env');
}

async function main(): Promise<void> {
  assertDirectNoProxy('holidays-job');
  const repoDir = findRepoDir(import.meta.url);
  const env = loadVpsEnv(resolveHolidaysEnvFile(repoDir, process.env.ENV_FILE));
  const baseUrl = (env.BASE_URL ?? 'https://api.panperyskop.app').replace(/\/$/, '');
  const token = env.HOLIDAYS_VPS_TOKEN ?? '';
  const dryRun = process.argv.includes('--dry-run');
  const skipImageHead = process.argv.includes('--skip-image-head');
  if (!dryRun && !token) {
    throw new Error('HOLIDAYS_VPS_TOKEN is required');
  }
  const result = await runHolidaysJob({
    baseUrl,
    token,
    dbPath: env.HOLIDAYS_DB_PATH ?? DEFAULT_HOLIDAYS_DB_PATH,
    todayIso: todayWarsaw(),
    nowMs: Date.now(),
    dryRun,
    skipImageHead,
    snitchEnv: {
      SNITCH_URL: env.SNITCH_URL,
      SNITCH_TOKEN: env.SNITCH_TOKEN,
    },
  });
  if (result.wafBlocked) process.exit(2);
}

function isDirectEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isDirectEntry()) {
  main().catch((err) => {
    console.error(`[holidays-job] fatal: ${(err as Error).message}`);
    process.exit(1);
  });
}
