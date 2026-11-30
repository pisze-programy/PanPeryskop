import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import {
  CONTENT_UPLOAD_MAX_PAGES,
  VIATOR_DEST_MAX_ITEMS,
  VPS_POSTS_UPSERT_MAX,
  vpsAdminRoutes,
  type VpsPostPayload,
} from '../src/api/vpsAdmin';
import { TEMPLATE_VERSION } from '../src/travel/content';
import { readFlightCache, writeFlightCache } from '../src/travel/flightsApi';
import { ProviderId, type SeedCandidate } from '../src/seed/core/types';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { VenueSession } from '../src/seed/venues/venueStore';
import {
  getLocalMeta,
  markLocalRawPushed,
  openLocalDb,
  pruneLocalDb,
  setLocalMeta,
  upsertLocalViatorDestinations,
} from '../src/seed/executors/vps/localDb';
import {
  applyVpsEnvToProcess,
  chunkArray,
  parseCsvObjects,
  reconcileDayAndPreparePushes,
  VPS_UPSERT_BATCH,
} from '../src/seed/executors/vps/seedJob';
import {
  chunkContentPages,
  CONTENT_UPLOAD_CHUNK,
  selectPagesToUpload,
  type ContentPageUpload,
} from '../src/seed/executors/vps/contentJob';
import {
  chunkViatorItems,
  mapViatorDestination,
  pushViatorDestinations,
  VIATOR_UPLOAD_CHUNK,
} from '../src/seed/executors/vps/viatorJob';
import { CONFIG } from '../src/config/index';
import { TRAVEL_CRESTS_CAP, TRAVEL_INGEST_CAP } from '../src/api/admin';
import { postTravelManifestChunked, TRAVEL_INGEST_CHUNK } from '../src/seed/executors/vps/travelCli';
import { buildCleanupPlan } from '../src/seed/executors/vps/cleanupJob';
import { todayWarsaw, warsawMidnightMs } from '../src/seed/core/dates';

interface MockMediaPut {
  key: string;
  body: string;
}

interface CountingD1 {
  db: D1Database;
  queries: () => number;
  resetQueries: () => void;
}

function execSyncBatch(stmts: D1PreparedStatement[]): unknown[] {
  return stmts.map((stmt) => (stmt as unknown as { _execSync: () => unknown })._execSync());
}

