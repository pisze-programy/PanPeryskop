import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { openHolidaysLocalDb, stageScoredOfferBatch } from '../src/holidays/holidaysLocalDb';
import type { HolidayProviderResult } from '../src/holidays/provider';
import type { HolidayScoredOffer } from '../src/holidays/types';
import {
  ALL_HOLIDAY_AIRPORT_CODES,
  checkPrimaryFlyGuard,
  evaluateV2PublishGuard,
  isPrimaryFlyDegraded,
  MIN_PRIMARY_FLY_COMPLETED_ORIGINS,
  resolveEligibleCompletedOrigins,
  selectAirportsForCommit,
  shouldSkipV2Publish,
} from '../src/seed/executors/vps/holidays/guards';
import { publishV2Shards } from '../src/seed/executors/vps/holidays/v2Publisher';

function makeFlyResult(overrides: Partial<HolidayProviderResult> = {}): HolidayProviderResult {
  return {
    host: 'fly.pl',
    requestsSent: 802,
    offersEmitted: 500_000,
    wafBlocked: false,
    errors: [],
    completedOrigins: [...ALL_HOLIDAY_AIRPORT_CODES],
    ...overrides,
  };
}

function originsWithout(excluded: readonly string[]): string[] {
  const drop = new Set(excluded);
  return ALL_HOLIDAY_AIRPORT_CODES.filter((code) => !drop.has(code));
}

test('checkPrimaryFlyGuard passes cleanly when all 17 airports complete', () => {
  const fly = makeFlyResult();
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.equal(guard.abortReason, null);
  assert.equal(guard.warning, null);
  assert.equal(guard.completedCount, 17);
  assert.equal(guard.requiredCount, 17);
  assert.deepEqual(guard.missingOrigins, []);
  assert.deepEqual(guard.missingTier1Origins, []);

  const publish = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 500_000,
    hasPreviousGeneration: true,
    providerResults: [fly],
  });
  assert.equal(publish.abortReason, null);
  assert.equal(publish.warning, null);
  assert.equal(
    shouldSkipV2Publish({
      previousOfferCount: 500_000,
      nextOfferCount: 500_000,
      hasPreviousGeneration: true,
      providerResults: [fly],
    }),
    null,
  );
});

test('checkPrimaryFlyGuard passes with degradation warning when 15/17 complete and Tier-1 hubs are intact', () => {
  const fly = makeFlyResult({
    completedOrigins: originsWithout(['IEG', 'SZY']),
    errors: ['SZY/2027-07: HTTP 503', 'IEG/2027-08: timeout'],
  });
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.equal(guard.abortReason, null);
  assert.ok(guard.warning?.includes('15/17'));
  assert.ok(guard.warning?.includes('IEG'));
  assert.ok(guard.warning?.includes('SZY'));
  assert.equal(guard.completedCount, 15);
  assert.equal(guard.requiredCount, 17);
  assert.deepEqual(guard.missingOrigins, ['IEG', 'SZY']);
  assert.deepEqual(guard.missingTier1Origins, []);

  const publish = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 495_000,
    hasPreviousGeneration: true,
    providerResults: [fly],
  });
  assert.equal(publish.abortReason, null);
  assert.equal(publish.warning, guard.warning);
  assert.equal(
    shouldSkipV2Publish({
      previousOfferCount: 500_000,
      nextOfferCount: 495_000,
      hasPreviousGeneration: true,
      providerResults: [fly],
    }),
    null,
  );
  assert.equal(isPrimaryFlyDegraded(fly), true);
  const selected = selectAirportsForCommit(false, ALL_HOLIDAY_AIRPORT_CODES, [fly]);
  assert.equal(selected.length, 15);
  assert.equal(
    selected.some((airport) => airport.code === 'IEG' || airport.code === 'SZY'),
    false,
  );
  assert.deepEqual(
    resolveEligibleCompletedOrigins([
      fly,
      {
        host: 'dreamtours.pl',
        requestsSent: 100,
        offersEmitted: 500,
        wafBlocked: false,
        errors: [],
        completedOrigins: [...ALL_HOLIDAY_AIRPORT_CODES],
      },
    ]),
    originsWithout(['IEG', 'SZY']),
  );
});

