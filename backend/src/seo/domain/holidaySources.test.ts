import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HOLIDAY_PROVIDERS, type HolidaySourceHost } from '../../config/holidayProviders';
import {
  DEFAULT_ACTIVE_HOLIDAY_SOURCES,
  formatHolidaySourcesComma,
  formatHolidaySourcesPl,
  holidaySourceDisplayNames,
  resolveActiveHolidaySources,
} from './holidaySources';
import {
  formatHolidaySourcesComma as wakacjeFormatComma,
  formatHolidaySourcesPl as wakacjeFormatPl,
} from '../verticals/wakacje/sourcesLabel';

test('holidaySources formats default active Polish providers from HOLIDAY_PROVIDERS', () => {
  assert.deepEqual(DEFAULT_ACTIVE_HOLIDAY_SOURCES, ['fly.pl', 'r.pl', 'dreamtours.pl', 'wakacje.pl']);
  assert.equal(formatHolidaySourcesPl(), 'Fly.pl, Rainbow, Dreamtours.pl i Wakacje.pl');
  assert.equal(formatHolidaySourcesPl(null, 'oraz'), 'Fly.pl, Rainbow, Dreamtours.pl oraz Wakacje.pl');
  assert.equal(formatHolidaySourcesComma(), 'Fly.pl, Rainbow, Dreamtours.pl, Wakacje.pl');
  assert.equal(wakacjeFormatPl(), formatHolidaySourcesPl());
  assert.equal(wakacjeFormatComma(), formatHolidaySourcesComma());
});

test('holidaySources resolves custom active sources, deduplicates, and ignores unknown hosts', () => {
  assert.equal(formatHolidaySourcesPl(['fly.pl']), 'Fly.pl');
  assert.equal(formatHolidaySourcesPl(['fly.pl', 'r.pl']), 'Fly.pl i Rainbow');
  assert.equal(formatHolidaySourcesPl(['fly.pl', 'r.pl', 'fly.pl']), 'Fly.pl i Rainbow');
  assert.equal(formatHolidaySourcesComma(['dreamtours.pl', 'wakacje.pl']), 'Dreamtours.pl, Wakacje.pl');
  assert.deepEqual(
    resolveActiveHolidaySources(['unknown.example' as HolidaySourceHost]),
    DEFAULT_ACTIVE_HOLIDAY_SOURCES,
  );
  assert.deepEqual(
    holidaySourceDisplayNames(HOLIDAY_PROVIDERS.map((provider) => provider.host)),
    HOLIDAY_PROVIDERS.map((provider) => provider.displayName),
  );
});
