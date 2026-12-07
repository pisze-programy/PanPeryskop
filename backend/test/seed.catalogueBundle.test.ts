import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildCatalogue, catalogueVersion, type Catalogue } from '../src/travel/catalogue';

const currentDir = dirname(fileURLToPath(import.meta.url));
const bundlePath = join(currentDir, '..', '..', 'ios', 'PanPeryskop', 'Resources', 'catalogue.json');
const isoUtcPattern = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const sha256HexPattern = /^[0-9a-f]{64}$/;

function assertPositiveInteger(value: unknown, field: string): void {
  assert.equal(typeof value, 'number', `${field} must be a number`);
  assert.ok(Number.isInteger(value) && (value as number) > 0, `${field} must be a positive integer`);
}

function assertNonEmptyDestinationMap(value: unknown): void {
  assert.ok(value !== null && typeof value === 'object' && !Array.isArray(value), 'destinations must be an object');
  const entries = Object.entries(value as Record<string, unknown>);
  assert.ok(entries.length > 0, 'destinations must not be empty');
  for (const [origin, list] of entries) {
    assert.ok(Array.isArray(list) && list.length > 0, `destinations.${origin} must be a non-empty array`);
  }
}

test('bundled iOS catalogue.json contains valid metadata, collections, and kolobrzeg', () => {
  const raw = readFileSync(bundlePath, 'utf8');
  const parsed = JSON.parse(raw) as Record<string, unknown>;

  assert.equal(typeof parsed.generatedAt, 'string', 'generatedAt must be a string');
  const generatedAt = parsed.generatedAt as string;
  assert.ok(generatedAt.length > 0, 'generatedAt must not be empty');
  assert.match(generatedAt, isoUtcPattern, 'generatedAt must be ISO-8601 UTC');
  assert.ok(!Number.isNaN(Date.parse(generatedAt)), 'generatedAt must parse as a date');

  assert.equal(typeof parsed.version, 'string', 'version must be a string');
  assert.match(parsed.version as string, sha256HexPattern, 'version must be a 64-char sha256 hex digest');
  assertPositiveInteger(parsed.schemaVersion, 'schemaVersion');
  assertPositiveInteger(parsed.minAppBuild, 'minAppBuild');

  assert.ok(Array.isArray(parsed.cities) && parsed.cities.length > 0, 'cities must be a non-empty array');
  assert.ok(Array.isArray(parsed.airports) && parsed.airports.length > 0, 'airports must be a non-empty array');
  assertNonEmptyDestinationMap(parsed.destinations);

  const catalogue = parsed as unknown as Catalogue;
  const kolobrzeg = catalogue.cities.find((city) => city.id === 'kolobrzeg');
  assert.ok(kolobrzeg, 'cities must include kolobrzeg');
  assert.ok(kolobrzeg.airports.length > 0, 'kolobrzeg must have airports');

  const { version, generatedAt: _ignored, ...payload } = catalogue;
  assert.equal(catalogueVersion(payload), version, 'version must match bundled payload');
  assert.equal(version, buildCatalogue(generatedAt).version, 'bundled catalogue.json is stale; run npm run gen:catalogue');
});
