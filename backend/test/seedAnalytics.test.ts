import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { classifyRequest } from '../src/analytics/classify';
import { anonymousClientId, buildGa4Payload } from '../src/analytics/ga4';
import { attachSurfaceParams, shouldRecordUsage, usageObserver } from '../src/analytics/observer';
import { classifyClientSurface, isBotTraffic } from '../src/analytics/traffic';

interface CapturedGa4Request {
  url: string;
  body: Record<string, unknown>;
}

function createObservedApp(): Hono<{ Bindings: Env }> {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', usageObserver());
  app.get('/stories', (c) => c.json({ stories: [] }));
  app.get('/stories/highlights', (c) => c.json({ shelves: [] }));
  app.get('/stories/search-index', (c) => c.json({ items: [] }));
  app.get('/stories/tags', (c) => c.json({ tags: [] }));
  app.get('/holidays/manifest', (c) => c.json({ origins: [] }));
  app.get('/holidays/origins/:iata', (c) => c.json({ offers: [] }));
  app.get('/holidays/not-modified', (c) => c.body(null, 304));
  app.get('/admin/usage', (c) => c.text('ok'));
  app.get('/r/test', (c) => c.redirect('https://example.com', 302));
  return app;
}

async function withMockGa4Fetch(
  run: (captured: CapturedGa4Request[]) => Promise<void>,
): Promise<void> {
  const captured: CapturedGa4Request[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const rawBody = typeof init?.body === 'string' ? init.body : '{}';
    captured.push({ url, body: JSON.parse(rawBody) as Record<string, unknown> });
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    await run(captured);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('classifyRequest: maps a flight request to an anonymous event with coarse dims', () => {
  const event = classifyRequest('GET', '/travel/flights/ryanair', {
    origin: 'WAW',
    destination: 'KRK',
    eventDay: '2026-10-15',
  });
  assert.deepEqual(event, {
    name: 'flight_request',
    params: { origin: 'WAW', destination: 'KRK', eventDay: '2026-10-15' },
  });
});

test('classifyRequest: drops malformed ids and never stores the raw query', () => {
  const event = classifyRequest('GET', '/travel/flights/wizzair', {
    origin: 'warsaw-city',
    destination: 'KRK',
    eventDay: 'tomorrow',
  });
  assert.deepEqual(event?.params, { destination: 'KRK' });
});

test('classifyRequest: unmapped paths produce no event', () => {
  assert.equal(classifyRequest('GET', '/admin/secret', {}), null);
  assert.equal(classifyRequest('POST', '/travel/flights/ryanair', {}), null);
  assert.equal(classifyRequest('GET', '/', {}), null);
});

test('classifyRequest: separates stories discovery endpoints from stories_browse', () => {
  assert.deepEqual(classifyRequest('GET', '/stories/highlights', { city: 'poznan', q: 'secret query' }), {
    name: 'stories_highlights',
    params: { city: 'poznan' },
  });
  assert.deepEqual(classifyRequest('GET', '/stories/search-index', { city: 'bielsko-biala', user_id: 'u1' }), {
    name: 'stories_search_index',
    params: { city: 'bielsko-biala' },
  });
  assert.deepEqual(
    classifyRequest('GET', '/stories', { city: 'poznan', day: '2026-07-10', category: 'events', device_id: 'dev1' }),
    {
      name: 'stories_browse',
      params: { city: 'poznan', day: '2026-07-10', category: 'events' },
    },
  );
  assert.deepEqual(classifyRequest('GET', '/stories/', { city: 'krakow' }), {
    name: 'stories_browse',
    params: { city: 'krakow' },
  });
  assert.equal(classifyRequest('GET', '/stories/tags', {}), null);
  assert.equal(classifyRequest('GET', '/stories/tag-counts', { city: 'poznan', day: '2026-07-10' }), null);
  assert.equal(classifyRequest('GET', '/stories/sources', {}), null);
  assert.equal(classifyRequest('GET', '/stories/calendar', { city: 'poznan' }), null);
  assert.equal(classifyRequest('GET', '/stories/heatmap', {}), null);
  assert.equal(classifyRequest('GET', '/stories/by-ids', { ids: 'abc,def' }), null);
});

test('classifyRequest: maps holiday and travel endpoints with coarse path and query dims', () => {
  assert.deepEqual(classifyRequest('GET', '/holidays/manifest', {}), {
    name: 'holidays_manifest',
    params: {},
  });
  assert.deepEqual(classifyRequest('GET', '/holidays/origins/waw', {}), {
    name: 'holidays_browse',
    params: { origin: 'WAW' },
  });
  assert.deepEqual(classifyRequest('GET', '/holidays/origins/ALL', { gen: 'deadbeef' }), {
    name: 'holidays_browse',
    params: { origin: 'ALL' },
  });
  assert.deepEqual(classifyRequest('GET', '/holidays/origins/invalid-origin', {}), {
    name: 'holidays_browse',
    params: {},
  });
  assert.equal(classifyRequest('GET', '/holidays/origins/', {}), null);
  assert.deepEqual(classifyRequest('GET', '/travel/cities', { origins: 'waw,POZ,invalid', day: '2026-08-01' }), {
    name: 'cities_browse',
    params: { origins: 'WAW,POZ', day: '2026-08-01' },
  });
  assert.deepEqual(classifyRequest('GET', '/travel/car-link', { iata: 'BCN', from: '2026-08-01' }), {
    name: 'car_link_request',
    params: { iata: 'BCN' },
  });
  assert.deepEqual(classifyRequest('GET', '/travel/luggage-link', { city: 'barcelona', iata: 'BCN' }), {
    name: 'luggage_link_request',
    params: { city: 'barcelona', iata: 'BCN' },
  });
  assert.deepEqual(classifyRequest('GET', '/posts/post-123', {}), {
    name: 'post_open',
    params: {},
  });
});

test('classifyRequest: drops PII, emails, digits, and unapproved categories', () => {
  assert.deepEqual(
    classifyRequest('GET', '/stories', {
      city: 'jan.kowalski@example.com',
      category: 'unknown-cat',
      day: '2026-07-10',
    }),
    { name: 'stories_browse', params: { day: '2026-07-10' } },
  );
  assert.deepEqual(
    classifyRequest('GET', '/travel/events', {
      tags: 'pilka-nozna,user@mail.com,biegi,bad query',
      origins: 'WAW,123,KRK',
    }),
    { name: 'events_browse', params: { tags: 'pilka-nozna,biegi', origins: 'WAW,KRK' } },
  );
  assert.deepEqual(
    classifyRequest('GET', '/travel/bus/flixbus', {
      fromCity: 'Poznań',
      toCity: 'user@example.com',
      eventDay: '2026-07-12',
    }),
    { name: 'bus_request', params: { fromCity: 'Poznań', eventDay: '2026-07-12' } },
  );
});

test('classifyClientSurface: separates ios_app, web, and bot traffic', () => {
  assert.equal(classifyClientSurface('PanPeryskop/240 CFNetwork/1568.200.51 Darwin/24.1.0'), 'ios_app');
  assert.equal(classifyClientSurface('PanPeryskop/1.4.0'), 'ios_app');
  assert.equal(
    classifyClientSurface(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
    ),
    'web',
  );
  assert.equal(
    classifyClientSurface(
      'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/133.0.0.0 Safari/537.36',
    ),
    'web',
  );
  assert.equal(
    classifyClientSurface('Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/133.0.6943.89 Mobile Safari/537.36'),
    'web',
  );
});

test('isBotTraffic: blocks scanners, crawlers, fake iPhone 13_2_3, empty UA, scripts, and prefetch', () => {
  const bots = [
    undefined,
    '',
    '   ',
    'Mozilla/5.0',
    'CensysInspect/1.1 (+https://about.censys.io/)',
    'Expanse, a Palo Alto Networks company, searches across the global IPv4 space',
    'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/13.0.3 Mobile/15E148 Safari/604.1',
    'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/128.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/74.0.3729.169 Safari/537.36',
    'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)',
    'GPTBot/1.0 (+https://openai.com/gptbot)',
    'ClaudeBot/1.0',
    'node',
    'undici',
    'curl/8.7.1',
    'python-requests/2.31.0',
    'Go-http-client/2.0',
    'Playwright/1.45.0',
    'PanPeryskopBot/1.0 (https://panperyskop.app; kontakt@panperyskop.app)',
    'PanPeryskop-seed/1.0 (PanPeryskop event seeder)',
    'PanPeryskop/1.0 (city seed; contact: dev@panperyskop.app)',
  ];
  for (const ua of bots) {
    assert.equal(isBotTraffic(ua), true, `expected bot for UA: ${String(ua)}`);
  }
  const realSafari = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148';
  assert.equal(isBotTraffic(realSafari, { secPurpose: 'prefetch' }), true);
  assert.equal(isBotTraffic(realSafari, { purpose: 'prefetch' }), true);
  assert.equal(isBotTraffic(realSafari, { xPurpose: 'preview' }), true);
  assert.equal(isBotTraffic(realSafari), false);
});

test('usageObserver: skips bots and tags ios_app vs web with server source', async () => {
  await withMockGa4Fetch(async (captured) => {
    const app = createObservedApp();
    const pending: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => { pending.push(p); },
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const env = { GA4_API_SECRET: 'test-secret', ANALYTICS_SALT: 'test-salt' } as unknown as Env;

    await app.request('/stories?city=poznan&category=events', { headers: { 'user-agent': 'CensysInspect/1.1' } }, env, ctx);
    await app.request(
      '/stories?city=poznan',
      { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) Version/13.0.3 Safari/604.1' } },
      env,
      ctx,
    );
    await app.request('/stories/search-index?city=poznan', { headers: { 'user-agent': 'node' } }, env, ctx);
    await app.request('/stories?city=poznan', {}, env, ctx);
    await app.request(
      '/stories/highlights?city=poznan',
      { headers: { 'user-agent': 'PanPeryskop/240 CFNetwork/1568 Darwin/24', 'sec-purpose': 'prefetch' } },
      env,
      ctx,
    );
    await app.request('/stories/tags', { headers: { 'user-agent': 'PanPeryskop/240 CFNetwork/1568 Darwin/24' } }, env, ctx);
    await app.request('/holidays/not-modified', { headers: { 'user-agent': 'PanPeryskop/240 CFNetwork/1568 Darwin/24' } }, env, ctx);
    await app.request('/admin/usage', { headers: { 'user-agent': 'PanPeryskop/240 CFNetwork/1568 Darwin/24' } }, env, ctx);
    await app.request('/r/test', { headers: { 'user-agent': 'PanPeryskop/240 CFNetwork/1568 Darwin/24' } }, env, ctx);
    await Promise.all(pending);
    assert.equal(captured.length, 0);

    await app.request(
      '/holidays/origins/waw',
      { headers: { 'user-agent': 'PanPeryskop/240 CFNetwork/1568.200.51 Darwin/24.1.0' } },
      env,
      ctx,
    );
    await app.request(
      '/stories/search-index?city=poznan',
      { headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Mobile/15E148' } },
      env,
      ctx,
    );
    await Promise.all(pending);

    assert.equal(captured.length, 2);
    assert.equal('user_id' in captured[0].body, false);
    assert.deepEqual(captured[0].body.events, [
      {
        name: 'holidays_browse',
        params: { origin: 'WAW', client_surface: 'ios_app', source: 'server' },
      },
    ]);
    assert.deepEqual(captured[1].body.events, [
      {
        name: 'stories_search_index',
        params: { city: 'poznan', client_surface: 'web', source: 'server' },
      },
    ]);
  });
});

test('shouldRecordUsage and attachSurfaceParams: enforce status, path, and surface rules', () => {
  assert.equal(shouldRecordUsage(200, '/stories', 'bot'), false);
  assert.equal(shouldRecordUsage(304, '/stories', 'ios_app'), false);
  assert.equal(shouldRecordUsage(404, '/stories', 'ios_app'), false);
  assert.equal(shouldRecordUsage(200, '/stories', 'ios_app'), true);
  assert.deepEqual(attachSurfaceParams({ name: 'holidays_manifest', params: {} }, 'ios_app'), {
    name: 'holidays_manifest',
    params: { client_surface: 'ios_app', source: 'server' },
  });
});

test('buildGa4Payload and anonymousClientId: carry daily rotating client_id and no user_id', async () => {
  const payload = buildGa4Payload([{ name: 'bus_request', params: { fromCity: 'Poznań' } }], '123.456') as Record<string, unknown>;
  assert.equal(payload.client_id, '123.456');
  assert.equal('user_id' in payload, false);
  const events = payload.events as Array<Record<string, unknown>>;
  assert.equal(events.length, 1);
  assert.equal(events[0].name, 'bus_request');

  const env = { ANALYTICS_SALT: 'rotation-salt' } as unknown as Env;
  const day1a = await anonymousClientId(env, Date.parse('2026-07-01T08:00:00Z'));
  const day1b = await anonymousClientId(env, Date.parse('2026-07-01T20:00:00Z'));
  const day2 = await anonymousClientId(env, Date.parse('2026-07-02T08:00:00Z'));
  assert.equal(day1a, day1b);
  assert.notEqual(day1a, day2);
  assert.match(day1a, /^\d+\.\d+$/);
});
