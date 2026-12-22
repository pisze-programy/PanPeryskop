import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { Hono } from 'hono';
import { CONFIG } from '../src/config/index';
import { COOKIE_NAME, createSession, readSession } from '../src/admin/auth';
import { dashboardRoutes } from '../src/admin/dashboard';
import { daySeries } from '../src/admin/queries/shared';
import {
  clearTagCountsCache,
  decodeStoryCursor,
  encodeStoryCursor,
  storiesRoutes,
} from '../src/api/stories';
import { aggregateDayCandidates } from '../src/seed/core/aggregate';
import { addDaysWarsaw, todayWarsaw, warsawMidnightMs } from '../src/seed/core/dates';
import { ProviderId, type SeedCandidate } from '../src/seed/core/types';
import { parseEbiletProductsInRange } from '../src/seed/providers/ebilet';
import { parseEventimRowsInRange } from '../src/seed/providers/eventim';
import {
  clearGoingPlaceCache,
  fetchGoing,
  GOING_ATTRIBUTES,
} from '../src/seed/providers/going';
import { scanKupEvents } from '../src/seed/providers/kupbilecik';
import { fetchLumaCity, parseLumaEntry } from '../src/seed/providers/luma';
import { fetchList, fetchListStrict, fetchMpRange, monthsInRange } from '../src/seed/providers/maratonypolskie';
import { fetchMeetupCity, parseMeetupNode } from '../src/seed/providers/meetup';
import { fetchResidentadvisorWindow } from '../src/seed/providers/residentadvisor';
import { fetchTicketmasterWindow } from '../src/seed/providers/ticketmaster';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { VenueSession } from '../src/seed/venues/venueStore';
import {
  createLocalGoingPlaceStore,
  createLocalMpDetailCache,
  getLocalMeta,
  hasDeferredReconcileWork,
  markLocalRawPushed,
  markLocalRawSeen,
  openLocalDb,
  recordCleanCatalogSweep,
  setLocalMeta,
} from '../src/seed/executors/vps/localDb';
import { lumaSource } from '../src/seed/executors/vps/runners/luma';
import { meetupSource } from '../src/seed/executors/vps/runners/meetup';
import { fetchWithRetry, type ScopeCtx } from '../src/seed/executors/vps/runtime';
import {
  collectKupCandidatesByDay,
  isMainModule,
  listPendingDaysForFilter,
  matchesProviderFilter,
  parseMaxPushArg,
  providerHorizonBounds,
  reconcileDayAndPreparePushes,
  runModeWithHandle,
} from '../src/seed/executors/vps/seedJob';

function makeCandidate(overrides: Partial<SeedCandidate> = {}): SeedCandidate {
  const day = '2026-12-10';
  return {
    source: ProviderId.TICKETMASTER,
    externalId: 'tm-1',
    title: 'Dawid Podsiadło',
    startMs: warsawMidnightMs(day) + 20 * 3_600_000,
    lat: 52.23,
    lng: 21.01,
    city: 'Warszawa',
    venue: 'PGE Narodowy',
    link: 'https://ticketmaster.pl/event/1',
    mediaUrl: 'https://img.example.com/1.jpg',
    thumbUrl: null,
    times: ['20:00'],
    ...overrides,
  };
}

function makeByteStream(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(bytes);
      ctrl.close();
    },
  });
}

