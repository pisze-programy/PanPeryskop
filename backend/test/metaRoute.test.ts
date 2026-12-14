import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { metaRoutes, resetMetaRouteState } from '../src/api/meta';

const TOKEN = 'client-token-under-test';
const EXTINFO = ['i2', 'pl.piszeprogramy.panperyskop', '1.3.1', '108', '18.0', 'iPhone15,2', 'pl_PL', 'GMT+2', '', '1179', '2556', '3', '6', '64', '32', 'Europe/Warsaw'];

function env(withToken = true): Env {
  return (withToken ? { META_CLIENT_TOKEN: TOKEN } : {}) as unknown as Env;
}

function report(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    event_id: 'event-1234',
    kind: 'banner',
    content_id: 'verify.example',
    label: 'verify',
    anon_id: 'anon-1234',
    tracking_enabled: 0,
    extinfo: EXTINFO,
    ...overrides,
  });
}

const CTX = { waitUntil: () => {}, passThroughOnException: () => {} } as unknown as ExecutionContext;

async function post(body: string, header?: string, withToken = true): Promise<number> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (header) headers['x-pp-client'] = header;
  const res = await metaRoutes.request('/checkout', { method: 'POST', headers, body }, env(withToken), CTX);
  return res.status;
}

test('the endpoint rejects a missing header', async () => {
  assert.equal(await post(report()), 401);
});

test('the endpoint rejects a wrong header', async () => {
  assert.equal(await post(report(), 'not-the-token'), 401);
});

test('the endpoint is closed when the token var is absent', async () => {
  assert.equal(await post(report(), undefined, false), 401);
});

test('the endpoint accepts a well formed report', async () => {
  assert.equal(await post(report(), TOKEN), 200);
});

