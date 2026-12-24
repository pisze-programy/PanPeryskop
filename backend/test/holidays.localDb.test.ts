import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_PRUNE_BATCH_SIZE,
  getCachedImageCheck,
  HOLIDAYS_LOCAL_PRUNE_SQL,
  IMAGE_CACHE_TTL_MS,
  iterateStagedRawOffersForOriginMonth,
  iterateStagedScoredAggregateDecade,
  iterateStagedScoredOriginMonth,
  loadStagedRawOffersForOriginMonth,
  loadStagedScoredAggregateDecade,
  loadStagedScoredOriginMonth,
  openHolidaysLocalDb,
  pruneAndCheckpointHolidaysDb,
  saveImageCheck,
  stageRawOfferBatch,
  stageScoredOfferBatch,
} from '../src/holidays/holidaysLocalDb';
import { epochDayFromIso, recordAndEvaluateBatch } from '../src/holidays/priceHistory';
import type { HolidayRawOffer, HolidayScoredOffer } from '../src/holidays/types';

function makeRawOffer(overrides: Partial<HolidayRawOffer> = {}): HolidayRawOffer {
  return {
    sourceHost: 'fly.pl',
    sourceOfferId: 'offer-1',
    hotelKey: 'hotel-1',
    hotelName: 'Hotel Sun',
    country: 'Grecja',
    region: 'Kreta',
    city: 'Chania',
    tourOperator: 'Itaka',
    operatorCode: 'ITAK',
    stars: 4,
    rating5: 4.5,
    reviewsCount: 120,
    originIata: 'WAW',
    departureDate: '2027-06-05',
    nights: 7,
    boardGroup: 'all_inclusive',
    boardDesc: 'All Inclusive',
    pricePln: 2100,
    operatorRefPln: null,
    imageUrl: 'https://cdn-1.fly.pl/hotel-sun.jpg',
    offerUrl: 'https://fly.pl/wycieczka/grecja,kreta/hotel-sun/ABCDEFGHIJKLMNOPQR/',
    tagsMask: 0,
    flagsMask: 0,
    giataCode: null,
    regionCluster: 'Kreta',
    ...overrides,
  };
}

function makeScoredOffer(overrides: Partial<HolidayScoredOffer> = {}): HolidayScoredOffer {
  const base = makeRawOffer(overrides);
  return {
    ...base,
    offerKey: `${base.sourceHost}:${base.hotelKey}:${base.operatorCode}:${base.originIata}:${base.departureDate}:${base.nights}:${base.boardGroup}`,
    routeMonthKey: `${base.hotelKey}:${base.originIata}:${base.departureDate.slice(0, 7)}:${base.nights}:${base.boardGroup}`,
    firstSeenAt: Date.parse('2026-12-09T04:00:00Z'),
    discountPercent: null,
    previousPricePln: null,
    discountSource: null,
    cornerBadge: null,
    operatorCount: 1,
    maxOperatorPricePln: null,
    score: 72.5,
    ...overrides,
  };
}

test('iterateStagedScoredAggregateDecade streams ALL and PL15 decades lazily without full-array load', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    stageScoredOfferBatch(db.sqlite, [
      makeScoredOffer({ sourceOfferId: 'd1-waw', originIata: 'WAW', departureDate: '2027-06-03' }),
      makeScoredOffer({ sourceOfferId: 'd1-ber', originIata: 'BER', departureDate: '2027-06-10' }),
      makeScoredOffer({ sourceOfferId: 'd2-poz', originIata: 'POZ', departureDate: '2027-06-15' }),
      makeScoredOffer({ sourceOfferId: 'd3-prg', originIata: 'PRG', departureDate: '2027-06-25' }),
    ]);

    const allDecade1 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, false)];
    assert.deepEqual(
      allDecade1.map((offer) => offer.sourceOfferId),
      ['d1-waw', 'd1-ber'],
    );
    assert.deepEqual(
      allDecade1,
      loadStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, false),
    );

    const pl15Decade1 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, true)];
    assert.deepEqual(
      pl15Decade1.map((offer) => offer.sourceOfferId),
      ['d1-waw'],
    );

    const allDecade2 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 2, false)];
    assert.deepEqual(
      allDecade2.map((offer) => offer.sourceOfferId),
      ['d2-poz'],
    );

    const pl15Decade3 = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 3, true)];
    assert.deepEqual(pl15Decade3, []);

    const firstOnly: string[] = [];
    for (const offer of iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 1, false)) {
      firstOnly.push(offer.sourceOfferId);
      break;
    }
    assert.deepEqual(firstOnly, ['d1-waw']);

    const afterEarlyBreak = [...iterateStagedScoredAggregateDecade(db.sqlite, '2027-06', 3, false)];
    assert.deepEqual(
      afterEarlyBreak.map((offer) => offer.sourceOfferId),
      ['d3-prg'],
    );
  } finally {
    db.close();
  }
});

