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
  HOLIDAY_TIER1_ORIGIN_CODES,
  HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE,
  HOLIDAY_V2_SINGLE_SHARD_KEY_RE,
  v2AggregateTermsPath,
  type HolidayOfferWire,
  type HolidayV2Catalog,
  type HolidayV2Manifest,
  type HolidayV2OriginManifestEntry,
  type HolidayV2TermsShard,
} from '../src/config/holidays';
import { HOLIDAY_SIGNAL_MULTI_SOURCE } from '../src/config/holidaySignals';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../src/holidays/provider';
import { DreamtoursProvider } from '../src/holidays/providers/dreamtoursProvider';
import { FlyProvider } from '../src/holidays/providers/flyProvider';
import { RainbowProvider } from '../src/holidays/providers/rainbowProvider';
import { WakacjeTuiProvider } from '../src/holidays/providers/wakacjeTuiProvider';
import type { HolidayRawOffer, HolidaySourceHost } from '../src/holidays/types';
import {
  LocalStaticCdnPublisher,
  R2SigV4CdnPublisher,
  type HolidayCdnPublisher,
} from '../src/holidays/infra/cdnPublisher';
import {
  collectHolidayV2Artifacts,
  decodeV2OfferUrl,
  iterateHolidayV2ArtifactsFromSource,
  LEGACY_V1_ALLOWED_HOSTS,
  type HolidayV2OfferSource,
} from '../src/holidays/v2';
import {
  openHolidaysLocalDb,
  stageScoredOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import type { HolidayScoredOffer } from '../src/holidays/types';
import { fetchHolidayV2SeoSummary } from '../src/seo/infra/apiClient';
import {
  ALL_HOLIDAY_AIRPORT_CODES,
  createPlanBProviderLanes,
  createSqliteV2OfferSource,
  resolvePlanMode,
  resolveProviderLanes,
  runHolidaysJob,
  shouldSkipV2Publish,
  type HolidaysJobOptions,
} from '../src/seed/executors/vps/holidaysJob';

const TODAY_ISO = '2027-05-01';
const BASE_NOW_MS = Date.parse('2027-05-01T04:20:00Z');
const FLY_TOKEN_PREFIX = 'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w';

interface RawHttpResult {
  status: number;
  headers: Record<string, string | string[] | undefined>;
  body: Buffer;
}

interface RecordedWorkerCall {
  method: string;
  path: string;
  body: Record<string, unknown> | null;
}

interface GiataShardObservation {
  flags: number;
  pricePln: number;
  operatorCount: number;
}

function makeRawOffer(
  overrides: Partial<HolidayRawOffer> & {
    sourceHost: HolidaySourceHost;
    sourceOfferId: string;
    originIata: string;
    departureDate: string;
  },
): HolidayRawOffer {
  const token = `${FLY_TOKEN_PREFIX}_${overrides.sourceOfferId}`;
  return {
    hotelKey: `hotel-${overrides.sourceOfferId}`,
    hotelName: `Hotel ${overrides.sourceOfferId}`,
    country: 'Egipt',
    region: 'Hurghada',
    city: 'Hurghada',
    tourOperator: 'Coral Travel',
    operatorCode: 'CORA',
    stars: 4,
    rating5: 4.5,
    reviewsCount: 180,
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2600,
    operatorRefPln: null,
    imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/HRG/main.webp@webp',
    offerUrl: `https://fly.pl/wycieczka/egipt,hurghada/hotel-alpha/${token}/`,
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'hurghada',
    ...overrides,
  };
}

function createStaticProvider(
  host: HolidaySourceHost,
  offers: readonly HolidayRawOffer[],
  completedOrigins: readonly string[],
  delayMs = 0,
  events?: string[],
): HolidayProvider {
  return {
    host,
    async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
      events?.push(`start:${host}`);
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
      if (offers.length > 0) ctx.onOfferBatch([...offers]);
      events?.push(`end:${host}`);
      return {
        host,
        requestsSent: Math.max(1, completedOrigins.length),
        offersEmitted: offers.length,
        wafBlocked: false,
        errors: [],
        completedOrigins: [...completedOrigins],
      };
    },
  };
}

