import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { Hono } from 'hono';
import { holidaysRoutes } from '../src/api/holidays';
import { holidaysAdminRoutes } from '../src/api/holidaysAdmin';
import { clearHolidaysCache } from '../src/holidays/cache';
import type { HolidayManifestResponse, HolidayOfferWire } from '../src/holidays/types';
import { resolveHolidaysEnvFile } from '../src/seed/executors/vps/holidaysJob';
import { loadVpsEnv } from '../src/seed/executors/vps/localDb';

const MIGRATION_PATH = join(import.meta.dirname, '..', 'migrations', '0088_holiday_snapshots.sql');

interface RecordedQuery {
  sql: string;
  writes: number;
  reads: number;
}

interface TestHarness {
  sqlite: DatabaseSync;
  app: Hono<{ Bindings: Env }>;
  env: Env;
  queries: RecordedQuery[];
  resetQueries: () => void;
}

function toSqlValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value;
  return String(value);
}

function isWriteSql(sql: string): boolean {
  return /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);
}

function createHarness(envOverrides: Partial<Env> = {}): TestHarness {
  clearHolidaysCache();
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync(MIGRATION_PATH, 'utf8'));
  const queries: RecordedQuery[] = [];

  function runOne(sql: string, args: unknown[]): { results: Record<string, unknown>[]; changes: number } {
    const bound = args.map(toSqlValue);
    const stmt = sqlite.prepare(sql);
    if (isWriteSql(sql)) {
      const info = stmt.run(...bound);
      const changes = Number(info.changes ?? 0);
      queries.push({ sql, writes: changes * 2, reads: 0 });
      return { results: [], changes };
    }
    const rows = stmt.all(...bound) as Record<string, unknown>[];
    queries.push({ sql, writes: 0, reads: rows.length || 1 });
    return { results: rows, changes: 0 };
  }

  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        sql,
        getArgs: () => args,
        bind(...next: unknown[]) {
          args = next;
          return stmt;
        },
        async all() {
          const out = runOne(sql, args);
          return { results: out.results, meta: { changes: out.changes } };
        },
        async first() {
          const out = runOne(sql, args);
          return out.results[0] ?? null;
        },
        async run() {
          const out = runOne(sql, args);
          return { results: [], meta: { changes: out.changes } };
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ sql: string; getArgs: () => unknown[] }>) {
      sqlite.exec('BEGIN');
      try {
        const results = stmts.map((s) => {
          const out = runOne(s.sql, s.getArgs());
          return { results: out.results, meta: { changes: out.changes } };
        });
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  } as unknown as D1Database;

  const app = new Hono<{ Bindings: Env }>();
  app.route('/admin', holidaysAdminRoutes);
  app.route('/holidays', holidaysRoutes);

  const env = {
    DB: db,
    HOLIDAYS_ENABLED: 'true',
    HOLIDAYS_VPS_TOKEN: 'vps-secret-token',
    ADMIN_SECRET: 'other-admin-secret',
    ...envOverrides,
  } as Env;

  return {
    sqlite,
    app,
    env,
    queries,
    resetQueries: () => {
      queries.length = 0;
    },
  };
}

function makeWireOffer(id: string): HolidayOfferWire {
  return {
    id,
    h: 'Hotel Casa Mare Resort',
    c: 'Egipt',
    r: 'Marsa El Alam',
    o: 'Itaka',
    s: 5,
    rt: 4.4,
    rc: 292,
    or: 'POZ',
    d: '2027-01-12',
    n: 7,
    b: 'all_inclusive',
    bd: 'All Inclusive 24h',
    z: 1699,
    im: 'https://i.wakacje.pl/no-index/hotel/casa-mare-570-428.jpg',
    u: 'https://www.wakacje.pl/oferty/egipt/marsa-el-alam/marsa-el-alam/hotel-casa-mare-123456.html',
    sh: 'wakacje.pl',
    sc: 78.4,
    fl: 9,
    tg: 17,
    bg: 'all_inclusive',
  };
}

