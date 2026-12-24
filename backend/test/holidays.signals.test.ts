import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SOURCE_PRIORITY } from '../src/config/holidays';
import {
  FL_MAX_MASK,
  HOLIDAY_SIGNAL_CITY_BREAK,
  HOLIDAY_SIGNAL_FIRST_MINUTE,
  HOLIDAY_SIGNAL_HIST_DROP,
  HOLIDAY_SIGNAL_LAST_MINUTE,
  HOLIDAY_SIGNAL_LOWEST_30D,
  HOLIDAY_SIGNAL_MULTI_SOURCE,
  HOLIDAY_SIGNAL_NEW_OFFER,
  HOLIDAY_SIGNAL_OP_PROMO,
  HOLIDAY_SIGNAL_ROUND_TRIP,
  HOTEL_LEVEL_TAGS_MASK,
  isUltraOr24hAllInclusive,
  TG_AGENT_REVIEWED,
  TG_BEACHFRONT,
  TG_CHARTER_DIRECT,
  TG_CITY_BREAK,
  TG_EXOTIC,
  TG_FAMILY,
  TG_FIRST_MINUTE,
  TG_LAST_MINUTE,
  TG_ROUND_TRIP,
  TG_TOP_10,
  TG_ULTRA_OR_24H_ALL_INCLUSIVE,
} from '../src/config/holidaySignals';
import { encodeV2OfferFlags } from '../src/holidays/v2';

test('isUltraOr24hAllInclusive matches explicit UAI and 24h labels with strict boundaries', () => {
  const positiveLabels = [
    'UAI',
    'Ultra AI',
    'Ultra All Inclusive',
    'All Inclusive Ultra',
    'all_inclusive_ultra',
    'All Inclusive 24h',
    'All Inclusive 24',
    'all_inclusive_24h',
    'AI 24h',
    'AI 24',
    'All Inclusive Plus',
    'all_inclusive_plus',
    'All-Inclusive-Plus',
    'AI Plus',
    'UAI Plus',
    'All Inclusive+',
    'All Inclusive +',
    'AI+',
    'UAI+',
    'Luxury All Inclusive',
    'Maxx All Inclusive',
    'Dine Around All Inclusive',
  ];

  for (const label of positiveLabels) {
    assert.equal(
      isUltraOr24hAllInclusive('all_inclusive', label),
      true,
      `Expected UAI match for "${label}"`,
    );
  }
});

test('isUltraOr24hAllInclusive rejects bare plus, AI Soft plus, surplus, and substring false positives', () => {
  const negativeLabels = [
    'All Inclusive',
    'All Inclusive Soft',
    'AI Soft',
    'AI Soft plus przekąski',
    'All Inclusive Soft plus napoje',
    'All Inclusive (napoje plus woda)',
    'All Inclusive + przekąski',
    'All Inclusive surplus',
    'surplus',
    'plus',
    'All Inclusive 124h',
    'All Inclusive 24hours',
    'All Inclusive (2400 m)',
    'All Inclusive 10:00-24:00',
    'All Inclusive ultranowoczesny',
    'All Inclusive maxxima',
  ];

  for (const label of negativeLabels) {
    assert.equal(
      isUltraOr24hAllInclusive('all_inclusive', label),
      false,
      `Expected UAI reject for "${label}"`,
    );
  }

  assert.equal(isUltraOr24hAllInclusive('hb', 'All Inclusive Plus'), false);
  assert.equal(isUltraOr24hAllInclusive('hb', 'HB Plus'), false);
  assert.equal(isUltraOr24hAllInclusive('bb', 'UAI'), false);
});

test('HOTEL_LEVEL_TAGS_MASK excludes offer-level trip types while V2 fl carries CITY_BREAK and ROUND_TRIP on high bits', () => {
  assert.equal(HOLIDAY_SIGNAL_OP_PROMO, 1);
  assert.equal(HOLIDAY_SIGNAL_HIST_DROP, 2);
  assert.equal(HOLIDAY_SIGNAL_LOWEST_30D, 4);
  assert.equal(HOLIDAY_SIGNAL_LAST_MINUTE, 8);
  assert.equal(HOLIDAY_SIGNAL_MULTI_SOURCE, 16);
  assert.equal(HOLIDAY_SIGNAL_NEW_OFFER, 32);
  assert.equal(HOLIDAY_SIGNAL_FIRST_MINUTE, 64);
  assert.equal(HOLIDAY_SIGNAL_CITY_BREAK, 256);
  assert.equal(HOLIDAY_SIGNAL_ROUND_TRIP, 512);
  assert.equal((HOLIDAY_SIGNAL_CITY_BREAK | HOLIDAY_SIGNAL_ROUND_TRIP) & 0xff, 0);
  assert.equal(FL_MAX_MASK, 1023);

  assert.equal(
    HOTEL_LEVEL_TAGS_MASK,
    TG_TOP_10 | TG_EXOTIC | TG_AGENT_REVIEWED | TG_CHARTER_DIRECT | TG_FAMILY | TG_BEACHFRONT,
  );
  assert.equal(
    HOTEL_LEVEL_TAGS_MASK &
      (TG_CITY_BREAK | TG_ROUND_TRIP | TG_LAST_MINUTE | TG_FIRST_MINUTE | TG_ULTRA_OR_24H_ALL_INCLUSIVE),
    0,
  );

  assert.equal(
    encodeV2OfferFlags(HOLIDAY_SIGNAL_HIST_DROP, TG_CITY_BREAK | TG_ROUND_TRIP | TG_FIRST_MINUTE),
    HOLIDAY_SIGNAL_HIST_DROP |
      HOLIDAY_SIGNAL_FIRST_MINUTE |
      HOLIDAY_SIGNAL_CITY_BREAK |
      HOLIDAY_SIGNAL_ROUND_TRIP,
  );
  assert.equal(encodeV2OfferFlags(0, TG_FAMILY), 0);

  assert.deepEqual(SOURCE_PRIORITY, {
    'r.pl': 0,
    'tui.pl': 1,
    'fly.pl': 2,
    'dreamtours.pl': 3,
    'wakacje.pl': 4,
    'urlop.pl': 5,
  });
});
