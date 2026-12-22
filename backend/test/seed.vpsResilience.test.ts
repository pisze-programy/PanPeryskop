import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { vpsAdminRoutes } from '../src/api/vpsAdmin';
import { ProviderId } from '../src/seed/core/types';
import { warsawMidnightMs } from '../src/seed/core/dates';
import { getLocalMeta, openLocalDb, setLocalMeta } from '../src/seed/executors/vps/localDb';
import {
  createResourceWaitBudget,
  resetResourceCheck,
  waitForResources,
  type ScopeSource,
} from '../src/seed/executors/vps/runtime';
import {
  DIRECT_PROVIDER_IDS,
  DIRECT_SOURCES,
  PROXY_SOURCES,
  runModeWithHandle,
  runScopeSource,
  shouldAdvanceCadenceDay,
  type SeedRunState,
} from '../src/seed/executors/vps/seedJob';
import { VenueSession } from '../src/seed/venues/venueStore';

function restoreIgnoreMemCheck(prev: string | undefined): void {
  if (prev === undefined) {
    delete process.env.IGNORE_MEM_CHECK;
    return;
  }
  process.env.IGNORE_MEM_CHECK = prev;
}

function makeEmptyState(day: string): SeedRunState {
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

function makeMockScopeSource(scopes: string[], day: string): ScopeSource {
  const startMs = warsawMidnightMs(day) + 19 * 3_600_000;
  return {
    source: ProviderId.HELIOS,
    scopes: () => scopes,
    scopeGeo: () => ({ lat: 52.23, lng: 21.01 }),
    fetchScope: async (scope) => [
      {
        source: ProviderId.HELIOS,
        externalId: `helios-${scope}-${day}`,
        title: `Film ${scope}`,
        startMs,
        lat: 52.23,
        lng: 21.01,
        city: 'Warszawa',
        venue: `Helios ${scope}`,
        link: `https://helios.pl/${scope}`,
        mediaUrl: `https://helios.pl/${scope}.jpg`,
        thumbUrl: null,
        tags: ['filmy'],
      },
    ],
  };
}

test('waitForResources recovers after transient Dec 18 load1=2.47 spike', async () => {
  const prevIgnore = process.env.IGNORE_MEM_CHECK;
  delete process.env.IGNORE_MEM_CHECK;
  resetResourceCheck();
  try {
    const loadSeries = [2.47, 2.15, 1.35];
    let reads = 0;
    const sleeps: number[] = [];
    const res = await waitForResources('proxy:going/all', {
      platform: 'linux',
      readMemMb: () => 149,
      readLoad1: () => loadSeries[Math.min(reads++, loadSeries.length - 1)],
      backoffMs: 10_000,
      maxWaitMs: 60_000,
      sleepFn: async (ms) => {
        sleeps.push(ms);
      },
    });
    assert.deepEqual(res, { ok: true, waitedMs: 20_000 });
    assert.deepEqual(sleeps, [10_000, 10_000]);
    assert.equal(reads, 3);
  } finally {
    restoreIgnoreMemCheck(prevIgnore);
    resetResourceCheck();
  }
});

test('runScopeSource survives transient load spike without wiping out remaining scopes', async () => {
  const prevIgnore = process.env.IGNORE_MEM_CHECK;
  delete process.env.IGNORE_MEM_CHECK;
  resetResourceCheck();
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-res-recover-'));
  try {
    const day = '2026-12-18';
    const state = makeEmptyState(day);
    const src = makeMockScopeSource(['6', '43', '37', '10'], day);
    const loadSeries = [2.47, 2.22, 1.4];
    let reads = 0;
    let clock = 100_000;
    const sleeps: number[] = [];
    const budget = createResourceWaitBudget(180_000);

    await runScopeSource(handle, new VenueSession(handle.d1), src, day, stateDir, state, {
      modeLabel: 'proxy',
      resourceBudget: budget,
      resourceOpts: {
        platform: 'linux',
        readMemMb: () => 149,
        readLoad1: () => loadSeries[Math.min(reads++, loadSeries.length - 1)],
        nowMs: () => clock,
        backoffMs: 10_000,
        maxWaitMs: 60_000,
        sleepFn: async (ms) => {
          sleeps.push(ms);
          clock += ms;
        },
      },
    });

    assert.equal(state.providersTotal, 1);
    assert.equal(state.providersDone, 1);
    assert.equal(state.scopesTotal, 4);
    assert.equal(state.scopesDone, 4);
    assert.deepEqual(state.errors, []);
    assert.deepEqual(sleeps, [10_000, 10_000]);
    assert.equal(budget.remainingMs, 160_000);
  } finally {
    restoreIgnoreMemCheck(prevIgnore);
    resetResourceCheck();
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('runScopeSource bounds total wait across scopes during sustained load exhaustion', async () => {
  const prevIgnore = process.env.IGNORE_MEM_CHECK;
  delete process.env.IGNORE_MEM_CHECK;
  resetResourceCheck();
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-res-exhaust-'));
  try {
    const day = '2026-12-18';
    const state = makeEmptyState(day);
    const scopes = Array.from({ length: 10 }, (_, i) => String(i + 1));
    const src = makeMockScopeSource(scopes, day);
    let totalSleptMs = 0;
    const budget = createResourceWaitBudget(60_000);

    await runScopeSource(handle, new VenueSession(handle.d1), src, day, stateDir, state, {
      modeLabel: 'proxy',
      resourceBudget: budget,
      resourceOpts: {
        platform: 'linux',
        readMemMb: () => 149,
        readLoad1: () => 3.5,
        backoffMs: 10_000,
        maxWaitMs: 30_000,
        sleepFn: async (ms) => {
          totalSleptMs += ms;
        },
      },
    });

    assert.equal(totalSleptMs, 60_000);
    assert.equal(budget.remainingMs, 0);
    assert.equal(state.providersDone, 0);
    assert.equal(state.scopesDone, 0);
    assert.equal(state.errors.length, 10);
    assert.match(state.errors[0], /resources tight/);
  } finally {
    restoreIgnoreMemCheck(prevIgnore);
    resetResourceCheck();
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('shouldAdvanceCadenceDay withholds on systemic failures and advances on minor flakes or Multikino-only outage', () => {
  const day = '2026-12-15';
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 12, scopesTotal: 157, scopesDone: 157 }, day),
    true,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 7, scopesTotal: 157, scopesDone: 7 }, day),
    false,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 6, scopesTotal: 157, scopesDone: 6 }, day),
    false,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 11, scopesTotal: 157, scopesDone: 105 }, day),
    false,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 8, scopesTotal: 157, scopesDone: 153 }, day),
    false,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 11, scopesTotal: 157, scopesDone: 156 }, day),
    true,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 10, scopesTotal: 157, scopesDone: 155 }, day),
    true,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 11, scopesTotal: 157, scopesDone: 138 }, day),
    true,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 1, providersDone: 1, scopesTotal: 19, scopesDone: 19 }, day),
    false,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 11, providersDone: 11, scopesTotal: 138, scopesDone: 138 }, day),
    true,
  );
  assert.equal(
    shouldAdvanceCadenceDay(day, { day, providersTotal: 12, providersDone: 0, scopesTotal: 157, scopesDone: 0 }, day),
    false,
  );
});

