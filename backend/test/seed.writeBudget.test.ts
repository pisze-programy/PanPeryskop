import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { CONFIG } from '../src/config/index';
import type { VpsRejectInput } from '../src/api/vpsAdmin';
import { SIGNAL_PROMOTED } from '../src/seed/core/signals';
import { ProviderId, type SeedCandidate } from '../src/seed/core/types';
import { warsawMidnightMs } from '../src/seed/core/dates';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { VenueSession } from '../src/seed/venues/venueStore';
import {
  getLocalMeta,
  openLocalDb,
  recordReconcilePushCount,
  type LocalDbHandle,
} from '../src/seed/executors/vps/localDb';
import {
  parseMaxWriteUnitsArg,
  pushRejectsInBatches,
  runModeWithHandle,
  VPS_UPSERT_BATCH,
} from '../src/seed/executors/vps/seedJob';
import {
  createWriteBudget,
  D1_WRITE_WEIGHT,
  getReconcileWriteUnitsOnUtcDay,
  META_RECONCILE_WRITE_UNITS_TODAY,
  META_RECONCILE_WRITE_UNITS_UTC_DAY,
  recordReconcileWriteUnits,
  rejectChunkWriteUnits,
  signalChunkWriteUnits,
  upsertChunkWriteUnits,
  upsertWriteWeight,
} from '../src/seed/executors/vps/writeBudget';

interface LocalRawRowState {
  id: string;
  external_id: string;
  status: string;
  pushed_hash: string | null;
  signals_hash: string | null;
}

interface MockWorkerTrace {
  order: string[];
  upsertBatches: number[];
  rejectBatches: string[][];
  signalBatches: string[][];
  knownExternalIds: Set<string>;
}

function makeCandidate(day: string, externalId: string, title: string, extra: Partial<SeedCandidate> = {}): SeedCandidate {
  return {
    source: ProviderId.GOING,
    externalId,
    title,
    startMs: warsawMidnightMs(day) + 19 * 3_600_000,
    lat: 52.2297,
    lng: 21.0122,
    city: 'Warszawa',
    venue: `Klub ${externalId}`,
    address: 'ul. Testowa 1',
    link: `https://goingapp.pl/wydarzenie/${externalId}`,
    mediaUrl: `https://cdn.example.com/${externalId}.jpg`,
    thumbUrl: null,
    isSoldOut: false,
    tags: ['koncert'],
    meta: null,
    price: 50,
    rawRankScore: 0,
    rawSignalFlags: 0,
    providerFirstSeenMs: null,
    ...extra,
  };
}

function insertDisplacedRows(handle: LocalDbHandle, day: string, count: number): { rejects: VpsRejectInput[]; ids: string[] } {
  const nowMs = Date.now();
  const stmt = handle.sqlite.prepare(
    `INSERT INTO local_raw
      (id, day, batch_id, unit_id, provider, external_id, title, title_tokens, raw_venue, city,
       start_min, content_hash, status, reason, pushed_hash, signals_hash, pushed_at, created_at, updated_at)
     VALUES (?, ?, 'b-rej', 'u-rej', 'going', ?, ?, '["event"]', 'Klub', 'Warszawa',
             1140, 'ch', 'removed', 'removed upstream', ?, ?, ?, ?, ?)`,
  );
  const rejects: VpsRejectInput[] = [];
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const pad = String(i).padStart(3, '0');
    const id = `raw-rej-${pad}`;
    const externalId = `ext-rej-${pad}`;
    stmt.run(id, day, externalId, `Removed ${pad}`, `ph-${pad}`, `sh-${pad}`, nowMs - 10_000, nowMs, nowMs);
    ids.push(id);
    rejects.push({ externalId, reason: 'removed upstream' });
  }
  return { rejects, ids };
}

function insertDoneSignalRows(handle: LocalDbHandle, day: string, count: number): string[] {
  const nowMs = Date.now();
  const stmt = handle.sqlite.prepare(
    `INSERT INTO local_raw
      (id, day, batch_id, unit_id, provider, external_id, title, title_tokens, raw_venue, city,
       start_min, content_hash, status, pushed_hash, pushed_at, raw_rank_score, raw_signal_flags,
       sources_count, first_seen_at, signals_hash, created_at, updated_at)
     VALUES (?, ?, 'b-sig', 'u-sig', 'going', ?, ?, '["sig"]', 'Klub', 'Warszawa',
             1140, 'ch', 'done', ?, ?, 40, ?, 1, 5000, 'stale-hash', ?, ?)`,
  );
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const pad = String(i).padStart(3, '0');
    const id = `raw-sig-${pad}`;
    stmt.run(id, day, `ext-sig-${pad}`, `Signal ${pad}`, `ph-sig-${pad}`, nowMs - 10_000, SIGNAL_PROMOTED, nowMs, nowMs);
    ids.push(id);
  }
  return ids;
}

