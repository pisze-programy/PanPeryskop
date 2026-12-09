export const HOLIDAYS_ISOLATE_TTL_MS = 15 * 60 * 1000;
const MAX_ISOLATE_ENTRIES = 24;

export interface CachedHolidayEntry {
  body: string;
  etag: string;
  cacheControl: string;
  expiresAt: number;
}

interface ActiveGenEntry {
  generation: string;
  expiresAt: number;
}

const isolateCache = new Map<string, CachedHolidayEntry>();
const activeGenByOrigin = new Map<string, ActiveGenEntry>();

export function getIsolateHolidayEntry(key: string, nowMs = Date.now()): CachedHolidayEntry | null {
  const entry = isolateCache.get(key);
  if (!entry) return null;
  if (nowMs >= entry.expiresAt) {
    isolateCache.delete(key);
    return null;
  }
  isolateCache.delete(key);
  isolateCache.set(key, entry);
  return entry;
}

function evictOldestIsolateEntry(key: string): void {
  if (isolateCache.size < MAX_ISOLATE_ENTRIES || isolateCache.has(key)) return;
  const oldest = isolateCache.keys().next().value;
  if (oldest !== undefined) isolateCache.delete(oldest);
}

export function setIsolateHolidayEntry(
  key: string,
  body: string,
  etag: string,
  cacheControl: string,
  ttlMs = HOLIDAYS_ISOLATE_TTL_MS,
  nowMs = Date.now(),
): void {
  evictOldestIsolateEntry(key);
  isolateCache.set(key, { body, etag, cacheControl, expiresAt: nowMs + ttlMs });
}

export function getActiveOriginGeneration(originCode: string, nowMs = Date.now()): string | null {
  const entry = activeGenByOrigin.get(originCode);
  if (!entry) return null;
  if (nowMs >= entry.expiresAt) {
    activeGenByOrigin.delete(originCode);
    return null;
  }
  return entry.generation;
}

export function setActiveOriginGeneration(
  originCode: string,
  generation: string,
  ttlMs = HOLIDAYS_ISOLATE_TTL_MS,
  nowMs = Date.now(),
): void {
  activeGenByOrigin.set(originCode, { generation, expiresAt: nowMs + ttlMs });
}

export function clearHolidaysCache(): void {
  isolateCache.clear();
  activeGenByOrigin.clear();
}

export function invalidateHolidaysOrigin(originCode: string): void {
  isolateCache.delete('manifest');
  activeGenByOrigin.delete(originCode);
  const prefix = `origin:${originCode}:`;
  const matching = [...isolateCache.keys()].filter((key) => key.startsWith(prefix));
  matching.forEach((key) => isolateCache.delete(key));
}

export function holidaysEdgeCache(): Cache | null {
  return (globalThis as unknown as { caches?: { default?: Cache } }).caches?.default ?? null;
}

export function canonicalEdgeRequest(rawUrl: string, canonicalPath: string, genParam?: string | null): Request {
  const url = new URL(rawUrl);
  const query = genParam ? `?gen=${genParam}` : '';
  return new Request(`${url.origin}${canonicalPath}${query}`, { method: 'GET' });
}

export function stripWeakEtagPrefix(tag: string): string {
  return tag.trim().replace(/^W\//i, '');
}

export function etagMatches(ifNoneMatch: string | undefined, etag: string): boolean {
  if (!ifNoneMatch) return false;
  const trimmed = ifNoneMatch.trim();
  if (trimmed === '*') return true;
  const target = stripWeakEtagPrefix(etag);
  return trimmed.split(',').some((part) => stripWeakEtagPrefix(part) === target);
}

export interface WaitUntilLike {
  executionCtx: { waitUntil(promise: Promise<unknown>): void };
}

export function putInHolidaysEdgeCache(
  c: WaitUntilLike,
  cacheReq: Request,
  response: Response,
): void {
  const cache = holidaysEdgeCache();
  if (!cache) return;
  try {
    c.executionCtx.waitUntil(cache.put(cacheReq, response));
  } catch {
    void cache.put(cacheReq, response);
  }
}

export async function deleteFromHolidaysEdgeCache(
  c: WaitUntilLike,
  rawUrl: string,
  canonicalPath: string,
  genParam?: string | null,
): Promise<void> {
  const cache = holidaysEdgeCache();
  if (!cache) return;
  const cacheReq = canonicalEdgeRequest(rawUrl, canonicalPath, genParam);
  try {
    c.executionCtx.waitUntil(cache.delete(cacheReq));
  } catch {
    await cache.delete(cacheReq);
  }
}
