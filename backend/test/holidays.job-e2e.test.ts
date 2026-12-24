import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, request as httpRequest, type Server } from 'node:http';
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
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_MULTI_SOURCE,
} from '../src/config/holidaySignals';
import { HOLIDAY_AIRPORTS } from '../src/holidays/airports';
import type { HolidayProvider, HolidayProviderContext, HolidayProviderResult } from '../src/holidays/provider';
import { DreamtoursProvider } from '../src/holidays/providers/dreamtoursProvider';
import { FlyProvider } from '../src/holidays/providers/flyProvider';
import { RainbowProvider } from '../src/holidays/providers/rainbowProvider';
import { WakacjeTuiProvider } from '../src/holidays/providers/wakacjeTuiProvider';
import { createPeerMedianAccumulator, scoreHolidayOffers } from '../src/holidays/scoring';
import type { HolidayRawOffer, HolidaySourceHost } from '../src/holidays/types';
import {
  DEFAULT_MIN_KEPT_GENERATIONS,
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
  IMAGE_CACHE_PERMANENT_FAIL_TTL_MS,
  openHolidaysLocalDb,
  saveImageCheck,
  stageRawOfferBatch,
  stageScoredOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import type { HolidayScoredOffer } from '../src/holidays/types';
import { fetchHolidayV2SeoSummary } from '../src/seo/infra/apiClient';
import {
  ALL_HOLIDAY_AIRPORT_CODES,
  buildRunWidePeerMedianIndex,
  computeKeptGenerations,
  createPlanBProviderLanes,
  createSqliteV2OfferSource,
  isLegacyV1UploadEnabled,
  parseHolidaysCliArgs,
  resolvePlanMode,
  resolveProviderLanes,
  runHolidaysCli,
  runHolidaysJob,
  selectAirportsForCommit,
  shouldSkipV2Publish,
  toggleHolidaysManifestEnabled,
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
      offerUrl: 'https://dreamtours.pl/malta,st-julian-s,the-district,648529',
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
      offerUrl: 'https://dreamtours.pl/turcja,riwiera-turecka,delphin-imperial,777001',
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

function readLocalGzipJson<T>(cdnDir: string, relativePath: string): T {
  const gz = readFileSync(join(cdnDir, `${relativePath}.gz`));
  return JSON.parse(gunzipSync(gz).toString('utf8')) as T;
}

function makeHealthyProviders(flyOffers: readonly HolidayRawOffer[]): {
  laneA: readonly HolidayProvider[];
  laneB: readonly HolidayProvider[];
} {
  return {
    laneA: [createStaticProvider('fly.pl', flyOffers, ALL_HOLIDAY_AIRPORT_CODES)],
    laneB: [createStaticProvider('dreamtours.pl', buildDreamtoursCorpus(), ALL_HOLIDAY_AIRPORT_CODES)],
  };
}

test('Test Gap #4 (P0-1): V2 kill-switch fetches Worker enabled=false with V1 disabled and --set-enabled CLI toggles local & R2 manifests without scraping', async () => {
  assert.deepEqual(parseHolidaysCliArgs(['--set-enabled=false', '--disabled-message=Przerwa']), {
    dryRun: false,
    skipImageHead: false,
    setEnabled: false,
    disabledMessage: 'Przerwa',
  });
  assert.deepEqual(parseHolidaysCliArgs(['--set-enabled', 'true', '--dry-run']), {
    dryRun: true,
    skipImageHead: false,
    setEnabled: true,
    disabledMessage: null,
  });
  assert.throws(() => parseHolidaysCliArgs(['--set-enabled=maybe']), /Invalid boolean/);

  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-killswitch-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');

  try {
    const adminCalls: string[] = [];
    const runAdminDisabled = await runHolidaysJob({
      baseUrl: 'https://api.panperyskop.app',
      token: 'killswitch-token',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: makeHealthyProviders(buildFlyCorpus()),
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'ks1',
      fetchImpl: async (input, init) => {
        const url = String(input);
        adminCalls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        if (url.endsWith('/admin/holidays/state')) {
          return new Response(
            JSON.stringify({
              enabledEnv: true,
              origins: [
                {
                  origin_code: 'META',
                  enabled: 0,
                  disabled_message: 'Przerwa serwisowa V2',
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response('unexpected', { status: 500 });
      },
    });
    assert.equal(runAdminDisabled.v2Publish?.generation, 'ks1');
    assert.equal(runAdminDisabled.uploads.length, 0);
    assert.deepEqual(adminCalls, ['GET /admin/holidays/state']);
    const manifestAdminDisabled = readLocalManifest(cdnDir);
    assert.equal(manifestAdminDisabled.enabled, false);
    assert.equal(manifestAdminDisabled.disabledMessage, 'Przerwa serwisowa V2');

    const publicCalls: string[] = [];
    const runPublicDisabled = await runHolidaysJob({
      baseUrl: 'https://api.panperyskop.app',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS + 60_000,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: makeHealthyProviders(buildFlyCorpus()),
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'ks2',
      fetchImpl: async (input, init) => {
        const url = String(input);
        publicCalls.push(`${init?.method ?? 'GET'} ${new URL(url).pathname}`);
        return new Response(
          JSON.stringify({
            v: 1,
            enabled: false,
            disabledMessage: 'Wyłączone publicznie',
            updatedAt: BASE_NOW_MS,
            origins: [],
          }),
          { status: 200 },
        );
      },
    });
    assert.equal(runPublicDisabled.v2Publish?.generation, 'ks2');
    assert.deepEqual(publicCalls, ['GET /holidays/manifest']);
    const manifestPublicDisabled = readLocalManifest(cdnDir);
    assert.equal(manifestPublicDisabled.enabled, false);
    assert.equal(manifestPublicDisabled.disabledMessage, 'Wyłączone publicznie');

    let providerFetchCount = 0;
    await runHolidaysCli(
      ['--set-enabled=true'],
      { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      async () => {
        providerFetchCount += 1;
        return new Response('must not call network', { status: 500 });
      },
    );
    assert.equal(providerFetchCount, 0);
    const reEnabled = readLocalManifest(cdnDir);
    assert.equal(reEnabled.gen, 'ks2');
    assert.equal(reEnabled.enabled, true);
    assert.equal(reEnabled.disabledMessage, null);

    await runHolidaysCli(
      ['--set-enabled=false', '--disabled-message=Awaria pilna'],
      { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      async () => {
        providerFetchCount += 1;
        return new Response('must not call network', { status: 500 });
      },
    );
    assert.equal(providerFetchCount, 0);
    const fastDisabled = readLocalManifest(cdnDir);
    assert.equal(fastDisabled.gen, 'ks2');
    assert.equal(fastDisabled.enabled, false);
    assert.equal(fastDisabled.disabledMessage, 'Awaria pilna');

    const r2Objects = new Map<string, Buffer>();
    const r2DeletedKeys: string[] = [];
    const r2SeedJson = JSON.stringify(reEnabled);
    r2Objects.set('manifest.json', Buffer.from(r2SeedJson, 'utf8'));
    const r2Fetch: typeof fetch = async (input, init) => {
      const parsed = new URL(String(input));
      const method = init?.method ?? 'GET';
      const key = parsed.pathname.replace(/^\/panperyskop-holidays\/?/, '');
      if (method === 'GET' && key === 'manifest.json') {
        const stored = r2Objects.get('manifest.json');
        return stored ? new Response(stored, { status: 200 }) : new Response('missing', { status: 404 });
      }
      if (method === 'PUT') {
        r2Objects.set(key, Buffer.from(init?.body as Uint8Array));
        return new Response(null, { status: 200 });
      }
      return createR2MockFetch(r2Objects, r2DeletedKeys)(input, init);
    };
    const r2TogglePublisher = new R2SigV4CdnPublisher({
      accountId: 'test-account',
      bucket: 'panperyskop-holidays',
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-secret-key',
      fetchImpl: r2Fetch,
      now: () => new Date(BASE_NOW_MS),
    });
    const r2ToggleResult = await toggleHolidaysManifestEnabled({
      enabled: false,
      disabledMessage: 'R2 wyłączone',
      nowMs: BASE_NOW_MS + 120_000,
      cdnPublisher: r2TogglePublisher,
      cdnEnv: {
        HOLIDAYS_CDN_MODE: 'r2',
        HOLIDAYS_R2_ACCOUNT_ID: 'test-account',
        HOLIDAYS_R2_BUCKET: 'panperyskop-holidays',
        HOLIDAYS_R2_ACCESS_KEY_ID: 'test-key-id',
        HOLIDAYS_R2_SECRET_ACCESS_KEY: 'test-secret-key',
      },
      fetchImpl: r2Fetch,
    });
    assert.equal(r2ToggleResult.generation, 'ks2');
    assert.equal(r2ToggleResult.enabled, false);
    assert.equal(r2ToggleResult.publish?.filesPublished, 1);
    const r2UpdatedManifest = JSON.parse(
      gunzipSync(r2Objects.get('manifest.json')!).toString('utf8'),
    ) as HolidayV2Manifest;
    assert.equal(r2UpdatedManifest.enabled, false);
    assert.equal(r2UpdatedManifest.disabledMessage, 'R2 wyłączone');
    assert.equal(r2UpdatedManifest.gen, 'ks2');
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('Test Gap #5 (P0-2 & P0-4): mid-run fly.pl failure blocked despite dreamtours 17/17, per-airport guard, auxiliary wakacje WAF isolated, R2 cold baseline, and fail-closed V1', async () => {
  assert.equal(computeKeptGenerations('g5', ['g4', 'g3', 'g2', 'g1']).length, DEFAULT_MIN_KEPT_GENERATIONS);
  assert.equal(isLegacyV1UploadEnabled({ baseUrl: 'https://api.example.test', token: 'tok' }), false);
  assert.equal(
    isLegacyV1UploadEnabled({
      baseUrl: 'https://api.example.test',
      token: 'tok',
      enableLegacyV1Upload: true,
    }),
    true,
  );

  const tenOrigins = ALL_HOLIDAY_AIRPORT_CODES.slice(0, 10);
  const partialFlyResult: HolidayProviderResult = {
    host: 'fly.pl',
    requestsSent: 180,
    offersEmitted: 80,
    wafBlocked: false,
    errors: ['LUZ/2027-07: HTTP 503'],
    completedOrigins: tenOrigins,
  };
  const fullDreamtoursResult: HolidayProviderResult = {
    host: 'dreamtours.pl',
    requestsSent: 204,
    offersEmitted: 12,
    wafBlocked: false,
    errors: [],
    completedOrigins: [...ALL_HOLIDAY_AIRPORT_CODES],
  };

  const restrictedAirports = selectAirportsForCommit(
    false,
    ALL_HOLIDAY_AIRPORT_CODES,
    [partialFlyResult, fullDreamtoursResult],
  );
  assert.equal(restrictedAirports.length, 10);
  assert.ok(
    shouldSkipV2Publish({
      previousOfferCount: 120,
      nextOfferCount: 92,
      hasPreviousGeneration: true,
      providerResults: [partialFlyResult, fullDreamtoursResult],
    })?.includes('primary fly.pl incomplete'),
  );

  assert.ok(
    shouldSkipV2Publish({
      previousOfferCount: 200,
      nextOfferCount: 160,
      hasPreviousGeneration: true,
      providerResults: [
        {
          host: 'fly.pl',
          requestsSent: 284,
          offersEmitted: 160,
          wafBlocked: false,
          errors: [],
          completedOrigins: [...ALL_HOLIDAY_AIRPORT_CODES],
        },
      ],
      previousOriginCounts: new Map([
        ['WAW', 100],
        ['POZ', 40],
      ]),
      nextOriginCounts: new Map([
        ['WAW', 145],
        ['POZ', 15],
      ]),
    })?.includes('airport POZ dropped >50%'),
  );

  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-gap5-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');

  try {
    const flyBulk120 = buildBulkFlyOffers(120);
    const seedRun = await runHolidaysJob({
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
        laneB: [
          createStaticProvider('dreamtours.pl', buildDreamtoursCorpus(), ALL_HOLIDAY_AIRPORT_CODES),
          createStaticProvider('r.pl', buildRainbowCorpus(), ['WAW', 'POZ']),
          createStaticProvider('wakacje.pl', buildWakacjeTuiCorpus(HOLIDAY_TIER1_ORIGIN_CODES), HOLIDAY_TIER1_ORIGIN_CODES),
        ],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'g5base',
    });
    assert.equal(seedRun.v2Publish?.generation, 'g5base');

    const midRunFlyFail = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS + 3_600_000,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: {
        laneA: [
          {
            host: 'fly.pl',
            async fetchOffers(ctx) {
              ctx.onOfferBatch(buildBulkFlyOffers(90));
              return {
                host: 'fly.pl',
                requestsSent: 150,
                offersEmitted: 90,
                wafBlocked: false,
                errors: ['LUZ/2027-07: HTTP 503'],
                completedOrigins: tenOrigins,
              };
            },
          },
        ],
        laneB: [
          createStaticProvider('dreamtours.pl', buildDreamtoursCorpus(), ALL_HOLIDAY_AIRPORT_CODES),
        ],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'g5_mid_fail',
    });
    assert.equal(midRunFlyFail.v2Publish, null);
    assert.equal(readLocalManifest(cdnDir).gen, 'g5base');

    const auxWafRun = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS + 7_200_000,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: {
        laneA: [createStaticProvider('fly.pl', flyBulk120, ALL_HOLIDAY_AIRPORT_CODES)],
        laneB: [
          createStaticProvider('dreamtours.pl', buildDreamtoursCorpus(), ALL_HOLIDAY_AIRPORT_CODES),
          createStaticProvider('r.pl', buildRainbowCorpus(), ['WAW', 'POZ']),
          createWafBlockedProvider('wakacje.pl', 'WAW/tui: WAF block (403)'),
        ],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'g5_aux_waf',
    });
    assert.equal(auxWafRun.wafBlocked, false);
    assert.equal(auxWafRun.v2Publish?.generation, 'g5_aux_waf');
    assert.equal(readLocalManifest(cdnDir).gen, 'g5_aux_waf');

    const coldR2Objects = new Map<string, Buffer>();
    const coldR2Deleted: string[] = [];
    const coldR2Publisher = new R2SigV4CdnPublisher({
      accountId: 'test-account',
      bucket: 'panperyskop-holidays',
      accessKeyId: 'test-key-id',
      secretAccessKey: 'test-secret-key',
      fetchImpl: createR2MockFetch(coldR2Objects, coldR2Deleted),
      now: () => new Date(BASE_NOW_MS),
    });
    const remoteBaselineRequests: string[] = [];
    const remoteManifestPayload: HolidayV2Manifest = {
      v: 2,
      enabled: true,
      disabledMessage: null,
      gen: 'remote_live_1',
      updatedAt: BASE_NOW_MS - 3_600_000,
      catalogPath: 'v2/hotels/catalog.remote_live_1.json',
      catalogEtag: '"etag-live"',
      seoSummaryPath: 'v2/seo/summary.remote_live_1.json',
      totalOffers: 400,
      totalHotels: 200,
      activeSources: ['fly.pl'],
      origins: HOLIDAY_AIRPORTS.map((airport) => ({
        code: airport.code,
        city: airport.city,
        name: airport.name,
        country: airport.country,
        tier: airport.tier,
        offerCount: airport.code === 'WAW' ? 120 : 0,
        hotelCount: airport.code === 'WAW' ? 60 : 0,
        minPricePln: airport.code === 'WAW' ? 2100 : null,
        browsePath: `v2/browse/${airport.code}.remote_live_1.json`,
        calendarPath: `v2/calendar/${airport.code}.remote_live_1.json`,
        termShards: [],
      })),
    };
    const coldR2Run = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath: join(workDir, 'cold-r2.sqlite'),
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: {
        laneA: [createStaticProvider('fly.pl', buildBulkFlyOffers(40), ALL_HOLIDAY_AIRPORT_CODES)],
        laneB: [],
      },
      cdnPublisher: coldR2Publisher,
      cdnEnv: {
        HOLIDAYS_CDN_MODE: 'r2',
        HOLIDAYS_CDN_BASE_URL: 'https://cold-cdn.example.test',
      },
      v2Generation: 'cold_r2_drop',
      fetchImpl: async (input) => {
        const url = String(input);
        remoteBaselineRequests.push(url);
        if (url === 'https://cold-cdn.example.test/manifest.json') {
          return new Response(JSON.stringify(remoteManifestPayload), { status: 200 });
        }
        return new Response('not found', { status: 404 });
      },
    });
    assert.deepEqual(remoteBaselineRequests, ['https://cold-cdn.example.test/manifest.json']);
    assert.equal(coldR2Run.v2Publish, null);
    assert.equal(coldR2Objects.size, 0);

    const v1FailClosedCalls: RecordedWorkerCall[] = [];
    const v1FailClosedRun = await runHolidaysJob({
      baseUrl: 'https://api.panperyskop.app',
      token: 'v1-token',
      dbPath: join(workDir, 'v1-fail-closed.sqlite'),
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      enableLegacyV1Upload: true,
      snitchEnv: {},
      providers: {
        laneA: [createStaticProvider('fly.pl', buildFlyCorpus(), ALL_HOLIDAY_AIRPORT_CODES)],
        laneB: [createStaticProvider('wakacje.pl', buildWakacjeTuiCorpus(HOLIDAY_TIER1_ORIGIN_CODES), HOLIDAY_TIER1_ORIGIN_CODES)],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: join(workDir, 'cdn-v1-fc') },
      v2Generation: 'v1fc1',
      fetchImpl: async (input, init) => {
        const parsed = new URL(String(input));
        const method = init?.method ?? 'GET';
        v1FailClosedCalls.push({ method, path: parsed.pathname, body: null });
        if (parsed.pathname === '/admin/holidays/state') {
          return new Response('d1 unavailable', { status: 503 });
        }
        return new Response(JSON.stringify({ v: 1, enabled: true, disabledMessage: null, origins: [] }), {
          status: 200,
        });
      },
    });
    assert.equal(v1FailClosedRun.uploads.length, 0);
    assert.equal(
      v1FailClosedCalls.some((call) => call.method === 'POST'),
      false,
    );
    assert.equal(v1FailClosedRun.v2Publish?.generation, 'v1fc1');

    const overlappingFly = makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: `${FLY_TOKEN_PREFIX}_OVERLAP_FLY`,
      hotelKey: '555001',
      hotelName: 'TUI Blue Overlap',
      country: 'Grecja',
      region: 'Kreta',
      city: 'Heraklion',
      tourOperator: 'TUI',
      operatorCode: 'TUI',
      stars: 4,
      originIata: 'WAW',
      departureDate: '2027-07-10',
      pricePln: 2200,
      giataCode: '888111',
      regionCluster: 'kreta',
      offerUrl: `https://fly.pl/wycieczka/grecja,kreta/tui-blue-overlap/${FLY_TOKEN_PREFIX}_OVERLAP_FLY/`,
    });
    const overlappingWakacje = makeRawOffer({
      sourceHost: 'wakacje.pl',
      sourceOfferId: '888111',
      hotelKey: '888111',
      hotelName: 'TUI Blue Overlap',
      country: 'Grecja',
      region: 'Kreta',
      city: 'Heraklion',
      tourOperator: 'TUI',
      operatorCode: 'TUI',
      stars: 4,
      originIata: 'WAW',
      departureDate: '2027-07-10',
      pricePln: 2500,
      giataCode: '888111',
      regionCluster: 'kreta',
      imageUrl: 'https://i.wakacje.pl/no-index/hotel/tui-blue-overlap.jpg',
      offerUrl: 'https://www.wakacje.pl/oferty/grecja/kreta/tui-blue-overlap-888111.html',
    });
    const preStage3Calls: RecordedWorkerCall[] = [];
    const preStage3CdnDir = join(workDir, 'cdn-prestage3');
    const preStage3Run = await runHolidaysJob({
      baseUrl: 'https://api.panperyskop.app',
      token: 'v1-token',
      dbPath: join(workDir, 'v1-prestage3.sqlite'),
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      enableLegacyV1Upload: true,
      snitchEnv: {},
      fetchImpl: createWorkerFetchMock(preStage3Calls),
      providers: {
        laneA: [createStaticProvider('fly.pl', [overlappingFly], ALL_HOLIDAY_AIRPORT_CODES)],
        laneB: [createStaticProvider('wakacje.pl', [overlappingWakacje], ['WAW'])],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: preStage3CdnDir },
      v2Generation: 'prestage3_1',
    });
    assert.equal(preStage3Run.v2Publish?.generation, 'prestage3_1');
    const uploadedWawV1 = extractUploadedOffersForOrigin(preStage3Calls, 'WAW');
    assert.equal(uploadedWawV1.length, 1);
    assert.equal(uploadedWawV1[0].sh, 'wakacje.pl');
    assert.equal(uploadedWawV1[0].z, 2500);
    const v2ManifestPre = readLocalManifest(preStage3CdnDir);
    assert.equal(v2ManifestPre.totalOffers, 1);
    const v2TermsPre = readLocalGzipJson<HolidayV2TermsShard>(
      preStage3CdnDir,
      'v2/terms/WAW/2027-07.prestage3_1.json',
    );
    assert.equal(v2TermsPre.z[0], 2200);
    assert.ok((v2TermsPre.fl[0] & HOLIDAY_SIGNAL_MULTI_SOURCE) !== 0);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('Test Gap #6 (P1-3, P1-6, P2-8): run-wide GIATA across dates/origins, 12-month PeerMedianIndex, E2E multi-room history, and cached-404 + budgeted image HEAD', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-gap6-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');

  try {
    const dbPeer = openHolidaysLocalDb(':memory:');
    try {
      const peakCheapOffers = Array.from({ length: 12 }, (_, idx) =>
        makeRawOffer({
          sourceHost: 'fly.pl',
          sourceOfferId: `${FLY_TOKEN_PREFIX}_PEAK_${idx}`,
          hotelKey: `peak-${idx}`,
          country: 'Egipt',
          region: 'Hurghada',
          originIata: 'WAW',
          departureDate: `2027-0${(idx % 4) + 5}-10`,
          nights: 7,
          boardGroup: 'all_inclusive',
          pricePln: 2100,
        }),
      );
      const offPeakExpensive = makeRawOffer({
        sourceHost: 'fly.pl',
        sourceOfferId: `${FLY_TOKEN_PREFIX}_NOV_EXP`,
        hotelKey: 'nov-exp',
        country: 'Egipt',
        region: 'Hurghada',
        originIata: 'SZY',
        departureDate: '2027-11-12',
        nights: 7,
        boardGroup: 'all_inclusive',
        pricePln: 4200,
      });
      stageRawOfferBatch(dbPeer.sqlite, [...peakCheapOffers, offPeakExpensive]);
      const full12mIndex = buildRunWidePeerMedianIndex(dbPeer.sqlite, HOLIDAY_AIRPORTS);
      assert.equal(full12mIndex.fallback.get('egipt|all_inclusive'), 300);

      const singleSliceAcc = createPeerMedianAccumulator();
      singleSliceAcc.addOffer(offPeakExpensive);
      const singleSliceIndex = singleSliceAcc.finalize();
      assert.equal(singleSliceIndex.fallback.get('egipt|all_inclusive'), undefined);

      const scoredTemplate: HolidayScoredOffer = {
        ...offPeakExpensive,
        offerKey: 'k-nov',
        routeMonthKey: 'rm-nov',
        firstSeenAt: BASE_NOW_MS,
        discountPercent: null,
        previousPricePln: null,
        discountSource: null,
        cornerBadge: null,
        operatorCount: 1,
        maxOperatorPricePln: null,
        score: 0,
      };
      const [scored12m] = scoreHolidayOffers([scoredTemplate], TODAY_ISO, full12mIndex);
      const [scoredSingle] = scoreHolidayOffers([scoredTemplate], TODAY_ISO, singleSliceIndex);
      assert.ok(
        scored12m.score < scoredSingle.score,
        `Expected 12-month peer median score (${scored12m.score}) < single-month score (${scoredSingle.score})`,
      );
    } finally {
      dbPeer.close();
    }

    const preSeedDb = openHolidaysLocalDb(dbPath);
    const cachedDeadImage = 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/HRG/dead404.webp@webp';
    try {
      saveImageCheck(preSeedDb.sqlite, cachedDeadImage, false, BASE_NOW_MS, IMAGE_CACHE_PERMANENT_FAIL_TTL_MS);
    } finally {
      preSeedDb.close();
    }

    const flyNonOverlapMay = makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: `${FLY_TOKEN_PREFIX}_GIATA_MAY_STD`,
      hotelKey: '189516',
      merlinxId: '189516',
      hotelName: 'The District Hotel',
      country: 'Malta',
      region: 'Wyspa Malta',
      originIata: 'WAW',
      departureDate: '2027-05-12',
      pricePln: 2000,
      giataCode: null,
      regionCluster: 'wyspa malta',
      offerUrl: `https://fly.pl/wycieczka/malta,wyspa-malta/the-district/${FLY_TOKEN_PREFIX}_GIATA_MAY_STD/`,
      imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/MLA/img1.webp@webp',
    });
    const flySameKeySuite = makeRawOffer({
      ...flyNonOverlapMay,
      sourceOfferId: `${FLY_TOKEN_PREFIX}_GIATA_MAY_SUITE`,
      pricePln: 2600,
      offerUrl: `https://fly.pl/wycieczka/malta,wyspa-malta/the-district/${FLY_TOKEN_PREFIX}_GIATA_MAY_SUITE/`,
    });
    const flyDeadImageOffer = makeRawOffer({
      sourceHost: 'fly.pl',
      sourceOfferId: `${FLY_TOKEN_PREFIX}_CACHED_404`,
      hotelKey: '900404',
      hotelName: 'Dead Cached Image Hotel',
      originIata: 'WAW',
      departureDate: '2027-05-15',
      pricePln: 1800,
      imageUrl: cachedDeadImage,
      offerUrl: `https://fly.pl/wycieczka/egipt,hurghada/dead-img/${FLY_TOKEN_PREFIX}_CACHED_404/`,
    });
    const dreamtoursNonOverlapJul = makeRawOffer({
      sourceHost: 'dreamtours.pl',
      sourceOfferId: 'giata_648529-POZ-20270718-7-all_inclusive-ITAK',
      hotelKey: 'giata:648529',
      merlinxId: '189516',
      hotelName: 'The District',
      country: 'Malta',
      region: 'St Julian S',
      originIata: 'POZ',
      departureDate: '2027-07-18',
      pricePln: 2450,
      giataCode: '648529',
      regionCluster: 'st julian s',
      imageUrl: 'https://cdn.dreamtours.pl/img/hotels/merlinx/189516/district.webp',
      offerUrl:
        'https://dreamtours.pl/malta,st-julian-s,the-district,648529?dateF=2027-07-18&dateT=2027-07-25&durF=7&durT=7&dep=POZ&board=AI&adl=2&drawer=true',
    });
    const rainbowDeepLinkOffer = makeRawOffer({
      sourceHost: 'r.pl',
      sourceOfferId: '1335_13400-KTW-20270610-7-all_inclusive-51',
      hotelKey: '1335_13400',
      hotelName: 'Hilton Nubian',
      country: 'Egipt',
      region: 'Marsa Alam',
      tourOperator: 'Rainbow',
      operatorCode: 'RNBW',
      originIata: 'KTW',
      departureDate: '2027-06-10',
      pricePln: 3100,
      imageUrl: 'https://grafiki.r.pl/hotel/1335/hilton-nubian.jpg',
      offerUrl: 'https://r.pl/marsa-alam-wczasy/hilton-nubian?unikalnyKluczOferty=TOK%3A1335',
    });

    const headProbes: string[] = [];
    const runWithBudget0 = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      providers: {
        laneA: [
          createStaticProvider(
            'fly.pl',
            [flyNonOverlapMay, flySameKeySuite, flyDeadImageOffer],
            ALL_HOLIDAY_AIRPORT_CODES,
          ),
        ],
        laneB: [
          createStaticProvider('dreamtours.pl', [dreamtoursNonOverlapJul], ALL_HOLIDAY_AIRPORT_CODES),
          createStaticProvider('r.pl', [rainbowDeepLinkOffer], ['KTW']),
        ],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'gap6_d0',
      fetchImpl: async (input) => {
        headProbes.push(String(input));
        return new Response(null, { status: 200 });
      },
    });
    assert.equal(runWithBudget0.v2Publish?.generation, 'gap6_d0');
    assert.deepEqual(headProbes, []);

    const catalogD0 = readLocalGzipJson<HolidayV2Catalog>(cdnDir, 'v2/hotels/catalog.gap6_d0.json');
    const districtEntries = catalogD0.hotels.filter((tuple) => tuple[1].includes('District'));
    assert.equal(districtEntries.length, 1);
    assert.equal(districtEntries[0][0], 'giata:648529');
    assert.equal(
      catalogD0.hotels.some((tuple) => tuple[1].includes('Dead Cached Image')),
      false,
    );

    const pozTerms = readLocalGzipJson<HolidayV2TermsShard>(cdnDir, 'v2/terms/POZ/2027-07.gap6_d0.json');
    const decodedDtUrl = decodeV2OfferUrl(
      catalogD0.sources[pozTerms.src[0]],
      catalogD0.hotels[pozTerms.h[0]][8],
      pozTerms.u[0],
    );
    assert.equal(decodedDtUrl, dreamtoursNonOverlapJul.offerUrl);

    const ktwTerms = readLocalGzipJson<HolidayV2TermsShard>(cdnDir, 'v2/terms/KTW/2027-06.gap6_d0.json');
    const decodedRplUrl = decodeV2OfferUrl(
      catalogD0.sources[ktwTerms.src[0]],
      catalogD0.hotels[ktwTerms.h[0]][8],
      ktwTerms.u[0],
    );
    assert.equal(decodedRplUrl, rainbowDeepLinkOffer.offerUrl);

    const perRunProbes: number[] = [];
    for (const dayOffset of [1, 2]) {
      const runProbes: string[] = [];
      await runHolidaysJob({
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: `2027-05-0${1 + dayOffset}`,
        nowMs: BASE_NOW_MS + dayOffset * 86_400_000,
        dryRun: false,
        skipImageHead: false,
        imageHeadBudget: 2,
        snitchEnv: {},
        providers: {
          laneA: [
            createStaticProvider(
              'fly.pl',
              [flySameKeySuite, flyNonOverlapMay, flyDeadImageOffer],
              ALL_HOLIDAY_AIRPORT_CODES,
            ),
          ],
          laneB: [
            createStaticProvider('dreamtours.pl', [dreamtoursNonOverlapJul], ALL_HOLIDAY_AIRPORT_CODES),
            createStaticProvider('r.pl', [rainbowDeepLinkOffer], ['KTW']),
          ],
        },
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: `gap6_d${dayOffset}`,
        fetchImpl: async (input) => {
          const url = String(input);
          runProbes.push(url);
          if (url.includes('hilton-nubian')) return new Response(null, { status: 503 });
          return new Response(null, { status: 200 });
        },
      });
      perRunProbes.push(runProbes.length);
    }
    assert.deepEqual(perRunProbes, [2, 2]);

    const wawTermsDay2 = readLocalGzipJson<HolidayV2TermsShard>(
      cdnDir,
      'v2/terms/WAW/2027-05.gap6_d2.json',
    );
    assert.equal(wawTermsDay2.count, 1);
    assert.equal(wawTermsDay2.z[0], 2000);
    assert.equal(wawTermsDay2.fl[0] & HOLIDAY_SIGNAL_HIST_DROP, 0);

    const manifestDay2 = readLocalManifest(cdnDir);
    assert.equal(manifestDay2.totalOffers, 3);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('holidaysJob E2E logs degradation warning and reports partial Snitch alert on 15/17 fly.pl publish', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-job-degraded-15-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');
  const snitchReports: Array<Record<string, unknown>> = [];
  const snitchServer = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => {
      snitchReports.push(JSON.parse(Buffer.concat(chunks).toString('utf8')) as Record<string, unknown>);
      res.statusCode = 200;
      res.end('{"ok":true}');
    });
  });
  await new Promise<void>((resolve) => snitchServer.listen(0, '127.0.0.1', () => resolve()));
  const snitchPort = (snitchServer.address() as AddressInfo).port;
  const capturedLogs: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    capturedLogs.push(args.map(String).join(' '));
  };

  try {
    const fifteenOrigins = ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'IEG' && code !== 'SZY');
    const result = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: TODAY_ISO,
      nowMs: BASE_NOW_MS,
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {
        SNITCH_URL: `http://127.0.0.1:${snitchPort}`,
        SNITCH_TOKEN: 'e2e-snitch-token',
      },
      providers: {
        laneA: [createStaticProvider('fly.pl', buildFlyCorpus(), fifteenOrigins)],
        laneB: [],
      },
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'degraded_15_17',
    });

    assert.equal(result.wafBlocked, false);
    assert.equal(result.v2Publish?.generation, 'degraded_15_17');
    assert.equal(readLocalManifest(cdnDir).gen, 'degraded_15_17');
    assert.ok(
      capturedLogs.some(
        (line) =>
          line.includes('WARN:') &&
          line.includes('15/17') &&
          line.includes('IEG') &&
          line.includes('SZY'),
      ),
    );
    const degradedAlert = snitchReports.find(
      (entry) => entry.source === 'panperyskop/holidays/v2-publish-degraded',
    );
    assert.ok(degradedAlert, 'Expected degraded v2 publish Snitch alert');
    assert.equal(degradedAlert.status, 'partial');
  } finally {
    console.log = origLog;
    await new Promise<void>((resolve) => snitchServer.close(() => resolve()));
    rmSync(workDir, { recursive: true, force: true });
  }
});