function readRawStates(handle: LocalDbHandle, prefix: string): LocalRawRowState[] {
  return handle.sqlite
    .prepare('SELECT id, external_id, status, pushed_hash, signals_hash FROM local_raw WHERE id LIKE ? ORDER BY id ASC')
    .all(`${prefix}%`) as unknown as LocalRawRowState[];
}

function recordMockPostUpsert(trace: MockWorkerTrace, posts: Array<{ externalId: string }>): Response {
  const updated = posts.filter((p) => trace.knownExternalIds.has(p.externalId)).length;
  const inserted = posts.length - updated;
  for (const p of posts) trace.knownExternalIds.add(p.externalId);
  trace.order.push('upsert');
  trace.upsertBatches.push(posts.length);
  return new Response(JSON.stringify({ ok: true, inserted, updated, rejected: 0 }), { status: 200 });
}

function handleMockUpsert(trace: MockWorkerTrace, init?: RequestInit): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as {
    posts?: Array<{ externalId: string }>;
    rejects?: Array<{ externalId: string }>;
  };
  const posts = body.posts ?? [];
  if (posts.length > 0) return recordMockPostUpsert(trace, posts);
  const rejects = body.rejects ?? [];
  trace.order.push('reject');
  trace.rejectBatches.push(rejects.map((r) => r.externalId));
  return new Response(JSON.stringify({ ok: true, inserted: 0, updated: 0, rejected: rejects.length }), { status: 200 });
}

function handleMockSignals(trace: MockWorkerTrace, init?: RequestInit): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as { items?: Array<{ externalId: string }> };
  const items = body.items ?? [];
  trace.order.push('signal');
  trace.signalBatches.push(items.map((item) => item.externalId));
  return new Response(JSON.stringify({ ok: true, updated: items.length, unchanged: 0, rowsWritten: items.length }), {
    status: 200,
  });
}

function createTraceFetch(trace: MockWorkerTrace): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/upsert')) return handleMockUpsert(trace, init);
    if (url.endsWith('/admin/seed/posts/signals')) return handleMockSignals(trace, init);
    if (url.endsWith('/admin/seed/report')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
}

function captureConsoleLogs(): { lines: string[]; restore: () => void } {
  const lines: string[] = [];
  const prevLog = console.log;
  console.log = (...args: unknown[]) => {
    lines.push(args.map((arg) => String(arg)).join(' '));
  };
  return {
    lines,
    restore: () => {
      console.log = prevLog;
    },
  };
}

test('exposes verified D1 write weights, default 60000 cap, and CLI parser', () => {
  assert.deepEqual(D1_WRITE_WEIGHT, { insert: 7, update: 11, reject: 5, signal: 1 });
  assert.equal(CONFIG.seed.defaultMaxWriteUnits, 60_000);
  assert.equal(CONFIG.seed.defaultMaxPush, 8000);
  assert.equal(parseMaxWriteUnitsArg([]), 60_000);
  assert.equal(parseMaxWriteUnitsArg(['--max-write-units=12000']), 12_000);
  assert.throws(() => parseMaxWriteUnitsArg(['--max-write-units=0']));
  assert.throws(() => parseMaxWriteUnitsArg(['--max-write-units=-10']));
  assert.throws(() => parseMaxWriteUnitsArg(['--max-write-units=12.5']));
  assert.throws(() => parseMaxWriteUnitsArg(['--max-write-units=bad']));
});

test('upsertWriteWeight charges 7 for never-pushed rows and 11 for existing or unknown rows', () => {
  assert.equal(upsertWriteWeight({ post_id: null, pushed_hash: null, pushed_at: null }), 7);
  assert.equal(upsertWriteWeight({ post_id: 'p-1', pushed_hash: null, pushed_at: null }), 11);
  assert.equal(upsertWriteWeight({ post_id: null, pushed_hash: 'h-1', pushed_at: null }), 11);
  assert.equal(upsertWriteWeight({ post_id: null, pushed_hash: null, pushed_at: 1_700_000_000_000 }), 11);
  assert.equal(upsertWriteWeight(undefined), 11);
  assert.equal(upsertWriteWeight(null), 11);
  assert.equal(upsertWriteWeight({}), 11);
  assert.equal(upsertWriteWeight({ post_id: null }), 11);
  assert.equal(upsertWriteWeight({ pushed_hash: null }), 11);
});

