import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dice, venueSimilarity, matchVenueGeo, VENUE_MATCH_THRESHOLD } from '../src/seed/venues/venueMatch';
import { upsertVenue, resolveVenueGeo, venueKey, VenueSession } from '../src/seed/venues/venueStore';

test('venueMatch: trigram matches Kinoteatr variants, avoids false positives', () => {
  assert.ok(venueSimilarity('Kino Teatr Apollo', 'Kinoteatr Apollo') > 0.8);
  assert.ok(venueSimilarity('Kino Muza w Poznaniu', 'Teatr Muzyczny w Poznaniu') < 0.5);
  assert.ok(venueSimilarity('Sala koncertowa w podziemiach Bazyliki św. Józefa', 'Sala koncertowa w podziemiach Bazyliki św. Józefa') > VENUE_MATCH_THRESHOLD);
  void dice;
});

test('venueMatch: matchVenueGeo returns geo or null', () => {
  const cache = [
    { name: 'Kinoteatr Apollo', geo: { lat: 52.405, lng: 16.927 } },
    { name: 'Ogród Dendrologiczny Uniwersytetu Przyrodniczego', geo: { lat: 52.427, lng: 16.896 } },
  ];
  const g = matchVenueGeo('Kino Teatr Apollo', cache);
  assert.ok(g);
  assert.ok(Math.abs(g.lat - 52.405) < 0.001);
  assert.equal(matchVenueGeo('Nieznane Miejsce', cache), null);
});

test('venueMatch: real-world short-name and abbreviation pairs match', () => {
  // Prefixed venue vs bare name ("Klub Tama" vs kupbilecik "Tama").
  assert.ok(venueSimilarity('Klub Tama', 'Tama') >= VENUE_MATCH_THRESHOLD);
  assert.ok(venueSimilarity('Klub 2progi', '2progi') >= VENUE_MATCH_THRESHOLD);
  // Abbreviation vs full name (Aula UAM = Uniwersytet Adama Mickiewicza).
  assert.ok(venueSimilarity('Aula UAM', 'Aula Uniwersytetu Adama Mickiewicza') >= VENUE_MATCH_THRESHOLD);
  // Ordinary substrings must NOT match (guard against "Koncert" in a title).
  assert.ok(venueSimilarity('Sala Koncertowa Fryderyk', 'Koncert') < VENUE_MATCH_THRESHOLD);
  assert.ok(venueSimilarity('Kino Muza', 'Teatr Muzyczny') < VENUE_MATCH_THRESHOLD);
});

test('venueMatch: a bare city name is a place, not a venue', () => {
  // The production case: "Poznań" scored 1.0 against "Multikino Poznań Stary
  // Browar", became its alias, and every "… Poznań" name then matched that alias.
  assert.ok(venueSimilarity('Poznań', 'Multikino Poznań Stary Browar') < VENUE_MATCH_THRESHOLD);
  assert.ok(venueSimilarity('aleja Armii Poznań', 'Poznań') < VENUE_MATCH_THRESHOLD);
  assert.ok(venueSimilarity('Knyfyrtel Hackerspace Poznań', 'Poznań') < VENUE_MATCH_THRESHOLD);
  // A distinctive short word still matches (the documented "Klub Tama" case).
  assert.ok(venueSimilarity('Klub Tama', 'Tama') >= VENUE_MATCH_THRESHOLD);
});

test('venueMatch: prefers same-city venue, ignores other city', () => {
  const cache = [
    { name: 'Tama', geo: { lat: 52.2297, lng: 21.0122 }, city: 'warszawa' },
    { name: 'Klub Tama', geo: { lat: 52.4064, lng: 16.9252 }, city: 'poznan' },
  ];
  const wa = matchVenueGeo('Klub Tama', cache, 'warszawa');
  assert.ok(wa);
  assert.ok(Math.abs(wa!.lat - 52.2297) < 0.001, 'should pick Warszawa Tama');
  const poz = matchVenueGeo('Klub Tama', cache, 'poznan');
  assert.ok(poz);
  assert.ok(Math.abs(poz!.lat - 52.4064) < 0.001, 'should pick Poznań Klub Tama');
});

