import { Hono } from 'hono';
import { nanoid } from 'nanoid';
import { HOLIDAY_REDIRECT_HOSTS, isBlockedHolidayUrl } from '../config/holidayProviders';
import { anonymousClientId, sendGa4Events } from './ga4';
import {
  classifyClientSurface,
  extractTrafficHeaders,
  type HumanClientSurface,
  type TrafficHeaders,
} from './traffic';
import { deleteInBatches } from '../seed/pipeline/cleanup';

export const redirectRoutes = new Hono<{ Bindings: Env }>();

const TOKEN_TTL_MS = 14 * 24 * 3_600_000;
const TOKEN_TTL_SEC = 14 * 24 * 3600;
const SIGNING_DOMAIN = 'pp-redirect-v1:';
const DIGITS_ONLY = /^\d+$/;

const ALLOWED_HOSTS = [
  'ryanair.com',
  'wizzair.com',
  'flixbus.com',
  'flixbus.pl',
  'viator.com',
  'stay22.com',
  'kupbilecik.pl',
  'eventim.pl',
  'ebilet.pl',
  'goingapp.pl',
  'maratonypolskie.pl',
  'ticketmaster.pl',
  'ra.co',
  'qeeq.pl',
  'qeeq.com',
  'tp.media',
  'awin1.com',
  ...HOLIDAY_REDIRECT_HOSTS,
];

const REDIRECT_KINDS = [
  'flight',
  'bus',
  'place',
  'event',
  'stay',
  'banner',
  'car',
  'luggage',
  'holiday',
] as const;

export type RedirectKind = (typeof REDIRECT_KINDS)[number];

const VALID_KINDS = new Set<string>(REDIRECT_KINDS);

function matchesHostList(host: string, hosts: readonly string[]): boolean {
  return hosts.some((h) => host === h || host.endsWith(`.${h}`));
}

function isHolidayHost(host: string): boolean {
  return matchesHostList(host, HOLIDAY_REDIRECT_HOSTS);
}

function isAllowed(target: string): boolean {
  if (target.includes('\\')) return false;
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:') return false;
  if (url.username !== '' || url.password !== '' || url.port !== '') return false;
  const host = url.host.toLowerCase();
  if (!matchesHostList(host, ALLOWED_HOSTS)) return false;
  if (isHolidayHost(host) && isBlockedHolidayUrl(target)) return false;
  return true;
}

function redirectBase(env: Env): string {
  return env.REDIRECT_BASE ?? 'https://api.panperyskop.app';
}

function splitSecretList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim()).filter(Boolean);
}

function verificationSecretsOf(env: Env): string[] {
  const raw = splitSecretList(env.REDIRECT_SIGNING_SECRET);
  if (env.ADMIN_COOKIE_SECRET) raw.push(env.ADMIN_COOKIE_SECRET);
  return [...new Set(raw)].map((secret) => `${SIGNING_DOMAIN}${secret}`);
}

function primarySigningSecret(env: Env): string | null {
  return verificationSecretsOf(env)[0] ?? null;
}

async function importHmacKey(secret: string, usages: ('sign' | 'verify')[]): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    usages,
  );
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function decodeBase64(padded: string): string | null {
  try {
    return atob(padded);
  } catch {
    return null;
  }
}

function binaryStringToBytes(binary: string): Uint8Array {
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function base64UrlToBytes(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]+$/.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (input.length % 4)) % 4);
  const binary = decodeBase64(padded);
  if (binary === null) return null;
  return binaryStringToBytes(binary);
}

function signaturePayload(kind: string, expSec: number, target: string): Uint8Array {
  return new TextEncoder().encode(`v1\n${kind}\n${expSec}\n${target}`);
}

export interface RedirectSigner {
  sign(kind: RedirectKind, target: string, expiresAtSec?: number): Promise<string>;
}

export async function createRedirectSigner(env: Env): Promise<RedirectSigner | null> {
  const secret = primarySigningSecret(env);
  if (!secret) return null;
  const key = await importHmacKey(secret, ['sign']);
  const base = redirectBase(env);
  const memo = new Map<string, string>();
  return {
    async sign(kind: RedirectKind, target: string, expiresAtSec?: number): Promise<string> {
      if (!isAllowed(target)) return target;
      const exp = expiresAtSec ?? Math.floor(Date.now() / 1000) + TOKEN_TTL_SEC;
      const cacheKey = `${kind}\n${exp}\n${target}`;
      const hit = memo.get(cacheKey);
      if (hit) return hit;
      const sigBuf = await crypto.subtle.sign('HMAC', key, signaturePayload(kind, exp, target));
      const sig = bytesToBase64Url(new Uint8Array(sigBuf));
      const qs = new URLSearchParams({ k: kind, e: String(exp), u: target, s: sig });
      const url = `${base}/r/s?${qs.toString()}`;
      memo.set(cacheKey, url);
      return url;
    },
  };
}

export async function signRedirect(
  env: Env,
  kind: RedirectKind,
  target: string,
  expiresAtSec?: number,
): Promise<string> {
  if (!isAllowed(target)) return target;
  const signer = await createRedirectSigner(env);
  if (!signer) return target;
  return signer.sign(kind, target, expiresAtSec);
}

