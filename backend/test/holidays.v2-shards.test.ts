import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { request as httpRequest, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { gunzipSync } from 'node:zlib';
import {
  HOLIDAY_PROVIDERS,
  isAllowedHolidayOfferUrl,
  type HolidaySourceHost,
} from '../src/config/holidayProviders';
import {
  HOLIDAY_AIRPORTS,
  HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE,
  HOLIDAY_V2_SINGLE_SHARD_KEY_RE,
  v2AggregateTermsPath,
  v2BrowsePath,
  v2CalendarPath,
  v2CatalogPath,
  v2SeoSummaryPath,
  v2SingleOriginTermsPath,
  type HolidayV2BrowseShard,
  type HolidayV2CalendarShard,
  type HolidayV2Catalog,
  type HolidayV2Manifest,
  type HolidayV2SeoSummary,
  type HolidayV2TermsShard,
} from '../src/config/holidays';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_EXOTIC,
  TG_FAMILY,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/config/holidaySignals';
import {
  countStagedOffers,
  iterateStagedOffersForOrigin,
  openHolidaysLocalDb,
  stageRawOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import type { HolidayScoredOffer } from '../src/holidays/types';
import {
  buildHolidayV2Catalog,
  buildLegacyV1Snapshot,
  collectHolidayV2Artifacts,
  createHolidayCdnPublisher,
  decodeV2OfferUrl,
  encodeV2OfferToken,
  IMMUTABLE_CACHE_CONTROL,
  iterateHolidayV2Artifacts,
  LocalStaticCdnPublisher,
  MANIFEST_CACHE_CONTROL,
  R2SigV4CdnPublisher,
  signR2Request,
  snapshotCapForOrigin,
  toV2BoardIndex,
} from '../src/holidays/v2';

const TODAY = '2027-06-01';
const NOW_MS = Date.parse('2027-06-01T08:00:00Z');
const FLY_TOKEN_A = 'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w-UpPPko1sBeIcz-6bwcHaIOyMQ';
const FLY_TOKEN_B = 'abCDoyTq4bfBwUAX_BLGwcAAogPvEux4w-UpPPko1sBeIcz-9999HaIOyZZ';

function makeOffer(overrides: Partial<HolidayScoredOffer> = {}): HolidayScoredOffer {
  return {
    sourceHost: 'fly.pl',
    sourceOfferId: FLY_TOKEN_A,
    hotelKey: 'the-district',
    hotelName: 'The District Hotel',
    country: 'Malta',
    region: 'Wyspa Malta',
    city: 'St Julians',
    tourOperator: 'Top Touristik',
    operatorCode: 'TOPT',
    stars: 4,
    rating5: 4.5,
    reviewsCount: 120,
    originIata: 'POZ',
    departureDate: '2027-07-03',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2499,
    operatorRefPln: null,
    imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA14/67f4ec.webp@webp',
    offerUrl: `https://fly.pl/wycieczka/malta,wyspa-malta,st-julians/the-district/${FLY_TOKEN_A}/`,
    tagsMask: TG_FAMILY | TG_TOP_10,
    flagsMask: 0,
    giataCode: '189516',
    regionCluster: 'Wyspa Malta',
    offerKey: `fly.pl:the-district:TOPT:POZ:2027-07-03:7:all_inclusive`,
    routeMonthKey: 'the-district:POZ:2027-07:7:all_inclusive',
    firstSeenAt: NOW_MS - 86_400_000,
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 78.5,
    ...overrides,
  };
}

interface RawHttpResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

function rawHttpGet(
  port: number,
  path: string,
  method = 'GET',
  headers: Record<string, string> = {},
): Promise<RawHttpResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method, headers },
      (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => {
          resolvePromise({
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
      },
    );
    req.on('error', rejectPromise);
    req.end();
  });
}

