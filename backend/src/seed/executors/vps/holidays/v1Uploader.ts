import { createHash } from 'node:crypto';
import { HOLIDAY_ALL_ORIGIN, type HolidayAirportSpec } from '../../../../holidays/airports';
import { selectStratifiedSnapshot, toWireOffer } from '../../../../holidays/scoring';
import type { HolidayOfferWire, HolidayScoredOffer } from '../../../../holidays/types';
import { MAX_CHUNK_BYTES, MAX_CHUNK_OFFERS } from '../../../../holidays/urlSanitizer';
import { selectLegacyV1Offers } from '../../../../holidays/v2';
import {
  shouldCommitAllAndMeta,
  shouldSkipAllCommit,
  shouldSkipThinOriginCommit,
} from './guards';
import type { WorkerStateResponse } from './killSwitch';
import { logHolidays } from './log';
import type { HolidaysJobOptions, OfferChunk, OriginUploadSummary } from './types';

const WORKER_TIMEOUT_MS = 30_000;
const ALL_CANDIDATES_PER_ORIGIN = 140;
const ALL_MAX_PER_COUNTRY = 120;
const ALL_MAX_PER_HOTEL_MONTH = 1;

export type LegacyV1BaselineResult =
  | {
      ok: true;
      enabled: boolean;
      counts: Map<string, number>;
      stateBody: WorkerStateResponse | null;
    }
  | {
      ok: false;
      error: string;
    };

export interface LegacyOriginCommitResult {
  selected: HolidayScoredOffer[];
  upload: OriginUploadSummary | null;
  skippedReason: string | null;
}

interface ChunkBuilderState {
  chunks: OfferChunk[];
  current: HolidayOfferWire[];
  currentBytes: number;
  encoder: TextEncoder;
}

export function resolveLegacyV1UploadFlag(raw: string | undefined): boolean {
  const norm = raw?.trim().toLowerCase();
  return norm === '1' || norm === 'true';
}

export function isLegacyV1UploadEnabled(
  opts: Pick<HolidaysJobOptions, 'baseUrl' | 'token' | 'enableLegacyV1Upload'>,
): boolean {
  return (
    opts.enableLegacyV1Upload === true &&
    opts.baseUrl.trim().length > 0 &&
    opts.token.trim().length > 0
  );
}

function appendOfferToChunkState(state: ChunkBuilderState, offer: HolidayOfferWire): void {
  const itemBytes = state.encoder.encode(JSON.stringify(offer)).byteLength;
  const separator = state.current.length > 0 ? 1 : 0;
  const exceedsCount = state.current.length >= MAX_CHUNK_OFFERS;
  const exceedsBytes =
    state.current.length > 0 && state.currentBytes + separator + itemBytes > MAX_CHUNK_BYTES;
  if (exceedsCount || exceedsBytes) {
    state.chunks.push({
      idx: state.chunks.length,
      offers: state.current,
      rawBytes: state.currentBytes,
    });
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
    state.chunks.push({
      idx: state.chunks.length,
      offers: state.current,
      rawBytes: state.currentBytes,
    });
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

function recordOriginCount(
  counts: Map<string, number>,
  originCode: string | undefined,
  offerCount: number | undefined,
): void {
  if (typeof originCode !== 'string' || !originCode) return;
  const count = Number(offerCount ?? 0);
  if (Number.isFinite(count) && count >= 0) counts.set(originCode, count);
}

function parsePreviousOriginCounts(body: WorkerStateResponse): Map<string, number> {
  const counts = new Map<string, number>();
  const rows = Array.isArray(body.origins) ? body.origins : [];
  for (const row of rows) {
    recordOriginCount(counts, row.origin_code, row.offer_count);
  }
  return counts;
}

async function parseStateBaselineResponse(res: Response): Promise<LegacyV1BaselineResult> {
  if (!res.ok) {
    return { ok: false, error: `GET /admin/holidays/state returned HTTP ${res.status}` };
  }
  const parsed = (await res.json()) as unknown;
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, error: 'GET /admin/holidays/state returned non-object JSON' };
  }
  const body = parsed as WorkerStateResponse;
  if (!Array.isArray(body.origins)) {
    return { ok: false, error: 'GET /admin/holidays/state missing origins array' };
  }
  return {
    ok: true,
    enabled: true,
    counts: parsePreviousOriginCounts(body),
    stateBody: body,
  };
}

export async function fetchLegacyV1Baseline(
  opts: HolidaysJobOptions,
): Promise<LegacyV1BaselineResult> {
  if (opts.dryRun || !isLegacyV1UploadEnabled(opts)) {
    return { ok: true, enabled: false, counts: new Map(), stateBody: null };
  }
  const fetchImpl = opts.fetchImpl ?? fetch;
  try {
    const res = await fetchImpl(`${opts.baseUrl}/admin/holidays/state`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${opts.token}` },
      signal: AbortSignal.timeout(WORKER_TIMEOUT_MS),
    });
    return await parseStateBaselineResponse(res);
  } catch (err) {
    return { ok: false, error: (err as Error).message };
  }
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

export function sampleLegacyOriginCandidates(
  selected: readonly HolidayScoredOffer[],
  todayIso: string,
): HolidayScoredOffer[] {
  return selectLegacyV1Offers(selected, {
    todayIso,
    snapshotCap: ALL_CANDIDATES_PER_ORIGIN,
    v1CompatibleOnly: true,
  });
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

export async function commitLegacyOriginSnapshot(
  airport: HolidayAirportSpec,
  scored: readonly HolidayScoredOffer[],
  sliceErrors: number,
  previousOfferCount: number,
  opts: HolidaysJobOptions,
): Promise<LegacyOriginCommitResult> {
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
    logHolidays(`skipping legacy v1 commit for ${airport.code}: ${skipReason}`);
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
    logHolidays(`aborting ALL commit: ${skipReason}`);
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

export async function maybeCommitLegacyAll(
  wafBlocked: boolean,
  eligibleAirports: readonly HolidayAirportSpec[],
  allCandidates: readonly HolidayScoredOffer[],
  uploads: OriginUploadSummary[],
  committedOrigins: ReadonlySet<string>,
  previousOfferCounts: ReadonlyMap<string, number>,
  opts: HolidaysJobOptions,
  v1UploadActive: boolean,
): Promise<void> {
  if (!v1UploadActive || !isLegacyV1UploadEnabled(opts)) return;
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