export async function mintRedirect(env: Env, kind: RedirectKind, target: string): Promise<string> {
  if (!isAllowed(target)) return target;
  const token = nanoid(10);
  const now = Date.now();
  try {
    await env.DB
      .prepare(
        `INSERT INTO redirect_tokens (token, kind, target_url, target_host, created_at, expires_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .bind(token, kind, target, new URL(target).host, now, now + TOKEN_TTL_MS)
      .run();
  } catch {
    return target;
  }
  return `${redirectBase(env)}/r/${token}`;
}

export async function pruneRedirectTokens(
  env: Env,
  now = Date.now(),
  batchSize = 2000,
  maxBatches = 10,
): Promise<number> {
  return deleteInBatches(
    env.DB,
    'DELETE FROM redirect_tokens WHERE token IN (SELECT token FROM redirect_tokens WHERE expires_at < ? LIMIT ?)',
    [now],
    batchSize,
    maxBatches,
  );
}

function resolveClickSurface(
  method: string,
  userAgent: string | undefined,
  headers?: TrafficHeaders,
): HumanClientSurface | null {
  if (method.toUpperCase() === 'HEAD') return null;
  const surface = classifyClientSurface(userAgent, headers);
  return surface === 'bot' ? null : surface;
}

export function shouldRecordClick(
  method: string,
  userAgent: string | undefined,
  headers?: TrafficHeaders,
): boolean {
  return resolveClickSurface(method, userAgent, headers) !== null;
}

function parseSignedParams(q: Record<string, string | undefined>): { kind: RedirectKind; exp: number; target: string; sig: string; sigBytes: Uint8Array } | null {
  const kind = q.k ?? '';
  const target = q.u ?? '';
  const sig = q.s ?? '';
  const rawExp = q.e ?? '';
  if (!DIGITS_ONLY.test(rawExp)) return null;
  const exp = Number(rawExp);
  if (!VALID_KINDS.has(kind) || !isAllowed(target)) return null;
  if (!Number.isSafeInteger(exp) || exp < Math.floor(Date.now() / 1000)) return null;
  const sigBytes = base64UrlToBytes(sig);
  if (!sigBytes || sigBytes.length !== 32) return null;
  return { kind: kind as RedirectKind, exp, target, sig, sigBytes };
}

async function verifyWithSecret(secret: string, sigBytes: Uint8Array, payload: Uint8Array): Promise<boolean> {
  const key = await importHmacKey(secret, ['verify']);
  return crypto.subtle.verify('HMAC', key, sigBytes, payload);
}

async function verifyWithAnySecret(secrets: string[], sigBytes: Uint8Array, payload: Uint8Array): Promise<boolean> {
  const results = await Promise.all(secrets.map((secret) => verifyWithSecret(secret, sigBytes, payload)));
  return results.some(Boolean);
}

redirectRoutes.get('/r/s', async (c) => {
  const secrets = verificationSecretsOf(c.env);
  if (secrets.length === 0) return c.notFound();
  const parsed = parseSignedParams(c.req.query());
  if (!parsed) return c.notFound();

  const payload = signaturePayload(parsed.kind, parsed.exp, parsed.target);
  const valid = await verifyWithAnySecret(secrets, parsed.sigBytes, payload);
  if (!valid) return c.notFound();

  const canonicalUrl = new URL(parsed.target);
  const host = canonicalUrl.host;
  const surface = resolveClickSurface(c.req.method, c.req.header('user-agent'), extractTrafficHeaders(c.req));
  if (surface) {
    c.executionCtx.waitUntil(recordClickEvent(c.env, `s:${parsed.sig.slice(0, 12)}`, parsed.kind, host, surface));
  }
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex');
  return c.redirect(canonicalUrl.toString(), 302);
});

redirectRoutes.get('/r/:token', async (c) => {
  const token = c.req.param('token');
  const row = await c.env.DB
    .prepare('SELECT target_url, kind, target_host, expires_at, active FROM redirect_tokens WHERE token = ?')
    .bind(token)
    .first<{ target_url: string; kind: string; target_host: string; expires_at: number; active: number }>();
  if (!row || row.active !== 1 || row.expires_at < Date.now()) return c.notFound();

  const surface = resolveClickSurface(c.req.method, c.req.header('user-agent'), extractTrafficHeaders(c.req));
  if (surface) {
    c.executionCtx.waitUntil(recordTokenClick(c.env, token, row.kind, row.target_host, surface));
  }
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  c.header('X-Robots-Tag', 'noindex');
  return c.redirect(row.target_url, 302);
});

async function recordClickEvent(
  env: Env,
  token: string,
  kind: string,
  host: string,
  surface: HumanClientSurface,
): Promise<void> {
  const now = Date.now();
  await env.DB
    .prepare('INSERT INTO click_events (id, token, kind, target_host, created_at) VALUES (?, ?, ?, ?, ?)')
    .bind(nanoid(24), token, kind, host, now)
    .run()
    .catch(() => {});
  const clientId = await anonymousClientId(env);
  await sendGa4Events(
    env,
    [{ name: 'link_click', params: { kind, host, client_surface: surface, source: 'server' } }],
    clientId,
  );
}

async function recordTokenClick(
  env: Env,
  token: string,
  kind: string,
  host: string,
  surface: HumanClientSurface,
): Promise<void> {
  const now = Date.now();
  await env.DB
    .prepare('UPDATE redirect_tokens SET hits = hits + 1, last_hit_ms = ? WHERE token = ?')
    .bind(now, token)
    .run()
    .catch(() => {});
  await recordClickEvent(env, token, kind, host, surface);
}