interface RecordedReport {
  status?: string;
  markCadenceDay?: string;
  providersDone?: number;
  scopesDone?: number;
}

function createReconcileStubFetch(
  lastSeedDay: { value: string | null },
  reports: RecordedReport[],
): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/admin/seed/cadence')) {
      return new Response(JSON.stringify({ lastSeedDay: lastSeedDay.value }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/report')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as RecordedReport;
      reports.push(body);
      if (body.markCadenceDay) lastSeedDay.value = body.markCadenceDay;
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
}

test('reconcile withholds last_seed_day on Dec 15 407 failure and advances on 1-cinema flake', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-cadence-guard-'));
  const prevFetch = globalThis.fetch;
  const lastSeedDay = { value: '2026-12-12' as string | null };
  const reports: RecordedReport[] = [];
  globalThis.fetch = createReconcileStubFetch(lastSeedDay, reports);

  try {
    setLocalMeta(handle.sqlite, 'last_seed_day', '2026-12-12');
    const dec15Errors = Array.from({ length: 150 }, (_, i) => `helios/${i + 1}: fetch failed`);
    setLocalMeta(
      handle.sqlite,
      'seed_run:2026-12-15',
      JSON.stringify({
        batchId: 'b-dec15-407',
        day: '2026-12-15',
        runType: 'cron',
        providersTotal: 12,
        providersDone: 7,
        scopesTotal: 157,
        scopesDone: 7,
        errors: dec15Errors,
      }),
    );

    const baseOpts = {
      mode: 'reconcile' as const,
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: 'adm-sec',
      stateDir,
      force: false,
      providerFilter: null,
      maxPush: 4000,
    };

    await runModeWithHandle(handle, { ...baseOpts, today: '2026-12-15', utcDay: '2026-12-15' });
    assert.equal(reports.length, 1);
    assert.equal(reports[0].status, 'failed');
    assert.equal(reports[0].markCadenceDay, undefined);
    assert.equal(lastSeedDay.value, '2026-12-12');
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-12-12');

    setLocalMeta(
      handle.sqlite,
      'seed_run:2026-12-16',
      JSON.stringify({
        batchId: 'b-dec16-flake',
        day: '2026-12-16',
        runType: 'cron',
        providersTotal: 12,
        providersDone: 11,
        scopesTotal: 157,
        scopesDone: 156,
        errors: ['helios/43: fetch failed'],
      }),
    );

    await runModeWithHandle(handle, { ...baseOpts, today: '2026-12-16', utcDay: '2026-12-16' });
    assert.equal(reports.length, 2);
    assert.equal(reports[1].status, 'failed');
    assert.equal(reports[1].markCadenceDay, '2026-12-16');
    assert.equal(lastSeedDay.value, '2026-12-16');
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-12-16');
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

function createWorkerReportFixture(snitch?: { url: string; token: string }): { sqlite: DatabaseSync; env: Env } {
  const sqlite = new DatabaseSync(':memory:');
  const dir = join(import.meta.dirname, '..', 'migrations');
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
  const wrap = (ps: ReturnType<DatabaseSync['prepare']>, isSelect: boolean, args: unknown[]) => {
    const binds = args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    return {
      _execSync: () => {
        if (isSelect) {
          return { success: true, meta: {}, results: (ps.all(...binds) as Record<string, unknown>[]).map((r) => ({ ...r })) };
        }
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
      },
    };
  };
  const db = {
    prepare(sql: string) {
      const ps = sqlite.prepare(sql);
      const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
      return { bind: (...args: unknown[]) => wrap(ps, isSelect, args) };
    },
    async batch(stmts: D1PreparedStatement[]) {
      return stmts.map((s) => (s as unknown as { _execSync: () => unknown })._execSync());
    },
  } as unknown as D1Database;
  const env = {
    DB: db,
    SEED_VPS_TOKEN: 'vps-seed-token',
    SNITCH_URL: snitch?.url,
    SNITCH_TOKEN: snitch?.token,
  } as unknown as Env;
  return { sqlite, env };
}

interface SnitchCall {
  url: string;
  auth: string | null;
  body: Record<string, unknown>;
}

test('POST /admin/seed/report fires snitchReport on failed batches and stays quiet on done', async () => {
  const { sqlite, env } = createWorkerReportFixture({ url: 'https://snitch.example.test', token: 'snitch-secret' });
  const prevFetch = globalThis.fetch;
  const snitchCalls: SnitchCall[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    snitchCalls.push({
      url: String(input),
      auth: headers.get('Authorization'),
      body: JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>,
    });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  }) as typeof fetch;

  try {
    const headers = { Authorization: 'Bearer vps-seed-token', 'Content-Type': 'application/json' };
    const failedRes = await vpsAdminRoutes.request(
      '/seed/report',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          batchId: 'b-dec15',
          day: '2026-12-15',
          runType: 'cron',
          status: 'failed',
          providersTotal: 12,
          providersDone: 7,
          scopesTotal: 157,
          scopesDone: 7,
          reason: 'helios/6: fetch failed; helios/43: fetch failed',
        }),
      },
      env,
    );
    assert.equal(failedRes.status, 200);
    assert.equal(snitchCalls.length, 1);
    assert.equal(snitchCalls[0].url, 'https://snitch.example.test/v1/report');
    assert.equal(snitchCalls[0].auth, 'Bearer snitch-secret');
    assert.equal(snitchCalls[0].body.source, 'panperyskop/seed/vps-batch');
    assert.equal(snitchCalls[0].body.status, 'failed');
    assert.equal(snitchCalls[0].body.notify, 'on-error');
    assert.match(String(snitchCalls[0].body.message), /2026-12-15.*7\/12.*7\/157/);
    const data = snitchCalls[0].body.data as Record<string, unknown>;
    assert.equal(data.cadenceMarked, false);
    assert.equal(data.providersDone, 7);
    assert.equal(data.scopesDone, 7);

    const flakeRes = await vpsAdminRoutes.request(
      '/seed/report',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          batchId: 'b-dec16',
          day: '2026-12-16',
          runType: 'cron',
          status: 'failed',
          providersTotal: 12,
          providersDone: 11,
          scopesTotal: 157,
          scopesDone: 156,
          reason: 'helios/43: fetch failed',
          markCadenceDay: '2026-12-16',
        }),
      },
      env,
    );
    assert.equal(flakeRes.status, 200);
    assert.equal(snitchCalls.length, 2);
    assert.equal((snitchCalls[1].body.data as Record<string, unknown>).cadenceMarked, true);

    const okRes = await vpsAdminRoutes.request(
      '/seed/report',
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          batchId: 'b-dec19',
          day: '2026-12-19',
          runType: 'cron',
          status: 'done',
          providersTotal: 12,
          providersDone: 12,
          scopesTotal: 157,
          scopesDone: 157,
          markCadenceDay: '2026-12-19',
        }),
      },
      env,
    );
    assert.equal(okRes.status, 200);
    assert.equal(snitchCalls.length, 2);
  } finally {
    globalThis.fetch = prevFetch;
    sqlite.close();
  }
});

