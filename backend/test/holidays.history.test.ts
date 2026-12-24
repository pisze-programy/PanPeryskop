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
  buildOfferKey,
  collapseOffersByOfferKey,
  epochDayFromIso,
  recordAndEvaluateBatch,
  recordAndEvaluatePriceHistory,
} from '../src/holidays/priceHistory';
import {
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LOWEST_30D,
  HOLIDAY_SIGNAL_OP_PROMO,
  TG_FAMILY,
  TG_LAST_MINUTE,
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

test('P1-6: local_price_history retains 35 days and skips dead hotel_route_baseline writes', () => {
  assert.equal(DEFAULT_HISTORY_RETENTION_DAYS, 35);
  assert.equal(DEFAULT_BASELINE_RETENTION_DAYS, 180);

  const db = openHolidaysLocalDb(':memory:');
  try {
    const day0 = epochDayFromIso('2026-12-09');
    const day0Ms = Date.parse('2026-12-09T04:20:00Z');

    recordAndEvaluateBatch(db.sqlite, [makeRaw(2000)], day0, day0Ms);
    recordAndEvaluateBatch(db.sqlite, [makeRaw(2400)], day0 + 1, day0Ms + 86_400_000);
    recordAndEvaluatePriceHistory(db.sqlite, makeRaw(2200), day0 + 2, day0Ms + 2 * 86_400_000);

    const baselineCount = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM hotel_route_baseline')
      .get() as { cnt: number };
    assert.equal(baselineCount.cnt, 0);

    const after40Days = pruneAndCheckpointHolidaysDb(db.sqlite, day0 + 40, day0Ms + 40 * 86_400_000);
    assert.equal(after40Days.historyDeleted, 3);
    assert.equal(after40Days.keysDeleted, 1);
    assert.equal(after40Days.baselinesDeleted, 0);
  } finally {
    db.close();
  }
});

test('P1-6: multi-room same-offerKey collapse keeps lowest price deterministically and prevents fake next-day -22% drops', () => {
  const stdRoom = makeRaw(2100, {
    sourceOfferId: 'room-standard',
    rating5: null,
    reviewsCount: null,
    tagsMask: TG_FAMILY,
    flagsMask: 0,
  });
  const suiteRoom = makeRaw(2700, {
    sourceOfferId: 'room-suite',
    rating5: 4.6,
    reviewsCount: 250,
    tagsMask: TG_TOP_10 | TG_LAST_MINUTE,
    flagsMask: HOLIDAY_SIGNAL_OP_PROMO,
  });
  const samePriceAlpha = makeRaw(2100, { sourceOfferId: 'room-alpha' });
  const samePriceZeta = makeRaw(2100, { sourceOfferId: 'room-zeta' });

  const forward = collapseOffersByOfferKey([stdRoom, suiteRoom]);
  const reverse = collapseOffersByOfferKey([suiteRoom, stdRoom]);
  assert.equal(forward.length, 1);
  assert.equal(reverse.length, 1);
  assert.equal(forward[0].sourceOfferId, 'room-standard');
  assert.equal(reverse[0].sourceOfferId, 'room-standard');
  assert.equal(forward[0].pricePln, 2100);
  assert.equal(forward[0].rating5, 4.6);
  assert.equal(forward[0].reviewsCount, 250);
  assert.equal(forward[0].tagsMask, TG_FAMILY | TG_TOP_10);
  assert.equal(forward[0].flagsMask, 0);

  const tieForward = collapseOffersByOfferKey([samePriceZeta, samePriceAlpha]);
  const tieReverse = collapseOffersByOfferKey([samePriceAlpha, samePriceZeta]);
  assert.equal(tieForward[0].sourceOfferId, 'room-alpha');
  assert.equal(tieReverse[0].sourceOfferId, 'room-alpha');

  const db = openHolidaysLocalDb(':memory:');
  try {
    const day0 = epochDayFromIso('2026-12-09');
    const day0Ms = Date.parse('2026-12-09T04:20:00Z');
    const key = buildOfferKey(stdRoom);

    recordAndEvaluateBatch(db.sqlite, [stdRoom, suiteRoom], day0, day0Ms);
    recordAndEvaluateBatch(db.sqlite, [suiteRoom, stdRoom], day0 + 1, day0Ms + 86_400_000);

    const recordedPrices = db.sqlite
      .prepare('SELECT price_pln FROM local_price_history ORDER BY run_day ASC')
      .all() as Array<{ price_pln: number }>;
    assert.deepEqual(
      recordedPrices.map((row) => row.price_pln),
      [2100, 2100],
    );

    const day2SamePrice = recordAndEvaluateBatch(
      db.sqlite,
      [stdRoom, suiteRoom],
      day0 + 2,
      day0Ms + 2 * 86_400_000,
    );
    const evalDay2 = day2SamePrice.get(key);
    assert.ok(evalDay2);
    assert.equal(evalDay2.discountPercent, null);
    assert.equal(evalDay2.discountSource, null);
    assert.equal(evalDay2.extraFlags & HOLIDAY_SIGNAL_HIST_DROP, 0);

    const day3Drop = recordAndEvaluateBatch(
      db.sqlite,
      [
        makeRaw(1680, { sourceOfferId: 'room-standard' }),
        makeRaw(2300, { sourceOfferId: 'room-suite' }),
      ],
      day0 + 3,
      day0Ms + 3 * 86_400_000,
    );
    const evalDay3 = day3Drop.get(key);
    assert.ok(evalDay3);
    assert.equal(evalDay3.discountSource, 'hist');
    assert.equal(evalDay3.previousPricePln, 2100);
    assert.equal(evalDay3.discountPercent, 20);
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