test('iterateStagedScoredOriginMonth and iterateStagedRawOffersForOriginMonth stream matching rows', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    stageRawOfferBatch(db.sqlite, [
      makeRawOffer({ sourceOfferId: 'raw-1', originIata: 'POZ', departureDate: '2027-07-04' }),
      makeRawOffer({ sourceOfferId: 'raw-2', originIata: 'POZ', departureDate: '2027-07-20' }),
      makeRawOffer({ sourceOfferId: 'raw-3', originIata: 'WAW', departureDate: '2027-07-10' }),
    ]);
    stageScoredOfferBatch(db.sqlite, [
      makeScoredOffer({ sourceOfferId: 'sc-1', originIata: 'POZ', departureDate: '2027-07-04' }),
      makeScoredOffer({ sourceOfferId: 'sc-2', originIata: 'POZ', departureDate: '2027-07-20' }),
      makeScoredOffer({ sourceOfferId: 'sc-3', originIata: 'POZ', departureDate: '2027-08-01' }),
    ]);

    const rawStreamed = [...iterateStagedRawOffersForOriginMonth(db.sqlite, 'POZ', '2027-07')];
    assert.deepEqual(
      rawStreamed.map((offer) => offer.sourceOfferId),
      ['raw-1', 'raw-2'],
    );
    assert.deepEqual(rawStreamed, loadStagedRawOffersForOriginMonth(db.sqlite, 'POZ', '2027-07'));

    const scoredStreamed = [...iterateStagedScoredOriginMonth(db.sqlite, 'POZ', '2027-07')];
    assert.deepEqual(
      scoredStreamed.map((offer) => offer.sourceOfferId),
      ['sc-1', 'sc-2'],
    );
    assert.deepEqual(scoredStreamed, loadStagedScoredOriginMonth(db.sqlite, 'POZ', '2027-07'));
  } finally {
    db.close();
  }
});

function explainQueryDetails(sqlite: DatabaseSync, sql: string): string[] {
  const rows = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all() as Array<{ detail: string }>;
  return rows.map((row) => String(row.detail));
}

function assertIndexedSearchWithoutScan(
  sqlite: DatabaseSync,
  label: string,
  sql: string,
): void {
  const details = explainQueryDetails(sqlite, sql);
  assert.ok(details.length > 0, `${label}: empty query plan`);
  assert.ok(
    details.some((line) => /\bSEARCH\b/.test(line)),
    `${label}: expected SEARCH in plan, got: ${details.join(' | ')}`,
  );
  const scanLines = details.filter((line) => /\bSCAN\b/.test(line));
  assert.equal(
    scanLines.length,
    0,
    `${label}: unexpected SCAN in plan: ${details.join(' | ')}`,
  );
}

