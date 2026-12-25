import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  buildRainbowDeepLinkUrl,
  isAllowedHolidayImageUrl,
  isAllowedHolidayOfferUrl,
  isBlockedHolidayUrl,
} from '../src/config/holidayProviders';
import { dedupStage1ExactSource } from '../src/holidays/dedup';
import {
  buildDreamtoursDeepLinkUrl,
  buildDreamtoursSearchUrl,
  buildDreamtoursSliceMatrix,
  DREAMTOURS_MAX_PAGE,
  DREAMTOURS_PAGE_LIMIT,
  DREAMTOURS_POLISH_OPERATOR_CODES,
  DREAMTOURS_TO_QUERY_VALUE,
  DreamtoursProvider,
  mapDreamtoursOffer,
  type DreamtoursRawOffer,
} from '../src/holidays/providers/dreamtoursProvider';
import {
  buildFlySearchUrl,
  buildFlySliceMatrix,
  FLY_DEFAULT_RATING_SCALE,
  FLY_DEPARTURE_LOCATION_BY_IATA,
  FlyProvider,
  mapFlyOffer,
  parseFlyRating5,
  type FlyRawApiOffer,
} from '../src/holidays/providers/flyProvider';
import {
  buildAirportDateWindows,
  buildTwelveMonthRanges,
  DEFAULT_PROVIDER_PACE_MS,
  fetchJsonWithWafGuard,
  normalizeBoardGroup,
  paceRequest,
  PLAN_B_HUB_IATAS,
} from '../src/holidays/providers/providerUtils';
import {
  buildRainbowBlocksPayload,
  buildRainbowOffer,
  buildRainbowSearchPayload,
  buildRainbowSliceMatrix,
  extractRainbowHotelMeta,
  RAINBOW_AIRPORTS,
  RAINBOW_BLOCKS_ENDPOINT,
  RAINBOW_SEARCH_ENDPOINT,
  RAINBOW_SEARCH_LIMIT,
  RainbowProvider,
  type RainbowBloczek,
  type RainbowSearchItem,
} from '../src/holidays/providers/rainbowProvider';
import { decodeV2OfferUrl, encodeV2OfferToken } from '../src/holidays/v2';
import { mapWakacjeOffer } from '../src/holidays/providers/wakacjeProvider';
import {
  buildWakacjeTuiRequestBody,
  buildWakacjeTuiSliceMatrix,
  WAKACJE_TUI_AIRPORTS,
  WAKACJE_TUI_TOUR_ID,
  WakacjeTuiProvider,
} from '../src/holidays/providers/wakacjeTuiProvider';
import { toWireOffer } from '../src/holidays/scoring';
import {
  TG_BEACHFRONT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_FIRST_MINUTE,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/holidays/signals';
import type { HolidayRawOffer, HolidayScoredOffer } from '../src/holidays/types';
import { validateOfferWire } from '../src/holidays/urlSanitizer';

function toValidatedWireError(raw: HolidayRawOffer): string | null {
  const scored: HolidayScoredOffer = {
    ...raw,
    offerKey: `${raw.sourceHost}:${raw.sourceOfferId}`,
    routeMonthKey: `${raw.originIata}:${raw.country}:${raw.departureDate.slice(0, 7)}`,
    firstSeenAt: 1_700_000_000_000,
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 72,
  };
  return validateOfferWire(toWireOffer(scored));
}

function makeFlyRaw(overrides: Partial<FlyRawApiOffer> = {}): FlyRawApiOffer {
  const token =
    'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w-UpPPko1sBeIcz-6bwcHaIOyMQCDampRNpfsqBFRPUFQwsLaw2QZIlQZQQVjUAmABcjAdAQ8AFQgXAFgGVgJcDUC9BlOD3gFSAF69Hkt4YQBbnhsg6vjSCQ0AUe3ftggCDWMtBKNk';
  return {
    id: token,
    objectId: 189516,
    name: 'The District Hotel',
    country: 'Malta',
    region: 'Wyspa Malta',
    city: "St. Julian's",
    departureCode: 'POZ',
    departureDate: '2027-07-05',
    returnDate: '2027-07-12',
    nights: 7,
    catering: 'breakfast_and_dinner',
    operator: 'TOPT',
    operatorName: 'Top Touristik',
    price: 2499,
    beforeDiscountPrice: 2999,
    categoryRating: 30,
    rating: 8.4,
    reviewsCount: 142,
    thumbnailUrl:
      'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA14/67f4ece6a28a210e4cc7cef03e3de8f783a62ff1ba225dd2835841ce3f822e87.webp@webp',
    publicUrl: `/wycieczka/malta,wyspa-malta,st-julians/the-district/${token}/?operator=TOPT&adults=2`,
    ...overrides,
  };
}

function makeDreamtoursRaw(overrides: Partial<DreamtoursRawOffer> = {}): DreamtoursRawOffer {
  return {
    id: 'dt-offer-1',
    provider: 'merlinx',
    providerOfferId: 'm-991',
    durationDays: 7,
    tourOperator: 'Top Touristik',
    tourOperatorCode: 'TOPT',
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
      imageUrl:
        'https://cdn.dreamtours.pl/img/hotels/merlinx/189516/the-district-hotel-malta-basen.webp',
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
      boardType: 'AI',
      boardDescription: 'All Inclusive',
    },
    price: {
      totalPricePln: 5200,
      isAvailable: true,
    },
    ...overrides,
  };
}

function makeRainbowSearchItem(overrides: Partial<RainbowSearchItem> = {}): RainbowSearchItem {
  return {
    Id: '1335_13400:259404:10948477',
    KluczGrupy: '1335_EMA',
    Cena: 5890,
    CenaBezPromocji: 6790,
    LiczbaDni: 8,
    KategoriaWycieczki: 'wypoczynek',
    Promocje: ['lato-2027-znizka-dla-osoby-doroslej'],
    TerminWyjazdu: '2027-07-10T00:00:00Z',
    UnikalnyKluczOferty: 'TOKEN_HILTON_1335',
    PodzialNaPokoje: {
      Klienci: [{ TypWyzywieniaId: 51 }],
    },
    ...overrides,
  };
}

function makeRainbowBloczek(overrides: Partial<RainbowBloczek> = {}): RainbowBloczek {
  return {
    Klucz: '1335_13400:259404:10948477',
    HotelWCId: 10948477,
    UnikalnyKluczOferty: 'TOKEN_HILTON_1335',
    BazoweInformacje: {
      HotelId: 1335,
      KluczProduktHotel: '1335_13400',
      LiczbaDni: 8,
      LiczbaNocy: 7,
      TypWycieczki: 'wypoczynek',
      Panstwa: ['Egipt'],
      Regiony: ['Marsa Alam'],
      GwiazdkiHotelu: 5,
      NazwaHoteluWWW: 'Hilton Nubian',
      OfertaNazwa: 'Hilton Nubian',
      OfertaUrl: '/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=TOKEN_HILTON_1335',
      OfertaUrlNoParams: '/marsa-alam-wczasy/hilton-nubian',
    },
    Zdjecia: [
      'https://grafiki.r.pl/hotel/1335/hilton-nubian-165637.jpg?crop=4998%2C3332%2C1%2C0',
    ],
    Ocena: { Ocena: 5.4, IloscOcen: 329 },
    Wyzywienia: [
      { Nazwa: 'Bez wyżywienia', Url: 'bez-wyzywienia', UslugiId: [5] },
      { Nazwa: 'All inclusive', Url: 'all-inclusive', UslugiId: [51] },
    ],
    Fiszki: [{ Nazwa: 'Przedsprzedaż LATO 2027' }],
    AtrybutyCharakterystyka: ['rodzinny', 'przy-plazy'],
    ...overrides,
  };
}

