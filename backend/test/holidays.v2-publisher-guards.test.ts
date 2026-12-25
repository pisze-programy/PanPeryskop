import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type {
  HolidayV2BrowseShard,
  HolidayV2Catalog,
  HolidayV2Manifest,
  HolidayV2SeoSummary,
  HolidayV2TermsShard,
} from '../src/config/holidays';
import {
  HOLIDAY_SIGNAL_CITY_BREAK,
  HOLIDAY_SIGNAL_FIRST_MINUTE,
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LAST_MINUTE,
  HOLIDAY_SIGNAL_OP_PROMO,
  HOLIDAY_SIGNAL_ROUND_TRIP,
  TG_CITY_BREAK,
  TG_FIRST_MINUTE,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/config/holidaySignals';
import {
  clearStagedScoredOffers,
  iterateStagedScoredOriginMonth,
  openHolidaysLocalDb,
  stageScoredOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import { LocalStaticCdnPublisher } from '../src/holidays/infra/cdnPublisher';
import type { HolidayProvider, HolidayProviderResult } from '../src/holidays/provider';
import type { HolidayRawOffer, HolidayScoredOffer, HolidaySourceHost } from '../src/holidays/types';
import { decodeV2OfferUrl } from '../src/holidays/v2';
import { runHolidaysCli } from '../src/seed/executors/vps/holidays/cli';
import { ALL_HOLIDAY_AIRPORT_CODES } from '../src/seed/executors/vps/holidays/guards';
import { runHolidaysJob } from '../src/seed/executors/vps/holidays/pipeline';
import type { HolidaysJobResult } from '../src/seed/executors/vps/holidays/types';
import {
  readStoredGenHistory,
  readStoredV2OfferCount,
  readStoredV2OriginCounts,
} from '../src/seed/executors/vps/holidays/v2MetaStore';
import {
  DEGRADED_MARKER_FILENAME,
  mergeDegradedOriginCounts,
  publishV2Shards,
  readStoredCarriedOriginSince,
} from '../src/seed/executors/vps/holidays/v2Publisher';

const FLY_TOKEN_PREFIX = 'pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w';

function makeFlyResult(overrides: Partial<HolidayProviderResult> = {}): HolidayProviderResult {
  return {
    host: 'fly.pl',
    requestsSent: 400,
    offersEmitted: 200,
    wafBlocked: false,
    errors: [],
    completedOrigins: [...ALL_HOLIDAY_AIRPORT_CODES],
    ...overrides,
  };
}

function makeOffer(
  originIata: string,
  idx: number,
  overrides: Partial<HolidayScoredOffer> = {},
): HolidayScoredOffer {
  const token = `${FLY_TOKEN_PREFIX}_${originIata}_${String(idx).padStart(4, '0')}`;
  return {
    sourceHost: 'fly.pl',
    sourceOfferId: token,
    offerKey: `fly.pl:${token}`,
    routeMonthKey: `${originIata}:Egipt:2027-07`,
    hotelKey: `${originIata}-h-${idx}`,
    hotelName: `Hotel ${originIata} ${idx}`,
    country: 'Egipt',
    region: 'Hurghada',
    city: 'Hurghada',
    tourOperator: 'Coral Travel',
    operatorCode: 'CORA',
    stars: 5,
    rating5: 4.5,
    reviewsCount: 150,
    originIata,
    departureDate: '2027-07-15',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2500 + idx * 10,
    operatorRefPln: null,
    imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/HRG/main.webp@webp',
    offerUrl: `https://fly.pl/wycieczka/egipt,hurghada/hotel-${originIata.toLowerCase()}-${idx}/${token}/`,
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'hurghada',
    firstSeenAt: Date.parse('2027-05-01T00:00:00Z'),
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 80,
    ...overrides,
  };
}

function readGzipJson<T>(cdnDir: string, relPath: string): T {
  const buf = readFileSync(join(cdnDir, `${relPath}.gz`));
  return JSON.parse(gunzipSync(buf).toString('utf8')) as T;
}

function readManifest(cdnDir: string): HolidayV2Manifest {
  return JSON.parse(readFileSync(join(cdnDir, 'manifest.json'), 'utf8')) as HolidayV2Manifest;
}

test('degraded publish carries forward missing origin shards, writes degraded marker, preserves non-ratcheting baseline, and clears marker on clean publish', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-v2-carry-'));
  const cdnDir = join(workDir, 'cdn');
  const dbPath = join(workDir, 'holidays.sqlite');
  const db = openHolidaysLocalDb(dbPath);
  const markerPath = join(cdnDir, DEGRADED_MARKER_FILENAME);

  try {
    const wawOffers = Array.from({ length: 120 }, (_, i) => makeOffer('WAW', i));
    const szyActiveOffers = Array.from({ length: 30 }, (_, i) =>
      makeOffer('SZY', i, {
        departureDate: '2027-07-18',
        boardDesc: i === 0 ? 'Ultra All Inclusive' : 'All Inclusive',
        tagsMask: i === 0 ? TG_ULTRA_OR_24H_ALL_INCLUSIVE | TG_FIRST_MINUTE : 0,
        flagsMask: i === 0 ? HOLIDAY_SIGNAL_OP_PROMO | HOLIDAY_SIGNAL_FIRST_MINUTE : 0,
        previousPricePln: i === 0 ? 3200 : null,
        operatorRefPln: i === 0 ? 3200 : null,
        discountPercent: i === 0 ? 22 : null,
        discountSource: i === 0 ? 'op' : null,
        giataCode: i === 0 ? '777555' : null,
      }),
    );
    const szyDepartedOffer = makeOffer('SZY', 999, { departureDate: '2027-05-02' });

    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...szyActiveOffers, szyDepartedOffer]);
    const clean1 = await publishV2Shards(
      db,
      'clean001',
      new Map([
        ['WAW', 120],
        ['SZY', 31],
      ]),
      [makeFlyResult()],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_clean_1',
      },
    );

    assert.equal(clean1.publish?.generation, 'gen_clean_1');
    assert.equal(clean1.warning, null);
    assert.equal(existsSync(markerPath), false);
    assert.equal(readStoredV2OfferCount(db.sqlite), 151);

    clearStagedScoredOffers(db.sqlite);
    const wawDegradedOffers = Array.from({ length: 80 }, (_, i) => makeOffer('WAW', i));
    stageScoredOfferBatch(db.sqlite, wawDegradedOffers);
    const degradedFly = makeFlyResult({
      completedOrigins: ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'SZY' && code !== 'IEG'),
      errors: ['SZY/2027-07: HTTP 503', 'IEG/2027-07: timeout'],
    });

    const degraded2 = await publishV2Shards(
      db,
      'degr0002',
      new Map([['WAW', 80]]),
      [degradedFly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-05',
        nowMs: Date.parse('2027-05-05T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_degraded_2',
      },
    );

    assert.equal(degraded2.publish?.generation, 'gen_degraded_2');
    assert.ok(degraded2.warning?.includes('15/17'));
    assert.equal(existsSync(markerPath), true);
    assert.equal(readFileSync(markerPath, 'utf8').trim(), 'gen_degraded_2');

    const manifest2 = readManifest(cdnDir);
    assert.equal(manifest2.gen, 'gen_degraded_2');
    assert.equal(manifest2.totalOffers, 110);
    const szyEntry = manifest2.origins.find((origin) => origin.code === 'SZY');
    assert.ok(szyEntry);
    assert.equal(szyEntry.offerCount, 30);
    assert.deepEqual(szyEntry.termShards, ['2027-07']);

    const catalog2 = readGzipJson<HolidayV2Catalog>(cdnDir, manifest2.catalogPath);
    const szyBrowse2 = readGzipJson<HolidayV2BrowseShard>(cdnDir, szyEntry.browsePath);
    const szyTerms2 = readGzipJson<HolidayV2TermsShard>(
      cdnDir,
      'v2/terms/SZY/2027-07.gen_degraded_2.json',
    );
    assert.equal(szyBrowse2.count, 30);
    assert.equal(szyTerms2.count, 30);
    const decodedSzyUrls = szyTerms2.u.map((tok, idx) =>
      decodeV2OfferUrl(
        catalog2.sources[szyTerms2.src[idx]],
        catalog2.hotels[szyTerms2.h[idx]][8],
        tok,
      ),
    );
    assert.ok(decodedSzyUrls.every((url) => url?.startsWith('https://fly.pl/wycieczka/')));
    const uaiIdx = szyTerms2.h.findIndex((hIdx) => catalog2.hotels[hIdx][0] === 'giata:777555');
    assert.ok(uaiIdx >= 0);
    assert.equal(catalog2.boards[szyTerms2.b[uaiIdx]], 'UAI');
    assert.equal(szyTerms2.r[uaiIdx], 3200);
    assert.ok((szyTerms2.fl[uaiIdx] & HOLIDAY_SIGNAL_OP_PROMO) !== 0);
    assert.ok((szyTerms2.fl[uaiIdx] & HOLIDAY_SIGNAL_FIRST_MINUTE) !== 0);

    assert.equal(readStoredV2OfferCount(db.sqlite), 151);
    const storedOrigins = readStoredV2OriginCounts(db.sqlite);
    assert.equal(storedOrigins?.get('WAW'), 80);
    assert.equal(storedOrigins?.get('SZY'), 31);
    assert.equal(readStoredCarriedOriginSince(db.sqlite).get('SZY'), '2027-05-05');

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(
      db.sqlite,
      Array.from({ length: 55 }, (_, i) => makeOffer('WAW', i)),
    );
    const ratchetAttempt = await publishV2Shards(
      db,
      'ratch003',
      new Map([['WAW', 55]]),
      [degradedFly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-06',
        nowMs: Date.parse('2027-05-06T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_ratchet_blocked',
      },
    );
    assert.equal(ratchetAttempt.publish, null);
    assert.equal(readManifest(cdnDir).gen, 'gen_degraded_2');

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, [
      ...Array.from({ length: 110 }, (_, i) => makeOffer('WAW', i)),
      ...Array.from({ length: 28 }, (_, i) => makeOffer('SZY', i)),
    ]);
    const clean3 = await publishV2Shards(
      db,
      'clean003',
      new Map([
        ['WAW', 110],
        ['SZY', 28],
      ]),
      [makeFlyResult()],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-06',
        nowMs: Date.parse('2027-05-06T08:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_clean_3',
      },
    );
    assert.equal(clean3.publish?.generation, 'gen_clean_3');
    assert.equal(clean3.warning, null);
    assert.equal(existsSync(markerPath), false);
    assert.equal(readStoredV2OfferCount(db.sqlite), 138);
    assert.equal(readStoredV2OriginCounts(db.sqlite)?.get('WAW'), 110);
    assert.equal(readStoredCarriedOriginSince(db.sqlite).size, 0);
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

function makeCarryTagSeedOffers(): {
  wawOffers: HolidayScoredOffer[];
  szyOffers: HolidayScoredOffer[];
} {
  const wawOffers = Array.from({ length: 120 }, (_, i) =>
    makeOffer('WAW', i, { stars: 3, boardGroup: 'bb', boardDesc: 'Śniadania' }),
  );
  const szyRoundTrip = makeOffer('SZY', 0, {
    hotelName: 'Grand Nile Round Trip',
    departureDate: '2027-07-18',
    stars: 5,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2700,
    previousPricePln: 3600,
    operatorRefPln: 3600,
    discountPercent: 25,
    discountSource: 'hist',
    tagsMask: TG_ROUND_TRIP | TG_LAST_MINUTE,
    flagsMask: HOLIDAY_SIGNAL_HIST_DROP | HOLIDAY_SIGNAL_OP_PROMO | HOLIDAY_SIGNAL_LAST_MINUTE,
    score: 95,
  });
  const szyCityBreak = makeOffer('SZY', 1, {
    hotelName: 'Valletta City Break',
    departureDate: '2027-07-20',
    stars: 4,
    boardGroup: 'bb',
    boardDesc: 'Śniadania',
    nights: 3,
    pricePln: 1800,
    previousPricePln: 2200,
    operatorRefPln: 2200,
    discountPercent: 18,
    discountSource: 'op',
    tagsMask: TG_CITY_BREAK | TG_FIRST_MINUTE,
    flagsMask: HOLIDAY_SIGNAL_OP_PROMO | HOLIDAY_SIGNAL_FIRST_MINUTE,
    score: 92,
  });
  const szyOtherOffers = Array.from({ length: 28 }, (_, i) =>
    makeOffer('SZY', i + 2, { stars: 3, boardGroup: 'bb', boardDesc: 'Śniadania' }),
  );
  return { wawOffers, szyOffers: [szyRoundTrip, szyCityBreak, ...szyOtherOffers] };
}

function assertCarriedStagedTripTags(carriedSzy: readonly HolidayScoredOffer[]): void {
  const carriedRoundTrip = carriedSzy.find((offer) => offer.hotelName === 'Grand Nile Round Trip');
  const carriedCityBreak = carriedSzy.find((offer) => offer.hotelName === 'Valletta City Break');
  assert.ok(carriedRoundTrip);
  assert.ok(carriedCityBreak);
  assert.equal((carriedRoundTrip.tagsMask & TG_ROUND_TRIP) !== 0, true);
  assert.equal((carriedRoundTrip.tagsMask & TG_LAST_MINUTE) !== 0, true);
  assert.equal(carriedRoundTrip.discountSource, 'hist');
  assert.equal(carriedRoundTrip.operatorRefPln, null);
  assert.equal((carriedCityBreak.tagsMask & TG_CITY_BREAK) !== 0, true);
  assert.equal((carriedCityBreak.tagsMask & TG_FIRST_MINUTE) !== 0, true);
  assert.equal(carriedCityBreak.discountSource, 'op');
  assert.equal(carriedCityBreak.operatorRefPln, 2200);
}

function assertCarriedSeoTripTags(cdnDir: string): void {
  const manifest2 = readManifest(cdnDir);
  const seo2 = readGzipJson<HolidayV2SeoSummary>(cdnDir, manifest2.seoSummaryPath);
  assert.equal(seo2.byTheme.objazdowe.offerCount, 1);
  const objazdoweOffer = seo2.byTheme.objazdowe.topOffers.find(
    (offer) => offer.h === 'Grand Nile Round Trip',
  );
  assert.ok(objazdoweOffer);
  assert.equal(((objazdoweOffer.tg ?? 0) & TG_ROUND_TRIP) !== 0, true);
  assert.equal(((objazdoweOffer.tg ?? 0) & TG_LAST_MINUTE) !== 0, true);
  assert.equal(objazdoweOffer.ds, 'hist');
  assert.equal(seo2.byTheme['dla-rodzin'].offerCount, 0);

  const szyTopCityBreak = seo2.byOrigin.SZY.topOffers.find(
    (offer) => offer.h === 'Valletta City Break',
  );
  assert.ok(szyTopCityBreak);
  assert.equal(((szyTopCityBreak.tg ?? 0) & TG_CITY_BREAK) !== 0, true);
  assert.equal(((szyTopCityBreak.tg ?? 0) & TG_FIRST_MINUTE) !== 0, true);
  assert.equal(szyTopCityBreak.ds, 'op');

  const szyTerms2 = readGzipJson<HolidayV2TermsShard>(
    cdnDir,
    'v2/terms/SZY/2027-07.gen_tags_degraded_2.json',
  );
  assert.equal(szyTerms2.fl.some((mask) => (mask & HOLIDAY_SIGNAL_ROUND_TRIP) !== 0), true);
  assert.equal(szyTerms2.fl.some((mask) => (mask & HOLIDAY_SIGNAL_CITY_BREAK) !== 0), true);
}

test('degraded carry-forward reconstructs trip-type tags, applies hist-first discount precedence, and preserves objazdowe in SEO summary', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-v2-carry-tags-'));
  const cdnDir = join(workDir, 'cdn');
  const dbPath = join(workDir, 'holidays.sqlite');
  const db = openHolidaysLocalDb(dbPath);

  try {
    const { wawOffers, szyOffers } = makeCarryTagSeedOffers();
    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...szyOffers]);
    const clean1 = await publishV2Shards(
      db,
      'tags0001',
      new Map([
        ['WAW', 120],
        ['SZY', 30],
      ]),
      [makeFlyResult()],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_tags_clean_1',
      },
    );
    assert.equal(clean1.publish?.generation, 'gen_tags_clean_1');

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, wawOffers.slice(0, 90));
    const degradedFly = makeFlyResult({
      completedOrigins: ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'SZY'),
      errors: ['SZY/2027-07: HTTP 503'],
    });
    const degraded2 = await publishV2Shards(
      db,
      'tags0002',
      new Map([['WAW', 90]]),
      [degradedFly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-05',
        nowMs: Date.parse('2027-05-05T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_tags_degraded_2',
      },
    );
    assert.equal(degraded2.publish?.generation, 'gen_tags_degraded_2');
    assertCarriedStagedTripTags([...iterateStagedScoredOriginMonth(db.sqlite, 'SZY', '2027-07')]);
    assertCarriedSeoTripTags(cdnDir);
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

function makeEmptyJobResult(overrides: Partial<HolidaysJobResult> = {}): HolidaysJobResult {
  return {
    wafBlocked: false,
    uploads: [],
    originErrors: [],
    providerResults: [],
    v2Publish: null,
    v2Prune: null,
    ...overrides,
  };
}

test('runHolidaysCli sets process.exitCode = 1 on non-WAF guard abort and preserves 0 on dry-run or successful publish', async () => {
  const prevExitCode = process.exitCode;
  try {
    process.exitCode = undefined;
    await runHolidaysCli([], { HOLIDAYS_CDN_MODE: 'local' }, undefined, async () =>
      makeEmptyJobResult({ v2Publish: null, wafBlocked: false }),
    );
    assert.equal(process.exitCode, 1);

    process.exitCode = undefined;
    await runHolidaysCli(['--dry-run'], { HOLIDAYS_CDN_MODE: 'local' }, undefined, async () =>
      makeEmptyJobResult({ v2Publish: null, wafBlocked: false }),
    );
    assert.equal(process.exitCode, undefined);

    process.exitCode = undefined;
    await runHolidaysCli([], { HOLIDAYS_CDN_MODE: 'local' }, undefined, async () =>
      makeEmptyJobResult({
        v2Publish: {
          generation: 'ok_gen',
          filesPublished: 10,
          rawBytes: 1000,
          gzipBytes: 400,
          manifestPublished: true,
        },
        wafBlocked: false,
      }),
    );
    assert.equal(process.exitCode, undefined);
  } finally {
    process.exitCode = prevExitCode;
  }
});

function makeRawOffer(originIata: string, idx: number, host: HolidaySourceHost = 'fly.pl'): HolidayRawOffer {
  const token = `${FLY_TOKEN_PREFIX}_E2E_${originIata}_${String(idx).padStart(4, '0')}`;
  const offerUrl =
    host === 'dreamtours.pl'
      ? `https://dreamtours.pl/egipt,hurghada,hotel-${originIata.toLowerCase()}-${idx},${800000 + idx}`
      : `https://fly.pl/wycieczka/egipt,hurghada/hotel-${originIata.toLowerCase()}-${idx}/${token}/`;
  return {
    sourceHost: host,
    sourceOfferId: host === 'dreamtours.pl' ? `dt_${originIata}_${idx}` : token,
    hotelKey: `${host}-${originIata}-${idx}`,
    hotelName: `E2E Hotel ${originIata} ${idx}`,
    country: 'Egipt',
    region: 'Hurghada',
    city: 'Hurghada',
    tourOperator: 'Coral Travel',
    operatorCode: 'CORA',
    stars: 5,
    rating5: 4.5,
    reviewsCount: 140,
    originIata,
    departureDate: '2027-07-15',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2600 + idx * 20,
    operatorRefPln: null,
    imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/HRG/main.webp@webp',
    offerUrl,
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'hurghada',
  };
}

function makeProvider(
  host: HolidaySourceHost,
  offers: readonly HolidayRawOffer[],
  completedOrigins: readonly string[],
): HolidayProvider {
  return {
    host,
    async fetchOffers(ctx) {
      if (offers.length > 0) ctx.onOfferBatch([...offers]);
      return {
        host,
        requestsSent: completedOrigins.length,
        offersEmitted: offers.length,
        wafBlocked: false,
        errors: [],
        completedOrigins: [...completedOrigins],
      };
    },
  };
}

test('runHolidaysJob E2E preserves prior BER shards when Fly degrades 16/17 even if Dreamtours returns partial BER', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-e2e-ber-carry-'));
  const dbPath = join(workDir, 'holidays.sqlite');
  const cdnDir = join(workDir, 'cdn');

  try {
    const wawFly = Array.from({ length: 100 }, (_, i) => makeRawOffer('WAW', i, 'fly.pl'));
    const berFly = Array.from({ length: 25 }, (_, i) => makeRawOffer('BER', i, 'fly.pl'));
    const berDt = Array.from({ length: 2 }, (_, i) => makeRawOffer('BER', 100 + i, 'dreamtours.pl'));

    const run1 = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: '2027-05-01',
      nowMs: Date.parse('2027-05-01T02:00:00Z'),
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'ber_base_1',
      providers: {
        laneA: [makeProvider('fly.pl', [...wawFly, ...berFly], ALL_HOLIDAY_AIRPORT_CODES)],
        laneB: [makeProvider('dreamtours.pl', berDt, ALL_HOLIDAY_AIRPORT_CODES)],
      },
    });
    assert.equal(run1.v2Publish?.generation, 'ber_base_1');
    assert.equal(readManifest(cdnDir).origins.find((o) => o.code === 'BER')?.offerCount, 27);

    const run2 = await runHolidaysJob({
      baseUrl: '',
      token: '',
      dbPath,
      todayIso: '2027-05-02',
      nowMs: Date.parse('2027-05-02T02:00:00Z'),
      dryRun: false,
      skipImageHead: true,
      snitchEnv: {},
      cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
      v2Generation: 'ber_degraded_2',
      providers: {
        laneA: [
          makeProvider(
            'fly.pl',
            wawFly,
            ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'BER'),
          ),
        ],
        laneB: [makeProvider('dreamtours.pl', berDt, ALL_HOLIDAY_AIRPORT_CODES)],
      },
    });
    assert.equal(run2.v2Publish?.generation, 'ber_degraded_2');
    const manifest2 = readManifest(cdnDir);
    assert.equal(manifest2.gen, 'ber_degraded_2');
    assert.equal(manifest2.origins.find((o) => o.code === 'BER')?.offerCount, 27);
    assert.equal(
      readFileSync(join(cdnDir, DEGRADED_MARKER_FILENAME), 'utf8').trim(),
      'ber_degraded_2',
    );
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('LocalStaticCdnPublisher enforces 0644 files and 0755 directories even under restrictive umask', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-cdn-modes-'));
  const cdnDir = join(workDir, 'cdn');
  const prevUmask = process.umask(0o077);
  try {
    const publisher = new LocalStaticCdnPublisher({ cdnDir });
    await publisher.publishGeneration('perm_gen', [
      ['v2/terms/WAW/2027-07.perm_gen.json', JSON.stringify({ v: 2, gen: 'perm_gen' })],
      ['manifest.json', JSON.stringify({ v: 2, gen: 'perm_gen' })],
    ]);

    assert.equal(statSync(cdnDir).mode & 0o777, 0o755);
    assert.equal(statSync(join(cdnDir, 'v2')).mode & 0o777, 0o755);
    assert.equal(statSync(join(cdnDir, 'v2/terms')).mode & 0o777, 0o755);
    assert.equal(statSync(join(cdnDir, 'v2/terms/WAW')).mode & 0o777, 0o755);
    assert.equal(statSync(join(cdnDir, 'v2/terms/WAW/2027-07.perm_gen.json.gz')).mode & 0o777, 0o644);
    assert.equal(statSync(join(cdnDir, 'manifest.json')).mode & 0o777, 0o644);
    assert.equal(statSync(join(cdnDir, 'manifest.json.gz')).mode & 0o777, 0o644);
  } finally {
    process.umask(prevUmask);
    rmSync(workDir, { recursive: true, force: true });
  }
});

