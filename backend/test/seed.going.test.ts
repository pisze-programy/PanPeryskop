import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  extractGoingLanding,
  goingSlugKey,
  goingLandingParts,
  buildGoingTdMap,
  type GoingTdProduct,
} from '../src/seed/core/goingTd';
import {
  GOING_ATTRIBUTES,
  clearGoingPlaceCache,
  extractGoingCity,
  fetchGoing,
} from '../src/seed/providers/going';
import { geoQueryCandidates } from '../src/seed/core/geo';
import type { SeedContext } from '../src/seed/core/types';

const CLICK = (sid: string, landing: string) =>
  `https://pdt.tradedoubler.com/click?a(3495754)p(320696)product(46830-${sid})ttid(3)url(${encodeURIComponent(landing)})`;

function product(over: Partial<GoingTdProduct>): GoingTdProduct {
  return { productUrl: CLICK('1', 'https://goingapp.pl/wydarzenie/koncert/sylwester'), ...over };
}

test('extractGoingLanding: decodes the url(...) param and falls back to raw on bad encoding', () => {
  assert.equal(
    extractGoingLanding(CLICK('1', 'https://goingapp.pl/wydarzenie/koncert/sylwester')),
    'https://goingapp.pl/wydarzenie/koncert/sylwester',
  );
  assert.equal(extractGoingLanding('https://pdt.tradedoubler.com/click?url(%C4%85%C5%BC)'), 'ąż');
  assert.equal(extractGoingLanding('https://pdt.tradedoubler.com/click?url(not-encoded)'), 'not-encoded');
  assert.equal(extractGoingLanding('https://pdt.tradedoubler.com/click?a(1)'), null);
});

test('goingSlugKey: case- and trailing-slash-insensitive', () => {
  assert.equal(goingSlugKey('Koncert', 'Sylwester/'), 'koncert/sylwester');
  assert.equal(goingSlugKey('koncert', 'sylwester'), 'koncert/sylwester');
  assert.equal(goingSlugKey('/koncert', 'sylwester'), 'koncert/sylwester');
});

test('goingLandingParts: parses /wydarzenie/<ev>/<rd>, tolerates trailing slash, rejects others', () => {
  assert.deepEqual(goingLandingParts('https://goingapp.pl/wydarzenie/koncert/sylwester'), {
    eventSlug: 'koncert',
    rundateSlug: 'sylwester',
    key: 'koncert/sylwester',
  });
  assert.deepEqual(goingLandingParts('https://goingapp.pl/wydarzenie/koncert/sylwester/'), {
    eventSlug: 'koncert',
    rundateSlug: 'sylwester',
    key: 'koncert/sylwester',
  });
  assert.equal(goingLandingParts('https://goingapp.pl/wydarzenie/koncert'), null);
  assert.equal(goingLandingParts('https://goingapp.pl/nie-wydarzenie/koncert/sylwester'), null);
  assert.equal(goingLandingParts('not-a-url'), null);
});

test('buildGoingTdMap: matches slug pairs, drops ambiguous duplicates', () => {
  const { map, stats } = buildGoingTdMap([
    product({ productUrl: CLICK('10', 'https://goingapp.pl/wydarzenie/koncert/sylwester') }),
    // same slug pair — "kopia" rundate → ambiguous → dropped
    product({ productUrl: CLICK('11', 'https://goingapp.pl/wydarzenie/koncert/sylwester') }),
    product({ productUrl: CLICK('12', 'https://goingapp.pl/wydarzenie/teatr/hamlet/') }),
    // not a goingapp landing → ignored
    product({ productUrl: 'https://pdt.tradedoubler.com/click?a(1)url(https%3A%2F%2Felsewhere.pl%2Fx)' }),
  ]) as { map: Record<string, string>; stats: { matched: number; ambiguous: number; products: number } };
  assert.equal(stats.products, 4);
  assert.equal(stats.matched, 1);
  assert.equal(stats.ambiguous, 1);
  assert.equal(map['teatr/hamlet'], CLICK('12', 'https://goingapp.pl/wydarzenie/teatr/hamlet/'));
  assert.ok(!('koncert/sylwester' in map));
});