function createCountingD1(sqlite: DatabaseSync): CountingD1 {
  let queryCount = 0;
  const bound = (ps: ReturnType<DatabaseSync['prepare']>, isSelect: boolean, args: unknown[]) => {
    const binds = args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    return {
      _isSelect: isSelect,
      _execSync: () => {
        if (isSelect) {
          const rows = ps.all(...binds) as Record<string, unknown>[];
          return { success: true, meta: {}, results: rows.map((r) => ({ ...r })) };
        }
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
      },
      run: async () => {
        queryCount += 1;
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
      },
      first: async () => {
        queryCount += 1;
        const row = ps.get(...binds) as Record<string, unknown> | undefined;
        return row ? { ...row } : null;
      },
      all: async () => {
        queryCount += 1;
        const rows = ps.all(...binds) as Record<string, unknown>[];
        return { success: true, meta: {}, results: rows.map((r) => ({ ...r })) };
      },
    };
  };
  const prepare = (sql: string) => {
    const ps = sqlite.prepare(sql);
    const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
    return {
      bind: (...args: unknown[]) => bound(ps, isSelect, args),
      run: () => bound(ps, isSelect, []).run(),
      first: () => bound(ps, isSelect, []).first(),
      all: () => bound(ps, isSelect, []).all(),
    };
  };
  const db = {
    prepare,
    batch: async (stmts: D1PreparedStatement[]) => {
      queryCount += 1;
      sqlite.exec('BEGIN');
      try {
        const results = execSyncBatch(stmts);
        sqlite.exec('COMMIT');
        return results;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    exec: async (sql: string) => {
      queryCount += 1;
      sqlite.exec(sql);
    },
  } as unknown as D1Database;
  return {
    db,
    queries: () => queryCount,
    resetQueries: () => {
      queryCount = 0;
    },
  };
}

function applyAllMigrations(sqlite: DatabaseSync): void {
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

function createWorkerFixture(): {
  sqlite: DatabaseSync;
  counting: CountingD1;
  puts: MockMediaPut[];
  env: Env;
} {
  const sqlite = new DatabaseSync(':memory:');
  applyAllMigrations(sqlite);
  const counting = createCountingD1(sqlite);
  const puts: MockMediaPut[] = [];
  const media = {
    put: async (key: string, body: string) => {
      puts.push({ key, body });
    },
    get: async () => null,
    delete: async () => {},
  };
  const env = {
    DB: counting.db,
    MEDIA: media,
    ADMIN_SECRET: 'admin-secret-token',
    SEED_VPS_TOKEN: 'vps-seed-token',
  } as unknown as Env;
  return { sqlite, counting, puts, env };
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
}

function makeUploadPage(index: number, originId = 'poznan', kind = 'destination'): ContentPageUpload {
  return {
    slug: `tanie-loty-do-city-${index}-z-poznania`,
    originId,
    kind,
    html: `<html><body>page ${index}</body></html>`,
    hash: `h${index}`,
    bytes: 34,
  };
}

function makeVpsPost(index: number, overrides: Partial<VpsPostPayload> = {}): VpsPostPayload {
  return {
    externalId: `going-ev-${index}`,
    lat: 52.4064,
    lng: 16.9252,
    description: `Koncert ${index}: 20:00, Tama, Poznań`,
    createdAt: Date.parse('2026-12-05T05:00:00Z'),
    linkUrl: `https://goingapp.pl/wydarzenie/ev-${index}`,
    showtimes: JSON.stringify(['20:00']),
    tags: JSON.stringify(['muzyka']),
    price: 99,
    externalMediaUrl: `https://cdn.example.com/ev-${index}.jpg`,
    ...overrides,
  };
}

test('vpsAdminRoutes enforces Bearer auth and scopes SEED_VPS_TOKEN to /seed/*', async () => {
  const { env } = createWorkerFixture();

  const noAuth = await vpsAdminRoutes.request('/content/state?origin=poznan', {}, env);
  assert.equal(noAuth.status, 403);

  const wrongAuth = await vpsAdminRoutes.request('/seed/blacklist/active', { headers: authHeaders('wrong') }, env);
  assert.equal(wrongAuth.status, 403);

  const vpsOnContent = await vpsAdminRoutes.request(
    '/content/state?origin=poznan',
    { headers: authHeaders('vps-seed-token') },
    env,
  );
  assert.equal(vpsOnContent.status, 403);

  const vpsOnViator = await vpsAdminRoutes.request(
    '/travel/viator/destinations',
    { method: 'POST', headers: authHeaders('vps-seed-token'), body: JSON.stringify({ items: [] }) },
    env,
  );
  assert.equal(vpsOnViator.status, 403);

  const vpsOnSeed = await vpsAdminRoutes.request(
    '/seed/blacklist/active',
    { headers: authHeaders('vps-seed-token') },
    env,
  );
  assert.equal(vpsOnSeed.status, 200);
});

test('vpsAdminRoutes /content/upload enforces 15-page cap, puts to R2, and batches D1 upserts', async () => {
  const { counting, puts, env } = createWorkerFixture();

  const tooMany = Array.from({ length: CONTENT_UPLOAD_MAX_PAGES + 1 }, (_, i) => makeUploadPage(i));
  const res400 = await vpsAdminRoutes.request(
    '/content/upload',
    { method: 'POST', headers: authHeaders('admin-secret-token'), body: JSON.stringify({ pages: tooMany }) },
    env,
  );
  assert.equal(res400.status, 400);

  counting.resetQueries();
  const batch = [
    { slug: 'tanie-loty', originId: 'index', kind: 'index', html: '<html>index</html>', hash: 'hidx', bytes: 18 },
    ...Array.from({ length: 14 }, (_, i) => makeUploadPage(i)),
  ];
  const res200 = await vpsAdminRoutes.request(
    '/content/upload',
    { method: 'POST', headers: authHeaders('admin-secret-token'), body: JSON.stringify({ pages: batch }) },
    env,
  );
  assert.equal(res200.status, 200);
  const body = (await res200.json()) as { uploaded: number };
  assert.equal(body.uploaded, 15);
  assert.equal(puts.length, 15);
  assert.equal(puts[0].key, 'plan/tanie-loty.html');
  assert.equal(counting.queries(), 1);

  const finishRes = await vpsAdminRoutes.request(
    '/content/finish',
    {
      method: 'POST',
      headers: authHeaders('admin-secret-token'),
      body: JSON.stringify({
        originId: 'poznan',
        slug: 'tanie-loty-z-poznania',
        json: '{"origin":"poznan"}',
        templateVersion: TEMPLATE_VERSION,
      }),
    },
    env,
  );
  assert.equal(finishRes.status, 200);
  assert.equal(puts.some((p) => p.key === 'plan/json/poznan.json'), true);

  counting.resetQueries();
  const stateRes = await vpsAdminRoutes.request(
    '/content/state?origin=poznan',
    { headers: authHeaders('admin-secret-token') },
    env,
  );
  assert.equal(stateRes.status, 200);
  assert.ok(counting.queries() <= 4);
  const stateBody = (await stateRes.json()) as {
    originId: string;
    state: { template_version: number } | null;
    hashes: Record<string, string>;
    indexHash: string | null;
    destinations: string[];
  };
  assert.equal(stateBody.originId, 'poznan');
  assert.equal(stateBody.state?.template_version, TEMPLATE_VERSION);
  assert.equal(stateBody.indexHash, 'hidx');
  assert.equal(stateBody.destinations.length, 14);
  assert.equal(stateBody.hashes['tanie-loty-do-city-0-z-poznania'], 'h0');
});

test('vpsAdminRoutes /content/events returns events in window with 1 D1 query', async () => {
  const { sqlite, counting, env } = createWorkerFixture();
  const tIn = Date.parse('2026-12-10T18:00:00Z');
  const tOut = Date.parse('2027-02-10T18:00:00Z');
  sqlite
    .prepare(
      `INSERT INTO travel_events (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    )
    .run('espn', 'm1', 'Arsenal vs Chelsea', 51.5, -0.1, 'London', 'England', tIn, 'pilka-nozna', 'https://espn.com/1', null);
  sqlite
    .prepare(
      `INSERT INTO travel_events (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
    )
    .run('espn', 'm2', 'Far Match', 51.5, -0.1, 'London', 'England', tOut, 'pilka-nozna', 'https://espn.com/2', null);

  counting.resetQueries();
  const res = await vpsAdminRoutes.request(
    '/content/events?from=2026-12-01&to=2026-12-31',
    { headers: authHeaders('admin-secret-token') },
    env,
  );
  assert.equal(res.status, 200);
  assert.equal(counting.queries(), 1);
  const body = (await res.json()) as { events: { external_id: string }[] };
  assert.deepEqual(
    body.events.map((e) => e.external_id),
    ['m1'],
  );
});

test('vpsAdminRoutes /travel/viator/destinations enforces 500-row cap, batches by 90, and prunes missing', async () => {
  const { sqlite, counting, env } = createWorkerFixture();

  const overCap = Array.from({ length: VIATOR_DEST_MAX_ITEMS + 1 }, (_, i) => ({
    destination_id: i + 1,
    name: `City ${i}`,
  }));
  const res400 = await vpsAdminRoutes.request(
    '/travel/viator/destinations',
    { method: 'POST', headers: authHeaders('admin-secret-token'), body: JSON.stringify({ items: overCap }) },
    env,
  );
  assert.equal(res400.status, 400);

  counting.resetQueries();
  const items = Array.from({ length: 200 }, (_, i) => ({
    destination_id: i + 1,
    name: `City ${i + 1}`,
    iata: i === 0 ? 'WAW' : null,
    lat: 52.2,
    lng: 21.0,
    parent_id: 1,
    lookup_id: `1.${i + 1}`,
  }));
  const resOk = await vpsAdminRoutes.request(
    '/travel/viator/destinations',
    { method: 'POST', headers: authHeaders('admin-secret-token'), body: JSON.stringify({ items, syncTs: 1000 }) },
    env,
  );
  assert.equal(resOk.status, 200);
  assert.ok(counting.queries() <= 6);
  const countRow = sqlite.prepare('SELECT COUNT(*) AS n FROM viator_destinations').get() as { n: number };
  assert.equal(countRow.n, 200);

  const pruneRes = await vpsAdminRoutes.request(
    '/travel/viator/destinations',
    {
      method: 'POST',
      headers: authHeaders('admin-secret-token'),
      body: JSON.stringify({ items: [], pruneMissing: true, validIds: ['1', '2'] }),
    },
    env,
  );
  assert.equal(pruneRes.status, 200);
  const afterRow = sqlite.prepare('SELECT COUNT(*) AS n FROM viator_destinations').get() as { n: number };
  assert.equal(afterRow.n, 2);
});

test('vpsAdminRoutes /seed/posts/upsert enforces 40-post cap, uses 2 D1 queries, and preserves locks + rejected', async () => {
  const { sqlite, counting, env } = createWorkerFixture();
  sqlite
    .prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('seed-u', 'panperyskop-seed', 'tok', 'user', 1)")
    .run();

  const overCap = Array.from({ length: VPS_POSTS_UPSERT_MAX + 1 }, (_, i) => makeVpsPost(i));
  const res400 = await vpsAdminRoutes.request(
    '/seed/posts/upsert',
    { method: 'POST', headers: authHeaders('vps-seed-token'), body: JSON.stringify({ posts: overCap }) },
    env,
  );
  assert.equal(res400.status, 400);

  counting.resetQueries();
  const initial = [makeVpsPost(1), makeVpsPost(2), makeVpsPost(3)];
  const res1 = await vpsAdminRoutes.request(
    '/seed/posts/upsert',
    { method: 'POST', headers: authHeaders('vps-seed-token'), body: JSON.stringify({ posts: initial }) },
    env,
  );
  assert.equal(res1.status, 200);
  assert.equal(counting.queries(), 2);
  const body1 = (await res1.json()) as { inserted: number; updated: number };
  assert.equal(body1.inserted, 3);
  assert.equal(body1.updated, 0);

  sqlite
    .prepare(
      `UPDATE posts
          SET lat = 50.0, lng = 19.0, description = 'Locked Desc', tags = '["teatr"]',
              showtimes = '["21:30"]', is_sold_out = 1,
              geo_locked = 1, tags_locked = 1, time_locked = 1, sold_out_locked = 1
        WHERE external_id = 'going-ev-1'`,
    )
    .run();
  sqlite.prepare(`UPDATE posts SET status = 'rejected' WHERE external_id = 'going-ev-2'`).run();

  counting.resetQueries();
  const res2 = await vpsAdminRoutes.request(
    '/seed/posts/upsert',
    {
      method: 'POST',
      headers: authHeaders('vps-seed-token'),
      body: JSON.stringify({
        posts: [
          makeVpsPost(1, { lat: 53.0, lng: 18.0, description: 'New Desc', tags: '["muzyka"]', showtimes: '["19:00"]', isSoldOut: false, price: 150 }),
          makeVpsPost(2, { status: 'approved', price: 120 }),
        ],
        rejects: [
          { externalId: 'going-ev-1', reason: 'should stay locked' },
          { externalId: 'going-ev-3', reason: 'superseded by higher priority' },
        ],
      }),
    },
    env,
  );
  assert.equal(res2.status, 200);
  assert.equal(counting.queries(), 2);
  const body2 = (await res2.json()) as { inserted: number; updated: number; rejected: number };
  assert.equal(body2.inserted, 0);
  assert.equal(body2.updated, 2);
  assert.equal(body2.rejected, 1);

  const p1 = sqlite
    .prepare('SELECT lat, lng, description, tags, showtimes, is_sold_out, price_pln, status FROM posts WHERE external_id = ?')
    .get('going-ev-1') as Record<string, unknown>;
  assert.equal(p1.lat, 50.0);
  assert.equal(p1.lng, 19.0);
  assert.equal(p1.description, 'Locked Desc');
  assert.equal(p1.tags, '["teatr"]');
  assert.equal(p1.showtimes, '["21:30"]');
  assert.equal(p1.is_sold_out, 1);
  assert.equal(p1.price_pln, 150);
  assert.equal(p1.status, 'approved');

  const p2 = sqlite.prepare('SELECT status FROM posts WHERE external_id = ?').get('going-ev-2') as { status: string };
  assert.equal(p2.status, 'rejected');

  const p3 = sqlite.prepare('SELECT status, rejection_reason FROM posts WHERE external_id = ?').get('going-ev-3') as {
    status: string;
    rejection_reason: string;
  };
  assert.equal(p3.status, 'rejected');
  assert.equal(p3.rejection_reason, 'superseded by higher priority');
});

test('vpsAdminRoutes /seed/report writes seed_batches, reconciliation_failures, and seed_cadence in 1 batch', async () => {
  const { sqlite, counting, env } = createWorkerFixture();
  counting.resetQueries();

  const res = await vpsAdminRoutes.request(
    '/seed/report',
    {
      method: 'POST',
      headers: authHeaders('vps-seed-token'),
      body: JSON.stringify({
        batchId: 'batch-vps-1',
        day: '2026-12-01',
        runType: 'cron',
        status: 'done',
        providersTotal: 12,
        providersDone: 12,
        scopesTotal: 180,
        scopesDone: 180,
        markCadenceDay: '2026-12-01',
        failures: [
          {
            day: '2026-12-01',
            provider: 'ebilet',
            externalId: 'ebilet-99-20261201',
            title: 'Ambiguous Show',
            reason: 'ambiguous pair',
            snapshot: { venue: 'Tama' },
          },
        ],
      }),
    },
    env,
  );
  assert.equal(res.status, 200);
  assert.equal(counting.queries(), 1);
  const body = (await res.json()) as { failuresRecorded: number; cadenceMarked: boolean };
  assert.equal(body.failuresRecorded, 1);
  assert.equal(body.cadenceMarked, true);

  const batchRow = sqlite.prepare('SELECT status, scopes_done FROM seed_batches WHERE id = ?').get('batch-vps-1') as {
    status: string;
    scopes_done: number;
  };
  assert.equal(batchRow.status, 'done');
  assert.equal(batchRow.scopes_done, 180);

  const failRow = sqlite.prepare('SELECT reason FROM reconciliation_failures WHERE batch_id = ?').get('batch-vps-1') as {
    reason: string;
  };
  assert.equal(failRow.reason, 'ambiguous pair');

  const cadenceRow = sqlite.prepare("SELECT value FROM seed_cadence WHERE key = 'last_seed_day'").get() as { value: string };
  assert.equal(cadenceRow.value, '2026-12-01');
});

test('localDb staging, D1 adapter, reconcile hash diffing, and pruneLocalDb work end to end', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const day = todayWarsaw();
    const startMs = warsawMidnightMs(day) + 20 * 3_600_000;
    const venueSession = new VenueSession(handle.d1);

    const goingCand: SeedCandidate = {
      source: ProviderId.GOING,
      externalId: `going-gig-1`,
      title: 'Taco Hemingway Live',
      startMs,
      lat: 52.4064,
      lng: 16.9252,
      city: 'Poznań',
      venue: 'Klub Tama',
      link: 'https://goingapp.pl/wydarzenie/taco',
      mediaUrl: 'https://cdn.example.com/taco.jpg',
      thumbUrl: 'https://cdn.example.com/taco-t.jpg',
      price: 120,
      tags: ['muzyka'],
    };
    const ebiletDup: SeedCandidate = {
      source: ProviderId.EBILET,
      externalId: `ebilet-gig-1`,
      title: 'Taco Hemingway Live',
      startMs,
      lat: 52.4064,
      lng: 16.9252,
      city: 'Poznań',
      venue: 'Klub Tama',
      link: 'https://ebilet.pl/event/taco',
      mediaUrl: 'https://cdn.example.com/taco-eb.jpg',
      thumbUrl: null,
      price: 110,
      tags: ['muzyka'],
    };
    const blacklisted: SeedCandidate = {
      source: ProviderId.GOING,
      externalId: `going-spam-1`,
      title: 'Spam Event Blocked',
      startMs,
      lat: 52.41,
      lng: 16.93,
      city: 'Poznań',
      venue: 'Club X',
      link: 'https://goingapp.pl/wydarzenie/spam',
      mediaUrl: 'https://cdn.example.com/spam.jpg',
      thumbUrl: null,
    };

    const w1 = await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates: [goingCand, blacklisted] }, 50, venueSession);
    const w2 = await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u2', provider: ProviderId.EBILET, candidates: [ebiletDup] }, 50, venueSession);
    assert.equal(w1, 2);
    assert.equal(w2, 1);

    const rules = [{ id: 'r1', pattern: 'Spam Event Blocked', venue: '', partnerId: '', partnerName: '', sources: '', matchMode: 'exact' as const, active: true }];
    const firstPass = await reconcileDayAndPreparePushes(handle, {}, day, 'b1', rules, venueSession);
    assert.equal(firstPass.pushes.length, 1);
    assert.equal(firstPass.pushes[0].post.externalId, 'going-gig-1');
    assert.equal(firstPass.pushes[0].post.price, 110);

    markLocalRawPushed(
      handle.sqlite,
      firstPass.pushes.map((p) => ({ id: p.rawId, pushedHash: p.hash })),
    );

    const unchangedWrite = await writeRawRows(handle.d1, { day, batchId: 'b2', unitId: 'u3', provider: ProviderId.GOING, candidates: [goingCand] }, 50, venueSession);
    assert.equal(unchangedWrite, 0);
    const secondPass = await reconcileDayAndPreparePushes(handle, {}, day, 'b2', rules, venueSession);
    assert.equal(secondPass.pushes.length, 0);

    const changedWrite = await writeRawRows(
      handle.d1,
      { day, batchId: 'b3', unitId: 'u4', provider: ProviderId.GOING, candidates: [{ ...goingCand, isSoldOut: true }] },
      50,
      venueSession,
    );
    assert.equal(changedWrite, 1);
    const thirdPass = await reconcileDayAndPreparePushes(handle, {}, day, 'b3', rules, venueSession);
    assert.equal(thirdPass.pushes.length, 1);
    assert.equal(thirdPass.pushes[0].post.isSoldOut, true);

    await writeFlightCache(handle.d1, 'price:POZ:BCN:2026-12-01', { ok: true }, 60_000);
    const hit = await readFlightCache(handle.d1, 'price:POZ:BCN:2026-12-01');
    assert.deepEqual(hit, { ok: true });

    setLocalMeta(handle.sqlite, 'last_seed_day', day);
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), day);

    const nowMs = Date.now();
    handle.sqlite.prepare('INSERT INTO local_flight_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)').run('old-f', '{}', nowMs - 1000);
    handle.sqlite.prepare('INSERT INTO local_stay_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)').run('old-s', '{}', nowMs - 1000);
    handle.sqlite.prepare(
      `INSERT INTO local_raw (id, day, batch_id, unit_id, provider, external_id, title, title_tokens, raw_venue, start_min, content_hash, created_at, updated_at)
       VALUES ('old-r', '2020-01-01', 'b0', 'u0', 'going', 'going-old', 'Old', '[]', 'V', 600, 'h', 1, 1)`,
    ).run();
    handle.sqlite.prepare(
      `INSERT INTO local_venues (id, name, lat, lng, hit_count, first_seen, last_seen, created_at)
       VALUES ('stub-old', 'Ghost', NULL, NULL, 0, 1, 1, 1)`,
    ).run();

    const pruned = pruneLocalDb(handle.sqlite, nowMs);
    assert.equal(pruned.flightCache, 1);
    assert.equal(pruned.stayCache, 1);
    assert.equal(pruned.raw, 1);
    assert.equal(pruned.venues, 1);
  } finally {
    handle.close();
  }
});

