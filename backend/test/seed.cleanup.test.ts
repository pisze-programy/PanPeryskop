import { CONFIG } from '../src/config/index';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  POST_DELETE_CHUNK,
  contentDocMonthKey,
  deleteInBatches,
  deleteInBatchesResult,
  pruneContentData,
  pruneExpiredContentDocs,
  pruneExpiredPosts,
  pruneSeedData,
  pruneSeedManifests,
  pruneStayCache,
  pruneStayCacheResult,
  pruneTelemetryData,
  pruneViatorCache,
} from '../src/seed/pipeline/cleanup';
import { drainCleanupTask, isCleanupTaskName } from '../src/seed/pipeline/cleanupRunner';
import { pruneFlightCache, pruneFlightCacheResult } from '../src/travel/flightsApi';

interface SqlCall {
  sql: string;
  binds: unknown[];
}

function deleteBucket(sql: string): string {
  if (sql.includes('FROM seed_raw WHERE created_at')) return 'raw_old';
  if (sql.includes('FROM seed_raw WHERE day <')) return 'raw_past';
  if (sql.includes('FROM seed_raw WHERE day >')) return 'raw_future';
  if (sql.includes('DELETE FROM reconciliation_failures')) return 'recon_fail';
  if (sql.includes('DELETE FROM seed_units')) return 'seed_units';
  if (sql.includes('DELETE FROM seed_days')) return 'seed_days';
  if (sql.includes('DELETE FROM seed_batches')) return 'seed_batches';
  if (sql.includes('DELETE FROM seed_runs')) return 'seed_runs';
  if (sql.includes('DELETE FROM stay_cache')) return 'stay_cache';
  if (sql.includes('DELETE FROM flight_cache')) return 'flight_cache';
  if (sql.includes('DELETE FROM redirect_tokens')) return 'redirect_tokens';
  if (sql.includes('DELETE FROM click_events')) return 'click_events';
  if (sql.includes('DELETE FROM auth_events')) return 'auth_events';
  if (sql.includes('DELETE FROM client_errors')) return 'client_errors';
  if (sql.includes('DELETE FROM admin_login_attempts')) return 'admin_login_attempts';
  if (sql.includes('DELETE FROM seed_digest_incomplete')) return 'seed_digest_incomplete';
  if (sql.includes('DELETE FROM venues')) return 'venues';
  if (sql.includes('DELETE FROM image_cache')) return 'image_cache';
  if (sql.includes('DELETE FROM travel_events')) return 'travel_events';
  if (sql.includes('DELETE FROM content_docs')) return 'content_docs';
  return 'other';
}

function makeRemainingDb(counts: Record<string, number>, contentSlugs: string[] = []): { db: D1Database; calls: SqlCall[] } {
  const remaining: Record<string, number> = { ...counts };
  const calls: SqlCall[] = [];
  const runDelete = async (sql: string, binds: unknown[]) => {
    calls.push({ sql, binds });
    const bucket = deleteBucket(sql);
    const left = remaining[bucket] ?? 0;
    const limit = binds.length > 1 ? Number(binds[binds.length - 1]) : left;
    const changes = Math.min(left, limit);
    remaining[bucket] = left - changes;
    return { meta: { changes } };
  };
  const db = {
    prepare: (sql: string) => ({
      all: async () => ({ results: contentSlugs.map((slug) => ({ slug })) }),
      bind: (...binds: unknown[]) => ({
        run: () => runDelete(sql, binds),
        all: async () => ({ results: contentSlugs.map((slug) => ({ slug })) }),
      }),
    }),
  } as unknown as D1Database;
  return { db, calls };
}