test('EXPLAIN QUERY PLAN proves indexed SEARCH with zero SCAN on all prune and lookup queries', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    const day0 = epochDayFromIso('2026-12-09');
    const day0Ms = Date.parse('2026-12-09T04:00:00Z');
    const sampleOffers = Array.from({ length: 12 }, (_, idx) =>
      makeRawOffer({
        sourceOfferId: `plan-${idx}`,
        hotelKey: `hotel-${idx % 4}`,
        originIata: idx % 2 === 0 ? 'WAW' : 'BER',
        departureDate: `2027-06-${String((idx % 28) + 1).padStart(2, '0')}`,
        pricePln: 2000 + idx * 50,
      }),
    );
    recordAndEvaluateBatch(db.sqlite, sampleOffers, day0, day0Ms);
    stageRawOfferBatch(db.sqlite, sampleOffers);
    stageScoredOfferBatch(
      db.sqlite,
      sampleOffers.map((offer) => makeScoredOffer(offer)),
    );
    saveImageCheck(db.sqlite, 'https://cdn-1.fly.pl/a.jpg', true, day0Ms, IMAGE_CACHE_TTL_MS);

    const indexedQueries: ReadonlyArray<readonly [string, string]> = [
      ['prune_price_history', HOLIDAYS_LOCAL_PRUNE_SQL.priceHistory],
      ['prune_offer_keys', HOLIDAYS_LOCAL_PRUNE_SQL.offerKeys],
      ['prune_route_baselines', HOLIDAYS_LOCAL_PRUNE_SQL.routeBaselines],
      ['prune_expired_images', HOLIDAYS_LOCAL_PRUNE_SQL.expiredImages],
      ['prune_legacy_images', HOLIDAYS_LOCAL_PRUNE_SQL.legacyImages],
      [
        'lookup_offer_key',
        'SELECT offer_seq, first_seen_at FROM local_offer_keys WHERE offer_key = ?',
      ],
      [
        'lookup_price_history_30d',
        'SELECT price_pln FROM local_price_history WHERE offer_seq = ? AND run_day >= ? AND run_day < ? ORDER BY run_day ASC',
      ],
      [
        'lookup_route_month_30d',
        `SELECT h.price_pln
         FROM local_offer_keys k
         JOIN local_price_history h ON h.offer_seq = k.offer_seq
         WHERE k.route_month_key = ? AND h.run_day >= ? AND h.run_day <= ?`,
      ],
      [
        'lookup_active_route_months',
        `SELECT DISTINCT k.route_month_key
         FROM local_offer_keys k
         JOIN local_price_history h ON h.offer_seq = k.offer_seq
         WHERE h.run_day >= ? AND h.run_day <= ?`,
      ],
      [
        'lookup_image_cache',
        'SELECT ok, checked_at, expires_at FROM local_holiday_images WHERE url = ?',
      ],
      [
        'lookup_stage_raw_pk',
        'SELECT payload FROM stage_raw_offers WHERE source_host = ? AND source_offer_id = ?',
      ],
      [
        'lookup_stage_raw_origin_month',
        'SELECT payload FROM stage_raw_offers WHERE origin_iata = ? AND year_month = ?',
      ],
      [
        'lookup_stage_raw_cursor',
        'SELECT rowid, payload FROM stage_raw_offers WHERE origin_iata = ? AND rowid > ? ORDER BY rowid ASC LIMIT ?',
      ],
      [
        'lookup_stage_scored_cursor',
        'SELECT rowid, payload FROM stage_scored_offers WHERE rowid > ? ORDER BY rowid ASC LIMIT ?',
      ],
      [
        'lookup_stage_scored_origin_month',
        'SELECT payload FROM stage_scored_offers WHERE origin_iata = ? AND year_month = ?',
      ],
      [
        'lookup_stage_scored_all_decade',
        'SELECT payload FROM stage_scored_offers WHERE year_month = ? AND day_of_month >= ? AND day_of_month <= ?',
      ],
      [
        'lookup_stage_scored_pl15_decade',
        'SELECT payload FROM stage_scored_offers WHERE is_pl15 = 1 AND year_month = ? AND day_of_month >= ? AND day_of_month <= ?',
      ],
    ];

    for (const [label, sql] of indexedQueries) {
      assertIndexedSearchWithoutScan(db.sqlite, label, sql);
    }
  } finally {
    db.close();
  }
});

