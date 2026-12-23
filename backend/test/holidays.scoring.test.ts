import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  BAYES_PRIOR_MEAN,
  BAYES_PRIOR_WEIGHT,
  bayesianRating,
  compareByScoreDesc,
  compareHighestRated,
  qualityGateFor,
  scoreBayesianRatingComponent,
  scoreDiscountComponent,
  scoreHolidayOffers,
  scorePeerValueComponent,
  scoreTrustComponent,
  scoreUrgencyComponent,
  selectDiverse,
  selectStratifiedSnapshot,
  toWireOffer,
  windowIndexForOffer,
} from '../src/holidays/scoring';
import { HOLIDAY_ALL_ORIGIN, quotaForTier } from '../src/holidays/airports';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  HOLIDAY_SIGNAL_MULTI_SOURCE,
  HOLIDAY_SIGNAL_NEW_OFFER,
  HOLIDAY_SIGNAL_OP_PROMO,
  resolveCornerBadge,
  TG_AGENT_REVIEWED,
  TG_EXOTIC,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
} from '../src/holidays/signals';
import { validateOfferWire } from '../src/holidays/urlSanitizer';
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

test('bayesianRating and scoreBayesianRatingComponent shrink low-review ratings using mu0=3.8, m=50', () => {
  assert.equal(BAYES_PRIOR_MEAN, 3.8);
  assert.equal(BAYES_PRIOR_WEIGHT, 50);

  const delphinBayes = bayesianRating(4.6, 500);
  const libertyBayes = bayesianRating(5.0, 1);
  const fiveRevBayes = bayesianRating(4.9, 5);
  const zeroRevBayes = bayesianRating(4.8, null);
  const negRevBayes = bayesianRating(4.8, -10);
  assert.ok(delphinBayes !== null && libertyBayes !== null && fiveRevBayes !== null);
  assert.ok(Math.abs(delphinBayes - 4.5272727) < 0.001);
  assert.ok(Math.abs(libertyBayes - 3.8235294) < 0.001);
  assert.ok(Math.abs(fiveRevBayes - 3.9) < 0.001);
  assert.equal(zeroRevBayes, 3.8);
  assert.equal(negRevBayes, 3.8);
  assert.equal(bayesianRating(null, 500), null);
  assert.equal(bayesianRating(0, 500), null);
  assert.equal(bayesianRating(-1, 500), null);
  assert.equal(bayesianRating(Number.NaN, 100), null);

  const highReviews = scoreBayesianRatingComponent(4.5, 400);
  const singleReview = scoreBayesianRatingComponent(5.0, 1);
  const missingRating = scoreBayesianRatingComponent(null, null);
  const badRating = scoreBayesianRatingComponent(3.0, 200);
  assert.ok(highReviews > singleReview);
  assert.ok(singleReview > missingRating);
  assert.ok(missingRating > badRating);
  assert.equal(Math.round(highReviews * 10) / 10, 30.8);
  assert.equal(Math.round(singleReview * 10) / 10, 17.8);
  assert.equal(missingRating, 10.0);
});

