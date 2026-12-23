import { Hono, type Context } from 'hono';
import { hasBearerSecret } from '../core/bearerAuth';
import { normalizeSnapshotOrigin } from '../holidays/airports';
import {
  clearHolidaysCache,
  deleteFromHolidaysEdgeCache,
  HOLIDAYS_KILL_SWITCH_EDGE_PATH,
  invalidateHolidaysOrigin,
} from '../holidays/cache';
import { D1HolidaySnapshotStore, utcDayOf } from '../holidays/snapshotStore';
import { GENERATION_RE, validateAndStripChunk } from '../holidays/urlSanitizer';

export const holidaysAdminRoutes = new Hono<{ Bindings: Env }>();

const MAX_CHUNK_IDX = 30;

async function authorizeHolidaysVps(c: Context<{ Bindings: Env }>): Promise<Response | null> {
  const configuredToken = c.env.HOLIDAYS_VPS_TOKEN;
  if (!configuredToken) {
    return c.json({ error: 'HOLIDAYS_VPS_TOKEN not configured' }, 503);
  }
  const allowed = await hasBearerSecret(c.req.header('Authorization'), configuredToken);
  if (!allowed) return c.json({ error: 'Forbidden' }, 403);
  return null;
}

function parseChunkIndex(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const idx = parseInt(raw, 10);
  if (idx < 0 || idx > MAX_CHUNK_IDX) return null;
  return idx;
}

function parsePositiveInt(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > max) {
    return null;
  }
  return value;
}

function parseNonNegativeInt(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > max) {
    return null;
  }
  return value;
}

holidaysAdminRoutes.get('/holidays/state', async (c) => {
  const denied = await authorizeHolidaysVps(c);
  if (denied) return denied;
  const store = new D1HolidaySnapshotStore(c.env.DB);
  const rows = await store.getAllMeta();
  return c.json({
    enabledEnv: c.env.HOLIDAYS_ENABLED === 'true',
    origins: rows,
  });
});

holidaysAdminRoutes.post('/holidays/origins/:iata/chunks/:idx', async (c) => {
  const denied = await authorizeHolidaysVps(c);
  if (denied) return denied;
  const originCode = normalizeSnapshotOrigin(c.req.param('iata'));
  const chunkIdx = parseChunkIndex(c.req.param('idx'));
  if (!originCode || chunkIdx === null) {
    return c.json({ error: 'Invalid origin or chunk index' }, 400);
  }
  const body = (await c.req.json<Record<string, unknown>>().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.generation !== 'string' || !GENERATION_RE.test(body.generation)) {
    return c.json({ error: 'Invalid generation' }, 422);
  }
  const checked = validateAndStripChunk(body.offers);
  if (!checked.ok) {
    return c.json({ error: checked.error }, 422);
  }
  const nowMs = Date.now();
  const store = new D1HolidaySnapshotStore(c.env.DB);
  const result = await store.writeChunk({
    originCode,
    generation: body.generation,
    chunkIdx,
    offerCount: checked.value.offers.length,
    rawBytes: checked.value.rawBytes,
    innerPayload: checked.value.innerPayload,
    nowMs,
    utcDay: utcDayOf(nowMs),
  });
  if (!result.ok) return c.json({ error: result.error }, result.status);
  return c.json({
    ok: true,
    originCode,
    chunkIdx,
    generation: body.generation,
    offerCount: checked.value.offers.length,
    rawBytes: checked.value.rawBytes,
    estimatedDailyWrites: result.value.estimatedDailyWrites,
  });
});

