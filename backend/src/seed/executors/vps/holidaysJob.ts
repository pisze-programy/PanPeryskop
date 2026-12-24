#!/usr/bin/env node
import { createHash, type Hash } from 'node:crypto';
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import type { DatabaseSync } from 'node:sqlite';
import { isAllowedHolidayImageUrl, isAllowedHolidayOfferUrl } from '../../../config/holidayProviders';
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
  clearStagedScoredOffers,
  countStagedScoredOffers,
  DEFAULT_HOLIDAYS_DB_PATH,
  deleteStagedRawOffersForOriginMonth,
  getCachedImageCheck,
  IMAGE_CACHE_PERMANENT_FAIL_TTL_MS,
  IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS,
  IMAGE_CACHE_TTL_MS,
  iterateStagedScoredOffers,
  listStagedRawMonthsForOrigin,
  listStagedScoredAggregateDecades,
  listStagedScoredOriginMonths,
  loadStagedOffersForOrigin,
  loadStagedRawOffersForOriginMonth,
  loadStagedScoredAggregateDecade,
  loadStagedScoredOriginMonth,
  openHolidaysLocalDb,
  pruneAndCheckpointHolidaysDb,
  saveImageCheck,
  stageRawOfferBatch,
  stageScoredOfferBatch,
  type HolidaysLocalDb,
} from '../../../holidays/holidaysLocalDb';
import {
  epochDayFromIso,
  recordAndEvaluateBatch,
  type OfferHistoryEvaluation,
} from '../../../holidays/priceHistory';
import type {
  HolidayProvider,
  HolidayProviderContext,
  HolidayProviderResult,
} from '../../../holidays/provider';
import { DreamtoursProvider } from '../../../holidays/providers/dreamtoursProvider';
import { FLY_DEFAULT_PAGE_SIZE, FlyProvider } from '../../../holidays/providers/flyProvider';
import type { HolidayPlanMode } from '../../../holidays/providers/providerUtils';
import { RainbowProvider } from '../../../holidays/providers/rainbowProvider';
import { WakacjeTuiProvider } from '../../../holidays/providers/wakacjeTuiProvider';
import {
  scoreHolidayOffers,
  selectStratifiedSnapshot,
  toWireOffer,
} from '../../../holidays/scoring';
import type { HolidayOfferWire, HolidayRawOffer, HolidayScoredOffer } from '../../../holidays/types';
import { MAX_CHUNK_BYTES, MAX_CHUNK_OFFERS } from '../../../holidays/urlSanitizer';
import {
  createHolidayCdnPublisher,
  DEFAULT_HOLIDAYS_CDN_DIR,
  type HolidayCdnPruneResult,
  type HolidayCdnPublisher,
  type HolidayCdnPublishResult,
} from '../../../holidays/infra/cdnPublisher';
import {
  isLegacyV1CompatibleOffer,
  iterateHolidayV2ArtifactsFromSource,
  LEGACY_V1_ALLOWED_HOSTS,
  selectLegacyV1Offers,
  type HolidayV2OfferSource,
} from '../../../holidays/v2';
import { snitchReport, type SnitchEnv } from '../../alert';
import { todayWarsaw } from '../../core/dates';
import { loadVpsEnv } from './localDb';
import { assertDirectNoProxy } from './proxyGuard';
import { findRepoDir } from './runtime';

const IMAGE_HEAD_TIMEOUT_MS = 8_000;
const WORKER_TIMEOUT_MS = 30_000;
const IMAGE_CHECK_CONCURRENCY = 4;
const VALID_GENERATION_RE = /^[A-Za-z0-9_-]+$/;
const META_V2_GEN_HISTORY_KEY = 'v2_gen_history';
const META_V2_LAST_OFFER_COUNT_KEY = 'v2_last_offer_count';
const V2_KEPT_GENERATIONS = 2;
const MIN_PREVIOUS_V2_OFFERS_FOR_GUARD = 100;
const SCORED_STREAM_BATCH_SIZE = 2_000;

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

export interface HolidaysProviderLanes {
  laneA: readonly HolidayProvider[];
  laneB: readonly HolidayProvider[];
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
  sleepMs?: (ms: number) => Promise<void>;
  planMode?: HolidayPlanMode;
  providers?: readonly HolidayProvider[] | HolidaysProviderLanes;
  cdnPublisher?: HolidayCdnPublisher;
  cdnEnv?: Readonly<Record<string, string | undefined>>;
  v2Generation?: string;
}

export interface OriginProcessResult {
  scored: HolidayScoredOffer[];
  selected: HolidayScoredOffer[];
  upload: OriginUploadSummary | null;
  skippedReason: string | null;
}

