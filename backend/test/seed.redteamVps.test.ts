import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { promisify } from 'node:util';
import { vpsAdminRoutes } from '../src/api/vpsAdmin';
import { warsawMidnightMs } from '../src/seed/core/dates';
import { SourceShapeError } from '../src/seed/core/fetchOnce';
import { ProviderId, type SeedCandidate } from '../src/seed/core/types';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { scanKupEvents } from '../src/seed/providers/kupbilecik';
import { reconcileDay } from '../src/seed/reconcile';
import { VenueSession } from '../src/seed/venues/venueStore';
import {
  getLocalMeta,
  markLocalRawPushed,
  openLocalDb,
  recordReconcilePushCount,
  setLocalMeta,
} from '../src/seed/executors/vps/localDb';
import { assertDirectNoProxy, findActiveProxyConfig, PROXY_ENV_KEYS } from '../src/seed/executors/vps/proxyGuard';
import {
  reconcileDayAndPreparePushes,
  runModeWithHandle,
  shouldAdvanceCadenceDay,
} from '../src/seed/executors/vps/seedJob';

const execFileAsync = promisify(execFile);
const REPO_ROOT = join(import.meta.dirname, '..', '..');
const VPS_SCRIPTS_DIR = join(REPO_ROOT, 'admin', 'vps');
const BACKEND_DIST_DIR = join(REPO_ROOT, 'backend', 'dist');
const BACKEND_VPS_DIR = join(REPO_ROOT, 'backend', 'src', 'seed', 'executors', 'vps');
const TSX_BIN = join(REPO_ROOT, 'backend', 'node_modules', '.bin', 'tsx');

function makeByteStream(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(bytes);
      ctrl.close();
    },
  });
}

function makeKupRawEvent(id: number, day: string): string {
  return JSON.stringify({
    Id: id,
    Name: `Koncert ${id}`,
    Date: `${day} 19:00:00`,
    City: 'Warszawa',
    Category: { Type: 'muzyka', SubCategory: { Type: '' } },
    Images: { Image: `https://img.kupbilecik.pl/${id}.jpg` },
    TicketsInfo: { Price: 120 },
    Object: { Name: 'Klub Stodoła', Address: 'ul. Batorego 10', Location: { Lat: '52.21', Long: '21.00' } },
    Link: `https://www.kupbilecik.pl/imprezy/${id}/`,
  });
}

