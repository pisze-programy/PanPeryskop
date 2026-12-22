import { MK_CINEMAS, mkScopes } from '../src/seed/cinemas/index';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { enabledProviders, SEED_PROVIDERS } from '../src/seed';
import { ProviderId, SeedContext } from '../src/seed/core/types';
import { parseMkFilms, extractToken } from '../src/seed/providers/multikino';
import { parseHeliosPayload } from '../src/seed/providers/helios';
import { parseCcScope } from '../src/seed/providers/cinemacity';
import { goingTags } from '../src/seed/providers/going';
import { PROVIDER_CONFIGS, enabledForExecutor, configOf, priorityOf, EXECUTOR } from '../src/seed/providers/registry';
import { workerExecutor } from '../src/seed/executors/worker';
import { planSeedUnits } from '../src/seed/pipeline/queue/units';

test('providers: kupbilecik + ebilet + eventim + ticketmaster on Worker (fetch), going/helios + cinemas on VPS', () => {
  const byId = new Map(SEED_PROVIDERS.map((p) => [p.id, p]));
  assert.ok(byId.has('going'));
  assert.ok(byId.has('kupbilecik'));
  assert.ok(byId.has('ebilet'));
  assert.ok(byId.has('ticketmaster'));
  assert.ok(byId.has('residentadvisor'));
  assert.ok(byId.has('multikino'));
  assert.ok(byId.has('cinemacity'));
  assert.ok(byId.has('helios'));
  assert.ok(byId.has('luma'));
  assert.ok(byId.has('meetup'));
  assert.equal(byId.get('going')!.transport, 'fetch');
  assert.equal(byId.get('kupbilecik')!.transport, 'fetch');
  assert.equal(byId.get('ebilet')!.transport, 'fetch');
  assert.equal(byId.get('ticketmaster')!.transport, 'fetch');
  assert.equal(byId.get('residentadvisor')!.transport, 'fetch');
  assert.equal(byId.get('multikino')!.transport, 'fetch');
  assert.equal(byId.get('cinemacity')!.transport, 'fetch');
  assert.equal(byId.get('helios')!.transport, 'fetch');
  for (const p of SEED_PROVIDERS) {
    assert.equal(typeof p.fetchCandidates, 'function');
    assert.equal(typeof p.fetchBytes, 'function');
  }
  // Registry is the single source of truth for enabled/executors — implementations
  // no longer carry an `enabled` flag.
  for (const p of SEED_PROVIDERS) assert.ok(!('enabled' in p), `${p.id} must not define enabled`);

  // Worker executor: kupbilecik + ebilet + eventim + ticketmaster (plain fetch,
  // external-warmed R2 caches / open API) run in the CF queue pipeline.
  const workerIds = workerExecutor.providerIds(PROVIDER_CONFIGS);
  assert.deepEqual(workerIds, ['kupbilecik', 'ebilet', 'eventim', 'ticketmaster', 'residentadvisor', 'maratonypolskie'], 'the six worker providers');
  assert.equal(enabledProviders().length, 6);
  assert.deepEqual(
    enabledProviders().map((p) => p.id).sort(),
    workerIds.sort(),
    'enabledProviders derives from the worker executor registry'
  );

  // VPS-executor providers (Cloudflare bot management blocks Worker egress) are
  // driven by the VPS executor from the registry, not from the Worker.
  const vpsIds = enabledForExecutor(EXECUTOR.VPS).map((c) => c.id);
  for (const id of ['multikino', 'cinemacity', 'luma', 'meetup', 'going', 'helios'] as const) {
    assert.ok(vpsIds.includes(id), `${id} enabled on vps`);
    assert.ok(!workerIds.includes(id), `${id} not on worker`);
    assert.ok(configOf(id)!.executors.vps, `${id} has a vps executor spec`);
  }
});

test('no-proxy: RA and maratonypolskie are Worker-only and planned into the window', () => {
  for (const id of [ProviderId.RESIDENTADVISOR, ProviderId.MARATONYPOLSKIE]) {
    const c = configOf(id)!;
    assert.equal(c.executors.worker, true, `${id} runs on the worker`);
    assert.equal(c.executors.vps, undefined, `${id} has no proxy path`);
  }
  const days = ['2026-09-25', '2026-09-26', '2026-09-27'];
  const units = planSeedUnits({ windowStart: days[0], days, batchId: 'b1', generation: 1 });
  const mp = units.filter((u) => u.provider === 'maratonypolskie');
  assert.equal(mp.length, days.length, 'one maratony day unit per window day');
  assert.ok(mp.every((u) => u.executor === 'worker'), 'maratony units are worker-only');
  const ra = units.filter((u) => u.provider === 'residentadvisor');
  assert.equal(ra.length, 1, 'one RA window unit');
  assert.equal(ra[0].executor, 'worker');
});

