import { Hono } from 'hono';
import { sendCheckout, CheckoutReport } from '../analytics/meta';

export const metaRoutes = new Hono<{ Bindings: Env }>();

const KINDS = new Set(['city', 'event', 'place', 'story', 'flight', 'bus', 'stay', 'banner', 'car', 'luggage', 'partner', 'holiday']);
const EXTINFO_FIELDS = 16;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ZERO_UUID = '00000000-0000-0000-0000-000000000000';
const RATE_WINDOW_MS = 60_000;
const RATE_MAX_REQUESTS = 60;
const DEDUP_TTL_MS = 10 * 60_000;
const MAX_CACHE_ENTRIES = 2_048;

interface RateEntry {
  windowStart: number;
  count: number;
}

const rateLimits = new Map<string, RateEntry>();
const seenEvents = new Map<string, number>();

export function resetMetaRouteState(): void {
  rateLimits.clear();
  seenEvents.clear();
}

interface RawBody {
  event_id?: unknown;
  kind?: unknown;
  content_id?: unknown;
  label?: unknown;
  anon_id?: unknown;
  tracking_enabled?: unknown;
  extinfo?: unknown;
  madid?: unknown;
}

metaRoutes.post('/checkout', async (c) => {
  if (!isAuthorizedClient(c.req.header('x-pp-client'), c.env.META_CLIENT_TOKEN)) {
    return c.json({ ok: false, error: 'unauthorized' }, 401);
  }
  const ip = c.req.header('cf-connecting-ip') ?? '';
  const now = Date.now();
  if (isRateLimited(ip, now)) {
    return c.json({ ok: false, error: 'rate limited' }, 429);
  }
  const body = (await c.req.json().catch(() => null)) as RawBody | null;
  const report = toReport(body);
  if (!report) {
    console.warn(`meta report rejected: ${summary(body)}`);
    return c.json({ ok: false, error: 'invalid report' }, 400);
  }
  if (isDuplicateEvent(report.eventId, now)) {
    return c.json({ ok: true, deduped: true });
  }
  const agent = c.req.header('user-agent') ?? '';
  c.executionCtx.waitUntil(sendCheckout(c.env, report, ip, agent));
  return c.json({ ok: true });
});

function isAuthorizedClient(header: string | undefined, configured: string | undefined): boolean {
  if (!header || !configured) return false;
  return configured.split(',').map((token) => token.trim()).filter(Boolean).includes(header);
}

function evictOldest<K, V>(cache: Map<K, V>): void {
  if (cache.size < MAX_CACHE_ENTRIES) return;
  const firstKey = cache.keys().next().value;
  if (firstKey !== undefined) cache.delete(firstKey);
}

function isRateLimited(ip: string, now: number): boolean {
  const key = ip || 'unknown';
  const entry = rateLimits.get(key);
  if (!entry || now - entry.windowStart >= RATE_WINDOW_MS) {
    evictOldest(rateLimits);
    rateLimits.set(key, { windowStart: now, count: 1 });
    return false;
  }
  entry.count += 1;
  return entry.count > RATE_MAX_REQUESTS;
}

function isDuplicateEvent(eventId: string, now: number): boolean {
  const seenAt = seenEvents.get(eventId);
  if (seenAt !== undefined && now - seenAt < DEDUP_TTL_MS) return true;
  evictOldest(seenEvents);
  seenEvents.set(eventId, now);
  return false;
}

function toReport(body: RawBody | null): CheckoutReport | null {
  if (!body) return null;
  const eventId = text(body.event_id, 8, 64);
  const label = clippedText(body.label, 1, 128);
  const contentId = clippedText(body.content_id, 1, 128);
  const anonId = text(body.anon_id, 8, 64);
  const kind = typeof body.kind === 'string' && KINDS.has(body.kind) ? body.kind : null;
  const extinfo = strings(body.extinfo);
  if (!eventId || !label || !contentId || !anonId || !kind || !extinfo) return null;
  const madid = validMadid(body.madid);
  return {
    eventId,
    kind,
    contentId,
    label,
    anonId,
    trackingEnabled: body.tracking_enabled === 1 ? 1 : 0,
    extinfo,
    ...(madid ? { madid } : {}),
  };
}

function summary(body: RawBody | null): string {
  if (!body) return 'no body';
  const fields = ['event_id', 'kind', 'content_id', 'label', 'anon_id'] as const;
  const lengths = fields.map((name) => `${name}=${String(body[name] ?? '').length}`);
  const extinfo = Array.isArray(body.extinfo) ? body.extinfo.length : 'none';
  return `${lengths.join(' ')} extinfo=${extinfo}`;
}

function text(value: unknown, min: number, max: number): string | null {
  return typeof value === 'string' && value.length >= min && value.length <= max ? value : null;
}

function clippedText(value: unknown, min: number, max: number): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length < min) return null;
  return trimmed.slice(0, max);
}

function validMadid(value: unknown): string | undefined {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  if (!UUID_PATTERN.test(trimmed)) return undefined;
  if (trimmed.toLowerCase() === ZERO_UUID) return undefined;
  return trimmed;
}

function strings(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length !== EXTINFO_FIELDS) return null;
  return value.every((entry) => typeof entry === 'string' && entry.length <= 64)
    ? (value as string[])
    : null;
}