async function uploadAndCommit(
  h: TestHarness,
  origin: string,
  gen: string,
  chunks: HolidayOfferWire[][],
): Promise<Response> {
  let totalBytes = 0;
  let totalOffers = 0;
  for (let i = 0; i < chunks.length; i++) {
    const res = await h.app.request(
      `/admin/holidays/origins/${origin}/chunks/${i}`,
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer vps-secret-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ generation: gen, offers: chunks[i] }),
      },
      h.env,
    );
    if (!res.ok) return res;
    const body = (await res.json()) as { rawBytes: number };
    totalBytes += body.rawBytes;
    totalOffers += chunks[i].length;
  }
  return h.app.request(
    `/admin/holidays/origins/${origin}/commit`,
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer vps-secret-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        generation: gen,
        chunkCount: chunks.length,
        offerCount: totalOffers,
        rawBytes: totalBytes,
        sourceUpdatedAt: 1796800000000,
      }),
    },
    h.env,
  );
}

test('Layer-1 kill-switch returns enabled:false with 0 D1 reads and 60s cache', async () => {
  const h = createHarness({ HOLIDAYS_ENABLED: 'false' });
  const res = await h.app.request('/holidays/manifest', {}, h.env);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=60');
  const body = (await res.json()) as HolidayManifestResponse;
  assert.equal(body.enabled, false);
  assert.equal(body.origins.length, 0);
  assert.equal(h.queries.length, 0);
});

test('Layer-2 kill-switch META.enabled=0 survives subsequent manifest UPSERT commit', async () => {
  const h = createHarness({ HOLIDAYS_ENABLED: 'true' });
  const statusRes = await h.app.request(
    '/admin/holidays/status',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer vps-secret-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ enabled: false, disabledMessage: 'Przerwa techniczna' }),
    },
    h.env,
  );
  assert.equal(statusRes.status, 200);

  const commitMetaRes = await h.app.request(
    '/admin/holidays/manifest',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer vps-secret-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        generation: 'a1b2c3d4e5f6',
        offerCount: 1200,
        chunkCount: 6,
        rawBytes: 500000,
        sourceUpdatedAt: 1796800000000,
      }),
    },
    h.env,
  );
  assert.equal(commitMetaRes.status, 200);

  const manifestRes = await h.app.request('/holidays/manifest', {}, h.env);
  const body = (await manifestRes.json()) as HolidayManifestResponse;
  assert.equal(body.enabled, false);
  assert.equal(body.disabledMessage, 'Przerwa techniczna');
  assert.equal(manifestRes.headers.get('Cache-Control'), 'public, max-age=60, s-maxage=60');
});

test('Admin auth fails closed on missing HOLIDAYS_VPS_TOKEN (503) and rejects ADMIN_SECRET (403)', async () => {
  const hMissing = createHarness({ HOLIDAYS_VPS_TOKEN: undefined });
  const res503 = await hMissing.app.request(
    '/admin/holidays/state',
    { headers: { Authorization: 'Bearer other-admin-secret' } },
    hMissing.env,
  );
  assert.equal(res503.status, 503);

  const hConfigured = createHarness();
  const res403 = await hConfigured.app.request(
    '/admin/holidays/state',
    { headers: { Authorization: 'Bearer other-admin-secret' } },
    hConfigured.env,
  );
  assert.equal(res403.status, 403);
});

