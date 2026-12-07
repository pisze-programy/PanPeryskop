import { Hono, Context } from 'hono';
import { nanoid } from 'nanoid';
import { CONFIG } from '../config/index';
import { User, defaultUsername } from '../core/models';
import { APPLE_JWKS_URL, GOOGLE_JWKS_URL, verifyIdToken } from './oauth';
import { mediaUrl, originFromRequest } from '../core/media';

export const authRoutes = new Hono<{ Bindings: Env }>();

export const SYSTEM_AUTH_PROVIDER = 'system';
export const DEVICE_AUTH_WINDOW_MS = 10 * 60_000;
export const DEVICE_AUTH_IP_MAX = 20;
export const DEVICE_AUTH_GLOBAL_MAX = 120;

const MAX_RATE_ENTRIES = 2_048;
const MAX_DEVICE_ID_LENGTH = 200;
const LAST_SEEN_THROTTLE_MS = 3_600_000;

type OAuthProvider = 'apple' | 'google';
type OAuthIdColumn = 'apple_id' | 'google_id';

interface RateEntry {
  windowStart: number;
  count: number;
}

interface SessionPayload {
  session_token: string;
  user_id: string;
  role: string;
  username: string | null;
  avatar_key: string | null;
  is_new: boolean;
}

type DeviceSessionResult =
  | { kind: 'forbidden' }
  | { kind: 'ok'; session: SessionPayload };

type OAuthIdentityResult =
  | { ok: true; providerId: string; displayName?: string }
  | { ok: false; response: Response };

type AuthenticatedUserRow = User & { last_seen?: number | null };

const deviceIpRates = new Map<string, RateEntry>();
let deviceGlobalRate: RateEntry = { windowStart: 0, count: 0 };

export function resetDeviceAuthRateLimit(): void {
  deviceIpRates.clear();
  deviceGlobalRate = { windowStart: 0, count: 0 };
}

export function isReservedDeviceId(deviceId: string): boolean {
  return deviceId.trim() === CONFIG.seed.deviceId;
}

export function isProtectedSystemUser(
  user: Pick<User, 'device_id' | 'role' | 'auth_provider'>,
): boolean {
  if (isReservedDeviceId(user.device_id)) return true;
  if (user.role !== 'user') return true;
  return user.auth_provider === SYSTEM_AUTH_PROVIDER;
}

function hasLinkedOAuth(user: Pick<User, 'apple_id' | 'google_id'>): boolean {
  return user.apple_id != null || user.google_id != null;
}

function isLinkableDeviceUser(user: User): boolean {
  if (isProtectedSystemUser(user)) return false;
  if (user.auth_provider !== 'device') return false;
  return !hasLinkedOAuth(user);
}

function evictOldestRateIp(): void {
  if (deviceIpRates.size < MAX_RATE_ENTRIES) return;
  const firstKey = deviceIpRates.keys().next().value;
  if (firstKey !== undefined) deviceIpRates.delete(firstKey);
}

function retryAfterSeconds(windowStart: number, now: number): number {
  const remainingMs = windowStart + DEVICE_AUTH_WINDOW_MS - now;
  return Math.max(1, Math.ceil(remainingMs / 1000));
}

function consumeIpRate(ip: string, now: number): number | null {
  const key = ip || 'unknown';
  const entry = deviceIpRates.get(key);
  if (!entry || now - entry.windowStart >= DEVICE_AUTH_WINDOW_MS) {
    evictOldestRateIp();
    deviceIpRates.set(key, { windowStart: now, count: 1 });
    return null;
  }
  entry.count += 1;
  return entry.count > DEVICE_AUTH_IP_MAX ? retryAfterSeconds(entry.windowStart, now) : null;
}

function consumeGlobalRate(now: number): number | null {
  if (now - deviceGlobalRate.windowStart >= DEVICE_AUTH_WINDOW_MS) {
    deviceGlobalRate = { windowStart: now, count: 1 };
    return null;
  }
  deviceGlobalRate.count += 1;
  return deviceGlobalRate.count > DEVICE_AUTH_GLOBAL_MAX
    ? retryAfterSeconds(deviceGlobalRate.windowStart, now)
    : null;
}