test('providerUtils generates 12-month ranges, Plan B 10-day hub splits, board enums, pacing, and WAF guard', async () => {
  const ranges = buildTwelveMonthRanges('2026-12-31');
  assert.equal(ranges.length, 12);
  assert.equal(ranges[0].fromIso, '2027-01-01');
  assert.equal(ranges[0].toIso, '2027-01-31');
  assert.equal(ranges[1].toIso, '2027-02-28');
  assert.equal(ranges[11].fromIso, '2027-12-01');
  assert.equal(ranges[11].toIso, '2027-12-31');

  const leapRanges = buildTwelveMonthRanges('2027-12-31');
  assert.equal(leapRanges[1].toIso, '2028-02-29');

  assert.equal(PLAN_B_HUB_IATAS.size, 8);
  const wawPlanB = buildAirportDateWindows('WAW', '2026-12-31', 'plan_b');
  assert.equal(wawPlanB.length, 22);
  const wawJul = wawPlanB.filter((w) => w.yearMonth === '2027-07');
  assert.deepEqual(
    wawJul.map((w) => [w.fromIso, w.toIso, w.label]),
    [
      ['2027-07-01', '2027-07-10', '2027-07_d1_10'],
      ['2027-07-11', '2027-07-20', '2027-07_d11_20'],
      ['2027-07-21', '2027-07-31', '2027-07_d21_31'],
    ],
  );
  const wawJun = wawPlanB.filter((w) => w.yearMonth === '2027-06');
  assert.equal(wawJun[2].toIso, '2027-06-30');

  const rzePlanB = buildAirportDateWindows('RZE', '2026-12-31', 'plan_b');
  assert.equal(rzePlanB.length, 12);
  const wawPlanA = buildAirportDateWindows('WAW', '2026-12-31', 'plan_a');
  assert.equal(wawPlanA.length, 12);

  const midMonthRanges = buildTwelveMonthRanges('2027-07-15');
  assert.equal(midMonthRanges.length, 12);
  assert.equal(midMonthRanges[0].fromIso, '2027-07-16');
  assert.equal(midMonthRanges[0].toIso, '2027-07-31');
  assert.equal(midMonthRanges[1].fromIso, '2027-08-01');

  const midJulHubPlanB = buildAirportDateWindows('WAW', '2027-07-15', 'plan_b').filter(
    (w) => w.yearMonth === '2027-07',
  );
  assert.deepEqual(
    midJulHubPlanB.map((w) => [w.fromIso, w.toIso, w.label]),
    [
      ['2027-07-16', '2027-07-20', '2027-07_d11_20'],
      ['2027-07-21', '2027-07-31', '2027-07_d21_31'],
    ],
  );

  const lateJulHubPlanB = buildAirportDateWindows('WAW', '2027-07-25', 'plan_b').filter(
    (w) => w.yearMonth === '2027-07',
  );
  assert.deepEqual(
    lateJulHubPlanB.map((w) => [w.fromIso, w.toIso, w.label]),
    [['2027-07-26', '2027-07-31', '2027-07_d21_31']],
  );

  assert.equal(normalizeBoardGroup('all_inclusive'), 'all_inclusive');
  assert.equal(normalizeBoardGroup('all_inclusive_24h'), 'all_inclusive');
  assert.equal(normalizeBoardGroup('all_inclusive_ultra'), 'all_inclusive');
  assert.equal(normalizeBoardGroup('UAI'), 'all_inclusive');
  assert.equal(normalizeBoardGroup('breakfast_and_dinner'), 'hb');
  assert.equal(normalizeBoardGroup('hb'), 'hb');
  assert.equal(normalizeBoardGroup('breakfast'), 'bb');
  assert.equal(normalizeBoardGroup('bb'), 'bb');
  assert.equal(normalizeBoardGroup('full_board'), 'fb');
  assert.equal(normalizeBoardGroup('fb'), 'fb');
  assert.equal(normalizeBoardGroup('without'), 'ro');
  assert.equal(normalizeBoardGroup('room_only'), 'ro');
  assert.equal(normalizeBoardGroup('ro'), 'ro');
  assert.equal(normalizeBoardGroup('according_to_program'), 'prog');

  const slept: number[] = [];
  await paceRequest({
    todayIso: '2026-12-31',
    onOfferBatch: () => {},
    sleepMs: async (ms) => {
      slept.push(ms);
    },
  });
  assert.deepEqual(slept, [DEFAULT_PROVIDER_PACE_MS]);
  assert.ok(DEFAULT_PROVIDER_PACE_MS >= 1_200);

  const wafEvents: Array<[string, number, string | null]> = [];
  const seenHeaders: string[] = [];
  for (const status of [403, 429, 202]) {
    const res = await fetchJsonWithWafGuard('fly.pl', 'https://fly.pl/api/test', {
      todayIso: '2026-12-31',
      onOfferBatch: () => {},
      onWafBlock: (host, code, bot) => wafEvents.push([host, code, bot]),
      fetchImpl: async (_url, init) => {
        const hdrs = new Headers(init?.headers);
        seenHeaders.push(hdrs.get('accept-encoding') ?? '');
        return new Response('blocked', { status, headers: { 'x-is-bot': '1' } });
      },
    });
    assert.equal(res.wafBlocked, true);
    assert.equal(res.ok, false);
  }
  assert.equal(wafEvents.length, 3);
  assert.ok(seenHeaders.every((h) => h.includes('gzip')));
});

