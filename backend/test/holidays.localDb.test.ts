import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  iterateStagedRawOffersForOriginMonth,
  iterateStagedScoredAggregateDecade,
  iterateStagedScoredOriginMonth,
  loadStagedRawOffersForOriginMonth,
  loadStagedScoredAggregateDecade,
  loadStagedScoredOriginMonth,
  openHolidaysLocalDb,
  stageRawOfferBatch,
  stageScoredOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import type { HolidayRawOffer, HolidayScoredOffer } from '../src/holidays/types';

function makeRawOffer(overrides: Partial<HolidayRawOffer> = {}): HolidayRawOffer {
  return {
    sourceHost: 'fly.pl',
    sourceOfferId: 'offer-1',
    hotelKey: 'hotel-1',
    hotelName: 'Hotel Sun',
    country: 'Grecja',
    region: 'Kreta',
    city: 'Chania',
    tourOperator: 'Itaka',
    operatorCode: 'ITAK',
    stars: 4,
    rating5: 4.5,
    reviewsCount: 120,
    originIata: 'WAW',
    departureDate: '2027-06-05',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2100,
    operatorRefPln: null,
    imageUrl: 'https://cdn-1.fly.pl/hotel-sun.jpg',
    offerUrl: 'https://fly.pl/wycieczka/grecja,kreta/hotel-sun/ABCDEFGHIJKLMNOPQR/',
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'Kreta',
    ...overrides,
  };
}

function makeScoredOffer(overrides: Partial<HolidayScoredOffer> = {}): HolidayScoredOffer {
  const base = makeRawOffer(overrides);
  return {
    ...base,
    offerKey: `${base.sourceHost}:${base.hotelKey}:${base.operatorCode}:${base.originIata}:${base.departureDate}:${base.nights}:${base.boardGroup}`,
    routeMonthKey: `${base.hotelKey}:${base.originIata}:${base.departureDate.slice(0, 7)}:${base.nights}:${base.boardGroup}`,
    firstSeenAt: Date.parse('2026-12-09T04:00:00Z'),
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 72.5,
    ...overrides,
  };
}

test('iterateStagedScoredAggregateDecade streams ALL and PL15 decades lazily without full-array load', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    stageScoredOfferBatch(db.sqlite, [
      makeScoredOffer({ sourceOfferId: 'd1-waw', originIata: 'WAW', departureDate: '2027-06-03' }),
      makeScoredOffer({ sourceOfferId: 'd1-ber', originIata: 'BER', departureDate: '2027-06-10' }),
      makeScoredOffer({ sourceOfferId: 'd2-poz', originIata: 'POZ', departureDate: '2027-06-15' }),
      makeScoredOffer({ sourceOfferId: 'd3-prg', originIata: 'PRG', departureDate: '2027-06-25' }),
    ]);

    const allDecade1 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, false)];
    assert.deepEqual(
      allDecade1.map((offer) => offer.sourceOfferId),
      ['d1-waw', 'd1-ber'],
    );
    assert.deepEqual(
      allDecade1,
      loadStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, false),
    );

    const pl15Decade1 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, true)];
    assert.deepEqual(
      pl15Decade1.map((offer) => offer.sourceOfferId),
      ['d1-waw'],
    );

    const allDecade2 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 2, false)];
    assert.deepEqual(
      allDecade2.map((offer) => offer.sourceOfferId),
      ['d2-poz'],
    );

    const pl15Decade3 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 3, true)];
    assert.deepEqual(pl15Decade3, []);

    const firstOnly: string[] = [];
    for (const offer of iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, false)) {
      firstOnly.push(offer.sourceOfferId);
      break;
    }
    assert.deepEqual(firstOnly, ['d1-waw']);

    const afterEarlyBreak = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 3, false)];
    assert.deepEqual(
      afterEarlyBreak.map((offer) => offer.sourceOfferId),
      ['d3-prg'],
    );
  } finally {
    db.close();
  }
});

test('iterateStagedScoredOriginMonth and iterateStagedRawOffersForOriginMonth stream matching rows', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    stageRawOfferBatch(db.sqlite, [
      makeRawOffer({ sourceOfferId: 'raw-1', originIata: 'POZ', departureDate: '2027-07-04' }),
      makeRawOffer({ sourceOfferId: 'raw-2', originIata: 'POZ', departureDate: '2027-07-20' }),
      makeRawOffer({ sourceOfferId: 'raw-3', originIata: 'WAW', departureDate: '2027-07-10' }),
    ]);
    stageScoredOfferBatch(db.sqlite, [
      makeScoredOffer({ sourceOfferId: 'sc-1', originIata: 'POZ', departureDate: '2027-07-04' }),
      makeScoredOffer({ sourceOfferId: 'sc-2', originIata: 'POZ', departureDate: '2027-07-20' }),
      makeScoredOffer({ sourceOfferId: 'sc-3', originIata: 'POZ', departureDate: '2027-08-01' }),
    ]);

    const rawStreamed = [...iterateStagedRawOffersForOriginMonth(db.sqlite, 'POZ', '2027-07')];
    assert.deepEqual(
      rawStreamed.map((offer) => offer.sourceOfferId),
      ['raw-1', 'raw-2'],
    );
    assert.deepEqual(rawStreamed, loadStagedRawOffersForOriginMonth(db.sqlite, 'POZ', '2027-07'));

    const scoredStreamed = [...iterateStagedScoredOriginMonth(db.sqlite, 'POZ', '2027-07')];
    assert.deepEqual(
      scoredStreamed.map((offer) => offer.sourceOfferId),
      ['sc-1', 'sc-2'],
    );
    assert.deepEqual(scoredStreamed, loadStagedScoredOriginMonth(db.sqlite, 'POZ', '2027-07'));
  } finally {
    db.close();
  }
});