function formatWarsawMidnightOffsetUtcGen(daysOffset: number, warsawHour: number, warsawMin: number): {
  gen: string;
  updatedAt: number;
} {
  const now = new Date();
  const warsawDateStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Warsaw',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  const [y, m, d] = warsawDateStr.split('-').map(Number);
  const probeUtc = Date.UTC(y, m - 1, d + daysOffset, warsawHour, warsawMin, 0);
  const offsetParts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Warsaw',
    timeZoneName: 'shortOffset',
  })
    .formatToParts(new Date(probeUtc))
    .find((part) => part.type === 'timeZoneName')?.value;
  const offsetHours = Number((offsetParts ?? 'GMT+1').replace('GMT', '')) || 1;
  const targetMs = probeUtc - offsetHours * 3_600_000;
  const stamp = new Date(targetMs)
    .toISOString()
    .replace(/[-:]/g, '')
    .replace(/\.\d{3}Z$/, 'Z');
  return { gen: `${stamp}-test0001`, updatedAt: targetMs };
}

function writeExecutableStub(dir: string, name: string, script: string): void {
  const filePath = join(dir, name);
  writeFileSync(filePath, script, { mode: 0o755 });
  chmodSync(filePath, 0o755);
}

test('holidays-run.sh handles Warsaw date rollover, degraded marker retry, and EXIT trap chmod on exit 2', () => {
  const repoRoot = resolve(import.meta.dirname, '..', '..');
  const runScript = join(repoRoot, 'admin', 'vps', 'holidays-run.sh');
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-run-sh-'));
  const binDir = join(workDir, 'bin');
  const cdnDir = join(workDir, 'cdn');
  const stateDir = join(workDir, 'state');
  const lockFile = join(workDir, 'holidays.lock');
  const envFile = join(workDir, '.env.holidays');
  const ranMarker = join(workDir, 'node-ran.txt');

  mkdirSync(binDir, { recursive: true });
  mkdirSync(cdnDir, { recursive: true });
  writeFileSync(
    envFile,
    `HOLIDAYS_CDN_MODE=local\nHOLIDAYS_CDN_DIR=${cdnDir}\nIGNORE_MEM_CHECK=1\n`,
  );

  writeExecutableStub(binDir, 'flock', '#!/bin/sh\nshift\nshift\nexec "$@"\n');
  writeExecutableStub(binDir, 'timeout', '#!/bin/sh\nshift\nexec "$@"\n');
  writeExecutableStub(binDir, 'ionice', '#!/bin/sh\nshift\nshift\nexec "$@"\n');
  writeExecutableStub(
    binDir,
    'node',
    `#!/bin/sh
echo "ran" > "${ranMarker}"
if [ "\${MOCK_CREATE_SECRET_FILE:-0}" = "1" ]; then
  umask 077
  printf '{}' > "${cdnDir}/locked.json"
fi
exit "\${MOCK_NODE_EXIT:-0}"
`,
  );

  const baseEnv: NodeJS.ProcessEnv = {
    ...process.env,
    PATH: `${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
    REPO_DIR: workDir,
    ENV_FILE: envFile,
    LOCK_FILE: lockFile,
    VPS_STATE_DIR: stateDir,
    IGNORE_MEM_CHECK: '1',
  };

  try {
    const todayEarlyWarsaw = formatWarsawMidnightOffsetUtcGen(0, 0, 30);
    writeFileSync(
      join(cdnDir, 'manifest.json'),
      JSON.stringify({ v: 2, enabled: true, gen: todayEarlyWarsaw.gen, updatedAt: todayEarlyWarsaw.updatedAt }),
    );

    const skipClean = spawnSync('/bin/sh', [runScript, '--if-stale-today'], {
      env: baseEnv,
      encoding: 'utf8',
    });
    assert.equal(skipClean.status, 0, skipClean.stderr);
    assert.equal(existsSync(ranMarker), false);
    assert.ok(skipClean.stdout.includes('Europe/Warsaw'));

    writeFileSync(join(cdnDir, DEGRADED_MARKER_FILENAME), `${todayEarlyWarsaw.gen}\n`);
    const retryDegraded = spawnSync('/bin/sh', [runScript, '--if-stale-today'], {
      env: baseEnv,
      encoding: 'utf8',
    });
    assert.equal(retryDegraded.status, 0, retryDegraded.stderr);
    assert.equal(existsSync(ranMarker), true);
    assert.ok(retryDegraded.stdout.includes('degraded'));

    rmSync(ranMarker, { force: true });
    rmSync(join(cdnDir, DEGRADED_MARKER_FILENAME), { force: true });
    const yesterdayLateWarsaw = formatWarsawMidnightOffsetUtcGen(-1, 23, 30);
    writeFileSync(
      join(cdnDir, 'manifest.json'),
      JSON.stringify({
        v: 2,
        enabled: true,
        gen: yesterdayLateWarsaw.gen,
        updatedAt: yesterdayLateWarsaw.updatedAt,
      }),
    );
    const retryStale = spawnSync('/bin/sh', [runScript, '--if-stale-today'], {
      env: baseEnv,
      encoding: 'utf8',
    });
    assert.equal(retryStale.status, 0, retryStale.stderr);
    assert.equal(existsSync(ranMarker), true);

    rmSync(ranMarker, { force: true });
    const wafExit = spawnSync('/bin/sh', [runScript], {
      env: { ...baseEnv, MOCK_NODE_EXIT: '2', MOCK_CREATE_SECRET_FILE: '1' },
      encoding: 'utf8',
    });
    assert.equal(wafExit.status, 2);
    assert.equal(existsSync(join(cdnDir, 'locked.json')), true);
    assert.equal(statSync(join(cdnDir, 'locked.json')).mode & 0o777, 0o644);
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('deploy-holidays.sh verifies Europe/Warsaw timezone, guards crontab -l errors, and rejects broken marker blocks', () => {
  const repoRoot = resolve(import.meta.dirname, '..', '..');
  const deployScript = readFileSync(join(repoRoot, 'admin', 'vps', 'deploy-holidays.sh'), 'utf8');

  assert.ok(deployScript.includes('/etc/timezone'));
  assert.ok(deployScript.includes('timedatectl'));
  assert.ok(deployScript.includes('Europe/Warsaw'));
  assert.ok(deployScript.includes('# BEGIN PANPERYSKOP HOLIDAYS CRON'));
  assert.ok(deployScript.includes('# END PANPERYSKOP HOLIDAYS CRON'));
  assert.equal(deployScript.includes('grep -vE'), false);
  assert.equal(deployScript.includes('crontab -l 2>/dev/null'), false);

  const cronBlockStart = deployScript.indexOf('TMP_CRON=$(mktemp)');
  const cronBlockEnd = deployScript.indexOf('\ncrontab "$TMP_CRON"') + '\ncrontab "$TMP_CRON"'.length;
  assert.ok(cronBlockStart > 0 && cronBlockEnd > cronBlockStart);
  const cronSnippet = [
    '#!/bin/sh',
    'set -eu',
    'REPO_DIR=/opt/panperyskop',
    'LOGS_DIR=/opt/panperyskop/admin/vps/logs',
    deployScript.slice(cronBlockStart, cronBlockEnd),
    '',
  ].join('\n');

  const workDir = mkdtempSync(join(tmpdir(), 'holidays-deploy-cron-'));
  const binDir = join(workDir, 'bin');
  const installedCron = join(workDir, 'installed.cron');
  const snippetPath = join(workDir, 'run-cron-update.sh');
  mkdirSync(binDir, { recursive: true });
  writeFileSync(snippetPath, cronSnippet, { mode: 0o755 });
  writeExecutableStub(
    binDir,
    'crontab',
    `#!/bin/sh
if [ "\${1:-}" = "-l" ]; then
  if [ -n "\${MOCK_CRON_STDOUT:-}" ]; then
    printf '%s' "$MOCK_CRON_STDOUT"
  fi
  if [ -n "\${MOCK_CRON_STDERR:-}" ]; then
    printf '%s\n' "$MOCK_CRON_STDERR" >&2
  fi
  exit "\${MOCK_CRON_LIST_EXIT:-0}"
fi
cp "$1" "${installedCron}"
`,
  );

  const runSnippet = (extraEnv: NodeJS.ProcessEnv) => {
    rmSync(installedCron, { force: true });
    return spawnSync('/bin/sh', [snippetPath], {
      env: {
        ...process.env,
        PATH: `${binDir}:${process.env.PATH ?? '/usr/bin:/bin'}`,
        ...extraEnv,
      },
      encoding: 'utf8',
    });
  };

  try {
    const sampleCrontab = [
      'CRON_TZ=UTC',
      '0 5 * * * /usr/local/bin/other-job.sh',
      '# BEGIN panperyskop-holidays',
      'CRON_TZ=UTC',
      '0 1 * * * /opt/panperyskop/admin/vps/holidays-run.sh',
      '# END panperyskop-holidays',
      '# BEGIN PANPERYSKOP HOLIDAYS CRON',
      'CRON_TZ=UTC',
      '0 3 * * * /opt/panperyskop/admin/vps/holidays-run.sh',
      '# END PANPERYSKOP HOLIDAYS CRON',
      '15 6 * * * /usr/local/bin/second-job.sh',
      '',
    ].join('\n');

    const okUpdate = runSnippet({ MOCK_CRON_STDOUT: sampleCrontab, MOCK_CRON_LIST_EXIT: '0' });
    assert.equal(okUpdate.status, 0, okUpdate.stderr);
    const updatedText = readFileSync(installedCron, 'utf8');
    assert.ok(updatedText.includes('0 5 * * * /usr/local/bin/other-job.sh'));
    assert.ok(updatedText.includes('15 6 * * * /usr/local/bin/second-job.sh'));
    assert.equal(updatedText.includes('# BEGIN panperyskop-holidays'), false);
    assert.ok(updatedText.includes('# BEGIN PANPERYSKOP HOLIDAYS CRON'));

    const emptyCrontab = runSnippet({
      MOCK_CRON_STDERR: 'no crontab for root',
      MOCK_CRON_LIST_EXIT: '1',
    });
    assert.equal(emptyCrontab.status, 0, emptyCrontab.stderr);
    assert.ok(readFileSync(installedCron, 'utf8').includes('# BEGIN PANPERYSKOP HOLIDAYS CRON'));

    const listFailure = runSnippet({
      MOCK_CRON_STDERR: 'crontab: cannot open spool: Permission denied',
      MOCK_CRON_LIST_EXIT: '1',
    });
    assert.notEqual(listFailure.status, 0);
    assert.equal(existsSync(installedCron), false);
    assert.ok(listFailure.stderr.includes('refusing to modify crontab'));

    const unterminatedBegin = [
      '0 5 * * * /usr/local/bin/other-job.sh',
      '# BEGIN PANPERYSKOP HOLIDAYS CRON',
      '0 3 * * * /opt/panperyskop/admin/vps/holidays-run.sh',
      '15 6 * * * /usr/local/bin/second-job.sh',
      '',
    ].join('\n');
    const unterminatedRes = runSnippet({
      MOCK_CRON_STDOUT: unterminatedBegin,
      MOCK_CRON_LIST_EXIT: '0',
    });
    assert.notEqual(unterminatedRes.status, 0);
    assert.equal(existsSync(installedCron), false);
    assert.ok(unterminatedRes.stderr.includes('unterminated'));

    const orphanEnd = [
      '0 5 * * * /usr/local/bin/other-job.sh',
      '# END PANPERYSKOP HOLIDAYS CRON',
      '',
    ].join('\n');
    const orphanRes = runSnippet({
      MOCK_CRON_STDOUT: orphanEnd,
      MOCK_CRON_LIST_EXIT: '0',
    });
    assert.notEqual(orphanRes.status, 0);
    assert.equal(existsSync(installedCron), false);
    assert.ok(orphanRes.stderr.includes('unexpected'));

    const nestedBegin = [
      '# BEGIN PANPERYSKOP HOLIDAYS CRON',
      '# BEGIN panperyskop-holidays',
      '# END panperyskop-holidays',
      '# END PANPERYSKOP HOLIDAYS CRON',
      '',
    ].join('\n');
    const nestedRes = runSnippet({
      MOCK_CRON_STDOUT: nestedBegin,
      MOCK_CRON_LIST_EXIT: '0',
    });
    assert.notEqual(nestedRes.status, 0);
    assert.equal(existsSync(installedCron), false);
    assert.ok(nestedRes.stderr.includes('nested'));
  } finally {
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('N3: mergeDegradedOriginCounts applies max(prev, next) only to missingOrigins while completed origins adjust naturally', () => {
  const previous = new Map([
    ['WAW', 120],
    ['POZ', 80],
    ['SZY', 35],
    ['IEG', 25],
    ['RDO', 12],
  ]);
  const next = new Map([
    ['WAW', 90],
    ['POZ', 95],
    ['SZY', 30],
  ]);

  const merged = mergeDegradedOriginCounts(previous, next, ['SZY', 'IEG']);
  assert.equal(merged.get('WAW'), 90);
  assert.equal(merged.get('POZ'), 95);
  assert.equal(merged.get('SZY'), 35);
  assert.equal(merged.get('IEG'), 25);
  assert.equal(merged.has('RDO'), false);
});

test('N2: post-carry per-airport retention guard aborts when carry-forward yields 0 rows for an origin with prev >= 20', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-v2-post-carry-guard-'));
  const cdnDir = join(workDir, 'cdn');
  const dbPath = join(workDir, 'holidays.sqlite');
  const db = openHolidaysLocalDb(dbPath);

  try {
    const wawOffers = Array.from({ length: 120 }, (_, i) => makeOffer('WAW', i));
    const szyShortLived = Array.from({ length: 25 }, (_, i) =>
      makeOffer('SZY', i, { departureDate: '2027-05-03' }),
    );
    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...szyShortLived]);

    const clean = await publishV2Shards(
      db,
      'postc001',
      new Map([
        ['WAW', 120],
        ['SZY', 25],
      ]),
      [makeFlyResult()],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_postc_base',
      },
    );
    assert.equal(clean.publish?.generation, 'gen_postc_base');

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, wawOffers);
    const degradedFly = makeFlyResult({
      completedOrigins: ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'SZY'),
      errors: ['SZY/2027-05: timeout'],
    });
    const abortedEmptyCarry = await publishV2Shards(
      db,
      'postc002',
      new Map([['WAW', 120]]),
      [degradedFly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-05',
        nowMs: Date.parse('2027-05-05T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'gen_postc_empty_szy',
      },
    );
    assert.equal(abortedEmptyCarry.publish, null);
    assert.equal(readManifest(cdnDir).gen, 'gen_postc_base');
    assert.equal(readManifest(cdnDir).origins.find((o) => o.code === 'SZY')?.offerCount, 25);
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('N2: consecutive carry-forward caps at 2 days per origin, aborts on day > 2, and clears key on fresh publish', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-v2-carry-cap-'));
  const cdnDir = join(workDir, 'cdn');
  const dbPath = join(workDir, 'holidays.sqlite');
  const db = openHolidaysLocalDb(dbPath);

  try {
    const wawOffers = Array.from({ length: 120 }, (_, i) => makeOffer('WAW', i));
    const szyOffers = Array.from({ length: 25 }, (_, i) =>
      makeOffer('SZY', i, { departureDate: '2027-07-18' }),
    );
    const iegOffers = Array.from({ length: 25 }, (_, i) =>
      makeOffer('IEG', i, { departureDate: '2027-07-18' }),
    );
    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...szyOffers, ...iegOffers]);

    const day0 = await publishV2Shards(
      db,
      'capday00',
      new Map([
        ['WAW', 120],
        ['SZY', 25],
        ['IEG', 25],
      ]),
      [makeFlyResult()],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'cap_day0',
      },
    );
    assert.equal(day0.publish?.generation, 'cap_day0');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).size, 0);

    const missingSzyAndIeg = makeFlyResult({
      completedOrigins: ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'SZY' && code !== 'IEG'),
      errors: ['SZY/2027-07: HTTP 503', 'IEG/2027-07: HTTP 503'],
    });
    const missingSzyOnly = makeFlyResult({
      completedOrigins: ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'SZY'),
      errors: ['SZY/2027-07: HTTP 503'],
    });

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, wawOffers);
    const day1 = await publishV2Shards(
      db,
      'capday01',
      new Map([['WAW', 120]]),
      [missingSzyAndIeg],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-02',
        nowMs: Date.parse('2027-05-02T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'cap_day1',
      },
    );
    assert.equal(day1.publish?.generation, 'cap_day1');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).get('SZY'), '2027-05-02');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).get('IEG'), '2027-05-02');

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...iegOffers]);
    const day2 = await publishV2Shards(
      db,
      'capday02',
      new Map([
        ['WAW', 120],
        ['IEG', 25],
      ]),
      [missingSzyOnly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-03',
        nowMs: Date.parse('2027-05-03T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'cap_day2',
      },
    );
    assert.equal(day2.publish?.generation, 'cap_day2');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).get('SZY'), '2027-05-02');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).has('IEG'), false);

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...iegOffers]);
    const day3 = await publishV2Shards(
      db,
      'capday03',
      new Map([
        ['WAW', 120],
        ['IEG', 25],
      ]),
      [missingSzyOnly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-04',
        nowMs: Date.parse('2027-05-04T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'cap_day3',
      },
    );
    assert.equal(day3.publish?.generation, 'cap_day3');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).get('SZY'), '2027-05-02');

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...iegOffers]);
    const day4Expired = await publishV2Shards(
      db,
      'capday04',
      new Map([
        ['WAW', 120],
        ['IEG', 25],
      ]),
      [missingSzyOnly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-05',
        nowMs: Date.parse('2027-05-05T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'cap_day4_blocked',
      },
    );
    assert.equal(day4Expired.publish, null);
    assert.equal(readManifest(cdnDir).gen, 'cap_day3');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).get('SZY'), '2027-05-02');

    clearStagedScoredOffers(db.sqlite);
    stageScoredOfferBatch(db.sqlite, [...wawOffers, ...szyOffers, ...iegOffers]);
    const day5Recovered = await publishV2Shards(
      db,
      'capday05',
      new Map([
        ['WAW', 120],
        ['SZY', 25],
        ['IEG', 25],
      ]),
      [makeFlyResult()],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-06',
        nowMs: Date.parse('2027-05-06T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'cap_day5_clean',
      },
    );
    assert.equal(day5Recovered.publish?.generation, 'cap_day5_clean');
    assert.equal(readStoredCarriedOriginSince(db.sqlite).size, 0);
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});

test('N6: degraded marker writes before publishGeneration, restores on publish throw, and never blocks SQLite baseline persistence', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-v2-marker-n6-'));
  const cdnDir = join(workDir, 'cdn');
  const dbPath = join(workDir, 'holidays.sqlite');
  const db = openHolidaysLocalDb(dbPath);
  const markerPath = join(cdnDir, DEGRADED_MARKER_FILENAME);

  try {
    stageScoredOfferBatch(db.sqlite, [makeOffer('WAW', 0)]);
    const degradedFly = makeFlyResult({
      completedOrigins: ALL_HOLIDAY_AIRPORT_CODES.filter((code) => code !== 'SZY'),
      errors: ['SZY/2027-07: HTTP 503'],
    });
    const localPublisher = new LocalStaticCdnPublisher({ cdnDir });
    let markerSeenDuringPublish: string | null = null;
    const observingPublisher = {
      async publishGeneration(gen: string, artifacts: Iterable<readonly [string, string]>) {
        markerSeenDuringPublish = existsSync(markerPath)
          ? readFileSync(markerPath, 'utf8').trim()
          : null;
        return localPublisher.publishGeneration(gen, artifacts);
      },
      pruneOldGenerations: localPublisher.pruneOldGenerations.bind(localPublisher),
    };

    const pub1 = await publishV2Shards(
      db,
      'n6gen001',
      new Map([['WAW', 1]]),
      [degradedFly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T02:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnPublisher: observingPublisher,
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'n6_degraded_1',
      },
    );
    assert.equal(pub1.publish?.generation, 'n6_degraded_1');
    assert.equal(markerSeenDuringPublish, 'n6_degraded_1');

    const throwingPublisher = {
      async publishGeneration() {
        throw new Error('simulated publish crash');
      },
      pruneOldGenerations: localPublisher.pruneOldGenerations.bind(localPublisher),
    };
    await assert.rejects(
      () =>
        publishV2Shards(db, 'n6gen002', new Map([['WAW', 1]]), [degradedFly], null, {
          baseUrl: '',
          token: '',
          dbPath,
          todayIso: '2027-05-01',
          nowMs: Date.parse('2027-05-01T04:00:00Z'),
          dryRun: false,
          skipImageHead: true,
          snitchEnv: {},
          cdnPublisher: throwingPublisher,
          cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
          v2Generation: 'n6_degraded_crash',
        }),
      /simulated publish crash/,
    );
    assert.equal(readFileSync(markerPath, 'utf8').trim(), 'n6_degraded_1');
    assert.deepEqual(readStoredGenHistory(db.sqlite), ['n6_degraded_1']);

    rmSync(markerPath, { force: true });
    mkdirSync(markerPath, { recursive: true });
    writeFileSync(join(markerPath, 'blocker.txt'), 'blocks renameSync');

    const pub3 = await publishV2Shards(
      db,
      'n6gen003',
      new Map([['WAW', 1]]),
      [degradedFly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath,
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T06:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: {},
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'n6_marker_fail_safe',
      },
    );
    assert.equal(pub3.publish?.generation, 'n6_marker_fail_safe');
    assert.equal(readStoredGenHistory(db.sqlite)[0], 'n6_marker_fail_safe');
    assert.equal(readStoredV2OfferCount(db.sqlite), 1);
  } finally {
    db.close();
    rmSync(workDir, { recursive: true, force: true });
  }
});
