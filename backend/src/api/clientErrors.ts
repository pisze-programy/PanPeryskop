import { Hono } from 'hono';
import { nanoid } from 'nanoid';

export const clientErrorRoutes = new Hono<{ Bindings: Env }>();

const RATE_WINDOW_MS = 60_000;
const AUTHED_IP_MAX = 20;
const PUBLIC_IP_MAX = 5;
const GLOBAL_BURST_MAX = 60;
const MAX_RATE_ENTRIES = 2_048;

interface RateEntry {
  windowStart: number;
  count: number;
}

const ipRates = new Map<string, RateEntry>();
let globalRate: RateEntry = { windowStart: 0, count: 0 };

export function resetClientErrorRateLimit(): void {
  ipRates.clear();
  globalRate = { windowStart: 0, count: 0 };
}

function hasValidClientHeader(header: string | undefined, configured: string | undefined): boolean {
  if (!header || !configured) return false;
  return configured.split(',').map((token) => token.trim()).filter(Boolean).includes(header);
}

function evictOldestIp(): void {
  if (ipRates.size < MAX_RATE_ENTRIES) return;
  const firstKey = ipRates.keys().next().value;
  if (firstKey !== undefined) ipRates.delete(firstKey);
}

function isIpRateLimited(ip: string, now: number, limit: number): boolean {
  const key = ip || 'unknown';
  const entry = ipRates.get(key);
  if (!entry || now - entry.windowStart >= RATE_WINDOW_MS) {
    evictOldestIp();
    ipRates.set(key, { windowStart: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > limit;
}

function isGlobalRateLimited(now: number): boolean {
  if (now - globalRate.windowStart >= RATE_WINDOW_MS) {
    globalRate = { windowStart: now, count: 1 };
    return false;
  }
  globalRate.count += 1;
  return globalRate.count > GLOBAL_BURST_MAX;
}

function trimmedField(value: unknown, maxLen: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed.slice(0, maxLen) : null;
}

clientErrorRoutes.post('/errors', async (c) => {
  const now = Date.now();
  const ip = c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0].trim() ?? '';
  const hasClientToken = hasValidClientHeader(c.req.header('x-pp-client'), c.env.META_CLIENT_TOKEN);
  const ipLimit = hasClientToken ? AUTHED_IP_MAX : PUBLIC_IP_MAX;

  // Check per-IP limit first so one abusive IP cannot burn the isolate-wide bucket.
  if (isIpRateLimited(ip, now, ipLimit) || isGlobalRateLimited(now)) {
    return c.json({ ok: false, error: 'rate limited' }, 429);
  }

  const body = await c.req
    .json<{ device_id?: unknown; error_type?: unknown; message?: unknown; meta?: unknown }>()
    .catch(() => null);
  const errorType = trimmedField(body?.error_type, 100);
  if (!errorType) {
    return c.json({ ok: false, error: 'error_type is required' }, 400);
  }

  const deviceId = trimmedField(body?.device_id, 200);
  const message = trimmedField(body?.message, 1000);
  const meta = body?.meta !== undefined ? JSON.stringify(body.meta).slice(0, 4000) : null;

  await c.env.DB
    .prepare(
      'INSERT INTO client_errors (id, device_id, error_type, message, meta, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
    .bind(nanoid(24), deviceId, errorType, message, meta, now)
    .run();

  return c.json({ ok: true });
});
