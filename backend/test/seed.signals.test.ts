import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { VpsPostPayload } from '../src/api/vpsAdmin';
import { aggregateDayCandidates } from '../src/seed/core/aggregate';
import { parseCandidate } from '../src/seed/core/candidate';
import { warsawLocalMs, warsawMidnightMs } from '../src/seed/core/dates';
import {
  badgesFromSignals,
  computeCombinedRankScore,
  mergeSignalFlags,
  NEW_BADGE_WINDOW_MS,
  SIGNAL_FESTIVAL,
  SIGNAL_NEW_OVERRIDE,
  SIGNAL_POPULAR,
  SIGNAL_PROMOTED,
  SIGNAL_TOUR,
} from '../src/seed/core/signals';
import { ProviderId, type SeedCandidate } from '../src/seed/core/types';
import { parseEbiletProduct } from '../src/seed/providers/ebilet';
import { parseEventimRow } from '../src/seed/providers/eventim';
import {
  clearGoingPlaceCache,
  extractGoingSignals,
  fetchGoing,
  GOING_ATTRIBUTES,
  goingTags,
} from '../src/seed/providers/going';
import {
  computeKupTourCityCounts,
  kupTourSignals,
  parseKupEvent,
  parseKupStartMs,
  scanKupEvents,
} from '../src/seed/providers/kupbilecik';
import { fetchMeetupCity, parseMeetupNode } from '../src/seed/providers/meetup';
import { fetchResidentadvisorWindow, parseRaEvent } from '../src/seed/providers/residentadvisor';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { reconcileDay } from '../src/seed/reconcile';
import { VenueSession } from '../src/seed/venues/venueStore';
import { markLocalRawPushed, openLocalDb } from '../src/seed/executors/vps/localDb';
import {
  collectKupCandidatesByDay,
  computeRowSignals,
  postPayloadHash,
  pushSignalsInBatches,
  reconcileDayAndPreparePushes,
  runModeWithHandle,
  signalsPayloadHash,
  VPS_SIGNALS_BATCH,
  type PreparedSignalUpdate,
} from '../src/seed/executors/vps/seedJob';

function streamOf(text: string): ReadableStream<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  return new ReadableStream({
    start(ctrl) {
      ctrl.enqueue(bytes);
      ctrl.close();
    },
  });
}

function makeBaseCandidate(overrides: Partial<SeedCandidate> = {}): SeedCandidate {
  const day = '2026-12-20';
  return {
    source: ProviderId.GOING,
    externalId: 'going-sig-1',
    title: 'Koncert Specjalny',
    startMs: warsawMidnightMs(day) + 19 * 3_600_000,
    lat: 52.2297,
    lng: 21.0122,
    city: 'Warszawa',
    venue: 'Klub Stodoła',
    link: 'https://goingapp.pl/wydarzenie/koncert-specjalny',
    mediaUrl: 'https://cdn.example.com/poster.jpg',
    thumbUrl: 'https://cdn.example.com/thumb.jpg',
    tags: ['muzyka'],
    times: ['19:00'],
    ...overrides,
  };
}

function applyMigrationsUpTo(sqlite: DatabaseSync, maxFile: string): void {
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = readdirSync(dir)
    .filter((f) => f.endsWith('.sql') && f <= maxFile)
    .sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

function tableColumnNames(sqlite: DatabaseSync, table: string): string[] {
  const rows = sqlite.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.map((r) => r.name);
}

function tableIndexCount(sqlite: DatabaseSync, table: string): number {
  return sqlite.prepare(`PRAGMA index_list(${table})`).all().length;
}

test('0087_post_signals.sql adds 8 columns with constant defaults and 0 secondary indexes', () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    applyMigrationsUpTo(sqlite, '0086_geo_tile_and_auth_index.sql');
    sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','d1','t1','user',1)").run();
    sqlite.prepare(
      `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date)
       VALUES ('p1', 'u1', 'photo', 52.23, 21.01, 'Old', 'approved', 100, 'events', '2026-12-20')`,
    ).run();

    const postsIdxBefore = tableIndexCount(sqlite, 'posts');
    const rawIdxBefore = tableIndexCount(sqlite, 'seed_raw');

    const sql0087 = readFileSync(join(import.meta.dirname, '..', 'migrations', '0087_post_signals.sql'), 'utf8');
    sqlite.exec(sql0087);

    assert.equal(tableIndexCount(sqlite, 'posts'), postsIdxBefore);
    assert.equal(tableIndexCount(sqlite, 'seed_raw'), rawIdxBefore);

    const postCols = tableColumnNames(sqlite, 'posts');
    assert.ok(postCols.includes('rank_score'));
    assert.ok(postCols.includes('signal_flags'));
    assert.ok(postCols.includes('sources_count'));
    assert.ok(postCols.includes('first_seen_at'));

    const rawCols = tableColumnNames(sqlite, 'seed_raw');
    assert.ok(rawCols.includes('raw_rank_score'));
    assert.ok(rawCols.includes('raw_signal_flags'));
    assert.ok(rawCols.includes('sources_count'));
    assert.ok(rawCols.includes('first_seen_at'));

    const legacy = sqlite
      .prepare('SELECT rank_score, signal_flags, sources_count, first_seen_at FROM posts WHERE id = ?')
      .get('p1') as Record<string, unknown>;
    assert.deepEqual({ ...legacy }, { rank_score: 0, signal_flags: 0, sources_count: 1, first_seen_at: null });
  } finally {
    sqlite.close();
  }
});

