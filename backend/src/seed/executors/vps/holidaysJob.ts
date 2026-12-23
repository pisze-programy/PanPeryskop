#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import {
  HOLIDAY_AIRPORTS,
  HOLIDAY_ALL_ORIGIN,
  HOLIDAY_TIER1_ORIGIN_CODES,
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
  IMAGE_CACHE_PERMANENT_FAIL_TTL_MS,
  IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS,
  IMAGE_CACHE_TTL_MS,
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
  type OfferHistoryEvaluation,
} from '../../../holidays/priceHistory';
import { WakacjeProvider } from '../../../holidays/providers/wakacjeProvider';
import {
  scoreHolidayOffers,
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

export interface ImageProbeResult {
  ok: boolean;
  ttlMs: number;
}

export function classifyImageProbeStatus(status: number): ImageProbeResult {
  if (status === 200) return { ok: true, ttlMs: IMAGE_CACHE_TTL_MS };
  if (status === 404 || status === 410) {
    return { ok: false, ttlMs: IMAGE_CACHE_PERMANENT_FAIL_TTL_MS };
  }
  return { ok: false, ttlMs: IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS };
}

export async function probeImageHead(
  url: string,
  fetchImpl: typeof fetch,
): Promise<ImageProbeResult> {
  try {
    const res = await fetchImpl(url, {
      method: 'HEAD',
      signal: AbortSignal.timeout(IMAGE_HEAD_TIMEOUT_MS),
    });
    return classifyImageProbeStatus(res.status);
  } catch {
    return { ok: false, ttlMs: IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS };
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

export async function verifyOfferImages<T extends { imageUrl: string }>(
  db: HolidaysLocalDb,
  offers: readonly T[],
  nowMs: number,
  skipHead: boolean,
  fetchImpl: typeof fetch,
): Promise<T[]> {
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
  results: readonly ImageProbeResult[],
  nowMs: number,
  statusMap: Map<string, boolean>,
): void {
  for (let i = 0; i < urls.length; i++) {
    statusMap.set(urls[i], results[i].ok);
    saveImageCheck(db.sqlite, urls[i], results[i].ok, nowMs, results[i].ttlMs);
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

export function countWakacjeErrorsByOrigin(errors: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  const origins = errors
    .map((entry) => entry.split('/')[0]?.trim().toUpperCase() ?? '')
    .filter((code) => /^[A-Z]{3}$/.test(code));
  for (const origin of origins) {
    counts.set(origin, (counts.get(origin) ?? 0) + 1);
  }
  return counts;
}

export function shouldSkipThinOriginCommit(
  sliceErrors: number,
  previousOfferCount: number,
  nextOfferCount: number,
): string | null {
  if (sliceErrors > 0) {
    return `slice errors (${sliceErrors})`;
  }
  const minExpected = Math.floor(previousOfferCount * 0.5);
  if (previousOfferCount >= 20 && nextOfferCount < minExpected) {
    return `thin snapshot (${nextOfferCount} < ${minExpected}, prev=${previousOfferCount})`;
  }
  return null;
}

function parsePreviousOriginCounts(body: {
  origins?: Array<{ origin_code?: string; offer_count?: number }>;
}): Map<string, number> {
  const counts = new Map<string, number>();
  const rows = Array.isArray(body.origins) ? body.origins : [];
  for (const row of rows) {
    recordOriginCount(counts, row.origin_code, row.offer_count);
  }
  return counts;
}

async function fetchPreviousOriginCounts(opts: HolidaysJobOptions): Promise<Map<string, number>> {
  if (opts.dryRun || !opts.token) return new Map();
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${opts.baseUrl}/admin/holidays/state`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${opts.token}` },
      signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
    });
    if (!res.ok) {
      log(`WARN: state fetch returned ${res.status}; thin-snapshot guard has no baseline`);
      return new Map();
    }
    const body = (await res.json()) as {
      origins?: Array<{ origin_code?: string; offer_count?: number }>;
    };
    return parsePreviousOriginCounts(body);
  } catch (err) {
    log(`WARN: state fetch failed (${(err as Error).message}); thin-snapshot guard has no baseline`);
    return new Map();
  }
}

function recordOriginCount(
  counts: Map<string, number>,
  originCode: string | undefined,
  offerCount: number | undefined,
): void {
  if (typeof originCode !== 'string' || !originCode) return;
  const count = Number(offerCount ?? 0);
  if (Number.isFinite(count) && count >= 0) counts.set(originCode, count);
}

export async function processOrigin(
  db: HolidaysLocalDb,
  airport: HolidayAirportSpec,
  runDay: number,
  sliceErrors: number,
  previousOfferCount: number,
  opts: HolidaysJobOptions,
): Promise<{ selected: HolidayScoredOffer[]; upload: OriginUploadSummary | null; skippedReason: string | null }> {
  const staged = loadStagedOffersForOrigin(db.sqlite, airport.code);
  const stage1 = dedupStage1ExactSource(staged);
  const verified = await verifyOfferImages(
    db,
    stage1,
    opts.nowMs,
    opts.skipImageHead,
    opts.fetchImpl ?? fetch,
  );
  const evalMap = recordAndEvaluateBatch(db.sqlite, verified, runDay, opts.nowMs);
  const withHistory = verified
    .map((offer) => attachHistoryEvaluation(offer, evalMap))
    .filter((offer): offer is HolidayScoredOffer => offer !== null);
  const stage2 = dedupStage2MultiOperator(withHistory);
  const stage3 = dedupStage3CrossSource(stage2);
  const scored = scoreHolidayOffers(stage3, opts.todayIso);
  const selected = selectStratifiedSnapshot(scored, airport.snapshotCap, airport.fetchTier, opts.todayIso);
  const skipReason = shouldSkipThinOriginCommit(sliceErrors, previousOfferCount, selected.length);
  if (skipReason) {
    log(`skipping commit for ${airport.code}: ${skipReason}`);
    return { selected: [], upload: null, skippedReason: skipReason };
  }
  if (selected.length === 0) return { selected: [], upload: null, skippedReason: null };
  const wireOffers = selected.map(toWireOffer);
  const upload = await uploadOriginSnapshot(airport.code, wireOffers, opts);
  return { selected, upload, skippedReason: null };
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
const MIN_PREVIOUS_ALL_FOR_GUARD = 20;
const ALL_CANDIDATES_PER_ORIGIN = 140;
const ALL_MAX_PER_COUNTRY = 120;
const ALL_MAX_PER_HOTEL_MONTH = 1;

export interface AllCommitGuardInput {
  committedOrigins: ReadonlySet<string>;
  previousAllOfferCount: number;
  nextAllOfferCount: number;
}

export function shouldSkipAllCommit(input: AllCommitGuardInput): string | null {
  const missingTier1 = HOLIDAY_TIER1_ORIGIN_CODES.filter(
    (code) => !input.committedOrigins.has(code),
  );
  if (missingTier1.length > 0) {
    return `missing Tier-1 origin(s): ${missingTier1.join(', ')}`;
  }
  if (
    input.previousAllOfferCount >= MIN_PREVIOUS_ALL_FOR_GUARD &&
    input.nextAllOfferCount * 10 < input.previousAllOfferCount * 7
  ) {
    const minAllowed = Math.ceil(input.previousAllOfferCount * 0.7);
    return `ALL dropped >30% (${input.nextAllOfferCount} < ${minAllowed}, prev=${input.previousAllOfferCount})`;
  }
  return null;
}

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

export function sampleOriginCandidatesForAll(
  selected: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayScoredOffer[] {
  return selectStratifiedSnapshot(selected, ALL_CANDIDATES_PER_ORIGIN, 'all_sample', todayIso);
}

export function selectAllOriginSnapshot(
  allCandidates: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayScoredOffer[] {
  return selectStratifiedSnapshot(
    allCandidates,
    HOLIDAY_ALL_ORIGIN.snapshotCap,
    'all',
    todayIso,
    {
      maxPerCountry: ALL_MAX_PER_COUNTRY,
      maxPerHotelMonth: ALL_MAX_PER_HOTEL_MONTH,
    },
  );
}

export async function uploadAllAndCommitManifest(
  allCandidates: readonly HolidayScoredOffer[],
  uploads: OriginUploadSummary[],
  committedOrigins: ReadonlySet<string>,
  previousAllOfferCount: number,
  opts: HolidaysJobOptions,
): Promise<{ committed: boolean; skippedReason: string | null }> {
  const allSelected = selectAllOriginSnapshot(allCandidates, opts.todayIso);
  const skipReason = shouldSkipAllCommit({
    committedOrigins,
    previousAllOfferCount,
    nextAllOfferCount: allSelected.length,
  });
  if (skipReason) {
    log(`aborting ALL commit: ${skipReason}`);
    return { committed: false, skippedReason: skipReason };
  }
  const allUpload = await uploadOriginSnapshot(
    HOLIDAY_ALL_ORIGIN.code,
    allSelected.map(toWireOffer),
    opts,
  );
  if (allUpload) uploads.push(allUpload);
  await commitManifestSummary(uploads, opts);
  return { committed: true, skippedReason: null };
}

interface OriginRunAccumulator {
  uploads: OriginUploadSummary[];
  allCandidates: HolidayScoredOffer[];
  originErrors: string[];
  skippedOrigins: string[];
  committedOrigins: Set<string>;
}

function recordOriginRunResult(
  airport: HolidayAirportSpec,
  result: { selected: HolidayScoredOffer[]; upload: OriginUploadSummary | null; skippedReason: string | null },
  todayIso: string,
  acc: OriginRunAccumulator,
): void {
  if (result.skippedReason) {
    acc.skippedOrigins.push(`${airport.code}: ${result.skippedReason}`);
    return;
  }
  acc.allCandidates.push(...sampleOriginCandidatesForAll(result.selected, todayIso));
  if (!result.upload) return;
  acc.uploads.push(result.upload);
  acc.committedOrigins.add(airport.code);
}

async function runOriginSafely(
  db: HolidaysLocalDb,
  airport: HolidayAirportSpec,
  runDay: number,
  sliceErrors: number,
  previousOfferCount: number,
  opts: HolidaysJobOptions,
  acc: OriginRunAccumulator,
): Promise<void> {
  try {
    const result = await processOrigin(
      db,
      airport,
      runDay,
      sliceErrors,
      previousOfferCount,
      opts,
    );
    recordOriginRunResult(airport, result, opts.todayIso, acc);
  } catch (err) {
    const message = `${airport.code}: ${(err as Error).message}`;
    log(`ERROR origin commit failed (${message}); continuing remaining origins`);
    acc.originErrors.push(message);
  }
}

async function processEligibleOrigins(
  db: HolidaysLocalDb,
  airports: readonly HolidayAirportSpec[],
  runDay: number,
  sliceErrorsByOrigin: ReadonlyMap<string, number>,
  previousOfferCounts: ReadonlyMap<string, number>,
  opts: HolidaysJobOptions,
): Promise<OriginRunAccumulator> {
  const acc: OriginRunAccumulator = {
    uploads: [],
    allCandidates: [],
    originErrors: [],
    skippedOrigins: [],
    committedOrigins: new Set(),
  };
  for (const airport of airports) {
    await runOriginSafely(
      db,
      airport,
      runDay,
      sliceErrorsByOrigin.get(airport.code) ?? 0,
      previousOfferCounts.get(airport.code) ?? 0,
      opts,
      acc,
    );
  }
  return acc;
}

export async function runHolidaysJob(opts: HolidaysJobOptions): Promise<{
  wafBlocked: boolean;
  uploads: OriginUploadSummary[];
  originErrors: string[];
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
): Promise<{ wafBlocked: boolean; uploads: OriginUploadSummary[]; originErrors: string[] }> {
  const fetchImpl = opts.fetchImpl ?? fetch;
  const previousOfferCounts = await fetchPreviousOriginCounts(opts);
  clearStagedRawOffers(db.sqlite);
  const wakacje = new WakacjeProvider();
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
  const sliceErrorsByOrigin = countWakacjeErrorsByOrigin(wkRes.errors);
  log(
    `wakacje.pl done: reqs=${wkRes.requestsSent} offers=${wkRes.offersEmitted} waf=${wkRes.wafBlocked} completedOrigins=${completedOrigins.length} errors=${wkRes.errors.length}`,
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
    return { wafBlocked: wkRes.wafBlocked, uploads: [], originErrors: [] };
  }

  const runDay = epochDayFromIso(opts.todayIso);
  const { uploads, allCandidates, originErrors, committedOrigins } = await processEligibleOrigins(
    db,
    eligibleAirports,
    runDay,
    sliceErrorsByOrigin,
    previousOfferCounts,
    opts,
  );
  if (shouldCommitAllAndMeta(wkRes.wafBlocked, eligibleAirports)) {
    const previousAllCount = previousOfferCounts.get(HOLIDAY_ALL_ORIGIN.code) ?? 0;
    await uploadAllAndCommitManifest(allCandidates, uploads, committedOrigins, previousAllCount, opts);
  }
  if (originErrors.length > 0) {
    await snitchReport(opts.snitchEnv, 'panperyskop/holidays/origin-error', 'failed', {
      message: `${originErrors.length} origin upload(s) failed; remaining origins committed`,
      data: { originErrors: originErrors.slice(0, 10), uploadedCount: uploads.length },
    });
  }
  const pruned = pruneAndCheckpointHolidaysDb(db.sqlite, runDay, opts.nowMs);
  log(
    `complete: origins=${uploads.length} originErrors=${originErrors.length} prunedHist=${pruned.historyDeleted} wafBlocked=${wkRes.wafBlocked}`,
  );
  return { wafBlocked: wkRes.wafBlocked, uploads, originErrors };
}

export function resolveHolidaysEnvFile(
  repoDir: string,
  envFileOverride?: string | null,
): string {
  const override = envFileOverride?.trim();
  if (override) return override;
  return join(repoDir, 'admin', 'vps', '.env.holidays');
}

async function main(): Promise<void> {
  assertDirectNoProxy('holidays-job');
  const repoDir = findRepoDir(import.meta.url);
  const envFile = resolveHolidaysEnvFile(repoDir, process.env.ENV_FILE);
  if (!existsSync(envFile)) {
    throw new Error(`Missing holidays env file: ${envFile}`);
  }
  const env = loadVpsEnv(envFile);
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