test('Clean Architecture: pure v2 builders have zero node:* imports', () => {
  const pureFiles = [
    join(import.meta.dirname, '..', 'src', 'holidays', 'v2', 'catalogBuilder.ts'),
    join(import.meta.dirname, '..', 'src', 'holidays', 'v2', 'shardBuilder.ts'),
    join(import.meta.dirname, '..', 'src', 'holidays', 'v2', 'legacyV1Stratifier.ts'),
  ];
  const nodeImportRe = /from\s+['"]node:/;
  for (const file of pureFiles) {
    assert.equal(nodeImportRe.test(readFileSync(file, 'utf8')), false, `Unexpected node:* in ${file}`);
  }
});

test('catalogBuilder stores hotelSlug only (NO per-offer URLs) and round-trips all 6 providers losslessly', () => {
  const samples: Array<{
    host: HolidaySourceHost;
    url: string;
    img: string;
    giata: string | null;
    expectSlug: string;
    expectBareToken: boolean;
  }> = [
    {
      host: 'fly.pl',
      url: `https://fly.pl/wycieczka/malta,wyspa-malta,st-julians/the-district/${FLY_TOKEN_A}/`,
      img: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA14/67f4ec.webp@webp',
      giata: '10001',
      expectSlug: 'malta,wyspa-malta,st-julians/the-district',
      expectBareToken: true,
    },
    {
      host: 'dreamtours.pl',
      url: 'https://dreamtours.pl/wakacje/malta,st-julians,the-district/648529',
      img: 'https://cdn.dreamtours.pl/img/hotels/merlinx/189516/the-district-basen.webp',
      giata: '10002',
      expectSlug: '',
      expectBareToken: false,
    },
    {
      host: 'r.pl',
      url: 'https://r.pl/turcja-alanya/hotel-x',
      img: 'https://static.r.pl/hotels/2516/main.jpg',
      giata: '10003',
      expectSlug: '',
      expectBareToken: false,
    },
    {
      host: 'wakacje.pl',
      url: 'https://www.wakacje.pl/oferty/egipt/hurghada/hotel-casa-mare-123456.html',
      img: 'https://i.wakacje.pl/no-index/hotel/casa-mare.jpg',
      giata: '10004',
      expectSlug: '',
      expectBareToken: false,
    },
    {
      host: 'urlop.pl',
      url: 'https://www.urlop.pl/wakacje/portugalia/azory/terceira/angra-do-heroismo/azoris-angra-garden/ftr-189349-123/',
      img: 'https://cdn.urlop.pl/hotels/189349/main.jpg',
      giata: '10005',
      expectSlug: '',
      expectBareToken: false,
    },
    {
      host: 'tui.pl',
      url: 'https://www.tui.pl/wypoczynek/egipt/hurghada/hotel-x/OfferCodeWS/WAWHRG202701121200L07',
      img: 'https://r.cdn.redgalaxy.com/scale/o2/TUI/hotels/HRG/main.jpg?dstw=360&dsth=270&type=1&quality=80',
      giata: '10006',
      expectSlug: '',
      expectBareToken: false,
    },
  ];

  const offers = samples.map((sample, idx) =>
    makeOffer({
      sourceHost: sample.host,
      sourceOfferId: `id-${idx}`,
      hotelKey: `hotel-${idx}`,
      hotelName: `Hotel ${idx}`,
      offerUrl: sample.url,
      imageUrl: sample.img,
      giataCode: sample.giata,
      tagsMask: TG_FAMILY | TG_LAST_MINUTE,
    }),
  );

  // Add a blocked fbsmaster/tester offer and whitespace-only metadata offers to verify exclusion.
  offers.push(
    makeOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: 'blocked-1',
      hotelKey: 'blocked-hotel',
      giataCode: '99999',
      offerUrl: 'https://fbsmaster.fly.pl/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA',
    }),
    makeOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: 'blank-op-1',
      hotelKey: 'orphan-hotel',
      giataCode: '99997',
      tourOperator: '   ',
    }),
    makeOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: 'blank-name-1',
      hotelKey: 'orphan-hotel-2',
      hotelName: '  ',
      giataCode: '99996',
    }),
  );

  const built = buildHolidayV2Catalog(offers, 'gen12345', NOW_MS);
  assert.equal(built.catalog.hotels.length, 6);
  assert.deepEqual(
    built.catalog.sources,
    HOLIDAY_PROVIDERS.map((p) => p.host),
  );
  assert.equal(built.catalog.origins.length, 17);

  for (const tuple of built.catalog.hotels) {
    const hotelSlug = tuple[8];
    assert.equal(hotelSlug.includes('http'), false);
    assert.equal(hotelSlug.includes('wycieczka'), false);
    assert.equal(hotelSlug.includes(FLY_TOKEN_A), false);
    assert.equal(tuple[9] & TG_LAST_MINUTE, 0);
  }

  for (let i = 0; i < samples.length; i++) {
    const sample = samples[i];
    const hotelIdx = built.hotelIndexByKey.get(`giata:${sample.giata}`);
    assert.notEqual(hotelIdx, undefined);
    const hotelSlug = built.catalog.hotels[hotelIdx!][8];
    assert.equal(hotelSlug, sample.expectSlug);

    const token = encodeV2OfferToken({ sourceHost: sample.host, offerUrl: sample.url }, hotelSlug);
    assert.ok(token);
    assert.equal(token.startsWith('/'), !sample.expectBareToken);
    if (sample.expectBareToken) {
      assert.equal(token, FLY_TOKEN_A);
    }

    const decoded = decodeV2OfferUrl(sample.host, hotelSlug, token);
    assert.equal(decoded, sample.url);
    assert.equal(isAllowedHolidayOfferUrl(decoded!, sample.host), true);
  }

  // Fallback for fly.pl offer whose slug differs from catalog hotelSlug still round-trips losslessly.
  const altFlyUrl = `https://fly.pl/wycieczka/albania,riwiera-albal%c2%84ska,durres/amara-13/${FLY_TOKEN_B}/`;
  const altToken = encodeV2OfferToken(
    { sourceHost: 'fly.pl', offerUrl: altFlyUrl },
    'malta,wyspa-malta,st-julians/the-district',
  );
  assert.ok(altToken?.startsWith('/wycieczka/'));
  assert.equal(decodeV2OfferUrl('fly.pl', 'malta,wyspa-malta,st-julians/the-district', altToken!), altFlyUrl);

  // Blocked URLs fail both encode and decode.
  assert.equal(
    encodeV2OfferToken(
      { sourceHost: 'fly.pl', offerUrl: 'https://fbsmaster.fly.pl/tester/4/offer/a/b' },
      'a/b',
    ),
    null,
  );
  assert.equal(decodeV2OfferUrl('fly.pl', 'a/b', '/tester/4/offer/abc'), null);
  assert.equal(decodeV2OfferUrl('r.pl', '', '//evil.example/phish'), null);

  // Board mapping covers all 6 V2 board indices including UAI detection.
  assert.equal(toV2BoardIndex('all_inclusive', 'All Inclusive', 0), 0);
  assert.equal(toV2BoardIndex('hb', 'Śniadania i obiadokolacje', 0), 1);
  assert.equal(toV2BoardIndex('bb', 'Śniadania', 0), 2);
  assert.equal(toV2BoardIndex('fb', 'Pełne wyżywienie', 0), 3);
  assert.equal(toV2BoardIndex('ro', 'Bez wyżywienia', 0), 4);
  assert.equal(toV2BoardIndex('prog', 'Zgodnie z programem', TG_ROUND_TRIP), 4);
  assert.equal(toV2BoardIndex('all_inclusive', 'All Inclusive', TG_ULTRA_OR_24H_ALL_INCLUSIVE), 5);
  assert.equal(toV2BoardIndex('all_inclusive', 'Ultra All Inclusive 24h', 0), 5);
});

