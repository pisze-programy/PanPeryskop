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
  selectAirportsForCommit,
  shouldCommitAllAndMeta,
} from '../src/seed/executors/vps/holidaysJob';
import {
  extractTuiOffersFromHtml,
  mapTuiOffer,
  TUI_SSR_PATHS,
} from '../src/holidays/providers/tuiSsrProvider';
import { selectStratifiedSnapshot } from '../src/holidays/scoring';
import { TG_CHARTER_DIRECT, TG_EXOTIC, TG_ULTRA_OR_24H_ALL_INCLUSIVE } from '../src/holidays/signals';
import type { HolidayScoredOffer } from '../src/holidays/types';

test('Wakacje slice matrix matches exact 238 POST allocation and verified 17 departure IDs', () => {
  const matrix = buildWakacjeSliceMatrix('2026-12-09');
  assert.equal(HOLIDAY_AIRPORTS.length, 17);
  assert.equal(AIRPORT_BY_CODE.get('RDO')?.wakacjeDepartureId, 11688);
  assert.equal(AIRPORT_BY_CODE.get('WAW')?.wakacjeDepartureId, 10119);
  assert.equal(AIRPORT_BY_CODE.get('POZ')?.wakacjeDepartureId, 2632);
  assert.equal(matrix.length, 238);
  assert.equal(TUI_SSR_PATHS.length, 50);

  for (const slice of matrix) {
    assert.ok(slice.pageNumber >= 1 && slice.pageNumber <= WAKACJE_MAX_PAGE_NUMBER);
    const body = JSON.parse(buildWakacjeRequestBody(slice)) as Array<{
      params: { limit: number; query: { pricePerPerson: boolean; totalPrice: boolean; type: number[] } };
    }>;
    assert.equal(body[0].params.limit, WAKACJE_PAGE_LIMIT);
    assert.equal(body[0].params.query.pricePerPerson, true);
    assert.equal(body[0].params.query.totalPrice, false);
    assert.deepEqual(body[0].params.query.type, [1]);
  }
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

test('mapTuiOffer rejects self-drive, prefers departureFlight IATA, normalizes Wyspy Kanaryjskie', () => {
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
      breadcrumbs: ['Egipt', 'Sharm el Sheikh'],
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
      breadcrumbs: ['Wyspy Kanaryjskie', 'Teneryfa'],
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
  assert.equal(canary.boardGroup, 'all_inclusive');
  assert.equal((canary.tagsMask & TG_CHARTER_DIRECT) !== 0, true);

  const nextData = Buffer.from(
    JSON.stringify({ props: { pageProps: { initialOffersData: [{ offers: [{ hotelName: 'Decoded' }] }] } } }),
    'utf8',
  ).toString('base64');
  const html = `<html><script id="__NEXT_DATA__" type="application/json">${nextData}</script></html>`;
  const extracted = extractTuiOffersFromHtml(html);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].hotelName, 'Decoded');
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
      if (calls === 23) {
        return new Response('throttled', { status: 403 });
      }
      if (calls === 24) {
        return new Response('still throttled', { status: 403 });
      }
      return new Response(JSON.stringify({ success: true, data: { offers: [] } }), { status: 200 });
    },
    onOfferBatch: () => {},
    sleepMs: async (ms) => {
      slept.push(ms);
    },
  });
  assert.equal(calls, 24);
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
  assert.equal(calls, 239);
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