test('signals.ts computes bounded scores, merges cross-provider flag, and picks at most 1 badge', () => {
  assert.equal(SIGNAL_PROMOTED, 1);
  assert.equal(SIGNAL_POPULAR, 2);
  assert.equal(SIGNAL_TOUR, 4);
  assert.equal(SIGNAL_FESTIVAL, 8);
  assert.equal(SIGNAL_NEW_OVERRIDE, 16);
  assert.equal(NEW_BADGE_WINDOW_MS, 72 * 3600 * 1000);

  assert.equal(computeCombinedRankScore(0, 0, 1, 1), 0);
  assert.equal(computeCombinedRankScore(80, 0, 1, 1), 60);
  assert.equal(computeCombinedRankScore(25, SIGNAL_PROMOTED, 2, 1), 43);
  assert.equal(computeCombinedRankScore(60, 0, 3, 1), 90);
  assert.equal(computeCombinedRankScore(60, 0, 5, 4), 98);
  assert.equal(computeCombinedRankScore(10.14, 0, 1, 2), 14.1);
  assert.equal(computeCombinedRankScore(Number.NaN, 0, 0, 0), 0);

  assert.equal(mergeSignalFlags(SIGNAL_PROMOTED, 1), SIGNAL_PROMOTED);
  assert.equal(mergeSignalFlags(SIGNAL_PROMOTED, 2), SIGNAL_PROMOTED | SIGNAL_POPULAR);

  const nowMs = Date.UTC(2026, 11, 6, 12, 0, 0);
  const recent = nowMs - 24 * 3600 * 1000;
  const expired = nowMs - NEW_BADGE_WINDOW_MS - 1;
  const tooFuture = nowMs + 61_000;

  assert.deepEqual(badgesFromSignals({ isSoldOut: 1, signalFlags: SIGNAL_POPULAR, sourcesCount: 3 }, nowMs), []);
  assert.deepEqual(badgesFromSignals({ isSoldOut: true, signalFlags: SIGNAL_PROMOTED }, nowMs), []);
  assert.deepEqual(badgesFromSignals({ source: 'multikino', signalFlags: SIGNAL_POPULAR, rankScore: 90 }, nowMs), []);
  assert.deepEqual(badgesFromSignals({ source: 'helios', firstSeenAt: recent }, nowMs), []);
  assert.deepEqual(badgesFromSignals({ source: 'cinemacity', sourcesCount: 3 }, nowMs), []);

  assert.deepEqual(
    badgesFromSignals({ sourcesCount: 2, signalFlags: SIGNAL_PROMOTED, rankScore: 50, firstSeenAt: recent }, nowMs),
    ['popular'],
  );
  assert.deepEqual(
    badgesFromSignals({ signalFlags: SIGNAL_POPULAR | SIGNAL_FESTIVAL, firstSeenAt: recent }, nowMs),
    ['popular'],
  );
  assert.deepEqual(badgesFromSignals({ signalFlags: SIGNAL_PROMOTED, firstSeenAt: recent }, nowMs), ['featured']);
  assert.deepEqual(badgesFromSignals({ signalFlags: SIGNAL_FESTIVAL }, nowMs), ['featured']);
  assert.deepEqual(badgesFromSignals({ rankScore: 30, firstSeenAt: recent }, nowMs), ['featured']);
  assert.deepEqual(badgesFromSignals({ rankScore: 29.9, firstSeenAt: recent }, nowMs), ['new']);
  assert.deepEqual(badgesFromSignals({ firstSeenAt: nowMs + 60_000 }, nowMs), ['new']);
  assert.deepEqual(badgesFromSignals({ firstSeenAt: tooFuture }, nowMs), []);
  assert.deepEqual(badgesFromSignals({ firstSeenAt: expired }, nowMs), []);
  assert.deepEqual(badgesFromSignals({ firstSeenAt: null, rankScore: 15, signalFlags: SIGNAL_TOUR }, nowMs), []);
});

