import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  scoreBayesianRatingComponent,
  scoreHolidayOffers,
  selectDiverse,
  selectStratifiedSnapshot,
  toWireOffer,
} from '../src/holidays/scoring';
import { HOLIDAY_ALL_ORIGIN, quotaForTier } from '../src/holidays/airports';
import {
  resolveCornerBadge,
  TG_EXOTIC,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
} from '../src/holidays/signals';
import type { HolidayScoredOffer } from '../src/holidays/types';
import {
  sampleOriginCandidatesForAll,
  selectAllOriginSnapshot,
} from '../src/seed/executors/vps/holidaysJob';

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

  const wirePlain = toWireOffer(
    makeOffer(99, {
      rating5: null,
      reviewsCount: null,
      flagsMask: 0,
      tagsMask: 0,
      cornerBadge: null,
      boardGroup: 'all_inclusive',
    }),
  );
  assert.equal(wirePlain.b, 'all_inclusive');
  assert.equal(wirePlain.bg, undefined);
  assert.equal('bg' in wirePlain, false);
  assert.equal('rt' in wirePlain, false);
  assert.equal('rc' in wirePlain, false);
  assert.equal('dp' in wirePlain, false);
  assert.equal('oc' in wirePlain, false);

  const wireHot = toWireOffer(makeOffer(100, { cornerBadge: 'hot' }));
  assert.equal(wireHot.bg, 'hot');
});

test('resolveCornerBadge emits drop or hot only and omits badge for regular All Inclusive offers', () => {
  assert.equal(
    resolveCornerBadge({
      discountPercent: 20,
      discountSource: 'hist',
      priceDiffPln: 400,
      tagsMask: 0,
      daysUntilDeparture: 40,
    }),
    'drop',
  );
  assert.equal(
    resolveCornerBadge({
      discountPercent: null,
      discountSource: null,
      priceDiffPln: 0,
      tagsMask: TG_TOP_10,
      daysUntilDeparture: 60,
    }),
    'hot',
  );
  assert.equal(
    resolveCornerBadge({
      discountPercent: null,
      discountSource: null,
      priceDiffPln: 0,
      tagsMask: TG_LAST_MINUTE,
      daysUntilDeparture: 14,
    }),
    'hot',
  );
  assert.equal(
    resolveCornerBadge({
      discountPercent: null,
      discountSource: null,
      priceDiffPln: 0,
      tagsMask: TG_LAST_MINUTE,
      daysUntilDeparture: 15,
    }),
    null,
  );
  assert.equal(
    resolveCornerBadge({
      discountPercent: null,
      discountSource: null,
      priceDiffPln: 0,
      tagsMask: 0,
      daysUntilDeparture: 45,
    }),
    null,
  );

  const [scoredRegular] = scoreHolidayOffers(
    [makeOffer(201, { departureDate: '2027-03-10', boardGroup: 'all_inclusive' })],
    '2026-12-09',
  );
  assert.equal(scoredRegular.cornerBadge, null);
  assert.equal(toWireOffer(scoredRegular).bg, undefined);
});

function buildCountryOffers(
  country: string,
  countryIdx: number,
  windowDates: readonly string[],
  startSeq: number,
): HolidayScoredOffer[] {
  return Array.from({ length: 150 }, (_, i) => {
    const wIdx = i % 6;
    const nights = i < 10 ? 4 : i < 20 ? 12 : i < 26 ? 18 : 7;
    const isExotic = countryIdx === 0 && i >= 26 && i < 66;
    return makeOffer(startSeq + i, {
      country: isExotic ? 'Dominikana' : country,
      hotelKey: `c${countryIdx}-h${i}`,
      departureDate: windowDates[wIdx],
      nights,
      tagsMask: isExotic ? TG_EXOTIC : 0,
      score: wIdx === 0 ? 95 - i * 0.01 : 55 - i * 0.01,
    });
  });
}

test('selectAllOriginSnapshot caps at 1200, deduplicates hotel-month across airports, and preserves year-round diversity', () => {
  assert.equal(HOLIDAY_ALL_ORIGIN.snapshotCap, 1200);
  const todayIso = '2026-12-09';
  const windowDates = [
    '2027-01-10',
    '2027-03-10',
    '2027-05-10',
    '2027-07-10',
    '2027-09-10',
    '2027-11-10',
  ];
  const countries = [
    'Egipt',
    'Turcja',
    'Grecja',
    'Hiszpania',
    'Tunezja',
    'Cypr',
    'Włochy',
    'Bułgaria',
    'Albania',
    'Malta',
    'Portugalia',
    'Chorwacja',
  ];

  const dupPool = [
    makeOffer(1, { originIata: 'WAW', hotelKey: 'shared', departureDate: '2027-01-12', score: 90 }),
    makeOffer(2, { originIata: 'KTW', hotelKey: 'shared', departureDate: '2027-01-20', score: 85 }),
    makeOffer(3, { originIata: 'KTW', hotelKey: 'shared', departureDate: '2027-07-15', score: 80 }),
  ];
  const deduped = selectAllOriginSnapshot(dupPool, todayIso);
  assert.equal(deduped.length, 2);
  assert.deepEqual(
    deduped.map((offer) => offer.sourceOfferId),
    ['1', '3'],
  );

  const pool = countries.flatMap((country, idx) =>
    buildCountryOffers(country, idx, windowDates, 10 + idx * 150),
  );

  const sampled = sampleOriginCandidatesForAll(pool, todayIso);
  assert.equal(sampled.length, 140);

  const allSelected = selectAllOriginSnapshot(pool, todayIso);
  assert.equal(allSelected.length, 1200);
  const egyptCount = allSelected.filter((offer) => offer.country === 'Egipt').length;
  assert.ok(egyptCount <= 120);
  for (const date of windowDates) {
    assert.ok(allSelected.filter((offer) => offer.departureDate === date).length >= 30);
  }
  assert.ok(allSelected.filter((offer) => offer.nights >= 9 && offer.nights <= 15).length >= 40);
  assert.ok(allSelected.filter((offer) => offer.nights >= 16).length >= 20);
  assert.ok(allSelected.filter((offer) => (offer.tagsMask & TG_EXOTIC) !== 0).length >= 30);
});