function buildFlyCorpus(): HolidayRawOffer[] {
  const tokenMatched = `${FLY_TOKEN_PREFIX}_DISTRICT_MATCHED_01`;
  const tokenWaw = `${FLY_TOKEN_PREFIX}_WAW_MAY_ALPHA_01`;
  const tokenBer = `${FLY_TOKEN_PREFIX}_BER_JUL_BETA_02`;
  const tokenPrg = `${FLY_TOKEN_PREFIX}_PRG_AUG_GAMMA_03`;
  return [
    makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: tokenMatched,
      hotelKey: '189516',
      hotelName: 'The District Hotel',
      country: 'Malta',
      region: 'Wyspa Malta',
      city: "St. Julian's",
      tourOperator: 'Top Touristik',
      operatorCode: 'TOPT',
      stars: 3,
      rating5: 4.3,
      reviewsCount: 142,
      originIata: 'POZ',
      departureDate: '2027-07-15',
      pricePln: 2399,
      giataCode: '648529',
      regionCluster: 'wyspa malta',
      offerUrl: `https://fly.pl/wycieczka/malta,wyspa-malta,st-julians/the-district/${tokenMatched}/`,
      imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA14/67f4ec.webp@webp',
    }),
    makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: tokenWaw,
      hotelKey: '200101',
      hotelName: 'Sunrise Royal Makadi',
      country: 'Egipt',
      region: 'Hurghada',
      originIata: 'WAW',
      departureDate: '2027-05-04',
      pricePln: 2799,
      offerUrl: `https://fly.pl/wycieczka/egipt,hurghada/sunrise-royal-makadi/${tokenWaw}/`,
    }),
    makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: tokenBer,
      hotelKey: '200102',
      hotelName: 'Miramare Beach',
      country: 'Turcja',
      region: 'Riwiera Turecka',
      originIata: 'BER',
      departureDate: '2027-07-14',
      pricePln: 2950,
      regionCluster: 'riwiera turecka',
      offerUrl: `https://fly.pl/wycieczka/turcja,riwiera-turecka/miramare-beach/${tokenBer}/`,
    }),
    makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: tokenPrg,
      hotelKey: '200103',
      hotelName: 'Atlantica Caldera',
      country: 'Grecja',
      region: 'Kreta',
      originIata: 'PRG',
      departureDate: '2027-08-25',
      pricePln: 3120,
      regionCluster: 'kreta',
      offerUrl: `https://fly.pl/wycieczka/grecja,kreta/atlantica-caldera/${tokenPrg}/`,
    }),
    makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: 'BLOCKED_TESTER_01',
      hotelKey: '999999',
      hotelName: 'Blocked Tester Hotel',
      originIata: 'WAW',
      departureDate: '2027-07-10',
      pricePln: 999,
      offerUrl: 'https://fbsmaster.fly.pl/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA',
    }),
  ];
}

function buildRainbowCorpus(): HolidayRawOffer[] {
  return [
    makeRawOffer({
      sourceHost: 'r.pl',
      sourceOfferId: '1335_13400-WAW-20270605-7-all_inclusive',
      hotelKey: '1335_13400',
      hotelName: 'Hilton Nubian',
      country: 'Egipt',
      region: 'Marsa Alam',
      city: null,
      tourOperator: 'Rainbow',
      operatorCode: 'RNBW',
      stars: 5,
      rating5: 4.5,
      reviewsCount: 329,
      originIata: 'WAW',
      departureDate: '2027-06-05',
      pricePln: 3290,
      regionCluster: 'marsa alam',
      imageUrl: 'https://grafiki.r.pl/hotel/1335/hilton-nubian-165637.jpg',
      offerUrl: 'https://r.pl/marsa-alam-wczasy/hilton-nubian',
    }),
    makeRawOffer({
      sourceHost: 'r.pl',
      sourceOfferId: '2450_15000-POZ-20270922-7-hb',
      hotelKey: '2450_15000',
      hotelName: 'Mitsis Faliraki',
      country: 'Grecja',
      region: 'Rodos',
      city: null,
      tourOperator: 'Rainbow',
      operatorCode: 'RNBW',
      stars: 5,
      rating5: 4.6,
      reviewsCount: 215,
      originIata: 'POZ',
      departureDate: '2027-09-22',
      boardGroup: 'hb',
      boardDesc: 'Śniadania i obiadokolacje',
      pricePln: 2890,
      regionCluster: 'rodos',
      imageUrl: 'https://static.r.pl/hotels/2450/main.jpg',
      offerUrl: 'https://r.pl/rodos-wczasy/mitsis-faliraki',
    }),
  ];
}

function buildDreamtoursCorpus(): HolidayRawOffer[] {
  return [
    makeRawOffer({
      sourceHost: 'dreamtours.pl',
      sourceOfferId: 'giata_648529-POZ-20270715-7-all_inclusive-ITAK',
      hotelKey: 'giata:648529',
      hotelName: 'The District',
      country: 'Malta',
      region: 'St Julian S',
      city: "St. Julian's",
      tourOperator: 'Itaka',
      operatorCode: 'ITAK',
      stars: 3,
      rating5: 4.2,
      reviewsCount: 179,
      originIata: 'POZ',
      departureDate: '2027-07-15',
      pricePln: 2599,
      giataCode: '648529',
      regionCluster: 'st julian s',
      imageUrl: 'https://cdn.dreamtours.pl/img/hotels/merlinx/189516/the-district-basen.webp',
      offerUrl: 'https://dreamtours.pl/wakacje/malta,st-julian-s,the-district/648529',
    }),
    makeRawOffer({
      sourceHost: 'dreamtours.pl',
      sourceOfferId: 'giata_777001-BER-20270724-7-all_inclusive-OREX',
      hotelKey: 'giata:777001',
      hotelName: 'Delphin Imperial',
      country: 'Turcja',
      region: 'Riwiera Turecka',
      city: 'Antalya',
      tourOperator: 'Orex Travel',
      operatorCode: 'OREX',
      stars: 5,
      rating5: 4.8,
      reviewsCount: 640,
      originIata: 'BER',
      departureDate: '2027-07-24',
      pricePln: 4150,
      giataCode: '777001',
      regionCluster: 'riwiera turecka',
      imageUrl: 'https://cdn.dreamtours.pl/img/hotels/merlinx/777001/delphin-imperial.webp',
      offerUrl: 'https://dreamtours.pl/wakacje/turcja,riwiera-turecka,delphin-imperial/777001',
    }),
  ];
}

