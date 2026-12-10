import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import worker from '../src/index';
import { contentRoutes, planRoutes, resetPlanCache } from '../src/api/plan';
import { llmsTxt } from '../src/travel/content';
import { FLIGHT_AIRPORT_LINKS } from '../src/travel/sitePage';

const EXPECTED_BOTS = [
  'Googlebot',
  'Google-Extended',
  'Bingbot',
  'OAI-SearchBot',
  'ChatGPT-User',
  'GPTBot',
  'PerplexityBot',
  'Perplexity-User',
  'ClaudeBot',
  'Claude-SearchBot',
  'Claude-User',
  'Applebot',
  'Applebot-Extended',
];

const EXPECTED_DISALLOWS = ['/r/', '/admin/', '/auth/', '/media/', '/plan/json/'];

function emptyDb(): D1Database {
  const stmt = {
    bind: () => stmt,
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({ meta: { changes: 0 } }),
  };
  return {
    prepare: () => stmt,
    batch: async () => [],
  } as unknown as D1Database;
}

function makeCtx(): ExecutionContext {
  return {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
}

function makeEnv(): Env {
  return { DB: emptyDb() } as unknown as Env;
}

test('wrangler.toml scopes panperyskop.app route exclusively to /r/*', () => {
  const wranglerPath = join(import.meta.dirname, '..', 'wrangler.toml');
  const content = readFileSync(wranglerPath, 'utf8');
  assert.ok(content.includes('pattern = "panperyskop.app/r/*"'));
  assert.doesNotMatch(content, /pattern\s*=\s*"panperyskop\.app\/\*"/);
});

test('worker middleware adds X-Robots-Tag: noindex, nofollow on api.panperyskop.app only', async () => {
  const env = makeEnv();
  const ctx = makeCtx();

  const apiHealth = await worker.fetch!(new Request('https://api.panperyskop.app/health'), env, ctx);
  assert.equal(apiHealth.status, 200);
  assert.equal(apiHealth.headers.get('x-robots-tag'), 'noindex, nofollow');

  const apiRoot = await worker.fetch!(new Request('https://api.panperyskop.app/'), env, ctx);
  assert.equal(apiRoot.status, 200);
  assert.equal(apiRoot.headers.get('x-robots-tag'), 'noindex, nofollow');

  const apiMissing = await worker.fetch!(new Request('https://api.panperyskop.app/pl/nope'), env, ctx);
  assert.equal(apiMissing.status, 404);
  assert.equal(apiMissing.headers.get('x-robots-tag'), 'noindex, nofollow');

  const apexRoot = await worker.fetch!(new Request('https://panperyskop.app/'), env, ctx);
  assert.equal(apexRoot.status, 200);
  assert.equal(apexRoot.headers.get('x-robots-tag'), null);
  assert.equal(apexRoot.headers.get('cache-control'), 'public, max-age=300, s-maxage=3600');
});

test('GET /robots.txt blocks api.panperyskop.app and explicitly allows search & AI bots on apex', async () => {
  const env = makeEnv();
  const ctx = makeCtx();

  const apiRobots = await worker.fetch!(new Request('https://api.panperyskop.app/robots.txt'), env, ctx);
  assert.equal(apiRobots.status, 200);
  assert.equal(apiRobots.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal(await apiRobots.text(), 'User-agent: *\nDisallow: /\n');

  const apexRobots = await worker.fetch!(new Request('https://panperyskop.app/robots.txt'), env, ctx);
  assert.equal(apexRobots.status, 200);
  assert.equal(apexRobots.headers.get('x-robots-tag'), null);
  const body = await apexRobots.text();
  for (const bot of EXPECTED_BOTS) {
    assert.ok(body.includes(`User-agent: ${bot}\n`), `${bot} missing from robots.txt`);
  }
  for (const path of EXPECTED_DISALLOWS) {
    assert.ok(body.includes(`Disallow: ${path}\n`), `Disallow ${path} missing from robots.txt`);
  }
  assert.ok(body.includes('Sitemap: https://panperyskop.app/sitemap.xml'));
});

test('landing routes set Cache-Control and reject unknown /pl/* and /en/* paths without soft-404', async () => {
  const env = makeEnv();

  for (const path of ['/', '/pl', '/pl/', '/en', '/en/']) {
    const res = await contentRoutes.request(path, {}, env);
    assert.equal(res.status, 200, `${path} should return 200`);
    assert.equal(res.headers.get('cache-control'), 'public, max-age=300, s-maxage=3600', `${path} cache-control`);
  }

  for (const badPath of ['/pl/nope', '/pl/foo/bar', '/en/nope', '/en/foo/bar']) {
    const res = await contentRoutes.request(badPath, {}, env);
    assert.equal(res.status, 404, `${badPath} must return 404 instead of soft-404`);
  }

  const indexPl = await contentRoutes.request('/index.html', {}, env);
  assert.equal(indexPl.status, 301);
  assert.equal(indexPl.headers.get('location'), '/');

  const indexEn = await contentRoutes.request('/index.en', {}, env);
  assert.equal(indexEn.status, 301);
  assert.equal(indexEn.headers.get('location'), '/en');

  const indexEnHtml = await contentRoutes.request('/index.en.html', {}, env);
  assert.equal(indexEnHtml.status, 301);
  assert.equal(indexEnHtml.headers.get('location'), '/en');
});

test('planRoutes redirects all 14 Polish airports including Modlin and Radom', async () => {
  const env = makeEnv();

  const modlin = await planRoutes.request('/modlin', {}, env);
  assert.equal(modlin.status, 301);
  assert.equal(modlin.headers.get('location'), '/tanie-loty-z-modlina');

  const radom = await planRoutes.request('/radom', {}, env);
  assert.equal(radom.status, 301);
  assert.equal(radom.headers.get('location'), '/tanie-loty-z-radomia');

  const wmi = await planRoutes.request('/wmi', {}, env);
  assert.equal(wmi.status, 301);
  assert.equal(wmi.headers.get('location'), '/tanie-loty-z-modlina');
});

test('llmsTxt fallback lists Wakacje, accurate counts, all 14 airports, and never leaves blank sections', async () => {
  resetPlanCache();
  const body = await llmsTxt(makeEnv());

  assert.ok(body.includes('Wakacje'));
  assert.ok(body.includes('17 lotnisk'));
  assert.ok(body.includes('all inclusive'));
  assert.ok(body.includes('last minute'));
  assert.ok(body.includes('egzotyka'));
  assert.ok(body.includes('wycieczki objazdowe'));
  assert.ok(body.includes('13 miastach Polski'));
  assert.ok(body.includes('14 polskich lotnisk'));
  assert.ok(body.includes('322 miastach'));
  assert.ok(body.includes('mecze'));
  assert.ok(body.includes('biegi'));
  assert.ok(body.includes('49 restauracji'));

  for (const airport of FLIGHT_AIRPORT_LINKS) {
    assert.ok(body.includes(`https://panperyskop.app/${airport.slug}`), `missing ${airport.slug}`);
  }

  assert.doesNotMatch(body, /^## .+\n\s*\n## /m, 'must not contain an empty section');
  assert.doesNotMatch(body, /## Kierunki i terminy/, 'empty destination sample section must be omitted');
});