test('FlyProvider schedules Plan B 284 vs Plan A 204 slices, paginates fully, sanitizes URLs, and normalizes boards', async () => {
  const planBSlices = buildFlySliceMatrix('2026-12-31', 'plan_b');
  const planASlices = buildFlySliceMatrix('2026-12-31', 'plan_a');
  assert.equal(planBSlices.length, 284);
  assert.equal(planASlices.length, 204);
  assert.equal(FLY_DEPARTURE_LOCATION_BY_IATA.WMI, 'Warszawa - Modlin');
  assert.equal(FLY_DEPARTURE_LOCATION_BY_IATA.RDO, 'Warszawa - Radom');
  assert.equal(FLY_DEPARTURE_LOCATION_BY_IATA.SZY, 'Olsztyn - Mazury');

  const sampleUrl = buildFlySearchUrl(planBSlices[0], 2, 1000);
  const parsedSample = new URL(sampleUrl);
  assert.equal(parsedSample.searchParams.get('pager[group]'), 'objects');
  assert.equal(parsedSample.searchParams.get('pager[size]'), '1000');
  assert.equal(parsedSample.searchParams.get('pager[page]'), '2');

  const mappedHb = mapFlyOffer(makeFlyRaw(), 'POZ', '2026-12-31');
  assert.ok(mappedHb);
  assert.equal(mappedHb.boardGroup, 'hb');
  assert.equal(mappedHb.stars, 3);
  assert.equal(mappedHb.rating5, 4.2);
  assert.equal(mappedHb.operatorRefPln, 2999);
  assert.equal(mappedHb.offerUrl.includes('?'), false);
  assert.equal(isAllowedHolidayOfferUrl(mappedHb.offerUrl, 'fly.pl'), true);
  assert.equal(isAllowedHolidayImageUrl(mappedHb.imageUrl), true);
  assert.equal(toValidatedWireError(mappedHb), null);

  const mappedRo = mapFlyOffer(makeFlyRaw({ catering: 'without', categoryRating: 50 }), 'POZ', '2026-12-31');
  assert.ok(mappedRo);
  assert.equal(mappedRo.boardGroup, 'ro');
  assert.equal(mappedRo.stars, 5);

  const mappedUai = mapFlyOffer(
    makeFlyRaw({ catering: 'all_inclusive_24h', country: 'Dominikana' }),
    'POZ',
    '2026-12-31',
  );
  assert.ok(mappedUai);
  assert.equal(mappedUai.boardGroup, 'all_inclusive');
  assert.equal((mappedUai.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE) !== 0, true);
  assert.equal((mappedUai.tagsMask & TG_EXOTIC) !== 0, true);

  assert.equal(
    mapFlyOffer(
      makeFlyRaw({
        publicUrl:
          'https://fbsmaster.fly.pl/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA',
      }),
      'POZ',
      '2026-12-31',
    ),
    null,
  );
  assert.equal(
    mapFlyOffer(
      makeFlyRaw({
        publicUrl: '/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA',
      }),
      'POZ',
      '2026-12-31',
    ),
    null,
  );
  assert.equal(
    mapFlyOffer(
      makeFlyRaw({ thumbnailUrl: 'https://fbsmaster.fly.pl/img/bad.jpg' }),
      'POZ',
      '2026-12-31',
    ),
    null,
  );

  const batches: HolidayRawOffer[][] = [];
  const requestedPages: number[] = [];
  const provider = new FlyProvider({
    planMode: 'plan_a',
    origins: ['POZ'],
    pageSize: 2,
    paceMs: 0,
  });
  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => batches.push(batch),
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      const min = parsed.searchParams.get('startDate[min]');
      const page = Number(parsed.searchParams.get('pager[page]'));
      if (min !== '2027-07-01') {
        return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
      }
      requestedPages.push(page);
      if (page === 1) {
        return new Response(
          JSON.stringify({
            data: {
              count: 3,
              offers: [
                makeFlyRaw({ id: 'fly-p1-a', objectId: 101 }),
                makeFlyRaw({
                  id: 'fly-p1-bad',
                  objectId: 102,
                  publicUrl: 'https://fbsmaster.fly.pl/tester/4/offer/VITX/2/0/badtoken1234567890',
                }),
              ],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify({
          data: {
            count: 3,
            offers: [makeFlyRaw({ id: 'fly-p2-c', objectId: 103, catering: 'without' })],
          },
        }),
        { status: 200 },
      );
    },
  });
  assert.deepEqual(requestedPages, [1, 2]);
  assert.equal(res.wafBlocked, false);
  assert.equal(res.offersEmitted, 2);
  assert.equal(batches.length, 2);
  assert.deepEqual(res.completedOrigins, ['POZ']);
});

test('RainbowProvider queries 13x12 wyszukaj slices and deduplicates bloczki hydration across months', async () => {
  const fullMatrix = buildRainbowSliceMatrix('2026-12-31');
  assert.equal(RAINBOW_AIRPORTS.length, 13);
  assert.equal(fullMatrix.length, 156);
  assert.equal(RAINBOW_AIRPORTS.includes('RDO'), false);
  assert.equal(RAINBOW_AIRPORTS.includes('BER'), false);

  const searchPayload = buildRainbowSearchPayload(fullMatrix[0]);
  assert.equal(searchPayload.Limit, RAINBOW_SEARCH_LIMIT);
  assert.equal(searchPayload.Strona, 1);
  assert.deepEqual(searchPayload.DatyUrodzenia, ['1990-01-01', '1990-01-01']);
  assert.equal(searchPayload.LiczbaPokoi, 1);
  assert.deepEqual(searchPayload.Atrybuty, {
    TypTransportu: ['AIR', 'dreamliner'],
    Miasta: ['WAW'],
    TerminWyjazdu: ['2027-01-01', '2027-01-31'],
  });

  const sampleItemA = makeRainbowSearchItem({ UnikalnyKluczOferty: 'TOK_A' });
  const sampleItemB = makeRainbowSearchItem({ UnikalnyKluczOferty: 'TOK_B' });
  const blocksPayload = buildRainbowBlocksPayload([sampleItemA, sampleItemB]);
  assert.deepEqual(blocksPayload.Parametry, [sampleItemA, sampleItemB]);
  assert.equal(blocksPayload.CzyCenaZaOsobe, false);

  const emitted: HolidayRawOffer[] = [];
  const hydratedBatches: string[][] = [];
  const provider = new RainbowProvider({ origins: ['WAW'], paceMs: 0, blockBatchSize: 250 });

  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (url, init) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (target === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        const month = attrs.TerminWyjazdu[0].slice(0, 7);
        if (month === '2027-06') {
          return new Response(
            JSON.stringify({
              Count: 1,
              CzyCenaZaOsobe: false,
              Wynik: [
                makeRainbowSearchItem({
                  TerminWyjazdu: '2027-06-15T00:00:00Z',
                  Cena: 5400,
                  CenaBezPromocji: 6200,
                  UnikalnyKluczOferty: 'TOKEN_JUN',
                }),
              ],
            }),
            { status: 200 },
          );
        }
        if (month === '2027-07') {
          return new Response(
            JSON.stringify({
              Count: 2,
              CzyCenaZaOsobe: false,
              Wynik: [
                makeRainbowSearchItem({
                  TerminWyjazdu: '2027-07-10T00:00:00Z',
                  Cena: 5890,
                  CenaBezPromocji: 6790,
                  UnikalnyKluczOferty: 'TOKEN_JUL_SAME_HOTEL',
                }),
                makeRainbowSearchItem({
                  Id: '7777_9900:259999:10999999',
                  TerminWyjazdu: '2027-07-20T00:00:00Z',
                  Cena: 6000,
                  CenaBezPromocji: 0,
                  KategoriaWycieczki: 'objazdowe',
                  UnikalnyKluczOferty: 'TOKEN_ROUNDTRIP',
                  PodzialNaPokoje: { Klienci: [{ TypWyzywieniaId: 5 }] },
                }),
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ Count: 0, CzyCenaZaOsobe: false, Wynik: [] }), {
          status: 200,
        });
      }
      if (target === RAINBOW_BLOCKS_ENDPOINT) {
        const items = body.Parametry as Array<{ UnikalnyKluczOferty?: string }>;
        hydratedBatches.push(items.map((item) => item.UnikalnyKluczOferty ?? ''));
        return new Response(
          JSON.stringify([
            makeRainbowBloczek({ UnikalnyKluczOferty: 'TOKEN_JUN' }),
            makeRainbowBloczek({
              Klucz: '7777_9900:259999:10999999',
              UnikalnyKluczOferty: 'TOKEN_ROUNDTRIP',
              BazoweInformacje: {
                HotelId: 7777,
                KluczProduktHotel: '7777_9900',
                TypWycieczki: 'objazdowe',
                Panstwa: ['Grecja'],
                Regiony: ['Kreta'],
                GwiazdkiHotelu: 4,
                NazwaHoteluWWW: 'Klasyczna Kreta',
                OfertaUrlNoParams: '/grecja-objazd/klasyczna-kreta',
              },
              Zdjecia: ['https://static.r.pl/hotel/7777/main.jpg?crop=1,2'],
            }),
          ]),
          { status: 200 },
        );
      }
      return new Response('not found', { status: 404 });
    },
  });

  assert.equal(res.wafBlocked, false);
  assert.equal(hydratedBatches.length, 1);
  assert.equal(hydratedBatches[0].length, 2);
  assert.deepEqual(hydratedBatches[0], ['TOKEN_JUN', 'TOKEN_ROUNDTRIP']);
  assert.equal(emitted.length, 3);
  assert.deepEqual(res.completedOrigins, ['WAW']);

  const first = emitted[0];
  assert.equal(first.pricePln, 2700);
  assert.equal(first.operatorRefPln, 3100);
  assert.equal(first.nights, 7);
  assert.equal(first.rating5, 4.5);
  assert.equal(first.boardGroup, 'all_inclusive');
  assert.equal(first.offerUrl, 'https://r.pl/marsa-alam-wczasy/hilton-nubian');
  assert.equal(first.imageUrl, 'https://grafiki.r.pl/hotel/1335/hilton-nubian-165637.jpg');
  assert.equal((first.tagsMask & TG_FAMILY) !== 0, true);
  assert.equal((first.tagsMask & TG_BEACHFRONT) !== 0, true);
  assert.equal((first.tagsMask & TG_FIRST_MINUTE) !== 0, true);
  assert.equal(toValidatedWireError(first), null);

  const roundTrip = emitted.find((offer) => offer.hotelKey === '7777_9900');
  assert.ok(roundTrip);
  assert.equal(roundTrip.boardGroup, 'ro');
  assert.equal((roundTrip.tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal(toValidatedWireError(roundTrip), null);
});

test('RainbowProvider batches bloczki hydrations at configured batch size and reuses cached hotels', async () => {
  const batchSizes: number[] = [];
  const emitted: HolidayRawOffer[] = [];
  const provider = new RainbowProvider({ origins: ['POZ'], paceMs: 0, blockBatchSize: 2 });

  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (url, init) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (target === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        const month = attrs.TerminWyjazdu[0].slice(0, 7);
        if (month === '2027-06') {
          return new Response(
            JSON.stringify({
              Count: 3,
              CzyCenaZaOsobe: true,
              Wynik: [1, 2, 3].map((n) =>
                makeRainbowSearchItem({
                  Id: `10${n}_500:1:1`,
                  Cena: 2500 + n * 100,
                  TerminWyjazdu: '2027-06-10T00:00:00Z',
                  UnikalnyKluczOferty: `TOK_${n}`,
                }),
              ),
            }),
            { status: 200 },
          );
        }
        if (month === '2027-07') {
          return new Response(
            JSON.stringify({
              Count: 3,
              CzyCenaZaOsobe: true,
              Wynik: [1, 4, 5].map((n) =>
                makeRainbowSearchItem({
                  Id: `10${n}_500:2:2`,
                  Cena: 2700 + n * 100,
                  TerminWyjazdu: '2027-07-10T00:00:00Z',
                  UnikalnyKluczOferty: `TOK_${n}_JUL`,
                }),
              ),
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ Count: 0, CzyCenaZaOsobe: true, Wynik: [] }), {
          status: 200,
        });
      }
      if (target === RAINBOW_BLOCKS_ENDPOINT) {
        const items = body.Parametry as Array<{ UnikalnyKluczOferty?: string }>;
        batchSizes.push(items.length);
        const bloczki = items.map((item) => {
          const token = item.UnikalnyKluczOferty ?? '';
          const idNum = token.split('_')[1];
          return makeRainbowBloczek({
            Klucz: `10${idNum}_500:1:1`,
            UnikalnyKluczOferty: token,
            BazoweInformacje: {
              ...makeRainbowBloczek().BazoweInformacje,
              KluczProduktHotel: `10${idNum}_500`,
              NazwaHoteluWWW: `Hotel Rainbow ${idNum}`,
              OfertaUrlNoParams: `/egipt-wczasy/hotel-rainbow-${idNum}`,
            },
          });
        });
        return new Response(JSON.stringify(bloczki), { status: 200 });
      }
      return new Response('not found', { status: 404 });
    },
  });

  assert.equal(res.wafBlocked, false);
  assert.deepEqual(batchSizes, [2, 2, 1]);
  assert.equal(emitted.length, 6);
  assert.deepEqual(res.completedOrigins, ['POZ']);
});

test('RainbowProvider aborts cleanly on WAF block during bloczki hydration', async () => {
  const blocks: Array<{ host: string; status: number }> = [];
  const provider = new RainbowProvider({ origins: ['WAW'], paceMs: 0, blockBatchSize: 1 });

  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: () => {},
    onWafBlock: (host, status) => blocks.push({ host, status }),
    fetchImpl: async (url) => {
      if (String(url) === RAINBOW_SEARCH_ENDPOINT) {
        return new Response(
          JSON.stringify({ Count: 1, CzyCenaZaOsobe: true, Wynik: [makeRainbowSearchItem()] }),
          { status: 200 },
        );
      }
      return new Response('blocked', { status: 429 });
    },
  });

  assert.equal(res.wafBlocked, true);
  assert.deepEqual(blocks, [{ host: 'r.pl', status: 429 }]);
  assert.deepEqual(res.completedOrigins, []);
});

test('FlyProvider enforces default >= 1200ms pacing between sequential requests', async () => {
  const sleepCalls: number[] = [];
  const provider = new FlyProvider({ planMode: 'plan_a', origins: ['SZY'] });
  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async (ms) => {
      sleepCalls.push(ms);
    },
    onOfferBatch: () => {},
    fetchImpl: async () =>
      new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 }),
  });
  assert.equal(res.requestsSent, 12);
  assert.equal(sleepCalls.length, 11);
  assert.ok(sleepCalls.every((ms) => ms >= 1_200));
});

test('FlyProvider scales default maxPagesPerSlice for low-RSS pageSize 500 without truncating 3500 cap', async () => {
  const julyPages: number[] = [];
  const provider = new FlyProvider({ planMode: 'plan_a', origins: ['SZY'], pageSize: 500, paceMs: 0 });
  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: () => {},
    fetchImpl: async (url) => {
      const parsed = new URL(String(url));
      const min = parsed.searchParams.get('startDate[min]');
      const page = Number(parsed.searchParams.get('pager[page]'));
      if (min !== '2027-07-01') {
        return new Response(JSON.stringify({ data: { count: 0, offers: [] } }), { status: 200 });
      }
      julyPages.push(page);
      const batch = Array.from({ length: 500 }, (_, i) =>
        makeFlyRaw({ id: `p${page}-${i}`, objectId: page * 1_000 + i }),
      );
      return new Response(JSON.stringify({ data: { count: 3_500, offers: batch } }), { status: 200 });
    },
  });
  assert.deepEqual(julyPages, [1, 2, 3, 4, 5, 6, 7]);
  assert.equal(res.offersEmitted, 3_500);
  assert.deepEqual(res.completedOrigins, ['SZY']);
});