test('checkPrimaryFlyGuard passes at exact 14/17 boundary when Tier-1 hubs are intact', () => {
  assert.equal(MIN_PRIMARY_FLY_COMPLETED_ORIGINS, 14);
  const fly = makeFlyResult({
    completedOrigins: originsWithout(['SZZ', 'IEG', 'SZY']),
  });
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.equal(guard.abortReason, null);
  assert.ok(guard.warning?.includes('14/17'));
  assert.deepEqual(guard.missingOrigins, ['SZZ', 'IEG', 'SZY']);
  assert.deepEqual(guard.missingTier1Origins, []);
});

test('checkPrimaryFlyGuard aborts when a Tier-1 hub (WAW) is missing even at 16/17', () => {
  const fly = makeFlyResult({
    completedOrigins: originsWithout(['WAW']),
    errors: ['WAW/2027-07: HTTP 503'],
  });
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.ok(guard.abortReason?.includes('missing Tier-1 origin(s): WAW'));
  assert.equal(guard.warning, null);
  assert.equal(guard.completedCount, 16);
  assert.deepEqual(guard.missingOrigins, ['WAW']);
  assert.deepEqual(guard.missingTier1Origins, ['WAW']);

  const skipReason = shouldSkipV2Publish({
    previousOfferCount: 500_000,
    nextOfferCount: 420_000,
    hasPreviousGeneration: true,
    providerResults: [fly],
  });
  assert.ok(skipReason?.includes('WAW'));
  assert.equal(selectAirportsForCommit(false, ALL_HOLIDAY_AIRPORT_CODES, [fly]).length, 16);
});

test('checkPrimaryFlyGuard aborts when fewer than 14 origins complete', () => {
  const thirteenOrigins = ALL_HOLIDAY_AIRPORT_CODES.slice(0, 13);
  const fly = makeFlyResult({
    completedOrigins: thirteenOrigins,
    errors: ['PRG/2027-07: HTTP 503'],
  });
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.ok(guard.abortReason?.includes('primary fly.pl incomplete'));
  assert.ok(guard.abortReason?.includes('13/17'));
  assert.equal(guard.warning, null);
  assert.equal(guard.completedCount, 13);
  assert.deepEqual(guard.missingTier1Origins, []);

  const skipReason = shouldSkipV2Publish({
    previousOfferCount: 500_000,
    nextOfferCount: 410_000,
    hasPreviousGeneration: true,
    providerResults: [fly],
  });
  assert.ok(skipReason?.includes('primary fly.pl incomplete'));
  assert.equal(selectAirportsForCommit(false, ALL_HOLIDAY_AIRPORT_CODES, [fly]).length, 13);
});

test('checkPrimaryFlyGuard ignores duplicate or unknown codes when counting completed origins', () => {
  const thirteenOrigins = ALL_HOLIDAY_AIRPORT_CODES.slice(0, 13);
  const fly = makeFlyResult({
    completedOrigins: [...thirteenOrigins, 'WAW', 'KTW', 'XYZ'],
  });
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.ok(guard.abortReason?.includes('13/17'));
  assert.equal(guard.warning, null);
  assert.equal(guard.completedCount, 13);
});

test('checkPrimaryFlyGuard aborts when fly.pl is WAF-blocked', () => {
  const fly = makeFlyResult({
    wafBlocked: true,
    errors: ['WAW/2027-05: WAF block (403)'],
  });
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.equal(guard.abortReason, 'primary fly.pl WAF-blocked');
  assert.equal(guard.warning, null);
  assert.equal(
    shouldSkipV2Publish({
      previousOfferCount: 500_000,
      nextOfferCount: 500_000,
      hasPreviousGeneration: true,
      providerResults: [fly],
    }),
    'primary fly.pl WAF-blocked',
  );
});