test('venueMatch: live production pairs match to the right city geo', () => {
  // Real venue store (geo verified on 2026-08-16). "I like Chopin" exists
  // in Gdańsk AND Warszawa with different coordinates — city disambiguates.
  const gdansk = [
    { name: 'I like Chopin', geo: { lat: 54.3549, lng: 18.6494 }, city: 'gdansk' },
    { name: 'Kościół św. Katarzyny', geo: { lat: 54.3544, lng: 18.6524 }, city: 'gdansk' },
    { name: 'Sala pod Bazyliką Mariacką', geo: { lat: 54.3499, lng: 18.6531 }, city: 'gdansk' },
  ];
  const warszawa = [{ name: 'I like Chopin', geo: { lat: 52.2297, lng: 21.0122 }, city: 'warszawa' }];
  const krakow = [{ name: 'Royal Chopin Hall', geo: { lat: 50.0532, lng: 19.9379 }, city: 'krakow' }];
  const wroclaw = [
    { name: 'Katedra Marii Magdaleny', geo: { lat: 51.1095, lng: 17.0347 }, city: 'wroclaw' },
    { name: 'Vertigo Jazz Club & Restaurant', geo: { lat: 51.1095, lng: 17.0347 }, city: 'wroclaw' },
  ];

  // Same name, different city → correct geo per city (mixed cache, both cities present).
  const mixed = [...gdansk, ...warszawa];
  const g = matchVenueGeo('I like Chopin', mixed, 'gdansk');
  assert.ok(g && Math.abs(g.lat - 54.3549) < 0.001, 'Gdańsk I like Chopin');
  const w = matchVenueGeo('I like Chopin', mixed, 'warszawa');
  assert.ok(w && Math.abs(w.lat - 52.2297) < 0.001, 'Warszawa I like Chopin');

  // Other real pairs.
  assert.ok(Math.abs(matchVenueGeo('Kościół św. Katarzyny', gdansk, 'gdansk')!.lat - 54.3544) < 0.001);
  assert.ok(Math.abs(matchVenueGeo('Sala pod Bazyliką Mariacką', gdansk, 'gdansk')!.lat - 54.3499) < 0.001);
  assert.ok(Math.abs(matchVenueGeo('Royal Chopin Hall', krakow, 'krakow')!.lat - 50.0532) < 0.001);
  assert.ok(Math.abs(matchVenueGeo('Katedra Marii Magdaleny', wroclaw, 'wroclaw')!.lat - 51.1095) < 0.001);
  assert.ok(Math.abs(matchVenueGeo('Vertigo Jazz Club & Restaurant', wroclaw, 'wroclaw')!.lat - 51.1095) < 0.001);

  // Distinct venue in the same city must NOT cross-match.
  assert.equal(matchVenueGeo('Kościół św. Katarzyny', mixed, 'warszawa'), null);
});

test('venueMatch: generic name must not match a different-city venue', () => {
  // City-less Warszawa-geo "Amfiteatr" + the correct Mrągowo one.
  const cache = [
    { name: 'Amfiteatr Wolskiego Centrum Kultury', geo: { lat: 52.2309856, lng: 20.9492338 }, city: 'warszawa' },
    { name: 'Amfiteatr w Mrągowie', geo: { lat: 53.8719008, lng: 21.3242328 }, city: 'mragowo' },
  ];
  const mragowo = matchVenueGeo('Amfiteatr', cache, 'mragowo');
  assert.ok(mragowo && Math.abs(mragowo.lat - 53.8719008) < 0.001, 'should pick the Mrągowo amphitheater');
  // A city with no same-name venue → null (never falls back to Warszawa).
  assert.equal(matchVenueGeo('Amfiteatr', cache, 'krakow'), null);
});