function makeSelectBatchDb(
  tableFragment: string,
  rows: Record<string, string>[],
): { db: D1Database; deletedCalls: SqlCall[]; batchCount: () => number } {
  const deletedCalls: SqlCall[] = [];
  let batches = 0;
  const runStmt = async (stmt: { run?: () => Promise<unknown> }) => {
    if (stmt.run) await stmt.run();
  };
  const db = {
    prepare: (sql: string) => ({
      bind: (...binds: unknown[]) => ({
        all: async () => ({ results: sql.includes(tableFragment) ? rows : [] }),
        run: async () => {
          deletedCalls.push({ sql, binds });
          return { meta: { changes: binds.length } };
        },
      }),
    }),
    batch: async (stmts: Array<{ run?: () => Promise<unknown> }>) => {
      batches += 1;
      for (const stmt of stmts) await runStmt(stmt);
      return [];
    },
  } as unknown as D1Database;
  return { db, deletedCalls, batchCount: () => batches };
}

test('cleanup: pruneSeedData keeps window + audit, skips open units/reconciling days', async () => {
  const deletes: SqlCall[] = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...binds: unknown[]) => ({
        run: async () => {
          deletes.push({ sql, binds });
          return { meta: { changes: 5 } };
        },
      }),
    }),
  } as unknown as D1Database;

  const env = { DB: db } as unknown as Env;
  const result = await pruneSeedData(env, 'manual');

  const raw = deletes.find((d) => d.sql.includes('DELETE FROM seed_raw') && d.sql.includes('created_at < ?'));
  const units = deletes.find((d) => d.sql.includes('DELETE FROM seed_units'));
  const days = deletes.find((d) => d.sql.includes('DELETE FROM seed_days'));
  const batches = deletes.find((d) => d.sql.includes('DELETE FROM seed_batches'));
  const runs = deletes.find((d) => d.sql.includes('DELETE FROM seed_runs'));
  const retention = (CONFIG.seed.window.refillAhead + 6) * CONFIG.time.dayMs;

  assert.equal(result.hasMore, false);
  assert.ok(retention > (CONFIG.seed.window.refillAhead + 1) * CONFIG.time.dayMs);
  assert.ok(raw && Number(raw.binds[0]) <= Date.now() - retention);
  assert.ok(units && Number(units.binds[0]) <= Date.now() - retention);
  assert.ok(units!.sql.includes("status IN ('done','failed')"));
  assert.ok(units!.sql.includes('NOT EXISTS (SELECT 1 FROM seed_raw'));
  assert.ok(units!.sql.includes('LIMIT ?'));
  assert.ok(days && days.sql.includes('reconciling = 0'));
  assert.ok(batches && batches.sql.includes('NOT EXISTS (SELECT 1 FROM seed_units'));
  assert.ok(batches!.sql.includes('NOT EXISTS (SELECT 1 FROM seed_raw'));
  assert.ok(batches!.sql.includes('NOT EXISTS (SELECT 1 FROM reconciliation_failures'));
  assert.ok(batches!.sql.includes('LIMIT ?'));
  assert.ok(runs && runs.sql.includes('LIMIT ?'));
  assert.ok(!deletes.some((d) => d.sql.includes('FROM venues')));
});

test('cleanup: deleteInBatchesResult reports hasMore iff maxBatches full batches ran', async () => {
  const sql = 'DELETE FROM stay_cache WHERE cache_key IN (SELECT cache_key FROM stay_cache WHERE expires_at < ? LIMIT ?)';

  const full = await deleteInBatchesResult(makeRemainingDb({ stay_cache: 35 }).db, sql, [1], 10, 3);
  assert.deepEqual(full, { deleted: 30, hasMore: true });

  const exact = await deleteInBatchesResult(makeRemainingDb({ stay_cache: 30 }).db, sql, [1], 10, 3);
  assert.deepEqual(exact, { deleted: 30, hasMore: true });

  const partial = await deleteInBatchesResult(makeRemainingDb({ stay_cache: 25 }).db, sql, [1], 10, 3);
  assert.deepEqual(partial, { deleted: 25, hasMore: false });

  const empty = await deleteInBatchesResult(makeRemainingDb({ stay_cache: 0 }).db, sql, [1], 10, 3);
  assert.deepEqual(empty, { deleted: 0, hasMore: false });

  const zeroBatches = await deleteInBatchesResult(makeRemainingDb({ stay_cache: 50 }).db, sql, [1], 10, 0);
  assert.deepEqual(zeroBatches, { deleted: 0, hasMore: false });

  const count = await deleteInBatches(makeRemainingDb({ stay_cache: 25 }).db, sql, [1], 10, 3);
  assert.equal(count, 25);
});