test('checkPrimaryFlyGuard aborts on zero emitted offers with errors when previous generation exists', () => {
  const fly = makeFlyResult({
    offersEmitted: 0,
    errors: ['fly.pl upstream empty'],
  });
  const guard = checkPrimaryFlyGuard([fly], true);

  assert.ok(guard.abortReason?.includes('emitted 0 offers'));
  assert.equal(guard.warning, null);
});

test('isPrimaryFlyDegraded returns false for 17/17 and true for 14-16 degraded origins', () => {
  assert.equal(isPrimaryFlyDegraded(makeFlyResult()), false);
  assert.equal(isPrimaryFlyDegraded(makeFlyResult({ completedOrigins: originsWithout(['SZY']) })), true);
  assert.equal(
    isPrimaryFlyDegraded(makeFlyResult({ completedOrigins: originsWithout(['IEG', 'SZY']) })),
    true,
  );
  assert.equal(
    isPrimaryFlyDegraded(makeFlyResult({ completedOrigins: originsWithout(['SZZ', 'IEG', 'SZY']) })),
    true,
  );
});

test('evaluateV2PublishGuard excludes degraded Fly missingOrigins from per-airport retention while still enforcing healthy origins', () => {
  const degradedFly = makeFlyResult({
    completedOrigins: originsWithout(['RDO', 'SZY']),
    errors: ['RDO/2027-07: timeout', 'SZY/2027-08: HTTP 503'],
  });
  const previousOriginCounts = new Map([
    ['WAW', 1000],
    ['POZ', 400],
    ['RDO', 120],
    ['SZY', 80],
  ]);

  const allowed = evaluateV2PublishGuard({
    previousOfferCount: 1600,
    nextOfferCount: 1400,
    hasPreviousGeneration: true,
    providerResults: [degradedFly],
    previousOriginCounts,
    nextOriginCounts: new Map([
      ['WAW', 1000],
      ['POZ', 400],
    ]),
  });
  assert.equal(allowed.abortReason, null);
  assert.ok(allowed.warning?.includes('15/17'));

  const healthyDrop = evaluateV2PublishGuard({
    previousOfferCount: 1600,
    nextOfferCount: 1150,
    hasPreviousGeneration: true,
    providerResults: [degradedFly],
    previousOriginCounts,
    nextOriginCounts: new Map([
      ['WAW', 1000],
      ['POZ', 150],
    ]),
  });
  assert.ok(healthyDrop.abortReason?.includes('airport POZ dropped >50%'));
  assert.equal(healthyDrop.warning, null);
});

