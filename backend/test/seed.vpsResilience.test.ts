import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProviderId } from '../src/seed/core/types';
import { warsawMidnightMs } from '../src/seed/core/dates';
import { openLocalDb } from '../src/seed/executors/vps/localDb';
import {
  createResourceWaitBudget,
  resetResourceCheck,
  waitForResources,
  type ScopeSource,
} from '../src/seed/executors/vps/runtime';
import { runScopeSource, type SeedRunState } from '../src/seed/executors/vps/seedJob';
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
