import { createHash, type Hash } from 'node:crypto';
import process from 'node:process';
import type { DatabaseSync } from 'node:sqlite';
import {
  countStagedScoredOffers,
  iterateStagedScoredAggregateDecade,
  iterateStagedScoredOffers,
  iterateStagedScoredOriginMonth,
  listStagedScoredAggregateDecades,
  listStagedScoredOriginMonths,
  type HolidaysLocalDb,
} from '../../../../holidays/holidaysLocalDb';
import {
  createHolidayCdnPublisher,
  DEFAULT_MIN_KEPT_GENERATIONS,
  MANIFEST_OBJECT_PATH,
  selectKeptGenerations,
  type HolidayCdnPruneResult,
  type HolidayCdnPublisher,
  type HolidayCdnPublishResult,
} from '../../../../holidays/infra/cdnPublisher';
import type { HolidayProviderResult } from '../../../../holidays/provider';
import type { HolidayScoredOffer } from '../../../../holidays/types';
import {
  iterateHolidayV2ArtifactsFromSource,
  rebuildManifestJsonWithEnabledState,
  type HolidayV2OfferSource,
} from '../../../../holidays/v2';
import { snitchReport, type SnitchEnv } from '../../../alert';
import { evaluateV2PublishGuard, type PrimaryFlyGuardResult } from './guards';
import { fetchWorkerKillSwitchStatus, type WorkerStateResponse } from './killSwitch';
import { logHolidays } from './log';
import type {
  HolidaysJobOptions,
  ToggleManifestOptions,
  ToggleManifestResult,
} from './types';
import {
  persistV2PublishedBaseline,
  readPublishedManifestJson,
  resolveV2BaselineSnapshot,
} from './v2ManifestStore';

const VALID_GENERATION_RE = /^[A-Za-z0-9_-]+$/;
const SCORED_STREAM_BATCH_SIZE = 2_000;

export function computeKeptGenerations(
  currentGen: string,
  previousGens: readonly string[],
): string[] {
  return selectKeptGenerations(currentGen, previousGens, DEFAULT_MIN_KEPT_GENERATIONS);
}

export function updateContentHashForBatch(hash: Hash, scored: readonly HolidayScoredOffer[]): void {
  for (const offer of scored) {
    hash.update(`${offer.sourceHost}:${offer.sourceOfferId}:${offer.pricePln}|`);
  }
}

function formatUtcGenerationStamp(nowMs: number): string {
  return new Date(nowMs)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
}

function validateExplicitGeneration(explicit: string): string {
  if (!VALID_GENERATION_RE.test(explicit)) {
    throw new Error(`Invalid v2Generation value: ${explicit}`);
  }
  return explicit;
}

export function resolveV2GenerationFromHash(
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
  const hash = createHash('sha256');
  updateContentHashForBatch(hash, offers);
  return resolveV2GenerationFromHash(hash.digest('hex').slice(0, 8), opts);
}

function computeArtifactEtag(jsonString: string): string {
  const digest = createHash('sha256').update(jsonString).digest('hex').slice(0, 16);
  return `"${digest}"`;
}

export function resolveCdnPublisher(
  opts: Pick<HolidaysJobOptions, 'dryRun' | 'cdnPublisher' | 'cdnEnv'>,
): HolidayCdnPublisher | null {
  if (opts.dryRun) return null;
  if (opts.cdnPublisher) return opts.cdnPublisher;
  if (opts.cdnEnv) return createHolidayCdnPublisher(opts.cdnEnv);
  if (process.env.HOLIDAYS_CDN_MODE || process.env.HOLIDAYS_CDN_DIR) {
    return createHolidayCdnPublisher(process.env);
  }
  return null;
}

export function createSqliteV2OfferSource(sqlite: DatabaseSync): HolidayV2OfferSource {
  return {
    iterateAllBatches: () => iterateStagedScoredOffers(sqlite, SCORED_STREAM_BATCH_SIZE),
    listOriginMonths: (origin) => listStagedScoredOriginMonths(sqlite, origin),
    loadOriginMonth: (origin, yearMonth) =>
      iterateStagedScoredOriginMonth(sqlite, origin, yearMonth),
    iterateOriginMonth: (origin, yearMonth) =>
      iterateStagedScoredOriginMonth(sqlite, origin, yearMonth),
    listAggregateDecades: (pl15Only) => listStagedScoredAggregateDecades(sqlite, pl15Only),
    loadAggregateDecade: (yearMonth, decade, pl15Only) =>
      iterateStagedScoredAggregateDecade(sqlite, yearMonth, decade, pl15Only),
    iterateAggregateDecade: (yearMonth, decade, pl15Only) =>
      iterateStagedScoredAggregateDecade(sqlite, yearMonth, decade, pl15Only),
  };
}

export interface PublishV2ShardsResult {
  publish: HolidayCdnPublishResult | null;
  prune: HolidayCdnPruneResult | null;
  warning: string | null;
}

async function reportV2PublishGuardAbort(
  guardReason: string,
  previousOfferCount: number,
  nextOfferCount: number,
  previousGens: readonly string[],
  snitchEnv: SnitchEnv,
): Promise<void> {
  logHolidays(`aborting v2 CDN publish: ${guardReason}`);
  if (nextOfferCount === 0 && previousGens.length === 0) return;
  await snitchReport(snitchEnv, 'panperyskop/holidays/v2-publish-guard', 'failed', {
    message: `Aborted v2 CDN publish to preserve live catalog: ${guardReason}`,
    data: { guardReason, previousOfferCount, nextOfferCount, previousGens },
  });
}

