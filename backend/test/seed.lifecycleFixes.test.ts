import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { vpsAdminRoutes } from '../src/api/vpsAdmin';
import { aggregateDayCandidates } from '../src/seed/core/aggregate';
import { addDaysWarsaw, warsawMidnightMs } from '../src/seed/core/dates';
import { ProviderId, type SeedCandidate } from '../src/seed/core/types';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { VenueSession } from '../src/seed/venues/venueStore';
import {
  hasDeferredReconcileWork,
  markLocalRawPushed,
  markLocalRawSeen,
  openLocalDb,
  recordCleanCatalogSweep,
} from '../src/seed/executors/vps/localDb';
import { createResourceWaitBudget, type ScopeSource } from '../src/seed/executors/vps/runtime';
import {
  AWIN_COLUMNS,
  listPendingRejects,
  reconcileDayAndPreparePushes,
  runScopeSource,
  type SeedRunState,
} from '../src/seed/executors/vps/seedJob';

function makeCandidate(overrides: Partial<SeedCandidate> = {}): SeedCandidate {
  const day = '2027-01-18';
  return {
    source: ProviderId.GOING,
    externalId: 'going-resched-1',
    title: 'Koncert Testowy',
    startMs: warsawMidnightMs(day) + 20 * 3_600_000,
    lat: 52.4064,
    lng: 16.9252,
    city: 'Poznań',
    venue: 'Klub Tama',
    link: 'https://goingapp.pl/wydarzenie/test-1',
    mediaUrl: 'https://cdn.example.com/1.jpg',
    thumbUrl: null,
    price: 100,
    times: ['20:00'],
    ...overrides,
  };
}

function applyAllMigrations(sqlite: DatabaseSync): void {
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

function execSyncBatch(stmts: D1PreparedStatement[]): unknown[] {
  return stmts.map((stmt) => (stmt as unknown as { _execSync: () => unknown })._execSync());
}

function createWorkerEnv(): { sqlite: DatabaseSync; env: Env } {
  const sqlite = new DatabaseSync(':memory:');
  applyAllMigrations(sqlite);
  sqlite
    .prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('seed-u', 'panperyskop-seed', 'tok', 'user', 1)")
    .run();
  const wrap = (ps: ReturnType<DatabaseSync['prepare']>, isSelect: boolean, args: unknown[]) => {
    const binds = args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    return {
      _execSync: () => {
        if (isSelect) {
          return { success: true, meta: {}, results: (ps.all(...binds) as Record<string, unknown>[]).map((r) => ({ ...r })) };
        }
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes) }, results: [] };
      },
      run: async () => {
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes) }, results: [] };
      },
      first: async () => {
        const row = ps.get(...binds) as Record<string, unknown> | undefined;
        return row ? { ...row } : null;
      },
      all: async () => {
        const rows = ps.all(...binds) as Record<string, unknown>[];
        return { success: true, meta: {}, results: rows.map((r) => ({ ...r })) };
      },
    };
  };
  const db = {
    prepare(sql: string) {
      const ps = sqlite.prepare(sql);
      const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
      return {
        bind: (...args: unknown[]) => wrap(ps, isSelect, args),
        run: () => wrap(ps, isSelect, []).run(),
        first: () => wrap(ps, isSelect, []).first(),
        all: () => wrap(ps, isSelect, []).all(),
      };
    },
    async batch(stmts: D1PreparedStatement[]) {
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
  } as unknown as D1Database;
  return {
    sqlite,
    env: { DB: db, SEED_VPS_TOKEN: 'vps-seed-token', ADMIN_SECRET: 'admin-secret' } as unknown as Env,
  };
}

function makeSeedRunState(day: string): SeedRunState {
  return {
    batchId: `batch-${day}`,
    day,
    runType: 'cron',
    providersTotal: 0,
    providersDone: 0,
    scopesTotal: 0,
    scopesDone: 0,
    errors: [],
  };
}

