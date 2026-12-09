import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canMergeCrossSourceHotels,
  dedupStage1ExactSource,
  dedupStage2MultiOperator,
  dedupStage3CrossSource,
  tokenizeHotelName,
} from '../src/holidays/dedup';
import { HOLIDAY_SIGNAL_MULTI_SOURCE, TG_CHARTER_DIRECT, TG_TOP_10 } from '../src/holidays/signals';
import type { HolidayScoredOffer } from '../src/holidays/types';

function makeOffer(overrides: Partial<HolidayScoredOffer> = {}): HolidayScoredOffer {
  return {
    sourceHost: 'wakacje.pl',
    sourceOfferId: '100',
    hotelKey: 'hotel-1',
    hotelName: 'Cardor Holiday Complex',
    country: 'Malta',
    region: 'Wyspa Malta',
    city: 'Bugibba',
    tourOperator: 'Click&Go',
    operatorCode: 'CLGO',
    stars: 2,
    rating5: 3.6,
    reviewsCount: 49,
    originIata: 'GDN',
    departureDate: '2027-01-20',
    nights: 7,
    boardGroup: 'ro',
    boardDesc: 'Własne (WŁ)',
    pricePln: 679,
    operatorRefPln: null,
    imageUrl: 'https://i.wakacje.pl/no-index/hotel/cardor-570-428.jpg',
    offerUrl: 'https://www.wakacje.pl/oferty/malta/wyspa-malta/bugibba/cardor-100.html',
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'Malta',
    offerKey: 'wakacje.pl:hotel-1:CLGO:GDN:2027-01-20:7:ro',
    routeMonthKey: 'hotel-1:GDN:2027-01:7:ro',
    firstSeenAt: 1000,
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

test('Stage 1 deduplicates exact (sourceHost, sourceOfferId) keeping cheapest', () => {
  const out = dedupStage1ExactSource([
    makeOffer({ sourceOfferId: '100', pricePln: 720 }),
    makeOffer({ sourceOfferId: '100', pricePln: 679 }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].pricePln, 679);
});

test('Stage 2 preserves exact winner stars (Cardor 2★ vs 3★) and never emits fake drop from arbitrage', () => {
  const cardor2 = makeOffer({ sourceOfferId: '1246213', operatorCode: 'CLGO', stars: 2, pricePln: 679 });
  const cardor3 = makeOffer({ sourceOfferId: '794285', operatorCode: 'NEK', stars: 3, pricePln: 787 });
  const out = dedupStage2MultiOperator([cardor2, cardor3]);
  assert.equal(out.length, 1);
  assert.equal(out[0].stars, 2);
  assert.equal(out[0].discountPercent, null);
  assert.equal(out[0].discountSource, null);
  assert.equal(out[0].operatorCount, 1);
  assert.equal(out[0].maxOperatorPricePln, null);

  const sameStarsA = makeOffer({ sourceOfferId: '1', operatorCode: 'OP1', stars: 4, pricePln: 1699, boardGroup: 'all_inclusive' });
  const sameStarsB = makeOffer({ sourceOfferId: '2', operatorCode: 'OP2', stars: 4, pricePln: 1807, boardGroup: 'all_inclusive' });
  const sameStarsC = makeOffer({ sourceOfferId: '3', operatorCode: 'OP3', stars: 4, pricePln: 1750, boardGroup: 'all_inclusive' });
  const sameOut = dedupStage2MultiOperator([sameStarsA, sameStarsB, sameStarsC]);
  assert.equal(sameOut.length, 1);
  assert.equal(sameOut[0].operatorCount, 3);
  assert.equal(sameOut[0].maxOperatorPricePln, 1807);
  assert.equal(sameOut[0].discountPercent, null);
});

test('Stage 3 keeps distinguishing tokens (Aqua Park vs Aqua Blu) and requires region cluster match', () => {
  assert.deepEqual([...tokenizeHotelName('Hotel Pickalbatros Aqua Park Resort & Spa')], [
    'pickalbatros',
    'aqua',
    'park',
  ]);
  const aquaPark = makeOffer({
    sourceHost: 'wakacje.pl',
    hotelName: 'Pickalbatros Aqua Park Resort',
    country: 'Egipt',
    regionCluster: 'Hurghada',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  const aquaBlu = makeOffer({
    sourceHost: 'tui.pl',
    hotelName: 'Pickalbatros Aqua Blu Resort',
    country: 'Egipt',
    regionCluster: 'Hurghada',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  assert.equal(canMergeCrossSourceHotels(aquaPark, aquaBlu), false);

  const diffRegion = makeOffer({
    sourceHost: 'tui.pl',
    hotelName: 'Pickalbatros Aqua Park',
    country: 'Egipt',
    regionCluster: 'Sharm el Sheikh',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  assert.equal(canMergeCrossSourceHotels(aquaPark, diffRegion), false);

  const wkMatch = makeOffer({
    sourceHost: 'wakacje.pl',
    hotelName: 'Pickalbatros Laguna Club Resort',
    country: 'Egipt',
    regionCluster: 'SSH',
    stars: 4,
    boardGroup: 'all_inclusive',
    pricePln: 2173,
    tagsMask: TG_TOP_10,
    firstSeenAt: 500,
  });
  const tuiMatch = makeOffer({
    sourceHost: 'tui.pl',
    sourceOfferId: 'KTWSSH20270120',
    hotelName: 'Pickalbatros Laguna Club Hotel',
    country: 'Egipt',
    regionCluster: 'SSH',
    stars: 4,
    boardGroup: 'all_inclusive',
    pricePln: 2173,
    tagsMask: TG_CHARTER_DIRECT,
    firstSeenAt: 900,
  });
  const merged = dedupStage3CrossSource([wkMatch, tuiMatch]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sourceHost, 'tui.pl');
  assert.equal(merged[0].firstSeenAt, 500);
  assert.equal((merged[0].flagsMask & HOLIDAY_SIGNAL_MULTI_SOURCE) !== 0, true);
  assert.equal((merged[0].tagsMask & (TG_TOP_10 | TG_CHARTER_DIRECT)) === (TG_TOP_10 | TG_CHARTER_DIRECT), true);
});