function applyAllMigrations(sqlite: DatabaseSync): void {
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

async function runBatchStatements(
  stmts: Array<{ _isSelect?: boolean; all: () => Promise<unknown>; run: () => Promise<unknown> }>,
): Promise<unknown[]> {
  const out: unknown[] = [];
  for (const s of stmts) out.push(s._isSelect ? await s.all() : await s.run());
  return out;
}

function makeSqliteD1(sqlite: DatabaseSync): D1Database {
  const wrap = (ps: ReturnType<DatabaseSync['prepare']>, isSelect: boolean, args: unknown[]) => {
    const clean = args.map((v) => (v === undefined ? null : v)) as never[];
    return {
      _isSelect: isSelect,
      run: async () => {
        const res = ps.run(...clean);
        return { success: true, meta: { changes: Number(res.changes) }, results: [] };
      },
      first: async () => {
        const row = ps.get(...clean) as Record<string, unknown> | undefined;
        return row ? { ...row } : null;
      },
      all: async () => {
        const rows = ps.all(...clean) as Record<string, unknown>[];
        return { success: true, results: rows.map((r) => ({ ...r })) };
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
    async batch(stmts: Array<{ _isSelect?: boolean; all: () => Promise<unknown>; run: () => Promise<unknown> }>) {
      sqlite.exec('BEGIN');
      try {
        const out = await runBatchStatements(stmts);
        sqlite.exec('COMMIT');
        return out;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
  } as unknown as D1Database;
}

test('dual-horizon config keeps cinema at 8d and expands catalog providers to 365d', () => {
  assert.equal(CONFIG.seed.window.daysAhead, 5);
  assert.equal(CONFIG.seed.window.intervalDays, 3);
  assert.equal(CONFIG.seed.window.refillAhead, 7);
  assert.equal(CONFIG.seed.catalogHorizonDays, 365);
  assert.equal(CONFIG.seed.defaultMaxPush, 8000);

  const today = '2026-11-30';
  const helios = providerHorizonBounds(ProviderId.HELIOS, today);
  assert.equal(helios.days.length, 8);
  assert.equal(helios.bounds.toDay, '2026-12-07');

  const going = providerHorizonBounds(ProviderId.GOING, today);
  assert.equal(going.bounds.fromDay, '2026-11-30');
  assert.equal(going.bounds.toDay, '2027-11-30');

  assert.equal(parseMaxPushArg([]), 8000);
  assert.equal(parseMaxPushArg(['--max-push=150']), 150);
  assert.throws(() => parseMaxPushArg(['--max-push=0']));
});

test('aggregateDayCandidates keeps multi-day shows separate while merging same-day showtimes', () => {
  const day1 = '2026-12-10';
  const day2 = '2026-12-11';
  const c1 = makeCandidate({ externalId: 'tm-1', startMs: warsawMidnightMs(day1) + 18 * 3_600_000, times: ['18:00'] });
  const c2 = makeCandidate({ externalId: 'tm-2', startMs: warsawMidnightMs(day1) + 21 * 3_600_000, times: ['21:00'] });
  const c3 = makeCandidate({ externalId: 'tm-3', startMs: warsawMidnightMs(day2) + 20 * 3_600_000, times: ['20:00'] });

  const merged = aggregateDayCandidates([c1, c2, c3]);
  assert.equal(merged.length, 2);
  assert.deepEqual(merged[0].times, ['18:00', '21:00']);
  assert.deepEqual(merged[1].times, ['20:00']);
  assert.equal(merged[1].externalId, 'tm-3');
});

test('scanKupEvents streaming onChunk flushes in fixed batches without filling byDay', async () => {
  const startDay = '2026-11-30';
  const events = Array.from({ length: 7 }, (_, i) =>
    JSON.stringify({
      Id: i + 1,
      Name: `Event ${i + 1}`,
      Date: `${addDaysWarsaw(startDay, i * 40)} 19:00:00`,
      City: 'Warszawa',
      Category: { Type: 'muzyka', SubCategory: { Type: '' } },
      Images: { Image: `https://img/${i}.jpg` },
      TicketsInfo: { Price: 100 },
      Object: { Name: 'Klub', Address: 'ul. X 1', Location: { Lat: '52.2', Long: '21.0' } },
      Link: `https://www.kupbilecik.pl/imprezy/${i + 1}/`,
    }),
  );
  const body = `{"events":[${events.join(',')}]}`;
  const chunkSizes: number[] = [];
  const res = await scanKupEvents(makeByteStream(body), 365, {
    startDay,
    chunkSize: 3,
    onChunk: (chunk) => {
      chunkSizes.push(chunk.length);
    },
  });
  assert.equal(res.total, 7);
  assert.equal(res.byDay.size, 0);
  assert.deepEqual(chunkSizes, [3, 3, 1]);
});

test('eventim and ebilet single-pass range parsers bucket 365d and drop sentinel year 2100', () => {
  const fromDay = '2026-11-30';
  const toDay = '2027-11-30';

  const eventimMap = parseEventimRowsInRange(
    [
      {
        aw_product_id: 'e1',
        merchant_deep_link: 'https://eventim.pl/1',
        aw_image_url: 'https://img/1.jpg',
        'Tickets:event_name': 'Rock Night',
        'Tickets:event_date': '2027-06-15',
        'Tickets:venue_name': 'Spodek',
        'Tickets:venue_address': 'Katowice, PL',
        'Tickets:latitude': '50.26',
        'Tickets:longitude': '19.02',
        merchant_category: '1A',
        custom_1: '19:00',
      },
      {
        aw_product_id: 'e2',
        merchant_deep_link: 'https://eventim.pl/2',
        aw_image_url: 'https://img/2.jpg',
        'Tickets:event_name': 'Too Far',
        'Tickets:event_date': '2028-02-01',
        'Tickets:venue_name': 'Spodek',
        'Tickets:venue_address': 'Katowice, PL',
        merchant_category: '1A',
        custom_1: '19:00',
      },
    ],
    fromDay,
    toDay,
  );
  assert.deepEqual([...eventimMap.keys()], ['2027-06-15']);
  assert.equal(eventimMap.get('2027-06-15')?.length, 1);

  const ebiletMap = parseEbiletProductsInRange(
    [
      {
        name: 'Jazz Festival',
        productImage: { url: 'https://ebilet.pl/img.webp' },
        categories: [{ tdCategoryName: 'Muzyka/Jazz' }],
        offers: [{ sourceProductId: '900', productUrl: 'https://pdt.tradedoubler.com/click?url(https%3A%2F%2Febilet.pl%2F900)' }],
        fields: [
          { name: 'Availability|Location|Date|Segment1', value: 'In Stock|Klub Stodoła, Warszawa|2027-05-10 19:00:00|Segment 1' },
          { name: 'Availability|Location|Date|Segment2', value: 'In Stock|Klub Stodoła, Warszawa|2027-05-10 21:00:00|Segment 2' },
          { name: 'Availability|Location|Date|Segment3', value: 'In Stock|Klub Stodoła, Warszawa|2100-01-01 00:00:00|Segment 3' },
        ],
      },
    ],
    fromDay,
    toDay,
  );
  assert.deepEqual([...ebiletMap.keys()], ['2027-05-10']);
  assert.deepEqual(ebiletMap.get('2027-05-10')?.[0].times, ['19:00', '21:00']);
});

test('ticketmaster slices across 365d and bisects when totalElements reaches 1000', async () => {
  const prevFetch = globalThis.fetch;
  const calls: Array<{ start: string; end: string; page: string }> = [];
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input));
    const start = url.searchParams.get('startDateTime') ?? '';
    const end = url.searchParams.get('endDateTime') ?? '';
    const page = url.searchParams.get('page') ?? '0';
    calls.push({ start, end, page });
    const spanDays = (Date.parse(end) - Date.parse(start)) / 86_400_000;
    const crowded = start.startsWith('2026-11') && spanDays > 50;
    const events = crowded
      ? []
      : [
          {
            id: `ev-${start.slice(0, 10)}`,
            name: 'Tour Show',
            url: `https://ticketmaster.pl/event/${start.slice(0, 10)}`,
            images: [{ ratio: '16_9', url: 'https://img/tm.jpg', width: 1024 }],
            dates: { start: { dateTime: start, localDate: start.slice(0, 10), localTime: '20:00:00' } },
            classifications: [{ segment: { name: 'Muzyka' } }],
            _embedded: { venues: [{ name: 'Arena', city: { name: 'Warszawa' }, location: { latitude: '52.2', longitude: '21.0' } }] },
          },
        ];
    return new Response(
      JSON.stringify({
        _embedded: { events },
        page: { totalPages: crowded ? 6 : 1, totalElements: crowded ? 1200 : events.length },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  try {
    const cands = await fetchTicketmasterWindow(
      {
        env: { TICKETMASTER_CONSUMER_KEY: 'tm-key' } as unknown as Env,
        day: '2026-11-30',
        dayStart: warsawMidnightMs('2026-11-30'),
        dayEnd: warsawMidnightMs('2026-12-01'),
        createdAt: Date.now(),
        recordBrowserMs: () => {},
      },
      { horizonDays: 365, sliceDays: 92, paceMs: 0 },
    );
    assert.ok(calls.length >= 6, `expected quarterly + bisected slices, got ${calls.length}`);
    assert.ok(cands.length >= 5);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('residentadvisor requests +365d horizon and keeps multi-day nights separate', async () => {
  const prevFetch = globalThis.fetch;
  let capturedTo = '';
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const parsed = JSON.parse(String(init?.body ?? '{}')) as { variables?: { to?: string } };
    capturedTo = parsed.variables?.to ?? '';
    return new Response(
      JSON.stringify({
        data: {
          eventListings: {
            data: [
              {
                event: {
                  id: 'ra1',
                  title: 'Techno Night',
                  date: '2026-12-10T00:00:00.000',
                  startTime: '2026-12-10T23:00:00.000',
                  venue: { name: 'Smolna', area: { name: 'Warsaw' }, location: { latitude: 52.23, longitude: 21.02 } },
                },
              },
              {
                event: {
                  id: 'ra2',
                  title: 'Techno Night',
                  date: '2027-08-15T00:00:00.000',
                  startTime: '2027-08-15T23:00:00.000',
                  venue: { name: 'Smolna', area: { name: 'Warsaw' }, location: { latitude: 52.23, longitude: 21.02 } },
                },
              },
            ],
          },
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  try {
    const cands = await fetchResidentadvisorWindow(
      {
        env: {} as Env,
        day: '2026-11-30',
        dayStart: warsawMidnightMs('2026-11-30'),
        dayEnd: warsawMidnightMs('2026-12-01'),
        createdAt: Date.now(),
        recordBrowserMs: () => {},
      },
      { horizonDays: 365, paceMs: 0 },
    );
    assert.ok(capturedTo >= '2027-11-30', `expected +365d upper bound, got ${capturedTo}`);
    assert.equal(cands.length, 2);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('maratonypolskie range fetches monthly POSTs and caches details in local_mp_details', async () => {
  const months = monthsInRange('2026-11-30', '2027-11-30');
  assert.equal(months.length, 13);
  assert.equal(months[0], '2026-11-01');
  assert.equal(months[12], '2027-11-01');

  const handle = openLocalDb(':memory:');
  try {
    const detailCache = createLocalMpDetailCache(handle.sqlite);
    let detailCalls = 0;
    const monthCalls: string[] = [];
    const runOnce = () =>
      fetchMpRange(
        {
          env: { DB: handle.d1 } as unknown as Env,
          day: '2026-11-30',
          dayStart: warsawMidnightMs('2026-11-30'),
          dayEnd: warsawMidnightMs('2026-12-01'),
          createdAt: Date.now(),
          recordBrowserMs: () => {},
        },
        {
          fromDay: '2026-11-30',
          toDay: '2027-01-31',
          detailCache,
          fetchMonth: async (monthDay) => {
            monthCalls.push(monthDay);
            return monthDay === '2026-12-01'
              ? [{ code: '91498', dates: ['2026-12-12'], city: 'Olsztyn', distance: '10 km', name: 'Ultramaraton Warmiński – Warneland' }]
              : [];
          },
          fetchEventDetail: async () => {
            detailCalls += 1;
            return { distance: '42.195 km', officialLink: 'https://warneland.pl', loggedIn: true };
          },
          resolveCityGeo: async () => ({ lat: 53.7784, lng: 20.4801 }),
        },
      );

    const first = await runOnce();
    assert.equal(monthCalls.length, 3);
    assert.equal(detailCalls, 1);
    assert.equal(first.length, 1);
    assert.equal(first[0].link, 'https://warneland.pl');

    const second = await runOnce();
    assert.equal(detailCalls, 1);
    assert.equal(second.length, 1);
  } finally {
    handle.close();
  }
});

test('going bisects Algolia slices at >=950 hits, passes attributesToRetrieve, and uses local_going_places', async () => {
  clearGoingPlaceCache();
  const handle = openLocalDb(':memory:');
  const prevFetch = globalThis.fetch;
  let algoliaCalls = 0;
  let placeCalls = 0;
  let sawAttributesParam = false;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('algolia.net')) {
      algoliaCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { requests: Array<{ params: string }> };
      const params = body.requests[0]?.params ?? '';
      sawAttributesParam = sawAttributesParam || params.includes('attributesToRetrieve=');
      const m = /start_date_timestamp%3E%3D(\d+)%2Cstart_date_timestamp%3C%3D(\d+)/.exec(params);
      const fromMs = Number(m?.[1] ?? 0);
      const toMs = Number(m?.[2] ?? 0);
      const crowded = toMs - fromMs > 15 * 86_400_000;
      const hit = {
        objectID: `rd-${fromMs}`,
        name_pl: 'Koncert Testowy',
        start_date_timestamp: fromMs + 3_600_000,
        place_slug: 'klub-tama',
        place_name: 'Tama',
        thumbnail: 'events/tama.jpg',
        slug: 'koncert',
        rundate_slug: 'rd-1',
        category_slug: 'koncert',
      };
      return new Response(
        JSON.stringify({
          results: [{ hits: crowded ? [] : [hit], nbHits: crowded ? 980 : 1, nbPages: crowded ? 10 : 1 }],
        }),
        { status: 200 },
      );
    }
    placeCalls += 1;
    return new Response(
      JSON.stringify({ lat: 52.4064, lon: 16.9252, name: 'Klub Tama', address: 'Niezłomnych 2', city: { name: 'Poznań' } }),
      { status: 200 },
    );
  }) as typeof fetch;

  try {
    const placeStore = createLocalGoingPlaceStore(handle.sqlite);
    const startMs = Date.parse('2026-12-01T00:00:00Z');
    const endMs = Date.parse('2026-12-30T23:59:59Z');
    const ctx = {
      env: {
        ALGOLIA_APP_ID: 'app',
        ALGOLIA_API_KEY: 'key',
        GOING_PLACE_STORE: placeStore,
      } as unknown as Env,
      day: '2026-12-01',
      dayStart: startMs,
      dayEnd: endMs,
      createdAt: Date.now(),
      recordBrowserMs: () => {},
    };

    const first = await fetchGoing(ctx);
    assert.equal(sawAttributesParam, true);
    assert.ok(GOING_ATTRIBUTES.includes('place_slug'));
    assert.equal(algoliaCalls, 3);
    assert.equal(placeCalls, 1);
    assert.equal(first.length, 2);

    clearGoingPlaceCache();
    const second = await fetchGoing(ctx);
    assert.equal(placeCalls, 1, 'persistent local_going_places avoids proxy refetch');
    assert.equal(second.length, 2);
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
  }
});

test('luma and meetup deferGeo omits Nominatim lookup and preserves null coords', async () => {
  const prevFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response('[]', { status: 200 });
  }) as typeof fetch;

  try {
    const lumaCand = await parseLumaEntry(
      {
        start_at: '2027-03-10T18:00:00.000Z',
        event: {
          api_id: 'evt-1',
          name: 'AI Meetup',
          location_type: 'offline',
          geo_address_info: { city: 'Warszawa', short_address: 'HubHub, Warszawa' },
          cover_url: 'https://cdn.lu.ma/cover.jpg',
        },
      },
      'Warszawa',
      { lat: 52.23, lng: 21.01 },
      { day: '2027-03-10', dayStart: 0, dayEnd: 0, deferGeo: true },
    );
    assert.ok(lumaCand);
    assert.equal(lumaCand.lat, null);
    assert.equal(lumaCand.lng, null);

    const meetupCand = await parseMeetupNode(
      {
        id: 'm-1',
        title: 'Rust Warsaw',
        dateTime: '2027-04-12T18:00:00+02:00',
        eventType: 'PHYSICAL',
        venue: { name: 'Biuro', city: 'Warszawa', lat: 0, lon: 0 },
      },
      'Warszawa',
      { lat: 52.23, lng: 21.01 },
      { day: '2027-04-12', dayStart: 0, dayEnd: 0, deferGeo: true },
    );
    assert.ok(meetupCand);
    assert.equal(meetupCand.lat, null);
    assert.equal(meetupCand.lng, null);
    assert.equal(fetchCalls, 0);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('local_raw 2-miss sweep removes upstream-deleted events only on 2nd consecutive clean miss and respects maxPushes', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    const d1 = '2027-01-10';
    const d2 = '2027-02-10';
    const c1 = makeCandidate({ source: ProviderId.GOING, externalId: 'going-keep', startMs: warsawMidnightMs(d1) + 20 * 3_600_000 });
    const c2 = makeCandidate({ source: ProviderId.GOING, externalId: 'going-drop', title: 'Other Show', startMs: warsawMidnightMs(d2) + 20 * 3_600_000 });

    await writeRawRows(handle.d1, { day: d1, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates: [c1] }, 50, venueSession);
    await writeRawRows(handle.d1, { day: d2, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates: [c2] }, 50, venueSession);
    markLocalRawSeen(handle.sqlite, ProviderId.GOING, 's1', [
      { day: d1, externalId: 'going-keep' },
      { day: d2, externalId: 'going-drop' },
    ]);

    const capPass = await reconcileDayAndPreparePushes(handle, {}, d1, 'b1', [], venueSession, { maxPushes: 1 });
    assert.equal(capPass.pushes.length, 1);
    markLocalRawPushed(handle.sqlite, capPass.pushes.map((p) => ({ id: p.rawId, pushedHash: p.hash })));

    const d2Pass = await reconcileDayAndPreparePushes(handle, {}, d2, 'b1', [], venueSession, { maxPushes: 1 });
    markLocalRawPushed(handle.sqlite, d2Pass.pushes.map((p) => ({ id: p.rawId, pushedHash: p.hash })));

    markLocalRawSeen(handle.sqlite, ProviderId.GOING, 's2', [{ day: d1, externalId: 'going-keep' }]);
    const sweep1 = recordCleanCatalogSweep(handle.sqlite, ProviderId.GOING, 's2', '2026-11-30', '2027-11-30');
    assert.equal(sweep1.missed, 1);
    assert.equal(sweep1.removed, 0);

    markLocalRawSeen(handle.sqlite, ProviderId.GOING, 's3', [{ day: d1, externalId: 'going-keep' }]);
    const sweep2 = recordCleanCatalogSweep(handle.sqlite, ProviderId.GOING, 's3', '2026-11-30', '2027-11-30');
    assert.equal(sweep2.missed, 1);
    assert.equal(sweep2.removed, 1);

    const dropRow = handle.sqlite.prepare("SELECT status, miss_count FROM local_raw WHERE external_id = 'going-drop'").get() as { status: string; miss_count: number };
    assert.equal(dropRow.status, 'removed');
    assert.equal(dropRow.miss_count, 2);
  } finally {
    handle.close();
  }
});

test('isMainModule resolves symlinks via realpathSync', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-symlink-'));
  try {
    const realFile = join(dir, 'real.mjs');
    const linkFile = join(dir, 'link.mjs');
    writeFileSync(realFile, '');
    symlinkSync(realFile, linkFile);
    assert.equal(isMainModule(`file://${realFile}`, linkFile), true);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('stories range pagination, calendar, tag-counts range, malformed auth cookie, and tag cache clear', async () => {
  clearTagCountsCache();
  const sqlite = new DatabaseSync(':memory:');
  try {
    applyAllMigrations(sqlite);
    sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','seed','tok','user',1)").run();
    const ins = sqlite.prepare(
      `INSERT INTO posts (id, user_id, type, lat, lng, geo_tile, description, status, created_at, category, event_date, tags, showtimes)
       VALUES (?, 'u1', 'photo', ?, ?, '104:42', ?, 'approved', ?, ?, ?, ?, ?)`,
    );
    const today = todayWarsaw();
    const d1 = addDaysWarsaw(today, 10);
    const d2 = addDaysWarsaw(today, 20);
    const d3 = addDaysWarsaw(today, 300);
    ins.run('ev-1', 52.23, 21.01, 'Gig 1: 20:00, Klub', 1, 'events', d1, '["muzyka"]', '["20:00"]');
    ins.run('ev-2', 52.23, 21.01, 'Gig 2: 20:00, Klub', 2, 'events', d2, '["teatr"]', '["20:00"]');
    ins.run('ev-3', 52.23, 21.01, 'Gig 3: 20:00, Klub', 3, 'events', d3, '["muzyka"]', '["20:00"]');
    ins.run('fd-1', 52.23, 21.01, 'Bistro Michelin', 4, 'food', null, '["restauracje"]', null);

    const env = { DB: makeSqliteD1(sqlite), ADMIN_COOKIE_SECRET: 'sec' } as unknown as Env;

    const p1 = await storiesRoutes.request(`/?city=warszawa&from=${d1}&to=${d3}&limit=2`, {}, env);
    assert.equal(p1.status, 200);
    assert.equal(p1.headers.get('Cache-Control'), 'public, s-maxage=300');
    const b1 = (await p1.json()) as { stories: { id: string }[]; next_cursor: string | null; has_more: boolean };
    assert.deepEqual(b1.stories.map((s) => s.id), ['ev-1', 'ev-2']);
    assert.equal(b1.has_more, true);
    assert.ok(b1.next_cursor);
    assert.deepEqual(decodeStoryCursor(b1.next_cursor!), { day: d2, id: 'ev-2' });

    const p2 = await storiesRoutes.request(`/?city=warszawa&from=${d1}&to=${d3}&limit=2&cursor=${b1.next_cursor}`, {}, env);
    const b2 = (await p2.json()) as { stories: { id: string }[]; next_cursor: string | null; has_more: boolean };
    assert.deepEqual(b2.stories.map((s) => s.id), ['ev-3']);
    assert.equal(b2.has_more, false);
    assert.equal(b2.next_cursor, null);

    const foodRes = await storiesRoutes.request(`/?city=warszawa&from=${d1}&to=${d3}&tags=restauracje`, {}, env);
    const foodBody = (await foodRes.json()) as { stories: { id: string }[] };
    assert.deepEqual(foodBody.stories.map((s) => s.id), ['fd-1']);

    const badCursor = await storiesRoutes.request(`/?city=warszawa&from=${d1}&to=${d3}&cursor=!!!bad!!!`, {}, env);
    assert.equal(badCursor.status, 400);

    const calRes = await storiesRoutes.request(`/calendar?city=warszawa&from=${d1}&to=${d3}`, {}, env);
    assert.equal(calRes.status, 200);
    assert.equal(calRes.headers.get('Cache-Control'), 'public, max-age=1800');
    const calBody = (await calRes.json()) as { days: { day: string; count: number }[] };
    assert.deepEqual(calBody.days, [
      { day: d1, count: 1 },
      { day: d2, count: 1 },
      { day: d3, count: 1 },
    ]);

    const tcRange = await storiesRoutes.request(`/tag-counts?city=warszawa&from=${d1}&to=${d3}`, {}, env);
    assert.equal(tcRange.status, 200);
    const tcBody = (await tcRange.json()) as { total: number; counts: { tag: string; count: number }[] };
    assert.equal(tcBody.total, 4);
    const tcMap = new Map(tcBody.counts.map((x) => [x.tag, x.count]));
    assert.equal(tcMap.get('muzyka'), 2);
    assert.equal(tcMap.get('teatr'), 1);
    assert.equal(tcMap.get('restauracje'), 1);

    assert.equal(await readSession(env, 'abc.!@#$'), null);
    const app = new Hono<{ Bindings: Env }>();
    app.route('/admin', dashboardRoutes);
    const badCookieRes = await app.request('http://test/admin/', { headers: { Cookie: `${COOKIE_NAME}=abc.!@#$` } }, env);
    assert.equal(badCookieRes.status, 302);
    assert.equal(badCookieRes.headers.get('Location'), '/admin/login');

    const validCookie = await createSession(env);
    await storiesRoutes.request('/tags', {}, env);
    const form = new URLSearchParams({ label: 'Standup Live' });
    const addTagRes = await app.request(
      'http://test/admin/tags',
      {
        method: 'POST',
        headers: { Cookie: `${COOKIE_NAME}=${validCookie}`, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      },
      env,
    );
    assert.equal(addTagRes.status, 302);
    const freshTagsRes = await storiesRoutes.request('/tags', {}, env);
    const freshTags = (await freshTagsRes.json()) as { tags: { id: string }[] };
    assert.ok(freshTags.tags.some((t) => t.id === 'standup-live'));

    assert.equal(decodeStoryCursor(encodeStoryCursor('2027-01-01', 'id|with|pipe'))?.id, 'id|with|pipe');
  } finally {
    clearTagCountsCache();
    sqlite.close();
  }
});

test('maratonypolskie fetchListStrict throws on non-2xx or network error and aborts fetchMpRange', async () => {
  const prevFetch = globalThis.fetch;
  const okRowHtml =
    '<tr><td></td><td>12.04.2027 (pn)</td><td>Warszawa 10 km.</td>' +
    '<td><a href="?dzial=3&action=5&code=77001&bieganie">Bieg Wiosenny</a></td></tr>';

  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = String(init?.body ?? '');
    if (body.includes('czasm1=maj')) return new Response('Service Unavailable', { status: 503 });
    if (body.includes('czasm1=czerwiec')) throw new Error('connect ETIMEDOUT');
    return new Response(okRowHtml, { status: 200 });
  }) as typeof fetch;

  try {
    const april = await fetchListStrict('2027-04-01');
    assert.equal(april.length, 1);
    await assert.rejects(() => fetchListStrict('2027-05-01'), /503/);
    await assert.rejects(() => fetchListStrict('2027-06-01'), /ETIMEDOUT/);
    assert.deepEqual(await fetchList('2027-05-01'), []);

    const ctx = {
      env: {} as Env,
      day: '2027-04-01',
      dayStart: warsawMidnightMs('2027-04-01'),
      dayEnd: warsawMidnightMs('2027-04-02'),
      createdAt: Date.now(),
      recordBrowserMs: () => {},
    };
    await assert.rejects(
      () => fetchMpRange(ctx, { fromDay: '2027-04-01', toDay: '2027-05-31' }),
      /503/,
    );
  } finally {
    globalThis.fetch = prevFetch;
  }
});

function makeScopeCtx(day: string): ScopeCtx {
  return {
    days: [day],
    windowStart: warsawMidnightMs(day),
    windowEnd: warsawMidnightMs(addDaysWarsaw(day, 365)),
    cp: { target: day, completed: false, completedAt: 0, scopes: {}, geo: {} },
  };
}

function buildMockLumaResponse(url: string, state: { lumaFailsLeft: number }): Response {
  const hasCursor = url.includes('pagination_cursor=luma-p2');
  if (hasCursor && state.lumaFailsLeft > 0) {
    state.lumaFailsLeft -= 1;
    return new Response('Bad Gateway', { status: 502 });
  }
  const entry = hasCursor
    ? {
        start_at: '2027-05-10T18:00:00.000Z',
        event: {
          api_id: 'luma-p2-ev',
          name: 'Luma Page 2',
          location_type: 'offline',
          coordinate: { latitude: 52.23, longitude: 21.01 },
          geo_address_info: { city: 'Warszawa', short_address: 'Hub, Warszawa' },
          cover_url: 'https://cdn.lu.ma/p2.jpg',
        },
      }
    : {
        start_at: '2027-04-10T18:00:00.000Z',
        event: {
          api_id: 'luma-p1-ev',
          name: 'Luma Page 1',
          location_type: 'offline',
          coordinate: { latitude: 52.23, longitude: 21.01 },
          geo_address_info: { city: 'Warszawa', short_address: 'Hub, Warszawa' },
          cover_url: 'https://cdn.lu.ma/p1.jpg',
        },
      };
  return new Response(
    JSON.stringify({ entries: [entry], has_more: !hasCursor, next_cursor: hasCursor ? null : 'luma-p2' }),
    { status: 200 },
  );
}

function buildMockMeetupResponse(init: RequestInit | undefined, state: { meetupFailsLeft: number }): Response {
  const body = JSON.parse(String(init?.body ?? '{}')) as { variables?: { after?: string } };
  const isPage2 = body.variables?.after === 'meetup-p2';
  if (isPage2 && state.meetupFailsLeft > 0) {
    state.meetupFailsLeft -= 1;
    return new Response('Bad Gateway', { status: 502 });
  }
  const node = isPage2
    ? {
        id: 'mp-2',
        title: 'Meetup Page 2',
        dateTime: '2027-05-12T18:00:00+02:00',
        eventType: 'PHYSICAL',
        venue: { name: 'Biuro', city: 'Warszawa', lat: 52.23, lon: 21.01 },
      }
    : {
        id: 'mp-1',
        title: 'Meetup Page 1',
        dateTime: '2027-04-12T18:00:00+02:00',
        eventType: 'PHYSICAL',
        venue: { name: 'Biuro', city: 'Warszawa', lat: 52.23, lon: 21.01 },
      };
  return new Response(
    JSON.stringify({
      data: {
        result: {
          pageInfo: { hasNextPage: !isPage2, endCursor: isPage2 ? null : 'meetup-p2' },
          edges: [{ node }],
        },
      },
    }),
    { status: 200 },
  );
}

test('luma and meetup rethrow page >= 1 errors in strict/deferGeo mode and recover via fetchWithRetry', async () => {
  const prevFetch = globalThis.fetch;
  const mockState = { lumaFailsLeft: 1, meetupFailsLeft: 1 };

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('luma')) return buildMockLumaResponse(url, mockState);
    return buildMockMeetupResponse(init, mockState);
  }) as typeof fetch;

  try {
    const day = '2026-11-30';
    const ctx = { day, dayStart: warsawMidnightMs(day), dayEnd: warsawMidnightMs(addDaysWarsaw(day, 365)) };

    mockState.lumaFailsLeft = 1;
    await assert.rejects(
      () => fetchLumaCity(ctx, 'warszawa', { ...ctx, deferGeo: true }),
      /502/,
    );

    mockState.lumaFailsLeft = 1;
    const lumaRetried = await fetchWithRetry(lumaSource, 'warszawa', makeScopeCtx(day), { retries: 2, retryDelayMs: 0 });
    assert.deepEqual(
      lumaRetried.map((c) => c.externalId),
      ['luma-luma-p1-ev', 'luma-luma-p2-ev'],
    );

    mockState.lumaFailsLeft = 5;
    await assert.rejects(
      () => fetchWithRetry(lumaSource, 'warszawa', makeScopeCtx(day), { retries: 2, retryDelayMs: 0 }),
      /502/,
    );

    mockState.lumaFailsLeft = 1;
    const lumaLegacy = await fetchLumaCity(ctx, 'warszawa', { ...ctx, deferGeo: false, strictPages: false });
    assert.deepEqual(lumaLegacy.map((c) => c.externalId), ['luma-luma-p1-ev']);

    mockState.meetupFailsLeft = 1;
    await assert.rejects(
      () => fetchMeetupCity(ctx, 'warszawa', { ...ctx, strictPages: true }),
      /502/,
    );

    mockState.meetupFailsLeft = 1;
    const meetupRetried = await fetchWithRetry(meetupSource, 'warszawa', makeScopeCtx(day), { retries: 2, retryDelayMs: 0 });
    assert.deepEqual(
      meetupRetried.map((c) => c.externalId),
      ['meetup-mp-1', 'meetup-mp-2'],
    );

    mockState.meetupFailsLeft = 5;
    await assert.rejects(
      () => fetchWithRetry(meetupSource, 'warszawa', makeScopeCtx(day), { retries: 2, retryDelayMs: 0 }),
      /502/,
    );

    mockState.meetupFailsLeft = 1;
    const meetupLegacy = await fetchMeetupCity(ctx, 'warszawa', { ...ctx, deferGeo: false, strictPages: false });
    assert.deepEqual(meetupLegacy.map((c) => c.externalId), ['meetup-mp-1']);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('collectKupCandidatesByDay aggregates 1,050 performances across 500-event chunks into 60 unique shows', async () => {
  const startDay = '2026-11-30';
  const showsCount = 60;
  const totalPerformances = 1050;
  const events: string[] = [];

  for (let i = 0; i < totalPerformances; i++) {
    const showIdx = i % showsCount;
    const slotIdx = Math.floor(i / showsCount);
    const day = addDaysWarsaw(startDay, 10 + (showIdx % 12));
    const hour = 10 + Math.floor((slotIdx * 30) / 60);
    const minute = (slotIdx * 30) % 60;
    const hhmm = `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
    events.push(
      JSON.stringify({
        Id: 100_000 + i,
        Name: `Show ${showIdx}`,
        Date: `${day} ${hhmm}:00`,
        City: 'Warszawa',
        Category: { Type: 'teatr', SubCategory: { Type: '' } },
        Images: { Image: `https://img.kupbilecik.pl/${showIdx}.jpg` },
        TicketsInfo: { Price: 80 + slotIdx },
        Object: { Name: `Scena ${showIdx}`, Address: 'ul. Testowa 1', Location: { Lat: '52.23', Long: '21.01' } },
        Link: `https://www.kupbilecik.pl/imprezy/${100_000 + i}/`,
      }),
    );
  }

  const stream = makeByteStream(`{"events":[${events.join(',')}]}`);
  const byDay = await collectKupCandidatesByDay(stream, startDay, 365, 500);
  const all = [...byDay.values()].flat();
  assert.equal(all.length, showsCount);
  const firstShow = all.find((c) => c.title === 'Show 0');
  assert.ok(firstShow);
  assert.equal(firstShow.times?.length, 18);
  assert.equal(firstShow.price, 80);
});

async function stageDistinctTicketmasterDays(
  handle: ReturnType<typeof openLocalDb>,
  venueSession: VenueSession,
  startDay: string,
  dayCount: number,
  perDay: number,
): Promise<void> {
  for (let dayOffset = 0; dayOffset < dayCount; dayOffset++) {
    const day = addDaysWarsaw(startDay, dayOffset);
    const slice = Array.from({ length: perDay }, (_, j) => {
      const idx = dayOffset * perDay + j;
      return makeCandidate({
        source: ProviderId.TICKETMASTER,
        externalId: `tm-cap-${String(idx).padStart(3, '0')}`,
        title: `UniqueBand${idx} Tour`,
        venue: `ArenaHall${idx}`,
        startMs: warsawMidnightMs(day) + 20 * 3_600_000,
      });
    });
    await writeRawRows(handle.d1, { day, batchId: 'b0', unitId: `u${dayOffset}`, provider: ProviderId.TICKETMASTER, candidates: slice }, 50, venueSession);
  }
}

test('hasDeferredReconcileWork and runModeWithHandle drain capped pushes on non-seed days without shifting cadence', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-deferred-'));
  const prevFetch = globalThis.fetch;
  const reportedCadenceDays: Array<string | undefined> = [];
  let pushedTotal = 0;
  let rejectedTotal = 0;
  let workerCalls = 0;

  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    workerCalls += 1;
    const url = String(input);
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/upsert')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { posts?: unknown[]; rejects?: unknown[] };
      const posts = body.posts?.length ?? 0;
      const rejects = body.rejects?.length ?? 0;
      pushedTotal += posts;
      rejectedTotal += rejects;
      return new Response(JSON.stringify({ ok: true, inserted: posts, updated: 0, rejected: rejects }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/report')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { markCadenceDay?: string };
      reportedCadenceDays.push(body.markCadenceDay);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  try {
    const venueSession = new VenueSession(handle.d1);
    assert.equal(hasDeferredReconcileWork(handle, '2026-11-30'), false);

    await stageDistinctTicketmasterDays(handle, venueSession, '2026-12-05', 6, 10);
    setLocalMeta(
      handle.sqlite,
      'seed_run:2026-11-30',
      JSON.stringify({
        batchId: 'b0',
        day: '2026-11-30',
        runType: 'cron',
        providersTotal: 12,
        providersDone: 12,
        scopesTotal: 12,
        scopesDone: 12,
        errors: [],
      }),
    );

    assert.equal(hasDeferredReconcileWork(handle, '2026-11-30'), true);
    assert.equal(hasDeferredReconcileWork(handle, '2027-01-01'), false);

    const baseOpts = {
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: '',
      stateDir,
      force: false,
      providerFilter: null,
      maxPush: 25,
    };

    await runModeWithHandle(handle, { ...baseOpts, mode: 'reconcile', today: '2026-11-30', utcDay: '2026-11-30' });
    assert.equal(pushedTotal, 25);
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-11-30');
    assert.deepEqual(reportedCadenceDays, ['2026-11-30']);

    const callsBeforeProxySkip = workerCalls;
    await runModeWithHandle(handle, { ...baseOpts, mode: 'proxy', today: '2026-12-01', utcDay: '2026-12-01' });
    await runModeWithHandle(handle, { ...baseOpts, mode: 'direct', today: '2026-12-01', utcDay: '2026-12-01' });
    assert.equal(workerCalls, callsBeforeProxySkip);

    await runModeWithHandle(handle, { ...baseOpts, mode: 'reconcile', today: '2026-12-01', utcDay: '2026-12-01' });
    assert.equal(pushedTotal, 50);
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-11-30');
    assert.deepEqual(reportedCadenceDays, ['2026-11-30', undefined]);

    await runModeWithHandle(handle, { ...baseOpts, mode: 'reconcile', today: '2026-12-02', utcDay: '2026-12-02' });
    assert.equal(pushedTotal, 60);
    assert.equal(hasDeferredReconcileWork(handle, '2026-12-02'), false);
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-11-30');

    const callsWhenEmpty = workerCalls;
    await runModeWithHandle(handle, { ...baseOpts, mode: 'reconcile', today: '2026-12-02', utcDay: '2026-12-02' });
    assert.equal(workerCalls, callsWhenEmpty);

    handle.sqlite
      .prepare("UPDATE local_raw SET status = 'removed', reason = 'removed upstream (2 consecutive misses)' WHERE external_id = 'tm-cap-000'")
      .run();
    assert.equal(hasDeferredReconcileWork(handle, '2026-12-02'), true);

    await runModeWithHandle(handle, { ...baseOpts, mode: 'reconcile', today: '2026-12-02', utcDay: '2026-12-02' });
    assert.equal(rejectedTotal, 1);
    assert.equal(hasDeferredReconcileWork(handle, '2026-12-02'), false);
    assert.equal(getLocalMeta(handle.sqlite, 'last_seed_day'), '2026-11-30');
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('daySeries excludes future-dated posts and bounds idx_posts_created scan', async () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    applyAllMigrations(sqlite);
    sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','seed','tok','user',1)").run();
    const now = Date.now();
    const ins = sqlite.prepare(
      `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date)
       VALUES (?, 'u1', 'photo', 52.23, 21.01, 'Event', 'approved', ?, 'events', ?)`,
    );
    ins.run('past-1', now - 2 * 86_400_000, addDaysWarsaw(todayWarsaw(), -2));
    ins.run('past-2', now - 60_000, todayWarsaw());
    ins.run('future-1', now + 10 * 86_400_000, addDaysWarsaw(todayWarsaw(), 10));
    ins.run('future-2', now + 300 * 86_400_000, addDaysWarsaw(todayWarsaw(), 300));

    const db = makeSqliteD1(sqlite);
    const series = await daySeries(db, 'posts', 'created_at', now - 14 * 86_400_000);
    const total = series.reduce((acc, row) => acc + row.n, 0);
    assert.equal(total, 2);

    const plan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT date(created_at/1000,'unixepoch','+1 hours') AS d, COUNT(*) AS n
         FROM posts WHERE created_at>=? AND created_at<=? GROUP BY d ORDER BY d`,
      )
      .all(now - 14 * 86_400_000, now) as Array<{ detail?: string }>;
    const details = plan.map((r) => r.detail ?? '').join(' | ');
    assert.ok(details.includes('idx_posts_created'), `expected idx_posts_created in plan: ${details}`);
    assert.ok(details.includes('created_at>? AND created_at<?'), `expected bounded range scan in plan: ${details}`);
  } finally {
    sqlite.close();
  }
});

test('GET /stories sets Vary: Authorization and omits Cache-Control whenever Authorization header is present', async () => {
  clearTagCountsCache();
  const sqlite = new DatabaseSync(':memory:');
  try {
    applyAllMigrations(sqlite);
    sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','dev-1','valid-tok','user',1)").run();
    const today = todayWarsaw();
    const d1 = addDaysWarsaw(today, 5);
    const d2 = addDaysWarsaw(today, 15);
    sqlite
      .prepare(
        `INSERT INTO posts (id, user_id, type, lat, lng, geo_tile, description, status, created_at, category, event_date, tags, showtimes)
         VALUES ('ev-a', 'u1', 'photo', 52.23, 21.01, '104:42', 'Gig: 20:00, Klub', 'approved', ?, 'events', ?, '["muzyka"]', '["20:00"]')`,
      )
      .run(Date.now(), d1);

    const env = { DB: makeSqliteD1(sqlite) } as unknown as Env;

    const rangeAnon = await storiesRoutes.request(`/?city=warszawa&from=${d1}&to=${d2}`, {}, env);
    assert.equal(rangeAnon.status, 200);
    assert.equal(rangeAnon.headers.get('Vary'), 'Authorization');
    assert.equal(rangeAnon.headers.get('Cache-Control'), 'public, s-maxage=300');

    const rangeAuthed = await storiesRoutes.request(
      `/?city=warszawa&from=${d1}&to=${d2}`,
      { headers: { Authorization: 'Bearer valid-tok' } },
      env,
    );
    assert.equal(rangeAuthed.status, 200);
    assert.equal(rangeAuthed.headers.get('Vary'), 'Authorization');
    assert.equal(rangeAuthed.headers.get('Cache-Control'), null);

    const rangeBadToken = await storiesRoutes.request(
      `/?city=warszawa&from=${d1}&to=${d2}`,
      { headers: { Authorization: 'Bearer invalid-tok' } },
      env,
    );
    assert.equal(rangeBadToken.status, 200);
    assert.equal(rangeBadToken.headers.get('Vary'), 'Authorization');
    assert.equal(rangeBadToken.headers.get('Cache-Control'), null);

    const rangeBasic = await storiesRoutes.request(
      `/?city=warszawa&from=${d1}&to=${d2}`,
      { headers: { Authorization: 'Basic abc' } },
      env,
    );
    assert.equal(rangeBasic.status, 200);
    assert.equal(rangeBasic.headers.get('Vary'), 'Authorization');
    assert.equal(rangeBasic.headers.get('Cache-Control'), null);

    const dayAnon = await storiesRoutes.request(`/?city=warszawa&day=${d1}`, {}, env);
    assert.equal(dayAnon.status, 200);
    assert.equal(dayAnon.headers.get('Vary'), 'Authorization');
    assert.equal(dayAnon.headers.get('Cache-Control'), 'public, s-maxage=300');

    const dayBadAuth = await storiesRoutes.request(
      `/?city=warszawa&day=${d1}`,
      { headers: { Authorization: 'Bearer invalid-tok' } },
      env,
    );
    assert.equal(dayBadAuth.status, 200);
    assert.equal(dayBadAuth.headers.get('Vary'), 'Authorization');
    assert.equal(dayBadAuth.headers.get('Cache-Control'), null);

    const liveAnon = await storiesRoutes.request('/?city=warszawa', {}, env);
    assert.equal(liveAnon.status, 200);
    assert.equal(liveAnon.headers.get('Vary'), 'Authorization');
    assert.equal(liveAnon.headers.get('Cache-Control'), null);
  } finally {
    clearTagCountsCache();
    sqlite.close();
  }
});

function installPriorityMockFetch(pushedExternalIds: string[]): () => void {
  const prevFetch = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/upsert')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { posts?: Array<{ externalId: string }>; rejects?: unknown[] };
      const posts = body.posts ?? [];
      pushedExternalIds.push(...posts.map((p) => p.externalId));
      return new Response(JSON.stringify({ ok: true, inserted: posts.length, updated: 0, rejected: body.rejects?.length ?? 0 }), {
        status: 200,
      });
    }
    if (url.endsWith('/admin/seed/report')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = prevFetch;
  };
}

async function stagePriorityRow(
  handle: ReturnType<typeof openLocalDb>,
  venueSession: VenueSession,
  day: string,
  provider: ProviderId,
  externalId: string,
  title: string,
): Promise<void> {
  const candidate = makeCandidate({
    source: provider,
    externalId,
    title,
    venue: `Venue ${externalId}`,
    startMs: warsawMidnightMs(day) + 19 * 3_600_000,
  });
  await writeRawRows(handle.d1, { day, batchId: 'b-prio', unitId: `u-${externalId}`, provider, candidates: [candidate] }, 50, venueSession);
}

test('matchesProviderFilter and listPendingDaysForFilter partition cinema and non-cinema days', async () => {
  assert.equal(matchesProviderFilter(ProviderId.HELIOS, 'all'), true);
  assert.equal(matchesProviderFilter(ProviderId.HELIOS, 'cinema'), true);
  assert.equal(matchesProviderFilter(ProviderId.HELIOS, 'non-cinema'), false);
  assert.equal(matchesProviderFilter(ProviderId.MULTIKINO, 'cinema'), true);
  assert.equal(matchesProviderFilter(ProviderId.CINEMACITY, 'cinema'), true);
  assert.equal(matchesProviderFilter(ProviderId.TICKETMASTER, 'non-cinema'), true);
  assert.equal(matchesProviderFilter(ProviderId.TICKETMASTER, 'cinema'), false);

  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    const today = '2026-12-01';
    await stagePriorityRow(handle, venueSession, today, ProviderId.HELIOS, 'h-d0', 'Film 0');
    await stagePriorityRow(handle, venueSession, addDaysWarsaw(today, 2), ProviderId.TICKETMASTER, 'tm-d2', 'Gig 2');
    await stagePriorityRow(handle, venueSession, addDaysWarsaw(today, 4), ProviderId.MULTIKINO, 'mk-d4', 'Film 4');
    await stagePriorityRow(handle, venueSession, addDaysWarsaw(today, 30), ProviderId.EBILET, 'eb-d30', 'Show 30');

    assert.deepEqual(listPendingDaysForFilter(handle, today, 'all', addDaysWarsaw(today, 2)), ['2026-12-01', '2026-12-03']);
    assert.deepEqual(listPendingDaysForFilter(handle, today, 'non-cinema'), ['2026-12-03', '2026-12-31']);
    assert.deepEqual(listPendingDaysForFilter(handle, today, 'cinema'), ['2026-12-01', '2026-12-05']);
  } finally {
    handle.close();
  }
});

test('reconcile prioritizes near-term (today..today+2) and +365d non-cinema ahead of today+4 cinema', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-reconcile-prio-'));
  const pushedExternalIds: string[] = [];
  const restoreFetch = installPriorityMockFetch(pushedExternalIds);

  try {
    const venueSession = new VenueSession(handle.d1);
    const today = '2026-12-01';
    const d2 = addDaysWarsaw(today, 2);
    const d4 = addDaysWarsaw(today, 4);
    const d30 = addDaysWarsaw(today, 30);

    await stagePriorityRow(handle, venueSession, today, ProviderId.HELIOS, 'helios-d0', 'Near Film 0');
    await stagePriorityRow(handle, venueSession, today, ProviderId.TICKETMASTER, 'tm-d0', 'Near Gig 0');
    await stagePriorityRow(handle, venueSession, d2, ProviderId.CINEMACITY, 'cc-d2', 'Near Film 2');
    await stagePriorityRow(handle, venueSession, d4, ProviderId.GOING, 'going-d4', 'Mid Gig 4');
    await stagePriorityRow(handle, venueSession, d4, ProviderId.MULTIKINO, 'mk-d4', 'Mid Film 4a');
    await stagePriorityRow(handle, venueSession, d4, ProviderId.HELIOS, 'helios-d4', 'Mid Film 4b');
    await stagePriorityRow(handle, venueSession, d30, ProviderId.EBILET, 'ebilet-d30', 'Far Gig 30a');
    await stagePriorityRow(handle, venueSession, d30, ProviderId.KUPBILECIK, 'kup-d30', 'Far Gig 30b');

    const baseOpts = {
      mode: 'reconcile' as const,
      env: {},
      base: 'http://worker.local',
      token: 'seed-tok',
      adminSecret: '',
      stateDir,
      providerFilter: null,
      maxPush: 6,
    };

    await runModeWithHandle(handle, { ...baseOpts, force: true, today, utcDay: today });

    assert.deepEqual(pushedExternalIds.slice(0, 3).sort(), ['cc-d2', 'helios-d0', 'tm-d0']);
    assert.equal(pushedExternalIds[3], 'going-d4');
    assert.deepEqual(pushedExternalIds.slice(4, 6).sort(), ['ebilet-d30', 'kup-d30']);
    assert.equal(pushedExternalIds.length, 6);

    const skippedCinema = (
      handle.sqlite
        .prepare("SELECT external_id, status, pushed_hash FROM local_raw WHERE day = ? AND provider IN ('multikino', 'helios') ORDER BY external_id ASC")
        .all(d4) as Array<{ external_id: string; status: string; pushed_hash: string | null }>
    ).map((r) => ({ ...r }));
    assert.deepEqual(skippedCinema, [
      { external_id: 'helios-d4', status: 'winner', pushed_hash: null },
      { external_id: 'mk-d4', status: 'winner', pushed_hash: null },
    ]);
    assert.equal(hasDeferredReconcileWork(handle, today), true);

    await runModeWithHandle(handle, { ...baseOpts, force: false, today, utcDay: addDaysWarsaw(today, 1) });

    assert.equal(pushedExternalIds.length, 8);
    assert.deepEqual(pushedExternalIds.slice(6).sort(), ['helios-d4', 'mk-d4']);
    const drainedCinema = handle.sqlite
      .prepare("SELECT external_id, status, pushed_hash FROM local_raw WHERE day = ? AND provider IN ('multikino', 'helios') ORDER BY external_id ASC")
      .all(d4) as Array<{ external_id: string; status: string; pushed_hash: string | null }>;
    assert.equal(drainedCinema.length, 2);
    assert.equal(drainedCinema[0]?.status, 'done');
    assert.ok(drainedCinema[0]?.pushed_hash);
    assert.equal(drainedCinema[1]?.status, 'done');
    assert.ok(drainedCinema[1]?.pushed_hash);
    assert.equal(hasDeferredReconcileWork(handle, today), false);
  } finally {
    restoreFetch();
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});