test('shardBuilder emits 10-day ALL/PL15 shards, monthly single-origin shards, calendar, seo summary, and manifest last', () => {
  const gen = 'a1b2c3d4';
  const offers: HolidayScoredOffer[] = [
    makeOffer({
      originIata: 'POZ',
      departureDate: '2027-07-03',
      pricePln: 2800,
      boardGroup: 'all_inclusive',
      boardDesc: 'Ultra All Inclusive 24h',
      score: 88,
      previousPricePln: 3300,
      discountPercent: 15,
      discountSource: 'hist',
      flagsMask: HOLIDAY_SIGNAL_HIST_DROP | HOLIDAY_SIGNAL_LOWEST_30D,
      sourceOfferId: FLY_TOKEN_A,
      offerUrl: `https://fly.pl/wycieczka/malta,wyspa-malta,st-julians/the-district/${FLY_TOKEN_A}/`,
    }),
    makeOffer({
      originIata: 'POZ',
      departureDate: '2027-07-03',
      pricePln: 2100,
      boardGroup: 'bb',
      boardDesc: 'Śniadania',
      tagsMask: 0,
      score: 72,
      sourceOfferId: FLY_TOKEN_B,
      offerUrl: `https://fly.pl/wycieczka/malta,wyspa-malta,st-julians/the-district/${FLY_TOKEN_B}/`,
    }),
    makeOffer({
      originIata: 'WAW',
      departureDate: '2027-07-15',
      pricePln: 3100,
      country: 'Turcja',
      region: 'Alanya',
      hotelKey: 'alanya-sun',
      hotelName: 'Alanya Sun',
      giataCode: '20001',
      sourceHost: 'r.pl',
      sourceOfferId: '2516_13520',
      offerUrl: 'https://r.pl/turcja-alanya/alanya-sun/2516_13520',
      imageUrl: 'https://static.r.pl/hotels/2516/main.jpg',
      boardGroup: 'all_inclusive',
      score: 84,
    }),
    makeOffer({
      originIata: 'BER',
      departureDate: '2027-07-25',
      pricePln: 4200,
      country: 'Dominikana',
      region: 'Punta Cana',
      hotelKey: 'punta-palace',
      hotelName: 'Punta Palace',
      giataCode: '30001',
      sourceHost: 'dreamtours.pl',
      sourceOfferId: '648529',
      offerUrl: 'https://dreamtours.pl/wakacje/dominikana,punta-cana,punta-palace/648529',
      imageUrl: 'https://cdn.dreamtours.pl/img/hotels/30001/main.webp',
      boardGroup: 'all_inclusive',
      tagsMask: TG_EXOTIC,
      score: 81,
    }),
    makeOffer({
      originIata: 'WAW',
      departureDate: '2027-06-08',
      pricePln: 1999,
      country: 'Włochy',
      region: 'Sycylia',
      hotelKey: 'sicily-tour',
      hotelName: 'Sicily Tour',
      giataCode: '40001',
      sourceHost: 'wakacje.pl',
      sourceOfferId: '777111',
      offerUrl: 'https://www.wakacje.pl/oferty/wlochy/sycylia/sicily-tour-777111.html',
      imageUrl: 'https://i.wakacje.pl/no-index/hotel/sicily.jpg',
      boardGroup: 'hb',
      tagsMask: TG_ROUND_TRIP,
      score: 79,
    }),
    makeOffer({
      originIata: 'WAW',
      departureDate: '2027-05-31',
      hotelKey: 'expired-hotel',
      hotelName: 'Expired Hotel',
      giataCode: '99998',
      sourceOfferId: 'expired-1',
    }),
  ];

  const streamedOrder: string[] = [];
  for (const [path] of iterateHolidayV2Artifacts(offers, { gen, todayIso: TODAY, updatedAt: NOW_MS })) {
    streamedOrder.push(path);
  }
  assert.equal(streamedOrder[0], v2CatalogPath(gen));
  assert.equal(streamedOrder[streamedOrder.length - 1], 'manifest.json');

  const artifacts = collectHolidayV2Artifacts(offers, { gen, todayIso: TODAY, updatedAt: NOW_MS });

  // Verify 19 browse files + 19 calendar files exist.
  const all19Origins = ['ALL', 'PL15', ...HOLIDAY_AIRPORTS.map((a) => a.code)];
  for (const origin of all19Origins) {
    assert.ok(artifacts.has(v2BrowsePath(origin, gen)), `Missing browse for ${origin}`);
    assert.ok(artifacts.has(v2CalendarPath(origin, gen)), `Missing calendar for ${origin}`);
  }

  // Verify manifest structure.
  const manifest = JSON.parse(artifacts.get('manifest.json')!) as HolidayV2Manifest;
  assert.equal(manifest.v, 2);
  assert.equal(manifest.gen, gen);
  assert.equal(manifest.catalogPath, v2CatalogPath(gen));
  assert.equal(manifest.seoSummaryPath, v2SeoSummaryPath(gen));
  assert.equal(manifest.totalOffers, 5);
  assert.equal(manifest.totalHotels, 4);
  assert.deepEqual(manifest.activeSources, ['fly.pl', 'dreamtours.pl', 'r.pl', 'wakacje.pl']);
  assert.equal(manifest.origins.length, 19);

  // ALL has 10-day shards across all 17 airports (including BER on Jul 25 -> d3).
  const allEntry = manifest.origins.find((o) => o.code === 'ALL')!;
  assert.deepEqual(allEntry.termShards, ['2027-06-d1', '2027-07-d1', '2027-07-d2', '2027-07-d3']);
  for (const key of allEntry.termShards) {
    assert.equal(HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE.test(key), true);
  }

  // PL15 excludes BER (so no 2027-07-d3!).
  const pl15Entry = manifest.origins.find((o) => o.code === 'PL15')!;
  assert.equal(pl15Entry.offerCount, 4);
  assert.deepEqual(pl15Entry.termShards, ['2027-06-d1', '2027-07-d1', '2027-07-d2']);

  // Single origin POZ uses monthly shard without `or`, sorted by `z` ASC.
  const pozEntry = manifest.origins.find((o) => o.code === 'POZ')!;
  assert.deepEqual(pozEntry.termShards, ['2027-07']);
  assert.equal(HOLIDAY_V2_SINGLE_SHARD_KEY_RE.test('2027-07'), true);

  const pozTerms = JSON.parse(
    artifacts.get(v2SingleOriginTermsPath('POZ', '2027-07', gen))!,
  ) as HolidayV2TermsShard;
  assert.equal(pozTerms.baseDay, '2027-07-01');
  assert.equal(pozTerms.or, undefined);
  assert.deepEqual(pozTerms.z, [2100, 2800]);
  assert.deepEqual(pozTerms.d, [2, 2]);
  assert.deepEqual(pozTerms.b, [2, 5]);
  assert.deepEqual(pozTerms.r, [0, 3300]);
  assert.deepEqual(pozTerms.u, [FLY_TOKEN_B, FLY_TOKEN_A]);

  // ALL 10-day shard includes `or` and uses baseDay YYYY-MM-01.
  const allJulD3 = JSON.parse(
    artifacts.get(v2AggregateTermsPath('ALL', '2027-07', 3, gen))!,
  ) as HolidayV2TermsShard;
  assert.equal(allJulD3.baseDay, '2027-07-01');
  assert.deepEqual(allJulD3.d, [24]);
  assert.ok(Array.isArray(allJulD3.or));
  assert.equal(allJulD3.or!.length, 1);

  // Browse shard picks 1 best offer per hotel sorted by score DESC with tc = 2 for POZ hotel.
  const pozBrowse = JSON.parse(artifacts.get(v2BrowsePath('POZ', gen))!) as HolidayV2BrowseShard;
  assert.equal(pozBrowse.baseDay, TODAY);
  assert.equal(pozBrowse.count, 1);
  assert.equal(pozBrowse.or, undefined);
  assert.deepEqual(pozBrowse.z, [2800]);
  assert.deepEqual(pozBrowse.sc, [88]);
  assert.deepEqual(pozBrowse.tc, [2]);
  assert.deepEqual(pozBrowse.d, [32]);

  // Calendar computes count, minPrice, minAiPrice accurately.
  const pozCal = JSON.parse(artifacts.get(v2CalendarPath('POZ', gen))!) as HolidayV2CalendarShard;
  assert.deepEqual(pozCal.days['2027-07-03'], { count: 2, minPrice: 2100, minAiPrice: 2800 });
  const wawCal = JSON.parse(artifacts.get(v2CalendarPath('WAW', gen))!) as HolidayV2CalendarShard;
  assert.deepEqual(wawCal.days['2027-06-08'], { count: 1, minPrice: 1999, minAiPrice: null });

  // SEO summary has exact totals, IATA byOrigin, slugified byCountry, and 6 themes.
  const seo = JSON.parse(artifacts.get(v2SeoSummaryPath(gen))!) as HolidayV2SeoSummary;
  assert.equal(seo.totalOffers, 5);
  assert.equal(seo.totalHotels, 4);
  assert.equal(seo.activeOrigins, 3);
  assert.deepEqual(seo.activeSources, ['fly.pl', 'dreamtours.pl', 'r.pl', 'wakacje.pl']);
  assert.equal(seo.overall.minPricePln, 1999);
  assert.equal(seo.overall.allInclusiveMinPricePln, 2800);
  assert.equal(seo.byOrigin.POZ.offerCount, 2);
  assert.equal(seo.byOrigin.WAW.offerCount, 2);
  assert.equal(seo.byOrigin.BER.offerCount, 1);
  assert.equal(seo.byCountry.wlochy.offerCount, 1);
  assert.equal(seo.byCountry.turcja.offerCount, 1);
  assert.equal(seo.byCountry.malta.offerCount, 2);
  assert.equal(seo.byTheme['all-inclusive'].offerCount, 3);
  assert.equal(seo.byTheme['last-minute'].offerCount, 1);
  assert.equal(seo.byTheme.egzotyka.offerCount, 1);
  assert.equal(seo.byTheme.objazdowe.offerCount, 1);
  assert.equal(seo.byTheme['dla-rodzin'].offerCount, 3);
  assert.equal(seo.byTheme.okazje.offerCount, 1);

  // Verify catalog has zero per-offer URLs.
  const catalog = JSON.parse(artifacts.get(v2CatalogPath(gen))!) as HolidayV2Catalog;
  assert.equal(catalog.hotels.length, 4);
});

