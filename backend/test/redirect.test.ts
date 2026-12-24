import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRedirectSigner, mintRedirect, pruneRedirectTokens, redirectRoutes, shouldRecordClick, signRedirect } from '../src/analytics/redirect';
import { groupClicksByWarsawDay } from '../src/admin/dashboard/pages/usage';

interface RedirectRow {
  token: string;
  kind: string;
  target_url: string;
  target_host: string;
  created_at: number;
  expires_at: number;
  active: number;
  hits: number;
}

function insertRedirectRow(store: RedirectRow[], args: unknown[], failInsert: boolean): { meta: { changes: number } } {
  if (failInsert) throw new Error('d1 write failed');
  store.push({
    token: String(args[0]),
    kind: String(args[1]),
    target_url: String(args[2]),
    target_host: String(args[3]),
    created_at: Number(args[4]),
    expires_at: Number(args[5]),
    active: 1,
    hits: 0,
  });
  return { meta: { changes: 1 } };
}

function pruneExpiredRedirectAt(store: RedirectRow[], index: number, cutoff: number): number {
  if (store[index].expires_at >= cutoff) return 0;
  store.splice(index, 1);
  return 1;
}

function pruneExpiredRedirects(store: RedirectRow[], cutoff: number, limit: number): { meta: { changes: number } } {
  let removed = 0;
  for (let i = store.length - 1; i >= 0 && removed < limit; i--) {
    removed += pruneExpiredRedirectAt(store, i, cutoff);
  }
  return { meta: { changes: removed } };
}

function makeDb(rows: RedirectRow[], failInsert = false): D1Database & { _rows: RedirectRow[]; _clicks: { token: string; kind: string; host: string }[] } {
  const store = [...rows];
  const clicks: { token: string; kind: string; host: string }[] = [];
  return {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        bind(...values: unknown[]) {
          args = values;
          return stmt;
        },
        async first<T>() {
          if (sql.includes('SELECT target_url')) {
            const found = store.find((row) => row.token === args[0]);
            return (found ?? null) as T | null;
          }
          return null as T | null;
        },
        async run() {
          if (sql.startsWith('INSERT INTO redirect_tokens')) return insertRedirectRow(store, args, failInsert);
          if (sql.includes('DELETE FROM redirect_tokens') && sql.includes('expires_at < ?')) {
            return pruneExpiredRedirects(store, Number(args[0]), Number(args[1] ?? store.length));
          }
          if (sql.startsWith('INSERT INTO click_events')) {
            clicks.push({ token: String(args[1]), kind: String(args[2]), host: String(args[3]) });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        },
      };
      return stmt;
    },
    _rows: store,
    _clicks: clicks,
  } as unknown as D1Database & { _rows: RedirectRow[]; _clicks: { token: string; kind: string; host: string }[] };
}

test('pruneRedirectTokens: permanent 0-hit banner rows survive while expired/temporary rows are pruned', async () => {
  const now = 1_795_600_000_000;
  const old = 1_790_000_000_000;
  const ttl = 14 * 24 * 3_600_000;
  const db = makeDb([
    { token: 'revolut', kind: 'banner', target_url: 'https://revolut.com', target_host: 'revolut.com', created_at: old, expires_at: 4_102_444_800_000, active: 1, hits: 0 },
    { token: 'temp-old', kind: 'bus', target_url: 'https://shop.flixbus.pl', target_host: 'shop.flixbus.pl', created_at: old, expires_at: old + ttl, active: 1, hits: 0 },
    { token: 'temp-fresh', kind: 'car', target_url: 'https://www.qeeq.pl', target_host: 'www.qeeq.pl', created_at: now - 1_000, expires_at: now + ttl, active: 1, hits: 0 },
  ]) as D1Database & { _rows: RedirectRow[] };

  const pruned = await pruneRedirectTokens({ DB: db } as unknown as Env, now);
  assert.equal(pruned, 1);
  assert.deepEqual(db._rows.map((row) => row.token), ['revolut', 'temp-fresh']);
});

