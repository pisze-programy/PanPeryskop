import { resolve } from 'node:path';
import type { BuildReport } from '../domain/types';
import { DEFAULT_API_BASE } from '../infra/apiClient';
import { createDefaultBuildDeps } from '../infra/defaultDeps';
import { DEFAULT_OUT_DIR } from '../infra/fsStore';
import { buildSite } from '../usecases/buildSite';
import { isDirectRun, requireFlagValue } from './args';

export interface CliBuildArgs {
  outDir: string;
  offline: boolean;
  apiBase: string;
  holidaysCdnBase?: string;
  prevManifestPath?: string;
}

function applyBuildArg(argv: readonly string[], index: number, parsed: CliBuildArgs): number {
  const arg = argv[index];
  if (arg === '--offline') {
    parsed.offline = true;
    return index + 1;
  }
  if (arg === '--out') {
    parsed.outDir = resolve(requireFlagValue(argv, index, arg));
    return index + 2;
  }
  if (arg === '--api') {
    parsed.apiBase = requireFlagValue(argv, index, arg);
    return index + 2;
  }
  if (arg === '--holidays-cdn') {
    parsed.holidaysCdnBase = requireFlagValue(argv, index, arg);
    return index + 2;
  }
  if (arg === '--prev-manifest') {
    parsed.prevManifestPath = resolve(requireFlagValue(argv, index, arg));
    return index + 2;
  }
  throw new Error(`Unknown option: ${arg}`);
}

export function parseBuildArgs(argv: readonly string[]): CliBuildArgs {
  const parsed: CliBuildArgs = {
    outDir: DEFAULT_OUT_DIR,
    offline: false,
    apiBase: DEFAULT_API_BASE,
  };
  let index = 0;
  while (index < argv.length) {
    index = applyBuildArg(argv, index, parsed);
  }
  return parsed;
}

function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${(bytes / 1024).toFixed(1)} KB`;
}

function printBuildSummary(report: BuildReport): void {
  const groups = Object.entries(report.pagesByGroup)
    .map(([group, count]) => `${group}=${count}`)
    .join(', ');
  console.log(`[seo:build] mode=${report.mode} out=${report.outDir}`);
  console.log(`[seo:build] files=${report.totalFiles} size=${formatSize(report.totalBytes)}`);
  console.log(`[seo:build] groups: ${groups}`);
  if (report.warnings.length > 0) {
    console.warn(`[seo:build] warnings (${report.warnings.length}): ${report.warnings.slice(0, 5).join(' | ')}`);
  }
}

async function main(): Promise<void> {
  const args = parseBuildArgs(process.argv.slice(2));
  const report = await buildSite(
    {
      outDir: args.outDir,
      offline: args.offline,
      apiBase: args.apiBase,
      holidaysCdnBase: args.holidaysCdnBase,
      prevManifestPath: args.prevManifestPath,
    },
    createDefaultBuildDeps(),
  );
  printBuildSummary(report);
}

if (isDirectRun(import.meta.url)) {
  main().catch((error) => {
    console.error('[seo:build] fatal:', error);
    process.exit(1);
  });
}