test('RainbowProvider binds hydrated bloczek back to queued key when KluczProduktHotel and Klucz are absent', async () => {
  const emitted: HolidayRawOffer[] = [];
  const provider = new RainbowProvider({ origins: ['WAW'], paceMs: 0 });
  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (url, init) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (target === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        const month = attrs.TerminWyjazdu[0].slice(0, 7);
        if (month !== '2027-06' && month !== '2027-07') {
          return new Response(JSON.stringify({ Count: 0, CzyCenaZaOsobe: true, Wynik: [] }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            Count: 1,
            CzyCenaZaOsobe: true,
            Wynik: [
              makeRainbowSearchItem({
                Id: '1335_13400:259404:10948477',
                TerminWyjazdu: `${month}-10T00:00:00Z`,
                UnikalnyKluczOferty: `TOK_FALLBACK_${month}`,
              }),
            ],
          }),
          { status: 200 },
        );
      }
      const items = body.Parametry as Array<{ UnikalnyKluczOferty?: string }>;
      const bloczekWithoutKeys = makeRainbowBloczek({
        Klucz: undefined,
        UnikalnyKluczOferty: items[0]?.UnikalnyKluczOferty,
        BazoweInformacje: {
          ...makeRainbowBloczek().BazoweInformacje,
          KluczProduktHotel: undefined,
          HotelId: 1335,
        },
      });
      return new Response(JSON.stringify([bloczekWithoutKeys]), { status: 200 });
    },
  });
  assert.equal(res.wafBlocked, false);
  assert.equal(emitted.length, 2);
  assert.ok(emitted.every((offer) => offer.hotelKey === '1335_13400'));
  assert.deepEqual(res.completedOrigins, ['WAW']);
});

test('DreamtoursProvider sends 27 PL TO codes, caps page at 2, extracts mappedGiataId, and supports dest slicing', async () => {
  assert.equal(DREAMTOURS_POLISH_OPERATOR_CODES.length, 27);
  const slices = buildDreamtoursSliceMatrix('2026-12-31', {
    origins: ['WAW', 'RZE'],
    destCountries: ['Turcja', 'Grecja'],
  });
  assert.equal(slices.filter((s) => s.originIata === 'WAW').length, 24);
  assert.equal(slices.filter((s) => s.originIata === 'RZE').length, 12);

  const url = new URL(buildDreamtoursSearchUrl(slices[0], 99));
  assert.equal(url.searchParams.get('TO'), DREAMTOURS_TO_QUERY_VALUE);
  assert.equal(url.searchParams.get('departureAirports'), 'WAW');
  assert.equal(url.searchParams.get('limit'), String(DREAMTOURS_PAGE_LIMIT));
  assert.equal(url.searchParams.get('page'), String(DREAMTOURS_MAX_PAGE));
  assert.equal(url.searchParams.get('stream'), 'false');
  assert.equal(url.searchParams.get('dest'), 'Turcja');

  const mapped = mapDreamtoursOffer(makeDreamtoursRaw(), 'WAW', '2026-12-31');
  assert.ok(mapped);
  assert.equal(mapped.giataCode, '648529');
  assert.equal(mapped.pricePln, 2600);
  assert.equal(mapped.nights, 7);
  assert.equal(mapped.boardGroup, 'all_inclusive');
  assert.equal(mapped.rating5, 4.2);
  assert.equal(mapped.reviewsCount, 179);
  assert.equal((mapped.tagsMask & TG_BEACHFRONT) !== 0, true);
  assert.equal((mapped.tagsMask & TG_FAMILY) !== 0, true);
  assert.equal(
    mapped.offerUrl,
    'https://dreamtours.pl/malta,st-julian-s,st-julians,the-district,648529',
  );
  assert.equal(toValidatedWireError(mapped), null);

  const mappedMerlinx = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        id: 'merlinx:33',
        name: 'Sunrise Holidays Resort',
        country: 'Egipt',
        region: 'Hurghada',
        mappedGiataId: null,
        mappedMerlinxId: null,
        seoSlug: 'egipt,hurghada,sunrise-holidays-resort',
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.ok(mappedMerlinx);
  assert.equal(mappedMerlinx.giataCode, null);
  assert.equal(mappedMerlinx.merlinxId, '33');
  assert.equal(
    mappedMerlinx.offerUrl,
    'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m',
  );
  assert.equal(toValidatedWireError(mappedMerlinx), null);

  const mappedCanonical = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        canonicalSlug: '/egipt,sharm-el-sheikh,white-hills-resort,1342658',
      },
    }),
    'RZE',
    '2026-12-31',
  );
  assert.equal(
    mappedCanonical?.offerUrl,
    'https://dreamtours.pl/egipt,sharm-el-sheikh,white-hills-resort,1342658',
  );

  const mappedLegacyCanonicalIgnored = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        canonicalSlug: '/wakacje/egipt,sharm-el-sheikh/185342',
        mappedGiataId: '185342',
        seoSlug: 'egipt,sharm-el-sheikh,rixos-sharm-el-sheikh',
      },
    }),
    'RZE',
    '2026-12-31',
  );
  assert.equal(
    mappedLegacyCanonicalIgnored?.offerUrl,
    'https://dreamtours.pl/egipt,sharm-el-sheikh,rixos-sharm-el-sheikh,185342',
  );

  const mappedUnknownPrefix = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        id: 'urania:999',
        mappedGiataId: null,
        mappedMerlinxId: null,
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.equal(mappedUnknownPrefix, null);

  assert.equal(mapDreamtoursOffer(makeDreamtoursRaw({ isGerman: true }), 'WAW', '2026-12-31'), null);
  assert.equal(
    mapDreamtoursOffer(makeDreamtoursRaw({ isSuspicious: true }), 'WAW', '2026-12-31'),
    null,
  );

  const requestedPages: number[] = [];
  const emitted: HolidayRawOffer[] = [];
  const provider = new DreamtoursProvider({ origins: ['WAW'], paceMs: 0, maxPages: 5 });

  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (reqUrl) => {
      const parsed = new URL(String(reqUrl));
      assert.equal(parsed.searchParams.get('TO'), DREAMTOURS_TO_QUERY_VALUE);
      const dateF = parsed.searchParams.get('dateF');
      const page = Number(parsed.searchParams.get('page'));
      if (dateF !== '2027-07-01') {
        return new Response(JSON.stringify({ offers: [], hasMore: false }), { status: 200 });
      }
      requestedPages.push(page);
      return new Response(
        JSON.stringify({
          status: 'completed',
          hasMore: true,
          offers: [
            makeDreamtoursRaw({
              id: `p${page}-offer`,
              hotel: {
                ...makeDreamtoursRaw().hotel,
                mappedGiataId: page === 1 ? '648529' : '999001',
              },
            }),
          ],
        }),
        { status: 200 },
      );
    },
  });

  assert.deepEqual(requestedPages, [1, 2]);
  assert.equal(res.wafBlocked, false);
  assert.equal(emitted.length, 2);
  assert.deepEqual(
    emitted.map((o) => o.giataCode),
    ['648529', '999001'],
  );
  assert.deepEqual(res.completedOrigins, ['WAW']);
});

test('WakacjeTuiProvider queries 11 PL airports with tourId [740], caps pages at 2, and emits TUI offers', async () => {
  const matrix = buildWakacjeTuiSliceMatrix('2026-12-31');
  assert.equal(WAKACJE_TUI_AIRPORTS.length, 11);
  assert.equal(matrix.length, 11);
  assert.deepEqual(
    matrix.map((s) => s.originIata),
    ['WAW', 'KTW', 'GDN', 'KRK', 'WRO', 'POZ', 'RZE', 'LCJ', 'LUZ', 'BZG', 'SZZ'],
  );

  const reqBody = JSON.parse(buildWakacjeTuiRequestBody(matrix[0], 1)) as Array<{
    params: { limit: number; query: { tourId: number[]; departure: number[]; pageNumber: number } };
  }>;
  assert.equal(reqBody[0].params.limit, 100);
  assert.deepEqual(reqBody[0].params.query.tourId, [WAKACJE_TUI_TOUR_ID]);
  assert.deepEqual(reqBody[0].params.query.departure, [10119]);
  assert.equal(reqBody[0].params.query.pageNumber, 1);

  const makeWakacjeTuiOffer = (id: number) => ({
    id,
    hotelId: id,
    name: 'TUI Blue Resort',
    urlName: 'tui-blue-resort',
    tourOperatorName: 'TUI Poland',
    tourOpCode: 'TUI',
    price: 3899,
    durationNights: 7,
    departureDate: '2027-07-05',
    departureType: 1,
    departurePlaceCode: 'WAW',
    service: 1,
    serviceDesc: 'All Inclusive',
    category: 5,
    place: {
      country: { name: 'Egipt', urlName: 'egipt' },
      region: { name: 'Hurghada', urlName: 'hurghada' },
    },
    photos: { '570,428': ['/no-index/hotel/tui-blue-570-428.jpg'] },
  });

  const wawPages: number[] = [];
  const emitted: HolidayRawOffer[] = [];
  const provider = new WakacjeTuiProvider({ paceMs: 0 });

  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (_url, init) => {
      const parsed = JSON.parse(String(init?.body ?? '[]')) as Array<{
        params: { query: { tourId: number[]; departure: number[]; pageNumber: number } };
      }>;
      assert.deepEqual(parsed[0].params.query.tourId, [740]);
      const depId = parsed[0].params.query.departure[0];
      const page = parsed[0].params.query.pageNumber;
      if (depId !== 10119) {
        return new Response(JSON.stringify({ success: true, data: { count: 0, offers: [] } }), {
          status: 200,
        });
      }
      wawPages.push(page);
      if (page === 1) {
        const page1Offers = Array.from({ length: 100 }, (_, i) => makeWakacjeTuiOffer(10_000 + i));
        return new Response(JSON.stringify({ success: true, data: { count: 143, offers: page1Offers } }), {
          status: 200,
        });
      }
      return new Response(
        JSON.stringify({
          success: true,
          data: { count: 143, offers: [makeWakacjeTuiOffer(20_001)] },
        }),
        { status: 200 },
      );
    },
  });

  assert.deepEqual(wawPages, [1, 2]);
  assert.equal(res.requestsSent, 12);
  assert.equal(res.offersEmitted, 101);
  assert.equal(res.wafBlocked, false);
  assert.equal(res.completedOrigins?.length, 11);
  assert.equal(emitted[0].tourOperator, 'TUI');
  assert.equal(emitted[0].operatorCode, 'TUI');
  assert.equal(emitted[0].offerUrl, 'https://www.wakacje.pl/oferty/egipt/hurghada/tui-blue-resort-10000.html');
  assert.equal(toValidatedWireError(emitted[0]), null);
});

