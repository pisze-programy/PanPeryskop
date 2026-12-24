import { Hono, type Context } from 'hono';
import {
  AIRPORT_BY_CODE,
  HOLIDAY_AIRPORTS,
  HOLIDAY_ALL_ORIGIN,
  normalizeSnapshotOrigin,
} from '../holidays/airports';
import {
  canonicalEdgeRequest,
  etagMatches,
  getActiveOriginGeneration,
  getIsolateHolidayEntry,
  getIsolateKillSwitchStatus,
  HOLIDAYS_KILL_SWITCH_EDGE_PATH,
  holidaysEdgeCache,
  putInHolidaysEdgeCache,
  setActiveOriginGeneration,
  setIsolateHolidayEntry,
  setIsolateKillSwitchStatus,
  type CachedKillSwitchStatus,
} from '../holidays/cache';
import {
  assembleOriginSnapshotJson,
  D1HolidaySnapshotStore,
  hasContiguousChunkIndices,
  META_ROW_KEY,
} from '../holidays/snapshotStore';
import {
  HOLIDAY_DISABLED_MESSAGE_DEFAULT,
  type HolidayManifestResponse,
  type HolidayOriginManifestItem,
  type HolidaySnapshotMetaRow,
} from '../holidays/types';
import { GENERATION_RE } from '../holidays/urlSanitizer';

export const holidaysRoutes = new Hono<{ Bindings: Env }>();

const CC_DISABLED = 'public, max-age=60, s-maxage=60';
const CC_MANIFEST = 'public, max-age=300, s-maxage=900, stale-while-revalidate=3600';
const CC_ORIGIN_PINNED = 'public, max-age=1800, s-maxage=21600, stale-while-revalidate=86400';
const CC_ORIGIN_ACTIVE = 'public, max-age=300, s-maxage=1800, stale-while-revalidate=86400';
const CC_NO_STORE = 'no-store';
const FAIL_OPEN_KILL_SWITCH: CachedKillSwitchStatus = {
  enabled: true,
  disabledMessage: null,
  updatedAt: 0,
};

function jsonResponse(body: string, status: number, cacheControl: string, etag?: string): Response {
  const headers = new Headers({
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
  });
  if (etag) headers.set('ETag', etag);
  return new Response(body, { status, headers });
}

function notModifiedResponse(etag: string, cacheControl: string): Response {
  return new Response(null, {
    status: 304,
    headers: {
      ETag: etag,
      'Cache-Control': cacheControl,
    },
  });
}

function disabledManifestResponse(disabledMessage: string, updatedAt: number): Response {
  const payload: HolidayManifestResponse = {
    v: 1,
    enabled: false,
    disabledMessage,
    updatedAt,
    origins: [],
  };
  return jsonResponse(JSON.stringify(payload), 200, CC_DISABLED);
}

function manifestItemForRow(row: HolidaySnapshotMetaRow): HolidayOriginManifestItem | null {
  if (row.offer_count <= 0) return null;
  if (row.origin_code === HOLIDAY_ALL_ORIGIN.code) {
    return {
      code: HOLIDAY_ALL_ORIGIN.code,
      city: HOLIDAY_ALL_ORIGIN.city,
      name: HOLIDAY_ALL_ORIGIN.name,
      country: HOLIDAY_ALL_ORIGIN.country,
      tier: HOLIDAY_ALL_ORIGIN.tier,
      gen: row.active_generation,
      etag: row.etag,
      offerCount: Number(row.offer_count),
      updatedAt: Number(row.updated_at),
    };
  }
  const spec = AIRPORT_BY_CODE.get(row.origin_code);
  if (!spec) return null;
  return {
    code: spec.code,
    city: spec.city,
    name: spec.name,
    country: spec.country,
    tier: spec.tier,
    gen: row.active_generation,
    etag: row.etag,
    offerCount: Number(row.offer_count),
    updatedAt: Number(row.updated_at),
  };
}

function buildOrderedManifestItems(rows: readonly HolidaySnapshotMetaRow[]): HolidayOriginManifestItem[] {
  const byCode = new Map(rows.map((row) => [row.origin_code, row]));
  const codes = [HOLIDAY_ALL_ORIGIN.code, ...HOLIDAY_AIRPORTS.map((airport) => airport.code)];
  return codes
    .map((code) => byCode.get(code))
    .filter((row): row is HolidaySnapshotMetaRow => row !== undefined)
    .map((row) => manifestItemForRow(row))
    .filter((item): item is HolidayOriginManifestItem => item !== null);
}