test('LocalStaticCdnPublisher writes v2 before manifest atomically and prunes generations older than {gen, prevGen}', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'panperyskop-cdn-local-'));
  try {
    const publisher = new LocalStaticCdnPublisher({ cdnDir: dir });

    // Deliberately yield manifest.json FIRST to prove publisher defers it until v2 files exist.
    const pub1 = await publisher.publishGeneration('gen1', [
      ['manifest.json', JSON.stringify({ v: 2, gen: 'gen1' })],
      ['v2/hotels/catalog.gen1.json', JSON.stringify({ v: 2, gen: 'gen1' })],
      ['v2/browse/WAW.gen1.json', JSON.stringify({ v: 2, gen: 'gen1', origin: 'WAW' })],
    ]);
    assert.equal(pub1.filesPublished, 3);
    assert.equal(pub1.manifestPublished, true);
    assert.equal(existsSync(join(dir, 'manifest.json')), true);
    assert.equal(existsSync(join(dir, 'manifest.json.gz')), true);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.gen1.json.gz')), true);
    assert.equal(
      JSON.parse(gunzipSync(readFileSync(join(dir, 'v2/hotels/catalog.gen1.json.gz'))).toString('utf8')).gen,
      'gen1',
    );

    await publisher.publishGeneration('gen2', [
      ['v2/hotels/catalog.gen2.json', JSON.stringify({ v: 2, gen: 'gen2' })],
      ['manifest.json', JSON.stringify({ v: 2, gen: 'gen2' })],
    ]);
    await publisher.publishGeneration('gen3', [
      ['v2/hotels/catalog.gen3.json', JSON.stringify({ v: 2, gen: 'gen3' })],
      ['manifest.json', JSON.stringify({ v: 2, gen: 'gen3' })],
    ]);

    const pruned = await publisher.pruneOldGenerations(['gen3', 'gen2']);
    assert.equal(pruned.deletedCount, 2);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.gen1.json.gz')), false);
    assert.equal(existsSync(join(dir, 'v2/browse/WAW.gen1.json.gz')), false);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.gen2.json.gz')), true);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.gen3.json.gz')), true);
    assert.equal(existsSync(join(dir, 'manifest.json')), true);
    assert.equal(existsSync(join(dir, 'manifest.json.gz')), true);

    const envLocal = createHolidayCdnPublisher({ HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: dir });
    assert.ok(envLocal instanceof LocalStaticCdnPublisher);

    await assert.rejects(() => publisher.pruneOldGenerations([]), /at least one generation/);
    await assert.rejects(
      () => publisher.publishGeneration('gen4', [['../escape.json', '{}']]),
      /Invalid holiday CDN object path/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('R2SigV4CdnPublisher computes valid AWS SigV4 signature, uploads manifest last, and prunes stale generations', async () => {
  // Verify against official AWS S3 SigV4 GET Bucket (List Objects) reference vector.
  const awsVector = signR2Request({
    method: 'GET',
    url: 'https://examplebucket.s3.amazonaws.com/?max-keys=2&prefix=J',
    accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
    region: 'us-east-1',
    service: 's3',
    date: new Date('2013-05-24T00:00:00Z'),
  });
  assert.equal(awsVector['x-amz-date'], '20130524T000000Z');
  assert.equal(
    awsVector['x-amz-content-sha256'],
    'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
  );
  assert.equal(
    awsVector.Authorization,
    'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request, ' +
      'SignedHeaders=host;x-amz-content-sha256;x-amz-date, ' +
      'Signature=34b48302e7b5fa45bde8084f4b7868a86f0a534bc59db6670ed5711ef69dc6f7',
  );

  const unsignedHeader = signR2Request({
    method: 'PUT',
    url: 'https://acc123.r2.cloudflarestorage.com/panperyskop-holidays/manifest.json',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    unsignedPayload: true,
    date: new Date('2027-06-01T08:00:00Z'),
  });
  assert.equal(unsignedHeader['x-amz-content-sha256'], 'UNSIGNED-PAYLOAD');

  const calls: Array<{ method: string; url: string; headers: Record<string, string>; bodyLen: number }> = [];
  const mockFetch: typeof fetch = async (input, init) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const headers = Object.fromEntries(new Headers(init?.headers).entries());
    const body = init?.body ? Buffer.from(init.body as Uint8Array) : Buffer.alloc(0);
    calls.push({ method, url, headers, bodyLen: body.byteLength });

    if (method === 'GET' && url.includes('list-type=2') && !url.includes('continuation-token=')) {
      const xml =
        '<ListBucketResult><IsTruncated>true</IsTruncated>' +
        '<NextContinuationToken>page-2</NextContinuationToken>' +
        '<Contents><Key>v2/hotels/catalog.gen1.json</Key></Contents>' +
        '<Contents><Key>v2/hotels/catalog.gen2.json</Key></Contents>' +
        '</ListBucketResult>';
      return new Response(xml, { status: 200 });
    }
    if (method === 'GET' && url.includes('continuation-token=page-2')) {
      const xml =
        '<ListBucketResult><IsTruncated>false</IsTruncated>' +
        '<Contents><Key>v2/browse/ALL.gen1.json</Key></Contents>' +
        '<Contents><Key>v2/hotels/catalog.gen3.json</Key></Contents>' +
        '</ListBucketResult>';
      return new Response(xml, { status: 200 });
    }
    return new Response('', { status: 200 });
  };

  const publisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    fetchImpl: mockFetch,
    now: () => new Date('2027-06-01T08:00:00Z'),
  });

  // Deliberately supply manifest.json BEFORE v2 artifacts to verify manifest PUT is strictly last.
  const res = await publisher.publishGeneration('gen3', [
    ['manifest.json', JSON.stringify({ v: 2, gen: 'gen3' })],
    ['v2/hotels/catalog.gen3.json', JSON.stringify({ v: 2, gen: 'gen3' })],
    ['v2/browse/ALL.gen3.json', JSON.stringify({ v: 2, gen: 'gen3' })],
  ]);
  assert.equal(res.filesPublished, 3);
  assert.equal(res.manifestPublished, true);

  const putCalls = calls.filter((c) => c.method === 'PUT');
  assert.equal(putCalls.length, 3);
  assert.ok(putCalls[2].url.endsWith('/panperyskop-holidays/manifest.json'));
  assert.equal(putCalls[0].headers['cache-control'], IMMUTABLE_CACHE_CONTROL);
  assert.equal(putCalls[0].headers['content-encoding'], 'gzip');
  assert.equal(putCalls[0].headers['content-type'], 'application/json');
  assert.ok(putCalls[0].headers.authorization.startsWith('AWS4-HMAC-SHA256 Credential=KEYID/20270601/auto/s3/aws4_request'));
  assert.equal(putCalls[2].headers['cache-control'], MANIFEST_CACHE_CONTROL);

  const prune = await publisher.pruneOldGenerations(['gen3', 'gen2']);
  assert.deepEqual(prune.deletedPaths, ['v2/hotels/catalog.gen1.json', 'v2/browse/ALL.gen1.json']);
  const deleteCalls = calls.filter((c) => c.method === 'DELETE');
  assert.equal(deleteCalls.length, 2);
  assert.ok(deleteCalls.some((c) => c.url.endsWith('/panperyskop-holidays/v2/hotels/catalog.gen1.json')));
  assert.ok(deleteCalls.some((c) => c.url.endsWith('/panperyskop-holidays/v2/browse/ALL.gen1.json')));
});