async function reportV2PublishDegradedWarning(
  warning: string,
  flyGuard: PrimaryFlyGuardResult,
  generation: string,
  nextOfferCount: number,
  snitchEnv: SnitchEnv,
): Promise<void> {
  await snitchReport(snitchEnv, 'panperyskop/holidays/v2-publish-degraded', 'partial', {
    message: `Published v2 CDN with degraded coverage: ${warning}`,
    data: {
      generation,
      warning,
      completedCount: flyGuard.completedCount,
      requiredCount: flyGuard.requiredCount,
      missingOrigins: flyGuard.missingOrigins,
      nextOfferCount,
    },
  });
}

export async function publishV2Shards(
  db: HolidaysLocalDb,
  contentHashHex: string,
  nextOriginCounts: ReadonlyMap<string, number>,
  providerResults: readonly HolidayProviderResult[],
  cachedAdminState: WorkerStateResponse | null,
  opts: HolidaysJobOptions,
): Promise<PublishV2ShardsResult> {
  const publisher = resolveCdnPublisher(opts);
  if (!publisher) return { publish: null, prune: null, warning: null };

  const nextOfferCount = countStagedScoredOffers(db.sqlite);
  const baseline = await resolveV2BaselineSnapshot(db.sqlite, opts);
  const guard = evaluateV2PublishGuard({
    previousOfferCount: baseline.previousOfferCount,
    nextOfferCount,
    hasPreviousGeneration: baseline.previousGens.length > 0,
    providerResults,
    previousOriginCounts: baseline.previousOriginCounts,
    nextOriginCounts,
  });
  if (guard.abortReason) {
    await reportV2PublishGuardAbort(
      guard.abortReason,
      baseline.previousOfferCount,
      nextOfferCount,
      baseline.previousGens,
      opts.snitchEnv,
    );
    return { publish: null, prune: null, warning: null };
  }
  if (guard.warning) {
    logHolidays(`WARN: ${guard.warning}; proceeding with degraded v2 CDN publish`);
  }

  const killSwitch = await fetchWorkerKillSwitchStatus(
    opts,
    {
      enabled: baseline.previousEnabled ?? true,
      disabledMessage: baseline.previousDisabledMessage,
    },
    cachedAdminState,
  );

  const gen = resolveV2GenerationFromHash(contentHashHex, opts);
  const source = createSqliteV2OfferSource(db.sqlite);
  const artifacts = iterateHolidayV2ArtifactsFromSource(source, {
    gen,
    todayIso: opts.todayIso,
    updatedAt: opts.nowMs,
    enabled: killSwitch.enabled,
    disabledMessage: killSwitch.disabledMessage,
    computeEtag: computeArtifactEtag,
  });
  const publish = await publisher.publishGeneration(gen, artifacts);
  const keepGens = computeKeptGenerations(gen, baseline.previousGens);
  persistV2PublishedBaseline(db.sqlite, keepGens, nextOfferCount, nextOriginCounts, opts.nowMs);
  const prune = await publisher.pruneOldGenerations(keepGens, {
    minKeepGenerations: DEFAULT_MIN_KEPT_GENERATIONS,
  });
  logHolidays(
    `v2 CDN published: gen=${publish.generation} enabled=${killSwitch.enabled} files=${publish.filesPublished} rawBytes=${publish.rawBytes} gzipBytes=${publish.gzipBytes} pruned=${prune.deletedCount}`,
  );
  if (guard.warning) {
    await reportV2PublishDegradedWarning(
      guard.warning,
      guard.flyGuard,
      publish.generation,
      nextOfferCount,
      opts.snitchEnv,
    );
  }
  return { publish, prune, warning: guard.warning };
}

export async function toggleHolidaysManifestEnabled(
  opts: ToggleManifestOptions,
): Promise<ToggleManifestResult> {
  const existingJson = await readPublishedManifestJson(opts);
  const rebuiltJson = rebuildManifestJsonWithEnabledState(existingJson, {
    enabled: opts.enabled,
    disabledMessage: opts.disabledMessage,
    updatedAt: opts.nowMs,
  });
  const parsed = JSON.parse(rebuiltJson) as {
    gen: string;
    enabled: boolean;
    disabledMessage: string | null;
  };
  if (opts.dryRun) {
    return {
      generation: parsed.gen,
      enabled: parsed.enabled,
      disabledMessage: parsed.disabledMessage,
      publish: null,
    };
  }
  const publisher = resolveCdnPublisher({
    dryRun: false,
    cdnPublisher: opts.cdnPublisher,
    cdnEnv: opts.cdnEnv,
  });
  if (!publisher) {
    throw new Error('No holiday CDN publisher configured for --set-enabled');
  }
  const publish = await publisher.publishGeneration(parsed.gen, [
    [MANIFEST_OBJECT_PATH, rebuiltJson],
  ]);
  logHolidays(
    `v2 manifest toggled: gen=${parsed.gen} enabled=${parsed.enabled} files=${publish.filesPublished}`,
  );
  return {
    generation: parsed.gen,
    enabled: parsed.enabled,
    disabledMessage: parsed.disabledMessage,
    publish,
  };
}