test('registry: executors, priority and vps specs are consistent', () => {
  // Every implementation has a registry config; every config maps to a provider.
  for (const p of SEED_PROVIDERS) assert.ok(configOf(p.id), `${p.id} in registry`);

  // Manual providers (browser-addon ingest, e.g. facebook) have NO executor —
  // they are dedupe-rank + ingest targets only, so they live in the registry but
  // not in SEED_PROVIDERS (nothing runs them; nothing can call fetchCandidates).
  const manual = PROVIDER_CONFIGS.filter((c) => !c.executors.worker && !c.executors.vps);
  for (const c of manual) assert.equal(c.transport, 'manual', `${c.id} manual has no executor`);
  assert.equal(PROVIDER_CONFIGS.length, SEED_PROVIDERS.length + manual.length);

  // Every provider is assigned to at least one executor, or is manual-only.
  for (const c of PROVIDER_CONFIGS) {
    if (c.executors.worker === true || c.executors.vps) continue;
    assert.equal(c.transport, 'manual', `${c.id} must be manual when it has no executor`);
  }

  // Priority ranks the dedupe winner (lower = canonical). Luma above going,
  // maratonypolskie/getyourguide are the lowest-priority fetch providers.
  assert.ok(priorityOf(ProviderId.LUMA) < priorityOf(ProviderId.GOING));
  assert.ok(priorityOf(ProviderId.MARATONYPOLSKIE) > priorityOf(ProviderId.MEETUP));
  assert.ok(priorityOf(ProviderId.GETYOURGUIDE) > priorityOf(ProviderId.MEETUP));
  assert.equal(priorityOf(ProviderId.MULTIKINO), 0);
  assert.equal(priorityOf('madeup' as ProviderId), 99, 'unknown sources rank last');

  // VPS executor specs point at a real output/checkpoint layout. Every VPS
  // provider covers the SAME seed window — no per-provider target config.
  for (const c of enabledForExecutor(EXECUTOR.VPS)) {
    const v = c.executors.vps!;
    assert.ok(v.output.endsWith('.json'));
    assert.ok(v.checkpoint.endsWith('-checkpoint.json'));
  }
});

test('multikino: parseMkFilms builds one film×cinema candidate per day', () => {
  const data = {
    result: [
      {
        filmId: 'HO00002696', filmTitle: 'Spider-Man: Całkiem nowy dzień',
        posterImageSrc: 'https://www.multikino.pl/-/media/spider-man.jpg?rev=abc',
        filmUrl: 'https://www.multikino.pl/filmy/spider-man',
        hasSessions: true,
        showingGroups: [
          { date: '2026-08-22T00:00:00', sessions: [
            { startTime: '2026-08-22T14:15:00', showTimeWithTimeZone: '2026-08-22T14:15:00+02:00', isSoldOut: false, sessionId: '110205' },
            { startTime: '2026-08-22T18:15:00', showTimeWithTimeZone: '2026-08-22T18:15:00+02:00', isSoldOut: false, sessionId: '110116' },
          ]},
        ],
      },
      { filmId: 'HO00000000', filmTitle: 'No sessions', hasSessions: true, showingGroups: [] },
    ],
  };
  const out = parseMkFilms(data, '0013', ['2026-08-22']);
  assert.equal(out.length, 1);
  const c = out[0];
  assert.equal(c.source, ProviderId.MULTIKINO);
  assert.equal(c.externalId, 'multikino-0013-HO00002696-2026-08-22');
  assert.equal(c.venue, 'Multikino Warszawa Złote Tarasy');
  assert.equal(c.city, 'Warszawa');
  assert.equal(c.startMs, Date.parse('2026-08-22T14:15:00+02:00'));
  assert.equal(c.link, 'https://www.multikino.pl/repertuar/warszawa-zlote-tarasy/filmy/spider-man', 'link scoped to the selected cinema');
  assert.equal(c.mediaUrl, 'https://www.multikino.pl/-/media/spider-man.jpg?rev=abc');
  assert.equal(c.thumbUrl, 'https://www.multikino.pl/-/media/spider-man.jpg?rev=abc&mw=240&mh=350');
  assert.equal(c.isSoldOut, false);
  assert.deepEqual(c.showtimeBooking, [
    { time: '14:15', kind: 'multikino', params: { cinemaId: '0013', filmId: 'HO00002696', sessionId: '110205' } },
    { time: '18:15', kind: 'multikino', params: { cinemaId: '0013', filmId: 'HO00002696', sessionId: '110116' } },
  ]);
});