test('All Plan B providers abort cleanly on WAF blocks (403, 429, 202) and notify onWafBlock', async () => {
  const scenarios = [
    { provider: new FlyProvider({ origins: ['WAW', 'KTW'], paceMs: 0 }), status: 403, host: 'fly.pl' },
    { provider: new RainbowProvider({ origins: ['WAW', 'KTW'], paceMs: 0 }), status: 403, host: 'r.pl' },
    { provider: new DreamtoursProvider({ origins: ['WAW', 'KTW'], paceMs: 0 }), status: 202, host: 'dreamtours.pl' },
    { provider: new WakacjeTuiProvider({ origins: ['WAW', 'KTW'], paceMs: 0 }), status: 429, host: 'wakacje.pl' },
  ] as const;

  for (const scenario of scenarios) {
    const blocks: Array<{ host: string; status: number }> = [];
    const res = await scenario.provider.fetchOffers({
      todayIso: '2026-12-31',
      sleepMs: async () => {},
      onOfferBatch: () => {},
      onWafBlock: (host, status) => blocks.push({ host, status }),
      fetchImpl: async () => new Response('blocked', { status: scenario.status }),
    });
    assert.equal(res.wafBlocked, true, `${scenario.host} must report wafBlocked`);
    assert.equal(res.requestsSent, 1, `${scenario.host} must stop after first WAF block`);
    assert.deepEqual(blocks, [{ host: scenario.host, status: scenario.status }]);
    assert.deepEqual(res.completedOrigins, []);
  }
});

test('P2-4(a): RainbowProvider paginates using Count across Strona=1,2,... and respects maxPagesPerSlice cap', async () => {
  const requestedPages: number[] = [];
  const emitted: HolidayRawOffer[] = [];
  const provider = new RainbowProvider({
    origins: ['WAW'],
    paceMs: 0,
    searchLimit: 2,
    maxPagesPerSlice: 5,
    blockBatchSize: 10,
  });

  const res = await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (url, init) => {
      const target = String(url);
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (target === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        const month = attrs.TerminWyjazdu[0].slice(0, 7);
        const page = Number(body.Strona);
        if (month !== '2027-07') {
          return new Response(JSON.stringify({ Count: 0, CzyCenaZaOsobe: true, Wynik: [] }), {
            status: 200,
          });
        }
        requestedPages.push(page);
        const pageItems =
          page === 1
            ? [
                makeRainbowSearchItem({ Id: '201_1:1:1', UnikalnyKluczOferty: 'TOK_P1_A' }),
                makeRainbowSearchItem({ Id: '202_1:1:1', UnikalnyKluczOferty: 'TOK_P1_B' }),
              ]
            : page === 2
              ? [
                  makeRainbowSearchItem({ Id: '203_1:1:1', UnikalnyKluczOferty: 'TOK_P2_A' }),
                  makeRainbowSearchItem({ Id: '204_1:1:1', UnikalnyKluczOferty: 'TOK_P2_B' }),
                ]
              : [makeRainbowSearchItem({ Id: '205_1:1:1', UnikalnyKluczOferty: 'TOK_P3_A' })];
        return new Response(
          JSON.stringify({ Count: 5, CzyCenaZaOsobe: true, Wynik: pageItems }),
          { status: 200 },
        );
      }
      const items = body.Parametry as Array<{ Id?: string; UnikalnyKluczOferty?: string }>;
      const bloczki = items.map((item) => {
        const key = (item.Id ?? '').split(':')[0];
        return makeRainbowBloczek({
          Klucz: item.Id,
          UnikalnyKluczOferty: item.UnikalnyKluczOferty,
          BazoweInformacje: {
            ...makeRainbowBloczek().BazoweInformacje,
            KluczProduktHotel: key,
            NazwaHoteluWWW: `Hotel Page ${key}`,
            OfertaUrlNoParams: `/egipt-wczasy/hotel-${key.replace('_', '-')}`,
          },
        });
      });
      return new Response(JSON.stringify(bloczki), { status: 200 });
    },
  });

  assert.deepEqual(requestedPages, [1, 2, 3]);
  assert.equal(emitted.length, 5);
  assert.deepEqual(res.completedOrigins, ['WAW']);

  const cappedPages: number[] = [];
  const cappedProvider = new RainbowProvider({
    origins: ['POZ'],
    paceMs: 0,
    searchLimit: 1,
    maxPagesPerSlice: 2,
  });
  await cappedProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: () => {},
    fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (String(url) === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        if (attrs.TerminWyjazdu[0].slice(0, 7) !== '2027-07') {
          return new Response(JSON.stringify({ Count: 0, CzyCenaZaOsobe: true, Wynik: [] }), {
            status: 200,
          });
        }
        cappedPages.push(Number(body.Strona));
        return new Response(
          JSON.stringify({
            Count: 100,
            CzyCenaZaOsobe: true,
            Wynik: [makeRainbowSearchItem({ UnikalnyKluczOferty: `CAP_${body.Strona}` })],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify([makeRainbowBloczek()]), { status: 200 });
    },
  });
  assert.deepEqual(cappedPages, [1, 2]);
});

test('P2-4(b): RainbowProvider retries transient bloczki 5xx, avoids null-caching, and marks failedOrigins', async () => {
  let blockAttempts = 0;
  const recovered: HolidayRawOffer[] = [];
  const retryProvider = new RainbowProvider({
    origins: ['WAW'],
    paceMs: 0,
    blockBatchSize: 10,
    blockRetries: 2,
  });
  const retryRes = await retryProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => recovered.push(...batch),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (String(url) === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        const items = attrs.TerminWyjazdu[0].slice(0, 7) === '2027-07' ? [makeRainbowSearchItem()] : [];
        return new Response(JSON.stringify({ Count: items.length, CzyCenaZaOsobe: true, Wynik: items }), {
          status: 200,
        });
      }
      blockAttempts++;
      if (blockAttempts === 1) return new Response('gateway timeout', { status: 503 });
      return new Response(JSON.stringify([makeRainbowBloczek()]), { status: 200 });
    },
  });
  assert.equal(blockAttempts, 2);
  assert.equal(retryRes.errors.length, 0);
  assert.equal(recovered.length, 1);
  assert.deepEqual(retryRes.completedOrigins, ['WAW']);

  let persistentBlockCalls = 0;
  const secondOriginOffers: HolidayRawOffer[] = [];
  const resilientProvider = new RainbowProvider({
    origins: ['WAW', 'POZ'],
    paceMs: 0,
    blockBatchSize: 1,
    blockRetries: 1,
  });
  const failThenRecoverRes = await resilientProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => secondOriginOffers.push(...batch),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (String(url) === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string]; Miasta: string[] };
        const items =
          attrs.TerminWyjazdu[0].slice(0, 7) === '2027-07'
            ? [makeRainbowSearchItem({ UnikalnyKluczOferty: `TOK_${attrs.Miasta[0]}` })]
            : [];
        return new Response(JSON.stringify({ Count: items.length, CzyCenaZaOsobe: true, Wynik: items }), {
          status: 200,
        });
      }
      persistentBlockCalls++;
      if (persistentBlockCalls <= 2) {
        return new Response('upstream 503', { status: 503 });
      }
      return new Response(
        JSON.stringify([makeRainbowBloczek({ UnikalnyKluczOferty: 'TOK_POZ' })]),
        { status: 200 },
      );
    },
  });
  assert.equal(persistentBlockCalls, 3);
  assert.equal(failThenRecoverRes.errors.length, 1);
  assert.equal(failThenRecoverRes.completedOrigins?.includes('WAW'), false);
  assert.deepEqual(failThenRecoverRes.completedOrigins, ['POZ']);
  assert.ok(secondOriginOffers.some((offer) => offer.originIata === 'POZ' && offer.hotelKey === '1335_13400'));
});