function checkDeviceAuthRateLimit(ip: string, now: number): number | null {
  // Check per-IP limit first so one abusive IP cannot burn the isolate-wide bucket.
  const ipRetry = consumeIpRate(ip, now);
  if (ipRetry !== null) return ipRetry;
  return consumeGlobalRate(now);
}

function extractClientIp(c: Context<{ Bindings: Env }>): string {
  return c.req.header('cf-connecting-ip') ?? c.req.header('x-forwarded-for')?.split(',')[0].trim() ?? '';
}

async function logAuthEvent(
  db: D1Database,
  event: 'login' | 'logout' | 'register',
  user: { id?: string; device_id?: string } | null,
  provider: string,
  success = 1,
): Promise<void> {
  try {
    await db
      .prepare(
        'INSERT INTO auth_events (id, user_id, device_id, event, provider, success, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
      )
      .bind(nanoid(24), user?.id ?? null, user?.device_id ?? null, event, provider, success, Date.now())
      .run();
  } catch {
    // Telemetry failure must not block authentication.
  }
}

export async function isBanned(db: D1Database, deviceId: string): Promise<boolean> {
  const row = await db
    .prepare('SELECT 1 AS banned FROM banned_devices WHERE device_id = ?')
    .bind(deviceId)
    .first<{ banned: number }>();
  return Boolean(row);
}

function isValidDeviceId(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= MAX_DEVICE_ID_LENGTH;
}

function toAuthJson(session: SessionPayload, provider: string, origin: string) {
  return {
    session_token: session.session_token,
    user_id: session.user_id,
    role: session.role,
    username: session.username,
    auth_provider: provider,
    avatar_url: mediaUrl(origin, session.avatar_key),
    is_new: session.is_new,
  };
}

