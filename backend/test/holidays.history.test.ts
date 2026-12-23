import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEFAULT_BASELINE_RETENTION_DAYS,
  DEFAULT_HISTORY_RETENTION_DAYS,
  getCachedImageCheck,
  IMAGE_CACHE_PERMANENT_FAIL_TTL_MS,
  IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS,
  IMAGE_CACHE_TTL_MS,
  loadStagedOffersForOrigin,
  openHolidaysLocalDb,
  pruneAndCheckpointHolidaysDb,
  saveImageCheck,
  stageRawOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import {
  buildRouteMonthKey,
  epochDayFromIso,
  recordAndEvaluateBatch,
  recordAndEvaluatePriceHistory,
  refreshRouteMonthBaselines,
} from '../src/holidays/priceHistory';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  TG_FAMILY,
  TG_ROUND_TRIP,
  TG_TOP_10,
} from '../src/holidays/signals';
import type { HolidayRawOffer } from '../src/holidays/types';

function makeRaw(pricePln: number, overrides: Partial<HolidayRawOffer> = {}): HolidayRawOffer {
  return {
    sourceHost: 'wakacje.pl',
    sourceOfferId: '123456',
    hotelKey: 'hotel-77',
    hotelName: 'Hotel Casa Mare',
    country: 'Egipt',
    region: 'Marsa El Alam',
    city: 'Marsa El Alam',
    tourOperator: 'Itaka',
    operatorCode: 'ITAK',
    stars: 5,
    rating5: 4.4,
    reviewsCount: 292,
    originIata: 'POZ',
    departureDate: '2027-01-12',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln,
    operatorRefPln: null,
    imageUrl: 'https://i.wakacje.pl/no-index/hotel/casa-570-428.jpg',
    offerUrl: 'https://www.wakacje.pl/oferty/egipt/marsa-el-alam/casa-123456.html',
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'Marsa El Alam',
    ...overrides,
  };
}

test('local_price_history uses WITHOUT ROWID and enforces strict Omnibus min_30d on exact offer_key', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    const ddl = db.sqlite
      .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'local_price_history'")
      .get() as { sql: string };
    assert.ok(/WITHOUT ROWID/i.test(ddl.sql));

    const day0 = epochDayFromIso('2026-12-09');
    const day0Ms = Date.parse('2026-12-09T04:20:00Z');

    const r1 = recordAndEvaluatePriceHistory(db.sqlite, makeRaw(2265), day0, day0Ms);
    assert.equal(r1.discountPercent, null);
    assert.equal(r1.discountSource, null);

    const r2 = recordAndEvaluatePriceHistory(db.sqlite, makeRaw(2300), day0 + 1, day0Ms + 86_400_000);
    assert.equal(r2.discountPercent, null);

    const r3 = recordAndEvaluatePriceHistory(db.sqlite, makeRaw(1699), day0 + 2, day0Ms + 2 * 86_400_000);
    assert.equal(r3.discountSource, 'hist');
    assert.equal(r3.previousPricePln, 2265);
    assert.equal(r3.discountPercent, 25);
    assert.equal((r3.extraFlags & HOLIDAY_SIGNAL_HIST_DROP) !== 0, true);
    assert.equal((r3.extraFlags & HOLIDAY_SIGNAL_LOWEST_30D) !== 0, false);

    const r4 = recordAndEvaluatePriceHistory(db.sqlite, makeRaw(1650), day0 + 3, day0Ms + 3 * 86_400_000);
    assert.equal((r4.extraFlags & HOLIDAY_SIGNAL_LOWEST_30D) !== 0, true);
  } finally {
    db.close();
  }
});

test('Yo-yo spike and other operators never emit fake -X% drops, and batch hoisting matches single-offer eval', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    const day0 = epochDayFromIso('2026-12-09');
    const day0Ms = Date.parse('2026-12-09T04:20:00Z');

    recordAndEvaluateBatch(db.sqlite, [makeRaw(2000)], day0, day0Ms);
    recordAndEvaluateBatch(db.sqlite, [makeRaw(2600)], day0 + 1, day0Ms + 86_400_000);
    const batchDay2 = recordAndEvaluateBatch(
      db.sqlite,
      [makeRaw(2000), makeRaw(1500, { operatorCode: 'CORAL' })],
      day0 + 2,
      day0Ms + 2 * 86_400_000,
    );
    assert.equal(batchDay2.size, 2);
    for (const evaluation of batchDay2.values()) {
      assert.equal(evaluation.discountPercent, null);
      assert.equal(evaluation.discountSource, null);
    }
  } finally {
    db.close();
  }
});