test('cleanup: pruneSeedData batches delUnits, delBatches, delRuns and tracks hasMore', async () => {
  const unitsMock = makeRemainingDb({ seed_units: 25 });
  const unitsRes = await pruneSeedData({ DB: unitsMock.db } as unknown as Env, 'manual', 10, 2);
  assert.equal(unitsRes.removedUnits, 20);
  assert.equal(unitsRes.hasMore, true);
  assert.equal(unitsMock.calls.filter((c) => c.sql.includes('DELETE FROM seed_units')).length, 2);

  const batchesMock = makeRemainingDb({ seed_batches: 25 });
  const batchesRes = await pruneSeedData({ DB: batchesMock.db } as unknown as Env, 'manual', 10, 2);
  assert.equal(batchesRes.removedBatches, 20);
  assert.equal(batchesRes.hasMore, true);
  assert.equal(batchesMock.calls.filter((c) => c.sql.includes('DELETE FROM seed_batches')).length, 2);

  const runsMock = makeRemainingDb({ seed_runs: 25 });
  const runsRes = await pruneSeedData({ DB: runsMock.db } as unknown as Env, 'manual', 10, 2);
  assert.equal(runsRes.removedRuns, 20);
  assert.equal(runsRes.hasMore, true);
  assert.equal(runsMock.calls.filter((c) => c.sql.includes('DELETE FROM seed_runs')).length, 2);

  const doneMock = makeRemainingDb({
    raw_old: 15,
    raw_past: 15,
    raw_future: 15,
    recon_fail: 15,
    seed_units: 12,
    seed_batches: 11,
    seed_runs: 4,
  });
  const doneRes = await pruneSeedData({ DB: doneMock.db } as unknown as Env, 'manual', 10, 2);
  assert.equal(doneRes.removedRaw, 60);
  assert.equal(doneRes.removedUnits, 12);
  assert.equal(doneRes.removedBatches, 11);
  assert.equal(doneRes.removedRuns, 4);
  assert.equal(doneRes.hasMore, false);
});

test('cleanup: pruneSeedManifests bulk-deletes expired keys per page', async () => {
  const deletedBatches: Array<string | string[]> = [];
  const freshDay = new Date().toISOString().slice(0, 10);
  const pages = [
    {
      objects: [
        { key: 'seed/kupbilecik/2020-01-01.json' },
        { key: 'seed/kupbilecik/2020-01-02.json' },
        { key: `seed/kupbilecik/${freshDay}.json` },
        { key: 'seed/kupbilecik/readme.txt' },
      ],
      truncated: true,
      cursor: 'page-2',
    },
    {
      objects: [{ key: `seed/kupbilecik/${freshDay}.json` }],
      truncated: true,
      cursor: 'page-3',
    },
    {
      objects: [{ key: 'seed/kupbilecik/2020-01-03.json' }],
      truncated: false,
    },
  ];
  let pageIndex = 0;
  const media = {
    list: async () => pages[pageIndex++],
    delete: async (keys: string | string[]) => {
      deletedBatches.push(keys);
    },
  } as unknown as R2Bucket;

  const removed = await pruneSeedManifests({ MEDIA: media } as unknown as Env, 10);
  assert.equal(removed, 3);
  assert.deepEqual(deletedBatches, [
    ['seed/kupbilecik/2020-01-01.json', 'seed/kupbilecik/2020-01-02.json'],
    ['seed/kupbilecik/2020-01-03.json'],
  ]);
});

