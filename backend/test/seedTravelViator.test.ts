import { test } from 'node:test';
import assert from 'node:assert/strict';
import { travelRoutes } from '../src/api/travel';
import {
  resetViatorCityCache,
  viatorBadges,
  viatorDurationMinutes,
  viatorNearestCity,
  viatorPickImage,
  viatorRank,
} from '../src/travel/viator';

// Shapes below are copied from a live /partner/products/search response.

test('viatorBadges: partner flags in our priority order', () => {
  assert.deepEqual(
    viatorBadges(['FREE_CANCELLATION', 'LIKELY_TO_SELL_OUT', 'SPECIAL_OFFER']),
    ['best_seller', 'free_cancellation', 'special_offer'],
  );
  assert.deepEqual(viatorBadges(undefined), []);
  assert.deepEqual(viatorBadges(['SOMETHING_NEW']), []);
});

test('viatorPickImage: prefers the cover image and the 800×600 variant', () => {
  const images = [
    {
      isCover: false,
      variants: [{ url: 'small.jpg', width: 100, height: 100 }],
    },
    {
      isCover: true,
      variants: [
        { url: 'thumb.jpg', width: 400, height: 300 },
        { url: 'large.jpg', width: 800, height: 600 },
      ],
    },
  ];
  assert.equal(viatorPickImage(images), 'large.jpg');
  assert.equal(viatorPickImage([{ variants: [{ url: 'only.jpg', width: 300, height: 200 }] }]), 'only.jpg');
  assert.equal(viatorPickImage([]), null);
});

test('viatorDurationMinutes: fixed beats variable, garbage is dropped', () => {
  assert.equal(viatorDurationMinutes({ fixedDurationInMinutes: 120 }), 120);
  assert.equal(viatorDurationMinutes({ variableDurationFromMinutes: 90, variableDurationToMinutes: 180 }), 90);
  assert.equal(viatorDurationMinutes({ fixedDurationInMinutes: 0, variableDurationFromMinutes: 45 }), 45);
  assert.equal(viatorDurationMinutes(null), null);
  assert.equal(viatorDurationMinutes({}), null);
});

test('viatorRank: best sellers first, then reviews, rating, price', () => {
  const cheap = { productCode: 'A', title: 'A', productUrl: 'u', pricing: { summary: { fromPrice: 10 } } };
  const popular = {
    productCode: 'B',
    title: 'B',
    productUrl: 'u',
    flags: ['LIKELY_TO_SELL_OUT'],
    reviews: { totalReviews: 1 },
  };
  const reviewed = {
    productCode: 'C',
    title: 'C',
    productUrl: 'u',
    reviews: { totalReviews: 106, combinedAverageRating: 4.9 },
    pricing: { summary: { fromPrice: 89 } },
  };
  const ranked = viatorRank([cheap, reviewed, popular]).map((p) => p.productCode);
  assert.deepEqual(ranked, ['B', 'C', 'A']);
});

test('viatorNearestCity: cold failure does not poison subsequent requests', async () => {
  resetViatorCityCache();
  let calls = 0;
  const db = {
    prepare: () => ({
      all: async () => {
        calls += 1;
        if (calls === 1) throw new Error('D1 transient error');
        return { results: [{ destinationId: 29399, name: 'Trento', lat: 46.07478, lng: 11.12175 }] };
      },
    }),
  } as unknown as D1Database;

  await assert.rejects(() => viatorNearestCity(db, 46.07, 11.12), /D1 transient error/);
  const city = await viatorNearestCity(db, 46.07, 11.12);
  assert.equal(city?.destinationId, 29399);
  const cached = await viatorNearestCity(db, 46.07, 11.12);
  assert.equal(cached?.name, 'Trento');
  assert.equal(calls, 2);
  resetViatorCityCache();
});

test('travelRoutes GET /places: returns 503 when catalogue lookup fails instead of empty 200', async () => {
  resetViatorCityCache();
  const failingDb = {
    prepare: () => ({
      all: async () => {
        throw new Error('cross-request promise rejected');
      },
    }),
  } as unknown as D1Database;
  const env = { DB: failingDb, VIATOR_API_KEY: 'test-key' } as unknown as Env;

  const res = await travelRoutes.request(
    '/places?kind=attraction&lat=46.0700915&lng=11.1197626&limit=15&offset=0&day=2026-12-16',
    undefined,
    env,
  );
  assert.equal(res.status, 503);
  const body = (await res.json()) as { error?: string };
  assert.equal(body.error, 'Places unavailable');
  resetViatorCityCache();
});

test('travelRoutes GET /places: returns empty 200 when no city matches catalogue', async () => {
  resetViatorCityCache();
  const emptyDb = {
    prepare: () => ({ all: async () => ({ results: [] }) }),
  } as unknown as D1Database;
  const env = { DB: emptyDb, VIATOR_API_KEY: 'test-key' } as unknown as Env;

  const res = await travelRoutes.request(
    '/places?kind=attraction&lat=46.0700915&lng=11.1197626&limit=15&offset=0&day=2026-12-16',
    undefined,
    env,
  );
  assert.equal(res.status, 200);
  const body = (await res.json()) as { places: unknown[]; total: number; hasMore: boolean };
  assert.deepEqual(body, { places: [], total: 0, hasMore: false });
  resetViatorCityCache();
});
