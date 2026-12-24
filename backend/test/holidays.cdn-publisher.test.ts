import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  HOLIDAY_AIRPORTS,
  v2AggregateTermsPath,
  type HolidayV2TermsShard,
} from '../src/config/holidays';
import {
  decodeXmlEntities,
  DEFAULT_MIN_KEPT_GENERATIONS,
  DEFAULT_R2_CONCURRENCY,
  LocalStaticCdnPublisher,
  parseListObjectsV2Xml,
  R2SigV4CdnPublisher,
  selectKeptGenerations,
  type HolidayCdnArtifactEntry,
} from '../src/holidays/infra/cdnPublisher';
import type { HolidayScoredOffer } from '../src/holidays/types';
import {
  buildDecadeTermsShardStreaming,
  createHolidayV2CatalogAccumulator,
} from '../src/holidays/v2';

const TODAY = '2027-06-01';
const NOW_MS = Date.parse('2027-06-01T08:00:00Z');

test('decodeXmlEntities decodes &amp; last so NextContinuationToken never double-decodes', () => {
  assert.equal(decodeXmlEntities('tok&amp;lt;1&amp;gt;2&lt;3&gt;'), 'tok&lt;1&gt;2<3>');
  assert.equal(decodeXmlEntities('a&amp;b&quot;c&apos;d'), `a&b"c'd`);

  const xml =
    '<ListBucketResult><IsTruncated>true</IsTruncated>' +
    '<NextContinuationToken>1abc&amp;lt;def&amp;amp;ghi</NextContinuationToken>' +
    '<Contents><Key>v2/hotels/catalog.gen1.json</Key><LastModified>2027-06-01T01:00:00.000Z</LastModified></Contents>' +
    '</ListBucketResult>';
  const parsed = parseListObjectsV2Xml(xml);
  assert.equal(parsed.nextContinuationToken, '1abc&lt;def&amp;ghi');
  assert.deepEqual(parsed.keys, ['v2/hotels/catalog.gen1.json']);
});

test('R2SigV4CdnPublisher decodes XML-escaped NextContinuationToken across paginated prune calls', async () => {
  const seenTokens: string[] = [];
  const deletedUrls: string[] = [];
  const expectedToken = 'tok&lt;page=2&x=1';
  const xmlEscapedToken = 'tok&amp;lt;page=2&amp;x=1';

  const publisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    minKeepGenerations: DEFAULT_MIN_KEPT_GENERATIONS,
    sleepMs: async () => undefined,
    fetchImpl: async (input, init) => {
      const parsed = new URL(String(input));
      const method = init?.method ?? 'GET';
      assert.ok(init?.signal instanceof AbortSignal);

      if (method === 'GET' && !parsed.searchParams.has('continuation-token')) {
        const xml =
          '<ListBucketResult><IsTruncated>true</IsTruncated>' +
          `<NextContinuationToken>${xmlEscapedToken}</NextContinuationToken>` +
          '<Contents><Key>v2/hotels/catalog.g1.json</Key><LastModified>2027-06-01T01:00:00.000Z</LastModified></Contents>' +
          '<Contents><Key>v2/hotels/catalog.g2.json</Key><LastModified>2027-06-01T02:00:00.000Z</LastModified></Contents>' +
          '<Contents><Key>v2/hotels/catalog.g3.json</Key><LastModified>2027-06-01T03:00:00.000Z</LastModified></Contents>' +
          '</ListBucketResult>';
        return new Response(xml, { status: 200 });
      }
      if (method === 'GET') {
        seenTokens.push(parsed.searchParams.get('continuation-token') ?? '');
        const xml =
          '<ListBucketResult><IsTruncated>false</IsTruncated>' +
          '<Contents><Key>v2/hotels/catalog.g4.json</Key><LastModified>2027-06-01T04:00:00.000Z</LastModified></Contents>' +
          '<Contents><Key>v2/hotels/catalog.g5.json</Key><LastModified>2027-06-01T05:00:00.000Z</LastModified></Contents>' +
          '</ListBucketResult>';
        return new Response(xml, { status: 200 });
      }
      if (method === 'DELETE') {
        deletedUrls.push(parsed.pathname);
        return new Response(null, { status: 204 });
      }
      return new Response('', { status: 200 });
    },
    now: () => new Date(NOW_MS),
  });

  const prune = await publisher.pruneOldGenerations(['g5']);
  assert.deepEqual(seenTokens, [expectedToken]);
  assert.deepEqual(prune.deletedPaths, ['v2/hotels/catalog.g1.json']);
  assert.equal(deletedUrls.length, 1);
});