// In-memory D1 mock with a `venues` table (minimal, only what venueStore needs).
type MockVenue = { id: string; name: string; aliases: string; lat: number; lng: number; city: string | null; sources: string; hit_count: number; first_seen: number; last_seen: number; created_at: number };
function mockDb() {
  const db = {
    _venues: [] as MockVenue[],
    prepare: (sql: string) => {
      const norm = (v: unknown) => (v === undefined ? null : v);
      return {
        bind: (...p: unknown[]) => {
          const params = p.map(norm);
          return {
            run: async () => {
              if (sql.startsWith('INSERT INTO venues')) {
                // SQL: (id, name, '[]' literal, lat, lng, city, sources, 1, first_seen, last_seen, created_at)
                db._venues.push({
                  id: params[0] as string, name: params[1] as string, aliases: '[]',
                  lat: params[2] as number, lng: params[3] as number, city: params[4] as string | null,
                  sources: params[5] as string, hit_count: 1, first_seen: params[6] as number,
                  last_seen: params[7] as number, created_at: params[8] as number,
                });
              } else if (sql.startsWith('UPDATE venues')) {
                // bind: (lat, lng, aliases, sources, city, last_seen, id)
                const id = params[6];
                const v = db._venues.find((r) => r.id === id);
                if (v) { v.lat = params[0] as number; v.lng = params[1] as number; v.aliases = params[2] as string; v.sources = params[3] as string; v.city = params[4] as string | null; v.hit_count += 1; v.last_seen = params[5] as number; }
              } else if (sql.includes('hit_count=hit_count+1')) {
                const id = params[1];
                const v = db._venues.find((r) => r.id === id);
                if (v) { v.hit_count += 1; v.last_seen = params[0] as number; }
              }
              return {};
            },
            first: async () => {
              if (sql.includes('city IS NULL AND id =')) {
                return db._venues.find((r) => r.city === null && r.id === String(params[0] ?? '')) || null;
              }
              return null;
            },
            all: async () => ({
              results: sql.includes('(city = ? OR city IS NULL)')
                ? db._venues.filter((r) => r.city === null || (r.city || '').toLowerCase() === String(params[0] ?? '').toLowerCase())
                : sql.includes('WHERE city = ?')
                ? db._venues.filter((r) => (r.city || '').toLowerCase() === String(params[0] ?? '').toLowerCase())
                : [...db._venues],
            }),
          };
        },
        all: async () => {
          const all = [...db._venues];
          return { results: all };
        },
      };
    },
  } as unknown as D1Database & { _venues: MockVenue[] };
  return db;
}

test('venueStore: upsert creates, fuzzy-matches alias, resolves', async () => {
  const db = mockDb();
  await upsertVenue(db, { name: 'Sala Koncertowa Fryderyk', lat: 52.25, lng: 21.01, city: 'warszawa', provider: 'going' });
  // Same venue with a slightly different spelling → fuzzy match (alias), not a new row.
  const id2 = await upsertVenue(db, { name: 'Sala koncertowa Fryderyk', lat: 52.25, lng: 21.01, provider: 'kupbilecik', ref: '3326' });
  assert.equal(id2, venueKey('Sala Koncertowa Fryderyk'));
  // resolve by the alias spelling works.
  const geo = await resolveVenueGeo(db, 'Sala koncertowa Fryderyk');
  assert.ok(geo);
  assert.ok(Math.abs(geo!.lat - 52.25) < 0.001);
  // unrelated venue → null.
  assert.equal(await resolveVenueGeo(db, 'Teatr Wielki w Poznaniu'), null);
});

test('venueStore: same venue name in different cities resolves to the right geo', async () => {
  const db = mockDb();
  // Two distinct venues that look alike — Warszawa "Tama" vs Poznań "Klub Tama".
  await upsertVenue(db, { name: 'Tama', lat: 52.2297, lng: 21.0122, city: 'warszawa', provider: 'going' });
  await upsertVenue(db, { name: 'Klub Tama', lat: 52.4064, lng: 16.9252, city: 'poznan', provider: 'going' });
  // Same name+city → warszawa.
  const wa = await resolveVenueGeo(db, 'Tama', 'warszawa');
  assert.ok(wa);
  assert.ok(Math.abs(wa!.lat - 52.2297) < 0.001, `warszawa lat=${wa?.lat}`);
  // Different name but same semantic + city → poznan.
  const poz = await resolveVenueGeo(db, 'Tama', 'poznan');
  assert.ok(poz);
  assert.ok(Math.abs(poz!.lat - 52.4064) < 0.001, `poznan lat=${poz?.lat}`);
  // Unknown city must NOT fall back to another city's venue (no cross-city match).
  const noCity = await resolveVenueGeo(db, 'Tama', 'nieznane');
  assert.equal(noCity, null);
});