test('N-2 retention keeps N and N-1 readable while deleting N-2 and orphan chunks, and 503 guards mismatch', async () => {
  const h = createHarness();
  assert.equal((await uploadAndCommit(h, 'POZ', '11111111', [[makeWireOffer('wk:1')]])).status, 200);
  assert.equal((await uploadAndCommit(h, 'POZ', '22222222', [[makeWireOffer('wk:2')]])).status, 200);
  await h.app.request(
    '/admin/holidays/origins/POZ/chunks/0',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer vps-secret-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ generation: 'deadbeef', offers: [makeWireOffer('wk:99')] }),
    },
    h.env,
  );
  assert.equal(
    (await uploadAndCommit(h, 'POZ', '33333333', [[makeWireOffer('wk:3')], [makeWireOffer('wk:4')]])).status,
    200,
  );

  const resN = await h.app.request('/holidays/origins/POZ?gen=33333333', {}, h.env);
  assert.equal(resN.status, 200);
  const bodyN = (await resN.json()) as { v: number; origin: string; gen: string; offers: HolidayOfferWire[] };
  assert.equal(bodyN.v, 1);
  assert.equal(bodyN.origin, 'POZ');
  assert.equal(bodyN.gen, '33333333');
  assert.equal(bodyN.offers.length, 2);

  const resPrev = await h.app.request('/holidays/origins/POZ?gen=22222222', {}, h.env);
  assert.equal(resPrev.status, 200);
  const bodyPrev = (await resPrev.json()) as { gen: string; offers: HolidayOfferWire[] };
  assert.equal(bodyPrev.gen, '22222222');
  assert.equal(bodyPrev.offers[0].id, 'wk:2');

  const remainingGens = h.sqlite
    .prepare("SELECT DISTINCT generation FROM holiday_snapshot_chunks WHERE origin_code = 'POZ'")
    .all() as Array<{ generation: string }>;
  assert.deepEqual(remainingGens.map((r) => r.generation).sort(), ['22222222', '33333333']);

  h.sqlite.exec("DELETE FROM holiday_snapshot_chunks WHERE origin_code = 'POZ' AND generation = '33333333' AND chunk_idx = 1");
  clearHolidaysCache();
  const res503 = await h.app.request('/holidays/origins/POZ?gen=33333333', {}, h.env);
  assert.equal(res503.status, 503);
  assert.equal(res503.headers.get('Cache-Control'), 'no-store');
});

test('Gate 2 returns 422 with 0 D1 writes and daily commit cap returns 429 on 4th commit', async () => {
  const h = createHarness();
  h.resetQueries();
  const badRes = await h.app.request(
    '/admin/holidays/origins/POZ/chunks/0',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer vps-secret-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        generation: 'aaaaaaaa',
        offers: [{ ...makeWireOffer('wk:1'), im: 'http://insecure.example.com/a.jpg' }],
      }),
    },
    h.env,
  );
  assert.equal(badRes.status, 422);
  assert.equal(h.queries.length, 0);

  const dupRes = await h.app.request(
    '/admin/holidays/origins/POZ/chunks/0',
    {
      method: 'POST',
      headers: {
        Authorization: 'Bearer vps-secret-token',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        generation: 'aaaaaaaa',
        offers: [makeWireOffer('wk:dup'), makeWireOffer('wk:dup')],
      }),
    },
    h.env,
  );
  assert.equal(dupRes.status, 422);
  assert.equal(h.queries.length, 0);

  assert.equal((await uploadAndCommit(h, 'WAW', 'aaaa0001', [[makeWireOffer('wk:1')]])).status, 200);
  assert.equal((await uploadAndCommit(h, 'WAW', 'aaaa0002', [[makeWireOffer('wk:2')]])).status, 200);
  assert.equal((await uploadAndCommit(h, 'WAW', 'aaaa0003', [[makeWireOffer('wk:3')]])).status, 200);
  const fourth = await uploadAndCommit(h, 'WAW', 'aaaa0004', [[makeWireOffer('wk:4')]]);
  assert.equal(fourth.status, 429);

  const utcDay = new Date().toISOString().slice(0, 10);
  h.sqlite
    .prepare(
      `INSERT INTO holiday_snapshot_meta (
         origin_code, active_generation, previous_generation, etag, schema_version,
         offer_count, chunk_count, raw_bytes, source_updated_at, updated_at,
         enabled, disabled_message, commits_today, commits_utc_day
       ) VALUES ('KTW', 'bbbb0001', NULL, '"bbbb0001"', 1, 1200, 250, 100000, 1, 1, 1, NULL, 1, ?)`,
    )
    .run(utcDay);
  const cappedByBudget = await uploadAndCommit(h, 'GDN', 'cccc0001', [[makeWireOffer('wk:5')]]);
  assert.equal(cappedByBudget.status, 429);
});

