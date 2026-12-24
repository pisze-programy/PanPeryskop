import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HolidayProviderResult } from '../src/holidays/provider';
import {
  ALL_HOLIDAY_AIRPORT_CODES,
  checkPrimaryFlyGuard,
  evaluateV2PublishGuard,
  MIN_PRIMARY_FLY_COMPLETED_ORIGINS,
  selectAirportsForCommit,
  shouldSkipV2Publish,
} from '../src/seed/executors/vps/holidays/guards';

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
  assert.equal(selectAirportsForCommit(false, ALL_HOLIDAY_AIRPORT_CODES, [fly]).length, 17);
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