test('compareHighestRated ranks iconic well-reviewed hotels above 1-review 10/10 and obeys strict weak ordering', () => {
  const maxxRoyal = makeOffer(1, { hotelName: 'Maxx Royal', rating5: 4.85, reviewsCount: 800, pricePln: 12500 });
  const rixos = makeOffer(2, { hotelName: 'Rixos', rating5: 4.7, reviewsCount: 600, pricePln: 3400 });
  const delphinBotanik = makeOffer(3, { hotelName: 'Delphin Botanik', rating5: 4.65, reviewsCount: 420, pricePln: 3732 });
  const delphinDeluxe = makeOffer(4, { hotelName: 'Delphin Deluxe', rating5: 4.6, reviewsCount: 500, pricePln: 3668 });
  const solidClassic = makeOffer(5, { hotelName: 'Solid Classic', rating5: 4.75, reviewsCount: 120, pricePln: 4100 });
  const boutiqueNew = makeOffer(6, { hotelName: 'Boutique New', rating5: 4.9, reviewsCount: 5, pricePln: 5500 });
  const libertyFabay = makeOffer(7, { hotelName: 'Liberty Fabay', rating5: 5.0, reviewsCount: 1, pricePln: 7349 });
  const ratedNoCount = makeOffer(8, { hotelName: 'Rated No Count', rating5: 4.8, reviewsCount: null, pricePln: 4000 });
  const cheapBad = makeOffer(9, { hotelName: 'Cheap Bad', rating5: 3.0, reviewsCount: 200, pricePln: 1400 });
  const unrated = makeOffer(10, { hotelName: 'Unrated', rating5: null, reviewsCount: null, pricePln: 1300 });

  const sorted = [
    unrated,
    libertyFabay,
    cheapBad,
    boutiqueNew,
    delphinDeluxe,
    ratedNoCount,
    maxxRoyal,
    delphinBotanik,
    solidClassic,
    rixos,
  ].sort(compareHighestRated);

  assert.deepEqual(
    sorted.map((o) => o.hotelName),
    [
      'Maxx Royal',
      'Rixos',
      'Delphin Botanik',
      'Delphin Deluxe',
      'Solid Classic',
      'Boutique New',
      'Liberty Fabay',
      'Rated No Count',
      'Cheap Bad',
      'Unrated',
    ],
  );

  const sameHotelExpensive = makeOffer(20, { hotelKey: 'delphin', rating5: 4.6, reviewsCount: 500, pricePln: 4200, score: 50 });
  const sameHotelCheap = makeOffer(21, { hotelKey: 'delphin', rating5: 4.6, reviewsCount: 500, pricePln: 3668, score: 50 });
  const samePriceHigherScore = makeOffer(22, { hotelKey: 'delphin', rating5: 4.6, reviewsCount: 500, pricePln: 3668, score: 62 });
  const sameAllLowerId = makeOffer(19, { sourceHost: 'tui.pl', hotelKey: 'delphin', rating5: 4.6, reviewsCount: 500, pricePln: 3668, score: 62 });
  const tieSorted = [sameHotelExpensive, sameHotelCheap, samePriceHigherScore, sameAllLowerId].sort(compareHighestRated);
  assert.deepEqual(
    tieSorted.map((o) => `${o.sourceHost}:${o.sourceOfferId}`),
    ['tui.pl:19', 'wakacje.pl:22', 'wakacje.pl:21', 'wakacje.pl:20'],
  );

  const all = [...sorted, sameHotelExpensive, sameHotelCheap, samePriceHigherScore, sameAllLowerId];
  assertStrictWeakOrdering(all, compareHighestRated);
  assertStrictWeakOrdering(all, compareByScoreDesc);
});

function assertPairwiseOrder(
  a: HolidayScoredOffer,
  others: readonly HolidayScoredOffer[],
  cmp: (x: HolidayScoredOffer, y: HolidayScoredOffer) => number,
): void {
  assert.equal(cmp(a, a), 0);
  for (const b of others) {
    assert.equal(Math.sign(cmp(a, b)) + Math.sign(cmp(b, a)), 0);
  }
}

function assertTransitiveForPair(
  a: HolidayScoredOffer,
  b: HolidayScoredOffer,
  all: readonly HolidayScoredOffer[],
  cmp: (x: HolidayScoredOffer, y: HolidayScoredOffer) => number,
): void {
  if (cmp(a, b) >= 0) return;
  for (const c of all) {
    assert.ok(cmp(b, c) >= 0 || cmp(a, c) < 0);
  }
}

function assertStrictWeakOrdering(
  items: readonly HolidayScoredOffer[],
  cmp: (x: HolidayScoredOffer, y: HolidayScoredOffer) => number,
): void {
  for (const a of items) {
    assertPairwiseOrder(a, items, cmp);
  }
  for (const a of items) {
    items.forEach((b) => assertTransitiveForPair(a, b, items, cmp));
  }
}