test('going extracts promoted/resource_weight signals, requests getRankingInfo, and maps rozrywka comedy tags', async () => {
  assert.ok(GOING_ATTRIBUTES.includes('resource_weight'));
  assert.ok(GOING_ATTRIBUTES.includes('tags_slugs'));

  assert.deepEqual(goingTags('rozrywka', 'Pacześ x Lotek', ['stand-up']), ['komedia']);
  assert.deepEqual(goingTags('rozrywka', 'Wieczór', ['kabaret']), ['komedia']);
  assert.deepEqual(goingTags('rozrywka', 'Show', ['komedia']), ['komedia']);
  assert.equal(goingTags('rozrywka', 'Pub Quiz', ['quiz']), null);
  assert.equal(goingTags('rozrywka', 'Silent Disco'), null);

  const promoSig = extractGoingSignals({ resource_weight: 549.93, _rankingInfo: { promoted: true } });
  assert.equal(promoSig.rawSignalFlags, SIGNAL_PROMOTED);
  assert.equal(promoSig.rawRankScore, 56.9);

  const arenaSig = extractGoingSignals({ resource_weight: 606386.6 });
  assert.equal(arenaSig.rawSignalFlags, SIGNAL_POPULAR);
  assert.equal(arenaSig.rawRankScore, 45);

  const cappedSig = extractGoingSignals({ resource_weight: 606386.6, _rankingInfo: { promoted: true } });
  assert.equal(cappedSig.rawSignalFlags, SIGNAL_PROMOTED | SIGNAL_POPULAR);
  assert.equal(cappedSig.rawRankScore, 60);

  clearGoingPlaceCache();
  const prevFetch = globalThis.fetch;
  let capturedParams = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    if (url.includes('algolia.net')) {
      const body = JSON.parse(String(init?.body ?? '{}')) as { requests: Array<{ params: string }> };
      capturedParams = body.requests[0]?.params ?? '';
      return new Response(
        JSON.stringify({
          results: [{
            nbHits: 1,
            nbPages: 1,
            hits: [{
              objectID: 'rd-1',
              name_pl: 'Pacześ x Lotek Tour 2',
              start_date_timestamp: Date.parse('2026-12-20T18:00:00Z'),
              place_slug: 'arena',
              place_name: 'Arena',
              thumbnail: 'events/p.jpg',
              slug: 'paczes',
              rundate_slug: 'wroclaw',
              category_slug: 'rozrywka',
              tags_slugs: ['stand-up'],
              resource_weight: 606386.6,
              _rankingInfo: { promoted: true },
            }],
          }],
        }),
        { status: 200 },
      );
    }
    return new Response(JSON.stringify({ lat: 51.1, lon: 17.0, name: 'Arena', city: { name: 'Wrocław' } }), { status: 200 });
  }) as typeof fetch;

  try {
    const dayStart = Date.parse('2026-12-20T00:00:00Z');
    const cands = await fetchGoing({
      env: { ALGOLIA_APP_ID: 'app', ALGOLIA_API_KEY: 'key' } as unknown as Env,
      day: '2026-12-20',
      dayStart,
      dayEnd: dayStart + 86_400_000,
      createdAt: dayStart,
      recordBrowserMs: () => {},
    });
    assert.ok(capturedParams.includes('getRankingInfo=true'));
    assert.equal(cands.length, 1);
    assert.deepEqual(cands[0].tags, ['komedia']);
    assert.equal(cands[0].rawSignalFlags, SIGNAL_PROMOTED | SIGNAL_POPULAR);
    assert.equal(cands[0].rawRankScore, 60);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('ebilet flags only IsPromo and ignores saturated IsBestseller and IsNew', () => {
  const day = '2026-12-20';
  const dayMs = warsawMidnightMs(day);
  const slot = { name: 'Availability|Location|Date|Segment1', value: 'In Stock|Klub, Warszawa|2026-12-20 19:00:00|Segment 1' };
  const baseOffer = [{ sourceProductId: '1', productUrl: 'https://pdt.tradedoubler.com/click?url(https%3A%2F%2Febilet.pl%2F1)' }];

  const [saturated] = parseEbiletProduct({
    name: 'Normal Show',
    offers: baseOffer,
    productImage: { url: 'https://ebilet.pl/img.webp' },
    fields: [
      slot,
      { name: 'IsBestseller', value: 'true' },
      { name: 'IsNew', value: 'true' },
      { name: 'IsPromo', value: 'false' },
    ],
  }, day, dayMs);
  assert.equal(saturated.rawRankScore, 0);
  assert.equal(saturated.rawSignalFlags, 0);

  const [promo] = parseEbiletProduct({
    name: 'Promo Show',
    offers: baseOffer,
    productImage: { url: 'https://ebilet.pl/img.webp' },
    fields: [
      slot,
      { name: 'IsBestseller', value: 'false' },
      { name: 'IsNew', value: 'false' },
      { name: 'IsPromo', value: 'true' },
    ],
  }, day, dayMs);
  assert.equal(promo.rawRankScore, 25);
  assert.equal(promo.rawSignalFlags, SIGNAL_PROMOTED);
});

test('kupbilecik parses Start, skips future/outlier Start, trims Artist+Start conditionally, and scores tours', async () => {
  const nowMs = Date.UTC(2026, 11, 6, 18, 0, 0);
  assert.equal(parseKupStartMs('2026-12-02 12:37:58', nowMs), warsawLocalMs('2026-12-02', '12:37') + 58_000);
  assert.equal(parseKupStartMs('2026-07-10 10:00:05', nowMs), warsawLocalMs('2026-07-10', '10:00') + 5_000);
  assert.equal(parseKupStartMs('2026-12-14 19:15:00', nowMs), null);
  assert.equal(parseKupStartMs('2019-12-31 23:59:59', nowMs), null);
  assert.equal(parseKupStartMs('2026-02-31 12:00:00', nowMs), null);

  const tourCities = ['Warszawa', 'Kraków', 'Poznań', 'Gdańsk', 'Wrocław', 'Wrocław'];
  const events = tourCities.map((city, i) => ({
    Id: 100 + i,
    Name: 'Stand-up Tour',
    Date: `2026-12-${String(10 + i).padStart(2, '0')} 19:00:00`,
    Start: '2026-12-05 10:00:00',
    City: city,
    Artist: { Name: 'Adam Van Bendler' },
    Category: { Type: 'standup', SubCategory: { Type: '' } },
    Images: { Image: 'https://img/tour.jpg' },
    TicketsInfo: { Price: 90 },
    Object: { Name: 'Sala', Address: 'ul. 1', Location: { Lat: '52.2', Long: '21.0' } },
    Link: `https://www.kupbilecik.pl/imprezy/${100 + i}/`,
  }));
  const miniEvents = ['Łódź', 'Toruń', 'Kielce'].map((city, i) => ({
    ...events[0],
    Id: 200 + i,
    Name: 'Mini Tour',
    City: city,
    Artist: { Name: 'Mini Trio' },
  }));
  const soloEvent = { ...events[0], Id: 300, Name: 'Solo Night', City: 'Sopot', Artist: { Name: 'Bermudy' } };

  const counts = computeKupTourCityCounts([...events, ...miniEvents, soloEvent]);
  assert.equal(counts.get('adam van bendler'), 5);
  assert.equal(counts.get('mini trio'), 3);
  assert.equal(counts.get('bermudy'), 1);

  assert.deepEqual(kupTourSignals(1), { rawRankScore: 0, rawSignalFlags: 0 });
  assert.deepEqual(kupTourSignals(3), { rawRankScore: 6.3, rawSignalFlags: 0 });
  assert.deepEqual(kupTourSignals(5), { rawRankScore: 15.1, rawSignalFlags: SIGNAL_TOUR });
  assert.deepEqual(kupTourSignals(35), { rawRankScore: 33.3, rawSignalFlags: SIGNAL_TOUR });
  assert.deepEqual(kupTourSignals(100), { rawRankScore: 35, rawSignalFlags: SIGNAL_TOUR });

  const [parsed] = parseKupEvent(events[0], '2026-12-10', warsawMidnightMs('2026-12-10'), { tourCityCounts: counts, nowMs });
  assert.equal(parsed.rawSignalFlags, SIGNAL_TOUR);
  assert.equal(parsed.rawRankScore, 15.1);
  assert.equal(parsed.providerFirstSeenMs, warsawLocalMs('2026-12-05', '10:00'));

  const catalogJson = JSON.stringify({ events: [...events, ...miniEvents, soloEvent] });
  const scanned = await scanKupEvents(streamOf(catalogJson), 30, { startDay: '2026-12-06' });
  const trimmed = scanned.byDay.get('2026-12-10')![0];
  assert.equal(trimmed.Start, '2026-12-05 10:00:00');
  assert.deepEqual(trimmed.Artist, { Name: 'Adam Van Bendler' });

  const collected = await collectKupCandidatesByDay(streamOf(catalogJson), '2026-12-06', 30, 3, nowMs);
  const all = [...collected.values()].flat();
  const avb = all.find((c) => c.title === 'Stand-up Tour')!;
  const mini = all.find((c) => c.title === 'Mini Tour')!;
  const solo = all.find((c) => c.title === 'Solo Night')!;
  assert.equal(avb.rawSignalFlags, SIGNAL_TOUR);
  assert.equal(avb.rawRankScore, 15.1);
  assert.equal(mini.rawSignalFlags, 0);
  assert.equal(mini.rawRankScore, 6.3);
  assert.equal(solo.rawSignalFlags, 0);
  assert.equal(solo.rawRankScore, 0);
});

test('eventim maps in_stock=0 to isSoldOut and stays false when absent or 1', () => {
  const day = '2026-12-20';
  const dayMs = warsawMidnightMs(day);
  const base = {
    aw_product_id: '10',
    'Tickets:event_name': 'Rock Night',
    'Tickets:event_date': day,
    'Tickets:venue_name': 'Spodek',
    'Tickets:venue_address': 'Katowice, PL',
    custom_1: '20:00',
  };
  assert.equal(parseEventimRow(base, day, dayMs)[0].isSoldOut, false);
  assert.equal(parseEventimRow({ ...base, in_stock: '1' }, day, dayMs)[0].isSoldOut, false);
  assert.equal(parseEventimRow({ ...base, in_stock: '0' }, day, dayMs)[0].isSoldOut, true);
});

test('residentadvisor and meetup query and map optional real engagement signals', async () => {
  const [raPlain] = parseRaEvent({
    id: '1',
    title: 'Plain Night',
    startTime: '2026-12-20T22:00:00.000Z',
    venue: { name: 'Smolna', area: { name: 'Warsaw' }, location: { latitude: 52.23, longitude: 21.02 } },
  });
  assert.equal(raPlain.rawRankScore, 0);
  assert.equal(raPlain.rawSignalFlags, 0);

  const [raHot] = parseRaEvent({
    id: '2',
    title: 'Hot Festival',
    startTime: '2026-12-20T22:00:00.000Z',
    isFestival: true,
    attending: 10,
    interestedCount: 30,
    pick: { id: 'pk-1' },
    venue: { name: 'Smolna', area: { name: 'Warsaw' }, location: { latitude: 52.23, longitude: 21.02 } },
  });
  assert.equal(raHot.rawSignalFlags, SIGNAL_PROMOTED | SIGNAL_POPULAR | SIGNAL_FESTIVAL);
  assert.equal(raHot.rawRankScore, 60);

  const meetupHot = await parseMeetupNode(
    {
      id: 'm-1',
      title: 'TS Warsaw',
      dateTime: '2026-12-20T18:00:00+01:00',
      eventType: 'PHYSICAL',
      going: { totalCount: 25 },
      venue: { name: 'Hub', city: 'Warszawa', lat: 52.23, lon: 21.01 },
    },
    'Warszawa',
    { lat: 52.23, lng: 21.01 },
    { day: '2026-12-20', dayStart: 0, dayEnd: 0 },
  );
  assert.equal(meetupHot?.rawSignalFlags, SIGNAL_POPULAR);
  assert.equal(meetupHot?.rawRankScore, 21.2);

  const prevFetch = globalThis.fetch;
  let raQuery = '';
  let meetupQuery = '';
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
    if (url.includes('ra.co')) {
      raQuery = body.query ?? '';
      return new Response(JSON.stringify({ data: { eventListings: { data: [] } } }), { status: 200 });
    }
    meetupQuery = body.query ?? '';
    return new Response(JSON.stringify({ data: { result: { edges: [], pageInfo: { hasNextPage: false } } } }), { status: 200 });
  }) as typeof fetch;

  try {
    await fetchResidentadvisorWindow(
      { env: {} as Env, day: '2026-12-20', dayStart: 0, dayEnd: 0, createdAt: 0, recordBrowserMs: () => {} },
      { horizonDays: 7, paceMs: 0 },
    );
    await fetchMeetupCity({ day: '2026-12-20', dayStart: warsawMidnightMs('2026-12-20'), dayEnd: 0 }, 'warszawa');
    assert.ok(raQuery.includes('isFestival'));
    assert.ok(raQuery.includes('attending'));
    assert.ok(raQuery.includes('interestedCount'));
    assert.ok(raQuery.includes('pick { id }'));
    assert.ok(meetupQuery.includes('going { totalCount }'));
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('parseCandidate preserves signal fields and aggregateDayCandidates merges max/OR/earliest', () => {
  const c1 = makeBaseCandidate({
    externalId: 'kup-1',
    times: ['16:00'],
    rawRankScore: 10,
    rawSignalFlags: SIGNAL_TOUR,
    providerFirstSeenMs: 5000,
  });
  const c2 = makeBaseCandidate({
    externalId: 'kup-2',
    startMs: c1.startMs + 3 * 3_600_000,
    times: ['19:00'],
    rawRankScore: 25,
    rawSignalFlags: SIGNAL_PROMOTED,
    providerFirstSeenMs: 2000,
  });
  const parsed = parseCandidate(c1, ProviderId.KUPBILECIK, 0);
  assert.equal(parsed.ok, true);
  assert.equal(parsed.cand.rawRankScore, 10);
  assert.equal(parsed.cand.rawSignalFlags, SIGNAL_TOUR);
  assert.equal(parsed.cand.providerFirstSeenMs, 5000);

  const [merged] = aggregateDayCandidates([c1, c2]);
  assert.equal(merged.rawRankScore, 25);
  assert.equal(merged.rawSignalFlags, SIGNAL_TOUR | SIGNAL_PROMOTED);
  assert.equal(merged.providerFirstSeenMs, 2000);
});

test('writeRawRows clears winner_raw_id on content change, preserves earliest first_seen_at, and upgrades signals in place', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    const day = '2026-12-20';
    const kup = makeBaseCandidate({
      source: ProviderId.KUPBILECIK,
      externalId: 'kup-1',
      rawRankScore: 15,
      rawSignalFlags: SIGNAL_TOUR,
      providerFirstSeenMs: 5000,
    });
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u1', provider: ProviderId.KUPBILECIK, candidates: [kup] }, 50, venueSession);

    handle.sqlite.prepare("UPDATE local_raw SET status = 'duplicate', winner_raw_id = 'w-old' WHERE external_id = 'kup-1'").run();

    const sameLater = await writeRawRows(
      handle.d1,
      { day, batchId: 'b2', unitId: 'u2', provider: ProviderId.KUPBILECIK, candidates: [{ ...kup, providerFirstSeenMs: 9000 }] },
      50,
      venueSession,
    );
    assert.equal(sameLater, 0);

    const earlierSig = await writeRawRows(
      handle.d1,
      { day, batchId: 'b3', unitId: 'u3', provider: ProviderId.KUPBILECIK, candidates: [{ ...kup, rawRankScore: 33.3, providerFirstSeenMs: 2000 }] },
      50,
      venueSession,
    );
    assert.equal(earlierSig, 1);
    const mid = handle.sqlite
      .prepare("SELECT status, winner_raw_id, raw_rank_score, first_seen_at FROM local_raw WHERE external_id = 'kup-1'")
      .get() as Record<string, unknown>;
    assert.equal(mid.status, 'duplicate');
    assert.equal(mid.winner_raw_id, 'w-old');
    assert.equal(mid.raw_rank_score, 33.3);
    assert.equal(mid.first_seen_at, 2000);

    await writeRawRows(
      handle.d1,
      { day, batchId: 'b4', unitId: 'u4', provider: ProviderId.KUPBILECIK, candidates: [{ ...kup, price: 99, providerFirstSeenMs: 8000 }] },
      50,
      venueSession,
    );
    const reopened = handle.sqlite
      .prepare("SELECT status, winner_raw_id, first_seen_at FROM local_raw WHERE external_id = 'kup-1'")
      .get() as Record<string, unknown>;
    assert.equal(reopened.status, 'raw');
    assert.equal(reopened.winner_raw_id, null);
    assert.equal(reopened.first_seen_at, 2000);

    handle.sqlite.prepare("UPDATE local_raw SET first_seen_at = NULL WHERE external_id = 'kup-1'").run();
    const legacyNoTs = await writeRawRows(
      handle.d1,
      { day, batchId: 'b5', unitId: 'u5', provider: ProviderId.KUPBILECIK, candidates: [{ ...kup, price: 99, providerFirstSeenMs: null }] },
      50,
      venueSession,
    );
    assert.equal(legacyNoTs, 0);
    const stillNull = handle.sqlite
      .prepare("SELECT first_seen_at FROM local_raw WHERE external_id = 'kup-1'")
      .get() as { first_seen_at: number | null };
    assert.equal(stillNull.first_seen_at, null);

    const cinema = makeBaseCandidate({ source: ProviderId.HELIOS, externalId: 'helios-1', title: 'Diuna' });
    await writeRawRows(handle.d1, { day, batchId: 'b5', unitId: 'u6', provider: ProviderId.HELIOS, candidates: [cinema] }, 50, venueSession);
    const cinRow = handle.sqlite
      .prepare("SELECT first_seen_at FROM local_raw WHERE external_id = 'helios-1'")
      .get() as { first_seen_at: number | null };
    assert.equal(cinRow.first_seen_at, null);
  } finally {
    handle.close();
  }
});