test('VPS routing keeps only multikino on proxy and routes 11 seed sources + route-days directly', () => {
  assert.deepEqual(
    PROXY_SOURCES.map((s) => s.source),
    [ProviderId.MULTIKINO],
  );
  assert.deepEqual(
    DIRECT_SOURCES.map((s) => s.source),
    [ProviderId.GOING, ProviderId.HELIOS, ProviderId.CINEMACITY, ProviderId.LUMA, ProviderId.MEETUP],
  );
  const allProviders = [
    ...PROXY_SOURCES.map((s) => s.source),
    ...DIRECT_SOURCES.map((s) => s.source),
    ...DIRECT_PROVIDER_IDS,
  ];
  assert.equal(allProviders.length, 12);
  assert.equal(new Set(allProviders).size, 12);

  const vpsDir = join(import.meta.dirname, '..', '..', 'admin', 'vps');
  const setupScript = readFileSync(join(vpsDir, 'setup-vps.sh'), 'utf8');
  const routeDaysScript = readFileSync(join(vpsDir, 'route-days.sh'), 'utf8');
  const readme = readFileSync(join(vpsDir, 'README.md'), 'utf8');
  assert.match(setupScript, /5 2 \* \* \* \$REPO_DIR\/admin\/vps\/with-proxy\.sh .*--mode=proxy/);
  assert.doesNotMatch(setupScript, /0 2 \* \* \* \$REPO_DIR\/admin\/vps\/with-proxy\.sh/);
  assert.match(setupScript, /0 11 \* \* \* \$REPO_DIR\/admin\/vps\/no-proxy\.sh .*--provider=route-days/);
  assert.doesNotMatch(setupScript, /with-proxy\.sh .*--provider=route-days/);
  assert.match(routeDaysScript, /no-proxy\.sh .*--provider=route-days/);
  assert.match(readme, /`5 2 \* \* \*`/);
  assert.match(readme, /frog01\.frogvps\.dev/);
});
