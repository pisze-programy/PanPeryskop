import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { BuildReport } from '../domain/types';
import { DEFAULT_API_BASE } from '../infra/apiClient';
import { buildSite, DEFAULT_OUT_DIR } from '../usecases/buildSite';

interface CliBuildArgs {
  outDir: string;
  offline: boolean;
  apiBase: string;
  prevManifestPath?: string;
}

function applyBuildArg(argv: readonly string[], index: number, parsed: CliBuildArgs): number {
  const arg = argv[index];
  const next = argv[index + 1];
  if (arg === '--offline') {
    parsed.offline = true;
    return index + 1;
  }
  if (arg === '--out' && next) {
    parsed.outDir = resolve(next);
    return index + 2;
  }
  if (arg === '--api' && next) {
    parsed.apiBase = next;
    return index + 2;
  }
  if (arg === '--prev-manifest' && next) {
    parsed.prevManifestPath = resolve(next);
    return index + 2;
  }
  return index + 1;
}

function parseBuildArgs(argv: readonly string[]): CliBuildArgs {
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

function isDirectRun(): boolean {
  const entry = process.argv[1];
  if (!entry) return false;
  return resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  const args = parseBuildArgs(process.argv.slice(2));
  const report = await buildSite({
    outDir: args.outDir,
    offline: args.offline,
    apiBase: args.apiBase,
    prevManifestPath: args.prevManifestPath,
  });
  printBuildSummary(report);
}

if (isDirectRun()) {
  main().catch((error) => {
    console.error('[seo:build] fatal:', error);
    process.exit(1);
  });
}
