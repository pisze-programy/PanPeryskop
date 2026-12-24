import { existsSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { DEFAULT_HOLIDAYS_DB_PATH } from '../../../../holidays/holidaysLocalDb';
import { todayWarsaw } from '../../../core/dates';
import { loadVpsEnv } from '../localDb';
import { assertDirectNoProxy } from '../proxyGuard';
import { findRepoDir } from '../runtime';
import { resolveImageHeadBudget } from './imageValidator';
import { logHolidays } from './log';
import { resolvePlanMode, runHolidaysJob } from './pipeline';
import type { HolidaysCliArgs } from './types';
import { isLegacyV1UploadEnabled, resolveLegacyV1UploadFlag } from './v1Uploader';
import { toggleHolidaysManifestEnabled } from './v2Publisher';

function parseBooleanFlagValue(raw: string, flagName: string): boolean {
  const normalized = raw.trim().toLowerCase();
  if (normalized === 'true' || normalized === '1') return true;
  if (normalized === 'false' || normalized === '0') return false;
  throw new Error(`Invalid boolean value for ${flagName}: ${raw}`);
}

function readNextArgValue(argv: readonly string[], index: number, flagName: string): string {
  const next = argv[index + 1];
  if (next === undefined) {
    throw new Error(`Missing value for ${flagName}`);
  }
  return next;
}

function consumeSingleCliArg(
  argv: readonly string[],
  index: number,
  state: HolidaysCliArgs,
): number {
  const arg = argv[index];
  if (arg === '--dry-run') {
    state.dryRun = true;
    return 1;
  }
  if (arg === '--skip-image-head') {
    state.skipImageHead = true;
    return 1;
  }
  if (arg.startsWith('--set-enabled=')) {
    state.setEnabled = parseBooleanFlagValue(arg.slice('--set-enabled='.length), '--set-enabled');
    return 1;
  }
  if (arg === '--set-enabled') {
    state.setEnabled = parseBooleanFlagValue(
      readNextArgValue(argv, index, '--set-enabled'),
      '--set-enabled',
    );
    return 2;
  }
  if (arg.startsWith('--disabled-message=')) {
    state.disabledMessage = arg.slice('--disabled-message='.length);
    return 1;
  }
  if (arg === '--disabled-message') {
    state.disabledMessage = readNextArgValue(argv, index, '--disabled-message');
    return 2;
  }
  return 1;
}

export function parseHolidaysCliArgs(argv: readonly string[]): HolidaysCliArgs {
  const state: HolidaysCliArgs = {
    dryRun: false,
    skipImageHead: false,
    setEnabled: null,
    disabledMessage: null,
  };
  let index = 0;
  while (index < argv.length) {
    index += consumeSingleCliArg(argv, index, state);
  }
  return state;
}

export function resolveHolidaysEnvFile(
  repoDir: string,
  envFileOverride?: string | null,
): string {
  const override = envFileOverride?.trim();
  if (override) return override;
  return join(repoDir, 'admin', 'vps', '.env.holidays');
}

function loadMergedHolidaysEnv(envOverride?: Readonly<Record<string, string | undefined>>): Record<string, string | undefined> {
  if (envOverride) return { ...envOverride };
  const repoDir = findRepoDir(import.meta.url);
  const envFile = resolveHolidaysEnvFile(repoDir, process.env.ENV_FILE);
  if (!existsSync(envFile)) {
    throw new Error(`Missing holidays env file: ${envFile}`);
  }
  return { ...process.env, ...loadVpsEnv(envFile) };
}

export async function runHolidaysCli(
  argv: readonly string[] = process.argv.slice(2),
  envOverride?: Readonly<Record<string, string | undefined>>,
  fetchImpl?: typeof fetch,
  runJobImpl: typeof runHolidaysJob = runHolidaysJob,
): Promise<void> {
  assertDirectNoProxy('holidays-job');
  const cliArgs = parseHolidaysCliArgs(argv);
  const env = loadMergedHolidaysEnv(envOverride);

  if (cliArgs.setEnabled !== null) {
    await toggleHolidaysManifestEnabled({
      enabled: cliArgs.setEnabled,
      disabledMessage: cliArgs.disabledMessage,
      nowMs: Date.now(),
      dryRun: cliArgs.dryRun,
      cdnEnv: env,
      fetchImpl,
    });
    return;
  }

  const baseUrl = (env.BASE_URL ?? 'https://api.panperyskop.app').replace(/\/$/, '');
  const token = env.HOLIDAYS_VPS_TOKEN ?? '';
  const enableLegacyV1Upload = resolveLegacyV1UploadFlag(env.HOLIDAYS_V1_D1_UPLOAD);
  const imageHeadBudget = resolveImageHeadBudget({
    skipImageHead: cliArgs.skipImageHead,
    cdnEnv: env,
  });

  if (!isLegacyV1UploadEnabled({ baseUrl, token, enableLegacyV1Upload })) {
    logHolidays('legacy v1 D1 upload skipped (HOLIDAYS_V1_D1_UPLOAD not enabled)');
  }

  const result = await runJobImpl({
    baseUrl,
    token,
    dbPath: env.HOLIDAYS_DB_PATH ?? DEFAULT_HOLIDAYS_DB_PATH,
    todayIso: todayWarsaw(),
    nowMs: Date.now(),
    dryRun: cliArgs.dryRun,
    skipImageHead: cliArgs.skipImageHead,
    enableLegacyV1Upload,
    imageHeadBudget,
    planMode: resolvePlanMode(env.HOLIDAYS_PLAN_MODE),
    cdnEnv: env,
    fetchImpl,
    snitchEnv: {
      SNITCH_URL: env.SNITCH_URL,
      SNITCH_TOKEN: env.SNITCH_TOKEN,
    },
  });
  if (result.wafBlocked) process.exit(2);
  if (!cliArgs.dryRun && result.v2Publish === null) {
    logHolidays('ERROR: v2 CDN publish did not complete; exiting non-zero');
    process.exitCode = 1;
  }
}
