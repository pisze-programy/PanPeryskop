import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ScopeCtx, ScopeSource } from '../runtime';
import { SEED_DIR } from '../runtime';
import { goingProvider } from '../../../../seed/providers/going';
import { ProviderId } from '../../../../seed/core/types';
import {
  buildGoingTdMap,
  downloadGoingTdProducts,
  goingTdVersion,
  type GoingTdProduct,
} from '../../../../seed/core/goingTd';

interface TdCache {
  version: string;
  products: GoingTdProduct[];
}

export function goingTdCachePath(stateDir?: string): string {
  return stateDir ? join(stateDir, 'td-going.json') : join(SEED_DIR, 'td-going.json');
}

function readTdCacheFile(filePath: string): TdCache | null {
  if (!existsSync(filePath)) return null;
  try {
    return JSON.parse(readFileSync(filePath, 'utf8')) as TdCache;
  } catch {
    return null;
  }
}

function writeTdCacheFile(filePath: string, version: string, products: GoingTdProduct[]): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const tmp = `${filePath}.tmp`;
  writeFileSync(tmp, JSON.stringify({ version, products }));
  renameSync(tmp, filePath);
}

export function readGoingTdMap(stateDir?: string): Record<string, string> | undefined {
  const primary = stateDir ? readTdCacheFile(goingTdCachePath(stateDir)) : null;
  const cached = primary ?? readTdCacheFile(goingTdCachePath());
  if (!cached) return undefined;
  return buildGoingTdMap(cached.products).map;
}

export async function refreshGoingTdCache(
  token: string,
  stateDir?: string,
): Promise<{ refreshed: boolean; products: number; matched: number }> {
  const cacheFile = goingTdCachePath(stateDir);
  const cached = readTdCacheFile(cacheFile);
  const version = await goingTdVersion(token);
  if (cached && (version === null || cached.version === version)) {
    const { stats } = buildGoingTdMap(cached.products);
    return { refreshed: false, products: stats.products, matched: stats.matched };
  }
  const products = await downloadGoingTdProducts(token);
  writeTdCacheFile(cacheFile, version ?? 'unknown', products);
  const { stats } = buildGoingTdMap(products);
  return { refreshed: true, products: stats.products, matched: stats.matched };
}

function goingEnv(ctx: ScopeCtx): Record<string, unknown> {
  // Read TradeDoubler cache from disk only so proxy mode spends zero Webshare bytes on TD.
  const tdMap = readGoingTdMap(ctx.stateDir);
  return {
    ALGOLIA_APP_ID: process.env.ALGOLIA_APP_ID || '',
    ALGOLIA_API_KEY: process.env.ALGOLIA_API_KEY || '',
    CLOUDINARY_SIG: process.env.CLOUDINARY_SIG || '',
    GOING_TD_MAP: tdMap,
    GOING_PLACE_STORE: ctx.goingPlaceStore,
  };
}

export const goingSource: ScopeSource = {
  source: ProviderId.GOING,
  scopes: () => ['all'],
  scopeGeo: () => null,
  fetchScope: async (_scope, ctx) =>
    goingProvider.fetchCandidates({
      env: goingEnv(ctx) as never,
      day: ctx.days[0],
      dayStart: ctx.windowStart,
      dayEnd: ctx.windowEnd,
      createdAt: Date.now(),
      recordBrowserMs: () => {},
    } as never),
};
