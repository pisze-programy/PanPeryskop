import { createHash, type Hash } from 'node:crypto';
import type { HolidayAirportSpec } from '../../../../holidays/airports';
import { createGiataRegistry, type GiataRegistry } from '../../../../holidays/dedup';
import {
  clearStagedRawOffers,
  clearStagedScoredOffers,
  openHolidaysLocalDb,
  pruneAndCheckpointHolidaysDb,
  type HolidaysLocalDb,
} from '../../../../holidays/holidaysLocalDb';
import { epochDayFromIso } from '../../../../holidays/priceHistory';
import type { HolidayProviderResult } from '../../../../holidays/provider';
import type { PeerMedianIndex } from '../../../../holidays/scoring';
import type { HolidayScoredOffer } from '../../../../holidays/types';
import { snitchReport, type SnitchEnv } from '../../../alert';
import {
  classifyProviderWafState,
  collectLegacyV1SliceErrors,
  resolveEligibleCompletedOrigins,
  resolveLegacyV1CompletedOrigins,
  selectAirportsForCommit,
  type ProviderWafClassification,
} from './guards';
import {
  createImageValidationState,
  resolveImageHeadBudget,
  type ImageValidationState,
} from './imageValidator';
import { logHolidays } from './log';
import { buildRunWidePeerMedianIndex, stageScoredOriginOffers } from './originScorer';
import {
  createPlanBProviderLanes,
  resolvePlanMode,
  resolveProviderLanes,
  runPlanBProviders,
} from './providerRunner';
import type { HolidaysJobOptions, HolidaysJobResult, OriginUploadSummary } from './types';
import {
  commitLegacyOriginSnapshot,
  fetchLegacyV1Baseline,
  maybeCommitLegacyAll,
  sampleLegacyOriginCandidates,
  type LegacyOriginCommitResult,
} from './v1Uploader';
import { publishV2Shards } from './v2Publisher';

export {
  buildRunWidePeerMedianIndex,
  createPlanBProviderLanes,
  resolvePlanMode,
  resolveProviderLanes,
};

interface OriginRunAccumulator {
  v2OfferCount: number;
  v2OriginCounts: Map<string, number>;
  v2Hasher: Hash;
  uploads: OriginUploadSummary[];
  allCandidates: HolidayScoredOffer[];
  originErrors: string[];
  skippedOrigins: string[];
  committedOrigins: Set<string>;
}

interface OriginProcessingContext {
  db: HolidaysLocalDb;
  runDay: number;
  giataRegistry: GiataRegistry;
  peerIndex: PeerMedianIndex;
  imageState: ImageValidationState;
  v1UploadActive: boolean;
  v1CompletedOrigins: ReadonlySet<string> | null;
  v1SliceErrorsByOrigin: ReadonlyMap<string, number>;
  previousOfferCounts: ReadonlyMap<string, number>;
  opts: HolidaysJobOptions;
  acc: OriginRunAccumulator;
}