test('writeBudget enforces 60000 cap across 5000 updates plus rejects or signals', () => {
  const rejectPath = createWriteBudget(60_000);
  assert.equal(rejectPath.consumeUpdate(5_000), true);
  assert.equal(rejectPath.usedUnits, 55_000);
  assert.equal(rejectPath.remainingUnits, 5_000);
  assert.equal(rejectPath.remainingFor(D1_WRITE_WEIGHT.reject), 1_000);
  assert.equal(rejectPath.remainingFor(D1_WRITE_WEIGHT.signal), 5_000);
  assert.equal(rejectPath.remainingFor(D1_WRITE_WEIGHT.insert), 714);
  assert.equal(rejectPath.remainingFor(D1_WRITE_WEIGHT.update), 454);
  assert.equal(rejectPath.consumeReject(1_001), false);
  assert.equal(rejectPath.usedUnits, 55_000);
  assert.equal(rejectPath.consumeReject(1_000), true);
  assert.equal(rejectPath.usedUnits, 60_000);
  assert.equal(rejectPath.remainingUnits, 0);
  assert.equal(rejectPath.consumeSignal(1), false);

  const signalPath = createWriteBudget(60_000);
  assert.equal(signalPath.consumeUpdate(5_000), true);
  const allSignals = Array.from({ length: 8_000 }, (_, i) => i);
  const sliced = signalPath.sliceFor(allSignals, D1_WRITE_WEIGHT.signal);
  assert.equal(sliced.allowed.length, 5_000);
  assert.equal(sliced.deferred.length, 3_000);
  assert.equal(signalPath.consumeSignal(sliced.allowed.length), true);
  assert.equal(signalPath.usedUnits, 60_000);
  assert.equal(signalPath.remainingUnits, 0);
});

test('writeBudget handles mixed operations, zero remaining, over-limit, and chunk unit helpers', () => {
  const mixed = createWriteBudget(60_000);
  assert.equal(mixed.consumeInsert(2_000), true);
  assert.equal(mixed.consumeUpdate(3_000), true);
  assert.equal(mixed.consumeReject(1_500), true);
  assert.equal(mixed.consumeSignal(5_500), true);
  assert.equal(mixed.usedUnits, 60_000);
  assert.equal(mixed.consumeInsert(), false);
  assert.equal(mixed.consumeUpdate(), false);
  assert.equal(mixed.consumeReject(), false);
  assert.equal(mixed.consumeSignal(), false);
  assert.equal(mixed.consume(7, 0), true);
  assert.equal(mixed.consume(7, -1), false);
  assert.equal(mixed.consume(7, 1.5), false);
  assert.equal(mixed.consume(0, 1), false);
  assert.equal(mixed.remainingFor(0), 0);
  assert.equal(mixed.remainingFor(-5), 0);
  assert.equal(mixed.canConsume(0), true);
  assert.equal(mixed.canConsume(-1), false);
  assert.equal(mixed.canConsume(1), false);

  const zero = createWriteBudget(0);
  assert.equal(zero.remainingUnits, 0);
  assert.equal(zero.remainingFor(1), 0);
  assert.equal(zero.sliceFor([1, 2, 3], 1).allowed.length, 0);

  const over = createWriteBudget(100, 120);
  assert.equal(over.remainingUnits, 0);
  assert.equal(over.canConsume(0), true);
  assert.equal(over.canConsume(1), false);
  over.recordActual(15);
  assert.equal(over.usedUnits, 135);

  assert.equal(upsertChunkWriteUnits([7, 7], { inserted: 1, updated: 1 }), 18);
  assert.equal(upsertChunkWriteUnits([7, 11], {}), 18);
  assert.equal(rejectChunkWriteUnits(10, { rejected: 4 }), 20);
  assert.equal(rejectChunkWriteUnits(10, {}), 50);
  assert.equal(signalChunkWriteUnits(10, { updated: 6, rowsWritten: 0 }), 6);
  assert.equal(signalChunkWriteUnits(10, { updated: 6, rowsWritten: 8 }), 8);
  assert.equal(signalChunkWriteUnits(10, { updated: 0, rowsWritten: 0 }), 0);
  assert.equal(signalChunkWriteUnits(10, {}), 10);
});