test('cleanup: pruneStayCache and pruneStayCacheResult delete expired rows in batches', async () => {
  const full = makeRemainingDb({ stay_cache: 250 });
  const removed = await pruneStayCache(full.db, 100, 10);
  assert.equal(removed, 250);
  assert.equal(full.calls.length, 3);
  assert.ok(full.calls[0].sql.includes('DELETE FROM stay_cache'));

  const capped = makeRemainingDb({ stay_cache: 250 });
  const res = await pruneStayCacheResult(capped.db, 100, 2);
  assert.deepEqual(res, { deleted: 200, hasMore: true });
});

test('cleanup: pruneFlightCache reuses batched delete and reports hasMore', async () => {
  const full = makeRemainingDb({ flight_cache: 250 });
  assert.equal(await pruneFlightCache(full.db, 100, 10), 250);
  assert.equal(full.calls.length, 3);

  const capped = makeRemainingDb({ flight_cache: 250 });
  assert.deepEqual(await pruneFlightCacheResult(capped.db, 100, 2), { deleted: 200, hasMore: true });
});

test('cleanup: pruneExpiredPosts chunks deletes at POST_DELETE_CHUNK (90)', async () => {
  assert.equal(POST_DELETE_CHUNK, 90);
  const rows = Array.from({ length: 185 }, (_, i) => ({ id: `p${i}` }));
  const mock = makeSelectBatchDb('FROM posts', rows);

  const count = await pruneExpiredPosts(mock.db, 7);
  assert.equal(count, 185);
  assert.equal(mock.batchCount(), 3);
  const postChunkSizes = mock.deletedCalls
    .filter((c) => c.sql.includes('DELETE FROM posts'))
    .map((c) => c.binds.length);
  assert.deepEqual(postChunkSizes, [90, 90, 5]);
  assert.ok(mock.deletedCalls.some((c) => c.sql.includes('DELETE FROM views')));
  assert.ok(mock.deletedCalls.some((c) => c.sql.includes('DELETE FROM likes')));
  assert.ok(mock.deletedCalls.some((c) => c.sql.includes('DELETE FROM dislikes')));
});

test('cleanup: pruneViatorCache deletes expired products and city cache', async () => {
  const mock = makeSelectBatchDb('FROM viator_city_cache', [{ cache_key: 'k1' }]);
  const count = await pruneViatorCache(mock.db, 3);
  assert.equal(count, 1);
  assert.ok(mock.deletedCalls.some((c) => c.sql.includes('DELETE FROM viator_products')));
  assert.ok(mock.deletedCalls.some((c) => c.sql.includes('DELETE FROM viator_city_cache')));
});