function recordLegacyOriginResult(
  airport: HolidayAirportSpec,
  result: LegacyOriginCommitResult,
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

function shouldCommitLegacyOrigin(airportCode: string, ctx: OriginProcessingContext): boolean {
  if (!ctx.v1UploadActive) return false;
  if (!ctx.v1CompletedOrigins) return true;
  return ctx.v1CompletedOrigins.has(airportCode);
}

async function runLegacyOriginCommitSafely(
  airport: HolidayAirportSpec,
  v1Candidates: readonly HolidayScoredOffer[],
  ctx: OriginProcessingContext,
): Promise<void> {
  if (!shouldCommitLegacyOrigin(airport.code, ctx)) return;
  try {
    const legacy = await commitLegacyOriginSnapshot(
      airport,
      v1Candidates,
      ctx.v1SliceErrorsByOrigin.get(airport.code) ?? 0,
      ctx.previousOfferCounts.get(airport.code) ?? 0,
      ctx.opts,
    );
    recordLegacyOriginResult(airport, legacy, ctx.opts.todayIso, ctx.acc);
  } catch (err) {
    const message = `${airport.code}: ${(err as Error).message}`;
    logHolidays(`ERROR legacy origin commit failed (${message}); continuing remaining origins`);
    ctx.acc.originErrors.push(message);
  }
}

async function runOriginSafely(
  airport: HolidayAirportSpec,
  ctx: OriginProcessingContext,
): Promise<void> {
  let staged: { scoredCount: number; v1Candidates: HolidayScoredOffer[] };
  try {
    staged = await stageScoredOriginOffers(airport, {
      db: ctx.db,
      runDay: ctx.runDay,
      giataRegistry: ctx.giataRegistry,
      peerIndex: ctx.peerIndex,
      imageState: ctx.imageState,
      v1UploadActive: ctx.v1UploadActive,
      v2Hasher: ctx.acc.v2Hasher,
      opts: ctx.opts,
    });
  } catch (err) {
    const message = `${airport.code}: ${(err as Error).message}`;
    logHolidays(`ERROR origin scoring failed (${message}); continuing remaining origins`);
    ctx.acc.originErrors.push(message);
    return;
  }
  ctx.acc.v2OfferCount += staged.scoredCount;
  ctx.acc.v2OriginCounts.set(airport.code, staged.scoredCount);
  await runLegacyOriginCommitSafely(airport, staged.v1Candidates, ctx);
}

async function processEligibleOrigins(
  airports: readonly HolidayAirportSpec[],
  ctx: OriginProcessingContext,
): Promise<void> {
  for (const airport of airports) {
    await runOriginSafely(airport, ctx);
  }
}

async function reportWafStateIfNeeded(
  results: readonly HolidayProviderResult[],
  waf: ProviderWafClassification,
  completedOrigins: readonly string[],
  snitchEnv: SnitchEnv,
): Promise<void> {
  if (waf.auxiliaryWafBlocked) {
    logHolidays(
      `WARN: auxiliary ${waf.blockedAuxiliaryHosts.join(', ')} WAF-blocked; degrading auxiliary TUI coverage while preserving healthy primary providers`,
    );
  }
  if (!waf.primaryWafBlocked) return;
  const blocked = results.filter((res) => waf.blockedPrimaryHosts.includes(res.host));
  const requestsSent = blocked.reduce((sum, res) => sum + res.requestsSent, 0);
  const errors = blocked.flatMap((res) => res.errors).slice(0, 10);
  await snitchReport(snitchEnv, 'panperyskop/holidays/waf-block', 'failed', {
    message: `WAF block detected on ${waf.blockedPrimaryHosts.join(', ')}; committing completed origins only`,
    data: { hosts: waf.blockedPrimaryHosts, requestsSent, completedOrigins, errors },
  });
}

async function reportV1StateFailureIfNeeded(error: string, snitchEnv: SnitchEnv): Promise<void> {
  logHolidays(`ERROR aborting legacy v1 D1 upload (fail-closed): ${error}`);
  await snitchReport(snitchEnv, 'panperyskop/holidays/v1-state-failed', 'failed', {
    message: `Aborted legacy v1 D1 upload because /admin/holidays/state failed: ${error}`,
    data: { error },
  });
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

async function executeHolidaysPipeline(
  db: HolidaysLocalDb,
  opts: HolidaysJobOptions,
): Promise<HolidaysJobResult> {
  const v1Baseline = await fetchLegacyV1Baseline(opts);
  if (!v1Baseline.ok) {
    await reportV1StateFailureIfNeeded(v1Baseline.error, opts.snitchEnv);
  }
  const v1UploadActive = v1Baseline.ok && v1Baseline.enabled;
  const previousOfferCounts = v1Baseline.ok ? v1Baseline.counts : new Map<string, number>();
  const cachedAdminState = v1Baseline.ok ? v1Baseline.stateBody : null;

  clearStagedRawOffers(db.sqlite);
  clearStagedScoredOffers(db.sqlite);
  const giataRegistry = createGiataRegistry();
  const providerResults = await runPlanBProviders(db.sqlite, giataRegistry, opts);
  const waf = classifyProviderWafState(providerResults);
  const completedOrigins = resolveEligibleCompletedOrigins(providerResults);
  await reportWafStateIfNeeded(providerResults, waf, completedOrigins, opts.snitchEnv);
  const eligibleAirports = selectAirportsForCommit(
    waf.primaryWafBlocked,
    completedOrigins,
    providerResults,
  );
  if (eligibleAirports.length === 0) {
    return {
      wafBlocked: waf.primaryWafBlocked,
      uploads: [],
      originErrors: [],
      providerResults,
      v2Publish: null,
      v2Prune: null,
    };
  }

  const runDay = epochDayFromIso(opts.todayIso);
  const peerIndex = buildRunWidePeerMedianIndex(db.sqlite, eligibleAirports);
  const imageState = createImageValidationState(resolveImageHeadBudget(opts));
  const acc: OriginRunAccumulator = {
    v2OfferCount: 0,
    v2OriginCounts: new Map(),
    v2Hasher: createHash('sha256'),
    uploads: [],
    allCandidates: [],
    originErrors: [],
    skippedOrigins: [],
    committedOrigins: new Set(),
  };

  await processEligibleOrigins(eligibleAirports, {
    db,
    runDay,
    giataRegistry,
    peerIndex,
    imageState,
    v1UploadActive,
    v1CompletedOrigins: resolveLegacyV1CompletedOrigins(providerResults),
    v1SliceErrorsByOrigin: collectLegacyV1SliceErrors(providerResults),
    previousOfferCounts,
    opts,
    acc,
  });

  await maybeCommitLegacyAll(
    waf.primaryWafBlocked || waf.auxiliaryWafBlocked,
    eligibleAirports,
    acc.allCandidates,
    acc.uploads,
    acc.committedOrigins,
    previousOfferCounts,
    opts,
    v1UploadActive,
  );
  acc.allCandidates.length = 0;
  clearStagedRawOffers(db.sqlite);

  const contentHashHex = acc.v2Hasher.digest('hex').slice(0, 8);
  const { publish: v2Publish, prune: v2Prune } = await publishV2Shards(
    db,
    contentHashHex,
    acc.v2OriginCounts,
    providerResults,
    cachedAdminState,
    opts,
  );
  await reportOriginErrorsIfNeeded(acc.originErrors, acc.uploads.length, opts.snitchEnv);
  const pruned = pruneAndCheckpointHolidaysDb(db.sqlite, runDay, opts.nowMs);
  logHolidays(
    `complete: origins=${acc.uploads.length} v2Offers=${acc.v2OfferCount} imgProbed=${imageState.probedCount} imgCachedDrop=${imageState.droppedCachedCount} imgProbedDrop=${imageState.droppedProbedCount} originErrors=${acc.originErrors.length} prunedHist=${pruned.historyDeleted} wafBlocked=${waf.primaryWafBlocked}`,
  );
  return {
    wafBlocked: waf.primaryWafBlocked,
    uploads: acc.uploads,
    originErrors: acc.originErrors,
    providerResults,
    v2Publish,
    v2Prune,
  };
}

export async function runHolidaysJob(opts: HolidaysJobOptions): Promise<HolidaysJobResult> {
  const db = openHolidaysLocalDb(opts.dbPath);
  try {
    return await executeHolidaysPipeline(db, opts);
  } finally {
    db.close();
  }
}
