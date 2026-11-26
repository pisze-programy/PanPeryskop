import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mintRedirect, pruneRedirectTokens, redirectRoutes, shouldRecordClick } from '../src/analytics/redirect';
import { groupClicksByWarsawDay } from '../src/admin/dashboard/pages/usage';

interface RedirectRow {
  token: string;
  kind: string;
  target_url: string;
  target_host: string;
  created_at: number;
  expires_at: number;
  active: number;
  hits: number;
}

function makeDb(rows: RedirectRow[], failInsert = false): D1Database {
  const store = [...rows];
  return {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T>() {
          if (sql.includes('SELECT target_url')) {
            const found = store.find((row) => row.token === args[0]);
            return (found ?? null) as T | null;
          }
          return null as T | null;
        },
        async run() {
          if (sql.startsWith('INSERT INTO redirect_tokens')) {
            if (failInsert) throw new Error('d1 write failed');
            store.push({
              token: String(args[0]),
              kind: String(args[1]),
              target_url: String(args[2]),
              target_host: String(args[3]),
              created_at: Number(args[4]),
              expires_at: Number(args[5]),
              active: 1,
              hits: 0,
            });
            return { meta: { changes: 1 } };
          }
          if (sql === 'DELETE FROM redirect_tokens WHERE expires_at < ?') {
            const cutoff = Number(args[0]);
            const before = store.length;
            for (let i = store.length - 1; i >= 0; i--) {
              if (store[i].expires_at < cutoff) store.splice(i, 1);
            }
            return { meta: { changes: before - store.length } };
          }
          if (sql.includes('DELETE FROM redirect_tokens WHERE hits = 0')) {
            const createdCutoff = Number(args[0]);
            const ttl = Number(args[1]);
            const before = store.length;
            for (let i = store.length - 1; i >= 0; i--) {
              const row = store[i];
              if (row.hits === 0 && row.created_at < createdCutoff && row.expires_at <= row.created_at + ttl) {
                store.splice(i, 1);
              }
            }
            return { meta: { changes: before - store.length } };
          }
          return { meta: { changes: 0 } };
        },
      };
      return stmt;
    },
    _rows: store,
  } as unknown as D1Database & { _rows: RedirectRow[] };
}

test('pruneRedirectTokens: permanent 0-hit banner rows survive while expired/temporary rows are pruned', async () => {
  const now = 1_795_600_000_000;
  const old = 1_790_000_000_000;
  const ttl = 14 * 24 * 3_600_000;
  const db = makeDb([
    { token: 'revolut', kind: 'banner', target_url: 'https://revolut.com', target_host: 'revolut.com', created_at: old, expires_at: 4_102_444_800_000, active: 1, hits: 0 },
    { token: 'temp-old', kind: 'bus', target_url: 'https://shop.flixbus.pl', target_host: 'shop.flixbus.pl', created_at: old, expires_at: old + ttl, active: 1, hits: 0 },
    { token: 'temp-fresh', kind: 'car', target_url: 'https://www.qeeq.pl', target_host: 'www.qeeq.pl', created_at: now - 1_000, expires_at: now + ttl, active: 1, hits: 0 },
  ]) as D1Database & { _rows: RedirectRow[] };

  const pruned = await pruneRedirectTokens({ DB: db } as unknown as Env, now);
  assert.equal(pruned, 1);
  assert.deepEqual(db._rows.map((row) => row.token), ['revolut', 'temp-fresh']);
});

test('mintRedirect: falls back to target URL when D1 insert fails', async () => {
  const target = 'https://www.awin1.com/cread.php?awinmid=1&awinaffid=2&ued=https%3A%2F%2Fshop.flixbus.pl';
  const db = makeDb([], true);
  const url = await mintRedirect({ DB: db, REDIRECT_BASE: 'https://panperyskop.app' } as unknown as Env, 'bus', target);
  assert.equal(url, target);
});

test('mintRedirect: accepts awin1.com and skips untrusted hosts', async () => {
  const db = makeDb([]);
  const env = { DB: db, REDIRECT_BASE: 'https://panperyskop.app' } as unknown as Env;
  const awin = 'https://www.awin1.com/cread.php?awinmid=19044&awinaffid=3071193';
  const minted = await mintRedirect(env, 'bus', awin);
  assert.match(minted, /^https:\/\/panperyskop\.app\/r\/[A-Za-z0-9_-]{10}$/);

  const untrusted = 'https://evil.example/phish';
  assert.equal(await mintRedirect(env, 'bus', untrusted), untrusted);
});

test('shouldRecordClick: ignores HEAD and bot/preview user agents', () => {
  assert.equal(shouldRecordClick('GET', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), true);
  assert.equal(shouldRecordClick('HEAD', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), false);
  assert.equal(shouldRecordClick('GET', 'facebookexternalhit/1.1'), false);
  assert.equal(shouldRecordClick('GET', 'WhatsApp/2.24.1 I'), false);
  assert.equal(shouldRecordClick('GET', 'curl/8.7.1'), false);
});

test('GET /r/:token skips recordClick for HEAD and bot requests while still redirecting', async () => {
  const db = makeDb([
    { token: 'revolut', kind: 'banner', target_url: 'https://revolut.com/ref', target_host: 'revolut.com', created_at: 1_790_000_000_000, expires_at: 4_102_444_800_000, active: 1, hits: 0 },
  ]);
  let recorded = 0;
  const ctx = { waitUntil: () => { recorded += 1; }, passThroughOnException: () => {} } as unknown as ExecutionContext;
  const env = { DB: db } as unknown as Env;

  const headRes = await redirectRoutes.request('/r/revolut', { method: 'HEAD', headers: { 'user-agent': 'Mozilla/5.0' } }, env, ctx);
  assert.equal(headRes.status, 302);
  assert.equal(recorded, 0);

  const botRes = await redirectRoutes.request('/r/revolut', { method: 'GET', headers: { 'user-agent': 'Slackbot-LinkExpanding 1.0' } }, env, ctx);
  assert.equal(botRes.status, 302);
  assert.equal(recorded, 0);

  const userRes = await redirectRoutes.request('/r/revolut', { method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' } }, env, ctx);
  assert.equal(userRes.status, 302);
  assert.equal(recorded, 1);
});

test('groupClicksByWarsawDay: handles CET winter and CEST summer midnight boundaries', () => {
  const winterUtc2330 = Date.parse('2026-01-15T23:30:00Z');
  const winterUtc2230 = Date.parse('2026-01-15T22:30:00Z');
  const summerUtc2230 = Date.parse('2026-07-15T22:30:00Z');
  assert.deepEqual(groupClicksByWarsawDay([winterUtc2230, winterUtc2330, summerUtc2230]), [
    { label: '2026-01-15', value: 1 },
    { label: '2026-01-16', value: 1 },
    { label: '2026-07-16', value: 1 },
  ]);
});