export interface HolidaysJobResult {
  wafBlocked: boolean;
  uploads: OriginUploadSummary[];
  originErrors: string[];
  providerResults: HolidayProviderResult[];
  v2Publish: HolidayCdnPublishResult | null;
  v2Prune: HolidayCdnPruneResult | null;
}

export interface V2PublishGuardInput {
  previousOfferCount: number;
  nextOfferCount: number;
  hasPreviousGeneration: boolean;
  providerResults: readonly HolidayProviderResult[];
}

function log(message: string): void {
  console.log(`[holidays-job] ${new Date().toISOString()} ${message}`);
}

export function resolvePlanMode(raw: string | undefined): HolidayPlanMode {
  return raw?.trim().toLowerCase() === 'plan_a' ? 'plan_a' : 'plan_b';
}

export function createPlanBProviderLanes(
  planMode: HolidayPlanMode = 'plan_b',
): HolidaysProviderLanes {
  return {
    laneA: [new FlyProvider({ planMode, pageSize: FLY_DEFAULT_PAGE_SIZE })],
    laneB: [
      new RainbowProvider(),
      new DreamtoursProvider(),
      new WakacjeTuiProvider(),
    ],
  };
}

export function resolveProviderLanes(opts: HolidaysJobOptions): HolidaysProviderLanes {
  if (!opts.providers) {
    return createPlanBProviderLanes(opts.planMode ?? 'plan_b');
  }
  if (Array.isArray(opts.providers)) {
    return {
      laneA: opts.providers.slice(0, 1),
      laneB: opts.providers.slice(1),
    };
  }
  return opts.providers as HolidaysProviderLanes;
}

function isValidRawOfferUrl(offer: HolidayRawOffer): boolean {
  return (
    isAllowedHolidayOfferUrl(offer.offerUrl, offer.sourceHost) &&
    isAllowedHolidayImageUrl(offer.imageUrl)
  );
}