test('buildGoingTdMap: prefers offers[0].productUrl over productUrl', () => {
  const { map } = buildGoingTdMap([
    {
      productUrl: CLICK('1', 'https://goingapp.pl/wydarzenie/a/b'),
      offers: [{ productUrl: CLICK('1', 'https://goingapp.pl/wydarzenie/c/d') }],
    },
  ]);
  assert.equal(map['c/d'], CLICK('1', 'https://goingapp.pl/wydarzenie/c/d'));
});

test('extractGoingCity: extracts city from Algolia caption or rundate_slug fallback', () => {
  assert.ok(GOING_ATTRIBUTES.includes('caption'));
  assert.equal(extractGoingCity({ caption: 'Odessa, Warszawa', place_name: 'Odessa' }), 'Warszawa');
  assert.equal(extractGoingCity({ caption: 'DEFENDER Lodge, Zakopane', place_name: 'DEFENDER Lodge' }), 'Zakopane');
  assert.equal(
    extractGoingCity({
      caption: 'Restauracja Wino & Grono, Park 79 (poziom 0), Zielona Góra',
      place_name: 'Restauracja Wino & Grono, Park 79 (poziom 0)',
    }),
    'Zielona Góra',
  );
  assert.equal(
    extractGoingCity({
      caption: 'Politechnika Warszawska, Gmach Główny',
      place_name: 'Politechnika Warszawska, Gmach Główny',
    }),
    '',
  );
  assert.equal(extractGoingCity({ rundate_slug: 'warszawa-styczen-2027' }), 'Warszawa');
  assert.equal(extractGoingCity({ rundate_slug: 'zielona-gora-grudzien-2026' }), 'Zielona Góra');
  assert.equal(extractGoingCity({ rundate_slug: 'bielsko-biala-maj-2027' }), 'Bielsko-Biała');
  assert.equal(extractGoingCity({ rundate_slug: 'mrgorilla-nocowanki' }), '');
});

test('fetchGoing: falls back to Algolia city on place 407 so ambiguous venues like Odessa keep city context', async () => {
  clearGoingPlaceCache();
  const prevFetch = globalThis.fetch;
  let placeCalls = 0;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('algolia.net')) {
      return new Response(
        JSON.stringify({
          results: [
            {
              nbHits: 2,
              nbPages: 1,
              hits: [
                {
                  objectID: 'rundates/2419817',
                  path: 'rundates/2419817',
                  name_pl: 'MILLER SHOW',
                  start_date_timestamp: Date.parse('2027-01-15T18:00:00Z'),
                  place_slug: 'odessa',
                  place_name: 'Odessa',
                  caption: 'Odessa, Warszawa',
                  slug: 'miller-show',
                  rundate_slug: 'warszawa-styczen-2027',
                  category_slug: 'koncert',
                  thumbnail: 'rundate/x/miller',
                },
                {
                  objectID: 'rundates/2419818',
                  path: 'rundates/2419818',
                  name_pl: 'SECOND SHOW',
                  start_date_timestamp: Date.parse('2027-01-16T19:00:00Z'),
                  place_slug: 'odessa',
                  place_name: 'Odessa',
                  caption: 'Odessa, Warszawa',
                  slug: 'second-show',
                  rundate_slug: 'warszawa-styczen-2027',
                  category_slug: 'koncert',
                  thumbnail: 'rundate/x/second',
                },
              ],
            },
          ],
        }),
        { status: 200 },
      );
    }
    placeCalls += 1;
    return new Response('Proxy Authentication Required', { status: 407 });
  }) as typeof fetch;

  try {
    const ctx = {
      day: '2027-01-15',
      dayStart: Date.parse('2027-01-15T00:00:00Z'),
      dayEnd: Date.parse('2027-01-16T23:59:59Z'),
      env: { ALGOLIA_APP_ID: 'APP', ALGOLIA_API_KEY: 'KEY', CLOUDINARY_SIG: 'SIG' },
    } as unknown as SeedContext;
    const out = await fetchGoing(ctx);
    assert.equal(out.length, 2);
    assert.equal(out[0].venue, 'Odessa');
    assert.equal(out[0].city, 'Warszawa');
    assert.equal(out[0].lat, null);
    assert.equal(out[0].lng, null);
    assert.deepEqual(geoQueryCandidates(out[0].venue, out[0].address ?? '', out[0].city), ['Odessa, Warszawa']);
    assert.equal(placeCalls, 1, 'same failing place slug is not retried repeatedly within one run');
  } finally {
    globalThis.fetch = prevFetch;
    clearGoingPlaceCache();
  }
});