test('venueStore: generic name never resolves to a different city venue', async () => {
  const db = mockDb();
  // The real polluted case: a city-less "Amfiteatr" with Warszawa geo + the
  // correct Mrągowo amphitheater.
  await upsertVenue(db, { name: 'Amfiteatr Wolskiego Centrum Kultury', lat: 52.2309856, lng: 20.9492338, provider: 'going' });
  await upsertVenue(db, { name: 'Amfiteatr w Mrągowie', lat: 53.8719008, lng: 21.3242328, city: 'mragowo', provider: 'going' });

  // Mrągowo "Amfiteatr" → the Mrągowo amphitheater, NOT the Warszawa one.
  const mragowo = await resolveVenueGeo(db, 'Amfiteatr', 'mragowo');
  assert.ok(mragowo);
  assert.ok(Math.abs(mragowo!.lat - 53.8719008) < 0.001, `mragowo lat=${mragowo?.lat}`);
  // City-less Warszawa row must not match a different city.
  assert.equal(await resolveVenueGeo(db, 'Amfiteatr', 'krakow'), null);
});

test('venueStore: venueKey normalizes diacritics and spaces', () => {
  assert.equal(venueKey('Sala Koncertowa Fryderyk'), 'salakoncertowafryderyk');
  assert.equal(venueKey('Łódź Klub HAH'), 'lodzklubhah');
});

test('venueStore: city is stored diacritic-insensitive and resolves from any variant', async () => {
  const db = mockDb();
  // Admin geo save passes the city name as the user/lookup would spell it ("Rzeszów").
  await upsertVenue(db, { name: 'Galeria Rzeszów', lat: 50.042089, lng: 21.998718, city: 'rzeszów', provider: 'admin' });
  const stored = db._venues.find((r) => r.name === 'Galeria Rzeszów');
  assert.ok(stored, 'venue stored');
  assert.equal(stored!.city, 'rzeszow', 'city folded to ascii key at store time');
  // A lookup with the diacritic variant still hits the row (seed candidates use raw names).
  const geo = await resolveVenueGeo(db, 'Galeria Rzeszów', 'rzeszów');
  assert.ok(geo, 'diacritic city variant resolves');
  assert.ok(Math.abs(geo!.lat - 50.042089) < 0.001);
  // A different city does NOT match (no cross-city leak — "Katedra" rule).
  assert.equal(await resolveVenueGeo(db, 'Galeria Rzeszów', 'kraków'), null);
});

test('venueStore: exact-name city-less venue resolves even when a city is known', async () => {
  const db = mockDb();
  // Geo recorded without a city (the "Katedra Marii Magdaleny" production case).
  await upsertVenue(db, { name: 'Katedra Marii Magdaleny', lat: 51.1094845, lng: 17.0345977, provider: 'kupbilecik' });
  // Same-city pool excludes the city-less row, but the EXACT flattened-name match
  // is unambiguous and must resolve (otherwise every candidate at the venue drops).
  const geo = await resolveVenueGeo(db, 'Katedra Marii Magdaleny', 'wrocław');
  assert.ok(geo, 'city-less exact-name venue resolves with a known city');
  assert.ok(Math.abs(geo!.lat - 51.1094845) < 0.001);
  // A DIFFERENT name must NOT fuzzy-match the city-less row (no cross-city leak).
  assert.equal(await resolveVenueGeo(db, 'Katedra', 'wrocław'), null);
});
test('venueStore: a city-less row does not hide its venue from a city match', async () => {
  const db = mockDb();
  // The real case: ebilet stored "Klub Niebo" with no city; RA then sent "NIEBO"
  // with Warszawa. Two rows for one club reached the map as two venues, and the
  // same gig lived twice.
  await upsertVenue(db, { name: 'Klub Niebo', lat: 52.2415, lng: 21.0196, city: null, provider: 'ebilet' });
  const id = await upsertVenue(db, { name: 'NIEBO', lat: 52.2415, lng: 21.0196, city: 'warszawa', provider: 'residentadvisor' });
  assert.equal(id, venueKey('Klub Niebo'), 'one club, one row');
});