test('pruneAndCheckpointHolidaysDb deletes expired rows in small batches while preserving fresh rows', () => {
  assert.ok(DEFAULT_PRUNE_BATCH_SIZE >= 1000);
  const db = openHolidaysLocalDb(':memory:');
  try {
    const oldDay = epochDayFromIso('2026-01-01');
    const midDay = epochDayFromIso('2026-05-01');
    const today = epochDayFromIso('2026-08-01');
    const nowMs = Date.parse('2026-08-01T04:00:00Z');

    const oldOffers = Array.from({ length: 5 }, (_, idx) =>
      makeRawOffer({ sourceOfferId: `old-${idx}`, hotelKey: `old-hotel-${idx}` }),
    );
    const freshOffers = Array.from({ length: 2 }, (_, idx) =>
      makeRawOffer({ sourceOfferId: `fresh-${idx}`, hotelKey: `fresh-hotel-${idx}` }),
    );

    recordAndEvaluateBatch(db.sqlite, oldOffers, oldDay, nowMs - 200 * 86_400_000);
    recordAndEvaluateBatch(db.sqlite, oldOffers, oldDay + 1, nowMs - 199 * 86_400_000);
    recordAndEvaluateBatch(db.sqlite, freshOffers, midDay, nowMs - 90 * 86_400_000);
    recordAndEvaluateBatch(db.sqlite, freshOffers, today - 2, nowMs - 2 * 86_400_000);

    const writtenBaselines = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM hotel_route_baseline')
      .get() as { cnt: number };
    assert.equal(writtenBaselines.cnt, 0);

    const legacyBaselineStmt = db.sqlite.prepare(
      `INSERT INTO hotel_route_baseline (
         route_month_key, obs_count_30d, min_30d_pln, median_30d_pln, max_30d_pln, updated_day
       ) VALUES (?, 3, 2000, 2100, 2200, ?)`,
    );
    for (let i = 0; i < 5; i++) {
      legacyBaselineStmt.run(`legacy-old-route-${i}`, oldDay + 1);
    }
    for (let i = 0; i < 2; i++) {
      legacyBaselineStmt.run(`legacy-fresh-route-${i}`, today - 2);
    }

    for (let i = 0; i < 5; i++) {
      saveImageCheck(db.sqlite, `https://cdn-1.fly.pl/expired-${i}.jpg`, true, nowMs - 10_000, 5_000);
    }
    for (let i = 0; i < 2; i++) {
      saveImageCheck(db.sqlite, `https://cdn-1.fly.pl/fresh-${i}.jpg`, true, nowMs, IMAGE_CACHE_TTL_MS);
    }
    const legacyStmt = db.sqlite.prepare(
      'INSERT INTO local_holiday_images (url, ok, checked_at, expires_at) VALUES (?, 1, ?, 0)',
    );
    for (let i = 0; i < 3; i++) {
      legacyStmt.run(`https://cdn-1.fly.pl/legacy-old-${i}.jpg`, nowMs - IMAGE_CACHE_TTL_MS - 10_000);
    }
    legacyStmt.run('https://cdn-1.fly.pl/legacy-fresh.jpg', nowMs - 1000);

    const summary = pruneAndCheckpointHolidaysDb(db.sqlite, today, nowMs, 35, 180, 2);
    assert.equal(summary.historyDeleted, 12);
    assert.equal(summary.keysDeleted, 5);
    assert.equal(summary.baselinesDeleted, 5);
    assert.equal(summary.imagesDeleted, 8);

    const remainingHistory = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM local_price_history')
      .get() as { cnt: number };
    assert.equal(remainingHistory.cnt, 2);

    const remainingKeys = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM local_offer_keys')
      .get() as { cnt: number };
    assert.equal(remainingKeys.cnt, 2);

    const remainingBaselines = db.sqlite
      .prepare('SELECT COUNT(*) AS cnt FROM hotel_route_baseline')
      .get() as { cnt: number };
    assert.equal(remainingBaselines.cnt, 2);

    assert.equal(getCachedImageCheck(db.sqlite, 'https://cdn-1.fly.pl/fresh-0.jpg', nowMs), true);
    assert.equal(getCachedImageCheck(db.sqlite, 'https://cdn-1.fly.pl/legacy-fresh.jpg', nowMs), true);
    assert.equal(getCachedImageCheck(db.sqlite, 'https://cdn-1.fly.pl/expired-0.jpg', nowMs), null);
    assert.equal(getCachedImageCheck(db.sqlite, 'https://cdn-1.fly.pl/legacy-old-0.jpg', nowMs), null);
  } finally {
    db.close();
  }
});

test('openHolidaysLocalDb upgrades legacy schema without expires_at and creates prune indexes', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-holidays-db-upgrade-'));
  const dbPath = join(dir, 'legacy.sqlite');
  try {
    const legacy = new DatabaseSync(dbPath);
    legacy.exec(`
      CREATE TABLE local_holiday_images (
        url TEXT PRIMARY KEY,
        ok INTEGER NOT NULL,
        checked_at INTEGER NOT NULL
      );
      CREATE TABLE stage_raw_offers (
        source_host TEXT NOT NULL,
        source_offer_id TEXT NOT NULL,
        origin_iata TEXT NOT NULL,
        payload TEXT NOT NULL,
        PRIMARY KEY (source_host, source_offer_id)
      );
    `);
    legacy.close();

    const upgraded = openHolidaysLocalDb(dbPath);
    try {
      assertIndexedSearchWithoutScan(
        upgraded.sqlite,
        'upgraded_prune_expired_images',
        HOLIDAYS_LOCAL_PRUNE_SQL.expiredImages,
      );
      assertIndexedSearchWithoutScan(
        upgraded.sqlite,
        'upgraded_prune_legacy_images',
        HOLIDAYS_LOCAL_PRUNE_SQL.legacyImages,
      );
      assertIndexedSearchWithoutScan(
        upgraded.sqlite,
        'upgraded_prune_price_history',
        HOLIDAYS_LOCAL_PRUNE_SQL.priceHistory,
      );
    } finally {
      upgraded.close();
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
