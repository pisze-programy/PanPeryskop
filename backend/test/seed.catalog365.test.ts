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
import { parseLumaEntry } from '../src/seed/providers/luma';
import { fetchMpRange, monthsInRange } from '../src/seed/providers/maratonypolskie';
import { parseMeetupNode } from '../src/seed/providers/meetup';
import { fetchResidentadvisorWindow } from '../src/seed/providers/residentadvisor';
import { fetchTicketmasterWindow } from '../src/seed/providers/ticketmaster';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { VenueSession } from '../src/seed/venues/venueStore';
import {
  createLocalGoingPlaceStore,
  createLocalMpDetailCache,
  markLocalRawPushed,
  markLocalRawSeen,
  openLocalDb,
  recordCleanCatalogSweep,
} from '../src/seed/executors/vps/localDb';
import {
  isMainModule,
  parseMaxPushArg,
  providerHorizonBounds,
  reconcileDayAndPreparePushes,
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
  assert.equal(CONFIG.seed.defaultMaxPush, 5000);

  const today = '2026-11-30';
  const helios = providerHorizonBounds(ProviderId.HELIOS, today);
  assert.equal(helios.days.length, 8);
  assert.equal(helios.bounds.toDay, '2026-12-07');

  const going = providerHorizonBounds(ProviderId.GOING, today);
  assert.equal(going.bounds.fromDay, '2026-11-30');
  assert.equal(going.bounds.toDay, '2027-11-30');

  assert.equal(parseMaxPushArg([]), 5000);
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
      `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date, tags, showtimes)
       VALUES (?, 'u1', 'photo', ?, ?, ?, 'approved', ?, ?, ?, ?, ?)`,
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
