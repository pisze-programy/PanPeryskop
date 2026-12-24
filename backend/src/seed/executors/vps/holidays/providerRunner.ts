import process from 'node:process';
import type { DatabaseSync } from 'node:sqlite';
import {
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
} from '../../../../config/holidayProviders';
import type { GiataRegistry } from '../../../../holidays/dedup';
import { stageRawOfferBatch } from '../../../../holidays/holidaysLocalDb';
import type {
  HolidayProvider,
  HolidayProviderContext,
  HolidayProviderResult,
} from '../../../../holidays/provider';
import { DreamtoursProvider } from '../../../../holidays/providers/dreamtoursProvider';
import { FLY_DEFAULT_PAGE_SIZE, FlyProvider } from '../../../../holidays/providers/flyProvider';
import type { HolidayPlanMode } from '../../../../holidays/providers/providerUtils';
import { RainbowProvider } from '../../../../holidays/providers/rainbowProvider';
import { WakacjeTuiProvider } from '../../../../holidays/providers/wakacjeTuiProvider';
import type { HolidayRawOffer } from '../../../../holidays/types';
import { logHolidays } from './log';
import type { HolidaysJobOptions, HolidaysProviderLanes } from './types';

function readEnvNonNegativeInt(
  env: Readonly<Record<string, string | undefined>>,
  name: string,
): number | undefined {
  const raw = env[name]?.trim();
  if (!raw || !/^\d+$/.test(raw)) return undefined;
  return Number.parseInt(raw, 10);
}

export function resolvePlanMode(raw: string | undefined): HolidayPlanMode {
  return raw?.trim().toLowerCase() === 'plan_a' ? 'plan_a' : 'plan_b';
}

export function createPlanBProviderLanes(
  planMode: HolidayPlanMode = 'plan_b',
  env: Readonly<Record<string, string | undefined>> = process.env,
): HolidaysProviderLanes {
  return {
    laneA: [
      new FlyProvider({
        planMode,
        pageSize: FLY_DEFAULT_PAGE_SIZE,
        concurrency: readEnvNonNegativeInt(env, 'HOLIDAYS_FLY_CONCURRENCY'),
        maxRetries: readEnvNonNegativeInt(env, 'HOLIDAYS_FLY_MAX_RETRIES'),
      }),
    ],
    laneB: [new RainbowProvider(), new DreamtoursProvider(), new WakacjeTuiProvider()],
  };
}

export function resolveProviderLanes(opts: HolidaysJobOptions): HolidaysProviderLanes {
  if (!opts.providers) {
    return createPlanBProviderLanes(opts.planMode ?? 'plan_b', opts.cdnEnv ?? process.env);
  }
  if (Array.isArray(opts.providers)) {
    return {
      laneA: opts.providers.slice(0, 1),
      laneB: opts.providers.slice(1),
    };
  }
  return opts.providers as HolidaysProviderLanes;
}

export function isValidRawOfferUrl(offer: HolidayRawOffer): boolean {
  return (
    isAllowedHolidayOfferUrl(offer.offerUrl, offer.sourceHost) &&
    isAllowedHolidayImageUrl(offer.imageUrl)
  );
}

function stageValidOfferBatch(
  sqlite: DatabaseSync,
  batch: readonly HolidayRawOffer[],
  giataRegistry: GiataRegistry,
): void {
  const valid = batch.filter(isValidRawOfferUrl);
  if (valid.length === 0) return;
  giataRegistry.observeBatch(valid);
  stageRawOfferBatch(sqlite, valid);
}

function logProviderResult(result: HolidayProviderResult): void {
  const completedCount = result.completedOrigins?.length ?? 0;
  logHolidays(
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
    logHolidays(`ERROR provider ${provider.host} threw: ${message}`);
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

export async function runPlanBProviders(
  sqlite: DatabaseSync,
  giataRegistry: GiataRegistry,
  opts: HolidaysJobOptions,
): Promise<HolidayProviderResult[]> {
  const lanes = resolveProviderLanes(opts);
  const ctx: HolidayProviderContext = {
    todayIso: opts.todayIso,
    fetchImpl: opts.fetchImpl ?? fetch,
    sleepMs: opts.sleepMs,
    onOfferBatch: (batch) => {
      stageValidOfferBatch(sqlite, batch, giataRegistry);
    },
    onWafBlock: (host, status, xIsBot) => {
      logHolidays(`WAF block detected on ${host} (status=${status}, x-is-bot=${xIsBot ?? 'none'})`);
    },
  };
  const [laneAResults, laneBResults] = await Promise.all([
    runProviderLane(lanes.laneA, ctx),
    runProviderLane(lanes.laneB, ctx),
  ]);
  return [...laneAResults, ...laneBResults];
}