holidaysAdminRoutes.post('/holidays/origins/:iata/commit', async (c) => {
  const denied = await authorizeHolidaysVps(c);
  if (denied) return denied;
  const originCode = normalizeSnapshotOrigin(c.req.param('iata'));
  if (!originCode) return c.json({ error: 'Invalid origin IATA' }, 400);
  const body = (await c.req.json<Record<string, unknown>>().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.generation !== 'string' || !GENERATION_RE.test(body.generation)) {
    return c.json({ error: 'Invalid generation' }, 422);
  }
  const chunkCount = parsePositiveInt(body.chunkCount, MAX_CHUNK_IDX + 1);
  const offerCount = parsePositiveInt(body.offerCount, 5000);
  const rawBytes = parsePositiveInt(body.rawBytes, 4_000_000);
  const sourceUpdatedAt = parsePositiveInt(body.sourceUpdatedAt, Number.MAX_SAFE_INTEGER);
  if (chunkCount === null || offerCount === null || rawBytes === null || sourceUpdatedAt === null) {
    return c.json({ error: 'Invalid commit metadata' }, 422);
  }
  const nowMs = Date.now();
  const store = new D1HolidaySnapshotStore(c.env.DB);
  const result = await store.commitOrigin({
    originCode,
    generation: body.generation,
    chunkCount,
    offerCount,
    rawBytes,
    sourceUpdatedAt,
    nowMs,
    utcDay: utcDayOf(nowMs),
  });
  if (!result.ok) return c.json({ error: result.error }, result.status);
  invalidateHolidaysOrigin(originCode);
  await deleteFromHolidaysEdgeCache(c, c.req.url, '/holidays/manifest');
  await deleteFromHolidaysEdgeCache(c, c.req.url, `/holidays/origins/${originCode}`);
  return c.json({
    ok: true,
    originCode,
    generation: body.generation,
    etag: result.value.etag,
    previousGeneration: result.value.previousGeneration,
  });
});

holidaysAdminRoutes.post('/holidays/manifest', async (c) => {
  const denied = await authorizeHolidaysVps(c);
  if (denied) return denied;
  const body = (await c.req.json<Record<string, unknown>>().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.generation !== 'string' || !GENERATION_RE.test(body.generation)) {
    return c.json({ error: 'Invalid generation' }, 422);
  }
  const offerCount = parseNonNegativeInt(body.offerCount, 100_000);
  const chunkCount = parseNonNegativeInt(body.chunkCount, 500);
  const rawBytes = parseNonNegativeInt(body.rawBytes, 50_000_000);
  const sourceUpdatedAt = parsePositiveInt(body.sourceUpdatedAt, Number.MAX_SAFE_INTEGER);
  if (offerCount === null || chunkCount === null || rawBytes === null || sourceUpdatedAt === null) {
    return c.json({ error: 'Invalid manifest metadata' }, 422);
  }
  const store = new D1HolidaySnapshotStore(c.env.DB);
  await store.commitManifest({
    generation: body.generation,
    offerCount,
    chunkCount,
    rawBytes,
    sourceUpdatedAt,
    nowMs: Date.now(),
  });
  clearHolidaysCache();
  await deleteFromHolidaysEdgeCache(c, c.req.url, '/holidays/manifest');
  return c.json({ ok: true, generation: body.generation });
});

holidaysAdminRoutes.post('/holidays/status', async (c) => {
  const denied = await authorizeHolidaysVps(c);
  if (denied) return denied;
  const body = (await c.req.json<Record<string, unknown>>().catch(() => null)) as Record<string, unknown> | null;
  if (!body || typeof body.enabled !== 'boolean') {
    return c.json({ error: 'enabled boolean is required' }, 400);
  }
  const disabledMessage =
    typeof body.disabledMessage === 'string' && body.disabledMessage.trim().length > 0
      ? body.disabledMessage.trim().slice(0, 240)
      : null;
  const store = new D1HolidaySnapshotStore(c.env.DB);
  await store.setKillSwitchStatus({
    enabled: body.enabled,
    disabledMessage,
    nowMs: Date.now(),
  });
  clearHolidaysCache();
  await deleteFromHolidaysEdgeCache(c, c.req.url, '/holidays/manifest');
  await deleteFromHolidaysEdgeCache(c, c.req.url, HOLIDAYS_KILL_SWITCH_EDGE_PATH);
  return c.json({ ok: true, enabled: body.enabled, disabledMessage });
});