test('venueStore: a city-less row still cannot answer a geo lookup for another city', async () => {
  const db = mockDb();
  await upsertVenue(db, { name: 'Amfiteatr Wolskiego Centrum Kultury', lat: 52.2309856, lng: 20.9492338, provider: 'going' });
  assert.equal(await resolveVenueGeo(db, 'Amfiteatr', 'krakow'), null, 'the upsert pool loosens, the lookup does not');
});

test('venueStore: a bare city never matches and never moves a venue pin', async () => {
  const db = mockDb();
  await upsertVenue(db, { name: 'Multikino Poznań Stary Browar', lat: 52.40288475327153, lng: 16.92430181027181, city: 'poznan', provider: 'multikino' });
  // The production pollution: a generic "Poznań" upsert, then a Cytadela venue.
  await upsertVenue(db, { name: 'Poznań', lat: 52.4064, lng: 16.9252, city: 'poznan', provider: 'going' });
  await upsertVenue(db, { name: 'aleja Armii Poznań', lat: 52.4216742, lng: 16.936194, city: 'poznan', provider: 'luma' });
  const row = db._venues.find((r) => r.name === 'Multikino Poznań Stary Browar')!;
  assert.ok(Math.abs(row.lat - 52.40288475327153) < 1e-9, `lat kept, got ${row.lat}`);
  assert.ok(Math.abs(row.lng - 16.92430181027181) < 1e-9, `lng kept, got ${row.lng}`);
});

test('venueStore: a fuzzy spelling keeps the existing coordinates', async () => {
  const db = mockDb();
  await upsertVenue(db, { name: 'Multikino Poznań Stary Browar', lat: 52.40288475327153, lng: 16.92430181027181, city: 'poznan', provider: 'multikino' });
  // A different spelling of the same venue (score 1.0 by word containment, but a
  // different flattened name) must add its alias and keep the first point.
  await upsertVenue(db, { name: 'Multikino Stary Browar', lat: 52.41, lng: 16.9, city: 'poznan', provider: 'kupbilecik', ref: '99' });
  const row = db._venues.find((r) => r.name === 'Multikino Poznań Stary Browar')!;
  assert.ok(Math.abs(row.lat - 52.40288475327153) < 1e-9, `first point stays, got ${row.lat}`);
  assert.ok(Math.abs(row.lng - 16.92430181027181) < 1e-9, `first point stays, got ${row.lng}`);
});

test('venueStore: the identical name may refine the pin (and only the identical name)', async () => {
  const db = mockDb();
  // Two spellings of the SAME name (flat() equal: "salakoncertowafryderyk") are one
  // venue, so the later point wins — this is the documented "latest provider may be
  // more accurate" refresh, now unreachable for a fuzzy name.
  await upsertVenue(db, { name: 'Sala Koncertowa Fryderyk', lat: 52.25, lng: 21.01, city: 'warszawa', provider: 'going' });
  await upsertVenue(db, { name: 'sala koncertowa fryderyk', lat: 52.2505, lng: 21.0105, city: 'warszawa', provider: 'kupbilecik', ref: '7' });
  const row = db._venues.find((r) => r.name === 'Sala Koncertowa Fryderyk')!;
  assert.ok(Math.abs(row.lat - 52.2505) < 1e-9, `same name refines, got ${row.lat}`);
});