test('contentJob, viatorJob, seedJob, and cleanupJob chunking and planning helpers enforce Free-tier caps', () => {
  const pages = Array.from({ length: 25 }, (_, i) => makeUploadPage(i));
  const chunks = chunkContentPages(pages);
  assert.equal(CONTENT_UPLOAD_CHUNK, 12);
  assert.deepEqual(
    chunks.map((c) => c.length),
    [12, 12, 1],
  );

  const hashes = Object.fromEntries(pages.map((p) => [p.slug, p.hash]));
  hashes[pages[0].slug] = 'different-hash';
  const sameTemplate = selectPagesToUpload(
    pages,
    {
      state: { origin_id: 'poznan', slug: 'tanie-loty-z-poznania', generated_at: 1, updated_at: 1, template_version: TEMPLATE_VERSION },
      hashes,
      indexHash: null,
    },
    false,
  );
  assert.equal(sameTemplate.changed.length, 1);
  assert.equal(sameTemplate.toWrite.length, 1);

  const bumpedTemplate = selectPagesToUpload(
    pages,
    {
      state: { origin_id: 'poznan', slug: 'tanie-loty-z-poznania', generated_at: 1, updated_at: 1, template_version: TEMPLATE_VERSION - 1 },
      hashes,
      indexHash: null,
    },
    false,
  );
  assert.equal(bumpedTemplate.changed.length, 1);
  assert.equal(bumpedTemplate.toWrite.length, 25);

  const viatorChunks = chunkViatorItems(Array.from({ length: 1200 }, (_, i) => i));
  assert.equal(VIATOR_UPLOAD_CHUNK, 500);
  assert.deepEqual(
    viatorChunks.map((c) => c.length),
    [500, 500, 200],
  );
  const mappedDest = mapViatorDestination({
    destinationId: 42,
    name: 'Warsaw',
    type: 'CITY',
    iataCodes: ['WAW'],
    center: { latitude: 52.23, longitude: 21.01 },
    lookupId: '1.42',
  });
  assert.equal(mappedDest?.destination_id, 42);
  assert.equal(mappedDest?.iata_codes, '["WAW"]');

  assert.equal(VPS_UPSERT_BATCH, 35);
  assert.deepEqual(
    chunkArray(Array.from({ length: 80 }, (_, i) => i), VPS_UPSERT_BATCH).map((c) => c.length),
    [35, 35, 10],
  );

  const csv = 'a,b\r\n"hello, ""world""",42\nplain,99\n';
  assert.deepEqual(parseCsvObjects(csv), [
    { a: 'hello, "world"', b: '42' },
    { a: 'plain', b: '99' },
  ]);

  const seedDayPlan = buildCleanupPlan(true, false);
  assert.equal(seedDayPlan.some((s) => s.task === 'posts' || s.task === 'seed'), false);
  assert.equal(seedDayPlan.some((s) => s.task === 'telemetry'), true);
  assert.equal(seedDayPlan.some((s) => s.task === 'content'), true);

  const seedDayHeavyPlan = buildCleanupPlan(true, true);
  const seedDayPosts = seedDayHeavyPlan.find((s) => s.task === 'posts');
  assert.equal(seedDayPosts?.batchSize, 300);

  const nonSeedPlan = buildCleanupPlan(false);
  const nonSeedPosts = nonSeedPlan.find((s) => s.task === 'posts');
  const nonSeedRaw = nonSeedPlan.find((s) => s.task === 'seed');
  assert.equal(nonSeedPosts?.batchSize, 900);
  assert.equal(nonSeedRaw?.maxBatches, 2);
});

