import type {
  HolidayCdnPruneResult,
  HolidayCdnPublisher,
  HolidayCdnPublishResult,
} from '../../../../holidays/infra/cdnPublisher';
import type { HolidayProvider, HolidayProviderResult } from '../../../../holidays/provider';
import type { HolidayPlanMode } from '../../../../holidays/providers/providerUtils';
import type { HolidayOfferWire } from '../../../../holidays/types';
import type { SnitchEnv } from '../../../alert';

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

export interface WorkerKillSwitchStatus {
  enabled: boolean;
  disabledMessage: string | null;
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
  enableLegacyV1Upload?: boolean;
  imageHeadBudget?: number;
  cdnBaseUrl?: string;
  fetchImpl?: typeof fetch;
  sleepMs?: (ms: number) => Promise<void>;
  planMode?: HolidayPlanMode;
  providers?: readonly HolidayProvider[] | HolidaysProviderLanes;
  cdnPublisher?: HolidayCdnPublisher;
  cdnEnv?: Readonly<Record<string, string | undefined>>;
  v2Generation?: string;
}

export interface HolidaysJobResult {
  wafBlocked: boolean;
  uploads: OriginUploadSummary[];
  originErrors: string[];
  providerResults: HolidayProviderResult[];
  v2Publish: HolidayCdnPublishResult | null;
  v2Prune: HolidayCdnPruneResult | null;
}

export interface AllCommitGuardInput {
  committedOrigins: ReadonlySet<string>;
  previousAllOfferCount: number;
  nextAllOfferCount: number;
}

export interface V2PublishGuardInput {
  previousOfferCount: number;
  nextOfferCount: number;
  hasPreviousGeneration: boolean;
  providerResults: readonly HolidayProviderResult[];
  previousOriginCounts?: ReadonlyMap<string, number>;
  nextOriginCounts?: ReadonlyMap<string, number>;
  requiredPrimaryOrigins?: readonly string[];
}

export interface V2BaselineSnapshot {
  previousGens: string[];
  previousOfferCount: number;
  previousOriginCounts: ReadonlyMap<string, number>;
  previousEnabled: boolean | null;
  previousDisabledMessage: string | null;
}

export interface HolidaysCliArgs {
  dryRun: boolean;
  skipImageHead: boolean;
  setEnabled: boolean | null;
  disabledMessage: string | null;
}

export interface ToggleManifestOptions {
  enabled: boolean;
  disabledMessage?: string | null;
  nowMs: number;
  dryRun?: boolean;
  cdnPublisher?: HolidayCdnPublisher;
  cdnEnv?: Readonly<Record<string, string | undefined>>;
  cdnBaseUrl?: string;
  fetchImpl?: typeof fetch;
}

export interface ToggleManifestResult {
  generation: string;
  enabled: boolean;
  disabledMessage: string | null;
  publish: HolidayCdnPublishResult | null;
}