test('reconcileDay merges signals, handles late losers on done winners, re-points transitive losers, and ignores same-source count', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    const day = '2026-12-20';

    const eb = makeBaseCandidate({
      source: ProviderId.EBILET,
      externalId: 'ebilet-tr-1',
      link: 'https://ebilet.pl/1',
      rawRankScore: 25,
      rawSignalFlags: SIGNAL_PROMOTED,
      providerFirstSeenMs: 4000,
    });
    const ev = makeBaseCandidate({
      source: ProviderId.EVENTIM,
      externalId: 'eventim-tr-1',
      link: 'https://eventim.pl/1',
      rawRankScore: 10,
      rawSignalFlags: SIGNAL_TOUR,
      providerFirstSeenMs: 3000,
    });
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u1', provider: ProviderId.EBILET, candidates: [eb] }, 50, venueSession);
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u2', provider: ProviderId.EVENTIM, candidates: [ev] }, 50, venueSession);
    await reconcileDay(handle.d1, day, 'b1');

    const ebAfter1 = handle.sqlite
      .prepare("SELECT id, status, sources_count, raw_rank_score, raw_signal_flags, first_seen_at FROM local_raw WHERE external_id = 'ebilet-tr-1'")
      .get() as Record<string, unknown>;
    assert.equal(ebAfter1.status, 'winner');
    assert.equal(ebAfter1.sources_count, 2);
    assert.equal(ebAfter1.raw_rank_score, 25);
    assert.equal(ebAfter1.raw_signal_flags, SIGNAL_PROMOTED | SIGNAL_TOUR);
    assert.equal(ebAfter1.first_seen_at, 3000);

    handle.sqlite.prepare("UPDATE local_raw SET status = 'done' WHERE external_id = 'ebilet-tr-1'").run();

    const going = makeBaseCandidate({
      source: ProviderId.GOING,
      externalId: 'going-tr-1',
      link: 'https://goingapp.pl/1',
      rawRankScore: 45,
      rawSignalFlags: SIGNAL_POPULAR,
      providerFirstSeenMs: 6000,
    });
    await writeRawRows(handle.d1, { day, batchId: 'b2', unitId: 'u3', provider: ProviderId.GOING, candidates: [going] }, 50, venueSession);
    await reconcileDay(handle.d1, day, 'b2');

    const goingRow = handle.sqlite
      .prepare("SELECT id, status, sources_count, raw_rank_score, raw_signal_flags, first_seen_at FROM local_raw WHERE external_id = 'going-tr-1'")
      .get() as Record<string, unknown>;
    assert.equal(goingRow.status, 'winner');
    assert.equal(goingRow.sources_count, 3);
    assert.equal(goingRow.raw_rank_score, 45);
    assert.equal(goingRow.raw_signal_flags, SIGNAL_PROMOTED | SIGNAL_TOUR | SIGNAL_POPULAR);
    assert.equal(goingRow.first_seen_at, 3000);

    const evRow = handle.sqlite
      .prepare("SELECT status, winner_raw_id FROM local_raw WHERE external_id = 'eventim-tr-1'")
      .get() as { status: string; winner_raw_id: string };
    assert.equal(evRow.status, 'duplicate');
    assert.equal(evRow.winner_raw_id, goingRow.id);

    handle.sqlite.prepare("UPDATE local_raw SET status = 'done' WHERE external_id = 'going-tr-1'").run();
    const kupLate = makeBaseCandidate({
      source: ProviderId.KUPBILECIK,
      externalId: 'kup-tr-1',
      link: 'https://kupbilecik.pl/1',
      rawRankScore: 50,
      rawSignalFlags: SIGNAL_FESTIVAL,
      providerFirstSeenMs: 1000,
    });
    const goingSameSourceDup = makeBaseCandidate({
      source: ProviderId.GOING,
      externalId: 'going-tr-dup',
      link: 'https://goingapp.pl/1-dup',
      rawRankScore: 5,
      rawSignalFlags: 0,
      providerFirstSeenMs: 9000,
    });
    await writeRawRows(handle.d1, { day, batchId: 'b3', unitId: 'u4', provider: ProviderId.KUPBILECIK, candidates: [kupLate] }, 50, venueSession);
    await writeRawRows(handle.d1, { day, batchId: 'b3', unitId: 'u5', provider: ProviderId.GOING, candidates: [goingSameSourceDup] }, 50, venueSession);
    const s3 = await reconcileDay(handle.d1, day, 'b3');
    assert.equal(s3.winners, 0);

    const goingAfterLate = handle.sqlite
      .prepare("SELECT status, sources_count, raw_rank_score, raw_signal_flags, first_seen_at FROM local_raw WHERE external_id = 'going-tr-1'")
      .get() as Record<string, unknown>;
    assert.equal(goingAfterLate.status, 'done');
    assert.equal(goingAfterLate.sources_count, 4);
    assert.equal(goingAfterLate.raw_rank_score, 50);
    assert.equal(goingAfterLate.raw_signal_flags, SIGNAL_PROMOTED | SIGNAL_TOUR | SIGNAL_POPULAR | SIGNAL_FESTIVAL);
    assert.equal(goingAfterLate.first_seen_at, 1000);

    const noDowngrade = await writeRawRows(
      handle.d1,
      { day, batchId: 'b4', unitId: 'u6', provider: ProviderId.GOING, candidates: [{ ...going, rawRankScore: 12, rawSignalFlags: 0 }] },
      50,
      venueSession,
    );
    assert.equal(noDowngrade, 0);
  } finally {
    handle.close();
  }
});

