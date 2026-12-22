import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RESTAURANTS } from '../src/seed/manual/restaurants';

test('restaurants: curated list shape', () => {
  assert.equal(RESTAURANTS.length, 49);
  const ids = new Set(RESTAURANTS.map((r) => r.id));
  assert.equal(ids.size, RESTAURANTS.length, 'ids are unique');
  for (const r of RESTAURANTS) {
    assert.ok(['1*', '2*', '3*', 'bib'].includes(r.award), `${r.name}: award`);
    assert.ok(r.website.startsWith('https://'), `${r.name}: https website`);
    assert.ok(r.lat > 49 && r.lat < 55, `${r.name}: lat in Poland`);
    assert.ok(r.lng > 14 && r.lng < 24.2, `${r.name}: lng in Poland`);
    assert.ok(r.name.trim().length > 0 && r.city.trim().length > 0, `${r.name}: name + city`);
    assert.ok(r.address.endsWith(`, ${r.city}`), `${r.name}: address ends with city`);
  }
});

test('restaurants: 11 starred + 38 Bib Gourmand', () => {
  const starred = RESTAURANTS.filter((r) => r.award !== 'bib').length;
  assert.equal(starred, 11);
  assert.equal(RESTAURANTS.length - starred, 38);
});

test('restaurants: static media assets mirror source JPEGs and declare cache headers', () => {
  const backendRoot = join(import.meta.dirname, '..');
  for (const file of ['media.jpg', 'thumb.jpg']) {
    const publicBytes = readFileSync(join(backendRoot, 'public', 'media', 'seed', 'restaurant', file));
    const sourceBytes = readFileSync(join(backendRoot, 'assets', 'restaurant', file));
    assert.equal(publicBytes[0], 0xff, `${file}: JPEG SOI byte 0`);
    assert.equal(publicBytes[1], 0xd8, `${file}: JPEG SOI byte 1`);
    assert.equal(publicBytes[2], 0xff, `${file}: JPEG SOI byte 2`);
    assert.equal(Buffer.compare(publicBytes, sourceBytes), 0, `${file}: public asset matches source`);
  }

  const headers = readFileSync(join(backendRoot, 'public', '_headers'), 'utf8');
  assert.ok(headers.includes('/media/seed/restaurant/*'));
  assert.ok(headers.includes('Cache-Control: public, max-age=2592000, immutable'));
  assert.ok(headers.includes('Access-Control-Allow-Origin: *'));

  const wrangler = readFileSync(join(backendRoot, 'wrangler.toml'), 'utf8');
  assert.ok(/\[assets\]\s+directory\s*=\s*"\.\/public"/.test(wrangler));
});