test('R2SigV4CdnPublisher retries transient 5xx/network/timeout errors up to 3 times with backoff, enforces default concurrency 2, and breaks early on error', async () => {
  assert.equal(DEFAULT_R2_CONCURRENCY, 2);

  const delays: number[] = [];
  let transientAttempts = 0;
  let activePuts = 0;
  let maxConcurrentPuts = 0;

  const retryingPublisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    retryBaseDelayMs: 50,
    sleepMs: async (ms) => {
      delays.push(ms);
    },
    fetchImpl: async (input, init) => {
      const url = String(input);
      assert.ok(init?.signal instanceof AbortSignal);
      activePuts += 1;
      maxConcurrentPuts = Math.max(maxConcurrentPuts, activePuts);
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 5));
      activePuts -= 1;

      if (url.includes('catalog.retry1.json')) {
        transientAttempts += 1;
        if (transientAttempts === 1) return new Response('bad gateway', { status: 502 });
        if (transientAttempts === 2) throw new TypeError('network reset');
        if (transientAttempts === 3) {
          const timeoutErr = new DOMException('timed out', 'TimeoutError');
          throw timeoutErr;
        }
      }
      return new Response('', { status: 200 });
    },
    now: () => new Date(NOW_MS),
  });

  const entries: HolidayCdnArtifactEntry[] = [
    ['v2/hotels/catalog.retry1.json', JSON.stringify({ v: 2, gen: 'retry1' })],
    ...Array.from({ length: 8 }, (_, idx): HolidayCdnArtifactEntry => [
      `v2/browse/O${idx}.retry1.json`,
      JSON.stringify({ idx }),
    ]),
    ['manifest.json', JSON.stringify({ v: 2, gen: 'retry1' })],
  ];

  const published = await retryingPublisher.publishGeneration('retry1', entries);
  assert.equal(published.manifestPublished, true);
  assert.equal(transientAttempts, 4);
  assert.deepEqual(delays, [50, 100, 200]);
  assert.ok(maxConcurrentPuts <= 2, `Expected concurrency <= 2, observed ${maxConcurrentPuts}`);

  let timeoutAttempts = 0;
  const timeoutPublisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    requestTimeoutMs: 25,
    retryBaseDelayMs: 5,
    sleepMs: async () => undefined,
    fetchImpl: async (_input, init) => {
      timeoutAttempts += 1;
      if (timeoutAttempts === 1) {
        return new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        });
      }
      return new Response('', { status: 200 });
    },
    now: () => new Date(NOW_MS),
  });
  const timeoutRes = await timeoutPublisher.publishGeneration('to1', [
    ['v2/hotels/catalog.to1.json', JSON.stringify({ v: 2, gen: 'to1' })],
  ]);
  assert.equal(timeoutRes.filesPublished, 1);
  assert.equal(timeoutAttempts, 2);

  let yieldedCount = 0;
  let generatorClosed = false;
  function* largeArtifactGenerator(): Generator<HolidayCdnArtifactEntry> {
    try {
      for (let i = 0; i < 50; i++) {
        yieldedCount += 1;
        yield [`v2/browse/ITEM${i}.abort1.json`, JSON.stringify({ i })];
      }
      yield ['manifest.json', JSON.stringify({ v: 2, gen: 'abort1' })];
    } finally {
      generatorClosed = true;
    }
  }

  let abortAttempts = 0;
  const abortingPublisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    sleepMs: async () => undefined,
    fetchImpl: async () => {
      abortAttempts += 1;
      return new Response('forbidden', { status: 403 });
    },
    now: () => new Date(NOW_MS),
  });

  await assert.rejects(
    () => abortingPublisher.publishGeneration('abort1', largeArtifactGenerator()),
    /failed \(403\)/,
  );
  assert.equal(generatorClosed, true);
  assert.ok(yieldedCount < 10, `Expected early loop break, yielded ${yieldedCount} of 51 entries`);
  assert.ok(abortAttempts <= 3, `Non-retryable 403 should not retry, saw ${abortAttempts}`);
});