test('multikino: parseMkFilms filters sold-out sessions when others are available and keeps all when all are sold out', () => {
  const data = {
    result: [
      { filmId: 'F1', filmTitle: 'Film', posterImageSrc: 'https://x.pl/p.jpg', hasSessions: true,
        showingGroups: [{ date: '2026-08-22T00:00:00', sessions: [
          { startTime: '2026-08-22T10:00:00', showTimeWithTimeZone: '2026-08-22T10:00:00+02:00', isSoldOut: true, sessionId: 's1' },
          { startTime: '2026-08-22T14:00:00', showTimeWithTimeZone: '2026-08-22T14:00:00+02:00', isSoldOut: true, sessionId: 's2' },
        ]} ] },
      { filmId: 'F2', filmTitle: 'Film 2', posterImageSrc: 'https://x.pl/p2.jpg', hasSessions: true,
        showingGroups: [{ date: '2026-08-22T00:00:00', sessions: [
          { startTime: '2026-08-22T10:00:00', showTimeWithTimeZone: '2026-08-22T10:00:00+02:00', isSoldOut: true, sessionId: 's3' },
          { startTime: '2026-08-22T14:00:00', showTimeWithTimeZone: '2026-08-22T14:00:00+02:00', isSoldOut: false, sessionId: 's4' },
        ]} ] },
    ],
  };
  const out = parseMkFilms(data, '0011', ['2026-08-22']);
  assert.equal(out.length, 2);
  assert.equal(out[0].isSoldOut, true);
  assert.equal(out[0].startMs, Date.parse('2026-08-22T10:00:00+02:00'));
  assert.deepEqual(out[0].times, ['10:00', '14:00']);
  assert.deepEqual(out[0].showtimeBooking, [
    { time: '10:00', kind: 'multikino', params: { cinemaId: '0011', filmId: 'F1', sessionId: 's1' } },
    { time: '14:00', kind: 'multikino', params: { cinemaId: '0011', filmId: 'F1', sessionId: 's2' } },
  ]);
  assert.equal(out[1].isSoldOut, false);
  assert.equal(out[1].startMs, Date.parse('2026-08-22T14:00:00+02:00'));
  assert.deepEqual(out[1].times, ['14:00']);
  assert.deepEqual(out[1].showtimeBooking, [
    { time: '14:00', kind: 'multikino', params: { cinemaId: '0011', filmId: 'F2', sessionId: 's4' } },
  ]);
});

test('multikino: parseMkFilms filters sessions to the target day only', () => {
  const data = {
    result: [
      { filmId: 'F1', filmTitle: 'Film', posterImageSrc: 'https://x.pl/p.jpg', hasSessions: true,
        showingGroups: [
          { date: '2026-08-21T00:00:00', sessions: [{ startTime: '2026-08-21T20:00:00', showTimeWithTimeZone: '2026-08-21T20:00:00+02:00' }] },
          { date: '2026-08-22T00:00:00', sessions: [{ startTime: '2026-08-22T20:00:00', showTimeWithTimeZone: '2026-08-22T20:00:00+02:00' }] },
        ] },
    ],
  };
  const out = parseMkFilms(data, '0013', ['2026-08-22']);
  assert.equal(out.length, 1);
  assert.equal(out[0].startMs, Date.parse('2026-08-22T20:00:00+02:00'));
});

test('multikino: parseMkFilms covers the whole seed window — one candidate per day', () => {
  const data = {
    result: [
      { filmId: 'F1', filmTitle: 'Film', posterImageSrc: 'https://x.pl/p.jpg', hasSessions: true,
        showingGroups: [
          { date: '2026-08-18T00:00:00', sessions: [{ startTime: '2026-08-18T20:00:00', showTimeWithTimeZone: '2026-08-18T20:00:00+02:00' }] },
          { date: '2026-08-19T00:00:00', sessions: [{ startTime: '2026-08-19T20:00:00', showTimeWithTimeZone: '2026-08-19T20:00:00+02:00' }] },
          { date: '2026-08-20T00:00:00', sessions: [{ startTime: '2026-08-20T20:00:00', showTimeWithTimeZone: '2026-08-20T20:00:00+02:00' }] },
        ] },
    ],
  };
  const days = ['2026-08-18', '2026-08-19', '2026-08-20'];
  const out = parseMkFilms(data, '0013', days);
  assert.equal(out.length, 3, 'one candidate per film×cinema×day in the window');
  assert.deepEqual(out.map((c) => c.externalId), [
    'multikino-0013-F1-2026-08-18',
    'multikino-0013-F1-2026-08-19',
    'multikino-0013-F1-2026-08-20',
  ]);
  assert.equal(out[0].startMs, Date.parse('2026-08-18T20:00:00+02:00'));
  assert.equal(out[2].startMs, Date.parse('2026-08-20T20:00:00+02:00'));
});

test('multikino: extractToken pulls microservicesToken out of Set-Cookie lines', () => {
  const cookies = [
    'microservicesRefreshToken=xyz; path=/; HttpOnly',
    'microservicesToken=eyJhbGciOiJIUzI1NiJ9; path=/; HttpOnly; Secure',
    '__cf_bm=abc; path=/',
  ];
  assert.equal(extractToken(cookies), 'eyJhbGciOiJIUzI1NiJ9');
  assert.equal(extractToken(['no-token-here']), null);
});

test('multikino: scopes cover the 18 enabled cinemas (38 total)', () => {
  assert.equal(MK_CINEMAS.length, 38);
  assert.equal(MK_CINEMAS.filter((c) => c.enabled).length, 18);
  const scopes = mkScopes();
  assert.equal(scopes.length, 18);
  // Poznań, Warszawa, Kraków, Gdańsk present; Radom / Zabrze disabled.
  assert.ok(scopes.includes('0011'));
  assert.ok(scopes.includes('0013'));
  assert.ok(scopes.includes('0005'));
  assert.ok(scopes.includes('0004'));
  assert.ok(!scopes.includes('0026'));
  assert.ok(!scopes.includes('0003'));
});