function buildWakacjeTuiOffersForOrigin(originIata: string, originIndex: number): HolidayRawOffer[] {
  const dates = ['2027-05-08', '2027-06-14', '2027-07-26'];
  return dates.map((departureDate, monthIndex) => {
    const idNum = 500000 + originIndex * 100 + monthIndex;
    return makeRawOffer({
      sourceHost: 'wakacje.pl',
      sourceOfferId: `${idNum}`,
      hotelKey: `${idNum}`,
      hotelName: `TUI Blue ${originIata} ${monthIndex + 1}`,
      country: 'Grecja',
      region: 'Kreta',
      city: 'Heraklion',
      tourOperator: 'TUI',
      operatorCode: 'TUI',
      stars: 4,
      rating5: 4.4,
      reviewsCount: 240,
      originIata,
      departureDate,
      pricePln: 2700 + originIndex * 40 + monthIndex * 50,
      regionCluster: 'kreta',
      imageUrl: `https://i.wakacje.pl/no-index/hotel/tui-blue-${idNum}.jpg`,
      offerUrl: `https://www.wakacje.pl/oferty/grecja/kreta/tui-blue-${idNum}.html`,
    });
  });
}

function buildWakacjeTuiCorpus(origins: readonly string[]): HolidayRawOffer[] {
  return origins.flatMap((origin, idx) => buildWakacjeTuiOffersForOrigin(origin, idx));
}

function rawHttpGet(
  port: number,
  path: string,
  headers: Record<string, string> = {},
): Promise<RawHttpResult> {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest({ host: '127.0.0.1', port, path, method: 'GET', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolvePromise({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks),
        });
      });
    });
    req.on('error', rejectPromise);
    req.end();
  });
}

async function fetchGzipJson<T>(
  port: number,
  path: string,
): Promise<{ status: number; json: T; rawText: string }> {
  const res = await rawHttpGet(port, path, { 'Accept-Encoding': 'gzip' });
  assert.equal(res.status, 200, `Expected 200 for ${path}, got ${res.status}`);
  assert.equal(res.headers['content-encoding'], 'gzip', `Expected gzip for ${path}`);
  const rawText = gunzipSync(res.body).toString('utf8');
  return { status: res.status, json: JSON.parse(rawText) as T, rawText };
}

async function startCdnServer(cdnDir: string): Promise<{ server: Server; port: number }> {
  const serverModuleUrl = pathToFileURL(
    join(import.meta.dirname, '..', '..', 'admin', 'vps', 'holidays-cdn-server.mjs'),
  ).href;
  const mod = (await import(serverModuleUrl)) as {
    createHolidaysCdnServer: (options: { cdnDir: string }) => Server;
  };
  const server = mod.createHolidaysCdnServer({ cdnDir });
  await new Promise<void>((resolvePromise) => {
    server.listen(0, '127.0.0.1', () => resolvePromise());
  });
  const port = (server.address() as AddressInfo).port;
  return { server, port };
}