test('R2SigV4CdnPublisher aborts without publishing manifest when immutable PUT fails and propagates DELETE errors', async () => {
  const putUrls: string[] = [];
  const failingPutPublisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    concurrency: 4,
    fetchImpl: async (input, init) => {
      const url = String(input);
      if ((init?.method ?? 'GET') === 'PUT') putUrls.push(url);
      if (url.includes('catalog.gen9.json')) {
        return new Response('internal error', { status: 500 });
      }
      return new Response('', { status: 200 });
    },
    now: () => new Date('2027-06-01T08:00:00Z'),
  });

  await assert.rejects(
    () =>
      failingPutPublisher.publishGeneration('gen9', [
        ['v2/hotels/catalog.gen9.json', JSON.stringify({ v: 2, gen: 'gen9' })],
        ['v2/browse/ALL.gen9.json', JSON.stringify({ v: 2, gen: 'gen9' })],
        ['manifest.json', JSON.stringify({ v: 2, gen: 'gen9' })],
      ]),
    /R2 PUT v2\/hotels\/catalog\.gen9\.json failed \(500\)/,
  );
  assert.equal(
    putUrls.some((url) => url.endsWith('/manifest.json')),
    false,
    'manifest.json must NEVER be uploaded when an immutable PUT fails',
  );

  const failingDeletePublisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    concurrency: 4,
    fetchImpl: async (input, init) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (method === 'GET' && url.includes('list-type=2')) {
        return new Response(
          '<ListBucketResult><IsTruncated>false</IsTruncated>' +
            '<Contents><Key>v2/hotels/catalog.old1.json</Key></Contents>' +
            '<Contents><Key>v2/browse/ALL.old1.json</Key></Contents>' +
            '</ListBucketResult>',
          { status: 200 },
        );
      }
      if (method === 'DELETE' && url.includes('catalog.old1.json')) {
        return new Response('forbidden', { status: 403 });
      }
      return new Response('', { status: 200 });
    },
    now: () => new Date('2027-06-01T08:00:00Z'),
  });

  await assert.rejects(
    () => failingDeletePublisher.pruneOldGenerations(['gen9']),
    /R2 DELETE v2\/hotels\/catalog\.old1\.json failed \(403\)/,
  );
});