test('helios: link and booking come from the embedded movie, not the stale events map', () => {
  // Real API shape: e* keys carry stale events-map metadata (id/slug reused over
  // time), while the actual film is embedded per screening in screeningMovies.
  const payload = {
    movies: {
      m4506: { id: 4506, slug: 'ksiega-pustyni', title: 'Księga pustyni', sourceId: '971dfcb2-c70f-4461-b173-33d62be92867', posterPhoto: { url: 'https://img.helios.pl/filmy/ksiega-pustyni.jpg' } },
    },
    events: {
      e2677: { id: 2677, slug: 'drugie-zycie-salon-kultury-helios', name: 'Drugie życie - Salon Kultury Helios', posterPhoto: { url: 'https://img.helios.pl/events/2677.jpg' } },
    },
    screenings: {
      '2026-08-22': {
        m4506: {
          screenings: [
            { timeFrom: '2026-08-22 10:00:00', sourceId: '88567103-f418-4a7c-a8bf-e2e279cffb8f', cinemaSourceId: '815face9-2a1d-4c62-9b2f-a361574b79a2' },
            { timeFrom: '2026-08-22 14:40:00', sourceId: '4937d946-8177-4ca4-ae1a-ed1f63e2aa39', cinemaSourceId: '815face9-2a1d-4c62-9b2f-a361574b79a2' },
          ],
        },
        e2677: {
          screenings: [
            { timeFrom: '2026-08-22 17:00:00', sourceId: '6fe7acaa-9ace-4c92-a3a7-6e878eddac5b', cinemaSourceId: '815face9-2a1d-4c62-9b2f-a361574b79a2', screeningMovies: [{ movie: { id: 4484, slug: 'drugie-zycie', title: 'Drugie życie', sourceId: 'efba3b90-d2db-4d41-b474-60d596a59302', posterPhoto: { url: 'https://img.helios.pl/filmy/drugie-zycie.jpg' } } }] },
          ],
        },
      },
    },
  };
  const out = parseHeliosPayload(payload as any, '25', '2026-08-22');
  assert.equal(out.length, 2);

  const film = out.find((c) => c.externalId.includes('ksiega-pustyni'))!;
  assert.equal(film.link, 'https://www.helios.pl/poznan/kino-helios/filmy/ksiega-pustyni-4506');
  assert.deepEqual(film.showtimeBooking, [
    { time: '10:00', kind: 'helios', params: { screen: '88567103-f418-4a7c-a8bf-e2e279cffb8f', cinema: '815face9-2a1d-4c62-9b2f-a361574b79a2', itemId: '971dfcb2-c70f-4461-b173-33d62be92867', itemSourceId: '4506' } },
    { time: '14:40', kind: 'helios', params: { screen: '4937d946-8177-4ca4-ae1a-ed1f63e2aa39', cinema: '815face9-2a1d-4c62-9b2f-a361574b79a2', itemId: '971dfcb2-c70f-4461-b173-33d62be92867', itemSourceId: '4506' } },
  ]);

  // The event key must link the ACTUAL film (embedded movie), not the stale
  // events-map slug/id (which previously produced e.g. in-the-heights-2677).
  const event = out.find((c) => c.externalId.includes('drugie-zycie'))!;
  assert.equal(event.title, 'Drugie życie');
  assert.equal(event.link, 'https://www.helios.pl/poznan/kino-helios/filmy/drugie-zycie-4484');
  assert.equal(event.mediaUrl, 'https://img.helios.pl/filmy/drugie-zycie.jpg');
  assert.deepEqual(event.showtimeBooking, [
    { time: '17:00', kind: 'helios', params: { screen: '6fe7acaa-9ace-4c92-a3a7-6e878eddac5b', cinema: '815face9-2a1d-4c62-9b2f-a361574b79a2', itemId: 'efba3b90-d2db-4d41-b474-60d596a59302', itemSourceId: '4484' } },
  ]);
});

test('cinemacity: booking carries the per-event order id and cinema code', () => {
  const data = {
    body: {
      films: [{ id: '8295s2r', name: 'Buntownik', posterLink: 'https://img.cc.pl/buntownik.jpg' }],
      events: [
        { id: '1647332', filmId: '8295s2r', eventDateTime: '2026-08-22T10:10:00', soldOut: false },
        { id: '1646304', filmId: '8295s2r', eventDateTime: '2026-08-22T11:50:00', soldOut: false },
      ],
    },
  };
  const out = parseCcScope(data, '1081', '2026-08-22');
  assert.equal(out.length, 1);
  const c = out[0];
  assert.equal(c.link, 'https://www.cinema-city.pl/filmy/8295s2r');
  assert.deepEqual(c.times, ['10:10', '11:50']);
  assert.deepEqual(c.showtimeBooking, [
    { time: '10:10', kind: 'cinemacity', params: { order: '1647332', cinema: '1081' } },
    { time: '11:50', kind: 'cinemacity', params: { order: '1646304', cinema: '1081' } },
  ]);
});

