export const COOKIE_NAME = 'pp_admin';
const MAX_ATTEMPTS = 5;
const RATE_LIMIT_MS = 15 * 60_000;
const MIN_PBKDF2_ITERATIONS = 10_000;
const MAX_PBKDF2_ITERATIONS = 100_000;
const DIGITS_ONLY = /^\d+$/;
const SESSION_MAX_AGE_MS = 400 * 86_400_000;
const SESSION_FUTURE_SKEW_MS = 60_000;

function hexEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split(':');
  if (parts.length !== 3) return false;
  const [salt, itersStr, expectedHex] = parts;
  if (!salt || !DIGITS_ONLY.test(itersStr)) return false;
  const iterations = Number(itersStr);
  const validRange = Number.isSafeInteger(iterations) && iterations >= MIN_PBKDF2_ITERATIONS && iterations <= MAX_PBKDF2_ITERATIONS;
  if (!validRange) return false;
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations, hash: 'SHA-256' },
    key,
    256,
  );
  const hex = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
  return hexEqual(hex, expectedHex.toLowerCase());
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey('raw', new TextEncoder().encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

async function signPayload(payload: string, secret: string): Promise<string> {
  const key = await hmacKey(secret);
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  const b64 = btoa(String.fromCharCode(...new Uint8Array(sig))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `${payload}.${b64}`;
}

function decodeBase64Url(input: string): Uint8Array | null {
  try {
    const raw = atob(input.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(raw, (ch) => ch.charCodeAt(0));
  } catch {
    return null;
  }
}

async function verifySigned(signed: string, secret: string): Promise<string | null> {
  const dot = signed.lastIndexOf('.');
  if (dot <= 0) return null;
  const payload = signed.slice(0, dot);
  const sigB64 = signed.slice(dot + 1);
  const sig = decodeBase64Url(sigB64);
  if (!sig) return null;
  const key = await hmacKey(secret);
  const ok = await crypto.subtle.verify('HMAC', key, sig, new TextEncoder().encode(payload));
  return ok ? payload : null;
}

export function getClientIp(c: { req: { header: (n: string) => string | undefined } }): string {
  return c.req.header('CF-Connecting-IP') || c.req.header('x-forwarded-for')?.split(',')[0].trim() || 'unknown';
}

export async function isRateLimited(env: Env, ip: string): Promise<boolean> {
  const windowStart = Date.now() - RATE_LIMIT_MS;
  const row = await env.DB
    .prepare('SELECT COUNT(*) AS n FROM admin_login_attempts WHERE ip = ? AND attempted_at >= ?')
    .bind(ip, windowStart)
    .first<{ n: number }>();
  return (row?.n ?? 0) >= MAX_ATTEMPTS;
}

async function recordAttempt(env: Env, ip: string, success: boolean): Promise<void> {
  await env.DB
    .prepare('INSERT INTO admin_login_attempts (ip, attempted_at, success) VALUES (?, ?, ?)')
    .bind(ip, Date.now(), success ? 1 : 0)
    .run();
}

export interface AdminSession {
  sub: string;
  iat: number;
}

export async function createSession(env: Env): Promise<string> {
  const payload = JSON.stringify({ sub: 'admin', iat: Date.now() });
  return signPayload(payload, env.ADMIN_COOKIE_SECRET!);
}

function tryParseJson(payload: string): unknown {
  try {
    return JSON.parse(payload);
  } catch {
    return null;
  }
}

function parseJsonObject(payload: string): Record<string, unknown> | null {
  const parsed = tryParseJson(payload);
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  return parsed as Record<string, unknown>;
}

function validateSessionClaims(s: Record<string, unknown>, now: number): AdminSession | null {
  if (s.sub !== 'admin' || typeof s.iat !== 'number' || !Number.isFinite(s.iat)) return null;
  if ('exp' in s && (typeof s.exp !== 'number' || !Number.isFinite(s.exp) || s.exp <= now)) return null;
  if (s.iat > now + SESSION_FUTURE_SKEW_MS || now - s.iat > SESSION_MAX_AGE_MS) return null;
  return { sub: s.sub, iat: s.iat };
}

export async function readSession(env: Env, cookie: string | undefined): Promise<AdminSession | null> {
  if (!cookie || !env.ADMIN_COOKIE_SECRET) return null;
  const payload = await verifySigned(cookie, env.ADMIN_COOKIE_SECRET);
  if (!payload) return null;
  const claims = parseJsonObject(payload);
  if (!claims) return null;
  return validateSessionClaims(claims, Date.now());
}

export async function adminLogin(
  env: Env,
  password: string,
  ip: string,
): Promise<{ cookie: string | null; reason?: 'rate' | 'bad' | 'unconfigured' }> {
  if (!env.ADMIN_PASSWORD_HASH || !env.ADMIN_COOKIE_SECRET) {
    return { cookie: null, reason: 'unconfigured' };
  }
  if (await isRateLimited(env, ip)) {
    return { cookie: null, reason: 'rate' };
  }
  const ok = await verifyPassword(password, env.ADMIN_PASSWORD_HASH);
  await recordAttempt(env, ip, ok);
  if (!ok) return { cookie: null, reason: 'bad' };
  const cookie = await createSession(env);
  return { cookie };
}
