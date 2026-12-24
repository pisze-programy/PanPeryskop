import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  canMergeCrossSourceHotels,
  createGiataRegistry,
  dedupStage1ExactSource,
  dedupStage2MultiOperator,
  dedupStage3CrossSource,
  HOTEL_LEVEL_TAGS_MASK,
  tokenizeHotelName,
} from '../src/holidays/dedup';
import { mapDreamtoursOffer } from '../src/holidays/providers/dreamtoursProvider';
import { mapFlyOffer } from '../src/holidays/providers/flyProvider';
import { mapWakacjeOffer } from '../src/holidays/providers/wakacjeProvider';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LAST_MINUTE,
  HOLIDAY_SIGNAL_LOWEST_30D,
  HOLIDAY_SIGNAL_MULTI_SOURCE,
  HOLIDAY_SIGNAL_NEW_OFFER,
  HOLIDAY_SIGNAL_OP_PROMO,
  TG_BEACHFRONT,
  TG_CHARTER_DIRECT,
  TG_CITY_BREAK,
  TG_FAMILY,
  TG_FIRST_MINUTE,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/holidays/signals';
import type { HolidayScoredOffer } from '../src/holidays/types';
import { buildHolidayV2Catalog } from '../src/holidays/v2';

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

  const beachStayCheaper = makeOffer({ sourceOfferId: '10', hotelKey: 'rt-1', operatorCode: 'OP1', pricePln: 2500, tagsMask: TG_FAMILY });
  const roundTripPricier = makeOffer({ sourceOfferId: '11', hotelKey: 'rt-1', operatorCode: 'OP2', pricePln: 2700, tagsMask: TG_ROUND_TRIP | TG_CITY_BREAK | TG_BEACHFRONT });
  const rtOut = dedupStage2MultiOperator([beachStayCheaper, roundTripPricier]);
  assert.equal(rtOut.length, 1);
  assert.equal(rtOut[0].pricePln, 2500);
  assert.equal((rtOut[0].tagsMask & TG_BEACHFRONT) !== 0, true);
  assert.equal(rtOut[0].tagsMask & TG_ROUND_TRIP, 0);
  assert.equal(rtOut[0].tagsMask & TG_CITY_BREAK, 0);
});