test('cinemacity: parseCcScope filters sold-out screenings when others are available and keeps all when all are sold out', () => {
  const data = {
    body: {
      films: [
        { id: 'f-partial', name: 'Partial Film', posterLink: 'https://img.cc.pl/p1.jpg' },
        { id: 'f-full', name: 'Full Film', posterLink: 'https://img.cc.pl/p2.jpg' },
      ],
      events: [
        { id: '101', filmId: 'f-partial', eventDateTime: '2026-08-22T10:10:00', soldOut: true },
        { id: '102', filmId: 'f-partial', eventDateTime: '2026-08-22T14:30:00', soldOut: false },
        { id: '201', filmId: 'f-full', eventDateTime: '2026-08-22T12:00:00', soldOut: true },
        { id: '202', filmId: 'f-full', eventDateTime: '2026-08-22T18:00:00', soldOut: true },
      ],
    },
  };
  const out = parseCcScope(data, '1081', '2026-08-22');
  assert.equal(out.length, 2);
  const partial = out.find((c) => c.externalId === 'cinemacity-f-partial-1081-2026-08-22')!;
  assert.equal(partial.isSoldOut, false);
  assert.equal(partial.startMs, Date.parse('2026-08-22T14:30:00+02:00'));
  assert.deepEqual(partial.times, ['14:30']);
  assert.deepEqual(partial.showtimeBooking, [
    { time: '14:30', kind: 'cinemacity', params: { order: '102', cinema: '1081' } },
  ]);

  const full = out.find((c) => c.externalId === 'cinemacity-f-full-1081-2026-08-22')!;
  assert.equal(full.isSoldOut, true);
  assert.equal(full.startMs, Date.parse('2026-08-22T12:00:00+02:00'));
  assert.deepEqual(full.times, ['12:00', '18:00']);
  assert.deepEqual(full.showtimeBooking, [
    { time: '12:00', kind: 'cinemacity', params: { order: '201', cinema: '1081' } },
    { time: '18:00', kind: 'cinemacity', params: { order: '202', cinema: '1081' } },
  ]);
});

test('luma: parseLumaEntry keeps offline events, drops online, UTC start', async () => {
  const { parseLumaEntry } = await import('../src/seed/providers/luma');
  const opts = { day: '2026-08-18', dayStart: 0, dayEnd: 0 };
  const entry: any = {
    start_at: '2026-08-18T14:00:00.000Z',
    event: {
      api_id: 'evt-XYZ',
      name: 'Vibe Coding Jam',
      timezone: 'Europe/Warsaw',
      url: 'vid3g51z',
      location_type: 'offline',
      coordinate: { latitude: 52.2297, longitude: 21.0122 },
      geo_address_info: { city: 'Warszawa', address: 'Wincentego Rzymowskiego 53', short_address: 'Adgar Wave, Wincentego Rzymowskiego 53, Warszawa' },
      cover_url: 'https://images.lumacdn.com/uploads/ak/x.png',
    },
  };
  const c = await parseLumaEntry(entry, 'Warszawa', { lat: 52.2297, lng: 21.0122 }, opts);
  assert.ok(c);
  assert.equal(c!.externalId, 'luma-evt-XYZ');
  assert.equal(c!.venue, 'Adgar Wave');
  assert.equal(c!.address, 'Wincentego Rzymowskiego 53');
  assert.equal(c!.lat, 52.2297);
  assert.equal(new Date(c!.startMs).toISOString(), '2026-08-18T14:00:00.000Z'); // true UTC
  assert.equal(c!.link, 'https://lu.ma/vid3g51z');

  // online → dropped
  const online = await parseLumaEntry({ ...entry, event: { ...entry.event, location_type: 'online' } }, 'Warszawa', { lat: 1, lng: 1 }, opts);
  assert.equal(online, null);
});

test('luma: obfuscated geo falls back to sublocality as the venue', async () => {
  const { parseLumaEntry } = await import('../src/seed/providers/luma');
  const opts = { day: '2026-08-18', dayStart: 0, dayEnd: 0 };
  const entry: any = {
    start_at: '2026-08-18T10:00:00.000Z',
    event: {
      api_id: 'evt-OBF', name: 'Secret Meetup', location_type: 'offline',
      coordinate: { latitude: 52.4, longitude: 16.9 },
      geo_address_info: { mode: 'obfuscated', city: 'Poznań', sublocality: 'Poznań Old Town' },
      cover_url: 'https://images.lumacdn.com/uploads/ak/x.png',
    },
  };
  const c = await parseLumaEntry(entry, 'Poznań', { lat: 52.4, lng: 16.9 }, opts);
  assert.ok(c);
  assert.equal(c!.venue, 'Poznań Old Town');
});

