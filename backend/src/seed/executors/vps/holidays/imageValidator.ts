import process from 'node:process';
import {
  getCachedImageCheck,
  IMAGE_CACHE_PERMANENT_FAIL_TTL_MS,
  IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS,
  IMAGE_CACHE_TTL_MS,
  saveImageCheck,
  type HolidaysLocalDb,
} from '../../../../holidays/holidaysLocalDb';
import type { HolidaysJobOptions } from './types';

export const DEFAULT_IMAGE_HEAD_BUDGET = 1_000;
const IMAGE_HEAD_TIMEOUT_MS = 8_000;
const IMAGE_CHECK_CONCURRENCY = 4;

export interface ImageProbeResult {
  ok: boolean;
  permanentFail: boolean;
  ttlMs: number;
}

export interface ImageValidationState {
  remainingBudget: number;
  probedCount: number;
  droppedCachedCount: number;
  droppedProbedCount: number;
  transientUrls: Set<string>;
}

function isTruthyFlag(raw: string | undefined): boolean {
  const norm = raw?.trim().toLowerCase();
  return norm === '1' || norm === 'true';
}

function parseNonNegativeBudget(raw: string | undefined): number | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed < 0) return null;
  return Math.floor(parsed);
}

export function resolveImageHeadBudget(
  opts: Pick<HolidaysJobOptions, 'skipImageHead' | 'imageHeadBudget' | 'cdnEnv'>,
): number {
  if (opts.skipImageHead) return 0;
  const skipEnv = opts.cdnEnv?.HOLIDAYS_SKIP_IMAGE_HEAD ?? process.env.HOLIDAYS_SKIP_IMAGE_HEAD;
  if (isTruthyFlag(skipEnv)) return 0;
  if (opts.imageHeadBudget !== undefined) {
    return Math.max(0, Math.floor(opts.imageHeadBudget));
  }
  const envBudget =
    parseNonNegativeBudget(opts.cdnEnv?.HOLIDAYS_IMAGE_HEAD_BUDGET) ??
    parseNonNegativeBudget(process.env.HOLIDAYS_IMAGE_HEAD_BUDGET);
  return envBudget ?? DEFAULT_IMAGE_HEAD_BUDGET;
}

export function createImageValidationState(budget: number): ImageValidationState {
  return {
    remainingBudget: Math.max(0, Math.floor(budget)),
    probedCount: 0,
    droppedCachedCount: 0,
    droppedProbedCount: 0,
    transientUrls: new Set<string>(),
  };
}

export function classifyImageProbeStatus(status: number): ImageProbeResult {
  if (status === 200) {
    return { ok: true, permanentFail: false, ttlMs: IMAGE_CACHE_TTL_MS };
  }
  if (status === 404 || status === 410) {
    return { ok: false, permanentFail: true, ttlMs: IMAGE_CACHE_PERMANENT_FAIL_TTL_MS };
  }
  return { ok: false, permanentFail: false, ttlMs: IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS };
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
    return { ok: false, permanentFail: false, ttlMs: IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS };
  }
}

function classifyCachedImageUrl(
  db: HolidaysLocalDb,
  url: string,
  nowMs: number,
  state: ImageValidationState,
  droppedUrls: Set<string>,
  uncachedUrls: string[],
): void {
  const cached = getCachedImageCheck(db.sqlite, url, nowMs);
  if (cached === false) {
    droppedUrls.add(url);
    state.droppedCachedCount += 1;
    return;
  }
  if (cached === true || state.transientUrls.has(url)) return;
  uncachedUrls.push(url);
}

function partitionCachedImages(
  db: HolidaysLocalDb,
  uniqueUrls: readonly string[],
  nowMs: number,
  state: ImageValidationState,
  droppedUrls: Set<string>,
): string[] {
  const uncachedUrls: string[] = [];
  for (const url of uniqueUrls) {
    classifyCachedImageUrl(db, url, nowMs, state, droppedUrls, uncachedUrls);
  }
  return uncachedUrls;
}

function recordSingleProbeOutcome(
  db: HolidaysLocalDb,
  url: string,
  result: ImageProbeResult,
  nowMs: number,
  state: ImageValidationState,
  droppedUrls: Set<string>,
): void {
  state.probedCount += 1;
  if (result.ok) {
    saveImageCheck(db.sqlite, url, true, nowMs, result.ttlMs);
    return;
  }
  if (result.permanentFail) {
    saveImageCheck(db.sqlite, url, false, nowMs, result.ttlMs);
    droppedUrls.add(url);
    state.droppedProbedCount += 1;
    return;
  }
  state.transientUrls.add(url);
}

function recordImageProbeBatch(
  db: HolidaysLocalDb,
  urls: readonly string[],
  results: readonly ImageProbeResult[],
  nowMs: number,
  state: ImageValidationState,
  droppedUrls: Set<string>,
): void {
  for (let i = 0; i < urls.length; i++) {
    recordSingleProbeOutcome(db, urls[i], results[i], nowMs, state, droppedUrls);
  }
}

async function probeBudgetedUrls(
  db: HolidaysLocalDb,
  urlsToProbe: readonly string[],
  nowMs: number,
  state: ImageValidationState,
  droppedUrls: Set<string>,
  fetchImpl: typeof fetch,
): Promise<void> {
  for (let i = 0; i < urlsToProbe.length; i += IMAGE_CHECK_CONCURRENCY) {
    const slice = urlsToProbe.slice(i, i + IMAGE_CHECK_CONCURRENCY);
    const results = await Promise.all(slice.map((url) => probeImageHead(url, fetchImpl)));
    recordImageProbeBatch(db, slice, results, nowMs, state, droppedUrls);
  }
}

export async function verifyOfferImages<T extends { imageUrl: string }>(
  db: HolidaysLocalDb,
  offers: readonly T[],
  nowMs: number,
  state: ImageValidationState,
  fetchImpl: typeof fetch,
): Promise<T[]> {
  if (offers.length === 0) return [];
  const uniqueUrls = [...new Set(offers.map((offer) => offer.imageUrl))];
  const droppedUrls = new Set<string>();
  const uncachedUrls = partitionCachedImages(db, uniqueUrls, nowMs, state, droppedUrls);
  const probeCount = Math.min(uncachedUrls.length, state.remainingBudget);
  if (probeCount > 0) {
    state.remainingBudget -= probeCount;
    await probeBudgetedUrls(db, uncachedUrls.slice(0, probeCount), nowMs, state, droppedUrls, fetchImpl);
  }
  return offers.filter((offer) => !droppedUrls.has(offer.imageUrl));
}
