import { resolve } from 'node:path';
import { createDefaultIndexNowDeps } from '../infra/defaultDeps';
import { DEFAULT_INDEXNOW_BATCH_SIZE, runIndexNow } from '../usecases/submitIndexNow';
import { isDirectRun, parsePositiveIntFlag, requireFlagValue } from './args';

export interface CliIndexNowArgs {
  manifestPath: string;
  prevManifestPath?: string;
  dryRun: boolean;
  batchSize: number;
}

interface RawIndexNowArgs {
  manifestPath: string;
  prevManifestPath?: string;
  wantsSubmit: boolean;
  forceDryRun: boolean;
  batchSize: number;
}

function applyIndexNowArg(argv: readonly string[], index: number, state: RawIndexNowArgs): number {
  const arg = argv[index];
  if (arg === '--manifest') {
    state.manifestPath = resolve(requireFlagValue(argv, index, arg));
    return index + 2;
  }
  if (arg === '--prev') {
    state.prevManifestPath = resolve(requireFlagValue(argv, index, arg));
    return index + 2;
  }
  if (arg === '--submit') {
    state.wantsSubmit = true;
    return index + 1;
  }
  if (arg === '--dry-run') {
    state.forceDryRun = true;
    return index + 1;
  }
  if (arg === '--batch-size') {
    state.batchSize = parsePositiveIntFlag(requireFlagValue(argv, index, arg), arg);
    return index + 2;
  }
  throw new Error(`Unknown option: ${arg}`);
}

export function parseIndexNowArgs(argv: readonly string[]): CliIndexNowArgs {
  const state: RawIndexNowArgs = {
    manifestPath: '',
    wantsSubmit: false,
    forceDryRun: false,
    batchSize: DEFAULT_INDEXNOW_BATCH_SIZE,
  };
  let index = 0;
  while (index < argv.length) {
    index = applyIndexNowArg(argv, index, state);
  }
  if (!state.manifestPath) {
    throw new Error('Usage: indexnowCli.ts --manifest <path> [--prev <path>] [--dry-run | --submit]');
  }
  return {
    manifestPath: state.manifestPath,
    prevManifestPath: state.prevManifestPath,
    dryRun: state.forceDryRun || !state.wantsSubmit,
    batchSize: state.batchSize,
  };
}

async function main(): Promise<void> {
  const args = parseIndexNowArgs(process.argv.slice(2));
  const result = await runIndexNow(args, createDefaultIndexNowDeps());
  const mode = result.dryRun ? 'dry-run' : 'submit';
  console.log(
    `[seo:indexnow] mode=${mode} changed=${result.changedUrls.length} submitted=${result.submittedCount} batches=${result.batches}`,
  );
}

if (isDirectRun(import.meta.url)) {
  main().catch((error) => {
    console.error('[seo:indexnow] fatal:', error);
    process.exit(1);
  });
}