test('legacyV1Stratifier distributes equally across 12 active months and filters to v1-compatible hosts', () => {
  assert.equal(snapshotCapForOrigin('ALL'), 1200);
  assert.equal(snapshotCapForOrigin('WAW'), 1200);
  assert.equal(snapshotCapForOrigin('BER'), 800);
  assert.equal(snapshotCapForOrigin('RZE'), 600);
  assert.equal(snapshotCapForOrigin('IEG'), 400);

  const offers: HolidayScoredOffer[] = [];
  const months = [
    '2027-06', '2027-07', '2027-08', '2027-09', '2027-10', '2027-11',
    '2027-12', '2028-01', '2028-02', '2028-03', '2028-04', '2028-05',
  ];

  // Add 15 wakacje.pl offers per month across all 12 months + high-score fly.pl offers that must be excluded in v1 mode.
  for (let m = 0; m < months.length; m++) {
    const ym = months[m];
    for (let i = 0; i < 15; i++) {
      offers.push(
        makeOffer({
          sourceHost: 'wakacje.pl',
          sourceOfferId: `${m * 100 + i}`,
          hotelKey: `wk-hotel-${m}-${i}`,
          hotelName: `Wakacje Hotel ${m}-${i}`,
          departureDate: `${ym}-10`,
          offerUrl: `https://www.wakacje.pl/oferty/egipt/hurghada/hotel-${m}-${i}-${1000 + m * 100 + i}.html`,
          imageUrl: 'https://i.wakacje.pl/no-index/hotel/wk.jpg',
          score: 50 + (m === 1 ? 45 : 0) + (i % 5),
        }),
      );
    }
    offers.push(
      makeOffer({
        sourceHost: 'fly.pl',
        sourceOfferId: `fly-${m}`,
        hotelKey: `fly-hotel-${m}`,
        departureDate: `${ym}-12`,
        score: 99,
      }),
    );
  }

  const v1Wire = buildLegacyV1Snapshot(offers, {
    todayIso: TODAY,
    snapshotCap: 120,
    v1CompatibleOnly: true,
  });
  assert.equal(v1Wire.length, 120);
  assert.equal(v1Wire.every((o) => o.sh === 'wakacje.pl' || o.sh === 'tui.pl'), true);

  const countsByMonth = new Map<string, number>();
  for (const offer of v1Wire) {
    const ym = offer.d.slice(0, 7);
    countsByMonth.set(ym, (countsByMonth.get(ym) ?? 0) + 1);
  }
  assert.equal(countsByMonth.size, 12);
  for (const ym of months) {
    assert.equal(countsByMonth.get(ym), 10, `Expected 10 offers for ${ym}`);
  }

  // With v1CompatibleOnly: false, fly.pl offers are eligible too.
  const allHostsWire = buildLegacyV1Snapshot(offers, {
    todayIso: TODAY,
    snapshotCap: 120,
    v1CompatibleOnly: false,
  });
  assert.equal(allHostsWire.some((o) => o.sh === 'fly.pl'), true);
});

