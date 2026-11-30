import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addDaysWarsaw,
  eventCreatedAtMs,
  eventDayEndMs,
  toWarsawIso,
  warsawDateOf,
  warsawMidnightMs,
  warsawOffset,
} from '../src/seed/core/dates';

test('dates: addDaysWarsaw rolls over month/year boundaries', () => {
  assert.equal(addDaysWarsaw('2026-08-17', 3), '2026-08-20');
  assert.equal(addDaysWarsaw('2026-08-31', 1), '2026-09-01');
  assert.equal(addDaysWarsaw('2026-12-31', 1), '2027-01-01');
  assert.equal(addDaysWarsaw('2026-08-17', 0), '2026-08-17');
});

test('dates: warsawDateOf returns the Warsaw calendar day (CEST, summer)', () => {
  assert.equal(warsawDateOf(Date.parse('2026-08-17T22:00:00Z')), '2026-08-18');
  assert.equal(warsawDateOf(Date.parse('2026-08-17T04:00:00Z')), '2026-08-17');
});

test('dates: warsawDateOf handles CET (winter) offset', () => {
  assert.equal(warsawDateOf(Date.parse('2026-12-17T23:30:00Z')), '2026-12-18');
  assert.equal(warsawDateOf(Date.parse('2026-12-17T05:00:00Z')), '2026-12-17');
});

test('dates: warsawMidnightMs, warsawOffset, and toWarsawIso stay exact across DST and memoization', () => {
  const summerMidnight = warsawMidnightMs('2026-08-15');
  assert.equal(summerMidnight, Date.parse('2026-08-14T22:00:00Z'));
  assert.equal(warsawMidnightMs('2026-08-15'), summerMidnight);
  assert.equal(warsawOffset(summerMidnight), '+02:00');
  assert.equal(toWarsawIso(summerMidnight), '2026-08-15T00:00:00+02:00');

  const winterMidnight = warsawMidnightMs('2026-12-15');
  assert.equal(winterMidnight, Date.parse('2026-12-14T23:00:00Z'));
  assert.equal(warsawMidnightMs('2026-12-15'), winterMidnight);
  assert.equal(warsawOffset(winterMidnight), '+01:00');
  assert.equal(toWarsawIso(winterMidnight), '2026-12-15T00:00:00+01:00');

  assert.equal(eventCreatedAtMs('2026-08-15'), Date.parse('2026-08-15T04:00:00Z'));
  assert.equal(eventDayEndMs('2026-08-15'), Date.parse('2026-08-15T21:59:59.999Z'));
});

test('dates: hoisted Intl singletons and bounded midnight cache stay fast over 1000 calls', () => {
  for (let i = 0; i < 600; i++) {
    const day = addDaysWarsaw('2025-01-01', i);
    const ms = warsawMidnightMs(day);
    assert.equal(warsawDateOf(ms), day);
  }

  const startedAt = performance.now();
  for (let i = 0; i < 1000; i++) {
    assert.equal(warsawMidnightMs('2026-08-15'), Date.parse('2026-08-14T22:00:00Z'));
  }
  const elapsedMs = performance.now() - startedAt;
  assert.ok(elapsedMs < 50, `expected cached warsawMidnightMs to stay fast, took ${elapsedMs.toFixed(2)}ms`);
});