function buildWindowOffersForDate(date: string, startSeq: number): HolidayScoredOffer[] {
  return Array.from({ length: 40 }, (_, i) =>
    makeOffer(startSeq + i, { departureDate: date, nights: 7, score: 92 - i * 0.01 }),
  );
}

function buildSaturatedPoolWithRoundTrips(
  roundTripCount: number,
  windowDates: readonly string[],
): HolidayScoredOffer[] {
  const windowPool = windowDates.flatMap((date, idx) =>
    buildWindowOffersForDate(date, 1 + idx * 40),
  );
  const shortPool = Array.from({ length: 20 }, (_, i) =>
    makeOffer(300 + i, { departureDate: windowDates[1], nights: 4, score: 80 - i * 0.01 }),
  );
  const mediumLongPool = Array.from({ length: 45 }, (_, i) =>
    makeOffer(400 + i, { departureDate: windowDates[2], nights: 12, score: 78 - i * 0.01 }),
  );
  const longPool = Array.from({ length: 25 }, (_, i) =>
    makeOffer(500 + i, { departureDate: windowDates[3], nights: 18, score: 76 - i * 0.01 }),
  );
  const exoticPool = Array.from({ length: 35 }, (_, i) =>
    makeOffer(600 + i, {
      departureDate: windowDates[4],
      country: 'Dominikana',
      tagsMask: TG_EXOTIC,
      score: 74 - i * 0.01,
    }),
  );
  const roundTripPool = Array.from({ length: roundTripCount }, (_, i) =>
    makeOffer(700 + i, {
      departureDate: windowDates[i % windowDates.length],
      country: i % 2 === 0 ? 'Maroko' : 'Włochy',
      region: 'Wycieczka objazdowa',
      offerUrl: `https://www.wakacje.pl/oferty/maroko/cesarskie-miasta-${190000 + i}.html`,
      tagsMask: TG_ROUND_TRIP,
      score: 25 - i * 0.01,
    }),
  );
  return [...windowPool, ...shortPool, ...mediumLongPool, ...longPool, ...exoticPool, ...roundTripPool];
}

test('roundTripMin quotas are enforced for T1, T1.5, T2, Micro, ALL, and per-origin ALL sampling', () => {
  assert.equal(quotaForTier('t1').roundTripMin, 20);
  assert.equal(quotaForTier('t1_5').roundTripMin, 10);
  assert.equal(quotaForTier('t2').roundTripMin, 10);
  assert.equal(quotaForTier('micro').roundTripMin, 3);
  assert.equal(quotaForTier('all').roundTripMin, 40);
  assert.equal(quotaForTier('all_sample').roundTripMin, 10);

  const todayIso = '2026-12-09';
  const windowDates = [
    '2027-01-10',
    '2027-03-10',
    '2027-05-10',
    '2027-07-10',
    '2027-09-10',
    '2027-11-10',
  ];
  const pool = buildSaturatedPoolWithRoundTrips(50, windowDates);
  const countRoundTrips = (offers: readonly HolidayScoredOffer[]): number =>
    offers.filter((offer) => (offer.tagsMask & TG_ROUND_TRIP) !== 0).length;

  const t1Selected = selectStratifiedSnapshot(pool, 400, 't1', todayIso);
  assert.ok(countRoundTrips(t1Selected) >= 20);

  const t15Selected = selectStratifiedSnapshot(pool, 300, 't1_5', todayIso);
  assert.ok(countRoundTrips(t15Selected) >= 10);

  const t2Selected = selectStratifiedSnapshot(pool, 300, 't2', todayIso);
  assert.ok(countRoundTrips(t2Selected) >= 10);

  const microSelected = selectStratifiedSnapshot(pool, 100, 'micro', todayIso);
  assert.ok(countRoundTrips(microSelected) >= 3);

  const sampled = sampleOriginCandidatesForAll(pool, todayIso);
  assert.equal(sampled.length, 140);
  assert.ok(countRoundTrips(sampled) >= 10);

  const allSelected = selectAllOriginSnapshot(pool, todayIso);
  assert.ok(countRoundTrips(allSelected) >= 40);
});
