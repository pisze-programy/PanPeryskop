import assert from 'node:assert/strict';
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { gunzipSync, gzipSync } from 'node:zlib';
import {
  createHolidaysCdnServer,
  resolveSafeCdnPath,
} from './holidays-cdn-server.mjs';

function sendRawRequest(port, path, method = 'GET', headers = {}) {
  return new Promise((resolvePromise, rejectPromise) => {
    const req = httpRequest(
      { host: '127.0.0.1', port, path, method, headers },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => {
          resolvePromise({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks),
          });
        });
        res.on('error', rejectPromise);
      },
    );
    req.on('error', rejectPromise);
    req.end();
  });
}

async function withServer(options, run) {
  const server = createHolidaysCdnServer(options);
  await new Promise((resolvePromise) => server.listen(0, '127.0.0.1', resolvePromise));
  const { port } = server.address();
  try {
    await run(port);
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
}

function writeGzJson(rootDir, relPath, value) {
  const target = join(rootDir, `${relPath}.gz`);
  mkdirSync(join(target, '..'), { recursive: true });
  writeFileSync(target, gzipSync(Buffer.from(JSON.stringify(value), 'utf8')));
  return target;
}

test('resolveSafeCdnPath rejects traversal, symlinks outside root, and any query string', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-cdn-path-'));
  try {
    assert.equal(resolveSafeCdnPath(dir, '/manifest.json').ok, true);
    assert.equal(resolveSafeCdnPath(dir, '/v2/hotels/catalog.g1.json').ok, true);
    assert.deepEqual(resolveSafeCdnPath(dir, '/manifest.json?cachebust=1'), { ok: false, status: 400 });
    assert.deepEqual(resolveSafeCdnPath(dir, '/manifest.json?'), { ok: false, status: 400 });
    assert.deepEqual(resolveSafeCdnPath(dir, '/v2/hotels/catalog.g1.json?v=2'), { ok: false, status: 400 });
    assert.deepEqual(resolveSafeCdnPath(dir, '/../etc/passwd'), { ok: false, status: 400 });
    assert.deepEqual(resolveSafeCdnPath(dir, '/%2e%2e/manifest.json'), { ok: false, status: 400 });
    assert.deepEqual(resolveSafeCdnPath(dir, '/v2/hotels/bad%5c.json'), { ok: false, status: 400 });
    assert.deepEqual(resolveSafeCdnPath(dir, '/robots.txt'), { ok: false, status: 404 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('server rejects query strings with 400 and traversal paths without crashing', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-cdn-query-'));
  try {
    writeGzJson(dir, 'manifest.json', { v: 2, gen: 'g1' });
    writeGzJson(dir, 'v2/hotels/catalog.g1.json', { v: 2, hotels: [] });

    await withServer({ cdnDir: dir }, async (port) => {
      const qsManifest = await sendRawRequest(port, '/manifest.json?cachebust=1');
      assert.equal(qsManifest.status, 400);
      assert.equal(qsManifest.headers['cache-control'], 'no-store');

      const qsEmpty = await sendRawRequest(port, '/manifest.json?');
      assert.equal(qsEmpty.status, 400);

      const qsShard = await sendRawRequest(port, '/v2/hotels/catalog.g1.json?cb=999');
      assert.equal(qsShard.status, 400);

      const qsHealth = await sendRawRequest(port, '/healthz?ping=1');
      assert.equal(qsHealth.status, 400);

      const trav = await sendRawRequest(port, '/v2/%2e%2e/manifest.json');
      assert.equal(trav.status, 400);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function assertRaceResponse(res, payload) {
  assert.ok(res.status === 200 || res.status === 404, `Unexpected status ${res.status}`);
  if (res.status !== 200) return;
  assert.deepEqual(JSON.parse(res.body.toString('utf8')), payload);
}

test('server serves gzip and gunzip cleanly and returns 404 on missing or concurrently pruned files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-cdn-serve-'));
  const outsideDir = mkdtempSync(join(tmpdir(), 'pp-cdn-outside-'));
  try {
    const payload = { v: 2, gen: 'g2', items: ['a', 'b', 'c'] };
    const shardPath = writeGzJson(dir, 'v2/hotels/catalog.g2.json', payload);
    const outsideFile = join(outsideDir, 'secret.json.gz');
    writeFileSync(outsideFile, gzipSync(Buffer.from('{"secret":true}', 'utf8')));
    symlinkSync(outsideFile, join(dir, 'v2/hotels/escape.json.gz'));

    await withServer({ cdnDir: dir }, async (port) => {
      const gzRes = await sendRawRequest(port, '/v2/hotels/catalog.g2.json', 'GET', {
        'Accept-Encoding': 'gzip',
      });
      assert.equal(gzRes.status, 200);
      assert.equal(gzRes.headers['content-encoding'], 'gzip');
      assert.deepEqual(JSON.parse(gunzipSync(gzRes.body).toString('utf8')), payload);

      const plainRes = await sendRawRequest(port, '/v2/hotels/catalog.g2.json', 'GET', {
        'Accept-Encoding': 'identity',
      });
      assert.equal(plainRes.status, 200);
      assert.equal(plainRes.headers['content-encoding'], undefined);
      assert.deepEqual(JSON.parse(plainRes.body.toString('utf8')), payload);

      const escapeRes = await sendRawRequest(port, '/v2/hotels/escape.json', 'GET', {
        'Accept-Encoding': 'gzip',
      });
      assert.equal(escapeRes.status, 404);

      const missingRes = await sendRawRequest(port, '/v2/hotels/missing.json');
      assert.equal(missingRes.status, 404);

      const raceRequests = Array.from({ length: 16 }, () =>
        sendRawRequest(port, '/v2/hotels/catalog.g2.json', 'GET', {
          'Accept-Encoding': 'identity',
        }),
      );
      unlinkSync(shardPath);
      const raceResults = await Promise.all(raceRequests);
      raceResults.forEach((res) => assertRaceResponse(res, payload));

      const afterPrune = await sendRawRequest(port, '/v2/hotels/catalog.g2.json');
      assert.equal(afterPrune.status, 404);

      const health = await sendRawRequest(port, '/healthz');
      assert.equal(health.status, 200);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('server enforces gunzip concurrency cap with 503 Retry-After and releases slot on client abort', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-cdn-gunzip-cap-'));
  try {
    const bigPayload = {
      v: 2,
      rows: Array.from({ length: 40_000 }, (_, i) => `hotel-row-${i}-padding-abcdefghij`),
    };
    writeGzJson(dir, 'v2/terms/all.2027-06.d1.json', bigPayload);

    await withServer({ cdnDir: dir, maxConcurrentGunzip: 1 }, async (port) => {
      const slowClient = await new Promise((resolvePromise, rejectPromise) => {
        const req = httpRequest(
          {
            host: '127.0.0.1',
            port,
            path: '/v2/terms/all.2027-06.d1.json',
            method: 'GET',
            headers: { 'Accept-Encoding': 'identity' },
          },
          (res) => {
            res.pause();
            resolvePromise({ req, res });
          },
        );
        req.on('error', rejectPromise);
        req.end();
      });

      assert.equal(slowClient.res.statusCode, 200);

      const saturated = await sendRawRequest(port, '/v2/terms/all.2027-06.d1.json', 'GET', {
        'Accept-Encoding': 'identity',
      });
      assert.equal(saturated.status, 503);
      assert.equal(saturated.headers['retry-after'], '2');
      assert.equal(saturated.headers['cache-control'], 'no-store');

      const gzipStillWorks = await sendRawRequest(port, '/v2/terms/all.2027-06.d1.json', 'GET', {
        'Accept-Encoding': 'gzip',
      });
      assert.equal(gzipStillWorks.status, 200);
      assert.equal(gzipStillWorks.headers['content-encoding'], 'gzip');

      slowClient.req.on('error', () => {});
      slowClient.res.on('error', () => {});
      slowClient.req.destroy();
      await new Promise((resolvePromise) => setTimeout(resolvePromise, 50));

      const recovered = await sendRawRequest(port, '/v2/terms/all.2027-06.d1.json', 'GET', {
        'Accept-Encoding': 'identity',
      });
      assert.equal(recovered.status, 200);
      const parsed = JSON.parse(recovered.body.toString('utf8'));
      assert.equal(parsed.rows.length, 40_000);
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('server survives corrupt gzip stream without crashing or leaking gunzip slot', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pp-cdn-corrupt-'));
  try {
    const corruptPath = join(dir, 'v2/hotels/broken.json.gz');
    mkdirSync(join(corruptPath, '..'), { recursive: true });
    writeFileSync(corruptPath, Buffer.from('not-valid-gzip-bytes', 'utf8'));
    writeGzJson(dir, 'v2/hotels/healthy.json', { ok: true });

    await withServer({ cdnDir: dir, maxConcurrentGunzip: 1 }, async (port) => {
      await sendRawRequest(port, '/v2/hotels/broken.json', 'GET', {
        'Accept-Encoding': 'identity',
      }).catch(() => null);

      const healthy = await sendRawRequest(port, '/v2/hotels/healthy.json', 'GET', {
        'Accept-Encoding': 'identity',
      });
      assert.equal(healthy.status, 200);
      assert.deepEqual(JSON.parse(healthy.body.toString('utf8')), { ok: true });
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