function installMockEdgeCache(): { map: Map<string, Response>; restore: () => void } {
  const map = new Map<string, Response>();
  const globalObj = globalThis as unknown as { caches?: { default?: Cache } };
  const previous = globalObj.caches;
  globalObj.caches = {
    default: {
      async match(req: RequestInfo | URL) {
        const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
        return map.get(key)?.clone();
      },
      async put(req: RequestInfo | URL, res: Response) {
        const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
        map.set(key, res.clone());
      },
      async delete(req: RequestInfo | URL) {
        const key = typeof req === 'string' ? req : req instanceof URL ? req.toString() : req.url;
        return map.delete(key);
      },
    } as unknown as Cache,
  };
  return {
    map,
    restore: () => {
      globalObj.caches = previous;
    },
  };
}

test('Edge cache honors If-None-Match 304 and Layer-2 status immediately evicts cached manifest', async () => {
  const edge = installMockEdgeCache();
  try {
    const h = createHarness();
    assert.equal((await uploadAndCommit(h, 'POZ', 'abcd1234', [[makeWireOffer('wk:10')]])).status, 200);

    const firstOrigin = await h.app.request('https://api.panperyskop.app/holidays/origins/POZ?gen=abcd1234', {}, h.env);
    assert.equal(firstOrigin.status, 200);
    const originEtag = firstOrigin.headers.get('ETag')!;
    assert.equal(originEtag, '"abcd1234"');

    clearHolidaysCache();
    h.resetQueries();
    const edge304Origin = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/POZ?gen=abcd1234',
      { headers: { 'If-None-Match': originEtag } },
      h.env,
    );
    assert.equal(edge304Origin.status, 304);
    assert.equal(h.queries.length, 0);

    const firstManifest = await h.app.request('https://api.panperyskop.app/holidays/manifest', {}, h.env);
    assert.equal(firstManifest.status, 200);
    const manifestEtag = firstManifest.headers.get('ETag')!;

    clearHolidaysCache();
    h.resetQueries();
    const edge304Manifest = await h.app.request(
      'https://api.panperyskop.app/holidays/manifest',
      { headers: { 'If-None-Match': manifestEtag } },
      h.env,
    );
    assert.equal(edge304Manifest.status, 304);
    assert.equal(h.queries.length, 0);

    const disableRes = await h.app.request(
      'https://api.panperyskop.app/admin/holidays/status',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer vps-secret-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: false, disabledMessage: 'Wyłączone' }),
      },
      h.env,
    );
    assert.equal(disableRes.status, 200);

    const afterDisable = await h.app.request('https://api.panperyskop.app/holidays/manifest', {}, h.env);
    const afterBody = (await afterDisable.json()) as HolidayManifestResponse;
    assert.equal(afterBody.enabled, false);
    assert.equal(afterBody.disabledMessage, 'Wyłączone');
  } finally {
    edge.restore();
  }
});

test('Isolate cache shares resolved generation entry between pinned and active origin reads', async () => {
  const h = createHarness();
  assert.equal((await uploadAndCommit(h, 'POZ', 'abcd5678', [[makeWireOffer('wk:20')]])).status, 200);

  h.resetQueries();
  const pinnedRes = await h.app.request('https://api.panperyskop.app/holidays/origins/POZ?gen=abcd5678', {}, h.env);
  assert.equal(pinnedRes.status, 200);
  assert.match(pinnedRes.headers.get('Cache-Control') ?? '', /s-maxage=21600/);
  assert.ok(h.queries.length > 0);

  h.resetQueries();
  const activeRes = await h.app.request('https://api.panperyskop.app/holidays/origins/POZ', {}, h.env);
  assert.equal(activeRes.status, 200);
  assert.match(activeRes.headers.get('Cache-Control') ?? '', /s-maxage=1800/);
  assert.equal(h.queries.length, 0);
});

