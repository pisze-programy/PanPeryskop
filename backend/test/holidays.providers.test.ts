import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AIRPORT_BY_CODE, HOLIDAY_AIRPORTS } from '../src/holidays/airports';
import {
  buildWakacjeRequestBody,
  buildWakacjeSliceMatrix,
  computeWakacjeDelayMs,
  DEFAULT_REQUEST_DELAY_MS,
  DEFAULT_REQUEST_JITTER_MS,
  mapWakacjeOffer,
  WAKACJE_MAX_PAGE_NUMBER,
  WAKACJE_PAGE_LIMIT,
  WakacjeProvider,
} from '../src/holidays/providers/wakacjeProvider';
import {
  classifyImageProbeStatus,
  countWakacjeErrorsByOrigin,
  probeImageHead,
  processOrigin,
  runHolidaysJob,
  selectAirportsForCommit,
  shouldCommitAllAndMeta,
  shouldSkipAllCommit,
  shouldSkipThinOriginCommit,
  uploadAllAndCommitManifest,
} from '../src/seed/executors/vps/holidaysJob';
import {
  IMAGE_CACHE_PERMANENT_FAIL_TTL_MS,
  IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS,
  IMAGE_CACHE_TTL_MS,
  loadStagedOffersForOrigin,
  openHolidaysLocalDb,
  stageRawOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import { epochDayFromIso } from '../src/holidays/priceHistory';
import {
  extractTuiOffersFromHtml,
  mapTuiOffer,
  TUI_SSR_PATHS,
  TuiSsrProvider,
} from '../src/holidays/providers/tuiSsrProvider';
import { selectStratifiedSnapshot, toWireOffer } from '../src/holidays/scoring';
import { validateOfferWire } from '../src/holidays/urlSanitizer';
import {
  TG_CHARTER_DIRECT,
  TG_EXOTIC,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/holidays/signals';
import type { HolidayScoredOffer } from '../src/holidays/types';

test('Wakacje slice matrix matches exact 255 POST allocation including 17 round-trip slices', () => {
  const matrix = buildWakacjeSliceMatrix('2026-12-09');
  assert.equal(HOLIDAY_AIRPORTS.length, 17);
  assert.equal(AIRPORT_BY_CODE.get('RDO')?.wakacjeDepartureId, 11688);
  assert.equal(AIRPORT_BY_CODE.get('WAW')?.wakacjeDepartureId, 10119);
  assert.equal(AIRPORT_BY_CODE.get('POZ')?.wakacjeDepartureId, 2632);
  assert.equal(matrix.length, 255);
  assert.equal(TUI_SSR_PATHS.length, 50);

  const roundTripSlices = matrix.filter((slice) => slice.isRoundTrip);
  assert.equal(roundTripSlices.length, 17);
  assert.equal(new Set(roundTripSlices.map((slice) => slice.originIata)).size, 17);

  for (const slice of matrix) {
    assert.ok(slice.pageNumber >= 1 && slice.pageNumber <= WAKACJE_MAX_PAGE_NUMBER);
    const body = JSON.parse(buildWakacjeRequestBody(slice)) as Array<{
      params: {
        limit: number;
        searchType: string;
        query: {
          attribute: string[];
          pricePerPerson: boolean;
          totalPrice: boolean;
          sort: number;
          type: number[];
        };
      };
    }>;
    assert.equal(body[0].params.limit, WAKACJE_PAGE_LIMIT);
    assert.equal(body[0].params.searchType, 'wczasy');
    assert.equal(body[0].params.query.pricePerPerson, true);
    assert.equal(body[0].params.query.totalPrice, false);
    assert.deepEqual(body[0].params.query.type, [1]);
    assert.deepEqual(body[0].params.query.attribute, slice.isRoundTrip ? ['R'] : []);
  }
  for (const slice of roundTripSlices) {
    assert.equal(slice.label, 'round-trip');
    assert.equal(slice.sort, 13);
    assert.equal(slice.order, 1);
  }
});

test('mapWakacjeOffer maps round-trip offers with TG_ROUND_TRIP, normalized region, and 1-segment URL', () => {
  const baseRoundTrip = {
    id: 193125,
    hotelId: 193125,
    name: 'Cesarskie Miasta',
    urlName: 'cesarskie-miasta',
    tourOperatorName: 'Rainbow',
    tourOpCode: 'RAIN',
    price: 3499,
    durationNights: 7,
    departureDate: '2027-03-15',
    departureType: 1,
    departurePlaceCode: 'POZ',
    service: 2,
    serviceDesc: 'Dwa posiłki',
    category: 4,
    place: {
      country: { name: 'Maroko', urlName: 'maroko' },
      region: { name: 'Wyc. objazdowe', urlName: '' },
    },
    photos: { '570,428': ['/no-index/wycieczki-objazdowe/cesarskie-miasta-193125-570-428.jpg'] },
  };

  const fromOfferType = mapWakacjeOffer(
    { ...baseRoundTrip, offerType: 'objazdowe' },
    'POZ',
    '2026-12-09',
  );
  assert.ok(fromOfferType);
  assert.equal((fromOfferType.tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal(fromOfferType.region, 'Wycieczka objazdowa');
  assert.equal(
    fromOfferType.offerUrl,
    'https://www.wakacje.pl/oferty/maroko/cesarskie-miasta-193125.html',
  );
  assert.equal(
    fromOfferType.imageUrl,
    'https://i.wakacje.pl/no-index/wycieczki-objazdowe/cesarskie-miasta-193125-570-428.jpg',
  );

  const fromObjType = mapWakacjeOffer(
    {
      ...baseRoundTrip,
      objType: 'R',
      place: { country: { name: 'Maroko', urlName: 'maroko' } },
    },
    'POZ',
    '2026-12-09',
  );
  assert.ok(fromObjType);
  assert.equal((fromObjType.tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal(fromObjType.region, 'Wycieczka objazdowa');

  const fromBaseSliceRegion = mapWakacjeOffer(baseRoundTrip, 'POZ', '2026-12-09', false);
  assert.ok(fromBaseSliceRegion);
  assert.equal((fromBaseSliceRegion.tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal(fromBaseSliceRegion.region, 'Wycieczka objazdowa');

  const fromSliceFlag = mapWakacjeOffer(baseRoundTrip, 'POZ', '2026-12-09', true);
  assert.ok(fromSliceFlag);
  assert.equal((fromSliceFlag.tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal(fromSliceFlag.region, 'Wycieczka objazdowa');

  const wire = toWireOffer({
    ...fromSliceFlag,
    offerKey: 'k-rt',
    routeMonthKey: 'rm-rt',
    firstSeenAt: 1,
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 64,
  });
  assert.equal(wire.tg, TG_ROUND_TRIP);
  assert.equal(validateOfferWire(wire), null);
});

test('WakacjeProvider tags round-trip slice offers with TG_ROUND_TRIP when raw offer omits objType', async () => {
  const emitted: Array<{ tagsMask: number; region: string; offerUrl: string }> = [];
  const provider = new WakacjeProvider({ delayMs: 0, throttleBackoffMs: 0 });
  const sampleRawRoundTrip = {
    id: 193125,
    hotelId: 193125,
    name: 'Cesarskie Miasta',
    urlName: 'cesarskie-miasta',
    tourOperatorName: 'Rainbow',
    tourOpCode: 'RAIN',
    price: 3499,
    durationNights: 7,
    departureDate: '2027-03-15',
    departureType: 1,
    departurePlaceCode: 'WAW',
    service: 2,
    serviceDesc: 'Dwa posiłki',
    category: 4,
    place: {
      country: { name: 'Maroko', urlName: 'maroko' },
      region: { name: 'Wyc. objazdowe', urlName: '' },
    },
    photos: { '570,428': ['/no-index/wycieczki-objazdowe/cesarskie-miasta-193125-570-428.jpg'] },
  };
  let calls = 0;
  const res = await provider.fetchOffers({
    todayIso: '2026-12-09',
    fetchImpl: async (_url, init) => {
      calls++;
      const parsed = JSON.parse(String(init?.body ?? '[]')) as Array<{
        params: { query: { attribute: string[]; departure: number[] } };
      }>;
      const isWawRoundTrip =
        parsed[0]?.params.query.attribute[0] === 'R' &&
        parsed[0]?.params.query.departure[0] === 10119;
      const offers = isWawRoundTrip ? [sampleRawRoundTrip] : [];
      return new Response(JSON.stringify({ success: true, data: { offers } }), { status: 200 });
    },
    onOfferBatch: (batch) => {
      emitted.push(...batch);
    },
    sleepMs: async () => {},
  });
  assert.equal(calls, 255);
  assert.equal(res.wafBlocked, false);
  assert.equal(emitted.length, 1);
  assert.equal((emitted[0].tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal(emitted[0].region, 'Wycieczka objazdowa');
  assert.equal(
    emitted[0].offerUrl,
    'https://www.wakacje.pl/oferty/maroko/cesarskie-miasta-193125.html',
  );
});

test('mapWakacjeOffer enforces all_inclusive guard on TG_ULTRA_OR_24H_ALL_INCLUSIVE and trims RDO', () => {
  const hbPlus = mapWakacjeOffer(
    {
      id: 5001,
      hotelId: 901,
      name: 'Hotel Test HB',
      urlName: 'hotel-test-hb',
      tourOperatorName: 'Itaka',
      tourOpCode: 'ITAK',
      price: 1500,
      durationNights: 7,
      departureDate: '2027-02-10',
      departureType: 1,
      departurePlaceCode: 'RDO\r\n',
      service: 2,
      serviceDesc: 'HB Plus',
      category: 4,
      place: {
        country: { name: 'Egipt', urlName: 'egipt' },
        region: { name: 'Hurghada', urlName: 'hurghada' },
      },
      photos: { '570,428': ['/no-index/hotel/test-570-428.jpg'] },
    },
    'RDO',
    '2026-12-09',
  );
  assert.ok(hbPlus);
  assert.equal(hbPlus.originIata, 'RDO');
  assert.equal(hbPlus.boardGroup, 'hb');
  assert.equal((hbPlus.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, false);

  const ultraAllInc = mapWakacjeOffer(
    {
      id: 5002,
      hotelId: 902,
      name: 'Hotel Ultra',
      urlName: 'hotel-ultra',
      tourOperatorName: 'Anex Poland',
      tourOpCode: 'ANEX',
      price: 2100,
      durationNights: 7,
      departureDate: '2027-02-10',
      departureType: 1,
      departurePlaceCode: 'WAW',
      service: 1,
      serviceDesc: 'All Inclusive 24h',
      category: 5,
      place: {
        country: { name: 'Dominikana', urlName: 'dominikana' },
        region: { name: 'Punta Cana', urlName: 'punta-cana' },
      },
      photos: { '570,428': ['/no-index/hotel/ultra-570-428.jpg'] },
    },
    'WAW',
    '2026-12-09',
  );
  assert.ok(ultraAllInc);
  assert.equal(ultraAllInc.boardGroup, 'all_inclusive');
  assert.equal((ultraAllInc.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, true);
  assert.equal((ultraAllInc.tagsMask & TG_EXOTIC) !== 0, true);
});

test('mapTuiOffer rejects self-drive, prefers departureFlight IATA, supports live object and string breadcrumbs', () => {
  const selfDrive = mapTuiOffer(
    {
      offerCode: 'WAWSSH202701121505L07SSH12021',
      hotelCode: 'SSH12021',
      hotelName: 'Hotel Self Drive',
      offerUrl: '/wypoczynek/egipt/sharm/hotel-ssh12021/OfferCodeWS/WAWSSH202701121505L07SSH12021',
      discountPerPersonPrice: '1831',
      duration: 7,
      departureDate: '12.01.2027',
      departureFlight: null,
      breadcrumbs: [
        { label: 'Egipt', url: '/wypoczynek/egipt' },
        { label: 'Sharm el Sheikh', url: '/wypoczynek/egipt/sharm-el-sheikh' },
      ],
      boardCode: 'GT06-HB',
      boardType: 'Dwa posiłki',
      imageUrl: 'https://r.dcs.redcdn.pl/http/o2/TUI/hotels/SSH12021/w2324/25233117.jpg',
    },
    '2026-12-09',
  );
  assert.equal(selfDrive, null);

  const canary = mapTuiOffer(
    {
      offerCode: 'XXXTFS202701121505L07TFS12021',
      hotelCode: 'TFS12021',
      hotelName: 'Hotel Canary',
      offerUrl: '/wypoczynek/wyspy-kanaryjskie/teneryfa/hotel-tfs12021/OfferCodeWS/XXXTFS202701121505L07TFS12021',
      discountPerPersonPrice: '2499',
      originalPerPersonPrice: '2499',
      duration: 7,
      departureDate: '12.01.2027',
      departureFlight: { segments: [{ departureAirportCode: 'KTW', arrivalAirportCode: 'TFS' }] },
      tags: ['CHARTER_FLIGHT'],
      breadcrumbs: [
        { label: 'Wyspy Kanaryjskie', url: '/wypoczynek/wyspy-kanaryjskie' },
        { label: 'Teneryfa', url: '/wypoczynek/wyspy-kanaryjskie/teneryfa' },
      ],
      boardCode: 'GT06-AI',
      boardType: 'All Inclusive',
      hotelStandard: 4,
      imageUrl: 'https://r.dcs.redcdn.pl/http/o2/TUI/hotels/TFS12021/w2324/111.jpg',
    },
    '2026-12-09',
  );
  assert.ok(canary);
  assert.equal(canary.originIata, 'KTW');
  assert.equal(canary.country, 'Hiszpania');
  assert.equal(canary.region, 'Teneryfa');
  assert.equal(canary.regionCluster, 'teneryfa');
  assert.equal(canary.boardGroup, 'all_inclusive');
  assert.equal((canary.tagsMask & TG_CHARTER_DIRECT) !== 0, true);

  const legacyStringBreadcrumbs = mapTuiOffer(
    {
      offerCode: 'WAWHRG202701121505L07HRG12021',
      hotelCode: 'HRG12021',
      hotelName: 'Hotel String Crumb',
      offerUrl: '/wypoczynek/egipt/hurghada/hotel-hrg12021/OfferCodeWS/WAWHRG202701121505L07HRG12021',
      discountPerPersonPrice: '1999',
      duration: 7,
      departureDate: '12.01.2027',
      departureFlight: { segments: [{ departureAirportCode: 'WAW', arrivalAirportCode: 'HRG' }] },
      breadcrumbs: ['Egipt', 'Hurghada'],
      boardCode: 'GT06-AI',
      boardType: 'All Inclusive',
      hotelStandard: 4,
      imageUrl: 'https://r.dcs.redcdn.pl/http/o2/TUI/hotels/HRG12021/w2324/222.jpg',
    },
    '2026-12-09',
  );
  assert.ok(legacyStringBreadcrumbs);
  assert.equal(legacyStringBreadcrumbs.country, 'Egipt');
  assert.equal(legacyStringBreadcrumbs.region, 'Hurghada');
  assert.equal(legacyStringBreadcrumbs.regionCluster, 'hurghada');

  const nextData = Buffer.from(
    JSON.stringify({ props: { pageProps: { initialOffersData: [{ offers: [{ hotelName: 'Decoded' }] }] } } }),
    'utf8',
  ).toString('base64');
  const html = `<html><script id="__NEXT_DATA__" type="application/json">${nextData}</script></html>`;
  const extracted = extractTuiOffersFromHtml(html);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].hotelName, 'Decoded');
});

test('TuiSsrProvider isolates one malformed offer without dropping valid offers on the same page', async () => {
  const malformedOffer = {
    offerCode: 'BAD001',
    hotelName: 'Broken Offer',
    departureDate: 12345,
    duration: 7,
    discountPerPersonPrice: '1999',
    departureFlight: { segments: [{ departureAirportCode: 'WAW' }] },
  };
  const validOffer = {
    offerCode: 'KTWHRG202701151200L07HRG55555',
    hotelCode: 'HRG55555',
    hotelName: 'Hotel Healthy',
    offerUrl: '/wypoczynek/egipt/hurghada/hotel-healthy-hrg55555/OfferCodeWS/KTWHRG202701151200L07HRG55555',
    discountPerPersonPrice: '2199',
    duration: 7,
    departureDate: '15.01.2027',
    departureFlight: { segments: [{ departureAirportCode: 'KTW', arrivalAirportCode: 'HRG' }] },
    breadcrumbs: [
      { label: 'Egipt', url: '/wypoczynek/egipt' },
      { label: 'Hurghada', url: '/wypoczynek/egipt/hurghada' },
    ],
    boardCode: 'GT06-AI',
    boardType: 'All Inclusive',
    hotelStandard: 5,
    imageUrl: 'https://r.dcs.redcdn.pl/http/o2/TUI/hotels/HRG55555/w2324/333.jpg',
  };
  const nextData = Buffer.from(
    JSON.stringify({
      props: { pageProps: { initialOffersData: [{ offers: [malformedOffer, validOffer] }] } },
    }),
    'utf8',
  ).toString('base64');
  const html = `<html><script id="__NEXT_DATA__" type="application/json">${nextData}</script></html>`;
  let emittedCount = 0;
  let calls = 0;
  const provider = new TuiSsrProvider();
  const res = await provider.fetchOffers({
    todayIso: '2026-12-09',
    fetchImpl: async () => {
      calls++;
      if (calls === 1) return new Response(html, { status: 200 });
      return new Response('<html></html>', { status: 200 });
    },
    onOfferBatch: (batch) => {
      emittedCount += batch.length;
    },
    sleepMs: async () => {},
  });
  assert.equal(res.wafBlocked, false);
  assert.equal(res.errors.length, 0);
  assert.equal(emittedCount, 1);
});

test('Wakacje shared product ID 1222407 across WAW, KTW, and multiple dates survives staging without collisions', () => {
  const baseRaw = {
    id: 1222407,
    hotelId: 8888,
    name: 'Hotel Shared Product',
    urlName: 'hotel-shared-product',
    tourOperatorName: 'Itaka',
    tourOpCode: 'ITAK',
    durationNights: 7,
    departureType: 1,
    service: 1,
    serviceDesc: 'All Inclusive',
    category: 4,
    place: {
      country: { name: 'Malta', urlName: 'malta' },
      region: { name: 'Wyspa Malta', urlName: 'wyspa-malta' },
      city: { name: 'Bugibba', urlName: 'bugibba' },
    },
    photos: { '570,428': ['/no-index/hotel/shared-570-428.jpg'] },
  };
  const wawFeb = mapWakacjeOffer(
    { ...baseRaw, departurePlaceCode: 'WAW', departureDate: '2027-02-28', price: 644 },
    'WAW',
    '2026-12-09',
  );
  const wawMar = mapWakacjeOffer(
    { ...baseRaw, departurePlaceCode: 'WAW', departureDate: '2027-03-07', price: 710 },
    'WAW',
    '2026-12-09',
  );
  const ktwFeb = mapWakacjeOffer(
    { ...baseRaw, departurePlaceCode: 'KTW', departureDate: '2027-02-26', price: 755 },
    'KTW',
    '2026-12-09',
  );
  assert.ok(wawFeb && wawMar && ktwFeb);
  assert.equal(wawFeb.sourceOfferId, '1222407-WAW-20270228-7-1');
  assert.equal(wawMar.sourceOfferId, '1222407-WAW-20270307-7-1');
  assert.equal(ktwFeb.sourceOfferId, '1222407-KTW-20270226-7-1');
  assert.equal(
    wawFeb.offerUrl,
    'https://www.wakacje.pl/oferty/malta/wyspa-malta/bugibba/hotel-shared-product-1222407.html',
  );
  assert.equal(wawFeb.offerUrl, ktwFeb.offerUrl);

  const wire = toWireOffer({
    ...wawFeb,
    offerKey: 'k',
    routeMonthKey: 'rm',
    firstSeenAt: 1,
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: 'all_inclusive',
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 70,
  });
  assert.equal(wire.id, 'wk:1222407-WAW-20270228-7-1');
  assert.ok(wire.id.length <= 96);
  assert.equal(validateOfferWire(wire), null);

  const db = openHolidaysLocalDb(':memory:');
  try {
    stageRawOfferBatch(db.sqlite, [wawFeb, wawMar]);
    stageRawOfferBatch(db.sqlite, [ktwFeb]);
    const wawStaged = loadStagedOffersForOrigin(db.sqlite, 'WAW');
    const ktwStaged = loadStagedOffersForOrigin(db.sqlite, 'KTW');
    assert.equal(wawStaged.length, 2);
    assert.equal(ktwStaged.length, 1);
    assert.equal(ktwStaged[0].pricePln, 755);
  } finally {
    db.close();
  }
});

test('Thin-snapshot guard counts wakacje origin slice errors and guards >=50% drops', () => {
  const errCounts = countWakacjeErrorsByOrigin([
    'WAW/w1-s1: HTTP 502',
    'WAW/w2-s1: timeout',
    'KTW/exotic-h1: HTTP 500',
    '/all-inclusive: HTTP 500',
  ]);
  assert.equal(errCounts.get('WAW'), 2);
  assert.equal(errCounts.get('KTW'), 1);
  assert.equal(errCounts.size, 2);

  assert.ok(shouldSkipThinOriginCommit(1, 200, 200));
  assert.ok(shouldSkipThinOriginCommit(0, 100, 49));
  assert.equal(shouldSkipThinOriginCommit(0, 100, 50), null);
  assert.equal(shouldSkipThinOriginCommit(0, 19, 5), null);
});

test('WakacjeProvider stops immediately on WAF 403 or x-is-bot != 0', async () => {
  let calls = 0;
  let wafCalled = false;
  const provider = new WakacjeProvider({ delayMs: 0, throttleBackoffMs: 0 });
  const res = await provider.fetchOffers({
    todayIso: '2026-12-09',
    fetchImpl: async () => {
      calls++;
      return new Response('blocked', { status: 403, headers: { 'x-is-bot': '1' } });
    },
    onOfferBatch: () => {},
    onWafBlock: () => {
      wafCalled = true;
    },
    sleepMs: async () => {},
  });
  assert.equal(calls, 1);
  assert.equal(res.wafBlocked, true);
  assert.equal(wafCalled, true);
  assert.deepEqual(res.completedOrigins, []);
});

test('WakacjeProvider backs off once on pure 403 throttle and tracks completedOrigins', async () => {
  const slept: number[] = [];
  let calls = 0;
  const provider = new WakacjeProvider({ delayMs: 0, throttleBackoffMs: 1234 });
  const res = await provider.fetchOffers({
    todayIso: '2026-12-09',
    fetchImpl: async () => {
      calls++;
      if (calls === 24) {
        return new Response('throttled', { status: 403 });
      }
      if (calls === 25) {
        return new Response('still throttled', { status: 403 });
      }
      return new Response(JSON.stringify({ success: true, data: { offers: [] } }), { status: 200 });
    },
    onOfferBatch: () => {},
    sleepMs: async (ms) => {
      slept.push(ms);
    },
  });
  assert.equal(calls, 25);
  assert.deepEqual(slept, [1234]);
  assert.equal(res.wafBlocked, true);
  assert.deepEqual(res.completedOrigins, ['WAW']);
});

test('WakacjeProvider recovers after single polite backoff on transient 403 throttle', async () => {
  const slept: number[] = [];
  let calls = 0;
  const provider = new WakacjeProvider({ delayMs: 0, throttleBackoffMs: 500 });
  const res = await provider.fetchOffers({
    todayIso: '2026-12-09',
    fetchImpl: async () => {
      calls++;
      if (calls === 5) {
        return new Response('throttled', { status: 403 });
      }
      return new Response(JSON.stringify({ success: true, data: { offers: [] } }), { status: 200 });
    },
    onOfferBatch: () => {},
    sleepMs: async (ms) => {
      slept.push(ms);
    },
  });
  assert.equal(calls, 256);
  assert.deepEqual(slept, [500]);
  assert.equal(res.wafBlocked, false);
  assert.equal(res.completedOrigins?.length, 17);
});

test('computeWakacjeDelayMs stays in 2200..2600ms range and supports 0ms in tests', () => {
  assert.equal(DEFAULT_REQUEST_DELAY_MS, 2200);
  assert.equal(DEFAULT_REQUEST_JITTER_MS, 400);
  assert.equal(computeWakacjeDelayMs(0, 0, 400), 0);
  for (let i = 0; i < 30; i++) {
    const ms = computeWakacjeDelayMs(i, DEFAULT_REQUEST_DELAY_MS, DEFAULT_REQUEST_JITTER_MS);
    assert.ok(ms >= 2200 && ms <= 2600);
  }
});

test('holidaysJob partial commit commits completed origins and gates ALL+META on >= 6 Tier-1', () => {
  const fiveTier1 = ['WAW', 'KTW', 'GDN', 'KRK', 'WRO'];
  const fiveAirports = selectAirportsForCommit(true, fiveTier1);
  assert.equal(fiveAirports.length, 5);
  assert.equal(shouldCommitAllAndMeta(true, fiveAirports), false);

  const sixTier1 = ['WAW', 'KTW', 'GDN', 'KRK', 'WRO', 'POZ', 'BER'];
  const sevenAirports = selectAirportsForCommit(true, sixTier1);
  assert.equal(sevenAirports.length, 7);
  assert.equal(shouldCommitAllAndMeta(true, sevenAirports), true);
  assert.equal(selectAirportsForCommit(false, []).length, 17);
  assert.equal(shouldCommitAllAndMeta(false, []), true);
});

test('Stratified T1 selection guarantees >= 3 offers in every nights bucket (1-5, 6-8, 9-15, >=16)', () => {
  const offers: HolidayScoredOffer[] = [];
  const buckets = [3, 7, 12, 18];
  for (let b = 0; b < buckets.length; b++) {
    for (let i = 0; i < 40; i++) {
      const id = `${b}-${i}`;
      offers.push({
        sourceHost: 'wakacje.pl',
        sourceOfferId: id,
        hotelKey: `h-${id}`,
        hotelName: `Hotel ${id}`,
        country: 'Egipt',
        region: 'Hurghada',
        city: 'Hurghada',
        tourOperator: 'Itaka',
        operatorCode: 'ITAK',
        stars: 4,
        rating5: 4.3,
        reviewsCount: 100,
        originIata: 'WAW',
        departureDate: '2027-02-01',
        nights: buckets[b],
        boardGroup: 'all_inclusive',
        boardDesc: 'All Inclusive',
        pricePln: 2000 + b * 200 + i,
        operatorRefPln: null,
        imageUrl: 'https://i.wakacje.pl/no-index/hotel/a-570-428.jpg',
        offerUrl: 'https://www.wakacje.pl/oferty/egipt/hurghada/hotel-1.html',
        tagsMask: 0,
        flagsMask: 0,
        giataCode: null,
        regionCluster: 'Hurghada',
        offerKey: `k-${id}`,
        routeMonthKey: `rm-${id}`,
        firstSeenAt: 1,
        discountPercent: null,
        previousPricePln: null,
        discountSource: null,
        cornerBadge: 'all_inclusive',
        operatorCount: 1,
        maxOperatorPricePln: null,
        score: buckets[b] === 7 ? 90 - i * 0.1 : 40 - i * 0.1,
      });
    }
  }
  const selected = selectStratifiedSnapshot(offers, 100, 't1', '2026-12-09');
  assert.ok(selected.filter((o) => o.nights >= 1 && o.nights <= 5).length >= 3);
  assert.ok(selected.filter((o) => o.nights >= 6 && o.nights <= 8).length >= 3);
  assert.ok(selected.filter((o) => o.nights >= 9 && o.nights <= 15).length >= 3);
  assert.ok(selected.filter((o) => o.nights >= 16).length >= 3);
});

test('mapWakacjeOffer and mapTuiOffer preserve 2-decimal rating5 precision without inflating 9.9/10 to 5.0', () => {
  const baseWakacje = {
    id: 7001,
    hotelId: 901,
    name: 'Hotel Precision',
    urlName: 'hotel-precision',
    tourOperatorName: 'Itaka',
    tourOpCode: 'ITAK',
    price: 3500,
    durationNights: 7,
    departureDate: '2027-04-10',
    departureType: 1,
    departurePlaceCode: 'WAW',
    service: 1,
    serviceDesc: 'All Inclusive',
    category: 5,
    ratingReservationCount: 250,
    place: {
      country: { name: 'Turcja', urlName: 'turcja' },
      region: { name: 'Riwiera Turecka', urlName: 'riwiera-turecka' },
    },
    photos: { '570,428': ['/no-index/hotel/precision-570-428.jpg'] },
  };
  const rating99 = mapWakacjeOffer({ ...baseWakacje, ratingValue: 9.9 }, 'WAW', '2026-12-09');
  const rating95 = mapWakacjeOffer({ ...baseWakacje, ratingValue: 9.5 }, 'WAW', '2026-12-09');
  const rating92 = mapWakacjeOffer({ ...baseWakacje, ratingValue: 9.2 }, 'WAW', '2026-12-09');
  const rating100 = mapWakacjeOffer({ ...baseWakacje, ratingValue: 10 }, 'WAW', '2026-12-09');
  assert.equal(rating99?.rating5, 4.95);
  assert.equal(rating95?.rating5, 4.75);
  assert.equal(rating92?.rating5, 4.6);
  assert.equal(rating100?.rating5, 5);

  const tuiPrecise = mapTuiOffer(
    {
      offerCode: 'WAWAYT202704101200L07AYT99999',
      hotelCode: 'AYT99999',
      hotelName: 'Hotel TUI Precision',
      offerUrl: '/wypoczynek/turcja/riwiera-turecka/hotel-tui-precision-ayt99999/OfferCodeWS/WAWAYT202704101200L07AYT99999',
      discountPerPersonPrice: '3600',
      duration: 7,
      departureDate: '10.04.2027',
      departureFlight: { segments: [{ departureAirportCode: 'WAW', arrivalAirportCode: 'AYT' }] },
      breadcrumbs: [
        { label: 'Turcja', url: '/wypoczynek/turcja' },
        { label: 'Riwiera Turecka', url: '/wypoczynek/turcja/riwiera-turecka' },
      ],
      boardCode: 'GT06-AI',
      boardType: 'All Inclusive',
      hotelStandard: 5,
      tripAdvisorRating: 4.75,
      tripAdvisorReviewsNo: 420,
      imageUrl: 'https://r.dcs.redcdn.pl/http/o2/TUI/hotels/AYT99999/w2324/111.jpg',
    },
    '2026-12-09',
  );
  assert.equal(tuiPrecise?.rating5, 4.75);
  assert.equal(tuiPrecise?.reviewsCount, 420);
});

test('B3: runHolidaysJob does not invoke TuiSsrProvider (zero requests to tui.pl)', async () => {
  const requestedUrls: string[] = [];
  const result = await runHolidaysJob({
    baseUrl: 'https://api.panperyskop.app',
    token: 'test-token',
    dbPath: ':memory:',
    todayIso: '2026-12-09',
    nowMs: Date.parse('2026-12-09T04:00:00Z'),
    dryRun: true,
    skipImageHead: true,
    snitchEnv: {},
    fetchImpl: async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      requestedUrls.push(url);
      return new Response('blocked', { status: 403, headers: { 'x-is-bot': '1' } });
    },
  });
  assert.equal(result.wafBlocked, true);
  assert.ok(requestedUrls.some((u) => u.includes('wakacje.pl')));
  assert.equal(requestedUrls.some((u) => u.includes('tui.pl')), false);
});

test('B14: probeImageHead differentiates 200/404/5xx/timeout TTLs and processOrigin verifies images before history', async () => {
  assert.deepEqual(classifyImageProbeStatus(200), { ok: true, ttlMs: IMAGE_CACHE_TTL_MS });
  assert.deepEqual(classifyImageProbeStatus(404), { ok: false, ttlMs: IMAGE_CACHE_PERMANENT_FAIL_TTL_MS });
  assert.deepEqual(classifyImageProbeStatus(410), { ok: false, ttlMs: IMAGE_CACHE_PERMANENT_FAIL_TTL_MS });
  assert.deepEqual(classifyImageProbeStatus(503), { ok: false, ttlMs: IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS });

  const timeoutProbe = await probeImageHead('https://i.wakacje.pl/slow.jpg', async () => {
    throw new Error('AbortError: timeout');
  });
  assert.deepEqual(timeoutProbe, { ok: false, ttlMs: IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS });

  const db = openHolidaysLocalDb(':memory:');
  try {
    const goodRaw = mapWakacjeOffer(
      {
        id: 8001,
        hotelId: 801,
        name: 'Hotel Good Image',
        urlName: 'hotel-good-image',
        tourOperatorName: 'Itaka',
        tourOpCode: 'ITAK',
        price: 2200,
        durationNights: 7,
        departureDate: '2027-03-10',
        departureType: 1,
        departurePlaceCode: 'POZ',
        service: 1,
        serviceDesc: 'All Inclusive',
        category: 4,
        place: {
          country: { name: 'Egipt', urlName: 'egipt' },
          region: { name: 'Hurghada', urlName: 'hurghada' },
        },
        photos: { '570,428': ['/no-index/hotel/good-570-428.jpg'] },
      },
      'POZ',
      '2026-12-09',
    )!;
    const brokenRaw = mapWakacjeOffer(
      {
        id: 8002,
        hotelId: 802,
        name: 'Hotel Broken Image',
        urlName: 'hotel-broken-image',
        tourOperatorName: 'Itaka',
        tourOpCode: 'ITAK',
        price: 1999,
        durationNights: 7,
        departureDate: '2027-03-10',
        departureType: 1,
        departurePlaceCode: 'POZ',
        service: 1,
        serviceDesc: 'All Inclusive',
        category: 4,
        place: {
          country: { name: 'Egipt', urlName: 'egipt' },
          region: { name: 'Hurghada', urlName: 'hurghada' },
        },
        photos: { '570,428': ['/no-index/hotel/broken-570-428.jpg'] },
      },
      'POZ',
      '2026-12-09',
    )!;
    stageRawOfferBatch(db.sqlite, [goodRaw, brokenRaw]);

    const pozAirport = AIRPORT_BY_CODE.get('POZ')!;
    const out = await processOrigin(
      db,
      pozAirport,
      epochDayFromIso('2026-12-09'),
      0,
      0,
      {
        baseUrl: 'https://api.panperyskop.app',
        token: 'test-token',
        dbPath: ':memory:',
        todayIso: '2026-12-09',
        nowMs: Date.parse('2026-12-09T04:00:00Z'),
        dryRun: true,
        skipImageHead: false,
        snitchEnv: {},
        fetchImpl: async (input) => {
          const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
          if (url.includes('good-570-428.jpg')) return new Response(null, { status: 200 });
          return new Response(null, { status: 404 });
        },
      },
    );
    assert.equal(out.selected.length, 1);
    assert.equal(out.selected[0].hotelName, 'Hotel Good Image');

    const histRows = db.sqlite
      .prepare('SELECT offer_key FROM local_offer_keys')
      .all() as Array<{ offer_key: string }>;
    assert.equal(histRows.length, 1);
    assert.ok(histRows[0].offer_key.includes(goodRaw.hotelKey));

    const baselineRows = db.sqlite
      .prepare('SELECT route_month_key FROM hotel_route_baseline')
      .all() as Array<{ route_month_key: string }>;
    assert.equal(baselineRows.length, 1);
    assert.ok(baselineRows[0].route_month_key.includes(goodRaw.hotelKey));
  } finally {
    db.close();
  }
});

test('B15: shouldSkipAllCommit and uploadAllAndCommitManifest abort on missing Tier-1 or >30% ALL drop', async () => {
  const allTier1 = new Set(['WAW', 'KTW', 'GDN', 'KRK', 'WRO', 'POZ']);
  const missingPoz = new Set(['WAW', 'KTW', 'GDN', 'KRK', 'WRO']);

  assert.ok(
    shouldSkipAllCommit({
      committedOrigins: missingPoz,
      previousAllOfferCount: 1000,
      nextAllOfferCount: 1000,
    }),
  );
  assert.ok(
    shouldSkipAllCommit({
      committedOrigins: allTier1,
      previousAllOfferCount: 1000,
      nextAllOfferCount: 699,
    }),
  );
  assert.equal(
    shouldSkipAllCommit({
      committedOrigins: allTier1,
      previousAllOfferCount: 1000,
      nextAllOfferCount: 700,
    }),
    null,
  );
  assert.equal(
    shouldSkipAllCommit({
      committedOrigins: allTier1,
      previousAllOfferCount: 0,
      nextAllOfferCount: 10,
    }),
    null,
  );

  let workerPosts = 0;
  const candidate: HolidayScoredOffer = {
    sourceHost: 'wakacje.pl',
    sourceOfferId: '1',
    hotelKey: 'h-1',
    hotelName: 'Hotel Guard',
    country: 'Egipt',
    region: 'Hurghada',
    city: 'Hurghada',
    tourOperator: 'Itaka',
    operatorCode: 'ITAK',
    stars: 4,
    rating5: 4.5,
    reviewsCount: 100,
    originIata: 'WAW',
    departureDate: '2027-02-01',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2100,
    operatorRefPln: null,
    imageUrl: 'https://i.wakacje.pl/no-index/hotel/a-570-428.jpg',
    offerUrl: 'https://www.wakacje.pl/oferty/egipt/hurghada/hotel-1.html',
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'Hurghada',
    offerKey: 'k-1',
    routeMonthKey: 'rm-1',
    firstSeenAt: 1,
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 80,
  };
  const uploads: Array<{ originCode: string; generation: string; offerCount: number; chunkCount: number; rawBytes: number }> = [];
  const aborted = await uploadAllAndCommitManifest(
    [candidate],
    uploads,
    missingPoz,
    1000,
    {
      baseUrl: 'https://api.panperyskop.app',
      token: 'test-token',
      dbPath: ':memory:',
      todayIso: '2026-12-09',
      nowMs: Date.parse('2026-12-09T04:00:00Z'),
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      fetchImpl: async () => {
        workerPosts += 1;
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
    },
  );
  assert.equal(aborted.committed, false);
  assert.ok(aborted.skippedReason?.includes('POZ'));
  assert.equal(workerPosts, 0);
  assert.equal(uploads.length, 0);
});