test('cross-day reschedule retires stale Day A local_raw row and never self-rejects Day B post', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    const dayA = '2027-01-18';
    const dayB = '2027-01-25';
    const extId = 'going-resched-1';

    const candA = makeCandidate({ externalId: extId, startMs: warsawMidnightMs(dayA) + 20 * 3_600_000 });
    await writeRawRows(handle.d1, { day: dayA, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates: [candA] }, 50, venueSession);
    markLocalRawSeen(handle.sqlite, ProviderId.GOING, 's1', [{ day: dayA, externalId: extId }]);
    const passA = await reconcileDayAndPreparePushes(handle, {}, dayA, 'b1', [], venueSession);
    assert.equal(passA.pushes.length, 1);
    markLocalRawPushed(handle.sqlite, passA.pushes.map((p) => ({ id: p.rawId, pushedHash: p.hash })));

    const candB = makeCandidate({ externalId: extId, startMs: warsawMidnightMs(dayB) + 20 * 3_600_000 });
    await writeRawRows(handle.d1, { day: dayB, batchId: 'b2', unitId: 'u2', provider: ProviderId.GOING, candidates: [candB] }, 50, venueSession);
    markLocalRawSeen(handle.sqlite, ProviderId.GOING, 's2', [{ day: dayB, externalId: extId }]);

    const rowsAfterMove = handle.sqlite
      .prepare('SELECT day, status FROM local_raw WHERE provider = ? AND external_id = ?')
      .all(ProviderId.GOING, extId) as Array<{ day: string; status: string }>;
    assert.deepEqual(rowsAfterMove.map((r) => ({ ...r })), [{ day: dayB, status: 'raw' }]);

    const sweep1 = recordCleanCatalogSweep(handle.sqlite, ProviderId.GOING, 's2', '2027-01-01', '2027-12-31');
    assert.deepEqual(sweep1, { missed: 0, removed: 0 });

    const passB = await reconcileDayAndPreparePushes(handle, {}, dayB, 'b2', [], venueSession);
    assert.equal(passB.pushes.length, 1);
    markLocalRawPushed(handle.sqlite, passB.pushes.map((p) => ({ id: p.rawId, pushedHash: p.hash })));

    markLocalRawSeen(handle.sqlite, ProviderId.GOING, 's3', [{ day: dayB, externalId: extId }]);
    const sweep2 = recordCleanCatalogSweep(handle.sqlite, ProviderId.GOING, 's3', '2027-01-01', '2027-12-31');
    assert.deepEqual(sweep2, { missed: 0, removed: 0 });
    assert.deepEqual(listPendingRejects(handle, '2027-01-01').rejects, []);

    await writeRawRows(handle.d1, { day: dayA, batchId: 'b4', unitId: 'u4', provider: ProviderId.GOING, candidates: [candA] }, 50, venueSession);
    markLocalRawSeen(handle.sqlite, ProviderId.GOING, 's4', [{ day: dayA, externalId: extId }]);
    const rowsMovedBack = handle.sqlite
      .prepare('SELECT day, status FROM local_raw WHERE provider = ? AND external_id = ?')
      .all(ProviderId.GOING, extId) as Array<{ day: string; status: string }>;
    assert.deepEqual(rowsMovedBack.map((r) => ({ ...r })), [{ day: dayA, status: 'raw' }]);
  } finally {
    handle.close();
  }
});

