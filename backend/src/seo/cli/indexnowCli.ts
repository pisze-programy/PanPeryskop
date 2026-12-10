import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runIndexNow } from '../usecases/submitIndexNow';

const DEFAULT_BATCH_SIZE = 1000;

interface CliIndexNowArgs {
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
  const next = argv[index + 1];
  if (arg === '--manifest' && next) {
    state.manifestPath = resolve(next);
    return index + 2;
  }
  if (arg === '--prev' && next) {
    state.prevManifestPath = resolve(next);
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
  if (arg === '--batch-size' && next) {
    state.batchSize = Number(next) || DEFAULT_BATCH_SIZE;
    return index + 2;
  }
  return index + 1;
}

function parseIndexNowArgs(argv: readonly string[]): CliIndexNowArgs {
  const state: RawIndexNowArgs = {
    manifestPath: '',
    wantsSubmit: false,
    forceDryRun: false,
    batchSize: DEFAULT_BATCH_SIZE,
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

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  const args = parseIndexNowArgs(process.argv.slice(2));
  const result = await runIndexNow(args);
  const mode = result.dryRun ? 'dry-run' : 'submit';
  console.log(
    `[seo:indexnow] mode=${mode} changed=${result.changedUrls.length} submitted=${result.submittedCount} batches=${result.batches}`,
  );
}

if (isDirectRun()) {
  main().catch((error) => {
    console.error('[seo:indexnow] fatal:', error);
    process.exit(1);
  });
}
