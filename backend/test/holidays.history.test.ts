import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openHolidaysLocalDb } from '../src/holidays/holidaysLocalDb';
import {
  epochDayFromIso,
  recordAndEvaluatePriceHistory,
  refreshRouteMonthBaselines,
} from '../src/holidays/priceHistory';
import { HOLIDAY_SIGNAL_HIST_DROP, HOLIDAY_SIGNAL_LOWEST_30D } from '../src/holidays/signals';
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

test('Yo-yo spike and hotel_route_baseline never emit fake -X% drops', () => {
  const db = openHolidaysLocalDb(':memory:');
  try {
    const day0 = epochDayFromIso('2026-12-09');
    const day0Ms = Date.parse('2026-12-09T04:20:00Z');

    recordAndEvaluatePriceHistory(db.sqlite, makeRaw(2000), day0, day0Ms);
    recordAndEvaluatePriceHistory(db.sqlite, makeRaw(2600), day0 + 1, day0Ms + 86_400_000);
    const backTo2000 = recordAndEvaluatePriceHistory(db.sqlite, makeRaw(2000), day0 + 2, day0Ms + 2 * 86_400_000);
    assert.equal(backTo2000.discountPercent, null);
    assert.equal(backTo2000.discountSource, null);

    refreshRouteMonthBaselines(db.sqlite, day0 + 2);
    const otherOp = recordAndEvaluatePriceHistory(
      db.sqlite,
      makeRaw(1500, { operatorCode: 'CORAL' }),
      day0 + 2,
      day0Ms + 2 * 86_400_000,
    );
    assert.equal(otherOp.discountPercent, null);
    assert.equal(otherOp.discountSource, null);
  } finally {
    db.close();
  }
});