function applyAllMigrations(sqlite: DatabaseSync): void {
  const dir = join(REPO_ROOT, 'backend', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

function execSyncBatch(stmts: D1PreparedStatement[]): unknown[] {
  return stmts.map((stmt) => (stmt as unknown as { _execSync: () => unknown })._execSync());
}

function createSqliteD1(sqlite: DatabaseSync): D1Database {
  const wrap = (ps: ReturnType<DatabaseSync['prepare']>, isSelect: boolean, args: unknown[]) => {
    const binds = args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    return {
      _execSync: () => {
        if (isSelect) {
          const rows = ps.all(...binds) as Record<string, unknown>[];
          return { success: true, meta: {}, results: rows.map((r) => ({ ...r })) };
        }
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
      },
      run: async () => {
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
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
  return {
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
    async exec(sql: string) {
      sqlite.exec(sql);
    },
  } as unknown as D1Database;
}

function createWorkerFixture(): { sqlite: DatabaseSync; env: Env } {
  const sqlite = new DatabaseSync(':memory:');
  applyAllMigrations(sqlite);
  sqlite
    .prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('seed-u', 'panperyskop-seed', 'tok', 'user', 1)")
    .run();
  const env = {
    DB: createSqliteD1(sqlite),
    ADMIN_SECRET: 'admin-secret',
    SEED_VPS_TOKEN: 'vps-seed-token',
  } as unknown as Env;
  return { sqlite, env };
}

function makeCandidate(overrides: Partial<SeedCandidate> = {}): SeedCandidate {
  const day = '2026-12-10';
  return {
    source: ProviderId.EBILET,
    externalId: 'ebilet-default',
    title: 'Koncert Testowy',
    startMs: warsawMidnightMs(day) + 20 * 3_600_000,
    lat: 52.4064,
    lng: 16.9252,
    city: 'Poznań',
    venue: 'Klub Tama',
    link: 'https://ebilet.pl/event/default',
    mediaUrl: 'https://cdn.example.com/default.jpg',
    thumbUrl: null,
    price: 100,
    tags: ['muzyka'],
    times: ['20:00'],
    ...overrides,
  };
}

interface MockWorkerState {
  remoteLastSeedDay: string | null;
  reports: Array<{ markCadenceDay?: string; providersDone?: number }>;
  upserts: number;
}

function handleMockReport(state: MockWorkerState, init?: RequestInit): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as { markCadenceDay?: string; providersDone?: number };
  state.reports.push(body);
  if (body.markCadenceDay) state.remoteLastSeedDay = body.markCadenceDay;
  return new Response(JSON.stringify({ ok: true }), { status: 200 });
}

function createCadenceWorkerFetch(state: MockWorkerState): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/admin/seed/cadence')) {
      return new Response(JSON.stringify({ lastSeedDay: state.remoteLastSeedDay }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/upsert')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { posts?: unknown[]; rejects?: unknown[] };
      const count = body.posts?.length ?? 0;
      state.upserts += count;
      return new Response(JSON.stringify({ ok: true, inserted: count, updated: 0, rejected: body.rejects?.length ?? 0 }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/report')) return handleMockReport(state, init);
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
}

function writeFlockShim(dir: string): string {
  const binDir = join(dir, 'bin');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(join(binDir, 'flock'), '#!/bin/sh\nshift\nexec "$@"\n', { mode: 0o755 });
  return binDir;
}

function buildProxyProbeScript(): string {
  return [
    'import net from "node:net";',
    'import tls from "node:tls";',
    'const directHosts = [];',
    'const origNet = net.Socket.prototype.connect;',
    'net.Socket.prototype.connect = function (...args) {',
    '  const raw = args[0];',
    '  const opts = typeof raw === "object" && raw !== null ? (Array.isArray(raw) ? raw[0] : raw) : {};',
    '  const host = opts.host || opts.hostname || opts.servername;',
    '  if (host && host !== "127.0.0.1" && host !== "localhost") {',
    '    directHosts.push(host);',
    '    queueMicrotask(() => this.destroy(new Error("blocked-direct")));',
    '    return this;',
    '  }',
    '  return origNet.apply(this, args);',
    '};',
    'const origTls = tls.connect;',
    'tls.connect = function (...args) {',
    '  const opts = typeof args[0] === "object" && args[0] !== null ? args[0] : {};',
    '  const host = opts.host || opts.servername;',
    '  if (host && host !== "127.0.0.1" && host !== "localhost") {',
    '    directHosts.push(host);',
    '    const s = new net.Socket();',
    '    queueMicrotask(() => s.destroy(new Error("blocked-direct-tls")));',
    '    return s;',
    '  }',
    '  return origTls.apply(this, args);',
    '};',
    'const targets = [',
    '  "https://api.panperyskop.app/admin/seed/cadence",',
    '  "https://testappid-dsn.algolia.net/1/indexes/*/queries",',
    '  "https://testappid-1.algolianet.com/1/indexes/*/queries",',
    '  "https://goingapp.eu/api/places/klub-tama",',
    '];',
    'for (const url of targets) {',
    '  try { await fetch(url, { signal: AbortSignal.timeout(1500) }); } catch {}',
    '}',
    'console.log(JSON.stringify({',
    '  directHosts,',
    '  HTTPS_PROXY: process.env.HTTPS_PROXY ?? null,',
    '  NO_PROXY: process.env.NO_PROXY ?? null,',
    '  NODE_USE_ENV_PROXY: process.env.NODE_USE_ENV_PROXY ?? null,',
    '  https_proxy: process.env.https_proxy ?? null,',
    '  http_proxy: process.env.http_proxy ?? null,',
    '  HTTP_PROXY: process.env.HTTP_PROXY ?? null,',
    '  ALL_PROXY: process.env.ALL_PROXY ?? null,',
    '  all_proxy: process.env.all_proxy ?? null,',
    '  no_proxy: process.env.no_proxy ?? null,',
    '}));',
  ].join('\n');
}

async function runProxyConnectCapture(
  proxyHits: string[],
  port: number,
  tmpDir: string,
  binDir: string,
): Promise<Record<string, unknown>> {
  const envFile = join(tmpDir, 'vps.env');
  const probeFile = join(tmpDir, 'probe.mjs');
  writeFileSync(envFile, `WEBSHARE_URL=http://127.0.0.1:${port}\n`);
  writeFileSync(probeFile, buildProxyProbeScript());
  const { stdout } = await execFileAsync('/bin/sh', [join(VPS_SCRIPTS_DIR, 'with-proxy.sh'), probeFile], {
    env: {
      PATH: `${binDir}:${process.env.PATH ?? ''}`,
      ENV_FILE: envFile,
      LOCK_FILE: join(tmpDir, 'lock'),
      VPS_STATE_DIR: join(tmpDir, 'state'),
      IGNORE_MEM_CHECK: '1',
      no_proxy: 'localhost,127.0.0.1',
      https_proxy: 'http://evil.invalid:9999',
      http_proxy: 'http://evil.invalid:9999',
      HTTP_PROXY: 'http://evil.invalid:9999',
      ALL_PROXY: 'http://evil.invalid:9999',
      all_proxy: 'http://evil.invalid:9999',
    },
  });
  return { parsed: JSON.parse(stdout.trim()) as Record<string, unknown>, proxyHits };
}

async function startConnectProxy(): Promise<{ port: number; hits: string[]; close: () => Promise<void> }> {
  const hits: string[] = [];
  const server = createServer((_req, res) => res.end('ok'));
  server.on('connect', (req, sock) => {
    hits.push(req.url ?? '');
    sock.write('HTTP/1.1 502 Bad Gateway\r\n\r\n');
    sock.destroy();
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
  const close = () => new Promise<void>((resolve) => server.close(() => resolve()));
  return { port, hits, close };
}

async function runShellEnvCheck(
  shellBin: string,
  scriptName: string,
  cwd: string,
  binDir: string,
): Promise<{ ok: string | null }> {
  const { stdout } = await execFileAsync(
    shellBin,
    [
      join(VPS_SCRIPTS_DIR, scriptName),
      process.execPath,
      '-e',
      'console.log(JSON.stringify({ ok: process.env.PP_REL_TEST ?? null }))',
    ],
    {
      cwd,
      env: {
        PATH: `${binDir}:${process.env.PATH ?? ''}`,
        ENV_FILE: '.env',
        LOCK_FILE: join(cwd, 'lock'),
        VPS_STATE_DIR: join(cwd, 'state'),
        IGNORE_MEM_CHECK: '1',
      },
    },
  );
  return JSON.parse(stdout.trim()) as { ok: string | null };
}

function assertBundleRejectsProxyEnv(
  cmd: string,
  args: string[],
  extraEnv: Record<string, string>,
): void {
  let failed = false;
  let stderr = '';
  try {
    execFileSync(cmd, args, {
      env: { PATH: process.env.PATH ?? '', ...extraEnv },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    failed = true;
    const execErr = err as { stderr?: string };
    stderr = execErr.stderr ?? '';
  }
  assert.equal(failed, true, `expected ${args.join(' ')} to fail with ${JSON.stringify(extraEnv)}`);
  assert.match(stderr, /proxy env .*must not be set/);
}

test('Bug #1: 0-provider reconcile does not advance last_seed_day (capped or uncapped)', async () => {
  assert.equal(shouldAdvanceCadenceDay('2026-12-07', { day: '2026-12-07', providersDone: 0 }, '2026-12-07'), false);
  assert.equal(shouldAdvanceCadenceDay('2026-12-07', { day: '2026-12-06', providersDone: 2 }, '2026-12-07'), false);
  assert.equal(shouldAdvanceCadenceDay(undefined, { day: '2026-12-07', providersDone: 2 }, '2026-12-07'), false);
  assert.equal(shouldAdvanceCadenceDay('2026-12-07', { day: '2026-12-07', providersDone: 1 }, '2026-12-07'), true);

  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-rt-cadence-'));
  const prevFetch = globalThis.fetch;
  const worker: MockWorkerState = { remoteLastSeedDay: '2026-12-04', reports: [], upserts: 0 };
  globalThis.fetch = createCadenceWorkerFetch(worker);

  try {
    setLocalMeta(handle.sqlite, 'last_seed_day', '2026-12-04');
    recordReconcilePushCount(handle, '2026-12-06', 4000, 4000);

    const baseOpts = {
      mode: 'reconcile' as const,
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: 'adm-sec',
      stateDir,
      force: false,
      today: '2026-12-07',
      providerFilter: null,
      maxPush: 4000,
    };

    await runModeWithHandle(handle, { ...baseOpts, utcDay: '2026-12-06' });
    assert.equal(worker.reports.length, 0);
    assert.equal(worker.remoteLastSeedDay, '2026-12-04');
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-12-04');

    await runModeWithHandle(handle, { ...baseOpts, utcDay: '2026-12-07' });
    assert.equal(worker.reports.length, 1);
    assert.equal(worker.reports[0]?.markCadenceDay, undefined);
    assert.equal(worker.remoteLastSeedDay, '2026-12-04');
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-12-04');

    setLocalMeta(
      handle.sqlite,
      'seed_run:2026-12-07',
      JSON.stringify({
        batchId: 'b-fetched',
        day: '2026-12-07',
        runType: 'cron',
        providersTotal: 12,
        providersDone: 12,
        scopesTotal: 12,
        scopesDone: 12,
        errors: [],
      }),
    );

    recordReconcilePushCount(handle, '2026-12-07', 4000, 4000);
    await runModeWithHandle(handle, { ...baseOpts, utcDay: '2026-12-07' });
    assert.equal(worker.reports.length, 2);
    assert.equal(worker.reports[1]?.markCadenceDay, '2026-12-07');
    assert.equal(worker.remoteLastSeedDay, '2026-12-07');
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-12-07');

    setLocalMeta(
      handle.sqlite,
      'seed_run:2026-12-10',
      JSON.stringify({
        batchId: 'b-uncapped',
        day: '2026-12-10',
        runType: 'cron',
        providersTotal: 12,
        providersDone: 12,
        scopesTotal: 12,
        scopesDone: 12,
        errors: [],
      }),
    );
    await runModeWithHandle(handle, { ...baseOpts, today: '2026-12-10', utcDay: '2026-12-10' });
    assert.equal(worker.reports.length, 3);
    assert.equal(worker.reports[2]?.markCadenceDay, '2026-12-10');
    assert.equal(worker.remoteLastSeedDay, '2026-12-10');
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-12-10');
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('Bug #2: capped unpushed winner merges with late higher-priority row and pushes 0 D1 duplicates', async () => {
  const handle = openLocalDb(':memory:');
  const { sqlite: workerDb, env: workerEnv } = createWorkerFixture();
  try {
    const day = '2026-12-10';
    const venueSession = new VenueSession(handle.d1);
    const fillerSpecs: Array<[string, string]> = [
      ['Jazz Quartet Live', 'Blue Note Poznań'],
      ['Opera Carmen Gala', 'Teatr Wielki'],
      ['Standup Comedy Night', 'Scena na Piętrze'],
      ['Techno Warehouse Rave', 'Projekt Lab'],
      ['Indie Rock Showcase', 'CK Zamek'],
    ];
    const fillers = fillerSpecs.map(([title, venue], i) =>
      makeCandidate({
        source: ProviderId.EBILET,
        externalId: `ebilet-fill-${i}`,
        title,
        venue,
        price: 80 + i,
      }),
    );
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u1', provider: ProviderId.EBILET, candidates: fillers }, 50, venueSession);
    handle.sqlite.prepare("UPDATE local_raw SET id = '00000000000000000000000' || substr(external_id, -1) WHERE external_id LIKE 'ebilet-fill-%'").run();

    const ebiletTaco = makeCandidate({
      source: ProviderId.EBILET,
      externalId: 'ebilet-dup-999',
      title: 'Taco Hemingway Wielki Koncert Jesienny',
      venue: 'Klub Tama',
      price: 100,
    });
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u2', provider: ProviderId.EBILET, candidates: [ebiletTaco] }, 50, venueSession);
    handle.sqlite.prepare("UPDATE local_raw SET id = 'zzzzzzzzzzzzzzzzzzzzzzzz' WHERE external_id = 'ebilet-dup-999'").run();

    const pass1 = await reconcileDayAndPreparePushes(handle, {}, day, 'b1', [], venueSession, { maxPushes: 5 });
    assert.equal(pass1.pushes.length, 5);
    assert.equal(pass1.capped, true);

    const upsert1 = await vpsAdminRoutes.request(
      '/seed/posts/upsert',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer vps-seed-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ posts: pass1.pushes.map((p) => p.post), rejects: pass1.rejects }),
      },
      workerEnv,
    );
    assert.equal(upsert1.status, 200);
    markLocalRawPushed(handle.sqlite, pass1.pushes.map((p) => ({ id: p.rawId, pushedHash: p.hash })));

    const stranded = handle.sqlite
      .prepare("SELECT status, pushed_hash FROM local_raw WHERE external_id = 'ebilet-dup-999'")
      .get() as { status: string; pushed_hash: string | null };
    assert.equal(stranded.status, 'winner');
    assert.equal(stranded.pushed_hash, null);

    const goingTaco = makeCandidate({
      source: ProviderId.GOING,
      externalId: 'going-dup-999',
      title: 'Taco Hemingway Wielki Koncert Jesienny',
      venue: 'Klub Tama',
      price: 120,
      link: 'https://goingapp.pl/wydarzenie/taco-999',
    });
    await writeRawRows(handle.d1, { day, batchId: 'b2', unitId: 'u3', provider: ProviderId.GOING, candidates: [goingTaco] }, 50, venueSession);

    const pass2 = await reconcileDayAndPreparePushes(handle, {}, day, 'b2', [], venueSession, { maxPushes: 10 });
    assert.equal(pass2.pushes.length, 1);
    assert.equal(pass2.pushes[0].post.externalId, 'going-dup-999');
    assert.equal(pass2.pushes[0].post.price, 100);

    const demoted = handle.sqlite
      .prepare("SELECT status, winner_raw_id FROM local_raw WHERE external_id = 'ebilet-dup-999'")
      .get() as { status: string; winner_raw_id: string | null };
    assert.equal(demoted.status, 'duplicate');
    assert.ok(demoted.winner_raw_id);

    const upsert2 = await vpsAdminRoutes.request(
      '/seed/posts/upsert',
      {
        method: 'POST',
        headers: { Authorization: 'Bearer vps-seed-token', 'Content-Type': 'application/json' },
        body: JSON.stringify({ posts: pass2.pushes.map((p) => p.post), rejects: pass2.rejects }),
      },
      workerEnv,
    );
    assert.equal(upsert2.status, 200);

    const tacoRows = workerDb
      .prepare("SELECT external_id, status, price_pln FROM posts WHERE description LIKE 'Taco Hemingway%' ORDER BY external_id")
      .all() as Array<{ external_id: string; status: string; price_pln: number | null }>;
    assert.deepEqual(
      tacoRows.map((r) => ({ external_id: r.external_id, status: r.status, price_pln: r.price_pln })),
      [{ external_id: 'going-dup-999', status: 'approved', price_pln: 100 }],
    );

    const day2 = '2026-12-11';
    const goingSolo = makeCandidate({
      source: ProviderId.GOING,
      externalId: 'going-rev-1',
      title: 'Dawid Podsiadło Arena',
      venue: 'MTP Poznań',
      startMs: warsawMidnightMs(day2) + 20 * 3_600_000,
      price: 140,
    });
    await writeRawRows(handle.d1, { day: day2, batchId: 'b3', unitId: 'u4', provider: ProviderId.GOING, candidates: [goingSolo] }, 50, venueSession);
    const firstSummary = await reconcileDay(handle.d1, day2, 'b3');
    assert.equal(firstSummary.winners, 1);
    const repeatSummary = await reconcileDay(handle.d1, day2, 'b3');
    assert.deepEqual(repeatSummary, { day: day2, winners: 0, duplicates: 0, failures: 0, rejectedPosts: 0 });

    const lateEbilet = makeCandidate({
      source: ProviderId.EBILET,
      externalId: 'ebilet-rev-1',
      title: 'Dawid Podsiadło Arena',
      venue: 'MTP Poznań',
      startMs: warsawMidnightMs(day2) + 20 * 3_600_000,
      price: 95,
    });
    await writeRawRows(handle.d1, { day: day2, batchId: 'b4', unitId: 'u5', provider: ProviderId.EBILET, candidates: [lateEbilet] }, 50, venueSession);
    const revPass = await reconcileDayAndPreparePushes(handle, {}, day2, 'b4', [], venueSession, { maxPushes: 10 });
    assert.equal(revPass.pushes.length, 1);
    assert.equal(revPass.pushes[0].post.externalId, 'going-rev-1');
    assert.equal(revPass.pushes[0].post.price, 95);
  } finally {
    workerDb.close();
    handle.close();
  }
});

test('Bug #3: truncated HTTP 200 KupBilecik throws SourceShapeError and marks 0 missed/removed', async () => {
  const day = '2026-12-15';
  const ev1 = makeKupRawEvent(101, day);
  const phpTruncated = `{"Status":"OK","events":[${ev1},<br /><b>Fatal error</b>: Allowed memory size exhausted in [/var/www/api.php] on line 42`;
  const eofTruncated = `{"Status":"OK","events":[${ev1}`;
  const midObjTruncated = `{"Status":"OK","events":[${ev1},{"Id":102,"Name":"Cut off`;
  const trailingMeta = `{"Status":"OK","events":[${ev1}],"extra":[{"Id":999,"Name":"Ignore"}]}`;

  await assert.rejects(
    () => scanKupEvents(makeByteStream(phpTruncated), 365, { startDay: '2026-12-01' }),
    (err: unknown) => err instanceof SourceShapeError && /truncated events array/.test(err.message),
  );
  await assert.rejects(
    () => scanKupEvents(makeByteStream(eofTruncated), 365, { startDay: '2026-12-01' }),
    (err: unknown) => err instanceof SourceShapeError && /truncated events array/.test(err.message),
  );
  await assert.rejects(
    () => scanKupEvents(makeByteStream(midObjTruncated), 365, { startDay: '2026-12-01' }),
    (err: unknown) => err instanceof SourceShapeError && /truncated events array/.test(err.message),
  );
  const validWithTrailing = await scanKupEvents(makeByteStream(trailingMeta), 365, { startDay: '2026-12-01' });
  assert.equal(validWithTrailing.total, 1);

  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-rt-kup-'));
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(phpTruncated, { status: 200 })) as typeof fetch;

  try {
    const venueSession = new VenueSession(handle.d1);
    const existing = Array.from({ length: 6 }, (_, i) =>
      makeCandidate({
        source: ProviderId.KUPBILECIK,
        externalId: `kupbilecik-${101 + i}-20261215`,
        title: `Koncert ${101 + i}`,
        venue: `Klub ${i}`,
        startMs: warsawMidnightMs(day) + 19 * 3_600_000,
      }),
    );
    await writeRawRows(
      handle.d1,
      { day, batchId: 'b0', unitId: 'u0', provider: ProviderId.KUPBILECIK, candidates: existing },
      50,
      venueSession,
    );
    handle.sqlite.prepare("UPDATE local_raw SET status = 'done', pushed_hash = 'h0'").run();

    const opts = {
      mode: 'direct' as const,
      env: { KUPBILECIK_API_TOKEN: 'tok' },
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: '',
      stateDir,
      force: true,
      today: '2026-12-01',
      providerFilter: ProviderId.KUPBILECIK,
      maxPush: 4000,
    };

    await runModeWithHandle(handle, opts);
    await runModeWithHandle(handle, opts);

    const stats = handle.sqlite
      .prepare(
        `SELECT COUNT(*) AS total,
                SUM(CASE WHEN miss_count > 0 THEN 1 ELSE 0 END) AS missed,
                SUM(CASE WHEN status = 'removed' THEN 1 ELSE 0 END) AS removed
           FROM local_raw WHERE provider = 'kupbilecik'`,
      )
      .get() as { total: number; missed: number; removed: number };
    assert.equal(stats.total, 6);
    assert.equal(stats.missed, 0);
    assert.equal(stats.removed, 0);
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('Bug #4: with-proxy.sh clears lowercase proxy/no_proxy vars and bypasses api.panperyskop.app + Algolia', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pp-rt-withproxy-'));
  const binDir = writeFlockShim(tmpDir);
  const proxy = await startConnectProxy();

  try {
    const result = await runProxyConnectCapture(proxy.hits, proxy.port, tmpDir, binDir);
    const parsed = result.parsed as Record<string, unknown>;
    assert.equal(parsed.HTTPS_PROXY, `http://127.0.0.1:${proxy.port}`);
    assert.equal(parsed.NO_PROXY, 'api.panperyskop.app,.algolia.net,.algolianet.com');
    assert.equal(parsed.NODE_USE_ENV_PROXY, '1');
    assert.equal(parsed.https_proxy, null);
    assert.equal(parsed.http_proxy, null);
    assert.equal(parsed.HTTP_PROXY, null);
    assert.equal(parsed.ALL_PROXY, null);
    assert.equal(parsed.all_proxy, null);
    assert.equal(parsed.no_proxy, null);

    assert.deepEqual(proxy.hits, ['goingapp.eu:443']);
    const directHosts = parsed.directHosts as string[];
    assert.equal(directHosts.includes('api.panperyskop.app'), true);
    assert.equal(directHosts.includes('testappid-dsn.algolia.net'), true);
    assert.equal(directHosts.includes('testappid-1.algolianet.com'), true);
  } finally {
    await proxy.close();
    rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Bug #5: assertDirectNoProxy blocks all 7 proxy env vars and --use-env-proxy across all 5 bundles', () => {
  assert.equal(findActiveProxyConfig({}, []), null);
  assert.doesNotThrow(() => assertDirectNoProxy('test-job', {}, []));

  for (const key of PROXY_ENV_KEYS) {
    assert.equal(findActiveProxyConfig({ [key]: 'http://127.0.0.1:1' }, []), key);
    assert.throws(() => assertDirectNoProxy('test-job', { [key]: 'http://127.0.0.1:1' }, []), /proxy env .*must not be set/);
  }
  assert.equal(findActiveProxyConfig({ NODE_OPTIONS: '--max-old-space-size=96 --use-env-proxy' }, []), 'NODE_OPTIONS(--use-env-proxy)');
  assert.throws(
    () => assertDirectNoProxy('test-job', { NODE_OPTIONS: '--use-env-proxy' }, []),
    /NODE_OPTIONS\(--use-env-proxy\)/,
  );
  assert.equal(findActiveProxyConfig({}, ['--use-env-proxy']), 'execArgv(--use-env-proxy)');
  assert.throws(() => assertDirectNoProxy('test-job', {}, ['--use-env-proxy']), /execArgv\(--use-env-proxy\)/);

  const bundleChecks: Array<{ dist: string; src: string; extraArgs: string[] }> = [
    { dist: 'seed-job.mjs', src: 'seedJob.ts', extraArgs: ['--mode=direct'] },
    { dist: 'seed-job.mjs', src: 'seedJob.ts', extraArgs: ['--mode=reconcile'] },
    { dist: 'content-job.mjs', src: 'contentJob.ts', extraArgs: [] },
    { dist: 'viator-job.mjs', src: 'viatorJob.ts', extraArgs: [] },
    { dist: 'cleanup-job.mjs', src: 'cleanupJob.ts', extraArgs: [] },
    { dist: 'travel.mjs', src: 'travelCli.ts', extraArgs: ['--provider=espn'] },
  ];

  for (const check of bundleChecks) {
    const distPath = join(BACKEND_DIST_DIR, check.dist);
    const useDist = existsSync(distPath);
    const cmd = useDist ? process.execPath : TSX_BIN;
    const target = useDist ? distPath : join(BACKEND_VPS_DIR, check.src);
    assertBundleRejectsProxyEnv(cmd, [target, ...check.extraArgs], { https_proxy: 'http://127.0.0.1:1' });
    assertBundleRejectsProxyEnv(cmd, [target, ...check.extraArgs], { NODE_OPTIONS: '--use-env-proxy' });
  }
});

test('Bug #6: setup-vps.sh enables set -eu, creates /etc/sudoers.d, and unlinks all 10 staged /tmp files', () => {
  const setupPath = join(VPS_SCRIPTS_DIR, 'setup-vps.sh');
  const script = readFileSync(setupPath, 'utf8');

  execFileSync('/bin/sh', ['-n', setupPath]);
  if (existsSync('/bin/dash')) execFileSync('/bin/dash', ['-n', setupPath]);

  assert.match(script, /^#!\/bin\/sh\nset -eu$/m);
  const sudoersMkdirIdx = script.indexOf('mkdir -p /etc/sudoers.d');
  const sudoersWriteIdx = script.indexOf('/etc/sudoers.d/10-panperyskop');
  assert.ok(sudoersMkdirIdx > 0 && sudoersMkdirIdx < sudoersWriteIdx);

  const stagedFiles = [
    'seed-job.mjs',
    'content-job.mjs',
    'viator-job.mjs',
    'cleanup-job.mjs',
    'travel.mjs',
    'with-proxy.sh',
    'no-proxy.sh',
    'route-days.sh',
    'setup-vps.sh',
    'ipv4-proxy.mjs',
  ];
  const rmIdx = script.indexOf('rm -f \\\n  "$SRC_TMP/seed-job.mjs"');
  assert.ok(rmIdx > 0, 'expected rm -f cleanup block right after install');
  const rmBlock = script.slice(rmIdx, rmIdx + 600);
  for (const file of stagedFiles) {
    assert.ok(script.indexOf(`install -m`) < rmIdx);
    assert.ok(rmBlock.includes(`"$SRC_TMP/${file}"`), `missing /tmp cleanup for ${file}`);
  }
});

test('Bug #7: relative ENV_FILE=.env works under /bin/sh and /bin/dash and README documents 96 MB cap', async () => {
  const tmpDir = mkdtempSync(join(tmpdir(), 'pp-rt-relenv-'));
  const binDir = writeFlockShim(tmpDir);
  writeFileSync(join(tmpDir, '.env'), 'WEBSHARE_URL=http://127.0.0.1:8888\nPP_REL_TEST=loaded_ok\n');

  try {
    const shells = existsSync('/bin/dash') ? ['/bin/sh', '/bin/dash'] : ['/bin/sh'];
    for (const shellBin of shells) {
      assert.deepEqual(await runShellEnvCheck(shellBin, 'with-proxy.sh', tmpDir, binDir), { ok: 'loaded_ok' });
      assert.deepEqual(await runShellEnvCheck(shellBin, 'no-proxy.sh', tmpDir, binDir), { ok: 'loaded_ok' });
    }
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
  }

  const readme = readFileSync(join(VPS_SCRIPTS_DIR, 'README.md'), 'utf8');
  assert.match(readme, /cap the Node heap at 96 MB/);
  assert.doesNotMatch(readme, /160 MB/);
  assert.match(readme, /NO_PROXY=api\.panperyskop\.app,\.algolia\.net,\.algolianet\.com/);
});