test('resolveHolidaysEnvFile fails closed to .env.holidays (never falls back to shared .env)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-holidays-env-'));
  try {
    const vpsDir = join(dir, 'admin', 'vps');
    mkdirSync(vpsDir, { recursive: true });
    writeFileSync(join(vpsDir, '.env'), 'HOLIDAYS_VPS_TOKEN=from-shared\n');
    const dedicatedFile = join(vpsDir, '.env.holidays');
    assert.equal(resolveHolidaysEnvFile(dir), dedicatedFile);

    writeFileSync(dedicatedFile, 'HOLIDAYS_VPS_TOKEN=from-holidays\n');
    assert.equal(resolveHolidaysEnvFile(dir), dedicatedFile);
    assert.equal(loadVpsEnv(resolveHolidaysEnvFile(dir)).HOLIDAYS_VPS_TOKEN, 'from-holidays');

    const customFile = join(dir, 'custom.env');
    writeFileSync(customFile, 'HOLIDAYS_VPS_TOKEN=from-override\n');
    assert.equal(resolveHolidaysEnvFile(dir, customFile), customFile);
    assert.equal(loadVpsEnv(resolveHolidaysEnvFile(dir, customFile)).HOLIDAYS_VPS_TOKEN, 'from-override');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('B10 & B6: GET /holidays/origins/:iata enforces cached D1 META.enabled kill-switch and ALL uses country ALL', async () => {
  const edge = installMockEdgeCache();
  try {
    const h = createHarness({ HOLIDAYS_ENABLED: 'true' });
    assert.equal((await uploadAndCommit(h, 'ALL', '1111aaaa', [[makeWireOffer('wk:1')]])).status, 200);
    assert.equal((await uploadAndCommit(h, 'POZ', '2222bbbb', [[makeWireOffer('wk:2')]])).status, 200);

    const manifestRes = await h.app.request('https://api.panperyskop.app/holidays/manifest', {}, h.env);
    assert.equal(manifestRes.status, 200);
    const manifestBody = (await manifestRes.json()) as HolidayManifestResponse;
    const allEntry = manifestBody.origins.find((item) => item.code === 'ALL');
    assert.equal(allEntry?.country, 'ALL');

    const beforeDisable = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/POZ?gen=2222bbbb',
      {},
      h.env,
    );
    assert.equal(beforeDisable.status, 200);

    const disableRes = await h.app.request(
      'https://api.panperyskop.app/admin/holidays/status',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer vps-secret-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: false, disabledMessage: 'Przerwa serwisowa' }),
      },
      h.env,
    );
    assert.equal(disableRes.status, 200);

    const blockedPinned = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/POZ?gen=2222bbbb',
      {},
      h.env,
    );
    assert.equal(blockedPinned.status, 503);
    assert.equal(blockedPinned.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await blockedPinned.json(), { error: 'Przerwa serwisowa' });

    h.resetQueries();
    const blockedCached = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/POZ',
      {},
      h.env,
    );
    assert.equal(blockedCached.status, 503);
    assert.equal(h.queries.length, 0);

    const reenableRes = await h.app.request(
      'https://api.panperyskop.app/admin/holidays/status',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer vps-secret-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: true, disabledMessage: null }),
      },
      h.env,
    );
    assert.equal(reenableRes.status, 200);

    const restored = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/POZ?gen=2222bbbb',
      {},
      h.env,
    );
    assert.equal(restored.status, 200);
  } finally {
    edge.restore();
  }
});

