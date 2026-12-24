import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isUltraOr24hAllInclusive } from '../src/config/holidaySignals';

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