function computeManifestEtag(metaRow: HolidaySnapshotMetaRow | undefined, origins: readonly HolidayOriginManifestItem[]): string {
  const parts = [metaRow?.active_generation ?? 'none', ...origins.map((item) => `${item.code}:${item.gen}`)];
  let hash = 2166136261;
  const text = parts.join('|');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `"m-${(hash >>> 0).toString(16).padStart(8, '0')}"`;
}

function resolveUpdatedAt(
  metaRow: HolidaySnapshotMetaRow | undefined,
  origins: readonly HolidayOriginManifestItem[],
): number {
  if (metaRow && Number(metaRow.updated_at) > 0) return Number(metaRow.updated_at);
  return origins.reduce((maxTs, item) => Math.max(maxTs, item.updatedAt), 0);
}

function respondFromIsolate(
  entry: { body: string; etag: string; cacheControl: string },
  ifNoneMatch: string | undefined,
  cacheControlOverride?: string,
): Response {
  const cacheControl = cacheControlOverride ?? entry.cacheControl;
  if (etagMatches(ifNoneMatch, entry.etag)) {
    return notModifiedResponse(entry.etag, cacheControl);
  }
  return jsonResponse(entry.body, 200, cacheControl, entry.etag);
}

function respondFromEdge(
  edgeHit: Response,
  ifNoneMatch: string | undefined,
  fallbackCacheControl: string,
): Response {
  const etag = edgeHit.headers.get('ETag') ?? undefined;
  if (etag && etagMatches(ifNoneMatch, etag)) {
    return notModifiedResponse(etag, edgeHit.headers.get('Cache-Control') ?? fallbackCacheControl);
  }
  return edgeHit;
}

async function checkManifestDisabled(
  c: Context<{ Bindings: Env }>,
  cachedKillSwitch: CachedKillSwitchStatus | null,
): Promise<Response | null> {
  const status = cachedKillSwitch ?? (await resolveKillSwitchStatus(c));
  if (status.enabled) return null;
  return disabledManifestResponse(
    status.disabledMessage ?? HOLIDAY_DISABLED_MESSAGE_DEFAULT,
    status.updatedAt,
  );
}

async function handleManifestEnabled(c: Context<{ Bindings: Env }>): Promise<Response> {
  const ifNoneMatch = c.req.header('If-None-Match');
  const cachedKillSwitch = await readCachedKillSwitchStatus(c);
  if (cachedKillSwitch && !cachedKillSwitch.enabled) {
    return disabledManifestResponse(
      cachedKillSwitch.disabledMessage ?? HOLIDAY_DISABLED_MESSAGE_DEFAULT,
      cachedKillSwitch.updatedAt,
    );
  }
  const isolateHit = getIsolateHolidayEntry('manifest');
  if (isolateHit) {
    return (
      (await checkManifestDisabled(c, cachedKillSwitch)) ??
      respondFromIsolate(isolateHit, ifNoneMatch)
    );
  }
  const cacheReq = canonicalEdgeRequest(c.req.url, '/holidays/manifest');
  const edgeHit = await holidaysEdgeCache()?.match(cacheReq);
  if (edgeHit) {
    return (
      (await checkManifestDisabled(c, cachedKillSwitch)) ??
      respondFromEdge(edgeHit, ifNoneMatch, CC_MANIFEST)
    );
  }
  return loadManifestFromD1(c, cacheReq, ifNoneMatch);
}

function statusFromMetaRow(metaRow: HolidaySnapshotMetaRow | null | undefined): CachedKillSwitchStatus {
  if (metaRow && Number(metaRow.enabled) === 0) {
    return {
      enabled: false,
      disabledMessage: metaRow.disabled_message?.trim() || HOLIDAY_DISABLED_MESSAGE_DEFAULT,
      updatedAt: Number(metaRow.updated_at),
    };
  }
  return {
    enabled: true,
    disabledMessage: null,
    updatedAt: Number(metaRow?.updated_at ?? 0),
  };
}

function cacheKillSwitchStatus(c: Context<{ Bindings: Env }>, status: CachedKillSwitchStatus): void {
  setIsolateKillSwitchStatus(status);
  const statusReq = canonicalEdgeRequest(c.req.url, HOLIDAYS_KILL_SWITCH_EDGE_PATH);
  const statusRes = jsonResponse(JSON.stringify(status), 200, CC_DISABLED);
  putInHolidaysEdgeCache(c, statusReq, statusRes);
}

