import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canMergeCrossSourceHotels,
  dedupStage1ExactSource,
  dedupStage2MultiOperator,
  dedupStage3CrossSource,
  tokenizeHotelName,
} from '../src/holidays/dedup';
import { mapTuiOffer } from '../src/holidays/providers/tuiSsrProvider';
import { mapWakacjeOffer } from '../src/holidays/providers/wakacjeProvider';
import {
  HOLIDAY_SIGNAL_MULTI_SOURCE,
  TG_CHARTER_DIRECT,
  TG_FAMILY,
  TG_ROUND_TRIP,
  TG_TOP_10,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/holidays/signals';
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

test('Stage 1 deduplicates exact (sourceHost, sourceOfferId) keeping cheapest and merging tags', () => {
  const out = dedupStage1ExactSource([
    makeOffer({ sourceOfferId: '100', pricePln: 720, tagsMask: TG_TOP_10 }),
    makeOffer({ sourceOfferId: '100', pricePln: 679, tagsMask: TG_ROUND_TRIP }),
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].pricePln, 679);
  assert.equal((out[0].tagsMask & (TG_TOP_10 | TG_ROUND_TRIP)) === (TG_TOP_10 | TG_ROUND_TRIP), true);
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

  const rtCheaperUntagged = makeOffer({ sourceOfferId: '10', hotelKey: 'rt-1', operatorCode: 'OP1', pricePln: 2500, tagsMask: 0 });
  const rtTagged = makeOffer({ sourceOfferId: '11', hotelKey: 'rt-1', operatorCode: 'OP2', pricePln: 2700, tagsMask: TG_ROUND_TRIP });
  const rtOut = dedupStage2MultiOperator([rtCheaperUntagged, rtTagged]);
  assert.equal(rtOut.length, 1);
  assert.equal(rtOut[0].pricePln, 2500);
  assert.equal((rtOut[0].tagsMask & TG_ROUND_TRIP) !== 0, true);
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

test('Stage 3 merges real mapped wakacje.pl and tui.pl offers via matching Polish regionCluster', () => {
  const wkRaw = mapWakacjeOffer(
    {
      id: 777001,
      hotelId: 4444,
      name: 'Pickalbatros Laguna Club Resort',
      urlName: 'pickalbatros-laguna-club',
      tourOperatorName: 'Coral Travel',
      tourOpCode: 'CORAL',
      price: 2350,
      durationNights: 7,
      departureDate: '2027-02-15',
      departureType: 1,
      departurePlaceCode: 'WAW',
      returnDestinationPlace: 'Sharm El Sheikh',
      service: 1,
      serviceDesc: 'All Inclusive',
      category: 4,
      place: {
        country: { name: 'Egipt', urlName: 'egipt' },
        region: { name: 'Sharm el Sheikh', urlName: 'sharm-el-sheikh' },
      },
      photos: { '570,428': ['/no-index/hotel/laguna-570-428.jpg'] },
    },
    'WAW',
    '2026-12-09',
  );
  const tuiRaw = mapTuiOffer(
    {
      offerCode: 'WAWSSH202702151200L07SSH44444',
      hotelCode: 'SSH44444',
      hotelName: 'Pickalbatros Laguna Club Hotel',
      offerUrl: '/wypoczynek/egipt/sharm-el-sheikh/pickalbatros-laguna-club-ssh44444/OfferCodeWS/WAWSSH202702151200L07SSH44444',
      discountPerPersonPrice: '2290',
      duration: 7,
      departureDate: '15.02.2027',
      departureFlight: { segments: [{ departureAirportCode: 'WAW', arrivalAirportCode: 'SSH' }] },
      destinationCode: 'SSH',
      breadcrumbs: [
        { label: 'Egipt', url: '/wypoczynek/egipt' },
        { label: 'Sharm el Sheikh', url: '/wypoczynek/egipt/sharm-el-sheikh' },
      ],
      boardCode: 'GT06-AI',
      boardType: 'All Inclusive',
      hotelStandard: 4,
      imageUrl: 'https://r.dcs.redcdn.pl/http/o2/TUI/hotels/SSH44444/w2324/100.jpg',
    },
    '2026-12-09',
  );
  assert.ok(wkRaw && tuiRaw);
  assert.equal(wkRaw.regionCluster, tuiRaw.regionCluster);
  const merged = dedupStage3CrossSource([
    makeOffer({ ...wkRaw, offerKey: 'k-wk', routeMonthKey: 'rm-wk' }),
    makeOffer({ ...tuiRaw, offerKey: 'k-tui', routeMonthKey: 'rm-tui' }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sourceHost, 'tui.pl');
  assert.equal(merged[0].pricePln, 2290);
  assert.equal((merged[0].flagsMask & HOLIDAY_SIGNAL_MULTI_SOURCE) !== 0, true);
});

test('Stage 1 and Stage 3 fall back atomically to loser (rating5, reviewsCount) when cheaper winner lacks reliable rating', () => {
  const stage1 = dedupStage1ExactSource([
    makeOffer({ sourceOfferId: '200', pricePln: 1800, rating5: 4.7, reviewsCount: 310 }),
    makeOffer({ sourceOfferId: '200', pricePln: 1650, rating5: null, reviewsCount: null }),
  ]);
  assert.equal(stage1.length, 1);
  assert.equal(stage1[0].pricePln, 1650);
  assert.equal(stage1[0].rating5, 4.7);
  assert.equal(stage1[0].reviewsCount, 310);

  const wkRated = makeOffer({
    sourceHost: 'wakacje.pl',
    hotelName: 'Delphin Deluxe Resort',
    country: 'Turcja',
    regionCluster: 'Riwiera Turecka',
    stars: 5,
    boardGroup: 'all_inclusive',
    pricePln: 3750,
    rating5: 4.65,
    reviewsCount: 520,
  });
  const tuiUnratedCheaper = makeOffer({
    sourceHost: 'tui.pl',
    sourceOfferId: 'WAWAYT20270120',
    hotelName: 'Delphin Deluxe Hotel',
    country: 'Turcja',
    regionCluster: 'Riwiera Turecka',
    stars: 5,
    boardGroup: 'all_inclusive',
    pricePln: 3668,
    rating5: null,
    reviewsCount: null,
  });
  const mergedNullWinner = dedupStage3CrossSource([wkRated, tuiUnratedCheaper]);
  assert.equal(mergedNullWinner.length, 1);
  assert.equal(mergedNullWinner[0].sourceHost, 'tui.pl');
  assert.equal(mergedNullWinner[0].rating5, 4.65);
  assert.equal(mergedNullWinner[0].reviewsCount, 520);

  const tuiNoCountWinner = makeOffer({
    ...tuiUnratedCheaper,
    rating5: 4.9,
    reviewsCount: null,
  });
  const mergedNoCountWinner = dedupStage3CrossSource([wkRated, tuiNoCountWinner]);
  assert.equal(mergedNoCountWinner[0].rating5, 4.65);
  assert.equal(mergedNoCountWinner[0].reviewsCount, 520);

  const tuiReliableWinner = makeOffer({
    ...tuiUnratedCheaper,
    rating5: 4.5,
    reviewsCount: 1200,
  });
  const mergedReliableWinner = dedupStage3CrossSource([wkRated, tuiReliableWinner]);
  assert.equal(mergedReliableWinner[0].rating5, 4.5);
  assert.equal(mergedReliableWinner[0].reviewsCount, 1200);
});

test('B11: Stage 2 bitwise-ORs all tags and recovers atomic rating pair when cheapest operator is unrated', () => {
  const cheaperUnrated = makeOffer({
    sourceHost: 'fly.pl',
    sourceOfferId: 'f-1',
    hotelKey: 'h-stage2',
    operatorCode: 'CORAL',
    stars: 5,
    pricePln: 2100,
    rating5: null,
    reviewsCount: null,
    tagsMask: TG_FAMILY,
  });
  const pricierRated = makeOffer({
    sourceHost: 'fly.pl',
    sourceOfferId: 'f-2',
    hotelKey: 'h-stage2',
    operatorCode: 'ITAK',
    stars: 5,
    pricePln: 2450,
    rating5: 4.75,
    reviewsCount: 410,
    tagsMask: TG_TOP_10 | TG_ULTRA_OR_24H_ALL_INCLUSIVE | TG_ROUND_TRIP,
  });
  const out = dedupStage2MultiOperator([cheaperUnrated, pricierRated]);
  assert.equal(out.length, 1);
  assert.equal(out[0].pricePln, 2100);
  assert.equal(out[0].rating5, 4.75);
  assert.equal(out[0].reviewsCount, 410);
  assert.equal(
    out[0].tagsMask,
    TG_FAMILY | TG_TOP_10 | TG_ULTRA_OR_24H_ALL_INCLUSIVE | TG_ROUND_TRIP,
  );
  assert.equal(out[0].operatorCount, 2);
  assert.equal(out[0].maxOperatorPricePln, 2450);
});

test('B12 & I6: Stage 3 clusters N sources by GIATA first then Jaccard and preserves union operator spread', () => {
  const flyOffer = makeOffer({
    sourceHost: 'fly.pl',
    sourceOfferId: 'fly-1',
    hotelKey: 'fly-648529',
    hotelName: 'The District Hotel',
    country: 'Malta',
    regionCluster: 'Wyspa Malta',
    giataCode: '648529',
    operatorCode: 'EXIM',
    operatorCodes: ['EXIM', 'CORAL'],
    operatorCount: 2,
    maxOperatorPricePln: 2850,
    stars: 3,
    boardGroup: 'all_inclusive',
    pricePln: 2300,
    tagsMask: TG_TOP_10,
    firstSeenAt: 300,
  });
  const dreamOffer = makeOffer({
    sourceHost: 'dreamtours.pl',
    sourceOfferId: 'dt-1',
    hotelKey: 'dt-648529',
    hotelName: 'District Boutique',
    country: 'Malta',
    regionCluster: 'St Julian S',
    giataCode: '648529',
    operatorCode: 'ITAK',
    operatorCount: 1,
    maxOperatorPricePln: null,
    stars: 3,
    boardGroup: 'all_inclusive',
    pricePln: 2200,
    rating5: 4.4,
    reviewsCount: 180,
    tagsMask: TG_FAMILY,
    firstSeenAt: 400,
  });
  const rainbowOffer = makeOffer({
    sourceHost: 'r.pl',
    sourceOfferId: 'rpl-1',
    hotelKey: 'rpl-district',
    hotelName: 'The District',
    country: 'Malta',
    regionCluster: 'Wyspa Malta',
    giataCode: null,
    operatorCode: 'RAIN',
    operatorCount: 1,
    maxOperatorPricePln: null,
    stars: 3,
    boardGroup: 'all_inclusive',
    pricePln: 2050,
    rating5: null,
    reviewsCount: null,
    tagsMask: TG_CHARTER_DIRECT,
    firstSeenAt: 500,
  });
  const differentGiataSameName = makeOffer({
    sourceHost: 'wakacje.pl',
    sourceOfferId: 'wk-other',
    hotelKey: 'wk-999',
    hotelName: 'The District Hotel',
    country: 'Malta',
    regionCluster: 'Wyspa Malta',
    giataCode: '999999',
    operatorCode: 'CORAL',
    stars: 3,
    boardGroup: 'all_inclusive',
    pricePln: 1999,
  });

  const merged = dedupStage3CrossSource([flyOffer, dreamOffer, rainbowOffer, differentGiataSameName]);
  assert.equal(merged.length, 2);

  const giataMerged = merged.find((o) => o.giataCode === '648529')!;
  assert.ok(giataMerged);
  assert.equal(giataMerged.sourceHost, 'r.pl');
  assert.equal(giataMerged.pricePln, 2050);
  assert.equal(giataMerged.operatorCount, 4);
  assert.equal(giataMerged.maxOperatorPricePln, 2850);
  assert.equal(giataMerged.rating5, 4.4);
  assert.equal(giataMerged.reviewsCount, 180);
  assert.equal(giataMerged.firstSeenAt, 300);
  assert.equal((giataMerged.flagsMask & HOLIDAY_SIGNAL_MULTI_SOURCE) !== 0, true);
  assert.equal(giataMerged.tagsMask, TG_TOP_10 | TG_FAMILY | TG_CHARTER_DIRECT);

  const separateHotel = merged.find((o) => o.giataCode === '999999')!;
  assert.ok(separateHotel);
  assert.equal(separateHotel.sourceHost, 'wakacje.pl');
});