test('P2-4(c): RainbowProvider separates AI and Ultra-AI board service IDs without Stage-1 collision', async () => {
  const emitted: HolidayRawOffer[] = [];
  const provider = new RainbowProvider({ origins: ['WAW'], paceMs: 0, blockBatchSize: 10 });
  await provider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: (batch) => emitted.push(...batch),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (String(url) === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        if (attrs.TerminWyjazdu[0].slice(0, 7) !== '2027-07') {
          return new Response(JSON.stringify({ Count: 0, CzyCenaZaOsobe: true, Wynik: [] }), {
            status: 200,
          });
        }
        return new Response(
          JSON.stringify({
            Count: 2,
            CzyCenaZaOsobe: true,
            Wynik: [
              makeRainbowSearchItem({
                Cena: 3100,
                UnikalnyKluczOferty: 'TOK_AI',
                PodzialNaPokoje: { Klienci: [{ TypWyzywieniaId: 51 }] },
              }),
              makeRainbowSearchItem({
                Cena: 3550,
                UnikalnyKluczOferty: 'TOK_UAI',
                PodzialNaPokoje: { Klienci: [{ TypWyzywieniaId: 52 }] },
              }),
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([
          makeRainbowBloczek({
            UnikalnyKluczOferty: 'TOK_AI',
            Wyzywienia: [
              { Nazwa: 'All Inclusive', Url: 'all-inclusive', UslugiId: [51] },
              { Nazwa: 'All Inclusive Ultra 24h', Url: 'all-inclusive-ultra', UslugiId: [52] },
            ],
          }),
        ]),
        { status: 200 },
      );
    },
  });

  assert.equal(emitted.length, 2);
  assert.notEqual(emitted[0].sourceOfferId, emitted[1].sourceOfferId);
  assert.ok(emitted[0].sourceOfferId.endsWith('-all_inclusive-51'));
  assert.ok(emitted[1].sourceOfferId.endsWith('-all_inclusive-52'));
  assert.equal(dedupStage1ExactSource(emitted).length, 2);
  assert.equal(emitted[0].tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE, 0);
  assert.notEqual(emitted[1].tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE, 0);
});

test('P2-5: buildRainbowDeepLinkUrl and buildDreamtoursDeepLinkUrl build valid trip deep links and reject blocked URLs', () => {
  const rplDeep = buildRainbowDeepLinkUrl(
    'https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=EXPIRED',
    {
      originIata: 'KTW',
      departureDate: '2027-06-11',
      nights: 7,
      boardGroup: 'all_inclusive',
    },
  );
  assert.equal(
    rplDeep,
    'https://r.pl/marsa-alam-wczasy/hilton-nubian?data=2027-06-11&dlugoscPobytu=8&iataWyjazdu=KTW&wyzywienie=all-inclusive&liczbaPokoi=1&czyCenaZaWszystkich=1&wiek=1990-01-01&wiek=1990-01-01',
  );
  assert.equal(isAllowedHolidayOfferUrl(rplDeep!, 'r.pl'), true);
  assert.equal(isBlockedHolidayUrl(rplDeep!), false);

  const rplFamilyDeep = buildRainbowDeepLinkUrl(
    'https://r.pl/marsa-alam-wczasy/hilton-nubian',
    {
      originIata: 'KTW',
      departureDate: '2027-06-11',
      nights: 7,
      boardGroup: 'hb',
      adults: 2,
      childBirthDates: ['2020-06-15'],
    },
  );
  assert.equal(
    rplFamilyDeep,
    'https://r.pl/marsa-alam-wczasy/hilton-nubian?data=2027-06-11&dlugoscPobytu=8&iataWyjazdu=KTW&wyzywienie=2-posilki&liczbaPokoi=1&czyCenaZaWszystkich=1&wiek=1990-01-01&wiek=1990-01-01&wiek=2020-06-15',
  );
  assert.equal(isAllowedHolidayOfferUrl(rplFamilyDeep!, 'r.pl'), true);

  assert.equal(
    buildRainbowDeepLinkUrl('https://r.pl/tester/hilton-nubian', {
      originIata: 'KTW',
      departureDate: '2027-06-11',
      nights: 7,
      boardGroup: 'all_inclusive',
    }),
    null,
  );

  const realBase64Token =
    'ApEGAooxA7jOAwEBA+/ZnwEBAgRsAREBAgEBAQEBAQABAgPO/REBAgP//REBAgECAQc=';

  const dtDeep = buildDreamtoursDeepLinkUrl(
    'https://dreamtours.pl/malta,st-julian-s,st-julians,the-district,648529',
    {
      originIata: 'WAW',
      departureDate: '2027-07-08',
      nights: 7,
      boardGroup: 'all_inclusive',
    },
  );
  assert.equal(
    dtDeep,
    'https://dreamtours.pl/malta,st-julian-s,st-julians,the-district,648529?dateF=2027-07-08&dateT=2027-07-15&durF=7&durT=7&dep=WAW&board=AI&adl=2&drawer=true',
  );
  assert.equal(isAllowedHolidayOfferUrl(dtDeep!, 'dreamtours.pl'), true);
  assert.equal(isBlockedHolidayUrl(dtDeep!), false);
  const dtDeepTok = encodeV2OfferToken({ sourceHost: 'dreamtours.pl', offerUrl: dtDeep! }, '');
  assert.ok(dtDeepTok);
  assert.equal(decodeV2OfferUrl('dreamtours.pl', '', dtDeepTok), dtDeep);

  const dtMerlinxDeep = buildDreamtoursDeepLinkUrl(
    'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m',
    {
      originIata: 'RZE',
      departureDate: '2027-01-24',
      nights: 7,
      boardGroup: 'hb',
    },
  );
  assert.equal(
    dtMerlinxDeep,
    'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m?dateF=2027-01-24&dateT=2027-01-31&durF=7&durT=7&dep=RZE&board=HB&adl=2&drawer=true',
  );
  assert.equal(isAllowedHolidayOfferUrl(dtMerlinxDeep!, 'dreamtours.pl'), true);

  assert.equal(
    buildDreamtoursDeepLinkUrl('https://dreamtours.pl/wakacje/malta,the-district/648529', {
      originIata: 'WAW',
      departureDate: '2027-07-08',
      nights: 7,
      boardGroup: 'all_inclusive',
    }),
    null,
  );
  assert.equal(
    buildDreamtoursDeepLinkUrl('https://dreamtours.pl/tester/648529', {
      originIata: 'WAW',
      departureDate: '2027-07-08',
      nights: 7,
      boardGroup: 'all_inclusive',
    }),
    null,
  );

  const meta = extractRainbowHotelMeta(makeRainbowBloczek())!;
  const shardRainbowOffer = buildRainbowOffer(
    {
      originIata: 'WAW',
      hotelKey: meta.hotelKey,
      token: realBase64Token,
      rawItem: makeRainbowSearchItem({ UnikalnyKluczOferty: realBase64Token }),
      departureDate: '2027-07-10',
      nights: 7,
      pricePln: 2945,
      operatorRefPln: 3395,
      boardServiceId: 51,
      category: 'wypoczynek',
      promos: [],
    },
    meta,
  );
  assert.equal(shardRainbowOffer.offerUrl, 'https://r.pl/marsa-alam-wczasy/hilton-nubian');
  assert.equal(isAllowedHolidayOfferUrl(shardRainbowOffer.offerUrl, 'r.pl'), true);
  assert.equal(toValidatedWireError(shardRainbowOffer), null);
  const rplToken = encodeV2OfferToken(shardRainbowOffer, '');
  assert.ok(rplToken);
  assert.equal(decodeV2OfferUrl('r.pl', '', rplToken), shardRainbowOffer.offerUrl);

  const shardDreamtoursOffer = mapDreamtoursOffer(
    makeDreamtoursRaw({ providerOfferId: 'merlinx:991:room1' }),
    'WAW',
    '2026-12-31',
  )!;
  assert.equal(
    shardDreamtoursOffer.offerUrl,
    'https://dreamtours.pl/malta,st-julian-s,st-julians,the-district,648529',
  );
  assert.equal(isAllowedHolidayOfferUrl(shardDreamtoursOffer.offerUrl, 'dreamtours.pl'), true);
  assert.equal(toValidatedWireError(shardDreamtoursOffer), null);
  const dtToken = encodeV2OfferToken(shardDreamtoursOffer, '');
  assert.ok(dtToken);
  assert.equal(decodeV2OfferUrl('dreamtours.pl', '', dtToken), shardDreamtoursOffer.offerUrl);
});

test('P2-6: FlyProvider and DreamtoursProvider drop unrecognized non-empty departure codes, fix Fly rating scale, and handle whitespace hotel.id', () => {
  assert.equal(mapFlyOffer(makeFlyRaw({ departureCode: 'FRA' }), 'WAW', '2026-12-31'), null);
  assert.equal(mapFlyOffer(makeFlyRaw({ departureCode: 'UNKNOWN' }), 'WAW', '2026-12-31'), null);
  const flyFallback = mapFlyOffer(makeFlyRaw({ departureCode: '   ' }), 'WAW', '2026-12-31');
  assert.equal(flyFallback?.originIata, 'WAW');
  assert.equal(flyFallback?.merlinxId, '189516');

  const dtRaw = makeDreamtoursRaw();
  assert.equal(
    mapDreamtoursOffer(
      { ...dtRaw, transport: { ...dtRaw.transport, departureAirport: 'MUC' } },
      'WAW',
      '2026-12-31',
    ),
    null,
  );
  const dtFallback = mapDreamtoursOffer(
    { ...dtRaw, transport: { ...dtRaw.transport, departureAirport: '' } },
    'POZ',
    '2026-12-31',
  );
  assert.equal(dtFallback?.originIata, 'POZ');
  assert.equal(dtFallback?.merlinxId, '189516');

  assert.equal(FLY_DEFAULT_RATING_SCALE, 10);
  assert.equal(parseFlyRating5(8.4), 4.2);
  assert.equal(parseFlyRating5(4.2), 2.1);
  assert.equal(parseFlyRating5(5), 2.5);
  assert.equal(parseFlyRating5(10), 5);
  assert.equal(parseFlyRating5(10.5), null);
  assert.equal(parseFlyRating5(4.2, 5), 4.2);
  assert.equal(parseFlyRating5(86, 100), 4.3);
  assert.equal(mapFlyOffer(makeFlyRaw({ rating: 4.5 }), 'POZ', '2026-12-31')?.rating5, 2.25);
  assert.equal(
    mapFlyOffer(makeFlyRaw({ rating: 4.5, ratingScale: 5 }), 'POZ', '2026-12-31')?.rating5,
    4.5,
  );

  const dtWhitespaceHotelId = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        id: '   ',
        mappedGiataId: null,
        mappedMerlinxId: '189516',
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.ok(dtWhitespaceHotelId);
  assert.equal(dtWhitespaceHotelId.hotelKey, '189516');
  assert.equal(dtWhitespaceHotelId.merlinxId, '189516');
  assert.equal(
    dtWhitespaceHotelId.offerUrl,
    'https://dreamtours.pl/malta,st-julian-s,st-julians,the-district,189516-m',
  );
});

interface CountryNormalizationCase {
  rawCountry: string;
  expectedCountry: string;
  expectedExotic: boolean;
}

function assertDreamtoursCountryNormalization(spec: CountryNormalizationCase): void {
  const baseHotel = makeDreamtoursRaw().hotel;
  const mapped = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...baseHotel,
        country: spec.rawCountry,
        region: 'Region Testowy',
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.ok(mapped, `Expected Dreamtours offer for ${spec.rawCountry}`);
  assert.equal(mapped.country, spec.expectedCountry);
  assert.equal((mapped.tagsMask & TG_EXOTIC) !== 0, spec.expectedExotic);
}

function assertRainbowCountryNormalization(spec: CountryNormalizationCase): void {
  const baseBloczek = makeRainbowBloczek();
  const meta = extractRainbowHotelMeta(
    makeRainbowBloczek({
      BazoweInformacje: {
        ...baseBloczek.BazoweInformacje,
        Panstwa: [spec.rawCountry],
        Regiony: ['Region Testowy'],
      },
    }),
  );
  assert.ok(meta, `Expected Rainbow hotel meta for ${spec.rawCountry}`);
  assert.equal(meta.country, spec.expectedCountry);
  assert.equal((meta.metaTagsMask & TG_EXOTIC) !== 0, spec.expectedExotic);
  const offer = buildRainbowOffer(
    {
      originIata: 'WAW',
      hotelKey: meta.hotelKey,
      token: 'TOKEN_COUNTRY_NORM',
      rawItem: makeRainbowSearchItem({ UnikalnyKluczOferty: 'TOKEN_COUNTRY_NORM' }),
      departureDate: '2027-07-10',
      nights: 7,
      pricePln: 3200,
      operatorRefPln: null,
      boardServiceId: 51,
      category: 'wypoczynek',
      promos: [],
    },
    meta,
  );
  assert.equal(offer.country, spec.expectedCountry);
  assert.equal((offer.tagsMask & TG_EXOTIC) !== 0, spec.expectedExotic);
}

test('DreamtoursProvider and RainbowProvider normalize country aliases and tag exotic destinations', () => {
  const cases: readonly CountryNormalizationCase[] = [
    { rawCountry: 'Tanzania I Zanzibar', expectedCountry: 'Tanzania', expectedExotic: true },
    { rawCountry: 'Karaiby', expectedCountry: 'Karaiby', expectedExotic: true },
    { rawCountry: 'Emiraty-Arabskie', expectedCountry: 'Emiraty Arabskie', expectedExotic: true },
    {
      rawCountry: 'Zjednoczone Emiraty Arabskie',
      expectedCountry: 'Emiraty Arabskie',
      expectedExotic: true,
    },
    { rawCountry: 'Katar Bahrain', expectedCountry: 'Katar', expectedExotic: true },
    { rawCountry: 'OM', expectedCountry: 'Oman', expectedExotic: true },
    { rawCountry: 'Wegry', expectedCountry: 'Węgry', expectedExotic: false },
    { rawCountry: 'HU', expectedCountry: 'Węgry', expectedExotic: false },
    { rawCountry: 'Tuerkei', expectedCountry: 'Turcja', expectedExotic: false },
    { rawCountry: 'Kroatien', expectedCountry: 'Chorwacja', expectedExotic: false },
    { rawCountry: 'IE', expectedCountry: 'Irlandia', expectedExotic: false },
    { rawCountry: 'Spain', expectedCountry: 'Hiszpania', expectedExotic: false },
    { rawCountry: 'Stany-Zjednoczone', expectedCountry: 'USA', expectedExotic: false },
    { rawCountry: 'USA', expectedCountry: 'USA', expectedExotic: false },
    { rawCountry: 'SE', expectedCountry: 'Szwecja', expectedExotic: false },
    { rawCountry: 'madera', expectedCountry: 'Portugalia', expectedExotic: false },
  ];

  cases.forEach(assertDreamtoursCountryNormalization);
  cases.forEach(assertRainbowCountryNormalization);

  assert.equal(
    mapDreamtoursOffer(
      makeDreamtoursRaw({
        hotel: {
          ...makeDreamtoursRaw().hotel,
          country: '&nbsp;',
          providerOriginalCountry: undefined,
          destination: undefined,
        },
      }),
      'WAW',
      '2026-12-31',
    ),
    null,
  );
  assert.equal(
    extractRainbowHotelMeta(
      makeRainbowBloczek({
        BazoweInformacje: {
          ...makeRainbowBloczek().BazoweInformacje,
          Panstwa: ['&nbsp;'],
        },
      }),
    ),
    null,
  );

  for (const uaiLabel of ['UAI', 'AI+', 'All Inclusive+']) {
    const dtUai = mapDreamtoursOffer(
      makeDreamtoursRaw({
        accommodation: { boardType: 'AI', boardDescription: uaiLabel },
      }),
      'WAW',
      '2026-12-31',
    );
    assert.ok(dtUai, `Expected Dreamtours offer for ${uaiLabel}`);
    assert.notEqual(dtUai.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE, 0);

    const rplMeta = extractRainbowHotelMeta(
      makeRainbowBloczek({
        Wyzywienia: [{ Nazwa: uaiLabel, Url: 'all-inclusive', UslugiId: [51] }],
      }),
    )!;
    const rplUai = buildRainbowOffer(
      {
        originIata: 'WAW',
        hotelKey: rplMeta.hotelKey,
        token: 'TOKEN_UAI_SHARED',
        rawItem: makeRainbowSearchItem({ UnikalnyKluczOferty: 'TOKEN_UAI_SHARED' }),
        departureDate: '2027-07-10',
        nights: 7,
        pricePln: 3300,
        operatorRefPln: null,
        boardServiceId: 51,
        category: 'wypoczynek',
        promos: [],
      },
      rplMeta,
    );
    assert.notEqual(rplUai.tagsMask & TG_ULTRA_OR_24H_ALL_INCLUSIVE, 0);
  }

  const dtFallback = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        country: undefined,
        providerOriginalCountry: 'Tanzania I Zanzibar',
        region: undefined,
        destination: undefined,
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.ok(dtFallback);
  assert.equal(dtFallback.country, 'Tanzania');
  assert.equal(dtFallback.region, 'Tanzania');
  assert.equal((dtFallback.tagsMask & TG_EXOTIC) !== 0, true);

  const rplFallback = extractRainbowHotelMeta(
    makeRainbowBloczek({
      BazoweInformacje: {
        ...makeRainbowBloczek().BazoweInformacje,
        Panstwa: ['Karaiby'],
        Regiony: [],
      },
    }),
  );
  assert.ok(rplFallback);
  assert.equal(rplFallback.country, 'Karaiby');
  assert.equal(rplFallback.region, 'Karaiby');
  assert.equal((rplFallback.metaTagsMask & TG_EXOTIC) !== 0, true);
});

test('P2-2/P2-6/P2-8: Dreamtours strips trailing slug IDs and maps trip tags, and Wakacje normalizes countries and compound round-trip regions', () => {
  const doubleIdGiata = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        mappedGiataId: '648529',
        seoSlug: 'malta,st-julians,the-district,648529',
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.equal(
    doubleIdGiata?.offerUrl,
    'https://dreamtours.pl/malta,st-julians,the-district,648529',
  );

  const doubleIdMerlinx = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        id: 'merlinx:33',
        mappedGiataId: null,
        mappedMerlinxId: '33',
        seoSlug: 'egipt,hurghada,hotel-2025,33-m',
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.equal(
    doubleIdMerlinx?.offerUrl,
    'https://dreamtours.pl/egipt,hurghada,hotel-2025,33-m',
  );

  const dtCityBreak = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        tags: ['Vibe_City_Break', 'Vibe_Family'],
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.ok(dtCityBreak);
  assert.equal((dtCityBreak.tagsMask & TG_CITY_BREAK) !== 0, true);
  assert.equal((dtCityBreak.tagsMask & TG_FAMILY) !== 0, true);
  assert.equal((dtCityBreak.tagsMask & TG_ROUND_TRIP) !== 0, false);

  const dtCityCenterNotBreak = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        tags: ['City_Center'],
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.ok(dtCityCenterNotBreak);
  assert.equal((dtCityCenterNotBreak.tagsMask & TG_CITY_BREAK) !== 0, false);

  const dtRoundTrip = mapDreamtoursOffer(
    makeDreamtoursRaw({
      hotel: {
        ...makeDreamtoursRaw().hotel,
        region: 'Wyc. objazdowe - Grecja',
        tags: [],
        categories: ['objazdowe'],
        attributes: ['przy_plazy', 'rodzinny'],
      },
    }),
    'WAW',
    '2026-12-31',
  );
  assert.ok(dtRoundTrip);
  assert.equal((dtRoundTrip.tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal((dtRoundTrip.tagsMask & TG_BEACHFRONT) !== 0, true);
  assert.equal((dtRoundTrip.tagsMask & TG_FAMILY) !== 0, true);

  const wakacjeBase = {
    id: 9001,
    hotelId: 9001,
    name: 'Ohrid Classic Tour',
    urlName: 'ohrid-classic-tour',
    tourOperatorName: 'Rainbow',
    tourOpCode: 'RNBW',
    price: 2599,
    durationNights: 7,
    departureDate: '2027-07-10',
    departureType: 1,
    departurePlaceCode: 'WAW',
    service: 2,
    serviceDesc: 'Dwa posiłki',
    category: 4,
    place: {
      country: { name: 'Macedonia', urlName: 'macedonia' },
      region: { name: 'Wyc. objazdowe - Macedonia', urlName: '' },
    },
    photos: { '570,428': ['/no-index/hotel/ohrid-9001-570-428.jpg'] },
  };
  const wakacjeMacedonia = mapWakacjeOffer(wakacjeBase, 'WAW', '2026-12-31');
  assert.ok(wakacjeMacedonia);
  assert.equal(wakacjeMacedonia.country, 'Macedonia Północna');
  assert.equal(wakacjeMacedonia.region, 'Wyc. objazdowe - Macedonia');
  assert.equal((wakacjeMacedonia.tagsMask & TG_ROUND_TRIP) !== 0, true);

  const wakacjeExoticAlias = mapWakacjeOffer(
    {
      ...wakacjeBase,
      id: 9002,
      place: {
        country: { name: 'Tanzania I Zanzibar', urlName: 'tanzania' },
        region: { name: 'Zanzibar', urlName: 'zanzibar' },
      },
    },
    'WAW',
    '2026-12-31',
  );
  assert.ok(wakacjeExoticAlias);
  assert.equal(wakacjeExoticAlias.country, 'Tanzania');
  assert.equal((wakacjeExoticAlias.tagsMask & TG_EXOTIC) !== 0, true);

  assert.equal(
    mapWakacjeOffer(
      {
        ...wakacjeBase,
        id: 9003,
        place: {
          country: { name: '&nbsp;', urlName: 'empty' },
          region: { name: 'Region', urlName: 'region' },
        },
      },
      'WAW',
      '2026-12-31',
    ),
    null,
  );
});

test('N1: RainbowProvider retries transient HTTP 429 with exponential backoff on search and bloczki before WAF escalation', async () => {
  const searchSleeps: number[] = [];
  const searchWafBlocks: number[] = [];
  let julySearchAttempts = 0;
  let blockAttempts = 0;
  const recovered: HolidayRawOffer[] = [];
  const recoverProvider = new RainbowProvider({
    origins: ['WAW'],
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 250,
  });
  const recoverRes = await recoverProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async (ms) => {
      searchSleeps.push(ms);
    },
    onOfferBatch: (batch) => recovered.push(...batch),
    onWafBlock: (_host, status) => searchWafBlocks.push(status),
    fetchImpl: async (url, init) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      if (String(url) === RAINBOW_SEARCH_ENDPOINT) {
        const attrs = body.Atrybuty as { TerminWyjazdu: [string, string] };
        if (attrs.TerminWyjazdu[0].slice(0, 7) !== '2027-07') {
          return new Response(JSON.stringify({ Count: 0, CzyCenaZaOsobe: true, Wynik: [] }), {
            status: 200,
          });
        }
        julySearchAttempts += 1;
        if (julySearchAttempts <= 2) return new Response('rate limited', { status: 429 });
        return new Response(
          JSON.stringify({ Count: 1, CzyCenaZaOsobe: true, Wynik: [makeRainbowSearchItem()] }),
          { status: 200 },
        );
      }
      blockAttempts += 1;
      if (blockAttempts === 1) return new Response('rate limited', { status: 429 });
      return new Response(JSON.stringify([makeRainbowBloczek()]), { status: 200 });
    },
  });
  assert.equal(recoverRes.wafBlocked, false);
  assert.deepEqual(searchWafBlocks, []);
  assert.deepEqual(searchSleeps, [250, 500, 250]);
  assert.equal(julySearchAttempts, 3);
  assert.equal(blockAttempts, 2);
  assert.equal(recovered.length, 1);
  assert.deepEqual(recoverRes.completedOrigins, ['WAW']);

  const exhaustSleeps: number[] = [];
  const exhaustBlocks: Array<{ host: string; status: number }> = [];
  const exhaustProvider = new RainbowProvider({
    origins: ['WAW', 'KTW'],
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 100,
  });
  const exhaustRes = await exhaustProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async (ms) => {
      exhaustSleeps.push(ms);
    },
    onOfferBatch: () => {},
    onWafBlock: (host, status) => exhaustBlocks.push({ host, status }),
    fetchImpl: async () => new Response('too many requests', { status: 429 }),
  });
  assert.equal(exhaustRes.wafBlocked, true);
  assert.equal(exhaustRes.requestsSent, 3);
  assert.deepEqual(exhaustSleeps, [100, 200]);
  assert.deepEqual(exhaustBlocks, [{ host: 'r.pl', status: 429 }]);
  assert.deepEqual(exhaustRes.completedOrigins, []);

  const botBlocks: number[] = [];
  const botRes = await exhaustProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: () => {},
    onWafBlock: (_host, status) => botBlocks.push(status),
    fetchImpl: async () => new Response('bot blocked', { status: 429, headers: { 'x-is-bot': '1' } }),
  });
  assert.equal(botRes.wafBlocked, true);
  assert.equal(botRes.requestsSent, 1);
  assert.deepEqual(botBlocks, [429]);
});