test('cleanup: drainCleanupTask uses explicit hasMore across tasks', async () => {
  const seedDoneDb = makeRemainingDb({ raw_old: 150, raw_past: 150, raw_future: 150 });
  const seedDone = await drainCleanupTask({ DB: seedDoneDb.db } as unknown as Env, 'seed', 100, 2);
  assert.deepEqual(seedDone, { task: 'seed', deleted: 450, done: true });

  const seedMoreDb = makeRemainingDb({ seed_units: 250 });
  const seedMore = await drainCleanupTask({ DB: seedMoreDb.db } as unknown as Env, 'seed', 100, 2);
  assert.deepEqual(seedMore, { task: 'seed', deleted: 200, done: false });

  const staysMore = await drainCleanupTask({ DB: makeRemainingDb({ stay_cache: 250 }).db } as unknown as Env, 'stays', 100, 2);
  assert.deepEqual(staysMore, { task: 'stays', deleted: 200, done: false });

  const staysDone = await drainCleanupTask({ DB: makeRemainingDb({ stay_cache: 150 }).db } as unknown as Env, 'stays', 100, 2);
  assert.deepEqual(staysDone, { task: 'stays', deleted: 150, done: true });

  const flightsMore = await drainCleanupTask({ DB: makeRemainingDb({ flight_cache: 250 }).db } as unknown as Env, 'flights', 100, 2);
  assert.deepEqual(flightsMore, { task: 'flights', deleted: 200, done: false });

  const flightsDone = await drainCleanupTask({ DB: makeRemainingDb({ flight_cache: 150 }).db } as unknown as Env, 'flights', 100, 2);
  assert.deepEqual(flightsDone, { task: 'flights', deleted: 150, done: true });

  const redirectsMore = await drainCleanupTask({ DB: makeRemainingDb({ redirect_tokens: 250 }).db } as unknown as Env, 'redirects', 100, 2);
  assert.deepEqual(redirectsMore, { task: 'redirects', deleted: 200, done: false });

  const manifests = await drainCleanupTask(
    { MEDIA: { list: async () => ({ objects: [], truncated: false }), delete: async () => {} } } as unknown as Env,
    'manifests',
  );
  assert.deepEqual(manifests, { task: 'manifests', deleted: 0, done: true });

  const postsFull = makeSelectBatchDb('FROM posts', Array.from({ length: 100 }, (_, i) => ({ id: `p${i}` })));
  assert.deepEqual(await drainCleanupTask({ DB: postsFull.db } as unknown as Env, 'posts', 100), {
    task: 'posts',
    deleted: 100,
    done: false,
  });

  const postsDone = makeSelectBatchDb('FROM posts', [{ id: 'p1' }]);
  assert.deepEqual(await drainCleanupTask({ DB: postsDone.db } as unknown as Env, 'posts', 100), {
    task: 'posts',
    deleted: 1,
    done: true,
  });

  const viatorDone = makeSelectBatchDb('FROM viator_city_cache', [{ cache_key: 'k1' }]);
  assert.deepEqual(await drainCleanupTask({ DB: viatorDone.db } as unknown as Env, 'viator', 50), {
    task: 'viator',
    deleted: 1,
    done: true,
  });

  assert.equal(isCleanupTaskName('telemetry'), true);
  assert.equal(isCleanupTaskName('content'), true);
  assert.equal(isCleanupTaskName('unknown'), false);
});

test('cleanup: drainCleanupTask enforces Free-tier query and batch caps', async () => {
  let postLimitBound = 0;
  const postsDb = {
    prepare: () => ({
      bind: (...binds: unknown[]) => ({
        all: async () => {
          postLimitBound = Number(binds[1]);
          return { results: [] };
        },
      }),
    }),
  } as unknown as D1Database;
  await drainCleanupTask({ DB: postsDb } as unknown as Env, 'posts');
  assert.equal(postLimitBound, 900);
  await drainCleanupTask({ DB: postsDb } as unknown as Env, 'posts', 9999);
  assert.equal(postLimitBound, 1800);

  let viatorLimitBound = 0;
  const viatorDb = {
    prepare: () => ({
      bind: (...binds: unknown[]) => ({
        all: async () => {
          viatorLimitBound = Number(binds[1]);
          return { results: [] };
        },
      }),
    }),
  } as unknown as D1Database;
  await drainCleanupTask({ DB: viatorDb } as unknown as Env, 'viator');
  assert.equal(viatorLimitBound, 100);
  await drainCleanupTask({ DB: viatorDb } as unknown as Env, 'viator', 5000);
  assert.equal(viatorLimitBound, 150);

  const seedMock = makeRemainingDb({ seed_units: 100_000 });
  const seedRes = await drainCleanupTask({ DB: seedMock.db } as unknown as Env, 'seed', 5000, 25);
  assert.equal(seedRes.deleted, 6000);
  assert.equal(seedRes.done, false);
  assert.equal(seedMock.calls.filter((c) => c.sql.includes('DELETE FROM seed_units')).length, 3);

  const staysMock = makeRemainingDb({ stay_cache: 100_000 });
  const staysRes = await drainCleanupTask({ DB: staysMock.db } as unknown as Env, 'stays', 5000, 25);
  assert.equal(staysRes.deleted, 10_000);
  assert.equal(staysRes.done, false);
  assert.equal(staysMock.calls.length, 5);

  const redirectsMock = makeRemainingDb({ redirect_tokens: 100_000 });
  const redirectsRes = await drainCleanupTask({ DB: redirectsMock.db } as unknown as Env, 'redirects', 5000, 25);
  assert.equal(redirectsRes.deleted, 10_000);
  assert.equal(redirectsRes.done, false);
  assert.equal(redirectsMock.calls.length, 5);
});