test('LocalStaticCdnPublisher prune keeps 4 generations and cleans orphan .tmp.* files while sparing live writes', async () => {
  assert.deepEqual(
    selectKeptGenerations('gen5', ['gen4', 'gen3', 'gen2', 'gen1']),
    ['gen5', 'gen4', 'gen3', 'gen2'],
  );

  const dir = mkdtempSync(join(tmpdir(), 'panperyskop-cdn-prune4-'));
  try {
    const publisher = new LocalStaticCdnPublisher({
      cdnDir: dir,
      minKeepGenerations: DEFAULT_MIN_KEPT_GENERATIONS,
    });
    const gens = ['g1', 'g2', 'g3', 'g4', 'g5'];
    for (let i = 0; i < gens.length; i++) {
      const gen = gens[i];
      await publisher.publishGeneration(gen, [
        [`v2/hotels/catalog.${gen}.json`, JSON.stringify({ v: 2, gen })],
        ['manifest.json', JSON.stringify({ v: 2, gen })],
      ]);
      const t = new Date(NOW_MS + i * 60_000);
      utimesSync(join(dir, `v2/hotels/catalog.${gen}.json.gz`), t, t);
    }

    const deadPidTmp = join(dir, 'v2/hotels/catalog.g5.json.gz.tmp.999999.deadbeef');
    const oldLivePidTmp = join(dir, `v2/hotels/catalog.g5.json.gz.tmp.${process.pid}.old00001`);
    const freshLivePidTmp = join(dir, `v2/hotels/catalog.g5.json.gz.tmp.${process.pid}.live0001`);
    const orphanManifestTmp = join(dir, 'manifest.json.tmp.999999.cafe1234');
    writeFileSync(deadPidTmp, 'partial');
    writeFileSync(oldLivePidTmp, 'stale');
    writeFileSync(freshLivePidTmp, 'active');
    writeFileSync(orphanManifestTmp, 'partial-manifest');
    const oldTime = new Date(Date.now() - 10 * 60 * 1000);
    utimesSync(oldLivePidTmp, oldTime, oldTime);

    const pruned = await publisher.pruneOldGenerations(['g5']);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.g1.json.gz')), false);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.g2.json.gz')), true);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.g3.json.gz')), true);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.g4.json.gz')), true);
    assert.equal(existsSync(join(dir, 'v2/hotels/catalog.g5.json.gz')), true);
    assert.equal(existsSync(deadPidTmp), false);
    assert.equal(existsSync(oldLivePidTmp), false);
    assert.equal(existsSync(orphanManifestTmp), false);
    assert.equal(existsSync(freshLivePidTmp), true);
    assert.equal(pruned.deletedCount, 4);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('Test Gap #3: 60k-row streaming ALL decade shard build + R2SigV4CdnPublisher stays well under 192 MB heap', async () => {
  const ROW_COUNT = 60_000;
  const HOTEL_COUNT = 1_500;
  const gen = 'stress60k';
  const origins = HOLIDAY_AIRPORTS.map((airport) => airport.code);
  const operators = ['Coral Travel', 'Itaka', 'Rainbow', 'Top Touristik', 'Exim Tours'];

  function makeStreamOffer(idx: number): HolidayScoredOffer {
    const hotelNum = idx % HOTEL_COUNT;
    const originIata = origins[idx % origins.length];
    const day = 1 + (idx % 10);
    const dayStr = String(day).padStart(2, '0');
    const token = `STRESS60K_TOKEN_${String(idx).padStart(7, '0')}`;
    const pricePln = 1400 + (idx % 300) * 15;
    return {
      sourceHost: 'fly.pl',
      sourceOfferId: token,
      hotelKey: `stress-hotel-${hotelNum}`,
      hotelName: `Stress Hotel ${hotelNum}`,
      country: hotelNum % 2 === 0 ? 'Grecja' : 'Turcja',
      region: hotelNum % 2 === 0 ? 'Kreta' : 'Antalya',
      city: 'Center',
      tourOperator: operators[idx % operators.length],
      operatorCode: 'STRS',
      stars: 4 + (hotelNum % 2),
      rating5: 4.4,
      reviewsCount: 150,
      originIata,
      departureDate: `2027-07-${dayStr}`,
      nights: 7 + (idx % 4),
      boardGroup: idx % 3 === 0 ? 'hb' : 'all_inclusive',
      boardDesc: idx % 3 === 0 ? 'Dwa posiłki' : 'All Inclusive',
      pricePln,
      operatorRefPln: null,
      imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/STRS/IMG/H/1.webp@webp',
      offerUrl: `https://fly.pl/wycieczka/grecja,kreta/stress-hotel-${hotelNum}/${token}/`,
      tagsMask: 0,
      flagsMask: 0,
      giataCode: String(500_000 + hotelNum),
      regionCluster: 'Kreta',
      offerKey: `stress:${idx}`,
      routeMonthKey: `stress:${originIata}:2027-07`,
      firstSeenAt: NOW_MS,
      discountPercent: null,
      previousPricePln: null,
      discountSource: null,
      cornerBadge: null,
      operatorCount: idx % 5 === 0 ? 2 : 1,
      maxOperatorPricePln: idx % 5 === 0 ? pricePln + 250 : null,
      score: 75 + (idx % 200) / 10,
    };
  }

  const catalogAcc = createHolidayV2CatalogAccumulator();
  for (let i = 0; i < HOTEL_COUNT; i++) {
    catalogAcc.addOffer(makeStreamOffer(i));
  }
  const builtCatalog = catalogAcc.finalize(gen, NOW_MS);
  const lookup = {
    hotelIndexByKey: builtCatalog.hotelIndexByKey,
    hotelSlugByIndex: builtCatalog.hotelSlugByIndex,
    operatorIndexByName: builtCatalog.operatorIndexByName,
    originIndexByCode: builtCatalog.originIndexByCode,
    totalHotels: builtCatalog.catalog.hotels.length,
  };

  function* stream60kOffers(): Generator<HolidayScoredOffer> {
    for (let i = 0; i < ROW_COUNT; i++) {
      yield makeStreamOffer(i);
    }
  }

  const shard = await buildDecadeTermsShardStreaming(stream60kOffers(), {
    origin: 'ALL',
    yearMonth: '2027-07',
    decade: 1,
    gen,
    todayIso: TODAY,
    lookup,
  });

  assert.ok(shard);
  assert.equal(shard.count, ROW_COUNT);
  assert.equal(shard.sc.length, ROW_COUNT);
  assert.equal(shard.mp?.length, ROW_COUNT);
  assert.equal(shard.or?.length, ROW_COUNT);
  assert.ok(shard.z[0] <= shard.z[ROW_COUNT - 1]);

  let putCount = 0;
  const r2Publisher = new R2SigV4CdnPublisher({
    accountId: 'acc123',
    bucket: 'panperyskop-holidays',
    accessKeyId: 'KEYID',
    secretAccessKey: 'SECRETKEY',
    fetchImpl: async () => {
      putCount += 1;
      return new Response('', { status: 200 });
    },
    now: () => new Date(NOW_MS),
  });

  const shardPath = v2AggregateTermsPath('ALL', '2027-07', 1, gen);
  const pubResult = await r2Publisher.publishGeneration(gen, [
    [shardPath, JSON.stringify(shard)],
    ['manifest.json', JSON.stringify({ v: 2, gen })],
  ]);
  assert.equal(putCount, 2);
  assert.equal(pubResult.manifestPublished, true);

  const heapMb = process.memoryUsage().heapUsed / (1024 * 1024);
  assert.ok(
    heapMb < 160,
    `Expected heapUsed well under 192 MB after 60k-row streaming decade build+publish, got ${heapMb.toFixed(1)} MB`,
  );

  const typedShard: HolidayV2TermsShard = shard;
  assert.equal(typedShard.baseDay, '2027-07-01');
  assert.ok(typedShard.sc[0] >= 0 && typedShard.sc[0] <= 1000);
});