test('mintRedirect: falls back to target URL when D1 insert fails', async () => {
  const target = 'https://www.awin1.com/cread.php?awinmid=1&awinaffid=2&ued=https%3A%2F%2Fshop.flixbus.pl';
  const db = makeDb([], true);
  const url = await mintRedirect({ DB: db, REDIRECT_BASE: 'https://panperyskop.app' } as unknown as Env, 'bus', target);
  assert.equal(url, target);
});

test('mintRedirect: accepts awin1.com and skips untrusted hosts', async () => {
  const db = makeDb([]);
  const env = { DB: db, REDIRECT_BASE: 'https://panperyskop.app' } as unknown as Env;
  const awin = 'https://www.awin1.com/cread.php?awinmid=19044&awinaffid=3071193';
  const minted = await mintRedirect(env, 'bus', awin);
  assert.match(minted, /^https:\/\/panperyskop\.app\/r\/[A-Za-z0-9_-]{10}$/);

  const untrusted = 'https://evil.example/phish';
  assert.equal(await mintRedirect(env, 'bus', untrusted), untrusted);
});

test('shouldRecordClick: ignores HEAD and bot/preview user agents', () => {
  assert.equal(shouldRecordClick('GET', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), true);
  assert.equal(shouldRecordClick('HEAD', 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)'), false);
  assert.equal(shouldRecordClick('GET', 'facebookexternalhit/1.1'), false);
  assert.equal(shouldRecordClick('GET', 'WhatsApp/2.24.1 I'), false);
  assert.equal(shouldRecordClick('GET', 'curl/8.7.1'), false);
});

test('GET /r/:token skips recordClick for HEAD and bot requests while still redirecting', async () => {
  const db = makeDb([
    { token: 'revolut', kind: 'banner', target_url: 'https://revolut.com/ref', target_host: 'revolut.com', created_at: 1_790_000_000_000, expires_at: 4_102_444_800_000, active: 1, hits: 0 },
  ]);
  let recorded = 0;
  const ctx = { waitUntil: () => { recorded += 1; }, passThroughOnException: () => {} } as unknown as ExecutionContext;
  const env = { DB: db } as unknown as Env;

  const headRes = await redirectRoutes.request('/r/revolut', { method: 'HEAD', headers: { 'user-agent': 'Mozilla/5.0' } }, env, ctx);
  assert.equal(headRes.status, 302);
  assert.equal(recorded, 0);

  const botRes = await redirectRoutes.request('/r/revolut', { method: 'GET', headers: { 'user-agent': 'Slackbot-LinkExpanding 1.0' } }, env, ctx);
  assert.equal(botRes.status, 302);
  assert.equal(recorded, 0);

  const userRes = await redirectRoutes.request('/r/revolut', { method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' } }, env, ctx);
  assert.equal(userRes.status, 302);
  assert.equal(recorded, 1);
});

test('groupClicksByWarsawDay: handles CET winter and CEST summer midnight boundaries', () => {
  const winterUtc2330 = Date.parse('2026-01-15T23:30:00Z');
  const winterUtc2230 = Date.parse('2026-01-15T22:30:00Z');
  const summerUtc2230 = Date.parse('2026-07-15T22:30:00Z');
  assert.deepEqual(groupClicksByWarsawDay([winterUtc2230, winterUtc2330, summerUtc2230]), [
    { label: '2026-01-15', value: 1 },
    { label: '2026-01-16', value: 1 },
    { label: '2026-07-16', value: 1 },
  ]);
});

test('signRedirect & GET /r/s: deterministic HMAC redirect verifies, records click, rejects tampering/expiry', async () => {
  const db = makeDb([]);
  const waitPromises: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => { waitPromises.push(p); },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  const env = {
    DB: db,
    REDIRECT_BASE: 'https://panperyskop.app',
    REDIRECT_SIGNING_SECRET: 'test-hmac-secret-key',
  } as unknown as Env;

  const target = 'https://www.ryanair.com/pl/pl/trip/flights/select?originIata=POZ&destinationIata=BVA';
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const signer = await createRedirectSigner(env);
  assert.ok(signer);
  const url1 = await signer!.sign('flight', target, futureExp);
  const url2 = await signRedirect(env, 'flight', target, futureExp);
  assert.equal(url1, url2);
  assert.ok(url1.startsWith('https://panperyskop.app/r/s?'));
  assert.equal(db._rows.length, 0);

  const parsed = new URL(url1);
  const res = await redirectRoutes.request(
    parsed.pathname + parsed.search,
    { method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' } },
    env,
    ctx,
  );
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), target);
  await Promise.all(waitPromises);
  assert.equal(db._clicks.length, 1);
  assert.equal(db._clicks[0].kind, 'flight');
  assert.equal(db._clicks[0].host, 'www.ryanair.com');
  assert.ok(db._clicks[0].token.startsWith('s:'));

  const botRes = await redirectRoutes.request(
    parsed.pathname + parsed.search,
    { method: 'GET', headers: { 'user-agent': 'Googlebot/2.1' } },
    env,
    ctx,
  );
  assert.equal(botRes.status, 302);
  assert.equal(db._clicks.length, 1);

  const tampered = new URL(url1);
  tampered.searchParams.set('u', 'https://www.ryanair.com/pl/pl/other');
  const badSig = await redirectRoutes.request(tampered.pathname + tampered.search, { method: 'GET' }, env, ctx);
  assert.equal(badSig.status, 404);

  const expiredUrl = await signRedirect(env, 'flight', target, Math.floor(Date.now() / 1000) - 60);
  const expiredParsed = new URL(expiredUrl);
  const expRes = await redirectRoutes.request(expiredParsed.pathname + expiredParsed.search, { method: 'GET' }, env, ctx);
  assert.equal(expRes.status, 404);

  const untrusted = 'https://evil.example/phish';
  assert.equal(await signRedirect(env, 'flight', untrusted, futureExp), untrusted);
});

test('GET /r/s: supports zero-downtime key rotation and ADMIN_COOKIE_SECRET fallback', async () => {
  const db = makeDb([]);
  const ctx = {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  const target = 'https://www.ryanair.com/pl/pl/trip/flights/select?originIata=POZ&destinationIata=BVA';
  const futureExp = Math.floor(Date.now() / 1000) + 3600;
  const base = 'https://panperyskop.app';

  const cookieEnv = { DB: db, REDIRECT_BASE: base, ADMIN_COOKIE_SECRET: 'legacy-cookie-secret' } as unknown as Env;
  const oldKeyEnv = { DB: db, REDIRECT_BASE: base, REDIRECT_SIGNING_SECRET: 'old-key' } as unknown as Env;
  const newKeyEnv = { DB: db, REDIRECT_BASE: base, REDIRECT_SIGNING_SECRET: 'new-key' } as unknown as Env;
  const unknownEnv = { DB: db, REDIRECT_BASE: base, REDIRECT_SIGNING_SECRET: 'unknown-key' } as unknown as Env;
  const rotatedEnv = {
    DB: db,
    REDIRECT_BASE: base,
    REDIRECT_SIGNING_SECRET: 'new-key, old-key',
    ADMIN_COOKIE_SECRET: 'legacy-cookie-secret',
  } as unknown as Env;

  const legacyUrl = new URL(await signRedirect(cookieEnv, 'flight', target, futureExp));
  const oldKeyUrl = new URL(await signRedirect(oldKeyEnv, 'flight', target, futureExp));
  const newKeyUrl = new URL(await signRedirect(newKeyEnv, 'flight', target, futureExp));
  const rotatedSignedUrl = await signRedirect(rotatedEnv, 'flight', target, futureExp);
  const unknownUrl = new URL(await signRedirect(unknownEnv, 'flight', target, futureExp));

  assert.equal(rotatedSignedUrl, newKeyUrl.toString());

  const newRes = await redirectRoutes.request(newKeyUrl.pathname + newKeyUrl.search, { method: 'GET' }, rotatedEnv, ctx);
  assert.equal(newRes.status, 302);
  assert.equal(newRes.headers.get('location'), target);

  const oldRes = await redirectRoutes.request(oldKeyUrl.pathname + oldKeyUrl.search, { method: 'GET' }, rotatedEnv, ctx);
  assert.equal(oldRes.status, 302);
  assert.equal(oldRes.headers.get('location'), target);

  const legacyRes = await redirectRoutes.request(legacyUrl.pathname + legacyUrl.search, { method: 'GET' }, rotatedEnv, ctx);
  assert.equal(legacyRes.status, 302);
  assert.equal(legacyRes.headers.get('location'), target);

  const badRes = await redirectRoutes.request(unknownUrl.pathname + unknownUrl.search, { method: 'GET' }, rotatedEnv, ctx);
  assert.equal(badRes.status, 404);
});

test('HEAD /r/s returns 302 with 0 clicks and rejects non-digit expiry params', async () => {
  const db = makeDb([]);
  let waitCalls = 0;
  const ctx = {
    waitUntil: () => { waitCalls += 1; },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  const env = {
    DB: db,
    REDIRECT_BASE: 'https://panperyskop.app',
    REDIRECT_SIGNING_SECRET: 'test-hmac-secret-key',
  } as unknown as Env;
  const target = 'https://www.ryanair.com/pl/pl/trip/flights/select?originIata=POZ&destinationIata=BVA';
  const futureExp = 10_000_000_000;

  const signed = new URL(await signRedirect(env, 'flight', target, futureExp));
  const headRes = await redirectRoutes.request(
    signed.pathname + signed.search,
    { method: 'HEAD', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0)' } },
    env,
    ctx,
  );
  assert.equal(headRes.status, 302);
  assert.equal(headRes.headers.get('location'), target);
  assert.equal(waitCalls, 0);
  assert.equal(db._clicks.length, 0);

  const decimalExp = new URL(signed.toString());
  decimalExp.searchParams.set('e', '123.5');
  const decimalRes = await redirectRoutes.request(decimalExp.pathname + decimalExp.search, { method: 'GET' }, env, ctx);
  assert.equal(decimalRes.status, 404);

  const sciExp = new URL(signed.toString());
  sciExp.searchParams.set('e', '1e10');
  const sciRes = await redirectRoutes.request(sciExp.pathname + sciExp.search, { method: 'GET' }, env, ctx);
  assert.equal(sciRes.status, 404);
});

async function hmacSha256Url(secret: string, payload: string): Promise<string> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(`pp-redirect-v1:${secret}`), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload)));
  return btoa(String.fromCharCode(...sig)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

test('redirect allow-list rejects backslash, userinfo, and custom ports and canonicalizes Location', async () => {
  const db = makeDb([]);
  const ctx = {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  const secret = 'test-hmac-secret-key';
  const env = {
    DB: db,
    REDIRECT_BASE: 'https://panperyskop.app',
    REDIRECT_SIGNING_SECRET: secret,
  } as unknown as Env;
  const futureExp = Math.floor(Date.now() / 1000) + 3600;

  const maliciousTargets = [
    'https://www.ryanair.com\\@evil.com/phish',
    'https://user:pass@www.ryanair.com/pl/pl',
    'https://www.ryanair.com:8443/pl/pl',
  ];

  for (const bad of maliciousTargets) {
    assert.equal(await signRedirect(env, 'flight', bad, futureExp), bad);
    assert.equal(await mintRedirect(env, 'flight', bad), bad);
    const sig = await hmacSha256Url(secret, `v1\nflight\n${futureExp}\n${bad}`);
    const qs = new URLSearchParams({ k: 'flight', u: bad, e: String(futureExp), s: sig });
    const res = await redirectRoutes.request(`/s?${qs.toString()}`, { method: 'GET' }, env, ctx);
    assert.equal(res.status, 404);
  }

  const uncanonical = 'https://WWW.RYANAIR.COM/pl/pl/../pl/trip';
  const signed = new URL(await signRedirect(env, 'flight', uncanonical, futureExp));
  assert.ok(signed.pathname === '/r/s');
  const okRes = await redirectRoutes.request(signed.pathname + signed.search, { method: 'GET' }, env, ctx);
  assert.equal(okRes.status, 302);
  assert.equal(okRes.headers.get('location'), 'https://www.ryanair.com/pl/pl/trip');
});

test('holiday redirect kind allows wakacje.pl and tui.pl and rejects untrusted lookalikes', async () => {
  const db = makeDb([]);
  const waitPromises: Promise<unknown>[] = [];
  const ctx = {
    waitUntil: (p: Promise<unknown>) => { waitPromises.push(p); },
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  const env = {
    DB: db,
    REDIRECT_BASE: 'https://panperyskop.app',
    REDIRECT_SIGNING_SECRET: 'test-hmac-secret-key',
  } as unknown as Env;
  const futureExp = Math.floor(Date.now() / 1000) + 3600;

  const wakacje = 'https://www.wakacje.pl/oferty/grecja/kreta/hotel-sun-12345.html';
  const tui = 'https://www.tui.pl/wypoczynek/turcja/hotel-x/OfferCodeWS/ABCDEF1234567890';
  const signedWakacje = new URL(await signRedirect(env, 'holiday', wakacje, futureExp));
  const signedTui = new URL(await signRedirect(env, 'holiday', tui, futureExp));
  assert.equal(signedWakacje.pathname, '/r/s');
  assert.equal(signedTui.pathname, '/r/s');

  const res = await redirectRoutes.request(
    signedWakacje.pathname + signedWakacje.search,
    { method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Mobile/15E148' } },
    env,
    ctx,
  );
  assert.equal(res.status, 302);
  assert.equal(res.headers.get('location'), wakacje);
  await Promise.all(waitPromises);
  assert.equal(db._clicks.length, 1);
  assert.deepEqual(db._clicks[0], { token: db._clicks[0].token, kind: 'holiday', host: 'www.wakacje.pl' });

  const lookalike = 'https://evil-wakacje.pl/offer';
  assert.equal(await signRedirect(env, 'holiday', lookalike, futureExp), lookalike);
  const insecure = 'http://www.tui.pl/offer';
  assert.equal(await signRedirect(env, 'holiday', insecure, futureExp), insecure);

  const flyValid = 'https://fly.pl/wycieczka/malta,wyspa-malta/the-district/pcIXoyTq4bfBwUAX_BLGwcAA/';
  const dreamValid = 'https://dreamtours.pl/malta,the-district,648529';
  const dreamMerlinxValid = 'https://dreamtours.pl/egipt,hurghada,sunrise-holidays-resort,33-m';
  const rplValid = 'https://r.pl/grecja-wycieczki/olympic-bay/2516_13520';
  const urlopValid = 'https://www.urlop.pl/wakacje/malta/wyspa-malta/sliema/mr-todd/ftr-123/';
  for (const validUrl of [flyValid, dreamValid, dreamMerlinxValid, rplValid, urlopValid]) {
    assert.equal(new URL(await signRedirect(env, 'holiday', validUrl, futureExp)).pathname, '/r/s');
  }

  const fbsmaster = 'https://fbsmaster.fly.pl/tester/4/offer/VITX/2/0/pQUVzL0bho4VE63RnNG6KKAA';
  const fbsmasterSub = 'https://sub.fbsmaster.fly.pl/wycieczka/malta,wyspa-malta/the-district/pcIXoyTq4bfBwUAX_BLGwcAA/';
  const testerPath = 'https://fly.pl/tester/4/offer/VITX';
  const wakacjeTester = 'https://www.wakacje.pl/tester/promo';
  assert.equal(await signRedirect(env, 'holiday', fbsmaster, futureExp), fbsmaster);
  assert.equal(await signRedirect(env, 'holiday', fbsmasterSub, futureExp), fbsmasterSub);
  assert.equal(await signRedirect(env, 'holiday', testerPath, futureExp), testerPath);
  assert.equal(await signRedirect(env, 'holiday', wakacjeTester, futureExp), wakacjeTester);
});

test('P3: /tester/ path block applies only to holiday hosts, not allowlisted non-holiday hosts', async () => {
  const db = makeDb([]);
  const ctx = {
    waitUntil: () => {},
    passThroughOnException: () => {},
  } as unknown as ExecutionContext;
  const env = {
    DB: db,
    REDIRECT_BASE: 'https://panperyskop.app',
    REDIRECT_SIGNING_SECRET: 'test-hmac-secret-key',
  } as unknown as Env;
  const futureExp = Math.floor(Date.now() / 1000) + 3600;

  const nonHolidayTargets = [
    'https://www.ryanair.com/tester/demo',
    'https://www.eventim.pl/tester/event-123',
  ];
  for (const target of nonHolidayTargets) {
    const signed = new URL(await signRedirect(env, 'event', target, futureExp));
    assert.equal(signed.pathname, '/r/s');
    const res = await redirectRoutes.request(signed.pathname + signed.search, { method: 'GET' }, env, ctx);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), target);
  }

  const holidayTester = 'https://dreamtours.pl/tester/offer';
  assert.equal(await signRedirect(env, 'holiday', holidayTester, futureExp), holidayTester);

  const untrustedTester = 'https://evil.example/tester/phish';
  assert.equal(await signRedirect(env, 'event', untrustedTester, futureExp), untrustedTester);
});

async function withCapturedGa4(
  run: (payloads: Record<string, unknown>[]) => Promise<void>,
): Promise<void> {
  const payloads: Record<string, unknown>[] = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    payloads.push(JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>);
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    await run(payloads);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

test('GET /r/s skips scanners, fake iPhone 13_2_3, empty UA, and prefetch before D1 and GA4 writes', async () => {
  await withCapturedGa4(async (ga4Payloads) => {
    const db = makeDb([]);
    const waitPromises: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (p: Promise<unknown>) => { waitPromises.push(p); },
      passThroughOnException: () => {},
    } as unknown as ExecutionContext;
    const env = {
      DB: db,
      REDIRECT_BASE: 'https://panperyskop.app',
      REDIRECT_SIGNING_SECRET: 'test-hmac-secret-key',
      GA4_API_SECRET: 'ga4-secret',
      ANALYTICS_SALT: 'salt',
    } as unknown as Env;
    const target = 'https://www.tui.pl/wypoczynek/grecja/hotel-a/OfferCodeWS/ABCDEF1234567890';
    const signed = new URL(await signRedirect(env, 'holiday', target, Math.floor(Date.now() / 1000) + 3600));
    const pathAndQuery = signed.pathname + signed.search;

    const blockedHeaders: Array<Record<string, string>> = [
      {},
      { 'user-agent': 'CensysInspect/1.1 (+https://about.censys.io/)' },
      { 'user-agent': 'Expanse, a Palo Alto Networks company' },
      { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 13_2_3 like Mac OS X) Version/13.0.3 Mobile/15E148 Safari/604.1' },
      { 'user-agent': 'Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/128.0.0.0 Safari/537.36' },
      { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Mobile/15E148', 'sec-purpose': 'prefetch' },
      { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Mobile/15E148', 'x-purpose': 'preview' },
    ];
    for (const headers of blockedHeaders) {
      const res = await redirectRoutes.request(pathAndQuery, { method: 'GET', headers }, env, ctx);
      assert.equal(res.status, 302);
    }
    await Promise.all(waitPromises);
    assert.equal(db._clicks.length, 0);
    assert.equal(ga4Payloads.length, 0);

    const okRes = await redirectRoutes.request(
      pathAndQuery,
      { method: 'GET', headers: { 'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) Mobile/15E148' } },
      env,
      ctx,
    );
    assert.equal(okRes.status, 302);
    await Promise.all(waitPromises);
    assert.equal(db._clicks.length, 1);
    assert.equal(ga4Payloads.length, 1);
    assert.equal('user_id' in ga4Payloads[0], false);
    assert.deepEqual(ga4Payloads[0].events, [
      {
        name: 'link_click',
        params: { kind: 'holiday', host: 'www.tui.pl', client_surface: 'web', source: 'server' },
      },
    ]);
  });
});
