#!/usr/bin/env node
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { parseHolidaysCliArgs, resolveHolidaysEnvFile, runHolidaysCli } from './holidays/cli';

export { parseHolidaysCliArgs, resolveHolidaysEnvFile, runHolidaysCli };
export {
  ALL_HOLIDAY_AIRPORT_CODES,
  AUXILIARY_V2_HOSTS,
  classifyProviderWafState,
  collectLegacyV1SliceErrors,
  countWakacjeErrorsByOrigin,
  isAuxiliaryProviderHost,
  PRIMARY_V2_HOSTS,
  resolveEligibleCompletedOrigins,
  resolveLegacyV1CompletedOrigins,
  selectAirportsForCommit,
  shouldCommitAllAndMeta,
  shouldSkipAllCommit,
  shouldSkipThinOriginCommit,
  shouldSkipV2Publish,
  type ProviderWafClassification,
} from './holidays/guards';
export {
  classifyImageProbeStatus,
  createImageValidationState,
  DEFAULT_IMAGE_HEAD_BUDGET,
  probeImageHead,
  resolveImageHeadBudget,
  verifyOfferImages,
  type ImageProbeResult,
  type ImageValidationState,
} from './holidays/imageValidator';
export {
  fetchWorkerKillSwitchStatus,
  parsePublicManifestForKillSwitch,
  parseWorkerStateForKillSwitch,
  type WorkerStateOriginRow,
  type WorkerStateResponse,
} from './holidays/killSwitch';
export {
  buildRunWidePeerMedianIndex,
  createPlanBProviderLanes,
  resolvePlanMode,
  resolveProviderLanes,
  runHolidaysJob,
} from './holidays/pipeline';
export type {
  AllCommitGuardInput,
  HolidaysCliArgs,
  HolidaysJobOptions,
  HolidaysJobResult,
  HolidaysProviderLanes,
  OfferChunk,
  OriginUploadSummary,
  ToggleManifestOptions,
  ToggleManifestResult,
  V2BaselineSnapshot,
  V2PublishGuardInput,
  WorkerKillSwitchStatus,
} from './holidays/types';
export {
  commitLegacyOriginSnapshot,
  computeGenerationHash,
  fetchLegacyV1Baseline,
  isLegacyV1UploadEnabled,
  resolveLegacyV1UploadFlag,
  sampleOriginCandidatesForAll,
  selectAllOriginSnapshot,
  splitOffersIntoChunks,
  uploadAllAndCommitManifest,
  type LegacyOriginCommitResult,
  type LegacyV1BaselineResult,
} from './holidays/v1Uploader';
export {
  DEFAULT_HOLIDAYS_CDN_BASE_URL,
  parseManifestBaseline,
  readPublishedManifestJson,
  resolveHolidaysCdnBaseUrl,
  resolveV2BaselineSnapshot,
  type ParsedManifestSnapshot,
} from './holidays/v2ManifestStore';
export {
  computeKeptGenerations,
  createSqliteV2OfferSource,
  resolveCdnPublisher,
  resolveV2Generation,
  toggleHolidaysManifestEnabled,
} from './holidays/v2Publisher';

function isDirectEntry(): boolean {
  if (!process.argv[1]) return false;
  try {
    return realpathSync(fileURLToPath(import.meta.url)) === realpathSync(resolve(process.argv[1]));
  } catch {
    return false;
  }
}

if (isDirectEntry()) {
  runHolidaysCli().catch((err) => {
    console.error(`[holidays-job] fatal: ${(err as Error).message}`);
    process.exit(1);
  });
}