async function parseEdgeKillSwitchJson(edgeHit: Response): Promise<Partial<CachedKillSwitchStatus> | null> {
  try {
    return (await edgeHit.json()) as Partial<CachedKillSwitchStatus>;
  } catch {
    return null;
  }
}

async function readKillSwitchFromEdge(
  c: Context<{ Bindings: Env }>,
): Promise<CachedKillSwitchStatus | null> {
  const statusReq = canonicalEdgeRequest(c.req.url, HOLIDAYS_KILL_SWITCH_EDGE_PATH);
  const edgeHit = await holidaysEdgeCache()?.match(statusReq).catch(() => undefined);
  if (!edgeHit) return null;
  const parsed = await parseEdgeKillSwitchJson(edgeHit);
  if (!parsed || typeof parsed.enabled !== 'boolean') return null;
  const status: CachedKillSwitchStatus = {
    enabled: parsed.enabled,
    disabledMessage: typeof parsed.disabledMessage === 'string' ? parsed.disabledMessage : null,
    updatedAt: typeof parsed.updatedAt === 'number' ? parsed.updatedAt : 0,
  };
  setIsolateKillSwitchStatus(status);
  return status;
}

async function readCachedKillSwitchStatus(
  c: Context<{ Bindings: Env }>,
): Promise<CachedKillSwitchStatus | null> {
  const isolateHit = getIsolateKillSwitchStatus();
  if (isolateHit) return isolateHit;
  return readKillSwitchFromEdge(c);
}

async function readKillSwitchFromD1(
  c: Context<{ Bindings: Env }>,
): Promise<CachedKillSwitchStatus> {
  try {
    const store = new D1HolidaySnapshotStore(c.env.DB);
    const metaRow = await store.getOriginMeta(META_ROW_KEY);
    const status = statusFromMetaRow(metaRow);
    cacheKillSwitchStatus(c, status);
    return status;
  } catch {
    return FAIL_OPEN_KILL_SWITCH;
  }
}

async function resolveKillSwitchStatus(
  c: Context<{ Bindings: Env }>,
): Promise<CachedKillSwitchStatus> {
  const cached = await readCachedKillSwitchStatus(c);
  if (cached) return cached;
  return readKillSwitchFromD1(c);
}

async function loadManifestFromD1(
  c: Context<{ Bindings: Env }>,
  cacheReq: Request,
  ifNoneMatch: string | undefined,
): Promise<Response> {
  const store = new D1HolidaySnapshotStore(c.env.DB);
  const rows = await store.getAllMeta();
  const metaRow = rows.find((row) => row.origin_code === META_ROW_KEY);
  const status = statusFromMetaRow(metaRow);
  cacheKillSwitchStatus(c, status);
  if (!status.enabled) {
    return disabledManifestResponse(
      status.disabledMessage ?? HOLIDAY_DISABLED_MESSAGE_DEFAULT,
      status.updatedAt,
    );
  }
  const origins = buildOrderedManifestItems(rows);
  const payload: HolidayManifestResponse = {
    v: 1,
    enabled: true,
    disabledMessage: null,
    updatedAt: resolveUpdatedAt(metaRow, origins),
    origins,
  };
  const body = JSON.stringify(payload);
  const etag = computeManifestEtag(metaRow, origins);
  setIsolateHolidayEntry('manifest', body, etag, CC_MANIFEST, 60_000);
  if (etagMatches(ifNoneMatch, etag)) return notModifiedResponse(etag, CC_MANIFEST);
  const res = jsonResponse(body, 200, CC_MANIFEST, etag);
  putInHolidaysEdgeCache(c, cacheReq, res.clone());
  return res;
}

holidaysRoutes.get('/manifest', async (c) => {
  if (c.env.HOLIDAYS_ENABLED !== 'true') {
    return disabledManifestResponse(HOLIDAY_DISABLED_MESSAGE_DEFAULT, 0);
  }
  return handleManifestEnabled(c);
});

function parseWhitelistedGen(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return GENERATION_RE.test(trimmed) ? trimmed : null;
}