function createFailingDb(): D1Database {
  return {
    prepare() {
      const stmt = {
        bind() {
          return stmt;
        },
        async all() {
          throw new Error('D1 quota exhausted');
        },
        async first() {
          throw new Error('D1 quota exhausted');
        },
        async run() {
          throw new Error('D1 quota exhausted');
        },
      };
      return stmt;
    },
    async batch() {
      throw new Error('D1 quota exhausted');
    },
  } as unknown as D1Database;
}

test('P2-7: D1 error during resolveKillSwitchStatus fails open and serves cached origin and manifest', async () => {
  const edge = installMockEdgeCache();
  try {
    const h = createHarness({ HOLIDAYS_ENABLED: 'true' });
    assert.equal((await uploadAndCommit(h, 'POZ', '3333cccc', [[makeWireOffer('wk:30')]])).status, 200);

    const warmOrigin = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/POZ?gen=3333cccc',
      {},
      h.env,
    );
    assert.equal(warmOrigin.status, 200);

    const warmManifest = await h.app.request(
      'https://api.panperyskop.app/holidays/manifest',
      {},
      h.env,
    );
    assert.equal(warmManifest.status, 200);

    clearHolidaysCache();
    edge.map.delete('https://api.panperyskop.app/holidays/__status');
    const failingEnv = { ...h.env, DB: createFailingDb() };

    const originRes = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/POZ?gen=3333cccc',
      {},
      failingEnv,
    );
    assert.equal(originRes.status, 200);
    const originBody = (await originRes.json()) as { origin: string; gen: string };
    assert.equal(originBody.origin, 'POZ');
    assert.equal(originBody.gen, '3333cccc');

    const manifestRes = await h.app.request(
      'https://api.panperyskop.app/holidays/manifest',
      {},
      failingEnv,
    );
    assert.equal(manifestRes.status, 200);
    const manifestBody = (await manifestRes.json()) as HolidayManifestResponse;
    assert.equal(manifestBody.enabled, true);
    assert.equal(manifestBody.origins.length, 1);

    h.resetQueries();
    const invalidOrigin = await h.app.request(
      'https://api.panperyskop.app/holidays/origins/INVALID',
      {},
      h.env,
    );
    assert.equal(invalidOrigin.status, 404);
    assert.equal(h.queries.length, 0);
  } finally {
    edge.restore();
  }
});

test('P2-7: stale cached /manifest still honors D1 META.enabled=0 once kill-switch cache expires', async () => {
  const edge = installMockEdgeCache();
  try {
    const h = createHarness({ HOLIDAYS_ENABLED: 'true' });
    assert.equal((await uploadAndCommit(h, 'POZ', '4444dddd', [[makeWireOffer('wk:40')]])).status, 200);

    const warmManifest = await h.app.request(
      'https://api.panperyskop.app/holidays/manifest',
      {},
      h.env,
    );
    assert.equal(warmManifest.status, 200);
    const cachedManifestCopy = edge.map.get('https://api.panperyskop.app/holidays/manifest')!.clone();

    const disableRes = await h.app.request(
      'https://api.panperyskop.app/admin/holidays/status',
      {
        method: 'POST',
        headers: {
          Authorization: 'Bearer vps-secret-token',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ enabled: false, disabledMessage: 'Awaria' }),
      },
      h.env,
    );
    assert.equal(disableRes.status, 200);

    edge.map.set('https://api.panperyskop.app/holidays/manifest', cachedManifestCopy);

    const blockedManifest = await h.app.request(
      'https://api.panperyskop.app/holidays/manifest',
      {},
      h.env,
    );
    assert.equal(blockedManifest.status, 200);
    const body = (await blockedManifest.json()) as HolidayManifestResponse;
    assert.equal(body.enabled, false);
    assert.equal(body.disabledMessage, 'Awaria');
  } finally {
    edge.restore();
  }
});