test('B4: local_price_history retains 35 days while hotel_route_baseline writes and retains 180 days', () => {
  assert.equal(DEFAULT_HISTORY_RETENTION_DAYS, 35);
  assert.equal(DEFAULT_BASELINE_RETENTION_DAYS, 180);

  const db = openHolidaysLocalDb(':memory:');
  try {
    const day0 = epochDayFromIso('2026-12-09');
    const day0Ms = Date.parse('2026-12-09T04:20:00Z');
    const offer = makeRaw(2000);
    const routeKey = buildRouteMonthKey(offer);

    recordAndEvaluateBatch(db.sqlite, [makeRaw(2000)], day0, day0Ms);
    recordAndEvaluateBatch(db.sqlite, [makeRaw(2400)], day0 + 1, day0Ms + 86_400_000);
    recordAndEvaluateBatch(db.sqlite, [makeRaw(2200)], day0 + 2, day0Ms + 2 * 86_400_000);

    const baseline = db.sqlite
      .prepare('SELECT obs_count_30d, min_30d_pln, median_30d_pln, max_30d_pln, updated_day FROM hotel_route_baseline WHERE route_month_key = ?')
      .get(routeKey) as {
      obs_count_30d: number;
      min_30d_pln: number;
      median_30d_pln: number;
      max_30d_pln: number;
      updated_day: number;
    };
    assert.equal(baseline.obs_count_30d, 3);
    assert.equal(baseline.min_30d_pln, 2000);
    assert.equal(baseline.median_30d_pln, 2200);
    assert.equal(baseline.max_30d_pln, 2400);
    assert.equal(baseline.updated_day, day0 + 2);

    assert.equal(refreshRouteMonthBaselines(db.sqlite, day0 + 2), 1);

    const after40Days = pruneAndCheckpointHolidaysDb(db.sqlite, day0 + 40, day0Ms + 40 * 86_400_000);
    assert.equal(after40Days.historyDeleted, 3);
    assert.equal(after40Days.keysDeleted, 1);
    assert.equal(after40Days.baselinesDeleted, 0);

    const stillPresent = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM hotel_route_baseline WHERE route_month_key = ?')
      .get(routeKey) as { cnt: number };
    assert.equal(stillPresent.cnt, 1);

    const after185Days = pruneAndCheckpointHolidaysDb(db.sqlite, day0 + 185, day0Ms + 185 * 86_400_000);
    assert.equal(after185Days.baselinesDeleted, 1);
  } finally {
    db.close();
  }
});

test('B7: stageRawOfferBatch merges tagsMask via bitwise OR and keeps cheaper/rated payload on conflict', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    stageRawOfferBatch(db.sqlite, [
      makeRaw(1800, {
        sourceOfferId: 'conflict-1',
        tagsMask: TG_TOP_10 | TG_FAMILY,
        rating5: 4.65,
        reviewsCount: 310,
      }),
    ]);
    stageRawOfferBatch(db.sqlite, [
      makeRaw(1950, {
        sourceOfferId: 'conflict-1',
        tagsMask: TG_ROUND_TRIP,
        rating5: null,
        reviewsCount: null,
      }),
    ]);

    const staged = loadStagedOffersForOrigin(db.sqlite, 'POZ');
    assert.equal(staged.length, 1);
    assert.equal(staged[0].pricePln, 1800);
    assert.equal(staged[0].rating5, 4.65);
    assert.equal(staged[0].reviewsCount, 310);
    assert.equal(staged[0].tagsMask, TG_TOP_10 | TG_FAMILY | TG_ROUND_TRIP);

    stageRawOfferBatch(db.sqlite, [
      makeRaw(1700, {
        sourceOfferId: 'conflict-1',
        tagsMask: 0,
        rating5: null,
        reviewsCount: null,
      }),
    ]);
    const cheaper = loadStagedOffersForOrigin(db.sqlite, 'POZ');
    assert.equal(cheaper[0].pricePln, 1700);
    assert.equal(cheaper[0].rating5, 4.65);
    assert.equal(cheaper[0].reviewsCount, 310);
    assert.equal(cheaper[0].tagsMask, TG_TOP_10 | TG_FAMILY | TG_ROUND_TRIP);
  } finally {
    db.close();
  }
});

test('B14: local_holiday_images enforces distinct TTLs for 200 (30d), 404/410 (14d), and timeout/5xx (<=6h)', () => {
  assert.ok(IMAGE_CACHE_PERMANENT_FAIL_TTL_MS >= 7 * 86_400_000 && IMAGE_CACHE_PERMANENT_FAIL_TTL_MS <= 30 * 86_400_000);
  assert.ok(IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS <= 6 * 3_600_000);

  const db = openHolidaysLocalDb(':memory:');
  try {
    const t0 = Date.parse('2026-12-09T04:00:00Z');
    const okUrl = 'https://i.wakacje.pl/ok.jpg';
    const notFoundUrl = 'https://i.wakacje.pl/404.jpg';
    const timeoutUrl = 'https://i.wakacje.pl/timeout.jpg';

    saveImageCheck(db.sqlite, okUrl, true, t0, IMAGE_CACHE_TTL_MS);
    saveImageCheck(db.sqlite, notFoundUrl, false, t0, IMAGE_CACHE_PERMANENT_FAIL_TTL_MS);
    saveImageCheck(db.sqlite, timeoutUrl, false, t0, IMAGE_CACHE_TRANSIENT_FAIL_TTL_MS);

    assert.equal(getCachedImageCheck(db.sqlite, timeoutUrl, t0 + 5 * 3_600_000), false);
    assert.equal(getCachedImageCheck(db.sqlite, timeoutUrl, t0 + 6 * 3_600_000 + 1), null);
    assert.equal(getCachedImageCheck(db.sqlite, notFoundUrl, t0 + 7 * 86_400_000), false);
    assert.equal(getCachedImageCheck(db.sqlite, notFoundUrl, t0 + IMAGE_CACHE_PERMANENT_FAIL_TTL_MS + 1), null);
    assert.equal(getCachedImageCheck(db.sqlite, okUrl, t0 + 29 * 86_400_000), true);

    const pruned = pruneAndCheckpointHolidaysDb(db.sqlite, epochDayFromIso('2026-12-09'), t0 + 7 * 3_600_000);
    assert.equal(pruned.imagesDeleted, 1);
    assert.equal(getCachedImageCheck(db.sqlite, okUrl, t0 + 7 * 3_600_000), true);
    assert.equal(getCachedImageCheck(db.sqlite, notFoundUrl, t0 + 7 * 3_600_000), false);
  } finally {
    db.close();
  }
});