test('Stage 3 keeps distinguishing tokens (Aqua Park vs Aqua Blu) and relaxes regionCluster with multi-token & star guards', () => {
  assert.deepEqual([...tokenizeHotelName('Hotel Pickalbatros Aqua Park Resort & Spa')], [
    'pickalbatros',
    'aqua',
    'park',
  ]);
  const aquaPark = makeOffer({
    sourceHost: 'wakacje.pl',
    hotelName: 'Pickalbatros Aqua Park Resort',
    country: 'Egipt',
    city: 'Hurghada',
    regionCluster: 'Hurghada',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  const aquaBlu = makeOffer({
    sourceHost: 'tui.pl',
    hotelName: 'Pickalbatros Aqua Blu Resort',
    country: 'Egipt',
    city: 'Hurghada',
    regionCluster: 'Hurghada',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  assert.equal(canMergeCrossSourceHotels(aquaPark, aquaBlu), false);

  const conflictingCity = makeOffer({
    sourceHost: 'tui.pl',
    hotelName: 'Pickalbatros Aqua Park',
    country: 'Egipt',
    city: 'Sharm el Sheikh',
    regionCluster: 'Sharm el Sheikh',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  assert.equal(canMergeCrossSourceHotels(aquaPark, conflictingCity), false);

  const maltaFly = makeOffer({
    sourceHost: 'fly.pl',
    hotelName: 'The District Hotel',
    country: 'Malta',
    city: "St. Julian's",
    regionCluster: 'wyspa malta',
    stars: 3,
    boardGroup: 'all_inclusive',
  });
  const maltaDream = makeOffer({
    sourceHost: 'dreamtours.pl',
    hotelName: 'The District',
    country: 'Malta',
    city: "St. Julian's",
    regionCluster: 'st julian s',
    stars: 3,
    boardGroup: 'all_inclusive',
  });
  assert.equal(canMergeCrossSourceHotels(maltaFly, maltaDream), true);
  assert.equal(canMergeCrossSourceHotels(maltaFly, { ...maltaDream, stars: 0 }), true);
  assert.equal(canMergeCrossSourceHotels(maltaFly, { ...maltaDream, stars: 4 }), false);

  const genericOneWordA = makeOffer({
    sourceHost: 'fly.pl',
    hotelName: 'Hotel Blue',
    country: 'Grecja',
    city: null,
    regionCluster: 'kreta',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  const genericOneWordB = makeOffer({
    sourceHost: 'dreamtours.pl',
    hotelName: 'Blue Resort',
    country: 'Grecja',
    city: null,
    regionCluster: 'chania',
    stars: 4,
    boardGroup: 'all_inclusive',
  });
  assert.equal(canMergeCrossSourceHotels(genericOneWordA, genericOneWordB), false);

  const genericTwoWordA = makeOffer({
    ...genericOneWordA,
    hotelName: 'The Park Hotel',
  });
  const genericTwoWordB = makeOffer({
    ...genericOneWordB,
    hotelName: 'The Park Resort',
  });
  assert.equal(canMergeCrossSourceHotels(genericTwoWordA, genericTwoWordB), false);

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

test('Stage 3 merges real mapped wakacje.pl and fly.pl offers via matching Polish regionCluster', () => {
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
  const flyRaw = mapFlyOffer(
    {
      id: 'fly-laguna-001',
      objectId: 444400,
      name: 'Pickalbatros Laguna Club Hotel',
      country: 'Egipt',
      region: 'Sharm el Sheikh',
      departureCode: 'WAW',
      departureDate: '2027-02-15',
      nights: 7,
      catering: 'all_inclusive',
      operator: 'TOPT',
      operatorName: 'Top Touristik',
      price: 2290,
      categoryRating: 40,
      thumbnailUrl: 'https://cdn-1.fly.pl/hotels/laguna.webp',
      publicUrl: '/wycieczka/egipt,sharm-el-sheikh/pickalbatros-laguna-club/pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w/',
    },
    'WAW',
    '2026-12-09',
  );
  assert.ok(wkRaw && flyRaw);
  assert.equal(wkRaw.regionCluster, flyRaw.regionCluster);
  const merged = dedupStage3CrossSource([
    makeOffer({ ...wkRaw, offerKey: 'k-wk', routeMonthKey: 'rm-wk' }),
    makeOffer({ ...flyRaw, offerKey: 'k-fly', routeMonthKey: 'rm-fly' }),
  ]);
  assert.equal(merged.length, 1);
  assert.equal(merged[0].sourceHost, 'fly.pl');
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

test('B11: Stage 2 bitwise-ORs hotel-level tags only, blocks offer-level tag leaks, and recovers atomic rating pair', () => {
  const cheaperUnrated = makeOffer({
    sourceHost: 'fly.pl',
    sourceOfferId: 'f-1',
    hotelKey: 'h-stage2',
    operatorCode: 'CORAL',
    stars: 5,
    pricePln: 2100,
    rating5: null,
    reviewsCount: null,
    tagsMask: TG_FAMILY | TG_FIRST_MINUTE,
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
    tagsMask: TG_TOP_10 | TG_ULTRA_OR_24H_ALL_INCLUSIVE | TG_LAST_MINUTE | TG_ROUND_TRIP | TG_CITY_BREAK,
  });
  const out = dedupStage2MultiOperator([cheaperUnrated, pricierRated]);
  assert.equal(out.length, 1);
  assert.equal(out[0].pricePln, 2100);
  assert.equal(out[0].rating5, 4.75);
  assert.equal(out[0].reviewsCount, 410);
  assert.equal(
    out[0].tagsMask,
    TG_FAMILY | TG_FIRST_MINUTE | TG_TOP_10,
  );
  assert.equal((out[0].tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE), 0);
  assert.equal((out[0].tagsMask & TG_LAST_MINUTE), 0);
  assert.equal((out[0].tagsMask & TG_ROUND_TRIP), 0);
  assert.equal((out[0].tagsMask & TG_CITY_BREAK), 0);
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

test('Test Gap #2 (P1-2 & P1-3): Fly + Dreamtours dedup links mappedMerlinxId across differing regions and non-overlapping dates without leaking flagsMask or offer-level tags', () => {
  const flyTokenSame = 'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w-SAME-DATE-TOKEN-01';
  const flyTokenOther = 'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w-OTHER-DATE-TOKEN-02';

  const flyRawSame = mapFlyOffer(
    {
      id: flyTokenSame,
      objectId: 189516,
      name: 'The District Hotel',
      country: 'Malta',
      region: 'Wyspa Malta',
      city: "St. Julian's",
      departureCode: 'WAW',
      departureDate: '2027-07-08',
      returnDate: '2027-07-15',
      nights: 7,
      catering: 'all_inclusive',
      operator: 'TOPT',
      operatorName: 'Top Touristik',
      price: 2499,
      beforeDiscountPrice: 2999,
      categoryRating: 30,
      rating: 8.4,
      reviewsCount: 142,
      isFirstMinute: true,
      thumbnailUrl: 'https://cdn-1.fly.pl/hotels/district.webp',
      publicUrl: `/wycieczka/malta,wyspa-malta,st-julians/the-district/${flyTokenSame}/`,
    },
    'WAW',
    '2026-12-31',
  );
  const flyRawOtherDate = mapFlyOffer(
    {
      id: flyTokenOther,
      objectId: 189516,
      name: 'The District Hotel',
      country: 'Malta',
      region: 'Wyspa Malta',
      city: "St. Julian's",
      departureCode: 'POZ',
      departureDate: '2027-07-15',
      returnDate: '2027-07-22',
      nights: 7,
      catering: 'all_inclusive',
      operator: 'TOPT',
      operatorName: 'Top Touristik',
      price: 2350,
      categoryRating: 30,
      rating: 8.4,
      reviewsCount: 142,
      thumbnailUrl: 'https://cdn-1.fly.pl/hotels/district.webp',
      publicUrl: `/wycieczka/malta,wyspa-malta,st-julians/the-district/${flyTokenOther}/`,
    },
    'POZ',
    '2026-12-31',
  );
  const dreamRawSame = mapDreamtoursOffer(
    {
      id: 'dt-offer-1',
      provider: 'merlinx',
      providerOfferId: 'm-991',
      durationDays: 7,
      tourOperator: 'Itaka',
      tourOperatorCode: 'ITAK',
      isGerman: false,
      isSuspicious: false,
      hotel: {
        id: 'giata:648529',
        name: 'The District',
        stars: 3,
        country: 'Malta',
        region: 'St Julian S',
        city: "St. Julian's",
        destination: "Malta, St Julian S, St. Julian's",
        imageUrl: 'https://cdn.dreamtours.pl/img/hotels/merlinx/189516/the-district-hotel-malta-basen.webp',
        mappedGiataId: '648529',
        mappedMerlinxId: '189516',
        seoSlug: 'malta,st-julian-s,st-julians,the-district',
        tripAdvisor: { rating: 4.2, reviewsCount: 179 },
        tags: ['Beach_Direct', 'Family_Friendly'],
      },
      transport: {
        type: 'flight',
        departureAirport: 'WAW',
        departureDateTime: '2027-07-08',
        arrivalDateTime: '2027-07-15',
        stops: 0,
      },
      accommodation: {
        boardType: 'UAI',
        boardDescription: 'All Inclusive Ultra 24h',
      },
      price: {
        totalPricePln: 5200,
        isAvailable: true,
      },
    },
    'WAW',
    '2026-12-31',
  );

  assert.ok(flyRawSame && flyRawOtherDate && dreamRawSame);
  assert.equal(flyRawSame.regionCluster, 'wyspa malta');
  assert.equal(dreamRawSame.regionCluster, 'st julian s');
  assert.equal(flyRawSame.merlinxId, '189516');
  assert.equal(dreamRawSame.merlinxId, '189516');
  assert.equal(flyRawSame.giataCode, null);
  assert.equal(dreamRawSame.giataCode, '648529');

  const flyScoredSame = makeOffer({
    ...flyRawSame,
    offerKey: 'fly:189516:TOPT:WAW:2027-07-08:7:all_inclusive',
    routeMonthKey: '189516:WAW:2027-07:7:all_inclusive',
    discountPercent: 17,
    previousPricePln: 2999,
    discountSource: 'op',
    flagsMask: HOLIDAY_SIGNAL_OP_PROMO,
  });
  const dreamScoredSame = makeOffer({
    ...dreamRawSame,
    offerKey: 'dt:648529:ITAK:WAW:2027-07-08:7:all_inclusive',
    routeMonthKey: '648529:WAW:2027-07:7:all_inclusive',
    discountPercent: 20,
    previousPricePln: 3250,
    discountSource: 'hist',
    flagsMask:
      HOLIDAY_SIGNAL_HIST_DROP |
      HOLIDAY_SIGNAL_LOWEST_30D |
      HOLIDAY_SIGNAL_NEW_OFFER |
      HOLIDAY_SIGNAL_LAST_MINUTE,
    tagsMask: dreamRawSame.tagsMask | TG_LAST_MINUTE,
  });
  const flyScoredOther = makeOffer({
    ...flyRawOtherDate,
    offerKey: 'fly:189516:TOPT:POZ:2027-07-15:7:all_inclusive',
    routeMonthKey: '189516:POZ:2027-07:7:all_inclusive',
    flagsMask: 0,
  });

  const registry = createGiataRegistry();
  registry.observeBatch([flyScoredSame, dreamScoredSame, flyScoredOther]);

  const wawMerged = dedupStage3CrossSource([flyScoredSame, dreamScoredSame], registry);
  const pozMerged = dedupStage3CrossSource([flyScoredOther], registry);

  assert.equal(wawMerged.length, 1);
  assert.equal(pozMerged.length, 1);

  const mergedSame = wawMerged[0];
  assert.equal(mergedSame.sourceHost, 'fly.pl');
  assert.equal(mergedSame.pricePln, 2499);
  assert.equal(mergedSame.giataCode, '648529');
  assert.equal(mergedSame.operatorCount, 2);
  assert.equal(mergedSame.maxOperatorPricePln, 2600);
  assert.equal(mergedSame.discountSource, 'op');

  assert.equal(mergedSame.flagsMask, HOLIDAY_SIGNAL_OP_PROMO | HOLIDAY_SIGNAL_MULTI_SOURCE);
  assert.equal(mergedSame.flagsMask & HOLIDAY_SIGNAL_HIST_DROP, 0);
  assert.equal(mergedSame.flagsMask & HOLIDAY_SIGNAL_LOWEST_30D, 0);
  assert.equal(mergedSame.flagsMask & HOLIDAY_SIGNAL_NEW_OFFER, 0);
  assert.equal(mergedSame.flagsMask & HOLIDAY_SIGNAL_LAST_MINUTE, 0);

  assert.equal(mergedSame.tagsMask, TG_FIRST_MINUTE | TG_BEACHFRONT | TG_FAMILY);
  assert.equal(mergedSame.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE, 0);
  assert.equal(mergedSame.tagsMask & TG_LAST_MINUTE, 0);
  assert.equal(
    HOTEL_LEVEL_TAGS_MASK &
      (TG_ULTRA_OR_24H_ALL_INCLUSIVE | TG_FIRST_MINUTE | TG_LAST_MINUTE | TG_CITY_BREAK | TG_ROUND_TRIP),
    0,
  );

  assert.equal(pozMerged[0].giataCode, '648529');

  const catalogResult = buildHolidayV2Catalog(
    [...wawMerged, ...pozMerged],
    'gen00001',
    Date.parse('2027-06-01T08:00:00Z'),
  );
  assert.equal(catalogResult.catalog.hotels.length, 1);
  assert.equal(catalogResult.catalog.hotels[0][0], 'giata:648529');
});

test('P1-3: GiataRegistry links same-country hotels fuzzily without mappedMerlinxId and refuses ambiguous matches', () => {
  const dreamNoMerlinx = makeOffer({
    sourceHost: 'dreamtours.pl',
    sourceOfferId: 'dt-fuzzy-1',
    hotelKey: 'giata:777888',
    hotelName: 'Delphin Imperial',
    country: 'Turcja',
    city: 'Antalya',
    regionCluster: 'lara',
    stars: 5,
    giataCode: '777888',
    merlinxId: null,
    originIata: 'WAW',
    departureDate: '2027-07-08',
  });
  const rainbowOtherDate = makeOffer({
    sourceHost: 'r.pl',
    sourceOfferId: 'rpl-fuzzy-1',
    hotelKey: '9999_100',
    hotelName: 'Delphin Imperial Hotel & Spa',
    country: 'Turcja',
    city: null,
    regionCluster: 'riwiera turecka',
    stars: 5,
    giataCode: null,
    merlinxId: null,
    originIata: 'KRK',
    departureDate: '2027-08-12',
  });

  const registry = createGiataRegistry([dreamNoMerlinx]);
  const linked = registry.applyToOffer(rainbowOtherDate);
  assert.equal(linked.giataCode, '777888');
  assert.equal(registry.resolveBySourceHotel('r.pl', '9999_100'), '777888');

  const ambiguousRegistry = createGiataRegistry([
    makeOffer({
      sourceHost: 'dreamtours.pl',
      hotelKey: 'giata:111',
      hotelName: 'Sunrise Select Diamond',
      country: 'Egipt',
      city: null,
      regionCluster: 'hurghada',
      stars: 5,
      giataCode: '111',
    }),
    makeOffer({
      sourceHost: 'dreamtours.pl',
      hotelKey: 'giata:222',
      hotelName: 'Sunrise Select Diamond',
      country: 'Egipt',
      city: null,
      regionCluster: 'sharm el sheikh',
      stars: 5,
      giataCode: '222',
    }),
  ]);
  const candidate = makeOffer({
    sourceHost: 'r.pl',
    hotelKey: 'rpl-sunrise',
    hotelName: 'Sunrise Select Diamond',
    country: 'Egipt',
    city: null,
    regionCluster: 'marsa alam',
    stars: 5,
    giataCode: null,
  });
  assert.equal(ambiguousRegistry.resolveGiataCode(candidate), null);
});

test('P2-8: shared GIATA hotel does not contaminate beach stays with TG_CITY_BREAK or TG_ROUND_TRIP in catalog', () => {
  const beachStay = makeOffer({
    sourceHost: 'fly.pl',
    sourceOfferId: 'BEACH_1234567890123456',
    hotelKey: 'shared-giata-hotel',
    hotelName: 'Shared Resort',
    giataCode: '888111',
    originIata: 'WAW',
    departureDate: '2027-07-10',
    nights: 7,
    boardGroup: 'all_inclusive',
    tagsMask: TG_FAMILY,
    offerUrl: 'https://fly.pl/wycieczka/grecja,kreta/shared-resort/BEACH_1234567890123456/',
    imageUrl: 'https://cdn-1.fly.pl/hotels/shared.webp',
  });
  const cityBreakAndRoundTrip = makeOffer({
    sourceHost: 'r.pl',
    sourceOfferId: '2516_99999',
    hotelKey: 'rpl-shared',
    hotelName: 'Shared Resort',
    giataCode: '888111',
    originIata: 'WAW',
    departureDate: '2027-07-17',
    nights: 4,
    boardGroup: 'bb',
    tagsMask: TG_CITY_BREAK | TG_ROUND_TRIP | TG_BEACHFRONT,
    offerUrl: 'https://r.pl/grecja-wycieczki/shared-resort/2516_99999',
    imageUrl: 'https://static.r.pl/hotels/2516/main.jpg',
  });

  const built = buildHolidayV2Catalog(
    [beachStay, cityBreakAndRoundTrip],
    'gen00002',
    Date.parse('2027-06-01T08:00:00Z'),
  );
  assert.equal(built.catalog.hotels.length, 1);
  const hotelTagsMask = built.catalog.hotels[0][9];
  assert.equal((hotelTagsMask & TG_FAMILY) !== 0, true);
  assert.equal((hotelTagsMask & TG_BEACHFRONT) !== 0, true);
  assert.equal(hotelTagsMask & TG_CITY_BREAK, 0);
  assert.equal(hotelTagsMask & TG_ROUND_TRIP, 0);
});