test('Polecane v2 ranks proven quality and verified deals above unrated, bad, and 1-review overpriced promos', () => {
  const todayIso = '2026-12-09';
  const turkey5Peers = Array.from({ length: 8 }, (_, i) =>
    makeOffer(900 + i, {
      country: 'Turcja',
      region: 'Riwiera Turecka',
      stars: 5,
      departureDate: '2027-01-23',
      nights: 7,
      boardGroup: 'all_inclusive',
      pricePln: 3850,
      rating5: 4.2,
      reviewsCount: 150,
    }),
  );
  const cheap3Peers = Array.from({ length: 8 }, (_, i) =>
    makeOffer(950 + i, {
      country: 'Turcja',
      region: 'Riwiera Turecka',
      stars: 3,
      departureDate: '2026-12-14',
      nights: 7,
      boardGroup: 'all_inclusive',
      pricePln: 2100,
      rating5: 3.6,
      reviewsCount: 80,
    }),
  );

  const rixosDeal = makeOffer(101, {
    hotelName: 'Rixos Deal',
    country: 'Turcja',
    stars: 5,
    rating5: 4.7,
    reviewsCount: 600,
    departureDate: '2027-01-08',
    nights: 7,
    pricePln: 3400,
    discountPercent: 20,
    previousPricePln: 4250,
    discountSource: 'hist',
    flagsMask: HOLIDAY_SIGNAL_HIST_DROP | HOLIDAY_SIGNAL_LOWEST_30D,
    tagsMask: TG_TOP_10,
    operatorCount: 2,
    maxOperatorPricePln: 3900,
  });
  const delphinBotanik = makeOffer(102, {
    hotelName: 'Delphin Botanik',
    country: 'Turcja',
    stars: 5,
    rating5: 4.65,
    reviewsCount: 420,
    departureDate: '2027-01-23',
    nights: 7,
    pricePln: 3732,
    tagsMask: TG_TOP_10,
    operatorCount: 2,
    maxOperatorPricePln: 4050,
  });
  const delphinDeluxe = makeOffer(103, {
    hotelName: 'Delphin Deluxe',
    country: 'Turcja',
    stars: 5,
    rating5: 4.6,
    reviewsCount: 500,
    departureDate: '2027-01-23',
    nights: 7,
    pricePln: 3668,
    operatorCount: 3,
    maxOperatorPricePln: 4100,
  });
  const maxxRoyal = makeOffer(104, {
    hotelName: 'Maxx Royal',
    country: 'Turcja',
    stars: 5,
    rating5: 4.85,
    reviewsCount: 800,
    departureDate: '2027-02-07',
    nights: 7,
    pricePln: 12500,
  });
  const libertyPlain = makeOffer(105, {
    hotelName: 'Liberty Fabay',
    country: 'Turcja',
    stars: 5,
    rating5: 5.0,
    reviewsCount: 1,
    departureDate: '2027-01-23',
    nights: 7,
    pricePln: 7349,
  });
  const libertyOpLm = makeOffer(106, {
    hotelName: 'Liberty Fabay Promo',
    country: 'Turcja',
    stars: 5,
    rating5: 5.0,
    reviewsCount: 1,
    departureDate: '2026-12-19',
    nights: 7,
    pricePln: 7349,
    discountPercent: 30,
    previousPricePln: 10500,
    discountSource: 'op',
    flagsMask: HOLIDAY_SIGNAL_OP_PROMO,
    tagsMask: TG_LAST_MINUTE,
  });
  const cheapBad5 = makeOffer(107, {
    hotelName: 'Cheap Bad 5*',
    country: 'Turcja',
    stars: 5,
    rating5: 3.3,
    reviewsCount: 180,
    departureDate: '2026-12-19',
    nights: 7,
    pricePln: 2100,
    discountPercent: 20,
    previousPricePln: 2625,
    discountSource: 'op',
    flagsMask: HOLIDAY_SIGNAL_OP_PROMO,
    tagsMask: TG_LAST_MINUTE,
  });
  const cheapBadLm = makeOffer(108, {
    hotelName: 'Cheap Bad LM',
    country: 'Turcja',
    stars: 3,
    rating5: 3.0,
    reviewsCount: 200,
    departureDate: '2026-12-14',
    nights: 7,
    pricePln: 1400,
    discountPercent: 25,
    previousPricePln: 1867,
    discountSource: 'op',
    flagsMask: HOLIDAY_SIGNAL_OP_PROMO,
    tagsMask: TG_LAST_MINUTE,
  });
  const unratedCheapLm = makeOffer(109, {
    hotelName: 'Unrated Cheap LM',
    country: 'Turcja',
    stars: 3,
    rating5: null,
    reviewsCount: null,
    departureDate: '2026-12-15',
    nights: 7,
    pricePln: 1300,
    discountPercent: 25,
    previousPricePln: 1733,
    discountSource: 'op',
    flagsMask: HOLIDAY_SIGNAL_OP_PROMO,
    tagsMask: TG_LAST_MINUTE,
  });

  const scored = scoreHolidayOffers(
    [
      ...turkey5Peers,
      ...cheap3Peers,
      rixosDeal,
      delphinBotanik,
      delphinDeluxe,
      maxxRoyal,
      libertyPlain,
      libertyOpLm,
      cheapBad5,
      cheapBadLm,
      unratedCheapLm,
    ],
    todayIso,
  );
  const byName = new Map(scored.map((o) => [o.hotelName, o.score]));

  assert.ok(byName.get('Rixos Deal')! > byName.get('Delphin Botanik')!);
  assert.ok(byName.get('Delphin Botanik')! > byName.get('Delphin Deluxe')!);
  assert.ok(byName.get('Delphin Deluxe')! > byName.get('Maxx Royal')!);
  assert.ok(byName.get('Delphin Deluxe')! > byName.get('Unrated Cheap LM')!);
  assert.ok(byName.get('Delphin Deluxe')! > byName.get('Cheap Bad 5*')!);
  assert.ok(byName.get('Delphin Deluxe')! > byName.get('Liberty Fabay Promo')!);
  assert.ok(byName.get('Delphin Deluxe')! > byName.get('Cheap Bad LM')!);
  assert.ok(byName.get('Delphin Deluxe')! > byName.get('Liberty Fabay')!);
  assert.ok(byName.get('Rixos Deal')! >= 65);
  assert.ok(byName.get('Liberty Fabay')! < 20);
  assert.ok(byName.get('Cheap Bad LM')! < 25);
});