test('cleanup: pruneTelemetryData and pruneContentData prune all 9 retention tables in batches', async () => {
  const telemetryMock = makeRemainingDb({
    click_events: 150,
    auth_events: 120,
    client_errors: 80,
    admin_login_attempts: 40,
    seed_digest_incomplete: 15,
    venues: 25,
  });
  const telemetryRes = await pruneTelemetryData(telemetryMock.db, 100, 3);
  assert.deepEqual(telemetryRes, { deleted: 430, hasMore: false });
  assert.ok(telemetryMock.calls.some((c) => c.sql.includes('DELETE FROM click_events')));
  assert.ok(telemetryMock.calls.some((c) => c.sql.includes('DELETE FROM auth_events')));
  assert.ok(telemetryMock.calls.some((c) => c.sql.includes('DELETE FROM client_errors')));
  assert.ok(telemetryMock.calls.some((c) => c.sql.includes('DELETE FROM admin_login_attempts')));
  assert.ok(telemetryMock.calls.some((c) => c.sql.includes('DELETE FROM seed_digest_incomplete')));
  assert.ok(telemetryMock.calls.some((c) => c.sql.includes('DELETE FROM venues')));

  const noVenuesMock = makeRemainingDb({ click_events: 50, venues: 25 });
  const noVenuesRes = await pruneTelemetryData(noVenuesMock.db, 100, 3, false);
  assert.deepEqual(noVenuesRes, { deleted: 50, hasMore: false });
  assert.ok(!noVenuesMock.calls.some((c) => c.sql.includes('DELETE FROM venues')));

  assert.equal(contentDocMonthKey('tanie-loty-z-poznania/styczen-2026'), '2026-01');
  assert.equal(contentDocMonthKey('tanie-loty-do-paryz-z-poznania/pazdziernik-2026'), '2026-10');
  assert.equal(contentDocMonthKey('tanie-loty-z-poznania/polaczenia'), null);

  const r2Deletes: Array<string | string[]> = [];
  const media = {
    delete: async (keys: string | string[]) => {
      r2Deletes.push(keys);
    },
  } as unknown as R2Bucket;

  const docsMock = makeRemainingDb(
    { content_docs: 10 },
    [
      'tanie-loty-z-poznania/styczen-2026',
      'tanie-loty-do-rzym-z-poznania/luty-2026',
      'tanie-loty-z-poznania/grudzien-2026',
      'tanie-loty-z-poznania/polaczenia',
    ],
  );
  const docsRes = await pruneExpiredContentDocs(docsMock.db, 10, media, '2026-11');
  assert.deepEqual(docsRes, { deleted: 2, hasMore: false });
  assert.deepEqual(r2Deletes, [
    ['plan/tanie-loty-z-poznania/styczen-2026.html', 'plan/tanie-loty-do-rzym-z-poznania/luty-2026.html'],
  ]);

  const contentMock = makeRemainingDb(
    { image_cache: 70, travel_events: 30, content_docs: 5 },
    ['tanie-loty-z-poznania/styczen-2025'],
  );
  const contentRes = await pruneContentData(contentMock.db, 100, 3);
  assert.deepEqual(contentRes, { deleted: 101, hasMore: false });

  const drainTelemetry = await drainCleanupTask(
    { DB: makeRemainingDb({ click_events: 4000 }).db } as unknown as Env,
    'telemetry',
    1000,
    10,
  );
  assert.deepEqual(drainTelemetry, { task: 'telemetry', deleted: 3000, done: false });

  const drainContent = await drainCleanupTask(
    { DB: makeRemainingDb({ image_cache: 4000 }).db } as unknown as Env,
    'content',
    500,
    10,
  );
  assert.deepEqual(drainContent, { task: 'content', deleted: 1500, done: false });
});
