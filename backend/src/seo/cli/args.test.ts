import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseBuildArgs } from './buildSiteCli';
import { parseIndexNowArgs } from './indexnowCli';

test('parseBuildArgs accepts valid flags and rejects unknown or incomplete flags', () => {
  const parsed = parseBuildArgs([
    '--offline',
    '--out',
    './tmp-dist',
    '--api',
    'https://api.example.test',
    '--holidays-cdn',
    'https://cdn.example.test',
  ]);
  assert.equal(parsed.offline, true);
  assert.equal(parsed.apiBase, 'https://api.example.test');
  assert.equal(parsed.holidaysCdnBase, 'https://cdn.example.test');
  assert.ok(parsed.outDir.endsWith('/tmp-dist'));

  assert.throws(() => parseBuildArgs(['--ofline']), /Unknown option/);
  assert.throws(() => parseBuildArgs(['--out']), /Missing value for --out/);
  assert.throws(() => parseBuildArgs(['--out', '--offline']), /Missing value for --out/);
  assert.throws(() => parseBuildArgs(['--holidays-cdn']), /Missing value for --holidays-cdn/);
  assert.throws(() => parseBuildArgs(['--prev-manifest']), /Missing value for --prev-manifest/);
});

test('parseIndexNowArgs validates required manifest, batch size, and unknown flags', () => {
  const dry = parseIndexNowArgs(['--manifest', './m.json']);
  assert.equal(dry.dryRun, true);
  assert.equal(dry.batchSize, 1000);

  const live = parseIndexNowArgs(['--manifest', './m.json', '--submit', '--batch-size', '250']);
  assert.equal(live.dryRun, false);
  assert.equal(live.batchSize, 250);

  assert.throws(() => parseIndexNowArgs([]), /Usage:/);
  assert.throws(() => parseIndexNowArgs(['--manifest', '--submit']), /Missing value for --manifest/);
  assert.throws(() => parseIndexNowArgs(['--manifest', './m.json', '--batch-size', '0']), /Invalid positive integer/);
  assert.throws(() => parseIndexNowArgs(['--manifest', './m.json', '--bad']), /Unknown option/);
});