test('localDb upgrades legacy local_raw idempotently and postPayloadHash excludes signal columns', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-sig-upgrade-'));
  try {
    const dbPath = join(dir, 'state.sqlite');
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE local_raw (
        id TEXT PRIMARY KEY, day TEXT NOT NULL, batch_id TEXT NOT NULL, unit_id TEXT NOT NULL,
        provider TEXT NOT NULL, external_id TEXT NOT NULL, title TEXT NOT NULL, title_tokens TEXT NOT NULL,
        raw_venue TEXT NOT NULL, start_min INTEGER NOT NULL, content_hash TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'raw', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
      );
    `);
    legacy.close();

    const upgraded = openLocalDb(dbPath);
    const cols = tableColumnNames(upgraded.sqlite, 'local_raw');
    assert.ok(cols.includes('raw_rank_score'));
    assert.ok(cols.includes('raw_signal_flags'));
    assert.ok(cols.includes('sources_count'));
    assert.ok(cols.includes('first_seen_at'));
    assert.ok(cols.includes('signals_hash'));
    upgraded.close();

    const reopened = openLocalDb(dbPath);
    reopened.close();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }

  const legacyPost: VpsPostPayload = {
    externalId: 'going-1',
    type: 'photo',
    lat: 52.23,
    lng: 21.01,
    description: 'Gig: 19:00, Klub',
    createdAt: 1_700_000_000_000,
    isSponsored: true,
    linkUrl: 'https://goingapp.pl/1',
    isSoldOut: false,
    showtimes: '["19:00"]',
    showtimeBooking: null,
    tags: '["muzyka"]',
    status: 'approved',
    partnerId: '7',
    partnerName: 'Org',
    price: 99,
    sourceUrl: null,
    externalMediaUrl: 'https://cdn.example.com/1.jpg',
    externalThumbUrl: null,
    meta: null,
  };
  const withSignals: VpsPostPayload = {
    ...legacyPost,
    rankScore: 78.5,
    signalFlags: SIGNAL_PROMOTED | SIGNAL_POPULAR,
    sourcesCount: 3,
    firstSeenAt: 1_700_000_000_123,
  };
  assert.equal(postPayloadHash(withSignals), postPayloadHash(legacyPost));
  assert.notEqual(
    signalsPayloadHash({ rankScore: 78.5, signalFlags: 3, sourcesCount: 3, firstSeenAt: 100 }),
    signalsPayloadHash({ rankScore: 0, signalFlags: 0, sourcesCount: 1, firstSeenAt: 100 }),
  );
});

test('seedJob routes signal-only diffs to /admin/seed/posts/signals in batches of 80 without posts/upsert', async () => {
  const handle = openLocalDb(':memory:');
  const stateDir = mkdtempSync(join(tmpdir(), 'pp-sig-sync-'));
  const prevFetch = globalThis.fetch;
  const upsertCalls: number[] = [];
  const signalBatches: number[] = [];
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const body = JSON.parse(String(init?.body ?? '{}')) as { posts?: unknown[]; items?: unknown[] };
    if (url.endsWith('/admin/seed/blacklist/active')) {
      return new Response(JSON.stringify({ rules: [] }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/upsert')) {
      upsertCalls.push(body.posts?.length ?? 0);
      return new Response(JSON.stringify({ ok: true, inserted: body.posts?.length ?? 0, updated: 0, rejected: 0 }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/posts/signals')) {
      const len = body.items?.length ?? 0;
      signalBatches.push(len);
      return new Response(JSON.stringify({ ok: true, updated: len, unchanged: 0, rowsWritten: len }), { status: 200 });
    }
    if (url.endsWith('/admin/seed/report')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    }
    return new Response('Not Found', { status: 404 });
  }) as typeof fetch;

  try {
    const venueSession = new VenueSession(handle.d1);
    const day = '2026-12-20';
    const going = makeBaseCandidate({ externalId: 'going-sync-1', rawRankScore: 20, rawSignalFlags: 0, providerFirstSeenMs: 5000 });
    const helios = makeBaseCandidate({ source: ProviderId.HELIOS, externalId: 'helios-sync-1', title: 'Film', times: ['16:00', '19:00', '21:00'] });
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates: [going] }, 50, venueSession);
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u2', provider: ProviderId.HELIOS, candidates: [helios] }, 50, venueSession);

    const cinemaSig = computeRowSignals({
      id: 'h1',
      provider: ProviderId.HELIOS,
      external_id: 'helios-sync-1',
      showtimes: '["16:00","19:00","21:00"]',
      raw_rank_score: 50,
      raw_signal_flags: SIGNAL_PROMOTED,
      sources_count: 3,
      first_seen_at: 5000,
    });
    assert.deepEqual(cinemaSig, { externalId: 'helios-sync-1', rankScore: 0, signalFlags: 0, sourcesCount: 1, firstSeenAt: null });

    const pass1 = await reconcileDayAndPreparePushes(handle, {}, day, 'b1', [], venueSession);
    assert.equal(pass1.pushes.length, 2);
    const goingPush = pass1.pushes.find((p) => p.post.externalId === 'going-sync-1')!;
    assert.equal(goingPush.post.rankScore, 20);
    assert.equal(goingPush.post.sourcesCount, 1);
    assert.equal(goingPush.post.firstSeenAt, 5000);
    markLocalRawPushed(handle.sqlite, pass1.pushes.map((p) => ({ id: p.rawId, pushedHash: p.hash, signalsHash: p.signalsHash })));

    await writeRawRows(
      handle.d1,
      { day, batchId: 'b2', unitId: 'u3', provider: ProviderId.GOING, candidates: [{ ...going, rawRankScore: 35, rawSignalFlags: SIGNAL_PROMOTED }] },
      50,
      venueSession,
    );

    await runModeWithHandle(handle, {
      mode: 'reconcile',
      env: {},
      base: 'http://worker.local',
      token: 'tok',
      adminSecret: '',
      stateDir,
      force: true,
      today: '2026-12-06',
      providerFilter: null,
      maxPush: 100,
      utcDay: '2026-12-06',
    });
    assert.deepEqual(upsertCalls, []);
    assert.deepEqual(signalBatches, [1]);

    signalBatches.length = 0;
    await runModeWithHandle(handle, {
      mode: 'reconcile',
      env: {},
      base: 'http://worker.local',
      token: 'tok',
      adminSecret: '',
      stateDir,
      force: true,
      today: '2026-12-06',
      providerFilter: null,
      maxPush: 100,
      utcDay: '2026-12-06',
    });
    assert.deepEqual(signalBatches, []);

    assert.equal(VPS_SIGNALS_BATCH, 80);
    const bulk: PreparedSignalUpdate[] = Array.from({ length: 165 }, (_, i) => ({
      rawId: `missing-${i}`,
      signalsHash: `h-${i}`,
      item: { externalId: `ext-${i}`, rankScore: 25, signalFlags: SIGNAL_PROMOTED, sourcesCount: 1, firstSeenAt: null },
    }));
    const res = await pushSignalsInBatches(handle, 'http://worker.local', 'tok', bulk);
    assert.deepEqual(signalBatches, [80, 80, 5]);
    assert.equal(res.updated, 165);
    assert.equal(res.rowsWritten, 165);
  } finally {
    globalThis.fetch = prevFetch;
    handle.close();
    rmSync(stateDir, { recursive: true, force: true });
  }
});

test('legacy default rows skip signal sync while cleared synced signals still propagate', async () => {
  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    const day = '2026-12-20';
    const plain = makeBaseCandidate({ externalId: 'going-plain-1', rawRankScore: 0, rawSignalFlags: 0, providerFirstSeenMs: null });
    await writeRawRows(handle.d1, { day, batchId: 'b1', unitId: 'u1', provider: ProviderId.GOING, candidates: [plain] }, 50, venueSession);
    handle.sqlite.prepare("UPDATE local_raw SET first_seen_at = NULL WHERE external_id = 'going-plain-1'").run();

    const first = await reconcileDayAndPreparePushes(handle, {}, day, 'b1', [], venueSession);
    handle.sqlite
      .prepare("UPDATE local_raw SET status = 'winner', pushed_hash = ?, signals_hash = NULL WHERE external_id = 'going-plain-1'")
      .run(first.pushes[0].hash);

    const legacyPass = await reconcileDayAndPreparePushes(handle, {}, day, 'b2', [], venueSession, { skipReconcile: true });
    assert.equal(legacyPass.pushes.length, 0);
    assert.equal(legacyPass.signalUpdates.length, 0);

    handle.sqlite
      .prepare("UPDATE local_raw SET status = 'done', signals_hash = 'old-promo-hash' WHERE external_id = 'going-plain-1'")
      .run();
    const dropPass = await reconcileDayAndPreparePushes(handle, {}, day, 'b3', [], venueSession, { skipReconcile: true });
    assert.equal(dropPass.pushes.length, 0);
    assert.equal(dropPass.signalUpdates.length, 1);
    assert.equal(dropPass.signalUpdates[0].item.rankScore, 0);
  } finally {
    handle.close();
  }
});