test('evaluateV2PublishGuard degrades r.pl WAF when major primaries stay healthy and aborts on dreamtours.pl or fly.pl WAF with prior gen', () => {
  const healthyFly = makeFlyResult();
  const healthyDreamtours: HolidayProviderResult = {
    host: 'dreamtours.pl',
    requestsSent: 100,
    offersEmitted: 60_000,
    wafBlocked: false,
    errors: [],
    completedOrigins: [...ALL_HOLIDAY_AIRPORT_CODES],
  };
  const blockedRainbow: HolidayProviderResult = {
    host: 'r.pl',
    requestsSent: 12,
    offersEmitted: 0,
    wafBlocked: true,
    errors: ['r.pl WAF 403'],
    completedOrigins: [],
  };
  const blockedDreamtours: HolidayProviderResult = {
    host: 'dreamtours.pl',
    requestsSent: 10,
    offersEmitted: 0,
    wafBlocked: true,
    errors: ['dreamtours.pl WAF 403'],
    completedOrigins: [],
  };
  const blockedWakacje: HolidayProviderResult = {
    host: 'wakacje.pl',
    requestsSent: 10,
    offersEmitted: 0,
    wafBlocked: true,
    errors: ['wakacje.pl WAF 403'],
    completedOrigins: [],
  };

  const withPriorRainbow = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 490_000,
    hasPreviousGeneration: true,
    providerResults: [healthyFly, healthyDreamtours, blockedRainbow],
  });
  assert.equal(withPriorRainbow.abortReason, null);
  assert.ok(withPriorRainbow.warning?.includes('r.pl'));
  assert.ok(withPriorRainbow.warning?.includes('WAF-blocked'));

  const rainbowOnlyWithPrior = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 470_000,
    hasPreviousGeneration: true,
    providerResults: [blockedRainbow],
  });
  assert.ok(rainbowOnlyWithPrior.abortReason?.includes('WAF-blocked'));
  assert.ok(rainbowOnlyWithPrior.abortReason?.includes('r.pl'));
  assert.equal(rainbowOnlyWithPrior.warning, null);

  const degradedFlyWithRainbowWaf = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 470_000,
    hasPreviousGeneration: true,
    providerResults: [
      makeFlyResult({ completedOrigins: originsWithout(['IEG', 'SZY']) }),
      healthyDreamtours,
      blockedRainbow,
    ],
  });
  assert.equal(degradedFlyWithRainbowWaf.abortReason, null);
  assert.ok(degradedFlyWithRainbowWaf.warning?.includes('15/17'));
  assert.ok(degradedFlyWithRainbowWaf.warning?.includes('r.pl'));

  const withPriorDreamtours = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 460_000,
    hasPreviousGeneration: true,
    providerResults: [healthyFly, blockedDreamtours],
  });
  assert.ok(withPriorDreamtours.abortReason?.includes('WAF-blocked'));
  assert.ok(withPriorDreamtours.abortReason?.includes('dreamtours.pl'));
  assert.equal(withPriorDreamtours.warning, null);

  const withPriorDreamtoursAndRainbow = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 450_000,
    hasPreviousGeneration: true,
    providerResults: [healthyFly, blockedDreamtours, blockedRainbow],
  });
  assert.ok(withPriorDreamtoursAndRainbow.abortReason?.includes('dreamtours.pl'));

  const bootstrapDreamtoursBlocked = evaluateV2PublishGuard({
    previousOfferCount: 0,
    nextOfferCount: 470_000,
    hasPreviousGeneration: false,
    providerResults: [healthyFly, blockedDreamtours],
  });
  assert.equal(bootstrapDreamtoursBlocked.abortReason, null);
  assert.ok(bootstrapDreamtoursBlocked.warning?.includes('dreamtours.pl'));

  const auxOnlyBlocked = evaluateV2PublishGuard({
    previousOfferCount: 500_000,
    nextOfferCount: 490_000,
    hasPreviousGeneration: true,
    providerResults: [healthyFly, healthyDreamtours, blockedWakacje],
  });
  assert.equal(auxOnlyBlocked.abortReason, null);
  assert.equal(auxOnlyBlocked.warning, null);
});

interface RecordedSnitchRequest {
  path: string;
  body: Record<string, unknown>;
}

function readHttpBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function startSnitchStub(): Promise<{
  server: Server;
  url: string;
  requests: RecordedSnitchRequest[];
}> {
  const requests: RecordedSnitchRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    readHttpBody(req)
      .then((raw) => {
        requests.push({ path: req.url ?? '', body: JSON.parse(raw) as Record<string, unknown> });
        res.statusCode = 200;
        res.end('{"ok":true}');
      })
      .catch(() => {
        res.statusCode = 500;
        res.end();
      });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const port = (server.address() as AddressInfo).port;
  return { server, url: `http://127.0.0.1:${port}`, requests };
}

