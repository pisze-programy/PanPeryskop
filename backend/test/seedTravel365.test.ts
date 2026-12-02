import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import {
  clampPlacesDay,
  decodeEventsCursor,
  encodeEventsCursor,
  reachCacheKey,
  travelRoutes,
} from '../src/api/travel';
import { vpsAdminRoutes } from '../src/api/vpsAdmin';
import { CONFIG } from '../src/config/index';
import { addDaysWarsaw, todayWarsaw, warsawMidnightMs } from '../src/seed/core/dates';
import {
  diffTravelEvents,
  loadLocalTravelHashes,
  openLocalDb,
  pruneLocalTravelEvents,
  recordLocalTravelPushed,
  replaceLocalTravelEvents,
  travelEventHash,
} from '../src/seed/executors/vps/localDb';
import { isMainModule, syncTravelEventsToWorker } from '../src/seed/executors/vps/travelCli';
import { destinationsFrom } from '../src/travel/airports';
import { cityBreakForDay, clearCitiesCache } from '../src/travel/cities';
import { fetchEspnRange, type EspnEvent } from '../src/travel/espn';
import {
  dedupeAgainstWorldsmarathons,
  fetchMaratonyPolskieRange,
  MARATONYPOLSKIE_TRAVEL_PROVIDER,
} from '../src/travel/maratonypolskieTravel';
import { haversineKm, isAirportNearbyEvent, isWithinDeltaBox } from '../src/travel/reachability';
import {
  decodePackedSchedule,
  epochDay,
  isPastPublishedSchedule,
  maskHasEpochDay,
  packMask,
  windowHasFlightsEpochDay,
} from '../src/travel/routeDays';
import type { TravelEvent, TravelManifest } from '../src/travel/store';
import {
  fetchWorldsmarathonsRange,
  monthlyRanges,
  parseWorldsmarathonsPayload,
  type WmEvent,
} from '../src/travel/worldsmarathons';