test('N1: DreamtoursProvider retries transient HTTP 429 with exponential backoff before escalating to WAF', async () => {
  const retrySleeps: number[] = [];
  const retryWafBlocks: number[] = [];
  let julyAttempts = 0;
  const emitted: HolidayRawOffer[] = [];
  const recoverProvider = new DreamtoursProvider({
    origins: ['WAW'],
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 300,
  });
  const recoverRes = await recoverProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async (ms) => {
      retrySleeps.push(ms);
    },
    onOfferBatch: (batch) => emitted.push(...batch),
    onWafBlock: (_host, status) => retryWafBlocks.push(status),
    fetchImpl: async (url) => {
      const dateF = new URL(String(url)).searchParams.get('dateF') ?? '';
      if (!dateF.startsWith('2027-07')) {
        return new Response(JSON.stringify({ offers: [], hasMore: false }), { status: 200 });
      }
      julyAttempts += 1;
      if (julyAttempts <= 2) return new Response('rate limited', { status: 429 });
      return new Response(
        JSON.stringify({ offers: [makeDreamtoursRaw()], hasMore: false }),
        { status: 200 },
      );
    },
  });
  assert.equal(recoverRes.wafBlocked, false);
  assert.deepEqual(retryWafBlocks, []);
  assert.deepEqual(retrySleeps, [300, 600]);
  assert.equal(julyAttempts, 3);
  assert.equal(emitted.length, 1);
  assert.deepEqual(recoverRes.completedOrigins, ['WAW']);

  const exhaustSleeps: number[] = [];
  const exhaustBlocks: Array<{ host: string; status: number }> = [];
  const exhaustProvider = new DreamtoursProvider({
    origins: ['WAW', 'KTW'],
    paceMs: 0,
    maxRetries: 2,
    retryBaseDelayMs: 100,
  });
  const exhaustRes = await exhaustProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async (ms) => {
      exhaustSleeps.push(ms);
    },
    onOfferBatch: () => {},
    onWafBlock: (host, status) => exhaustBlocks.push({ host, status }),
    fetchImpl: async () => new Response('too many requests', { status: 429 }),
  });
  assert.equal(exhaustRes.wafBlocked, true);
  assert.equal(exhaustRes.requestsSent, 3);
  assert.deepEqual(exhaustSleeps, [100, 200]);
  assert.deepEqual(exhaustBlocks, [{ host: 'dreamtours.pl', status: 429 }]);
  assert.deepEqual(exhaustRes.completedOrigins, []);

  const botBlocks: number[] = [];
  const botRes = await exhaustProvider.fetchOffers({
    todayIso: '2026-12-31',
    sleepMs: async () => {},
    onOfferBatch: () => {},
    onWafBlock: (_host, status) => botBlocks.push(status),
    fetchImpl: async () => new Response('bot blocked', { status: 429, headers: { 'x-is-bot': '1' } }),
  });
  assert.equal(botRes.wafBlocked, true);
  assert.equal(botRes.requestsSent, 1);
  assert.deepEqual(botBlocks, [429]);
});