test('sweep and reject guards skip stale Day A row when another live day exists for same provider+external_id', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    const dayA = '2027-01-18';
    const dayB = '2027-01-25';
    const extId = 'going-legacy-dup';

    const candA = makeCandidate({ externalId: extId, startMs: warsawMidnightMs(dayA) + 20 * 3_600_000 });
    const candB = makeCandidate({ externalId: extId, startMs: warsawMidnightMs(dayB) + 20 * 3_600_000 });
    await writeRawRows(handle.d1, { day: dayA, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates: [candA] }, 50, venueSession);
    await writeRawRows(handle.d1, { day: dayB, batchId: 'b2', unitId: 'u2', provider: ProviderId.GOING, candidates: [candB] }, 50, venueSession);
    handle.sqlite
      .prepare("UPDATE local_raw SET status = 'done', pushed_hash = 'h-a', miss_count = 1 WHERE day = ? AND external_id = ?")
      .run(dayA, extId);
    handle.sqlite
      .prepare("UPDATE local_raw SET status = 'done', pushed_hash = 'h-b', last_seen_batch_id = 's2' WHERE day = ? AND external_id = ?")
      .run(dayB, extId);

    const sweep = recordCleanCatalogSweep(handle.sqlite, ProviderId.GOING, 's2', '2027-01-01', '2027-12-31');
    assert.deepEqual(sweep, { missed: 0, removed: 0 });

    handle.sqlite
      .prepare("UPDATE local_raw SET status = 'removed', reason = 'removed upstream (2 consecutive misses)' WHERE day = ? AND external_id = ?")
      .run(dayA, extId);

    assert.equal(hasDeferredReconcileWork(handle, '2027-01-01'), false);
    assert.deepEqual(listPendingRejects(handle, '2027-01-01').rejects, []);

    const dayAPass = await reconcileDayAndPreparePushes(handle, {}, dayA, 'b3', [], venueSession);
    assert.deepEqual(dayAPass.rejects, []);
  } finally {
    handle.close();
  }
});

test('POST /admin/seed/posts/upsert guards rejects with optional event_date day and stays backwards-compatible', async () => {
  const { sqlite, env } = createWorkerEnv();
  const headers = { Authorization: 'Bearer vps-seed-token', 'Content-Type': 'application/json' };
  const postDayB = {
    externalId: 'going-moved-1',
    lat: 52.4064,
    lng: 16.9252,
    description: 'Koncert: 20:00, Tama, Poznań',
    createdAt: Date.parse('2027-01-25T05:00:00Z'),
    linkUrl: 'https://goingapp.pl/wydarzenie/moved-1',
  };
  const postLegacy = {
    externalId: 'going-legacy-1',
    lat: 52.4064,
    lng: 16.9252,
    description: 'Koncert 2: 20:00, Tama, Poznań',
    createdAt: Date.parse('2027-01-25T05:00:00Z'),
    linkUrl: 'https://goingapp.pl/wydarzenie/legacy-1',
  };

  const insRes = await vpsAdminRoutes.request(
    '/seed/posts/upsert',
    { method: 'POST', headers, body: JSON.stringify({ posts: [postDayB, postLegacy] }) },
    env,
  );
  assert.equal(insRes.status, 200);

  const staleRejectRes = await vpsAdminRoutes.request(
    '/seed/posts/upsert',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        posts: [],
        rejects: [{ externalId: 'going-moved-1', day: '2027-01-18', reason: 'removed upstream (2 consecutive misses)' }],
      }),
    },
    env,
  );
  assert.equal(staleRejectRes.status, 200);
  const staleBody = (await staleRejectRes.json()) as { rejected: number };
  assert.equal(staleBody.rejected, 0);

  const movedRow = sqlite.prepare('SELECT status, event_date FROM posts WHERE external_id = ?').get('going-moved-1') as {
    status: string;
    event_date: string;
  };
  assert.equal(movedRow.status, 'approved');
  assert.equal(movedRow.event_date, '2027-01-25');

  const matchingRejectRes = await vpsAdminRoutes.request(
    '/seed/posts/upsert',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        posts: [],
        rejects: [
          { externalId: 'going-moved-1', day: '2027-01-25', reason: 'removed upstream (2 consecutive misses)' },
          { externalId: 'going-legacy-1', reason: 'legacy caller without day' },
        ],
      }),
    },
    env,
  );
  assert.equal(matchingRejectRes.status, 200);
  const matchingBody = (await matchingRejectRes.json()) as { rejected: number };
  assert.equal(matchingBody.rejected, 2);

  const badDayRes = await vpsAdminRoutes.request(
    '/seed/posts/upsert',
    {
      method: 'POST',
      headers,
      body: JSON.stringify({
        posts: [],
        rejects: [{ externalId: 'going-moved-1', day: '2027-99', reason: 'invalid day' }],
      }),
    },
    env,
  );
  assert.equal(badDayRes.status, 400);
  sqlite.close();
});