function applyMigrations(sqlite: DatabaseSync): void {
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

function createSqliteD1(sqlite: DatabaseSync): D1Database {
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
  const db = {
    prepare: (sql: string) => {
      const ps = sqlite.prepare(sql);
      const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
      return {
        bind: (...args: unknown[]) => bound(ps, isSelect, args),
        run: () => bound(ps, isSelect, []).run(),
        first: () => bound(ps, isSelect, []).first(),
        all: () => bound(ps, isSelect, []).all(),
      };
    },
    batch: async (stmts: D1PreparedStatement[]) => {
      sqlite.exec('BEGIN');
      try {
        const res = stmts.map((s) => (s as unknown as { _execSync: () => unknown })._execSync());
        sqlite.exec('COMMIT');
        return res;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    withSession: () => db,
  };
  return db as unknown as D1Database;
}

test('travel config uses 365d horizon, 30d routeDays TTL, 400d API window, and 90d places clamp', () => {
  assert.equal(CONFIG.travel.backfillDays, 365);
  assert.equal(CONFIG.travel.routeDays.horizonDays, 365);
  assert.equal(CONFIG.travel.routeDays.ttlMs, 30 * 86_400_000);
  assert.equal(CONFIG.travel.api.maxWindowMs, 400 * 86_400_000);
  assert.equal(CONFIG.travel.api.defaultLimit, 300);
  assert.equal(CONFIG.travel.api.maxLimit, 500);
  const today = todayWarsaw();
  assert.equal(clampPlacesDay(addDaysWarsaw(today, 200)), addDaysWarsaw(today, 90));
});

test('parseWorldsmarathonsPayload filters noise, recovers missing geo, fixes URLs, and dedupes', async () => {
  const rows: WmEvent[] = [
    {
      id: 'swiss-mountain-2027',
      title: 'Swiss Mountain Marathon',
      city: 'Zurich',
      country: 'Switzerland',
      countryCode: 'CH',
      dateNextRaceLocal: '2027-07-04T00:00:00',
      website: 'https:///www.mountainmarathon.ch',
      geoStartPoint: { coordinates: [8.54, 47.37] },
      ...({ activationStatus: 'inactive', isRaceDayPassed: true } as Record<string, unknown>),
    },
    {
      id: 'maraton-warszawski',
      title: 'Warsaw Marathon',
      city: 'Warszawa',
      country: 'Poland',
      countryCode: 'PL',
      dateNextRaceLocal: '2027-09-26T00:00:00',
      website: 'https://nnmaratonwarszawski.com',
    },
    {
      id: 'ahotu-worlds-marathons-marketplace-api-test',
      title: 'Ahotu API test',
      city: 'Paris',
      country: 'France',
      countryCode: 'FR',
      dateNextRaceLocal: '2027-06-01T00:00:00',
      geoStartPoint: { coordinates: [2.35, 48.85] },
    },
    {
      id: 'ultraswim-greece',
      title: 'UltraSwim 33.3 Greece',
      city: 'Athens',
      country: 'Greece',
      countryCode: 'GR',
      dateNextRaceLocal: '2027-05-10T00:00:00',
      geoStartPoint: { coordinates: [23.72, 37.98] },
    },
    {
      id: 'greatman-triathlon-kornik',
      title: 'GREATMAN Triathlon - Kórnik',
      city: 'Kórnik',
      country: 'Poland',
      countryCode: 'PL',
      dateNextRaceLocal: '2027-07-25T00:00:00',
      geoStartPoint: { coordinates: [17.09, 52.24] },
    },
    {
      id: 'past-race',
      title: 'Old Marathon',
      city: 'Berlin',
      country: 'Germany',
      countryCode: 'DE',
      dateNextRaceLocal: '2026-10-01T00:00:00',
      geoStartPoint: { coordinates: [13.4, 52.52] },
    },
    {
      id: 'jersey-run',
      title: 'Jersey Half',
      city: 'St Helier',
      country: 'Jersey',
      countryCode: 'JE',
      dateNextRaceLocal: '2027-06-15T00:00:00',
      geoStartPoint: { coordinates: [-2.1, 49.18] },
    },
    {
      id: 'vilnius-trail-1',
      title: 'Vilnius Trail Run',
      city: 'Vilnius',
      country: 'Lithuania',
      countryCode: 'LT',
      dateNextRaceLocal: '2027-05-01T00:00:00',
      geoStartPoint: { coordinates: [25.27, 54.68] },
    },
    {
      id: 'vilnius-trail-2',
      title: 'Vilnius Trail Run',
      city: 'Vilnius',
      country: 'Lithuania',
      countryCode: 'LT',
      dateNextRaceLocal: '2027-05-01T00:00:00',
      geoStartPoint: { coordinates: [25.27, 54.68] },
    },
  ];

  const parsed = await parseWorldsmarathonsPayload({ results: rows }, { minDay: '2026-11-30', skipNetwork: true });
  assert.equal(parsed.stats.raw, 9);
  assert.equal(parsed.stats.droppedNonEu, 1);
  assert.equal(parsed.stats.droppedTest, 1);
  assert.equal(parsed.stats.droppedMultisport, 2);
  assert.equal(parsed.stats.droppedPast, 1);
  assert.equal(parsed.stats.droppedDuplicate, 1);
  assert.equal(parsed.stats.geoRecovered, 1);
  assert.equal(parsed.stats.kept, 3);
  assert.equal(parsed.events.find((e) => e.externalId === 'swiss-mountain-2027')?.link, 'https://www.mountainmarathon.ch');
  assert.ok(parsed.events.some((e) => e.externalId === 'maraton-warszawski'));
});

test('fetchWorldsmarathonsRange spans 13 monthly queries and bisects truncated responses', async () => {
  const ranges = monthlyRanges('2026-12-01', '2027-12-01');
  assert.equal(ranges.length, 13);
  assert.deepEqual(ranges[0], { from: '2026-12-01', to: '2026-12-31' });
  assert.deepEqual(ranges[12], { from: '2027-12-01', to: '2027-12-01' });

  const calls: Array<{ from: string; to: string }> = [];
  const events = await fetchWorldsmarathonsRange('2027-05-01', '2027-05-31', {
    skipNetwork: true,
    fetchWindow: async (from, to) => {
      calls.push({ from, to });
      if (from === '2027-05-01' && to === '2027-05-31') {
        return {
          count: 1500,
          results: [{ id: 'trunc', title: 'Truncated', city: 'Rome', country: 'Italy', countryCode: 'IT', dateNextRaceLocal: '2027-05-10T00:00:00', geoStartPoint: { coordinates: [12.5, 41.9] } }],
        };
      }
      return {
        count: 1,
        results: [{ id: `race-${from}`, title: `Race ${from}`, city: 'Rome', country: 'Italy', countryCode: 'IT', dateNextRaceLocal: `${from}T00:00:00`, geoStartPoint: { coordinates: [12.5, 41.9] } }],
      };
    },
  });
  assert.equal(calls.length, 3);
  assert.equal(events.length, 2);
});

test('fetchMaratonyPolskieRange emits Polish TravelEvents and dedupes against World\'s Marathons PL races', async () => {
  const wmPoland: TravelEvent[] = [
    {
      provider: 'worldsmarathons',
      externalId: 'maraton-warszawski',
      title: 'Warsaw Marathon',
      lat: 52.2297,
      lng: 21.0122,
      city: 'Warszawa',
      country: 'Poland',
      startMs: warsawMidnightMs('2027-09-26'),
      tag: 'biegi',
      link: 'https://nnmaratonwarszawski.com',
      meta: JSON.stringify({ distance: 'Marathon', countryCode: 'PL' }),
    },
  ];

  const events = await fetchMaratonyPolskieRange('2027-09-01', '2027-09-30', {
    skipNetwork: true,
    worldsmarathonsEvents: wmPoland,
    fetchMonth: async () => [
      { code: '1001', dates: ['2027-09-26'], city: 'Warszawa', distance: '42.195 km', name: '49. Maraton Warszawski' },
      { code: '1002', dates: ['2027-09-26'], city: 'Warszawa', distance: '5 km', name: 'Bieg na Piątkę Warszawa' },
      { code: '1003', dates: ['2027-09-12'], city: 'Kraków', distance: '10 km', name: 'Bieg Trzech Kopców' },
    ],
  });

  assert.equal(events.length, 2);
  assert.deepEqual(events.map((e) => e.externalId), ['1002', '1003']);
  assert.ok(events.every((e) => e.provider === MARATONYPOLSKIE_TRAVEL_PROVIDER && e.tag === 'biegi'));
  const directDedupe = dedupeAgainstWorldsmarathons(events, wmPoland);
  assert.equal(directDedupe.length, 2);
});

test('fetchEspnRange merges per-league yearly fixtures and 14-day near sweep with crest IDs intact', async () => {
  const leagueCalls: string[] = [];
  const dayCalls: string[] = [];
  const sampleMatch = (id: string, date: string): EspnEvent => ({
    id,
    uid: 's:600~l:700~e:' + id,
    date,
    links: [{ rel: ['summary'], href: `https://espn.com/${id}` }],
    competitions: [
      {
        venue: { fullName: 'Emirates Stadium', address: { city: 'London', country: 'England' } },
        competitors: [
          { team: { id: '359', displayName: 'Arsenal', abbreviation: 'ARS', logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png' } },
          { team: { id: '363', displayName: 'Chelsea', abbreviation: 'CHE', logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/363.png' } },
        ],
      },
    ],
  });

  const events = await fetchEspnRange('2026-12-01', '2027-06-30', {
    leagueSlugs: ['eng.1', 'esp.1'],
    nearTermDays: 2,
    resolveGeo: async () => ({ lat: 51.5549, lng: -0.1084 }),
    fetchLeagueYear: async (slug, year) => {
      leagueCalls.push(`${slug}:${year}`);
      if (slug === 'eng.1' && year === 2027) return [sampleMatch('m2027', '2027-04-17T15:00:00Z')];
      if (slug === 'eng.1' && year === 2026) return [sampleMatch('m2026', '2026-12-02T19:45:00Z')];
      return [];
    },
    fetchDayRaw: async (day) => {
      dayCalls.push(day);
      return [sampleMatch('m2026', '2026-12-02T19:45:00Z'), sampleMatch('mcup', '2026-12-01T20:00:00Z')];
    },
  });

  assert.equal(leagueCalls.length, 4);
  assert.deepEqual(dayCalls, ['2026-12-01', '2026-12-02']);
  assert.deepEqual(events.map((e) => e.externalId).sort(), ['m2026', 'm2027', 'mcup']);
  const meta2027 = JSON.parse(events.find((e) => e.externalId === 'm2027')!.meta!);
  assert.equal(meta2027.homeId, '359');
  assert.equal(meta2027.awayId, '363');
});

test('fetchEspnRange streams league tasks then near days sequentially, filters minMs..maxMs, and preserves fields', async () => {
  let inFlight = 0;
  let maxInFlight = 0;
  const order: string[] = [];
  const makeMatch = (id: string, date: string): EspnEvent => ({
    id,
    uid: `s:600~l:700~e:${id}`,
    date,
    links: [{ rel: ['summary'], href: `https://espn.com/${id}` }],
    competitions: [
      {
        venue: { fullName: 'Emirates Stadium', address: { city: 'London', country: 'England' } },
        competitors: [
          {
            team: {
              id: '359',
              displayName: 'Arsenal',
              abbreviation: 'ARS',
              color: 'EF0107',
              logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/359.png',
            },
          },
          {
            team: {
              id: '363',
              displayName: 'Chelsea',
              abbreviation: 'CHE',
              color: '034694',
              logo: 'https://a.espncdn.com/i/teamlogos/soccer/500/363.png',
            },
          },
        ],
      },
    ],
  });
  const trackSequential = async <T>(label: string, produce: () => T): Promise<T> => {
    inFlight += 1;
    maxInFlight = Math.max(maxInFlight, inFlight);
    order.push(label);
    await Promise.resolve();
    const value = produce();
    inFlight -= 1;
    return value;
  };
  const leagueFixtures: Record<string, EspnEvent[]> = {
    'eng.1:2026': [
      makeMatch('before-min', '2026-11-30T22:59:59Z'),
      makeMatch('kept-league', '2026-12-01T18:00:00Z'),
      makeMatch('', '2026-12-01T19:00:00Z'),
    ],
    'esp.1:2026': [
      makeMatch('kept-league', '2026-12-01T18:00:00Z'),
      makeMatch('after-max', '2026-12-02T23:00:00Z'),
    ],
  };

  const events = await fetchEspnRange('2026-12-01', '2026-12-02', {
    leagueSlugs: ['eng.1', 'esp.1'],
    nearTermDays: 2,
    resolveGeo: async () => ({ lat: 51.5549, lng: -0.1084 }),
    fetchLeagueYear: (slug, year) => trackSequential(`league:${slug}:${year}`, () => leagueFixtures[`${slug}:${year}`] ?? []),
    fetchDayRaw: (day) =>
      trackSequential(`day:${day}`, () => [
        makeMatch('kept-league', '2026-12-01T18:00:00Z'),
        makeMatch(`near-${day}`, `${day}T20:00:00Z`),
      ]),
  });

  assert.equal(maxInFlight, 1);
  assert.deepEqual(order, ['league:eng.1:2026', 'league:esp.1:2026', 'day:2026-12-01', 'day:2026-12-02']);
  assert.deepEqual(
    events.map((e) => e.externalId),
    ['kept-league', 'near-2026-12-01', 'near-2026-12-02'],
  );
  const kept = events[0];
  assert.equal(kept.provider, 'espn');
  assert.equal(kept.title, 'Arsenal vs Chelsea');
  assert.equal(kept.city, 'London');
  assert.equal(kept.country, 'England');
  assert.equal(kept.lat, 51.5549);
  assert.equal(kept.lng, -0.1084);
  assert.equal(kept.startMs, Date.parse('2026-12-01T18:00:00Z'));
  assert.equal(kept.tag, 'pilka-nozna');
  assert.match(kept.link ?? '', /^https:\/\/www\.google\.com\/search\?/);
  const meta = JSON.parse(kept.meta!);
  assert.equal(meta.venue, 'Emirates Stadium');
  assert.equal(meta.homeCode, 'ARS');
  assert.equal(meta.awayCode, 'CHE');
  assert.equal(meta.homeColor, 'EF0107');
  assert.equal(meta.awayColor, '034694');
  assert.equal(meta.homeId, '359');
  assert.equal(meta.awayId, '363');
  assert.equal(meta.matchUrl, 'https://espn.com/kept-league');
});

test('zero-alloc PackedSchedule bitmask and lat/lng delta box match exact boundary rules', () => {
  const start = epochDay('2026-11-30');
  const mask = packMask(['2026-12-14', '2026-12-16', '2027-04-01'], start, 365);
  const schedule = decodePackedSchedule(mask, start, 365);
  assert.equal(schedule.lastFlightDay, epochDay('2027-04-01'));
  assert.equal(maskHasEpochDay(schedule, epochDay('2026-12-14')), true);
  assert.equal(maskHasEpochDay(schedule, epochDay('2026-12-15')), false);
  assert.equal(windowHasFlightsEpochDay(schedule, epochDay('2026-12-15')), true);
  assert.equal(isPastPublishedSchedule(schedule, epochDay('2027-02-01')), false);
  assert.equal(isPastPublishedSchedule(schedule, epochDay('2027-09-15')), true);

  const highLatOrigin = { lat: 69.6492, lng: 18.9553 };
  const nearHighLat = { lat: 69.6492, lng: 23.5 };
  assert.ok(haversineKm(highLatOrigin.lat, highLatOrigin.lng, nearHighLat.lat, nearHighLat.lng) < 200);
  assert.equal(isWithinDeltaBox(highLatOrigin.lat, highLatOrigin.lng, nearHighLat.lat, nearHighLat.lng), true);
  assert.equal(isAirportNearbyEvent(highLatOrigin, nearHighLat), true);
});

async function fetchAllEventsPages(
  db: D1Database,
  cursor: string | null = null,
  acc: Array<{ external_id: string; scheduleConfirmed?: boolean }> = [],
  pages = 0,
): Promise<{ events: Array<{ external_id: string; scheduleConfirmed?: boolean }>; pages: number }> {
  const qs = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
  const res = await travelRoutes.request(
    `http://test/events?origins=WAW&from=2026-12-01&to=2027-12-01&limit=2${qs}`,
    {},
    { DB: db } as unknown as Env,
  );
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('Cache-Control'), 'public, max-age=900');
  const body = (await res.json()) as {
    events: Array<{ external_id: string; scheduleConfirmed?: boolean }>;
    next_cursor: string | null;
    has_more: boolean;
  };
  const nextAcc = [...acc, ...body.events];
  if (!body.has_more || !body.next_cursor) return { events: nextAcc, pages: pages + 1 };
  return fetchAllEventsPages(db, body.next_cursor, nextAcc, pages + 1);
}

test('GET /travel/events paginates without duplicates/gaps, falls back past schedule, quantizes cache, and sets Cache-Control', async () => {
  clearCitiesCache();
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const db = createSqliteD1(sqlite);

  const start = epochDay('2026-11-30');
  const wawDests = destinationsFrom('WAW');
  const rome = wawDests.find((d) => d.iata === 'CIA' || d.iata === 'FCO') ?? wawDests[0];
  assert.ok(rome);
  const carrier = [...rome.providers][0];

  sqlite
    .prepare(
      `INSERT INTO route_days (origin, dest, carrier, horizon_start, horizon_days, mask, fetched_at)
       VALUES (?, ?, ?, ?, 365, ?, ?)`,
    )
    .run('WAW', rome.iata, carrier, start, packMask(['2026-12-14', '2026-12-16', '2027-03-20'], start, 365), Date.now());

  const insertEv = sqlite.prepare(
    `INSERT INTO travel_events (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, meta, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 1)`,
  );
  insertEv.run('espn', 'near-ok', 'Near Match', rome.lat, rome.lng, rome.city, rome.country, Date.parse('2026-12-15T18:00:00Z'), 'pilka-nozna', 'https://espn.com/1', null);
  insertEv.run('espn', 'near-drop', 'Near No Flight', rome.lat, rome.lng, rome.city, rome.country, Date.parse('2026-12-25T18:00:00Z'), 'pilka-nozna', 'https://espn.com/2', null);
  insertEv.run('worldsmarathons', 'far-1', 'Far Race 1', rome.lat, rome.lng, rome.city, rome.country, Date.parse('2027-09-15T08:00:00Z'), 'biegi', 'https://example.com/r1', null);
  insertEv.run('worldsmarathons', 'far-2', 'Far Race 2', rome.lat, rome.lng, rome.city, rome.country, Date.parse('2027-10-10T08:00:00Z'), 'biegi', 'https://example.com/r2', null);

  const cursorToken = encodeEventsCursor(1700000000000, 'espn', 'id|with|pipe');
  assert.deepEqual(decodeEventsCursor(cursorToken), { startMs: 1700000000000, provider: 'espn', externalId: 'id|with|pipe' });
  assert.equal(decodeEventsCursor('not-valid-base64!!!'), null);

  const k1 = reachCacheKey(['WAW', 'KRK'], Date.parse('2026-12-01T01:23:45Z'), Date.parse('2027-12-01T14:55:00Z'), 'p1');
  const k2 = reachCacheKey(['KRK', 'WAW'], Date.parse('2026-12-01T22:10:00Z'), Date.parse('2027-12-01T00:00:01Z'), 'p1');
  assert.equal(k1, k2);

  const { events: collected, pages } = await fetchAllEventsPages(db);
  assert.equal(pages, 2);
  assert.deepEqual(
    collected.map((e) => [e.external_id, e.scheduleConfirmed]),
    [
      ['near-ok', true],
      ['far-1', false],
      ['far-2', false],
    ],
  );

  const authed = await travelRoutes.request(
    'http://test/events?from=2026-12-01&to=2027-12-01&limit=2',
    { headers: { Authorization: 'Bearer secret' } },
    { DB: db } as unknown as Env,
  );
  assert.equal(authed.status, 200);
  assert.equal(authed.headers.get('Cache-Control'), null);

  const badCursor = await travelRoutes.request(
    'http://test/events?from=2026-12-01&to=2027-12-01&cursor=***',
    {},
    { DB: db } as unknown as Env,
  );
  assert.equal(badCursor.status, 400);

  sqlite
    .prepare(
      `INSERT INTO travel_cities (id, name, name_pl, country, country_code, lat, lng, band_rank, cost_usd, population, airports, image_url, image_large_url, nearby, next, similar, facts, updated_at)
       VALUES ('rome-italy', 'Rome', 'Rzym', 'Italy', 'IT', 41.9, 12.5, 2, 1500, 2800000, ?, 'https://x/1.jpg', 'https://x/2.jpg', '[]', '[]', '[]', '{}', 1)`,
    )
    .run(JSON.stringify([rome.iata]));
  const cityFar = await cityBreakForDay(db, ['WAW'], '2027-09-15');
  const romeCity = cityFar.cities.find((c) => c.id === 'rome-italy');
  assert.equal(romeCity?.reachable, true);
  assert.equal(romeCity?.scheduleConfirmed, false);

  clearCitiesCache();
  sqlite.close();
});

test('localDb hash-diff, replaceLocalTravelEvents hash preservation, isMainModule realpath, and vpsAdmin syncTs guard', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const ev: TravelEvent = {
      provider: 'worldsmarathons',
      externalId: 'wm-2027-1',
      title: 'Rome Marathon 2027',
      lat: 41.9,
      lng: 12.5,
      city: 'Rome',
      country: 'Italy',
      startMs: Date.parse('2027-03-21T08:00:00Z'),
      tag: 'biegi',
      link: 'https://romamarathon.com',
      meta: '{"distance":"Marathon"}',
    };
    const manifest: TravelManifest = { provider: 'worldsmarathons', runType: 'replenish', days: ['2027-03-21'], events: [ev] };
    let postCalls = 0;
    const sender = async () => {
      postCalls += 1;
    };

    const run1 = await syncTravelEventsToWorker(handle, 'http://local', 'sec', manifest, { sender });
    assert.equal(run1.pushed, 1);
    assert.equal(run1.unchanged, 0);
    assert.equal(postCalls, 1);

    const run2 = await syncTravelEventsToWorker(handle, 'http://local', 'sec', manifest, { sender });
    assert.equal(run2.pushed, 0);
    assert.equal(run2.unchanged, 1);
    assert.equal(postCalls, 1);

    replaceLocalTravelEvents(handle.sqlite, [
      {
        provider: ev.provider,
        external_id: ev.externalId,
        title: ev.title,
        lat: ev.lat,
        lng: ev.lng,
        city: ev.city,
        country: ev.country,
        start_ms: ev.startMs,
        tag: ev.tag,
        link: ev.link,
        meta: ev.meta ?? null,
      },
    ]);
    assert.equal(loadLocalTravelHashes(handle.sqlite, 'worldsmarathons').get(ev.externalId), travelEventHash(ev));

    const updatedEv = { ...ev, title: 'Rome Marathon 2027 Updated' };
    const diff = diffTravelEvents([updatedEv], loadLocalTravelHashes(handle.sqlite, 'worldsmarathons'));
    assert.equal(diff.toPush.length, 1);
    recordLocalTravelPushed(handle.sqlite, diff.toPush);
    assert.equal(pruneLocalTravelEvents(handle.sqlite, Date.parse('2027-04-01T00:00:00Z')), 1);
  } finally {
    handle.close();
  }

  const tmp = mkdtempSync(join(tmpdir(), 'pp-realpath-'));
  try {
    const realFile = join(tmp, 'script.mjs');
    const linkFile = join(tmp, 'link-script.mjs');
    writeFileSync(realFile, '', 'utf8');
    symlinkSync(realFile, linkFile);
    assert.equal(isMainModule(pathToFileURL(realFile).href, linkFile), true);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }

  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const env = { DB: createSqliteD1(sqlite), ADMIN_SECRET: 'adm' } as unknown as Env;
  const headers = { Authorization: 'Bearer adm', 'Content-Type': 'application/json' };
  const seedRes = await vpsAdminRoutes.request(
    '/travel/viator/destinations',
    { method: 'POST', headers, body: JSON.stringify({ items: [{ destination_id: 1, name: 'Rome' }], syncTs: 5000 }) },
    env,
  );
  assert.equal(seedRes.status, 200);

  const missingTs = await vpsAdminRoutes.request(
    '/travel/viator/destinations',
    { method: 'POST', headers, body: JSON.stringify({ items: [], pruneMissing: true }) },
    env,
  );
  assert.equal(missingTs.status, 400);

  const futureTs = await vpsAdminRoutes.request(
    '/travel/viator/destinations',
    { method: 'POST', headers, body: JSON.stringify({ items: [], pruneMissing: true, syncTs: 999999 }) },
    env,
  );
  assert.equal(futureTs.status, 400);
  const countRow = sqlite.prepare('SELECT COUNT(*) AS n FROM viator_destinations').get() as { n: number };
  assert.equal(countRow.n, 1);
  sqlite.close();
});
