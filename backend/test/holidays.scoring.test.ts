import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreBayesianRatingComponent,
  scoreHolidayOffers,
  selectDiverse,
  selectStratifiedSnapshot,
  toWireOffer,
} from '../src/holidays/scoring';
import { TG_EXOTIC } from '../src/holidays/signals';
import type { HolidayScoredOffer } from '../src/holidays/types';

function makeOffer(idx: number, overrides: Partial<HolidayScoredOffer> = {}): HolidayScoredOffer {
  return {
    sourceHost: 'wakacje.pl',
    sourceOfferId: String(idx),
    hotelKey: `h-${idx}`,
    hotelName: `Hotel ${idx}`,
    country: 'Egipt',
    region: 'Hurghada',
    city: 'Hurghada',
    tourOperator: 'Itaka',
    operatorCode: 'ITAK',
    stars: 4,
    rating5: 4.5,
    reviewsCount: 400,
    originIata: 'WAW',
    departureDate: '2027-01-15',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2000,
    operatorRefPln: null,
    imageUrl: 'https://i.wakacje.pl/no-index/hotel/a-570-428.jpg',
    offerUrl: `https://www.wakacje.pl/oferty/egipt/hurghada/hotel-${idx}.html`,
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'Hurghada',
    offerKey: `k-${idx}`,
    routeMonthKey: `rm-${idx}`,
    firstSeenAt: 1,
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 50,
    ...overrides,
  };
}

test('Bayesian guest rating shrinks low-review 5.0 below high-review 4.5 and keeps missing neutral', () => {
  const highReviews = scoreBayesianRatingComponent(4.5, 400);
  const singleReview = scoreBayesianRatingComponent(5.0, 1);
  const missingRating = scoreBayesianRatingComponent(null, null);
  assert.ok(highReviews > singleReview);
  assert.equal(Math.round(highReviews * 10) / 10, 15.5);
  assert.equal(Math.round(singleReview * 10) / 10, 10.6);
  assert.equal(missingRating, 6.0);
});

test('selectStratifiedSnapshot reserves T1 window, duration, and exotic quotas before global cutoff', () => {
  const todayIso = '2026-12-09';
  const windowDates = [
    '2027-01-05',
    '2027-03-05',
    '2027-05-05',
    '2027-07-05',
    '2027-09-05',
    '2027-11-05',
  ];
  const pool: HolidayScoredOffer[] = [];
  let seq = 1;

  for (let i = 0; i < 400; i++) {
    pool.push(makeOffer(seq++, { departureDate: '2027-01-10', nights: 7, score: 95 - i * 0.01 }));
  }
  for (const date of windowDates) {
    for (let i = 0; i < 35; i++) {
      pool.push(makeOffer(seq++, { departureDate: date, nights: 7, score: 45 - i * 0.01 }));
    }
  }
  for (let i = 0; i < 45; i++) {
    pool.push(makeOffer(seq++, { departureDate: '2027-06-15', nights: 12, score: 42 - i * 0.01 }));
  }
  for (let i = 0; i < 25; i++) {
    pool.push(makeOffer(seq++, { departureDate: '2027-06-15', nights: 18, score: 40 - i * 0.01 }));
  }
  for (let i = 0; i < 35; i++) {
    pool.push(
      makeOffer(seq++, {
        departureDate: '2027-06-15',
        country: 'Dominikana',
        tagsMask: TG_EXOTIC,
        score: 38 - i * 0.01,
      }),
    );
  }

  const selected = selectStratifiedSnapshot(pool, 350, 't1', todayIso);
  assert.equal(selected.length, 350);
  assert.ok(selected.filter((o) => o.nights >= 9 && o.nights <= 15).length >= 40);
  assert.ok(selected.filter((o) => o.nights >= 16).length >= 20);
  assert.ok(selected.filter((o) => (o.tagsMask & TG_EXOTIC) !== 0).length >= 30);
});

test('selectDiverse limits per hotel and country, and toWireOffer omits null optional fields', () => {
  const scored = scoreHolidayOffers(
    [
      makeOffer(1, { hotelKey: 'same', country: 'Egipt', pricePln: 1500 }),
      makeOffer(2, { hotelKey: 'same', country: 'Egipt', pricePln: 1600 }),
      makeOffer(3, { hotelKey: 'h3', country: 'Egipt', pricePln: 1700 }),
      makeOffer(4, { hotelKey: 'h4', country: 'Egipt', pricePln: 1800 }),
      makeOffer(5, { hotelKey: 'h5', country: 'Grecja', pricePln: 1900 }),
    ],
    '2026-12-09',
  );
  const diverse = selectDiverse(scored, 10, 1, 2);
  assert.equal(diverse.length, 3);
  assert.equal(diverse.filter((o) => o.country === 'Egipt').length, 2);

  const wire = toWireOffer(
    makeOffer(99, {
      rating5: null,
      reviewsCount: null,
      flagsMask: 0,
      tagsMask: 0,
      cornerBadge: 'all_inclusive',
      boardGroup: 'all_inclusive',
    }),
  );
  assert.equal(wire.b, 'all_inclusive');
  assert.equal(wire.bg, 'all_inclusive');
  assert.equal('rt' in wire, false);
  assert.equal('rc' in wire, false);
  assert.equal('dp' in wire, false);
  assert.equal('oc' in wire, false);
});