function makeScoredSampleOffer(): HolidayScoredOffer {
  return {
    sourceHost: 'fly.pl',
    sourceOfferId: 'guard-warn-1',
    offerKey: 'fly.pl:guard-warn-1',
    routeMonthKey: 'WAW:Egipt:2027-07',
    hotelKey: '189516',
    hotelName: 'Sunrise Resort',
    country: 'Egipt',
    region: 'Hurghada',
    city: 'Hurghada',
    tourOperator: 'Top Touristik',
    operatorCode: 'TOPT',
    stars: 5,
    rating5: 4.6,
    reviewsCount: 200,
    originIata: 'WAW',
    departureDate: '2027-07-10',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2899,
    operatorRefPln: null,
    imageUrl: 'https://cdn-1.fly.pl/_/rs:fill:400:300/plain/TOPT/IMG/HRG/main.webp@webp',
    offerUrl:
      'https://fly.pl/wycieczka/egipt,hurghada/sunrise-resort/pcIXoyTq4bfBwUAX_BLGwcAAogPvEux4w_GUARD1/',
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
    score: 82,
  };
}

test('publishV2Shards emits degradation warning log and partial Snitch alert on 15/17 fly.pl publish', async () => {
  const workDir = mkdtempSync(join(tmpdir(), 'holidays-v2-warn-'));
  const cdnDir = join(workDir, 'cdn');
  const db = openHolidaysLocalDb(join(workDir, 'holidays.sqlite'));
  const snitch = await startSnitchStub();
  const capturedLogs: string[] = [];
  const origLog = console.log;
  console.log = (...args: unknown[]) => {
    capturedLogs.push(args.map(String).join(' '));
  };

  try {
    stageScoredOfferBatch(db.sqlite, [makeScoredSampleOffer()]);
    const degradedFly = makeFlyResult({
      completedOrigins: originsWithout(['IEG', 'SZY']),
      errors: ['IEG/2027-07: timeout', 'SZY/2027-08: HTTP 503'],
    });
    const degradedRes = await publishV2Shards(
      db,
      'abcd1234',
      new Map([['WAW', 1]]),
      [degradedFly],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath: join(workDir, 'holidays.sqlite'),
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T03:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: { SNITCH_URL: snitch.url, SNITCH_TOKEN: 'snitch-tok' },
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'warn_15_17',
      },
    );

    assert.equal(degradedRes.publish?.generation, 'warn_15_17');
    assert.ok(degradedRes.warning?.includes('15/17'));
    assert.ok(degradedRes.warning?.includes('IEG'));
    assert.ok(degradedRes.warning?.includes('SZY'));
    assert.ok(capturedLogs.some((line) => line.includes('WARN:') && line.includes('15/17')));
    assert.equal(snitch.requests.length, 1);
    assert.equal(snitch.requests[0].path, '/v1/report');
    assert.equal(snitch.requests[0].body.source, 'panperyskop/holidays/v2-publish-degraded');
    assert.equal(snitch.requests[0].body.status, 'partial');

    capturedLogs.length = 0;
    const healthyRes = await publishV2Shards(
      db,
      'efgh5678',
      new Map([['WAW', 1]]),
      [makeFlyResult()],
      null,
      {
        baseUrl: '',
        token: '',
        dbPath: join(workDir, 'holidays.sqlite'),
        todayIso: '2027-05-01',
        nowMs: Date.parse('2027-05-01T04:00:00Z'),
        dryRun: false,
        skipImageHead: true,
        snitchEnv: { SNITCH_URL: snitch.url, SNITCH_TOKEN: 'snitch-tok' },
        cdnEnv: { HOLIDAYS_CDN_MODE: 'local', HOLIDAYS_CDN_DIR: cdnDir },
        v2Generation: 'healthy_17_17',
      },
    );

    assert.equal(healthyRes.publish?.generation, 'healthy_17_17');
    assert.equal(healthyRes.warning, null);
    assert.equal(capturedLogs.some((line) => line.includes('WARN:')), false);
    assert.equal(snitch.requests.length, 1);
  } finally {
    console.log = origLog;
    db.close();
    await new Promise<void>((resolve) => snitch.server.close(() => resolve()));
    rmSync(workDir, { recursive: true, force: true });
  }
});