test('Polecane v2 components enforce quality gating, overprice penalty, hist > op, trust confidence, and bounds', () => {
  assert.equal(qualityGateFor(null), 0.55);
  assert.equal(qualityGateFor(3.0), 0.25);
  assert.equal(qualityGateFor(4.5), 1);

  const cheapGoodPeer = scorePeerValueComponent(2800, 7, 550, 1);
  const cheapBadPeer = scorePeerValueComponent(2800, 7, 550, 0.25);
  const overpricedPeer = scorePeerValueComponent(7349, 7, 550, 1);
  const missingPeer = scorePeerValueComponent(3000, 7, null, 1);
  const zeroNightsPeer = scorePeerValueComponent(550, 0, 550, 1);
  assert.ok(cheapGoodPeer > cheapBadPeer * 3);
  assert.equal(overpricedPeer, -8);
  assert.equal(missingPeer, 6);
  assert.ok(Number.isFinite(zeroNightsPeer));
  assert.equal(scorePeerValueComponent(0, 7, 550, 1), 0);

  const histDeal = scoreDiscountComponent(
    {
      discountPercent: 25,
      discountSource: 'hist',
      flagsMask: HOLIDAY_SIGNAL_LOWEST_30D,
      pricePln: 3000,
      operatorCount: 3,
      maxOperatorPricePln: 3600,
    },
    1,
  );
  const opDeal = scoreDiscountComponent(
    {
      discountPercent: 25,
      discountSource: 'op',
      flagsMask: 0,
      pricePln: 3000,
      operatorCount: 1,
      maxOperatorPricePln: null,
    },
    1,
  );
  const badHotelHistDeal = scoreDiscountComponent(
    {
      discountPercent: 25,
      discountSource: 'hist',
      flagsMask: HOLIDAY_SIGNAL_LOWEST_30D,
      pricePln: 3000,
      operatorCount: 1,
      maxOperatorPricePln: null,
    },
    0.25,
  );
  assert.ok(histDeal > opDeal * 2);
  assert.ok(histDeal > badHotelHistDeal);
  assert.ok(histDeal <= 20);

  const oneReviewTrust = scoreTrustComponent(
    makeOffer(301, { stars: 5, rating5: 5.0, reviewsCount: 1 }),
    bayesianRating(5.0, 1),
  );
  const iconicTrust = scoreTrustComponent(
    makeOffer(302, {
      stars: 5,
      rating5: 4.6,
      reviewsCount: 500,
      flagsMask: HOLIDAY_SIGNAL_MULTI_SOURCE | HOLIDAY_SIGNAL_NEW_OFFER,
      tagsMask: TG_TOP_10 | TG_AGENT_REVIEWED,
    }),
    bayesianRating(4.6, 500),
  );
  assert.equal(oneReviewTrust, 0);
  assert.equal(iconicTrust, 10);

  assert.equal(scoreUrgencyComponent(0), 0);
  assert.equal(scoreUrgencyComponent(7), 6);
  assert.equal(scoreUrgencyComponent(14), 6);
  assert.equal(scoreUrgencyComponent(30), 4);
  assert.equal(scoreUrgencyComponent(60), 2);
  assert.equal(scoreUrgencyComponent(61), 0);

  const [extremeLow] = scoreHolidayOffers(
    [makeOffer(303, { stars: 0, rating5: 1.0, reviewsCount: 500, pricePln: 20000, nights: 1, departureDate: '2027-08-01' })],
    '2026-12-09',
  );
  assert.ok(extremeLow.score >= 0 && extremeLow.score <= 100);

  const wire2Dec = toWireOffer(makeOffer(304, { rating5: 4.95, reviewsCount: 250 }));
  assert.equal(wire2Dec.rt, 4.95);
  assert.equal(validateOfferWire(wire2Dec), null);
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

test('B8: windowIndexForOffer rejects days <= 0 and places exact 60-day boundaries into the ending window', () => {
  const todayIso = '2026-12-09';
  const addDays = (days: number): string =>
    new Date(Date.parse(`${todayIso}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

  assert.equal(windowIndexForOffer({ departureDate: addDays(-3) }, todayIso), -1);
  assert.equal(windowIndexForOffer({ departureDate: addDays(0) }, todayIso), -1);
  assert.equal(windowIndexForOffer({ departureDate: addDays(1) }, todayIso), 0);
  assert.equal(windowIndexForOffer({ departureDate: addDays(60) }, todayIso), 0);
  assert.equal(windowIndexForOffer({ departureDate: addDays(61) }, todayIso), 1);
  assert.equal(windowIndexForOffer({ departureDate: addDays(120) }, todayIso), 1);
  assert.equal(windowIndexForOffer({ departureDate: addDays(121) }, todayIso), 2);
  assert.equal(windowIndexForOffer({ departureDate: addDays(180) }, todayIso), 2);
  assert.equal(windowIndexForOffer({ departureDate: addDays(240) }, todayIso), 3);
  assert.equal(windowIndexForOffer({ departureDate: addDays(300) }, todayIso), 4);
  assert.equal(windowIndexForOffer({ departureDate: addDays(301) }, todayIso), 5);
  assert.equal(windowIndexForOffer({ departureDate: addDays(365) }, todayIso), 5);
});

test('B13: toWireOffer derives provider wire prefixes from config/holidayProviders without binary fallthrough', () => {
  assert.equal(toWireOffer(makeOffer(1, { sourceHost: 'fly.pl', sourceOfferId: 'f1' })).id, 'fly:f1');
  assert.equal(toWireOffer(makeOffer(2, { sourceHost: 'dreamtours.pl', sourceOfferId: 'd2' })).id, 'dt:d2');
  assert.equal(toWireOffer(makeOffer(3, { sourceHost: 'r.pl', sourceOfferId: 'r3' })).id, 'rpl:r3');
  assert.equal(toWireOffer(makeOffer(4, { sourceHost: 'wakacje.pl', sourceOfferId: 'w4' })).id, 'wk:w4');
  assert.equal(toWireOffer(makeOffer(5, { sourceHost: 'urlop.pl', sourceOfferId: 'u5' })).id, 'urlop:u5');
  assert.equal(toWireOffer(makeOffer(6, { sourceHost: 'tui.pl', sourceOfferId: 't6' })).id, 'tui:t6');
});