test('VenueSession: loads city pool once across multiple venues and skips unchanged updates', async () => {
  const { VenueSession } = await import('../src/seed/venues/venueStore');
  let citySelects = 0;
  let updates = 0;
  const store: MockVenue[] = [
    {
      id: 'klubtama', name: 'Klub Tama', aliases: '[]', lat: 52.4064, lng: 16.9252,
      city: 'poznan', sources: '{"going":"1"}', hit_count: 1, first_seen: 1, last_seen: 1, created_at: 1,
    },
  ];
  const db = {
    prepare(sql: string) {
      return {
        bind(...args: unknown[]) {
          return {
            async all() {
              if (sql.includes('WHERE city = ?')) {
                citySelects += 1;
                return { results: store.filter((r) => r.city === args[0]) };
              }
              if (sql.includes('WHERE city IS NULL')) {
                return { results: store.filter((r) => r.city === null) };
              }
              return { results: [...store] };
            },
            async run() {
              if (sql.startsWith('UPDATE venues')) updates += 1;
              if (sql.startsWith('INSERT INTO venues')) {
                store.push({
                  id: String(args[0]), name: String(args[1]), aliases: '[]',
                  lat: Number(args[2]), lng: Number(args[3]), city: args[4] as string | null,
                  sources: String(args[5]), hit_count: 1, first_seen: 1, last_seen: 1, created_at: 1,
                });
              }
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;

  const session = new VenueSession(db);
  await upsertVenue(db, { name: 'Klub Tama', lat: 52.4064, lng: 16.9252, city: 'Poznań', provider: 'going', ref: '1' }, session);
  await upsertVenue(db, { name: 'Klub 2progi', lat: 52.41, lng: 16.92, city: 'Poznań', provider: 'going', ref: '2' }, session);
  await upsertVenue(db, { name: 'Klub 2progi', lat: 52.41, lng: 16.92, city: 'Poznań', provider: 'going', ref: '2' }, session);

  assert.equal(citySelects, 1);
  assert.equal(updates, 0);
});

test('VenueSession: rememberVenue removes stale citylessPool entry when venue gains a city', async () => {
  const db = mockDb();
  await upsertVenue(db, { name: 'Klub Niebo', lat: 52.2415, lng: 21.0196, city: null, provider: 'ebilet' });

  const session = new VenueSession(db);
  const initialCityless = await session.loadCitylessPool();
  assert.equal(initialCityless.some((r) => r.id === 'klubniebo'), true);
  await session.cityPool('warszawa');

  await upsertVenue(
    db,
    { name: 'Klub Niebo', lat: 52.2415, lng: 21.0196, city: 'Warszawa', provider: 'going', ref: '1' },
    session,
  );

  const afterCityless = await session.loadCitylessPool();
  assert.equal(afterCityless.some((r) => r.id === 'klubniebo'), false);
  const warszawaRows = await session.cityPool('warszawa');
  assert.equal(warszawaRows.some((r) => r.id === 'klubniebo' && r.city === 'warszawa'), true);
  assert.equal(await resolveVenueGeo(db, 'Klub Niebo', 'krakow', session), null);
});

test('venueStore: whitespace-only and punctuation-only city normalizes to null', async () => {
  const db = mockDb();
  await upsertVenue(db, { name: 'Klub Pusty', lat: 52.25, lng: 21.01, city: '   ', provider: 'going' });
  await upsertVenue(db, { name: 'Klub Kreska', lat: 52.26, lng: 21.02, city: '---', provider: 'going' });

  const emptyRow = db._venues.find((r) => r.id === 'klubpusty');
  const punctRow = db._venues.find((r) => r.id === 'klubkreska');
  assert.equal(emptyRow?.city, null);
  assert.equal(punctRow?.city, null);

  const direct = await resolveVenueGeo(db, 'Klub Pusty', '   ');
  assert.deepEqual(direct, { lat: 52.25, lng: 21.01, id: 'klubpusty' });

  const session = new VenueSession(db);
  const viaSession = await resolveVenueGeo(db, 'Klub Kreska', '---', session);
  assert.deepEqual(viaSession, { lat: 52.26, lng: 21.02, id: 'klubkreska' });
});