test('daily write-unit persistence resets across UTC days and falls back conservatively to pushedToday * 11', () => {
  const handle = openLocalDb(':memory:');
  try {
    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-07'), 0);
    recordReconcilePushCount(handle, '2026-12-07', 100, 8000);
    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-07'), 1_100);

    assert.equal(recordReconcileWriteUnits(handle, '2026-12-07', 50), 1_150);
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_WRITE_UNITS_UTC_DAY), '2026-12-07');
    assert.equal(getLocalMeta(handle.sqlite, META_RECONCILE_WRITE_UNITS_TODAY), '1150');
    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-07'), 1_150);

    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-08'), 0);
    assert.equal(recordReconcileWriteUnits(handle, '2026-12-08', 0), 0);
    recordReconcilePushCount(handle, '2026-12-08', 25, 8000);
    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-08'), 0);
  } finally {
    handle.close();
  }
});

test('runModeWithHandle prioritizes upserts then rejects then signals, logs summary, and defers excess cleanly', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-wb-prio-'));
  const prevFetch = globalThis.fetch;
  const trace: MockWorkerTrace = {
    order: [],
    upsertBatches: [],
    rejectBatches: [],
    signalBatches: [],
    knownExternalIds: new Set(['ext-upd-1']),
  };
  globalThis.fetch = createTraceFetch(trace);
  const logs = captureConsoleLogs();

  try {
    const day = '2026-12-08';
    const venueSession = new VenueSession(handle.d1);
    await writeRawRows(
      handle.d1,
      {
        day,
        batchId: 'b1',
        unitId: 'u1',
        provider: ProviderId.GOING,
        candidates: [
          makeCandidate(day, 'ext-ins-1', 'Alpha Show'),
          makeCandidate(day, 'ext-ins-2', 'Beta Show'),
          makeCandidate(day, 'ext-upd-1', 'Gamma Show Updated'),
        ],
      },
      50,
      venueSession,
    );
    handle.sqlite
      .prepare("UPDATE local_raw SET pushed_hash = 'old-hash', pushed_at = 1700000000000 WHERE external_id = 'ext-upd-1'")
      .run();
    insertDisplacedRows(handle, day, 3);
    insertDoneSignalRows(handle, day, 5);

    const baseOpts = {
      mode: 'reconcile' as const,
      env: {},
      base: 'http://worker.local',
      token: 'tok',
      adminSecret: '',
      stateDir,
      force: true,
      today: day,
      providerFilter: null,
      maxPush: 100,
      maxWriteUnits: 37,
    };

    await runModeWithHandle(handle, { ...baseOpts, utcDay: '2026-12-07' });
    assert.deepEqual(trace.order, ['upsert', 'reject', 'signal']);
    assert.deepEqual(trace.upsertBatches, [3]);
    assert.equal(trace.rejectBatches.flat().length, 2);
    assert.equal(trace.signalBatches.flat().length, 2);
    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-07'), 37);

    const summary = logs.lines.find((line) => line.includes('reconcile done:')) ?? '';
    assert.match(summary, /writeUnits=37\/37/);
    assert.match(summary, /deferredRejects=1/);
    assert.match(summary, /deferredSignals=3/);

    const rejectsAfterDay1 = readRawStates(handle, 'raw-rej-');
    assert.equal(rejectsAfterDay1.filter((r) => r.pushed_hash === null).length, 2);
    assert.equal(rejectsAfterDay1.filter((r) => r.pushed_hash !== null).length, 1);

    const signalsAfterDay1 = readRawStates(handle, 'raw-sig-');
    assert.equal(signalsAfterDay1.filter((r) => r.signals_hash !== 'stale-hash').length, 2);
    assert.equal(signalsAfterDay1.filter((r) => r.signals_hash === 'stale-hash').length, 3);

    trace.order.length = 0;
    await runModeWithHandle(handle, { ...baseOpts, utcDay: '2026-12-07' });
    assert.deepEqual(trace.order, []);

    await runModeWithHandle(handle, { ...baseOpts, utcDay: '2026-12-08' });
    assert.deepEqual(trace.order, ['reject', 'signal']);
    assert.equal(trace.rejectBatches.flat().length, 3);
    assert.equal(trace.signalBatches.flat().length, 5);
    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-08'), 8);
    assert.equal(readRawStates(handle, 'raw-rej-').every((r) => r.pushed_hash === null), true);
    assert.equal(readRawStates(handle, 'raw-sig-').every((r) => r.signals_hash !== 'stale-hash'), true);
  } finally {
    logs.restore();
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('runModeWithHandle switches to conservative update weight when server reports unexpected updates', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-wb-unexpected-'));
  const prevFetch = globalThis.fetch;
  const knownExternalIds = new Set(Array.from({ length: 50 }, (_, i) => `ext-cold-${String(i).padStart(2, '0')}`));
  const trace: MockWorkerTrace = {
    order: [],
    upsertBatches: [],
    rejectBatches: [],
    signalBatches: [],
    knownExternalIds,
  };
  globalThis.fetch = createTraceFetch(trace);

  try {
    const day = '2026-12-09';
    const venueSession = new VenueSession(handle.d1);
    const candidates = Array.from({ length: 50 }, (_, i) => {
      const id = `ext-cold-${String(i).padStart(2, '0')}`;
      return makeCandidate(day, id, `Koncert Unikat${i} Miasto${i}`, {
        lat: 50.0 + i * 0.05,
        lng: 18.0 + i * 0.05,
      });
    });
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates }, 50, venueSession);

    await runModeWithHandle(handle, {
      mode: 'reconcile',
      env: {},
      base: 'http://worker.local',
      token: 'tok',
      adminSecret: '',
      stateDir,
      force: true,
      today: day,
      providerFilter: null,
      maxPush: 500,
      maxWriteUnits: 450,
      utcDay: '2026-12-09',
    });

    assert.deepEqual(trace.upsertBatches, [35, 5]);
    assert.equal(getReconcileWriteUnitsOnUtcDay(handle, '2026-12-09'), 440);
    const remaining = handle.sqlite
      .prepare("SELECT COUNT(*) AS n FROM local_raw WHERE status = 'winner'")
      .get() as { n: number };
    assert.equal(remaining.n, 10);
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('pushRejectsInBatches clears local_raw per committed chunk and preserves uncommitted chunks on failure', async () => {
  const handle = openLocalDb(':memory:');
  const prevFetch = globalThis.fetch;
  const sentChunks: string[][] = [];
  const chargedUnits: number[] = [];
  let attempt = 0;

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    attempt += 1;
    const body = JSON.parse(String(init?.body ?? '{}')) as { rejects?: Array<{ externalId: string }> };
    const ids = (body.rejects ?? []).map((r) => r.externalId);
    sentChunks.push(ids);
    if (attempt === 2) return new Response('transient 503', { status: 503 });
    return new Response(JSON.stringify({ ok: true, inserted: 0, updated: 0, rejected: ids.length }), { status: 200 });
  }) as typeof fetch;

  try {
    assert.equal(VPS_UPSERT_BATCH, 35);
    const { rejects, ids } = insertDisplacedRows(handle, '2026-12-10', 80);

    await assert.rejects(() =>
      pushRejectsInBatches(handle, 'http://worker.local', 'tok', rejects, ids.slice(0, 79)),
    );

    await assert.rejects(
      () =>
        pushRejectsInBatches(handle, 'http://worker.local', 'tok', rejects, ids, (units) => {
          chargedUnits.push(units);
        }),
      /posts\/upsert -> 503/,
    );

    assert.deepEqual(chargedUnits, [35 * 5]);
    const statesAfterFailure = readRawStates(handle, 'raw-rej-');
    const cleared = statesAfterFailure.slice(0, 35);
    const untouched = statesAfterFailure.slice(35);
    assert.equal(cleared.every((row) => row.pushed_hash === null && row.signals_hash === null), true);
    assert.equal(untouched.every((row) => row.pushed_hash !== null && row.signals_hash !== null), true);

    sentChunks.length = 0;
    const retryRows = handle.sqlite
      .prepare("SELECT id, external_id, reason FROM local_raw WHERE pushed_hash IS NOT NULL ORDER BY id ASC")
      .all() as Array<{ id: string; external_id: string; reason: string }>;
    assert.equal(retryRows.length, 45);
    const rejectedOnRetry = await pushRejectsInBatches(
      handle,
      'http://worker.local',
      'tok',
      retryRows.map((row) => ({ externalId: row.external_id, reason: row.reason })),
      retryRows.map((row) => row.id),
      (units) => chargedUnits.push(units),
    );
    assert.equal(rejectedOnRetry, 45);
    assert.deepEqual(
      sentChunks.map((chunk) => chunk.length),
      [35, 10],
    );
    assert.equal(sentChunks.flat().includes('ext-rej-000'), false);
    assert.deepEqual(chargedUnits, [175, 175, 50]);
    assert.equal(readRawStates(handle, 'raw-rej-').every((row) => row.pushed_hash === null), true);
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
  }
});
