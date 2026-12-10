import { diffManifestUrls } from '../render/meta/manifest';
import type { IndexNowDeps } from './ports';

export const DEFAULT_INDEXNOW_BATCH_SIZE = 1000;

export interface IndexNowRunOptions {
  manifestPath: string;
  prevManifestPath?: string;
  dryRun?: boolean;
  batchSize?: number;
}

export interface IndexNowRunResult {
  changedUrls: string[];
  submittedCount: number;
  batches: number;
  dryRun: boolean;
}

export function chunkUrls(urls: readonly string[], batchSize = DEFAULT_INDEXNOW_BATCH_SIZE): string[][] {
  const size = Math.max(1, Math.floor(batchSize));
  const chunks: string[][] = [];
  for (let i = 0; i < urls.length; i += size) {
    chunks.push(urls.slice(i, i + size));
  }
  return chunks;
}

export async function runIndexNow(options: IndexNowRunOptions, deps: IndexNowDeps): Promise<IndexNowRunResult> {
  const nextManifest = deps.loadManifest(options.manifestPath);
  if (!nextManifest) {
    throw new Error(`Manifest file not found: ${options.manifestPath}`);
  }
  const prevManifest = options.prevManifestPath ? deps.loadManifest(options.prevManifestPath) : null;
  const changedUrls = diffManifestUrls(nextManifest, prevManifest);
  const dryRun = options.dryRun !== false;
  if (dryRun || changedUrls.length === 0) {
    return { changedUrls, submittedCount: 0, batches: 0, dryRun };
  }
  const batches = chunkUrls(changedUrls, options.batchSize ?? DEFAULT_INDEXNOW_BATCH_SIZE);
  let submittedCount = 0;
  for (const batch of batches) {
    submittedCount += await deps.submitUrls(batch);
  }
  return { changedUrls, submittedCount, batches: batches.length, dryRun: false };
}
