import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync } from 'node:zlib';
import type {
  HolidayV2BrowseShard,
  HolidayV2Catalog,
  HolidayV2Manifest,
  HolidayV2TermsShard,
} from '../src/config/holidays';
import {
  HOLIDAY_SIGNAL_FIRST_MINUTE,
  HOLIDAY_SIGNAL_OP_PROMO,
  TG_FIRST_MINUTE,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/config/holidaySignals';
import {
  clearStagedScoredOffers,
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
  readStoredV2OfferCount,
  readStoredV2OriginCounts,
} from '../src/seed/executors/vps/holidays/v2MetaStore';
import {
  DEGRADED_MARKER_FILENAME,
  publishV2Shards,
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
    assert.equal(storedOrigins?.get('WAW'), 120);
    assert.equal(storedOrigins?.get('SZY'), 31);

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