test('runScopeSource cleanly sweeps vanished cinema film-days within [today..today+7] only on zero-error runs', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-cinema-sweep-'));
  try {
    const today = '2027-01-10';
    const inWindowDay = addDaysWarsaw(today, 3);
    const outOfWindowDay = addDaysWarsaw(today, 10);
    const venueSession = new VenueSession(handle.d1);

    const makeFilm = (day: string, filmId: string): SeedCandidate => ({
      source: ProviderId.HELIOS,
      externalId: `helios-poznan-posnania-${filmId}-${day}`,
      title: `Film ${filmId}`,
      startMs: warsawMidnightMs(day) + 18 * 3_600_000,
      lat: 52.4,
      lng: 16.9,
      city: 'Poznań',
      venue: 'Helios Posnania',
      link: `https://helios.pl/${filmId}`,
      mediaUrl: `https://helios.pl/${filmId}.jpg`,
      thumbUrl: null,
      tags: ['filmy'],
      times: ['18:00'],
    });

    await writeRawRows(
      handle.d1,
      { day: inWindowDay, batchId: 'b0', unitId: 'u0', provider: ProviderId.HELIOS, candidates: [makeFilm(inWindowDay, 'keep'), makeFilm(inWindowDay, 'vanish')] },
      50,
      venueSession,
    );
    await writeRawRows(
      handle.d1,
      { day: outOfWindowDay, batchId: 'b0', unitId: 'u0', provider: ProviderId.HELIOS, candidates: [makeFilm(outOfWindowDay, 'far')] },
      50,
      venueSession,
    );
    handle.sqlite.prepare("UPDATE local_raw SET status = 'done', pushed_hash = 'h-cinema' WHERE provider = 'helios'").run();

    let failSecondScope = true;
    const cinemaSrc: ScopeSource = {
      source: ProviderId.HELIOS,
      scopes: () => ['s1', 's2'],
      scopeGeo: () => ({ lat: 52.4, lng: 16.9 }),
      fetchScope: async (scope) => {
        if (scope === 's2' && failSecondScope) throw new Error('helios s2 failed');
        return scope === 's1' ? [makeFilm(inWindowDay, 'keep')] : [];
      },
    };
    const resourceOpts = { platform: 'darwin' as const };

    await runScopeSource(handle, venueSession, cinemaSrc, today, stateDir, makeSeedRunState(today), {
      modeLabel: 'direct',
      resourceBudget: createResourceWaitBudget(10_000),
      resourceOpts,
    });
    const afterPartial = handle.sqlite
      .prepare("SELECT status, miss_count FROM local_raw WHERE external_id = ?")
      .get(`helios-poznan-posnania-vanish-${inWindowDay}`) as { status: string; miss_count: number };
    assert.deepEqual({ ...afterPartial }, { status: 'done', miss_count: 0 });

    failSecondScope = false;
    await runScopeSource(handle, venueSession, cinemaSrc, today, stateDir, makeSeedRunState(today), {
      modeLabel: 'direct',
      resourceBudget: createResourceWaitBudget(10_000),
      resourceOpts,
    });
    const afterSweep1 = handle.sqlite
      .prepare("SELECT status, miss_count FROM local_raw WHERE external_id = ?")
      .get(`helios-poznan-posnania-vanish-${inWindowDay}`) as { status: string; miss_count: number };
    assert.deepEqual({ ...afterSweep1 }, { status: 'done', miss_count: 1 });

    await runScopeSource(handle, venueSession, cinemaSrc, today, stateDir, makeSeedRunState(today), {
      modeLabel: 'direct',
      resourceBudget: createResourceWaitBudget(10_000),
      resourceOpts,
    });
    const afterSweep2 = handle.sqlite
      .prepare("SELECT status, miss_count FROM local_raw WHERE external_id = ?")
      .get(`helios-poznan-posnania-vanish-${inWindowDay}`) as { status: string; miss_count: number };
    assert.deepEqual({ ...afterSweep2 }, { status: 'removed', miss_count: 2 });

    const outOfWindowRow = handle.sqlite
      .prepare("SELECT status, miss_count FROM local_raw WHERE external_id = ?")
      .get(`helios-poznan-posnania-far-${outOfWindowDay}`) as { status: string; miss_count: number };
    assert.deepEqual({ ...outOfWindowRow }, { status: 'done', miss_count: 0 });

    const pending = listPendingRejects(handle, today);
    assert.deepEqual(pending.rejects, [
      {
        externalId: `helios-poznan-posnania-vanish-${inWindowDay}`,
        reason: 'removed upstream (2 consecutive misses)',
        day: inWindowDay,
      },
    ]);
  } finally {
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('aggregateDayCandidates marks soldOut only when all showtimes are sold out and filters sold-out slots when others remain', () => {
  const day = '2027-01-18';
  const show17 = makeCandidate({
    source: ProviderId.KUPBILECIK,
    externalId: 'kup-17-20270118',
    title: 'Stand-up',
    startMs: warsawMidnightMs(day) + 17 * 3_600_000,
    link: 'https://kupbilecik.pl/imprezy/17/',
    price: 80,
    isSoldOut: true,
    times: ['17:00'],
    showtimeBooking: [{ time: '17:00', kind: 'link', params: { url: 'https://kupbilecik.pl/imprezy/17/' } }],
  });
  const show20 = makeCandidate({
    source: ProviderId.KUPBILECIK,
    externalId: 'kup-20-20270118',
    title: 'Stand-up',
    startMs: warsawMidnightMs(day) + 20 * 3_600_000,
    link: 'https://kupbilecik.pl/imprezy/20/',
    price: 120,
    isSoldOut: false,
    times: ['20:00'],
    showtimeBooking: [{ time: '20:00', kind: 'link', params: { url: 'https://kupbilecik.pl/imprezy/20/' } }],
  });

  const [partial] = aggregateDayCandidates([show17, show20]);
  assert.equal(partial.externalId, 'kup-17-20270118');
  assert.equal(partial.isSoldOut, false);
  assert.deepEqual(partial.times, ['20:00']);
  assert.equal(partial.startMs, show20.startMs);
  assert.equal(partial.link, 'https://kupbilecik.pl/imprezy/20/');
  assert.equal(partial.price, 120);
  assert.deepEqual(partial.showtimeBooking, [{ time: '20:00', kind: 'link', params: { url: 'https://kupbilecik.pl/imprezy/20/' } }]);

  const [allSoldOut] = aggregateDayCandidates([show17, { ...show20, isSoldOut: true }]);
  assert.equal(allSoldOut.externalId, 'kup-17-20270118');
  assert.equal(allSoldOut.isSoldOut, true);
  assert.deepEqual(allSoldOut.times, ['17:00', '20:00']);
  assert.equal(allSoldOut.startMs, show17.startMs);
  assert.equal(allSoldOut.price, 80);
  assert.equal(allSoldOut.showtimeBooking?.length, 2);
});

test('AWIN_COLUMNS includes Eventim availability columns', () => {
  const cols = AWIN_COLUMNS.split(',');
  assert.ok(cols.includes('in_stock'));
  assert.ok(cols.includes('stock_status'));
  assert.ok(cols.includes('is_for_sale'));
  assert.ok(cols.includes('pre_order'));
});