test('viator empty response refuses to prune D1 or local SQLite destinations', async () => {
  let calls = 0;
  await assert.rejects(
    () =>
      pushViatorDestinations([], async () => {
        calls += 1;
        return { upserted: 0, pruned: 0 };
      }),
    /refusing to prune/,
  );
  assert.equal(calls, 0);

  const handle = openLocalDb(':memory:');
  try {
    upsertLocalViatorDestinations(
      handle.sqlite,
      [
        {
          destination_id: 100,
          name: 'Warsaw',
          type: 'CITY',
          parent_id: 1,
          iata_codes: '["WAW"]',
          lat: 52.23,
          lng: 21.01,
          currency: 'PLN',
          time_zone: 'Europe/Warsaw',
        },
      ],
      1000,
    );
    const written = upsertLocalViatorDestinations(handle.sqlite, [], 2000);
    assert.equal(written, 0);
    const remaining = handle.sqlite.prepare('SELECT COUNT(*) AS n FROM local_viator_destinations').get() as { n: number };
    assert.equal(remaining.n, 1);
  } finally {
    handle.close();
  }
});

function restoreEnvVar(name: string, prev: string | undefined): void {
  if (prev === undefined) {
    delete process.env[name];
    return;
  }
  process.env[name] = prev;
}

test('applyVpsEnvToProcess skips proxy variables for non-proxy seed modes', () => {
  const prevProxy = process.env.HTTPS_PROXY;
  const prevNodeProxy = process.env.NODE_USE_ENV_PROXY;
  const prevTestVar = process.env.PP_TEST_DIRECT_ONLY_VAR;
  delete process.env.HTTPS_PROXY;
  delete process.env.NODE_USE_ENV_PROXY;
  delete process.env.PP_TEST_DIRECT_ONLY_VAR;
  try {
    applyVpsEnvToProcess(
      {
        HTTPS_PROXY: 'http://proxy.invalid:8080',
        NODE_USE_ENV_PROXY: '1',
        PP_TEST_DIRECT_ONLY_VAR: 'kept',
      },
      'direct',
    );
    assert.equal(process.env.HTTPS_PROXY, undefined);
    assert.equal(process.env.NODE_USE_ENV_PROXY, undefined);
    assert.equal(process.env.PP_TEST_DIRECT_ONLY_VAR, 'kept');
  } finally {
    restoreEnvVar('HTTPS_PROXY', prevProxy);
    restoreEnvVar('NODE_USE_ENV_PROXY', prevNodeProxy);
    restoreEnvVar('PP_TEST_DIRECT_ONLY_VAR', prevTestVar);
  }
});