function stageValidOfferBatch(sqlite: DatabaseSync, batch: readonly HolidayRawOffer[]): void {
  const valid = batch.filter(isValidRawOfferUrl);
  if (valid.length === 0) return;
  stageRawOfferBatch(sqlite, valid);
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

async function uploadOriginChunks(
  originCode: string,
  generation: string,
  chunks: readonly OfferChunk[],
  opts: HolidaysJobOptions,
  fetchImpl: typeof fetch,
): Promise<void> {
  for (const chunk of chunks) {
    await postWorkerJson(
      `${opts.baseUrl}/admin/holidays/origins/${originCode}/chunks/${chunk.idx}`,
      opts.token,
      { generation, offers: chunk.offers },
      fetchImpl,
    );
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
  await uploadOriginChunks(originCode, generation, chunks, opts, fetchImpl);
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

export function isLegacyV1UploadEnabled(opts: Pick<HolidaysJobOptions, 'baseUrl' | 'token'>): boolean {
  return opts.baseUrl.trim().length > 0 && opts.token.trim().length > 0;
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

function recordOriginCount(
  counts: Map<string, number>,
  originCode: string | undefined,
  offerCount: number | undefined,
): void {
  if (typeof originCode !== 'string' || !originCode) return;
  const count = Number(offerCount ?? 0);
  if (Number.isFinite(count) && count >= 0) counts.set(originCode, count);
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

async function parsePreviousStateResponse(res: Response): Promise<Map<string, number>> {
  if (!res.ok) {
    log(`WARN: state fetch returned ${res.status}; thin-snapshot guard has no baseline`);
    return new Map();
  }
  const body = (await res.json()) as {
    origins?: Array<{ origin_code?: string; offer_count?: number }>;
  };
  return parsePreviousOriginCounts(body);
}

async function fetchPreviousOriginCounts(opts: HolidaysJobOptions): Promise<Map<string, number>> {
  if (opts.dryRun || !isLegacyV1UploadEnabled(opts)) return new Map();
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${opts.baseUrl}/admin/holidays/state`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${opts.token}` },
      signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
    });
    return await parsePreviousStateResponse(res);
  } catch (err) {
    log(`WARN: state fetch failed (${(err as Error).message}); thin-snapshot guard has no baseline`);
    return new Map();
  }
}

async function verifyRawOfferSlice(
  db: HolidaysLocalDb,
  rawOffers: readonly HolidayRawOffer[],
  opts: HolidaysJobOptions,
): Promise<HolidayRawOffer[]> {
  const stage1 = dedupStage1ExactSource(rawOffers).filter(isValidRawOfferUrl);
  return verifyOfferImages(
    db,
    stage1,
    opts.nowMs,
    opts.skipImageHead,
    opts.fetchImpl ?? fetch,
  );
}

function attachOriginPriceHistory(
  db: HolidaysLocalDb,
  verified: readonly HolidayRawOffer[],
  runDay: number,
  nowMs: number,
): HolidayScoredOffer[] {
  const evalMap = recordAndEvaluateBatch(db.sqlite, verified, runDay, nowMs);
  return verified
    .map((offer) => attachHistoryEvaluation(offer, evalMap))
    .filter((offer): offer is HolidayScoredOffer => offer !== null);
}

async function scoreRawOffersSlice(
  db: HolidaysLocalDb,
  rawOffers: readonly HolidayRawOffer[],
  runDay: number,
  opts: HolidaysJobOptions,
): Promise<HolidayScoredOffer[]> {
  if (rawOffers.length === 0) return [];
  const verified = await verifyRawOfferSlice(db, rawOffers, opts);
  const withHistory = attachOriginPriceHistory(db, verified, runDay, opts.nowMs);
  const deduped = dedupStage3CrossSource(dedupStage2MultiOperator(withHistory));
  return scoreHolidayOffers(deduped, opts.todayIso);
}

export async function scoreOriginOffers(
  db: HolidaysLocalDb,
  airport: HolidayAirportSpec,
  runDay: number,
  opts: HolidaysJobOptions,
): Promise<HolidayScoredOffer[]> {
  const staged = loadStagedOffersForOrigin(db.sqlite, airport.code);
  return scoreRawOffersSlice(db, staged, runDay, opts);
}

function updateContentHashForBatch(hash: Hash, scored: readonly HolidayScoredOffer[]): void {
  for (const offer of scored) {
    hash.update(`${offer.sourceHost}:${offer.sourceOfferId}:${offer.pricePln}|`);
  }
}

async function scoreAndStageOriginMonth(
  db: HolidaysLocalDb,
  originCode: string,
  yearMonth: string,
  runDay: number,
  opts: HolidaysJobOptions,
  v1Candidates: HolidayScoredOffer[],
  v2Hasher: Hash,
): Promise<number> {
  const rawSlice = loadStagedRawOffersForOriginMonth(db.sqlite, originCode, yearMonth);
  const scoredSlice = await scoreRawOffersSlice(db, rawSlice, runDay, opts);
  stageScoredOfferBatch(db.sqlite, scoredSlice);
  deleteStagedRawOffersForOriginMonth(db.sqlite, originCode, yearMonth);
  updateContentHashForBatch(v2Hasher, scoredSlice);
  v1Candidates.push(...scoredSlice.filter(isLegacyV1CompatibleOffer));
  return scoredSlice.length;
}

async function stageScoredOriginOffers(
  db: HolidaysLocalDb,
  airport: HolidayAirportSpec,
  runDay: number,
  opts: HolidaysJobOptions,
  v2Hasher: Hash,
): Promise<{ scoredCount: number; v1Candidates: HolidayScoredOffer[] }> {
  const months = listStagedRawMonthsForOrigin(db.sqlite, airport.code);
  const v1Candidates: HolidayScoredOffer[] = [];
  let scoredCount = 0;
  for (const yearMonth of months) {
    scoredCount += await scoreAndStageOriginMonth(
      db,
      airport.code,
      yearMonth,
      runDay,
      opts,
      v1Candidates,
      v2Hasher,
    );
  }
  return { scoredCount, v1Candidates };
}

async function commitLegacyOriginSnapshot(
  airport: HolidayAirportSpec,
  scored: readonly HolidayScoredOffer[],
  sliceErrors: number,
  previousOfferCount: number,
  opts: HolidaysJobOptions,
): Promise<Omit<OriginProcessResult, 'scored'>> {
  const selected = selectLegacyV1Offers(scored, {
    todayIso: opts.todayIso,
    snapshotCap: airport.snapshotCap,
    v1CompatibleOnly: true,
  });
  if (!isLegacyV1UploadEnabled(opts)) {
    return { selected, upload: null, skippedReason: null };
  }
  const skipReason = shouldSkipThinOriginCommit(sliceErrors, previousOfferCount, selected.length);
  if (skipReason) {
    log(`skipping legacy v1 commit for ${airport.code}: ${skipReason}`);
    return { selected: [], upload: null, skippedReason: skipReason };
  }
  if (selected.length === 0) return { selected: [], upload: null, skippedReason: null };
  const wireOffers = selected.map(toWireOffer);
  const upload = await uploadOriginSnapshot(airport.code, wireOffers, opts);
  return { selected, upload, skippedReason: null };
}

export async function processOrigin(
  db: HolidaysLocalDb,
  airport: HolidayAirportSpec,
  runDay: number,
  sliceErrors: number,
  previousOfferCount: number,
  opts: HolidaysJobOptions,
): Promise<OriginProcessResult> {
  const scored = await scoreOriginOffers(db, airport, runDay, opts);
  const legacy = await commitLegacyOriginSnapshot(
    airport,
    scored,
    sliceErrors,
    previousOfferCount,
    opts,
  );
  return { scored, ...legacy };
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

export function shouldSkipV2Publish(input: V2PublishGuardInput): string | null {
  if (input.nextOfferCount <= 0) {
    return 'zero eligible v2 offers';
  }
  const flyResult = input.providerResults.find((res) => res.host === 'fly.pl');
  const flyFailedZero =
    flyResult !== undefined &&
    flyResult.offersEmitted === 0 &&
    (flyResult.wafBlocked || flyResult.errors.length > 0);
  if (flyFailedZero && input.hasPreviousGeneration) {
    return 'primary fly.pl failed or WAF-blocked with 0 offers while prior v2 generation exists';
  }
  if (
    input.previousOfferCount >= MIN_PREVIOUS_V2_OFFERS_FOR_GUARD &&
    input.nextOfferCount * 10 < input.previousOfferCount * 5
  ) {
    const minAllowed = Math.ceil(input.previousOfferCount * 0.5);
    return `v2 offer count dropped >50% (${input.nextOfferCount} < ${minAllowed}, prev=${input.previousOfferCount})`;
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

function selectLegacyAllOriginOffers(
  allCandidates: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayScoredOffer[] {
  return selectLegacyV1Offers(allCandidates, {
    todayIso,
    snapshotCap: HOLIDAY_ALL_ORIGIN.snapshotCap,
    v1CompatibleOnly: true,
    maxPerHotelMonth: ALL_MAX_PER_HOTEL_MONTH,
  });
}

export async function uploadAllAndCommitManifest(
  allCandidates: readonly HolidayScoredOffer[],
  uploads: OriginUploadSummary[],
  committedOrigins: ReadonlySet<string>,
  previousAllOfferCount: number,
  opts: HolidaysJobOptions,
): Promise<{ committed: boolean; skippedReason: string | null }> {
  const allSelected = selectLegacyAllOriginOffers(allCandidates, opts.todayIso);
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
  v2OfferCount: number;
  v2Hasher: Hash;
  uploads: OriginUploadSummary[];
  allCandidates: HolidayScoredOffer[];
  originErrors: string[];
  skippedOrigins: string[];
  committedOrigins: Set<string>;
}

function sampleLegacyOriginCandidates(
  selected: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayScoredOffer[] {
  return selectLegacyV1Offers(selected, {
    todayIso,
    snapshotCap: ALL_CANDIDATES_PER_ORIGIN,
    v1CompatibleOnly: true,
  });
}

function recordLegacyOriginResult(
  airport: HolidayAirportSpec,
  result: Omit<OriginProcessResult, 'scored'>,
  todayIso: string,
  acc: OriginRunAccumulator,
): void {
  if (result.skippedReason) {
    acc.skippedOrigins.push(`${airport.code}: ${result.skippedReason}`);
    return;
  }
  acc.allCandidates.push(...sampleLegacyOriginCandidates(result.selected, todayIso));
  if (!result.upload) return;
  acc.uploads.push(result.upload);
  acc.committedOrigins.add(airport.code);
}

async function runLegacyOriginCommitSafely(
  airport: HolidayAirportSpec,
  v1Candidates: readonly HolidayScoredOffer[],
  sliceErrors: number,
  previousOfferCount: number,
  opts: HolidaysJobOptions,
  acc: OriginRunAccumulator,
): Promise<void> {
  try {
    const legacy = await commitLegacyOriginSnapshot(
      airport,
      v1Candidates,
      sliceErrors,
      previousOfferCount,
      opts,
    );
    recordLegacyOriginResult(airport, legacy, opts.todayIso, acc);
  } catch (err) {
    const message = `${airport.code}: ${(err as Error).message}`;
    log(`ERROR legacy origin commit failed (${message}); continuing remaining origins`);
    acc.originErrors.push(message);
  }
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
  let staged: { scoredCount: number; v1Candidates: HolidayScoredOffer[] };
  try {
    staged = await stageScoredOriginOffers(db, airport, runDay, opts, acc.v2Hasher);
  } catch (err) {
    const message = `${airport.code}: ${(err as Error).message}`;
    log(`ERROR origin scoring failed (${message}); continuing remaining origins`);
    acc.originErrors.push(message);
    return;
  }
  acc.v2OfferCount += staged.scoredCount;
  await runLegacyOriginCommitSafely(
    airport,
    staged.v1Candidates,
    sliceErrors,
    previousOfferCount,
    opts,
    acc,
  );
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
    v2OfferCount: 0,
    v2Hasher: createHash('sha256'),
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

function logProviderResult(result: HolidayProviderResult): void {
  const completedCount = result.completedOrigins?.length ?? 0;
  log(
    `${result.host} done: reqs=${result.requestsSent} offers=${result.offersEmitted} waf=${result.wafBlocked} completedOrigins=${completedCount} errors=${result.errors.length}`,
  );
}

async function runSingleProvider(
  provider: HolidayProvider,
  ctx: HolidayProviderContext,
): Promise<HolidayProviderResult> {
  try {
    const result = await provider.fetchOffers(ctx);
    logProviderResult(result);
    return result;
  } catch (err) {
    const message = (err as Error).message;
    log(`ERROR provider ${provider.host} threw: ${message}`);
    return {
      host: provider.host,
      requestsSent: 0,
      offersEmitted: 0,
      wafBlocked: false,
      errors: [message],
      completedOrigins: [],
    };
  }
}

async function runProviderLane(
  providers: readonly HolidayProvider[],
  ctx: HolidayProviderContext,
): Promise<HolidayProviderResult[]> {
  const results: HolidayProviderResult[] = [];
  for (const provider of providers) {
    results.push(await runSingleProvider(provider, ctx));
  }
  return results;
}

async function runPlanBProviders(
  db: HolidaysLocalDb,
  opts: HolidaysJobOptions,
): Promise<HolidayProviderResult[]> {
  const lanes = resolveProviderLanes(opts);
  const ctx: HolidayProviderContext = {
    todayIso: opts.todayIso,
    fetchImpl: opts.fetchImpl ?? fetch,
    sleepMs: opts.sleepMs,
    onOfferBatch: (batch) => {
      stageValidOfferBatch(db.sqlite, batch);
    },
    onWafBlock: (host, status, xIsBot) => {
      log(`WAF block detected on ${host} (status=${status}, x-is-bot=${xIsBot ?? 'none'})`);
    },
  };
  const [laneAResults, laneBResults] = await Promise.all([
    runProviderLane(lanes.laneA, ctx),
    runProviderLane(lanes.laneB, ctx),
  ]);
  return [...laneAResults, ...laneBResults];
}

function collectUnionCompletedOrigins(results: readonly HolidayProviderResult[]): string[] {
  return [...new Set(results.flatMap((res) => res.completedOrigins ?? []))];
}

function collectLegacyV1SliceErrors(
  results: readonly HolidayProviderResult[],
): Map<string, number> {
  const v1Errors = results
    .filter((res) => LEGACY_V1_ALLOWED_HOSTS.has(res.host))
    .flatMap((res) => res.errors);
  return countWakacjeErrorsByOrigin(v1Errors);
}

async function reportWafBlocksIfNeeded(
  results: readonly HolidayProviderResult[],
  completedOrigins: readonly string[],
  snitchEnv: SnitchEnv,
): Promise<boolean> {
  const blocked = results.filter((res) => res.wafBlocked);
  if (blocked.length === 0) return false;
  const hosts = blocked.map((res) => res.host);
  const requestsSent = blocked.reduce((sum, res) => sum + res.requestsSent, 0);
  const errors = blocked.flatMap((res) => res.errors).slice(0, 10);
  await snitchReport(snitchEnv, 'panperyskop/holidays/waf-block', 'failed', {
    message: `WAF block detected on ${hosts.join(', ')}; committing completed origins only`,
    data: { hosts, requestsSent, completedOrigins, errors },
  });
  return true;
}

function ensureHolidaysMetaTable(sqlite: DatabaseSync): void {
  sqlite.exec(
    `CREATE TABLE IF NOT EXISTS local_holidays_meta (
       key TEXT PRIMARY KEY,
       value TEXT NOT NULL,
       updated_at INTEGER NOT NULL
     );`,
  );
}

function readHolidaysMetaValue(sqlite: DatabaseSync, key: string): string | undefined {
  ensureHolidaysMetaTable(sqlite);
  const row = sqlite
    .prepare('SELECT value FROM local_holidays_meta WHERE key = ?')
    .get(key) as { value?: string } | undefined;
  return row?.value;
}

function saveHolidaysMetaValue(
  sqlite: DatabaseSync,
  key: string,
  value: string,
  nowMs: number,
): void {
  ensureHolidaysMetaTable(sqlite);
  sqlite
    .prepare(
      `INSERT INTO local_holidays_meta (key, value, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = excluded.updated_at`,
    )
    .run(key, value, nowMs);
}

function extractValidGenerations(parsed: unknown): string[] {
  if (!Array.isArray(parsed)) return [];
  return parsed.filter(
    (item): item is string => typeof item === 'string' && VALID_GENERATION_RE.test(item),
  );
}

function parseGenHistoryJson(raw: string | undefined): string[] {
  if (!raw) return [];
  try {
    return extractValidGenerations(JSON.parse(raw) as unknown);
  } catch {
    return [];
  }
}

function readStoredGenHistory(sqlite: DatabaseSync): string[] {
  return parseGenHistoryJson(readHolidaysMetaValue(sqlite, META_V2_GEN_HISTORY_KEY));
}

function saveStoredGenHistory(
  sqlite: DatabaseSync,
  history: readonly string[],
  nowMs: number,
): void {
  saveHolidaysMetaValue(sqlite, META_V2_GEN_HISTORY_KEY, JSON.stringify(history), nowMs);
}

function readStoredV2OfferCount(sqlite: DatabaseSync): number | null {
  const raw = readHolidaysMetaValue(sqlite, META_V2_LAST_OFFER_COUNT_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed >= 0 ? Math.floor(parsed) : null;
}

function saveStoredV2OfferCount(
  sqlite: DatabaseSync,
  offerCount: number,
  nowMs: number,
): void {
  saveHolidaysMetaValue(sqlite, META_V2_LAST_OFFER_COUNT_KEY, String(Math.floor(offerCount)), nowMs);
}

interface LocalManifestSnapshot {
  gen: string | null;
  totalOffers: number | null;
}

function readLocalManifestSnapshot(
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
): LocalManifestSnapshot {
  if (!cdnEnv) return { gen: null, totalOffers: null };
  const mode = (cdnEnv.HOLIDAYS_CDN_MODE ?? 'local').trim().toLowerCase();
  if (mode !== 'local') return { gen: null, totalOffers: null };
  const cdnDir = cdnEnv.HOLIDAYS_CDN_DIR?.trim() || DEFAULT_HOLIDAYS_CDN_DIR;
  const manifestPath = join(cdnDir, 'manifest.json');
  if (!existsSync(manifestPath)) return { gen: null, totalOffers: null };
  try {
    const parsed = JSON.parse(readFileSync(manifestPath, 'utf8')) as {
      gen?: unknown;
      totalOffers?: unknown;
    };
    const rawGen = typeof parsed.gen === 'string' ? parsed.gen.trim() : '';
    const gen = VALID_GENERATION_RE.test(rawGen) ? rawGen : null;
    const rawTotal = Number(parsed.totalOffers);
    const totalOffers = Number.isFinite(rawTotal) && rawTotal >= 0 ? Math.floor(rawTotal) : null;
    return { gen, totalOffers };
  } catch {
    return { gen: null, totalOffers: null };
  }
}

function resolvePreviousGenerations(
  sqlite: DatabaseSync,
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
): string[] {
  const stored = readStoredGenHistory(sqlite);
  if (stored.length > 0) return stored;
  const localSnap = readLocalManifestSnapshot(cdnEnv);
  return localSnap.gen ? [localSnap.gen] : [];
}

function resolvePreviousV2OfferCount(
  sqlite: DatabaseSync,
  cdnEnv: Readonly<Record<string, string | undefined>> | undefined,
): number {
  const stored = readStoredV2OfferCount(sqlite);
  if (stored !== null) return stored;
  return readLocalManifestSnapshot(cdnEnv).totalOffers ?? 0;
}

export function computeKeptGenerations(
  currentGen: string,
  previousGens: readonly string[],
): string[] {
  return [currentGen, ...previousGens.filter((gen) => gen !== currentGen)].slice(
    0,
    V2_KEPT_GENERATIONS,
  );
}

function formatUtcGenerationStamp(nowMs: number): string {
  return new Date(nowMs)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function computeV2ContentHash(offers: readonly HolidayScoredOffer[]): string {
  const hash = createHash('sha256');
  updateContentHashForBatch(hash, offers);
  return hash.digest('hex').slice(0, 8);
}

function validateExplicitGeneration(explicit: string): string {
  if (!VALID_GENERATION_RE.test(explicit)) {
    throw new Error(`Invalid v2Generation value: ${explicit}`);
  }
  return explicit;
}

function resolveV2GenerationFromHash(
  contentHashHex: string,
  opts: Pick<HolidaysJobOptions, 'nowMs' | 'v2Generation'>,
): string {
  const explicit = opts.v2Generation?.trim();
  if (explicit) return validateExplicitGeneration(explicit);
  return `${formatUtcGenerationStamp(opts.nowMs)}-${contentHashHex}`;
}

export function resolveV2Generation(
  offers: readonly HolidayScoredOffer[],
  opts: Pick<HolidaysJobOptions, 'nowMs' | 'v2Generation'>,
): string {
  return resolveV2GenerationFromHash(computeV2ContentHash(offers), opts);
}

function computeArtifactEtag(jsonString: string): string {
  const digest = createHash('sha256').update(jsonString).digest('hex').slice(0, 16);
  return `"${digest}"`;
}

function resolveCdnPublisher(opts: HolidaysJobOptions): HolidayCdnPublisher | null {
  if (opts.dryRun) return null;
  if (opts.cdnPublisher) return opts.cdnPublisher;
  if (opts.cdnEnv) return createHolidayCdnPublisher(opts.cdnEnv);
  if (process.env.HOLIDAYS_CDN_MODE || process.env.HOLIDAYS_CDN_DIR) {
    return createHolidayCdnPublisher(process.env);
  }
  return null;
}

function createSqliteV2OfferSource(sqlite: DatabaseSync): HolidayV2OfferSource {
  return {
    iterateAllBatches: () => iterateStagedScoredOffers(sqlite, SCORED_STREAM_BATCH_SIZE),
    listOriginMonths: (origin) => listStagedScoredOriginMonths(sqlite, origin),
    loadOriginMonth: (origin, yearMonth) =>
      loadStagedScoredOriginMonth(sqlite, origin, yearMonth),
    listAggregateDecades: (pl15Only) => listStagedScoredAggregateDecades(sqlite, pl15Only),
    loadAggregateDecade: (yearMonth, decade, pl15Only) =>
      loadStagedScoredAggregateDecade(sqlite, yearMonth, decade, pl15Only),
  };
}

async function reportV2PublishGuardAbort(
  guardReason: string,
  previousOfferCount: number,
  nextOfferCount: number,
  previousGens: readonly string[],
  snitchEnv: SnitchEnv,
): Promise<void> {
  log(`aborting v2 CDN publish: ${guardReason}`);
  if (nextOfferCount === 0 && previousGens.length === 0) return;
  await snitchReport(snitchEnv, 'panperyskop/holidays/v2-publish-guard', 'failed', {
    message: `Aborted v2 CDN publish to preserve live catalog: ${guardReason}`,
    data: { guardReason, previousOfferCount, nextOfferCount, previousGens },
  });
}

async function publishV2Shards(
  db: HolidaysLocalDb,
  contentHashHex: string,
  providerResults: readonly HolidayProviderResult[],
  opts: HolidaysJobOptions,
): Promise<{ publish: HolidayCdnPublishResult | null; prune: HolidayCdnPruneResult | null }> {
  const publisher = resolveCdnPublisher(opts);
  if (!publisher) return { publish: null, prune: null };

  const nextOfferCount = countStagedScoredOffers(db.sqlite);
  const previousGens = resolvePreviousGenerations(db.sqlite, opts.cdnEnv);
  const previousOfferCount = resolvePreviousV2OfferCount(db.sqlite, opts.cdnEnv);
  const guardReason = shouldSkipV2Publish({
    previousOfferCount,
    nextOfferCount,
    hasPreviousGeneration: previousGens.length > 0,
    providerResults,
  });
  if (guardReason) {
    await reportV2PublishGuardAbort(
      guardReason,
      previousOfferCount,
      nextOfferCount,
      previousGens,
      opts.snitchEnv,
    );
    return { publish: null, prune: null };
  }

  const gen = resolveV2GenerationFromHash(contentHashHex, opts);
  const source = createSqliteV2OfferSource(db.sqlite);
  const artifacts = iterateHolidayV2ArtifactsFromSource(source, {
    gen,
    todayIso: opts.todayIso,
    updatedAt: opts.nowMs,
    computeEtag: computeArtifactEtag,
  });
  const publish = await publisher.publishGeneration(gen, artifacts);
  const keepGens = computeKeptGenerations(gen, previousGens);
  saveStoredGenHistory(db.sqlite, keepGens, opts.nowMs);
  saveStoredV2OfferCount(db.sqlite, nextOfferCount, opts.nowMs);
  const prune = await publisher.pruneOldGenerations(keepGens);
  log(
    `v2 CDN published: gen=${publish.generation} files=${publish.filesPublished} rawBytes=${publish.rawBytes} gzipBytes=${publish.gzipBytes} pruned=${prune.deletedCount}`,
  );
  return { publish, prune };
}

async function maybeCommitLegacyAll(
  wafBlocked: boolean,
  eligibleAirports: readonly HolidayAirportSpec[],
  allCandidates: readonly HolidayScoredOffer[],
  uploads: OriginUploadSummary[],
  committedOrigins: ReadonlySet<string>,
  previousOfferCounts: ReadonlyMap<string, number>,
  opts: HolidaysJobOptions,
): Promise<void> {
  if (!isLegacyV1UploadEnabled(opts)) return;
  if (!shouldCommitAllAndMeta(wafBlocked, eligibleAirports)) return;
  const previousAllCount = previousOfferCounts.get(HOLIDAY_ALL_ORIGIN.code) ?? 0;
  await uploadAllAndCommitManifest(
    allCandidates,
    uploads,
    committedOrigins,
    previousAllCount,
    opts,
  );
}

async function reportOriginErrorsIfNeeded(
  originErrors: readonly string[],
  uploadedCount: number,
  snitchEnv: SnitchEnv,
): Promise<void> {
  if (originErrors.length === 0) return;
  await snitchReport(snitchEnv, 'panperyskop/holidays/origin-error', 'failed', {
    message: `${originErrors.length} origin upload(s) failed; remaining origins committed`,
    data: { originErrors: originErrors.slice(0, 10), uploadedCount },
  });
}

export async function runHolidaysJob(opts: HolidaysJobOptions): Promise<HolidaysJobResult> {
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
): Promise<HolidaysJobResult> {
  const previousOfferCounts = await fetchPreviousOriginCounts(opts);
  clearStagedRawOffers(db.sqlite);
  clearStagedScoredOffers(db.sqlite);
  const providerResults = await runPlanBProviders(db, opts);
  const completedOrigins = collectUnionCompletedOrigins(providerResults);
  const v1SliceErrorsByOrigin = collectLegacyV1SliceErrors(providerResults);
  const wafBlocked = await reportWafBlocksIfNeeded(providerResults, completedOrigins, opts.snitchEnv);
  const eligibleAirports = selectAirportsForCommit(wafBlocked, completedOrigins);
  if (eligibleAirports.length === 0) {
    return {
      wafBlocked,
      uploads: [],
      originErrors: [],
      providerResults,
      v2Publish: null,
      v2Prune: null,
    };
  }

  const runDay = epochDayFromIso(opts.todayIso);
  const acc = await processEligibleOrigins(
    db,
    eligibleAirports,
    runDay,
    v1SliceErrorsByOrigin,
    previousOfferCounts,
    opts,
  );
  await maybeCommitLegacyAll(
    wafBlocked,
    eligibleAirports,
    acc.allCandidates,
    acc.uploads,
    acc.committedOrigins,
    previousOfferCounts,
    opts,
  );
  acc.allCandidates.length = 0;
  clearStagedRawOffers(db.sqlite);
  const contentHashHex = acc.v2Hasher.digest('hex').slice(0, 8);
  const { publish: v2Publish, prune: v2Prune } = await publishV2Shards(
    db,
    contentHashHex,
    providerResults,
    opts,
  );
  await reportOriginErrorsIfNeeded(acc.originErrors, acc.uploads.length, opts.snitchEnv);
  const pruned = pruneAndCheckpointHolidaysDb(db.sqlite, runDay, opts.nowMs);
  log(
    `complete: origins=${acc.uploads.length} v2Offers=${acc.v2OfferCount} originErrors=${acc.originErrors.length} prunedHist=${pruned.historyDeleted} wafBlocked=${wafBlocked}`,
  );
  return {
    wafBlocked,
    uploads: acc.uploads,
    originErrors: acc.originErrors,
    providerResults,
    v2Publish,
    v2Prune,
  };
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
  if (!isLegacyV1UploadEnabled({ baseUrl, token })) {
    log('legacy v1 D1 upload skipped (BASE_URL or HOLIDAYS_VPS_TOKEN not set)');
  }
  const result = await runHolidaysJob({
    baseUrl,
    token,
    dbPath: env.HOLIDAYS_DB_PATH ?? DEFAULT_HOLIDAYS_DB_PATH,
    todayIso: todayWarsaw(),
    nowMs: Date.now(),
    dryRun,
    skipImageHead,
    planMode: resolvePlanMode(env.HOLIDAYS_PLAN_MODE),
    cdnEnv: env,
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