test('luma: parseLumaEntry maps ticket_info.spots_remaining to isSoldOut', async () => {
  const { parseLumaEntry } = await import('../src/seed/providers/luma');
  const opts = { day: '2026-08-18', dayStart: 0, dayEnd: 0 };
  const baseEvent = {
    api_id: 'evt-CAP',
    name: 'AI Builders Warsaw',
    location_type: 'offline',
    coordinate: { latitude: 52.2297, longitude: 21.0122 },
    geo_address_info: { city: 'Warszawa', short_address: 'HubHub, Warszawa' },
    cover_url: 'https://images.lumacdn.com/uploads/ak/x.png',
  };
  const soldOut = await parseLumaEntry(
    { start_at: '2026-08-18T17:00:00.000Z', ticket_info: { spots_remaining: 0, is_near_capacity: false, is_free: true }, waitlist_active: true, event: baseEvent },
    'Warszawa',
    { lat: 52.2297, lng: 21.0122 },
    opts,
  );
  assert.equal(soldOut?.isSoldOut, true);

  const available = await parseLumaEntry(
    { start_at: '2026-08-18T17:00:00.000Z', ticket_info: { spots_remaining: 12, is_free: false, price: { cents: 5000, currency: 'pln' } }, event: baseEvent },
    'Warszawa',
    { lat: 52.2297, lng: 21.0122 },
    opts,
  );
  assert.equal(available?.isSoldOut, false);

  const unlimited = await parseLumaEntry(
    { start_at: '2026-08-18T17:00:00.000Z', ticket_info: { spots_remaining: null }, event: baseEvent },
    'Warszawa',
    { lat: 52.2297, lng: 21.0122 },
    opts,
  );
  assert.equal(unlimited?.isSoldOut, false);

  const missingInfo = await parseLumaEntry(
    { start_at: '2026-08-18T17:00:00.000Z', event: baseEvent },
    'Warszawa',
    { lat: 52.2297, lng: 21.0122 },
    opts,
  );
  assert.equal(missingInfo?.isSoldOut, false);
});

test('meetup: parseMeetupNode uses venue coords, resolves (0,0) via fallback, PHYSICAL only', async () => {
  const { parseMeetupNode } = await import('../src/seed/providers/meetup');
  const opts = { day: '2026-08-18', dayStart: 0, dayEnd: 0 };
  const fb = { lat: 52.4064, lng: 16.9252 };
  const node: any = {
    id: '123', title: 'Startup Poznan', dateTime: '2026-08-27T18:30:00+02:00', eventType: 'PHYSICAL',
    eventUrl: 'https://www.meetup.com/pl-PL/startup-poznan/events/123/',
    venue: { id: '1', name: 'Ministerstwo Browaru', address: 'Wroniecka 16', city: 'Poznań', lat: 52.410248, lon: 16.934267 },
    featuredEventPhoto: { highResUrl: 'https://secure.meetupstatic.com/photos/event/x/highres_1.jpeg' },
    group: { name: 'Startup Poznan', urlname: 'startup-poznan' },
  };
  const c = await parseMeetupNode(node, 'Poznań', fb, opts);
  assert.ok(c);
  assert.equal(c!.externalId, 'meetup-123');
  assert.equal(c!.lat, 52.410248);
  assert.equal(c!.lng, 16.934267);
  assert.equal(c!.venue, 'Ministerstwo Browaru');

  // (0,0) venue with an unresolvable name → deterministic city-center fallback.
  const zero = await parseMeetupNode({
    ...node,
    venue: { id: '2', name: 'XYZ No Such Venue 448812', address: 'ul. Niewiadoma 0', city: 'Poznań', lat: 0, lon: 0 },
  }, 'Poznań', fb, opts);
  assert.ok(zero);
  assert.equal(zero!.lat, fb.lat);
  assert.equal(zero!.lng, fb.lng);

  // ONLINE → dropped
  const online = await parseMeetupNode({ ...node, eventType: 'ONLINE' }, 'Poznań', fb, opts);
  assert.equal(online, null);
});