test('travelCli and travel config align with Free-tier admin ingest and crest caps', async () => {
  assert.ok(CONFIG.travel.espn.crests.uploadBatchSize <= TRAVEL_CRESTS_CAP);
  assert.equal(CONFIG.travel.espn.crests.uploadBatchSize, 10);
  assert.equal(TRAVEL_INGEST_CHUNK, TRAVEL_INGEST_CAP);

  const sentSizes: number[] = [];
  const events = Array.from({ length: 1200 }, (_, i) => ({
    provider: 'espn',
    externalId: `espn-${i}`,
    title: `Match ${i}`,
    lat: 51.5,
    lng: -0.1,
    city: 'London',
    country: 'England',
    startMs: Date.parse('2026-12-15T18:00:00Z'),
    tag: 'pilka-nozna' as const,
    link: 'https://espn.com/m',
    meta: null,
  }));
  const chunks = await postTravelManifestChunked(
    'https://api.example.test',
    'secret',
    { provider: 'espn', runType: 'backfill', days: ['2026-12-15'], events },
    TRAVEL_INGEST_CHUNK,
    async (_base, _secret, chunk) => {
      sentSizes.push(chunk.events.length);
    },
  );
  assert.equal(chunks, 3);
  assert.deepEqual(sentSizes, [500, 500, 200]);
});