test('the endpoint accepts any token in a comma-separated allowlist', async () => {
  const rotatedEnv = { META_CLIENT_TOKEN: `new-token, ${TOKEN}` } as unknown as Env;
  const okNew = await metaRoutes.request(
    '/checkout',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-pp-client': 'new-token' }, body: report() },
    rotatedEnv,
    CTX
  );
  const okOld = await metaRoutes.request(
    '/checkout',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-pp-client': TOKEN }, body: report() },
    rotatedEnv,
    CTX
  );
  const rejected = await metaRoutes.request(
    '/checkout',
    { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-pp-client': 'other' }, body: report() },
    rotatedEnv,
    CTX
  );
  assert.equal(okNew.status, 200);
  assert.equal(okOld.status, 200);
  assert.equal(rejected.status, 401);
});

test('the endpoint accepts a long content id and label', async () => {
  const longId = 'worldsmarathons:thames-meander-autumn-10km-half-marathon-marathon';
  assert.ok(longId.length > 64);
  assert.equal(await post(report({ content_id: longId, label: longId }), TOKEN), 200);
});

test('the endpoint rejects a report without a content id', async () => {
  assert.equal(await post(report({ content_id: undefined }), TOKEN), 400);
});

test('the endpoint accepts a holiday checkout report', async () => {
  resetMetaRouteState();
  assert.equal(await post(report({ event_id: 'event-holiday-1', kind: 'holiday', content_id: 'wakacje.pl' }), TOKEN), 200);
});

test('the endpoint rejects an unknown kind', async () => {
  assert.equal(await post(report({ kind: 'spaceship' }), TOKEN), 400);
});

test('the endpoint rejects a short extinfo array', async () => {
  assert.equal(await post(report({ extinfo: ['i2'] }), TOKEN), 400);
});

test('the endpoint truncates overly long content_id and label instead of rejecting', async () => {
  resetMetaRouteState();
  const veryLong = 'x'.repeat(200);
  assert.equal(await post(report({ event_id: 'event-long-1', content_id: veryLong, label: veryLong }), TOKEN), 200);
  assert.equal(await post(report({ event_id: 'event-blank-1', label: '   ' }), TOKEN), 400);
});

test('the endpoint accepts valid madid and ignores zero or malformed madid', async () => {
  resetMetaRouteState();
  assert.equal(await post(report({ event_id: 'event-madid-1', madid: '11111111-2222-3333-4444-555555555555' }), TOKEN), 200);
  assert.equal(await post(report({ event_id: 'event-madid-2', madid: '00000000-0000-0000-0000-000000000000' }), TOKEN), 200);
  assert.equal(await post(report({ event_id: 'event-madid-3', madid: 'not-a-uuid' }), TOKEN), 200);
});

test('the endpoint deduplicates repeated event_id without re-sending', async () => {
  resetMetaRouteState();
  let scheduled = 0;
  const countingCtx = { waitUntil: () => { scheduled += 1; }, passThroughOnException: () => {} } as unknown as ExecutionContext;
  const headers = { 'Content-Type': 'application/json', 'x-pp-client': TOKEN, 'cf-connecting-ip': '198.51.100.10' };
  const payload = report({ event_id: 'event-dedup-1' });
  const first = await metaRoutes.request('/checkout', { method: 'POST', headers, body: payload }, env(), countingCtx);
  const second = await metaRoutes.request('/checkout', { method: 'POST', headers, body: payload }, env(), countingCtx);
  assert.equal(first.status, 200);
  assert.equal(second.status, 200);
  assert.deepEqual(await second.json(), { ok: true, deduped: true });
  assert.equal(scheduled, 1);
});

test('the endpoint rate limits bursts from a single IP', async () => {
  resetMetaRouteState();
  const headers = { 'Content-Type': 'application/json', 'x-pp-client': TOKEN, 'cf-connecting-ip': '198.51.100.20' };
  for (let i = 0; i < 60; i++) {
    const res = await metaRoutes.request('/checkout', { method: 'POST', headers, body: report({ event_id: `event-rl-${i}` }) }, env(), CTX);
    assert.equal(res.status, 200);
  }
  const limited = await metaRoutes.request('/checkout', { method: 'POST', headers, body: report({ event_id: 'event-rl-61' }) }, env(), CTX);
  assert.equal(limited.status, 429);
  resetMetaRouteState();
});

test('the app and the Worker agree on the referral kinds', () => {
  const swift = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ios', 'PanPeryskop', 'Services', 'Meta', 'MetaTaxonomy.swift'),
    'utf8'
  );
  const line = /static let referralKinds[^=]*=\s*\[([^\]]*)\]/.exec(swift);
  assert.ok(line, 'referralKinds not found in MetaTaxonomy.swift');
  const swiftKinds = line[1]
    .split(',')
    .map((entry) => entry.trim().replace(/^\./, ''))
    .filter((entry) => entry.length > 0)
    .sort();

  const worker = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'analytics', 'meta.ts'),
    'utf8'
  );
  const workerLine = /const REFERRAL_KINDS\s*=\s*new Set\(\[([^\]]*)\]\)/.exec(worker);
  assert.ok(workerLine, 'REFERRAL_KINDS not found in analytics/meta.ts');
  const workerKinds = workerLine[1]
    .split(',')
    .map((entry) => entry.trim().replace(/^'|'$/g, ''))
    .filter((entry) => entry.length > 0)
    .sort();

  assert.deepEqual(swiftKinds, workerKinds, 'the SDK event name and the CAPI event name would diverge, and event_id dedup would break');
});

test('every app content kind is a kind the Worker accepts', () => {
  const swift = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'ios', 'PanPeryskop', 'Services', 'Analytics', 'ContentKind.swift'),
    'utf8'
  );
  const cases = [...swift.matchAll(/case ([a-z_]+)/g)].map((match) => match[1]).sort();

  const worker = readFileSync(
    join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'api', 'meta.ts'),
    'utf8'
  );
  const line = /const KINDS = new Set\(\[([^\]]*)\]\)/.exec(worker);
  assert.ok(line, 'KINDS not found in api/meta.ts');
  const kinds = line[1]
    .split(',')
    .map((entry) => entry.trim().replace(/'/g, ''))
    .filter((entry) => entry.length > 0)
    .sort();

  assert.deepEqual(cases, kinds, 'a kind the app sends without a Worker entry is rejected, and the tap is lost');
});