function createWorkerFetchMock(
  calls: RecordedWorkerCall[],
  previousState: Array<{ origin_code: string; offer_count: number }> = [],
): typeof fetch {
  return async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(rawUrl);
    const method = init?.method ?? 'GET';
    const body = typeof init?.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : null;
    calls.push({ method, path: parsed.pathname, body });
    if (parsed.pathname === '/admin/holidays/state') {
      return new Response(JSON.stringify({ origins: previousState }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
}

function extractUploadedOffersForOrigin(
  calls: readonly RecordedWorkerCall[],
  originCode: string,
): HolidayOfferWire[] {
  const prefix = `/admin/holidays/origins/${originCode}/chunks/`;
  return calls
    .filter((call) => call.method === 'POST' && call.path.startsWith(prefix))
    .flatMap((call) => (Array.isArray(call.body?.offers) ? (call.body.offers as HolidayOfferWire[]) : []));
}

function collectDecodedTermUrls(
  shard: HolidayV2TermsShard,
  catalog: HolidayV2Catalog,
): string[] {
  return shard.u.map((token, idx) => {
    const host = catalog.sources[shard.src[idx]];
    const hotelSlug = catalog.hotels[shard.h[idx]][8];
    const decoded = decodeV2OfferUrl(host, hotelSlug, token);
    assert.ok(decoded, `Failed to decode v2 URL for host=${host} slug=${hotelSlug} token=${token}`);
    return decoded;
  });
}

function findGiataObservationInShard(
  shard: HolidayV2TermsShard,
  catalog: HolidayV2Catalog,
  hotelId: string,
): GiataShardObservation | null {
  const idx = shard.h.findIndex((hIdx) => catalog.hotels[hIdx][0] === hotelId);
  if (idx < 0) return null;
  return {
    flags: shard.fl[idx],
    pricePln: shard.z[idx],
    operatorCount: shard.oc[idx],
  };
}

function buildExpectedActiveUrls(
  flyOffers: readonly HolidayRawOffer[],
  rainbowOffers: readonly HolidayRawOffer[],
  dreamtoursOffers: readonly HolidayRawOffer[],
  tuiOffers: readonly HolidayRawOffer[],
): Set<string> {
  return new Set([
    ...flyOffers
      .filter((offer) => !offer.offerUrl.includes('fbsmaster'))
      .map((offer) => offer.offerUrl),
    ...rainbowOffers.map((offer) => offer.offerUrl),
    ...dreamtoursOffers
      .filter((offer) => offer.giataCode !== '648529')
      .map((offer) => offer.offerUrl),
    ...tuiOffers.map((offer) => offer.offerUrl),
  ]);
}

function requireOriginEntry(
  manifest: HolidayV2Manifest,
  code: string,
): HolidayV2OriginManifestEntry {
  const entry = manifest.origins.find((origin) => origin.code === code);
  assert.ok(entry, `Missing origin ${code} in manifest`);
  return entry;
}

function assertManifestStructure(
  manifest: HolidayV2Manifest,
  expectedOffers: number,
  expectedHotels: number,
): HolidayV2OriginManifestEntry {
  assert.equal(manifest.v, 2);
  assert.equal(manifest.gen, 'gen1');
  assert.equal(manifest.totalOffers, expectedOffers);
  assert.equal(manifest.totalHotels, expectedHotels);
  assert.deepEqual(manifest.activeSources, ['fly.pl', 'dreamtours.pl', 'r.pl', 'wakacje.pl']);

  const allEntry = requireOriginEntry(manifest, 'ALL');
  const pl15Entry = requireOriginEntry(manifest, 'PL15');
  const pozEntry = requireOriginEntry(manifest, 'POZ');
  const berEntry = requireOriginEntry(manifest, 'BER');
  const prgEntry = requireOriginEntry(manifest, 'PRG');

  assert.equal(allEntry.offerCount, expectedOffers);
  assert.equal(pl15Entry.offerCount, expectedOffers - 3);
  assert.equal(berEntry.offerCount, 2);
  assert.equal(prgEntry.offerCount, 1);
  assert.ok(allEntry.termShards.length >= 5);
  allEntry.termShards.forEach((key) => assert.match(key, HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE));
  pl15Entry.termShards.forEach((key) => assert.match(key, HOLIDAY_V2_AGGREGATE_SHARD_KEY_RE));
  pozEntry.termShards.forEach((key) => assert.match(key, HOLIDAY_V2_SINGLE_SHARD_KEY_RE));
  return allEntry;
}

function assertCatalogSanitized(catalog: HolidayV2Catalog, rawText: string): void {
  assert.equal(rawText.includes('public_url'), false);
  assert.equal(rawText.includes('fbsmaster'), false);
  assert.equal(rawText.includes('/tester/'), false);
  const giataHotel = catalog.hotels.find((tuple) => tuple[0] === 'giata:648529');
  assert.ok(giataHotel, 'Expected GIATA-merged hotel giata:648529 in catalog');
  assert.equal(giataHotel[8], 'malta,wyspa-malta,st-julians/the-district');
  assert.equal(rawText.includes(`${FLY_TOKEN_PREFIX}_DISTRICT_MATCHED_01`), false);
}

async function fetchAndDecodeAllTermShards(
  port: number,
  allEntry: HolidayV2OriginManifestEntry,
  catalog: HolidayV2Catalog,
): Promise<{ decodedUrls: Set<string>; giataObs: GiataShardObservation | null }> {
  const decodedUrls = new Set<string>();
  let giataObs: GiataShardObservation | null = null;
  for (const shardKey of allEntry.termShards) {
    const yearMonth = shardKey.slice(0, 7);
    const decade = Number(shardKey.slice(-1)) as 1 | 2 | 3;
    const shardPath = `/${v2AggregateTermsPath('ALL', yearMonth, decade, 'gen1')}`;
    const shardRes = await fetchGzipJson<HolidayV2TermsShard>(port, shardPath);
    collectDecodedTermUrls(shardRes.json, catalog).forEach((url) => decodedUrls.add(url));
    giataObs = findGiataObservationInShard(shardRes.json, catalog, 'giata:648529') ?? giataObs;
  }
  return { decodedUrls, giataObs };
}

function assertTier1LegacyUpload(
  workerCalls: readonly RecordedWorkerCall[],
  committedOrigins: readonly string[],
  tier1Code: string,
): void {
  assert.ok(committedOrigins.includes(tier1Code), `Expected legacy v1 commit for ${tier1Code}`);
  const uploaded = extractUploadedOffersForOrigin(workerCalls, tier1Code);
  assert.equal(uploaded.length, 3);
  assert.deepEqual(
    new Set(uploaded.map((offer) => offer.d.slice(0, 7))),
    new Set(['2027-05', '2027-06', '2027-07']),
  );
  uploaded.forEach((offer) => {
    assert.ok(LEGACY_V1_ALLOWED_HOSTS.has(offer.sh));
    assert.equal(offer.u.includes('fbsmaster'), false);
  });
}

function assertLegacyV1Uploads(workerCalls: readonly RecordedWorkerCall[]): void {
  const committedOrigins = workerCalls
    .filter((call) => call.method === 'POST' && call.path.endsWith('/commit'))
    .map((call) => call.path.split('/')[4]);
  assert.ok(committedOrigins.includes('ALL'));
  HOLIDAY_TIER1_ORIGIN_CODES.forEach((code) =>
    assertTier1LegacyUpload(workerCalls, committedOrigins, code),
  );
  assert.equal(extractUploadedOffersForOrigin(workerCalls, 'ALL').length, 18);
  assert.equal(
    workerCalls.some((call) => call.method === 'POST' && call.path === '/admin/holidays/manifest'),
    true,
  );
}

async function assertGenerationRotation(
  port: number,
  baseOpts: HolidaysJobOptions,
): Promise<void> {
  const run2 = await runHolidaysJob({
    ...baseOpts,
    nowMs: BASE_NOW_MS + 3_600_000,
    v2Generation: 'gen2',
  });
  assert.equal(run2.v2Publish?.generation, 'gen2');
  assert.equal(run2.v2Prune?.deletedCount, 0);

  const run3 = await runHolidaysJob({
    ...baseOpts,
    nowMs: BASE_NOW_MS + 7_200_000,
    v2Generation: 'gen3',
  });
  assert.equal(run3.v2Publish?.generation, 'gen3');
  assert.equal(run3.v2Prune?.deletedCount, 0);

  const run4 = await runHolidaysJob({
    ...baseOpts,
    nowMs: BASE_NOW_MS + 10_800_000,
    v2Generation: 'gen4',
  });
  assert.equal(run4.v2Publish?.generation, 'gen4');
  assert.equal(run4.v2Prune?.deletedCount, 0);
  assert.equal((await rawHttpGet(port, '/v2/hotels/catalog.gen1.json')).status, 200);
  assert.equal((await rawHttpGet(port, '/v2/hotels/catalog.gen4.json')).status, 200);

  const run5 = await runHolidaysJob({
    ...baseOpts,
    nowMs: BASE_NOW_MS + 14_400_000,
    v2Generation: 'gen5',
  });
  assert.equal(run5.v2Publish?.generation, 'gen5');
  assert.ok((run5.v2Prune?.deletedCount ?? 0) > 0);
  assert.ok(run5.v2Prune?.deletedPaths.some((path) => path.includes('.gen1.json')));
  assert.equal((await rawHttpGet(port, '/v2/hotels/catalog.gen1.json')).status, 404);
  assert.equal((await rawHttpGet(port, '/v2/hotels/catalog.gen2.json')).status, 200);
  assert.equal((await rawHttpGet(port, '/v2/hotels/catalog.gen3.json')).status, 200);
  assert.equal((await rawHttpGet(port, '/v2/hotels/catalog.gen4.json')).status, 200);
  assert.equal((await rawHttpGet(port, '/v2/hotels/catalog.gen5.json')).status, 200);
  const latestManifest = await fetchGzipJson<HolidayV2Manifest>(port, '/manifest.json');
  assert.equal(latestManifest.json.gen, 'gen5');
}

async function assertServedE2eArtifacts(
  port: number,
  baseOpts: HolidaysJobOptions,
  expectedUrls: ReadonlySet<string>,
  workerCalls: readonly RecordedWorkerCall[],
): Promise<void> {
  const manifestRes = await fetchGzipJson<HolidayV2Manifest>(port, '/manifest.json');
  const allEntry = assertManifestStructure(manifestRes.json, 25, 25);

  const catalogRes = await fetchGzipJson<HolidayV2Catalog>(port, `/${manifestRes.json.catalogPath}`);
  assertCatalogSanitized(catalogRes.json, catalogRes.rawText);

  const { decodedUrls, giataObs } = await fetchAndDecodeAllTermShards(
    port,
    allEntry,
    catalogRes.json,
  );
  assert.deepEqual(decodedUrls, expectedUrls);
  assert.ok(giataObs);
  assert.equal(giataObs.pricePln, 2399);
  assert.equal(giataObs.operatorCount, 2);
  assert.ok((giataObs.flags & HOLIDAY_SIGNAL_MULTI_SOURCE) !== 0);

  const seoWarnings: string[] = [];
  const seoSummary = await fetchHolidayV2SeoSummary({
    cdnBase: `http://127.0.0.1:${port}`,
    warnings: seoWarnings,
  });
  assert.deepEqual(seoWarnings, []);
  assert.ok(seoSummary);
  assert.equal(seoSummary.gen, 'gen1');
  assert.equal(seoSummary.totalOffers, 25);
  assert.equal(seoSummary.totalHotels, 25);
  assert.deepEqual(seoSummary.activeSources, ['fly.pl', 'dreamtours.pl', 'r.pl', 'wakacje.pl']);
  assert.equal(seoSummary.byOrigin.BER.offerCount, 2);
  assert.equal(seoSummary.byOrigin.PRG.offerCount, 1);

  assertLegacyV1Uploads(workerCalls);
  await assertGenerationRotation(port, baseOpts);
}

function createR2MockFetch(
  r2Objects: Map<string, Buffer>,
  r2DeletedKeys: string[],
): typeof fetch {
  return async (input, init) => {
    const rawUrl = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const parsed = new URL(rawUrl);
    const method = init?.method ?? 'GET';
    const key = parsed.pathname.replace(/^\/panperyskop-holidays\/?/, '');
    if (method === 'PUT') {
      r2Objects.set(key, Buffer.from(init?.body as Uint8Array));
      return new Response(null, { status: 200 });
    }
    if (method === 'DELETE') {
      r2Objects.delete(key);
      r2DeletedKeys.push(key);
      return new Response(null, { status: 204 });
    }
    const keysXml = [...r2Objects.keys()]
      .filter((item) => item.startsWith('v2/'))
      .map((item) => `<Contents><Key>${item}</Key></Contents>`)
      .join('');
    return new Response(`<ListBucketResult><IsTruncated>false</IsTruncated>${keysXml}</ListBucketResult>`, {
      status: 200,
    });
  };
}

test('Plan B provider lanes configure 2-host concurrency (Fly in Lane A, Rainbow->Dreamtours->WakacjeTui sequentially in Lane B)', async () => {
  assert.equal(resolvePlanMode(undefined), 'plan_b');
  assert.equal(resolvePlanMode('plan_b'), 'plan_b');
  assert.equal(resolvePlanMode('plan_a'), 'plan_a');

  const defaultLanes = createPlanBProviderLanes('plan_b');
  assert.equal(defaultLanes.laneA.length, 1);
  assert.ok(defaultLanes.laneA[0] instanceof FlyProvider);
  assert.equal(defaultLanes.laneB.length, 3);
  assert.ok(defaultLanes.laneB[0] instanceof RainbowProvider);
  assert.ok(defaultLanes.laneB[1] instanceof DreamtoursProvider);
  assert.ok(defaultLanes.laneB[2] instanceof WakacjeTuiProvider);

  const customEvents: string[] = [];
  const lanes = {
    laneA: [createStaticProvider('fly.pl', [], ['WAW'], 35, customEvents)],
    laneB: [
      createStaticProvider('r.pl', [], ['WAW'], 15, customEvents),
      createStaticProvider('dreamtours.pl', [], ['WAW'], 15, customEvents),
      createStaticProvider('wakacje.pl', [], ['WAW'], 15, customEvents),
    ],
  };
  const resolved = resolveProviderLanes({
    baseUrl: '',
    token: '',
    dbPath: ':memory:',
    todayIso: TODAY_ISO,
    nowMs: BASE_NOW_MS,
    dryRun: true,
    skipImageHead: true,
    snitchEnv: {},
    providers: lanes,
  });
  assert.equal(resolved.laneA.length, 1);
  assert.equal(resolved.laneB.length, 3);

  await runHolidaysJob({
    baseUrl: '',
    token: '',
    dbPath: ':memory:',
    todayIso: TODAY_ISO,
    nowMs: BASE_NOW_MS,
    dryRun: true,
    skipImageHead: true,
    snitchEnv: {},
    providers: lanes,
  });

  assert.ok(customEvents.indexOf('start:fly.pl') < customEvents.indexOf('end:r.pl'));
  assert.ok(customEvents.indexOf('end:r.pl') < customEvents.indexOf('start:dreamtours.pl'));
  assert.ok(customEvents.indexOf('end:dreamtours.pl') < customEvents.indexOf('start:wakacje.pl'));
});

test('holidaysJob E2E: multi-source GIATA dedup, local CDN server, SEO summary, legacy v1 stratification, and gen-4 pruning', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-e2e-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');

  const flyOffers = buildFlyCorpus();
  const rainbowOffers = buildRainbowCorpus();
  const dreamtoursOffers = buildDreamtoursCorpus();
  const tuiOffers = buildWakacjeTuiCorpus(HOLIDAY_TIER1_ORIGIN_CODES);

  const providers = {
    laneA: [createStaticProvider('fly.pl', flyOffers, ALL_HOLIDAY_AIRPORT_CODES)],
    laneB: [
      createStaticProvider('r.pl', rainbowOffers, ['WAW', 'POZ']),
      createStaticProvider('dreamtours.pl', dreamtoursOffers, ['POZ', 'BER']),
      createStaticProvider('wakacje.pl', tuiOffers, HOLIDAY_TIER1_ORIGIN_CODES),
    ],
  };

  const workerCalls: RecordedWorkerCall[] = [];
  const baseOpts: HolidaysJobOptions = {
    baseUrl: 'https://api.panperyskop.app',
    token: 'e2e-vps-token',
    dbPath,
    todayIso: TODAY_ISO,
    nowMs: BASE_NOW_MS,
    dryRun: false,
    skipImageHead: true,
    enableLegacyV1Upload: true,
    snitchEnv: {},
    fetchImpl: createWorkerFetchMock(workerCalls),
    providers,
    cdnEnv: {
      HOLIDAYS_CDN_MODE: 'local',
      HOLIDAYS_CDN_DIR: cdnDir,
    },
    v2Generation: 'gen1',
  };

  const run1 = await runHolidaysJob(baseOpts);
  assert.equal(run1.wafBlocked, false);
  assert.equal(run1.originErrors.length, 0);
  assert.equal(run1.v2Publish?.generation, 'gen1');
  assert.equal(run1.v2Publish?.manifestPublished, true);
  assert.equal(run1.v2Prune?.deletedCount, 0);

  const expectedUrls = buildExpectedActiveUrls(flyOffers, rainbowOffers, dreamtoursOffers, tuiOffers);
  const { server, port } = await startCdnServer(cdnDir);
  try {
    await assertServedE2eArtifacts(port, baseOpts, expectedUrls, workerCalls);
  } finally {
    await new Promise<void>((resolvePromise) => server.close(() => resolvePromise()));
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('holidaysJob respects legacy v1 ALL Tier-1 guard while still publishing v2 shards to R2SigV4CdnPublisher', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-r2-'));
  const dbPath = join(workDir, 'holidays.sqlite');

  const partialTier1 = HOLIDAY_TIER1_ORIGIN_CODES.filter((code) => code !== 'POZ');
  const providers = {
    laneA: [createStaticProvider('fly.pl', buildFlyCorpus(), ALL_HOLIDAY_AIRPORT_CODES)],
    laneB: [createStaticProvider('wakacje.pl', buildWakacjeTuiCorpus(partialTier1), partialTier1)],
  };

  const workerCalls: RecordedWorkerCall[] = [];
  const r2Objects = new Map<string, Buffer>();
  const r2DeletedKeys: string[] = [];

  const r2Publisher = new R2SigV4CdnPublisher({
    accountId: 'test-account',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'test-key-id',
    secretAccessKey: 'test-secret-key',
    fetchImpl: createR2MockFetch(r2Objects, r2DeletedKeys),
    now: () => new Date(BASE_NOW_MS),
  });

  try {
    const baseOpts: HolidaysJobOptions = {
      baseUrl: 'https://api.panperyskop.app',
      token: 'e2e-vps-token',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      enableLegacyV1Upload: true,
      snitchEnv: {},
      fetchImpl: createWorkerFetchMock(workerCalls),
      providers,
      cdnPublisher: r2Publisher,
    };

    const run1 = await runHolidaysJob({ ...baseOpts, v2Generation: 'r2g1' });
    assert.equal(run1.v2Publish?.generation, 'r2g1');
    assert.equal(run1.v2Publish?.manifestPublished, true);
    assert.equal(
      workerCalls.some((call) => call.path === '/admin/holidays/origins/ALL/commit'),
      false,
    );
    assert.equal(
      workerCalls.some((call) => call.path === '/admin/holidays/manifest'),
      false,
    );

    await runHolidaysJob({ ...baseOpts, nowMs: BASE_NOW_MS + 3_600_000, v2Generation: 'r2g2' });
    await runHolidaysJob({ ...baseOpts, nowMs: BASE_NOW_MS + 7_200_000, v2Generation: 'r2g3' });
    await runHolidaysJob({ ...baseOpts, nowMs: BASE_NOW_MS + 10_800_000, v2Generation: 'r2g4' });
    assert.equal(r2Objects.has('v2/hotels/catalog.r2g1.json'), true);

    const run5 = await runHolidaysJob({
      ...baseOpts,
      nowMs: BASE_NOW_MS + 14_400_000,
      v2Generation: 'r2g5',
    });
    assert.ok((run5.v2Prune?.deletedCount ?? 0) > 0);
    assert.ok(r2DeletedKeys.some((key) => key.includes('.r2g1.json')));
    assert.equal(r2Objects.has('v2/hotels/catalog.r2g1.json'), false);
    assert.equal(r2Objects.has('v2/hotels/catalog.r2g2.json'), true);
    assert.equal(r2Objects.has('v2/hotels/catalog.r2g3.json'), true);
    assert.equal(r2Objects.has('v2/hotels/catalog.r2g4.json'), true);
    assert.equal(r2Objects.has('v2/hotels/catalog.r2g5.json'), true);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

function buildBulkFlyOffers(count: number): HolidayRawOffer[] {
  const dates = ['2027-05-05', '2027-06-15', '2027-07-25', '2027-08-12'];
  const origins = ['WAW', 'KTW', 'POZ', 'BER'];
  return Array.from({ length: count }, (_, idx) => {
    const originIata = origins[idx % origins.length];
    const departureDate = dates[idx % dates.length];
    const token = `${FLY_TOKEN_PREFIX}_BULK_${String(idx).padStart(5, '0')}`;
    return makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: token,
      hotelKey: `bulk-${idx}`,
      hotelName: `Bulk Hotel ${idx}`,
      country: idx % 2 === 0 ? 'Egipt' : 'Turcja',
      region: idx % 2 === 0 ? 'Hurghada' : 'Antalya',
      originIata,
      departureDate,
      pricePln: 2100 + (idx % 30) * 50,
      offerUrl: `https://fly.pl/wycieczka/egipt,hurghada/bulk-hotel-${idx}/${token}/`,
    });
  });
}

function createWafBlockedProvider(host: HolidaySourceHost, errorMsg: string): HolidayProvider {
  return {
    host,
    async fetchOffers(ctx: HolidayProviderContext): Promise<HolidayProviderResult> {
      ctx.onWafBlock?.(host, 403, '1');
      return {
        host,
        requestsSent: 1,
        offersEmitted: 0,
        wafBlocked: true,
        errors: [errorMsg],
        completedOrigins: [],
      };
    },
  };
}

function readLocalManifest(cdnDir: string): HolidayV2Manifest {
  return JSON.parse(readFileSync(join(cdnDir, 'manifest.json'), 'utf8')) as HolidayV2Manifest;
}

test('holidaysJob v2 publish guard preserves live manifest on primary fly.pl WAF block and >50% drop', async () => {
  assert.ok(
    shouldSkipV2Publish({
      previousOfferCount: 500,
      nextOfferCount: 249,
      hasPreviousGeneration: true,
      providerResults: [],
    }),
  );
  assert.equal(
    shouldSkipV2Publish({
      previousOfferCount: 500,
      nextOfferCount: 250,
      hasPreviousGeneration: true,
      providerResults: [],
    }),
    null,
  );

  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-guard-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');
  const flyBulk120 = buildBulkFlyOffers(120);
  const tuiOffers = buildWakacjeTuiCorpus(HOLIDAY_TIER1_ORIGIN_CODES);

  try {
    const run1 = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: {
        laneA: [createStaticProvider('fly.pl', flyBulk120, ALL_HOLIDAY_AIRPORT_CODES)],
        laneB: [createStaticProvider('wakacje.pl', tuiOffers, HOLIDAY_TIER1_ORIGIN_CODES)],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'guard1',
    });
    assert.equal(run1.v2Publish?.generation, 'guard1');
    assert.equal(readLocalManifest(cdnDir).gen, 'guard1');
    assert.equal(readLocalManifest(cdnDir).totalOffers, 138);

    const runFlyWaf = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS + 3_600_000,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: {
        laneA: [createWafBlockedProvider('fly.pl', 'WAW/2027-05: WAF block (403)')],
        laneB: [createStaticProvider('wakacje.pl', tuiOffers, HOLIDAY_TIER1_ORIGIN_CODES)],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'guard2_waf',
    });
    assert.equal(runFlyWaf.wafBlocked, true);
    assert.equal(runFlyWaf.v2Publish, null);
    assert.equal(readLocalManifest(cdnDir).gen, 'guard1');
    assert.equal(readLocalManifest(cdnDir).totalOffers, 138);

    const runDrop = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS + 7_200_000,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: {
        laneA: [createStaticProvider('fly.pl', buildBulkFlyOffers(30), ALL_HOLIDAY_AIRPORT_CODES)],
        laneB: [createStaticProvider('wakacje.pl', tuiOffers, HOLIDAY_TIER1_ORIGIN_CODES)],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'guard3_drop',
    });
    assert.equal(runDrop.wafBlocked, false);
    assert.equal(runDrop.v2Publish, null);
    assert.equal(readLocalManifest(cdnDir).gen, 'guard1');
    assert.equal(readLocalManifest(cdnDir).totalOffers, 138);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('holidaysJob persists v2 generation history before prune so transient prune errors never lose active gen tracking', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-prune-safe-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');
  const inner = new LocalStaticCdnPublisher({ cdnDir });
  let failNextPrune = false;
  const flakyPublisher: HolidayCdnPublisher = {
    publishGeneration: (gen, entries) => inner.publishGeneration(gen, entries),
    async pruneOldGenerations(keepGens) {
      if (failNextPrune) {
        failNextPrune = false;
        throw new Error('simulated transient prune error');
      }
      return inner.pruneOldGenerations(keepGens);
    },
  };

  const providers = {
    laneA: [createStaticProvider('fly.pl', buildFlyCorpus(), ALL_HOLIDAY_AIRPORT_CODES)],
    laneB: [],
  };

  try {
    const optsBase: HolidaysJobOptions = {
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers,
      cdnPublisher: flakyPublisher,
    };

    await runHolidaysJob({ ...optsBase, v2Generation: 'pg1' });
    failNextPrune = true;
    await assert.rejects(
      runHolidaysJob({ ...optsBase, nowMs: BASE_NOW_MS + 3_600_000, v2Generation: 'pg2' }),
      /simulated transient prune error/,
    );
    await runHolidaysJob({ ...optsBase, nowMs: BASE_NOW_MS + 7_200_000, v2Generation: 'pg3' });
    await runHolidaysJob({ ...optsBase, nowMs: BASE_NOW_MS + 10_800_000, v2Generation: 'pg4' });
    assert.equal(existsSync(join(cdnDir, 'v2', 'hotels', 'catalog.pg1.json.gz')), true);
    const run5 = await runHolidaysJob({
      ...optsBase,
      nowMs: BASE_NOW_MS + 14_400_000,
      v2Generation: 'pg5',
    });
    assert.ok((run5.v2Prune?.deletedCount ?? 0) > 0);
    assert.equal(existsSync(join(cdnDir, 'v2', 'hotels', 'catalog.pg1.json.gz')), false);
    assert.equal(existsSync(join(cdnDir, 'v2', 'hotels', 'catalog.pg2.json.gz')), true);
    assert.equal(existsSync(join(cdnDir, 'v2', 'hotels', 'catalog.pg3.json.gz')), true);
    assert.equal(existsSync(join(cdnDir, 'v2', 'hotels', 'catalog.pg4.json.gz')), true);
    assert.equal(existsSync(join(cdnDir, 'v2', 'hotels', 'catalog.pg5.json.gz')), true);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

function assertStreamedArtifactsMatch(
  source: HolidayV2OfferSource,
  scored: readonly HolidayScoredOffer[],
): void {
  const buildOpts = { gen: 'eq1', todayIso: TODAY_ISO, updatedAt: BASE_NOW_MS };
  const expected = collectHolidayV2Artifacts(scored, buildOpts);
  const streamed = new Map(iterateHolidayV2ArtifactsFromSource(source, buildOpts));
  assert.deepEqual([...streamed.keys()].sort(), [...expected.keys()].sort());
  expected.forEach((expectedJson, path) => {
    assert.equal(streamed.get(path), expectedJson, `Mismatch on streamed artifact ${path}`);
  });
}

test('SQLite streaming iterateHolidayV2ArtifactsFromSource matches in-memory collectHolidayV2Artifacts identically', () => {
  const rawList = [
    ...buildFlyCorpus().filter((offer) => !offer.offerUrl.includes('fbsmaster')),
    ...buildRainbowCorpus(),
    ...buildDreamtoursCorpus(),
    ...buildWakacjeTuiCorpus(['WAW', 'POZ']),
  ];
  const scored: HolidayScoredOffer[] = rawList.map((raw, idx) => ({
    ...raw,
    offerKey: `${raw.sourceHost}:${raw.sourceOfferId}`,
    routeMonthKey: `${raw.hotelKey}:${raw.originIata}:${raw.departureDate.slice(0, 7)}`,
    firstSeenAt: BASE_NOW_MS - 86_400_000,
    discountPercent: idx % 3 === 0 ? 15 : null,
    previousPricePln: idx % 3 === 0 ? raw.pricePln + 400 : null,
    discountSource: idx % 3 === 0 ? 'hist' : null,
    cornerBadge: null,
    operatorCount: idx % 4 === 0 ? 2 : 1,
    maxOperatorPricePln: idx % 4 === 0 ? raw.pricePln + 300 : null,
    score: 85 - idx * 1.25,
  }));

  const db = openHolidaysLocalDb(':memory:');
  try {
    stageScoredOfferBatch(db.sqlite, scored);
    const source = createSqliteV2OfferSource(db.sqlite);
    assertStreamedArtifactsMatch(source, scored);
  } finally {
    db.close();
  }
});