async function issueDeviceSession(db: D1Database, deviceId: string): Promise<DeviceSessionResult> {
  const sessionToken = nanoid(48);
  const existing = await db
    .prepare('SELECT * FROM users WHERE device_id = ?')
    .bind(deviceId)
    .first<User>();

  if (existing) {
    return refreshExistingDeviceSession(db, existing, sessionToken);
  }

  const id = nanoid(16);
  const username = defaultUsername();
  await db
    .prepare(
      'INSERT INTO users (id, device_id, session_token, role, username, auth_provider, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(id, deviceId, sessionToken, 'user', username, 'device', Date.now())
    .run();

  return {
    kind: 'ok',
    session: { session_token: sessionToken, user_id: id, role: 'user', username, avatar_key: null, is_new: true },
  };
}

async function refreshExistingDeviceSession(
  db: D1Database,
  existing: User,
  sessionToken: string,
): Promise<DeviceSessionResult> {
  if (!isLinkableDeviceUser(existing)) return { kind: 'forbidden' };
  await db.prepare('UPDATE users SET session_token = ? WHERE id = ?').bind(sessionToken, existing.id).run();
  return {
    kind: 'ok',
    session: {
      session_token: sessionToken,
      user_id: existing.id,
      role: existing.role,
      username: existing.username,
      avatar_key: existing.avatar_key,
      is_new: false,
    },
  };
}

authRoutes.post('/device', async (c) => {
  const retryAfter = checkDeviceAuthRateLimit(extractClientIp(c), Date.now());
  if (retryAfter !== null) {
    c.header('Retry-After', String(retryAfter));
    return c.json({ error: 'Too many requests' }, 429);
  }

  const body = await c.req.json<{ device_id?: unknown }>().catch(() => null);
  const deviceId = body?.device_id;
  if (!isValidDeviceId(deviceId)) {
    return c.json({ error: 'Invalid device_id' }, 400);
  }

  if (isReservedDeviceId(deviceId)) {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const db = c.env.DB;
  if (await isBanned(db, deviceId)) {
    return c.json({ error: 'banned' }, 403);
  }

  const result = await issueDeviceSession(db, deviceId);
  if (result.kind === 'forbidden') {
    return c.json({ error: 'Forbidden' }, 403);
  }

  const { session } = result;
  await logAuthEvent(db, session.is_new ? 'register' : 'login', { id: session.user_id, device_id: deviceId }, 'device');
  return c.json(toAuthJson(session, 'device', originFromRequest(c)), session.is_new ? 201 : 200);
});

async function verifyProdOAuthIdentity(
  c: Context<{ Bindings: Env }>,
  provider: OAuthProvider,
  body: Record<string, unknown>,
): Promise<OAuthIdentityResult> {
  const token = body.identity_token;
  if (typeof token !== 'string' || token.length === 0) {
    return { ok: false, response: c.json({ error: 'Missing identity_token' }, 400) };
  }
  const audience = provider === 'apple' ? c.env.APPLE_CLIENT_ID : c.env.GOOGLE_CLIENT_ID;
  if (!audience) {
    return { ok: false, response: c.json({ error: 'OAuth not configured' }, 500) };
  }
  const jwksUrl = provider === 'apple' ? APPLE_JWKS_URL : GOOGLE_JWKS_URL;
  const issuers =
    provider === 'apple'
      ? ['https://appleid.apple.com']
      : ['https://accounts.google.com', 'accounts.google.com'];
  try {
    const payload = await verifyIdToken({ jwksUrl, issuers, audience, token });
    const displayName = provider === 'apple' ? undefined : payload.given_name || payload.name;
    return { ok: true, providerId: payload.sub, displayName };
  } catch (e) {
    console.error(`${provider} id_token verify failed: ${(e as Error).message} (aud=${audience})`);
    return { ok: false, response: c.json({ error: 'Invalid identity_token' }, 401) };
  }
}

function nonEmptyString(value: unknown): string {
  return typeof value === 'string' && value.length > 0 ? value : '';
}

function resolveDevOAuthIdentity(
  c: Context<{ Bindings: Env }>,
  provider: OAuthProvider,
  body: Record<string, unknown>,
): OAuthIdentityResult {
  const providerId = nonEmptyString(body[`${provider}_user_id`]) || nonEmptyString(body.identity_token);
  if (!providerId) {
    return { ok: false, response: c.json({ error: `Missing ${provider}_user_id (dev mode)` }, 400) };
  }
  const displayName = typeof body.full_name === 'string' ? body.full_name : undefined;
  return { ok: true, providerId, displayName };
}

async function resolveOAuthIdentity(
  c: Context<{ Bindings: Env }>,
  provider: OAuthProvider,
  body: Record<string, unknown>,
): Promise<OAuthIdentityResult> {
  if (c.env.ENVIRONMENT === 'production') {
    return verifyProdOAuthIdentity(c, provider, body);
  }
  return resolveDevOAuthIdentity(c, provider, body);
}

async function loginExistingOAuthUser(
  c: Context<{ Bindings: Env }>,
  user: User,
  provider: OAuthProvider,
): Promise<Response> {
  if (isProtectedSystemUser(user)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const db = c.env.DB;
  if (await isBanned(db, user.device_id)) {
    return c.json({ error: 'banned' }, 403);
  }
  const sessionToken = nanoid(48);
  await db
    .prepare('UPDATE users SET session_token = ?, auth_provider = ? WHERE id = ?')
    .bind(sessionToken, provider, user.id)
    .run();
  await logAuthEvent(db, 'login', { id: user.id, device_id: user.device_id }, provider);
  const session: SessionPayload = {
    session_token: sessionToken,
    user_id: user.id,
    role: user.role,
    username: user.username,
    avatar_key: user.avatar_key,
    is_new: false,
  };
  return c.json(toAuthJson(session, provider, originFromRequest(c)));
}

async function linkExistingDeviceUser(
  c: Context<{ Bindings: Env }>,
  user: User,
  provider: OAuthProvider,
  idColumn: OAuthIdColumn,
  providerId: string,
): Promise<Response> {
  if (!isLinkableDeviceUser(user)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const db = c.env.DB;
  const sessionToken = nanoid(48);
  await db
    .prepare(`UPDATE users SET ${idColumn} = ?, auth_provider = ?, session_token = ? WHERE id = ?`)
    .bind(providerId, provider, sessionToken, user.id)
    .run();
  await logAuthEvent(db, 'login', { id: user.id, device_id: user.device_id }, provider);
  const session: SessionPayload = {
    session_token: sessionToken,
    user_id: user.id,
    role: user.role,
    username: user.username,
    avatar_key: user.avatar_key,
    is_new: false,
  };
  return c.json(toAuthJson(session, provider, originFromRequest(c)));
}

async function createOAuthUser(
  c: Context<{ Bindings: Env }>,
  deviceId: string,
  provider: OAuthProvider,
  idColumn: OAuthIdColumn,
  providerId: string,
  displayName: string | undefined,
): Promise<Response> {
  const db = c.env.DB;
  const id = nanoid(16);
  const sessionToken = nanoid(48);
  const trimmedName = displayName?.trim() ?? '';
  const username = trimmedName.length > 0 ? trimmedName : defaultUsername();
  await db
    .prepare(
      `INSERT INTO users (id, device_id, session_token, role, username, auth_provider, ${idColumn}, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .bind(id, deviceId, sessionToken, 'user', username, provider, providerId, Date.now())
    .run();
  await logAuthEvent(db, 'register', { id, device_id: deviceId }, provider);
  const session: SessionPayload = {
    session_token: sessionToken,
    user_id: id,
    role: 'user',
    username,
    avatar_key: null,
    is_new: true,
  };
  return c.json(toAuthJson(session, provider, originFromRequest(c)), 201);
}

// Dev mode skips JWT verification so OAuth stays testable without paid Apple credentials.
async function appleOrGoogleLogin(
  c: Context<{ Bindings: Env }>,
  provider: OAuthProvider,
): Promise<Response> {
  const body = await c.req.json<Record<string, unknown>>().catch(() => null);
  const deviceId = body?.device_id;
  if (!body || !isValidDeviceId(deviceId)) {
    return c.json({ error: 'Invalid device_id' }, 400);
  }
  if (isReservedDeviceId(deviceId)) {
    return c.json({ error: 'Forbidden' }, 403);
  }
  const db = c.env.DB;
  if (await isBanned(db, deviceId)) {
    return c.json({ error: 'banned' }, 403);
  }

  const identity = await resolveOAuthIdentity(c, provider, body);
  if (!identity.ok) return identity.response;

  const idColumn: OAuthIdColumn = provider === 'apple' ? 'apple_id' : 'google_id';
  const existingByProvider = await db
    .prepare(`SELECT * FROM users WHERE ${idColumn} = ?`)
    .bind(identity.providerId)
    .first<User>();
  if (existingByProvider) {
    return loginExistingOAuthUser(c, existingByProvider, provider);
  }

  const existingByDevice = await db
    .prepare('SELECT * FROM users WHERE device_id = ?')
    .bind(deviceId)
    .first<User>();
  if (existingByDevice) {
    return linkExistingDeviceUser(c, existingByDevice, provider, idColumn, identity.providerId);
  }

  return createOAuthUser(c, deviceId, provider, idColumn, identity.providerId, identity.displayName);
}

authRoutes.post('/apple', (c) => appleOrGoogleLogin(c, 'apple'));
authRoutes.post('/google', (c) => appleOrGoogleLogin(c, 'google'));

authRoutes.post('/logout', async (c) => {
  const user = await authenticate(c);
  if (!user) return c.json({ error: 'Unauthorized' }, 401);

  await c.env.DB
    .prepare('UPDATE users SET session_token = ? WHERE id = ?')
    .bind(nanoid(48), user.id)
    .run();
  await logAuthEvent(c.env.DB, 'logout', { id: user.id, device_id: user.device_id }, user.auth_provider || 'device');
  return c.json({ ok: true });
});

export async function authenticate(
  c: { env: Env; req: { header: (n: string) => string | undefined } },
): Promise<User | null> {
  const auth = c.req.header('Authorization');
  if (!auth?.startsWith('Bearer ')) return null;
  const token = auth.slice(7);
  const db = c.env.DB;
  const user = await db
    .prepare('SELECT * FROM users WHERE session_token = ?')
    .bind(token)
    .first<AuthenticatedUserRow>();
  if (!user) return null;
  if (await isBanned(db, user.device_id)) return null;
  const now = Date.now();
  if (now - (user.last_seen ?? 0) > LAST_SEEN_THROTTLE_MS) {
    await db
      .prepare('UPDATE users SET last_seen = ? WHERE id = ? AND (last_seen IS NULL OR last_seen < ?)')
      .bind(now, user.id, now - LAST_SEEN_THROTTLE_MS)
      .run();
  }
  return user;
}