test('holidaysLocalDb iterateStagedOffersForOrigin streams batches via rowid cursor', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    const batch = Array.from({ length: 5 }, (_, idx) =>
      makeOffer({ sourceOfferId: `stream-${idx}`, originIata: 'WAW' }),
    );
    stageRawOfferBatch(db.sqlite, batch);
    assert.equal(countStagedOffers(db.sqlite), 5);
    assert.equal(countStagedOffers(db.sqlite, 'WAW'), 5);

    const chunks = [...iterateStagedOffersForOrigin(db.sqlite, 'WAW', 2)];
    assert.deepEqual(
      chunks.map((c) => c.length),
      [2, 2, 1],
    );
    assert.equal(chunks.flat().length, 5);
  } finally {
    db.close();
  }
});

test('holidays-cdn-server serves gzip, gunzip fallback, 304 ETag, HEAD, CORS, healthz, and rejects traversal', async () => {
  const serverModuleUrl = pathToFileURL(
    join(import.meta.dirname, '..', '..', 'admin', 'vps', 'holidays-cdn-server.mjs'),
  ).href;
  const { createHolidaysCdnServer } = (await import(serverModuleUrl)) as {
    createHolidaysCdnServer: (options: { cdnDir: string }) => Server;
  };
  const dir = mkdtempSync(join(tmpdir(), 'panperyskop-cdn-http-'));
  const publisher = new LocalStaticCdnPublisher({ cdnDir: dir });
  const catalogPayload = { v: 2, gen: 'gen99', hotels: [] };
  const manifestPayload = { v: 2, gen: 'gen99', catalogPath: 'v2/hotels/catalog.gen99.json' };
  await publisher.publishGeneration('gen99', [
    ['v2/hotels/catalog.gen99.json', JSON.stringify(catalogPayload)],
    ['manifest.json', JSON.stringify(manifestPayload)],
  ]);

  const server = createHolidaysCdnServer({ cdnDir: dir });
  await new Promise<void>((resolvePromise) => server.listen(0, '127.0.0.1', () => resolvePromise()));
  const { port } = server.address() as AddressInfo;

  try {
    const health = await rawHttpGet(port, '/healthz');
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body.toString('utf8')), { ok: true, manifest: true });

    // 200 gzip on immutable v2 artifact.
    const gzRes = await rawHttpGet(port, '/v2/hotels/catalog.gen99.json', 'GET', {
      'Accept-Encoding': 'gzip, deflate',
    });
    assert.equal(gzRes.status, 200);
    assert.equal(gzRes.headers['content-encoding'], 'gzip');
    assert.equal(gzRes.headers['cache-control'], IMMUTABLE_CACHE_CONTROL);
    assert.equal(gzRes.headers['access-control-allow-origin'], '*');
    assert.ok(typeof gzRes.headers.etag === 'string');
    assert.deepEqual(JSON.parse(gunzipSync(gzRes.body).toString('utf8')), catalogPayload);

    // 304 Not Modified via If-None-Match.
    const notMod = await rawHttpGet(port, '/v2/hotels/catalog.gen99.json', 'GET', {
      'Accept-Encoding': 'gzip',
      'If-None-Match': String(gzRes.headers.etag),
    });
    assert.equal(notMod.status, 304);
    assert.equal(notMod.body.byteLength, 0);

    // Plain gunzip fallback when client does not accept gzip.
    const plainRes = await rawHttpGet(port, '/v2/hotels/catalog.gen99.json', 'GET', {
      'Accept-Encoding': 'identity',
    });
    assert.equal(plainRes.status, 200);
    assert.equal(plainRes.headers['content-encoding'], undefined);
    assert.deepEqual(JSON.parse(plainRes.body.toString('utf8')), catalogPayload);

    // Manifest Cache-Control + HEAD + OPTIONS + 405.
    const manifestHead = await rawHttpGet(port, '/manifest.json', 'HEAD', {
      'Accept-Encoding': 'gzip',
    });
    assert.equal(manifestHead.status, 200);
    assert.equal(manifestHead.headers['cache-control'], MANIFEST_CACHE_CONTROL);
    assert.equal(manifestHead.body.byteLength, 0);

    const optRes = await rawHttpGet(port, '/manifest.json', 'OPTIONS');
    assert.equal(optRes.status, 204);
    assert.equal(optRes.headers['access-control-allow-methods'], 'GET, HEAD, OPTIONS');

    const postRes = await rawHttpGet(port, '/manifest.json', 'POST');
    assert.equal(postRes.status, 405);

    // Path traversal & invalid paths rejected with 400 or 404.
    const traversalPaths = [
      '/../etc/passwd',
      '/v2/../../etc/passwd',
      '/%2e%2e/manifest.json',
      '/v2/%2e%2e/manifest.json',
      '/v2/hotels/..%2f..%2fetc/passwd',
      '/v2/hotels/bad%5cpath.json',
      '/etc/passwd',
    ];
    for (const badPath of traversalPaths) {
      const badRes = await rawHttpGet(port, badPath);
      assert.ok(
        badRes.status === 400 || badRes.status === 404,
        `Expected 400/404 for ${badPath}, got ${badRes.status}`,
      );
    }
  } finally {
    await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    rmSync(dir, { recursive: true, force: true });
  }
});