function resolveTargetGeneration(
  meta: HolidaySnapshotMetaRow,
  genParam: string | null,
): { generation: string; pinned: boolean; isActive: boolean } {
  if (genParam && genParam === meta.active_generation) {
    return { generation: genParam, pinned: true, isActive: true };
  }
  if (genParam && meta.previous_generation && genParam === meta.previous_generation) {
    return { generation: genParam, pinned: true, isActive: false };
  }
  return { generation: meta.active_generation, pinned: false, isActive: true };
}

function chunksMatchSnapshot(
  chunks: ReadonlyArray<{ chunk_idx: number; payload: string }>,
  meta: HolidaySnapshotMetaRow,
  isActive: boolean,
): boolean {
  if (chunks.length === 0) return false;
  if (!hasContiguousChunkIndices(chunks)) return false;
  if (isActive) return chunks.length === Number(meta.chunk_count);
  return true;
}

async function loadOriginFromD1(
  c: Context<{ Bindings: Env }>,
  origin: string,
  genParam: string | null,
  cacheReq: Request,
  ifNoneMatch: string | undefined,
): Promise<Response> {
  const store = new D1HolidaySnapshotStore(c.env.DB);
  const meta = await store.getOriginMeta(origin);
  if (!meta || Number(meta.offer_count) <= 0) {
    return jsonResponse(JSON.stringify({ error: 'Snapshot not found' }), 404, CC_NO_STORE);
  }
  const target = resolveTargetGeneration(meta, genParam);
  const etag = `"${target.generation}"`;
  const cacheControl = target.pinned ? CC_ORIGIN_PINNED : CC_ORIGIN_ACTIVE;
  if (etagMatches(ifNoneMatch, etag)) return notModifiedResponse(etag, cacheControl);
  const chunks = await store.getOriginChunks(origin, target.generation);
  if (!chunksMatchSnapshot(chunks, meta, target.isActive)) {
    return jsonResponse(JSON.stringify({ error: 'Snapshot incomplete' }), 503, CC_NO_STORE);
  }
  const body = assembleOriginSnapshotJson(origin, target.generation, Number(meta.updated_at), chunks);
  const cacheKey = `origin:${origin}:${target.generation}`;
  setIsolateHolidayEntry(cacheKey, body, etag, cacheControl);
  if (target.isActive) setActiveOriginGeneration(origin, target.generation);
  const res = jsonResponse(body, 200, cacheControl, etag);
  putInHolidaysEdgeCache(c, cacheReq, res.clone());
  return res;
}

async function handleOriginEnabled(
  c: Context<{ Bindings: Env }>,
  origin: string,
): Promise<Response> {
  const killSwitch = await resolveKillSwitchStatus(c);
  if (!killSwitch.enabled) {
    const message = killSwitch.disabledMessage ?? HOLIDAY_DISABLED_MESSAGE_DEFAULT;
    return jsonResponse(JSON.stringify({ error: message }), 503, CC_NO_STORE);
  }
  const genParam = parseWhitelistedGen(c.req.query('gen'));
  const ifNoneMatch = c.req.header('If-None-Match');
  const resolvedGen = genParam ?? getActiveOriginGeneration(origin);
  const isolateHit = resolvedGen ? getIsolateHolidayEntry(`origin:${origin}:${resolvedGen}`) : null;
  const cacheControl = genParam ? CC_ORIGIN_PINNED : CC_ORIGIN_ACTIVE;
  if (isolateHit) return respondFromIsolate(isolateHit, ifNoneMatch, cacheControl);
  const cacheReq = canonicalEdgeRequest(c.req.url, `/holidays/origins/${origin}`, genParam);
  const edgeHit = await holidaysEdgeCache()?.match(cacheReq);
  if (edgeHit) return respondFromEdge(edgeHit, ifNoneMatch, cacheControl);
  return loadOriginFromD1(c, origin, genParam, cacheReq, ifNoneMatch);
}

holidaysRoutes.get('/origins/:iata', async (c) => {
  if (c.env.HOLIDAYS_ENABLED !== 'true') {
    return jsonResponse(JSON.stringify({ error: 'Holidays module disabled' }), 503, CC_NO_STORE);
  }
  const origin = normalizeSnapshotOrigin(c.req.param('iata'));
  if (!origin) {
    return jsonResponse(JSON.stringify({ error: 'Unknown origin IATA' }), 404, CC_NO_STORE);
  }
  return handleOriginEnabled(c, origin);
});