test('meetup: parseMeetupNode filters non-ACTIVE status and computes isSoldOut from maxTickets and rsvpsClosed', async () => {
  const { parseMeetupNode, fetchMeetupCity } = await import('../src/seed/providers/meetup');
  const opts = { day: '2026-08-18', dayStart: 0, dayEnd: 0 };
  const fb = { lat: 52.2297, lng: 21.0122 };
  const baseNode = {
    id: '555',
    title: 'Warsaw JS',
    dateTime: '2026-08-27T18:30:00+02:00',
    eventType: 'PHYSICAL',
    status: 'ACTIVE',
    venue: { id: '1', name: 'Campus', address: 'Ząbkowska 33', city: 'Warszawa', lat: 52.256, lon: 21.045 },
    featuredEventPhoto: { highResUrl: 'https://secure.meetupstatic.com/photos/event/x/highres_1.jpeg' },
    group: { name: 'Warsaw JS', urlname: 'warsawjs' },
  };

  const activeAvailable = await parseMeetupNode(
    { ...baseNode, maxTickets: 33, going: { totalCount: 26 }, rsvpSettings: { rsvpsClosed: false } },
    'Warszawa',
    fb,
    opts,
  );
  assert.equal(activeAvailable?.isSoldOut, false);

  const full = await parseMeetupNode(
    { ...baseNode, maxTickets: 10, going: { totalCount: 10 }, rsvpSettings: { rsvpsClosed: false } },
    'Warszawa',
    fb,
    opts,
  );
  assert.equal(full?.isSoldOut, true);

  const unlimited = await parseMeetupNode(
    { ...baseNode, maxTickets: 0, going: { totalCount: 20 }, rsvpSettings: { rsvpsClosed: false } },
    'Warszawa',
    fb,
    opts,
  );
  assert.equal(unlimited?.isSoldOut, false);

  const closed = await parseMeetupNode(
    { ...baseNode, maxTickets: 0, going: { totalCount: 5 }, rsvpSettings: { rsvpsClosed: true } },
    'Warszawa',
    fb,
    opts,
  );
  assert.equal(closed?.isSoldOut, true);

  const cancelled = await parseMeetupNode({ ...baseNode, status: 'CANCELLED' }, 'Warszawa', fb, opts);
  assert.equal(cancelled, null);

  const past = await parseMeetupNode({ ...baseNode, status: 'PAST' }, 'Warszawa', fb, opts);
  assert.equal(past, null);

  const prevFetch = globalThis.fetch;
  let sentQuery = '';
  globalThis.fetch = (async (_input: RequestInfo | URL, init?: RequestInit) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as { query?: string };
    sentQuery = body.query ?? '';
    return new Response(JSON.stringify({ data: { result: { edges: [], pageInfo: { hasNextPage: false } } } }), { status: 200 });
  }) as typeof fetch;
  try {
    await fetchMeetupCity({ day: '2026-08-27', dayStart: Date.parse('2026-08-27T00:00:00Z'), dayEnd: 0 }, 'warszawa');
    assert.ok(sentQuery.includes('status'));
    assert.ok(sentQuery.includes('maxTickets'));
    assert.ok(sentQuery.includes('rsvpSettings { rsvpsClosed }'));
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('vps runtime: fetchWithRetry retries a flaky scope fetch, succeeds on retry', async () => {
  const { fetchWithRetry } = await import('../src/seed/executors/vps/runtime');
  let calls = 0;
  const src = {
    source: 'meetup',
    scopes: () => ['warszawa'],
    scopeGeo: () => null,
    fetchScope: async () => { calls++; if (calls < 3) throw new Error('fetch failed'); return []; },
  } as never;
  const result = await fetchWithRetry(src, 'warszawa', {} as never, { retryDelayMs: 0 });
  assert.equal(calls, 3, 'two failed attempts then a success');
  assert.deepEqual(result, []);
});

test('vps runtime: fetchWithRetry throws when every attempt fails', async () => {
  const { fetchWithRetry } = await import('../src/seed/executors/vps/runtime');
  const src = {
    source: 'meetup',
    scopes: () => ['warszawa'],
    scopeGeo: () => null,
    fetchScope: async () => { throw new Error('boom'); },
  } as never;
  await assert.rejects(fetchWithRetry(src, 'warszawa', {} as never, { retryDelayMs: 0 }), /boom/);
});

test('vps runners: going = single "all" scope, helios = full cinema catalog with geo anchors', async () => {
  const { goingSource } = await import('../src/seed/executors/vps/runners/going');
  const { heliosSource } = await import('../src/seed/executors/vps/runners/helios');
  assert.deepEqual(goingSource.scopes(), ['all']);
  assert.equal(goingSource.scopeGeo('all'), null);
  const scopes = heliosSource.scopes();
  assert.ok(scopes.length >= 40, `helios covers the full catalog (${scopes.length})`);
  const geo = heliosSource.scopeGeo(scopes[0]);
  assert.ok(geo && typeof geo.lat === 'number' && typeof geo.lng === 'number', 'helios scopeGeo anchors a cinema');
});

test('goingTags: category_slug maps to canonical tags (koncert/teatr/inne)', () => {
  assert.deepEqual(goingTags('koncert', 'Anything'), ['muzyka'], 'koncert → muzyka');
  assert.deepEqual(goingTags('teatr', 'Anything'), ['teatr'], 'teatr → teatr');
  assert.deepEqual(goingTags('sport', 'Wyścigi konne na Torze Służewiec'), ['inne'], 'sport → inne');
  assert.deepEqual(goingTags('inne', 'Targi dla Zwierzaków | Gdańsk'), ['inne'], 'inne → inne');
  // Category wins even if the title would suggest something else.
  assert.deepEqual(goingTags('koncert', 'Kabaret w operze'), ['muzyka'], 'koncert wins over "kabaret" in title');
});

test('goingTags: kultura tags filmy only with a strong title signal (real film titles)', () => {
  for (const [slug, title, tag] of [
    ['kultura', 'BRAT, reż. Maciej Sobieszczański', 'filmy'],
    ['kultura', 'HISTORIE RÓWNOLEGŁE, reż. Asghar Farhadi', 'filmy'],
    ['kultura', 'KARNETY - 15. MIĘDZYNARODOWY FESTIWAL FILMOWY HOMMAG', 'filmy'],
    ['kultura', 'URZĄD PEŁEN DOKUMENTÓW, pokaz filmów dokumentalnych', 'filmy'],
    ['kultura', 'DYRYGENT, reż. Ondrej Provaznik', 'filmy'],
  ] as const) {
    assert.deepEqual(goingTags(slug, title), [tag], `"${title}" → ${tag}`);
  }
  // kultura WITHOUT a film signal stays untagged (safer).
  assert.equal(goingTags('kultura', 'Wernisaż wystawy malarstwa'), null, 'art exhibition → null');
  assert.equal(goingTags('kultura', 'Spotkanie autorskie'), null, 'no film keyword → null');
});

test('goingTags: empty/ambiguous leaves untagged (null) — never guesses', () => {
  // rozrywka has no canonical tag → null.
  assert.equal(goingTags('rozrywka', 'Pub Quiz w The Beer Spot'), null, 'rozrywka → null');
  assert.equal(goingTags('rozrywka', 'Silent Disco na dachu'), null, 'rozrywka → null');
  assert.deepEqual(goingTags('sport', 'TURNIEJ O PUCHAR PREZYDENTA STAROGARDU GDAŃSKIEGO'), ['inne'], 'sport → inne');
  // Unknown / missing inputs.
  assert.equal(goingTags(undefined, 'X'), null, 'no slug → null');
  assert.equal(goingTags('', 'X'), null, 'empty slug → null');
  assert.deepEqual(goingTags('koncert', ''), ['muzyka'], 'koncert with empty title still tagged');
  assert.equal(goingTags('nieznany-slug', 'Rock Festival'), null, 'unknown slug → null');
  // Case-insensitivity in the film keyword.
  assert.deepEqual(goingTags('kultura', 'SEANS FILMOWY NA DACHU'), ['filmy'], 'uppercase film keywords');
});

test('goingTags: real concert titles from the live feed', () => {
  for (const t of ['Koncert Chopinowski W Najpiękniejszej Sali Koncertowej', 'Koncert Przy Świecach', 'JAZZ PO POLSKU: Sylwester Ostrowski', 'Junior Jazz', 'Gromee', 'Kaśka Sochacka - Lato w Amfiteatrach | USTROŃ']) {
    assert.deepEqual(goingTags('koncert', t), ['muzyka'], `"${t}" → muzyka`);
  }
});

test('goingTags: classifies music in rozrywka and kultura without false positives', () => {
  assert.deepEqual(
    goingTags('rozrywka', 'SYLWESTER ELEKTRYKÓW: PLANETARIUM', ['_house', '_techno', '_sylwester2020']),
    ['muzyka'],
  );
  assert.deepEqual(
    goingTags('rozrywka', 'Jazzowy Dancing w Hotelu Bristol', ['jazz', 'taniec']),
    ['muzyka'],
  );
  assert.deepEqual(goingTags('rozrywka', 'Polski Rock - Dobry Rock!'), ['muzyka']);
  assert.deepEqual(goingTags('rozrywka', 'Singers Battle - KARAOKE LIVE BAND'), ['muzyka']);
  assert.deepEqual(
    goingTags('kultura', 'Koncert Wiedeński na bis', null, 'Filharmonia Zielonogórska'),
    ['muzyka'],
  );
  assert.deepEqual(
    goingTags('kultura', 'Gala Sylwestrowa - Opowieści Tysiąca i jednej nocy', ['_sylwester2020'], 'Filharmonia Zielonogórska'),
    ['muzyka'],
  );
  assert.deepEqual(
    goingTags('kultura', '„Chopin – Poeta Fortepianu” – Grzegorz Niemczuk', ['_klasyka'], 'Polska Filharmonia Bałtycka'),
    ['muzyka'],
  );
  assert.deepEqual(goingTags('kultura', 'Koncert z muzyką filmową'), ['muzyka']);

  assert.equal(
    goingTags('rozrywka', 'Twój tydzień w Alpach z Taksidi | Voucher', ['pop', '_house', 'sporty-zimowe']),
    null,
  );
  assert.equal(goingTags('kultura', 'IV KONFERENCJA AI w MUZYCE - FUTUROPOLIS'), null);
  assert.equal(goingTags('rozrywka', 'Klub Dziewczyński | Jak odróżniać fakty od opinii?', null, 'Klub Empik'), null);
  assert.equal(goingTags('rozrywka', 'Świąteczna Przygoda Peppy', ['_kids-2'], 'Klub Empik'), null);
  assert.equal(goingTags('rozrywka', 'ŚWIĄTECZNE MALOWANIE PRZY GRZAŃCU W KRAKOWIE!'), null);
  assert.equal(goingTags('rozrywka', 'Warsaw Coffee Festiwal 2027', ['targi']), null);
  assert.equal(goingTags('rozrywka', 'DEAD INK EVENT', ['tattoo']), null);
  assert.equal(goingTags('kultura', 'Balet VAN GOGH - obraz w ruchu', ['balet']), null);
  assert.equal(goingTags('kultura', 'Oto Oliver Twist 12:00', ['musical']), null);
  assert.equal(goingTags('rozrywka', 'Pora na Performans', ['burleska', 'drag-show']), null);
  assert.equal(goingTags('rozrywka', 'Rodzinne warsztaty kreatywne z Ewą'), null);
});
