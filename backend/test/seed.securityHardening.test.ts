import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../src/index';
import { CONFIG } from '../src/config/index';
import {
  DEVICE_AUTH_GLOBAL_MAX,
  DEVICE_AUTH_IP_MAX,
  DEVICE_AUTH_WINDOW_MS,
  SYSTEM_AUTH_PROVIDER,
  authRoutes,
  isProtectedSystemUser,
  isReservedDeviceId,
  resetDeviceAuthRateLimit,
} from '../src/api/auth';
import { MAX_AVATAR_BYTES, deleteUserAccount, usersRoutes } from '../src/api/users';
import { appleEventsRoutes } from '../src/api/appleEvents';
import { postsRoutes } from '../src/api/posts';
import { clearStoriesCache, storiesRoutes } from '../src/api/stories';
import { getOrCreateSeedUser } from '../src/seed/pipeline/queue/state';
import type { User } from '../src/core/models';

const DUMMY_CTX = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

interface SqliteFixture {
  sqlite: DatabaseSync;
  env: Env;
  queries: string[];
  resetQueries: () => void;
}

function applyMigrations(sqlite: DatabaseSync): void {
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

function createSqliteD1(sqlite: DatabaseSync, queries: string[]): D1Database {
  const bound = (sql: string, ps: ReturnType<DatabaseSync['prepare']>, isSelect: boolean, args: unknown[]) => {
    const binds = args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    const execSync = () => {
      queries.push(sql);
      if (isSelect) {
        const rows = ps.all(...binds) as Record<string, unknown>[];
        return { success: true, meta: {}, results: rows.map((r) => ({ ...r })) };
      }
      const res = ps.run(...binds);
      return {
        success: true,
        meta: { changes: Number(res.changes), last_row_id: Number(res.lastInsertRowid) },
        results: [],
      };
    };
    return {
      _execSync: execSync,
      run: async () => execSync(),
      first: async () => {
        queries.push(sql);
        const row = ps.get(...binds) as Record<string, unknown> | undefined;
        return row ? { ...row } : null;
      },
      all: async () => execSync(),
    };
  };
  const db = {
    prepare: (sql: string) => {
      const ps = sqlite.prepare(sql);
      const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
      return {
        bind: (...args: unknown[]) => bound(sql, ps, isSelect, args),
        run: () => bound(sql, ps, isSelect, []).run(),
        first: () => bound(sql, ps, isSelect, []).first(),
        all: () => bound(sql, ps, isSelect, []).all(),
      };
    },
    batch: async (stmts: D1PreparedStatement[]) => {
      sqlite.exec('BEGIN');
      try {
        const res = stmts.map((s) => (s as unknown as { _execSync: () => unknown })._execSync());
        sqlite.exec('COMMIT');
        return res;
      } catch (err) {
        sqlite.exec('ROLLBACK');
        throw err;
      }
    },
    withSession: () => db,
  };
  return db as unknown as D1Database;
}

function createFixture(media?: R2Bucket): SqliteFixture {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const queries: string[] = [];
  const env = {
    DB: createSqliteD1(sqlite, queries),
    MEDIA: media,
    ENVIRONMENT: 'development',
    APPLE_CLIENT_ID: 'app.panperyskop.ios',
  } as unknown as Env;
  return {
    sqlite,
    env,
    queries,
    resetQueries: () => {
      queries.length = 0;
    },
  };
}

function insertUser(
  sqlite: DatabaseSync,
  overrides: Partial<User> & { id: string; device_id: string },
): User {
  const row: User = {
    id: overrides.id,
    device_id: overrides.device_id,
    session_token: overrides.session_token ?? `tok-${overrides.id}`,
    role: overrides.role ?? 'user',
    created_at: overrides.created_at ?? 1_700_000_000_000,
    avatar_key: overrides.avatar_key ?? null,
    username: overrides.username === undefined ? `user_${overrides.id}` : overrides.username,
    auth_provider: overrides.auth_provider ?? 'device',
    apple_id: overrides.apple_id ?? null,
    google_id: overrides.google_id ?? null,
  };
  sqlite
    .prepare(
      `INSERT INTO users (id, device_id, session_token, role, created_at, avatar_key, username, auth_provider, apple_id, google_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      row.id,
      row.device_id,
      row.session_token,
      row.role,
      row.created_at,
      row.avatar_key,
      row.username,
      row.auth_provider,
      row.apple_id,
      row.google_id,
    );
  return row;
}

function insertApprovedPost(sqlite: DatabaseSync, id: string, userId: string, nowMs: number): void {
  sqlite
    .prepare(
      `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date, is_sold_out, is_sponsored)
       VALUES (?, ?, 'photo', 52.23, 21.01, 'Koncert: 20:00, Klub, Warszawa', 'approved', ?, 'events', '2027-06-01', 0, 0)`,
    )
    .run(id, userId, nowMs);
}

function makeJpegBytes(size: number): Uint8Array {
  const bytes = new Uint8Array(size);
  bytes[0] = 0xff;
  bytes[1] = 0xd8;
  bytes[2] = 0xff;
  bytes[3] = 0xe0;
  return bytes;
}

function makeJpegForm(size: number): FormData {
  const form = new FormData();
  form.set('file', new File([makeJpegBytes(size)], 'avatar.jpg', { type: 'image/jpeg' }));
  return form;
}

function createMockR2(initialKeys: string[]): {
  bucket: R2Bucket;
  gets: string[];
  puts: string[];
} {
  const store = new Map<string, Uint8Array>(initialKeys.map((k) => [k, new Uint8Array([1, 2, 3, 4])]));
  const gets: string[] = [];
  const puts: string[] = [];
  const bucket = {
    get: async (key: string) => {
      gets.push(key);
      const data = store.get(key);
      if (!data) return null;
      return {
        body: data,
        size: data.byteLength,
        writeHttpMetadata: (headers: Headers) => headers.set('Content-Type', 'application/octet-stream'),
      };
    },
    put: async (key: string, value: Uint8Array) => {
      puts.push(key);
      store.set(key, value);
      return null;
    },
    delete: async (keys: string | string[]) => {
      const list = Array.isArray(keys) ? keys : [keys];
      for (const k of list) store.delete(k);
    },
  } as unknown as R2Bucket;
  return { bucket, gets, puts };
}

async function withMockedNow<T>(nowMs: number, fn: () => Promise<T>): Promise<T> {
  const original = Date.now;
  Date.now = () => nowMs;
  try {
    return await fn();
  } finally {
    Date.now = original;
  }
}

function base64UrlEncode(input: Uint8Array): string {
  return Buffer.from(input).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

async function createSignedAppleEvent(
  payload: Record<string, unknown>,
  kid: string,
): Promise<{ token: string; jwk: JsonWebKey & { kid: string } }> {
  const keyPair = (await crypto.subtle.generateKey(
    { name: 'RSASSA-PKCS1-v1_5', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: 'SHA-256' },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
  const publicJwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as JsonWebKey;
  const headerB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify({ alg: 'RS256', kid })));
  const payloadB64 = base64UrlEncode(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `${headerB64}.${payloadB64}`;
  const sig = new Uint8Array(
    await crypto.subtle.sign('RSASSA-PKCS1-v1_5', keyPair.privateKey, new TextEncoder().encode(signingInput)),
  );
  return { token: `${signingInput}.${base64UrlEncode(sig)}`, jwk: { ...publicJwk, kid } };
}

function postJson(path: string, body: unknown, ip = '203.0.113.10'): Request {
  return new Request(`https://api.panperyskop.app${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': ip },
    body: JSON.stringify(body),
  });
}

test('isReservedDeviceId and isProtectedSystemUser identify seed, admin, and system rows', () => {
  assert.equal(isReservedDeviceId(CONFIG.seed.deviceId), true);
  assert.equal(isReservedDeviceId(` ${CONFIG.seed.deviceId} `), true);
  assert.equal(isReservedDeviceId('device-normal-1234'), false);

  assert.equal(isProtectedSystemUser({ device_id: CONFIG.seed.deviceId, role: 'user', auth_provider: 'device' }), true);
  assert.equal(isProtectedSystemUser({ device_id: 'device-admin-1234', role: 'admin', auth_provider: 'device' }), true);
  assert.equal(isProtectedSystemUser({ device_id: 'device-sys-12345', role: 'user', auth_provider: SYSTEM_AUTH_PROVIDER }), true);
  assert.equal(isProtectedSystemUser({ device_id: 'device-user-1234', role: 'user', auth_provider: 'device' }), false);
  assert.equal(isProtectedSystemUser({ device_id: 'device-user-1234', role: 'user', auth_provider: 'apple' }), false);
});

test('getOrCreateSeedUser inserts panperyskop-seed with auth_provider system', async () => {
  const fx = createFixture();
  const created = await getOrCreateSeedUser(fx.env.DB);
  const row = fx.sqlite
    .prepare('SELECT id, device_id, auth_provider, role FROM users WHERE id = ?')
    .get(created.id) as { id: string; device_id: string; auth_provider: string; role: string };
  assert.equal(row.device_id, CONFIG.seed.deviceId);
  assert.equal(row.auth_provider, 'system');
  assert.equal(row.role, 'user');

  const reused = await getOrCreateSeedUser(fx.env.DB);
  assert.equal(reused.id, created.id);
  fx.sqlite.close();
});

test('POST /auth/device blocks seed, admin, system, and OAuth-linked accounts without rotating tokens', async () => {
  resetDeviceAuthRateLimit();
  const fx = createFixture();
  insertUser(fx.sqlite, { id: 'u-seed', device_id: CONFIG.seed.deviceId, auth_provider: 'device', session_token: 'keep-seed' });
  insertUser(fx.sqlite, { id: 'u-admin', device_id: 'dev-admin-1234', role: 'admin', session_token: 'keep-admin' });
  insertUser(fx.sqlite, { id: 'u-sys', device_id: 'dev-system-1234', auth_provider: 'system', session_token: 'keep-sys' });
  insertUser(fx.sqlite, { id: 'u-apple', device_id: 'dev-apple-1234', auth_provider: 'apple', apple_id: 'ap-1', session_token: 'keep-apple' });
  insertUser(fx.sqlite, { id: 'u-legacy-apple', device_id: 'dev-legacy-a12', auth_provider: 'device', apple_id: 'ap-2', session_token: 'keep-la' });
  insertUser(fx.sqlite, { id: 'u-legacy-google', device_id: 'dev-legacy-g12', auth_provider: 'device', google_id: 'go-1', session_token: 'keep-lg' });
  insertUser(fx.sqlite, { id: 'u-ok', device_id: 'dev-regular-1234', auth_provider: 'device', session_token: 'old-ok' });

  fx.resetQueries();
  const seedRes = await authRoutes.request(postJson('/device', { device_id: CONFIG.seed.deviceId }), {}, fx.env);
  assert.equal(seedRes.status, 403);
  assert.equal(fx.queries.length, 0);

  for (const deviceId of ['dev-admin-1234', 'dev-system-1234', 'dev-apple-1234', 'dev-legacy-a12', 'dev-legacy-g12']) {
    const res = await authRoutes.request(postJson('/device', { device_id: deviceId }), {}, fx.env);
    assert.equal(res.status, 403, `expected 403 for ${deviceId}`);
  }

  const tokens = fx.sqlite
    .prepare('SELECT id, session_token FROM users')
    .all() as Array<{ id: string; session_token: string }>;
  const tokenMap = new Map(tokens.map((r) => [r.id, r.session_token]));
  assert.equal(tokenMap.get('u-seed'), 'keep-seed');
  assert.equal(tokenMap.get('u-admin'), 'keep-admin');
  assert.equal(tokenMap.get('u-sys'), 'keep-sys');
  assert.equal(tokenMap.get('u-apple'), 'keep-apple');
  assert.equal(tokenMap.get('u-legacy-apple'), 'keep-la');
  assert.equal(tokenMap.get('u-legacy-google'), 'keep-lg');

  const okRes = await authRoutes.request(postJson('/device', { device_id: 'dev-regular-1234' }), {}, fx.env);
  assert.equal(okRes.status, 200);
  const okBody = (await okRes.json()) as { user_id: string; is_new: boolean; session_token: string };
  assert.equal(okBody.user_id, 'u-ok');
  assert.equal(okBody.is_new, false);
  assert.notEqual(okBody.session_token, 'old-ok');

  const newRes = await authRoutes.request(postJson('/device', { device_id: 'dev-brand-new-1' }), {}, fx.env);
  assert.equal(newRes.status, 201);
  const newBody = (await newRes.json()) as { is_new: boolean; auth_provider: string };
  assert.equal(newBody.is_new, true);
  assert.equal(newBody.auth_provider, 'device');

  resetDeviceAuthRateLimit();
  fx.sqlite.close();
});

test('POST /auth/apple and /auth/google match provider id first and refuse takeover of seed, system, and linked accounts', async () => {
  const fx = createFixture();
  insertUser(fx.sqlite, { id: 'u-seed', device_id: CONFIG.seed.deviceId, auth_provider: 'system', session_token: 'tok-seed' });
  insertUser(fx.sqlite, { id: 'u-seed-linked', device_id: 'dev-sys-linked1', auth_provider: 'system', apple_id: 'sys-apple-sub' });
  insertUser(fx.sqlite, { id: 'u-admin', device_id: 'dev-admin-9999', role: 'admin', session_token: 'tok-admin' });
  insertUser(fx.sqlite, { id: 'u-victim', device_id: 'dev-victim-1234', auth_provider: 'apple', apple_id: 'victim-sub', session_token: 'tok-victim' });
  insertUser(fx.sqlite, { id: 'u-legacy', device_id: 'dev-legacy-5555', auth_provider: 'device', google_id: 'legacy-g-sub' });
  insertUser(fx.sqlite, { id: 'u-upgrade', device_id: 'dev-upgrade-123', auth_provider: 'device' });

  const seedAttempt = await authRoutes.request(
    postJson('/apple', { device_id: CONFIG.seed.deviceId, apple_user_id: 'attacker-sub' }),
    {},
    fx.env,
  );
  assert.equal(seedAttempt.status, 403);

  const sysLinkedAttempt = await authRoutes.request(
    postJson('/apple', { device_id: 'dev-other-phone1', apple_user_id: 'sys-apple-sub' }),
    {},
    fx.env,
  );
  assert.equal(sysLinkedAttempt.status, 403);

  const adminAttempt = await authRoutes.request(
    postJson('/google', { device_id: 'dev-admin-9999', google_user_id: 'attacker-g' }),
    {},
    fx.env,
  );
  assert.equal(adminAttempt.status, 403);

  const sameProviderHijack = await authRoutes.request(
    postJson('/apple', { device_id: 'dev-victim-1234', apple_user_id: 'attacker-sub' }),
    {},
    fx.env,
  );
  assert.equal(sameProviderHijack.status, 403);

  const crossProviderHijack = await authRoutes.request(
    postJson('/google', { device_id: 'dev-victim-1234', google_user_id: 'attacker-g' }),
    {},
    fx.env,
  );
  assert.equal(crossProviderHijack.status, 403);

  const victimRow = fx.sqlite
    .prepare('SELECT apple_id, google_id, session_token FROM users WHERE id = ?')
    .get('u-victim') as { apple_id: string; google_id: string | null; session_token: string };
  assert.equal(victimRow.apple_id, 'victim-sub');
  assert.equal(victimRow.google_id, null);
  assert.equal(victimRow.session_token, 'tok-victim');

  const returningNewPhone = await authRoutes.request(
    postJson('/apple', { device_id: 'dev-new-iphone-9', apple_user_id: 'victim-sub' }),
    {},
    fx.env,
  );
  assert.equal(returningNewPhone.status, 200);
  const retBody = (await returningNewPhone.json()) as { user_id: string; is_new: boolean };
  assert.equal(retBody.user_id, 'u-victim');
  assert.equal(retBody.is_new, false);

  const legacyGoogleLogin = await authRoutes.request(
    postJson('/google', { device_id: 'dev-new-android1', google_user_id: 'legacy-g-sub' }),
    {},
    fx.env,
  );
  assert.equal(legacyGoogleLogin.status, 200);
  const healed = fx.sqlite.prepare('SELECT auth_provider FROM users WHERE id = ?').get('u-legacy') as { auth_provider: string };
  assert.equal(healed.auth_provider, 'google');

  const upgradeRes = await authRoutes.request(
    postJson('/apple', { device_id: 'dev-upgrade-123', apple_user_id: 'upgrade-sub' }),
    {},
    fx.env,
  );
  assert.equal(upgradeRes.status, 200);
  const upgraded = fx.sqlite
    .prepare('SELECT auth_provider, apple_id FROM users WHERE id = ?')
    .get('u-upgrade') as { auth_provider: string; apple_id: string };
  assert.equal(upgraded.auth_provider, 'apple');
  assert.equal(upgraded.apple_id, 'upgrade-sub');

  const freshRes = await authRoutes.request(
    postJson('/apple', { device_id: 'dev-fresh-user-1', apple_user_id: 'fresh-sub', full_name: 'Anna' }),
    {},
    fx.env,
  );
  assert.equal(freshRes.status, 201);
  const freshBody = (await freshRes.json()) as { is_new: boolean; username: string; auth_provider: string };
  assert.equal(freshBody.is_new, true);
  assert.equal(freshBody.username, 'Anna');
  assert.equal(freshBody.auth_provider, 'apple');

  fx.sqlite.close();
});

test('PATCH /users/me, POST /users/me/delete, POST /users/avatar, and deleteUserAccount block protected users', async () => {
  const r2 = createMockR2([]);
  const fx = createFixture(r2.bucket);
  const seedUser = insertUser(fx.sqlite, { id: 'u-seed', device_id: CONFIG.seed.deviceId, auth_provider: 'device', session_token: 'tok-seed' });
  const adminUser = insertUser(fx.sqlite, { id: 'u-admin', device_id: 'dev-admin-1111', role: 'admin', session_token: 'tok-admin' });
  const sysUser = insertUser(fx.sqlite, { id: 'u-sys', device_id: 'dev-sys-111111', auth_provider: 'system', session_token: 'tok-sys' });
  insertApprovedPost(fx.sqlite, 'p-seed-1', seedUser.id, Date.now());

  for (const protectedUser of [seedUser, adminUser, sysUser]) {
    const authHeader = { Authorization: `Bearer ${protectedUser.session_token}` };
    const patchRes = await usersRoutes.request(
      '/me',
      { method: 'PATCH', headers: { ...authHeader, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'hacked' }) },
      fx.env,
    );
    assert.equal(patchRes.status, 403);

    const delRes = await usersRoutes.request('/me/delete', { method: 'POST', headers: authHeader }, fx.env);
    assert.equal(delRes.status, 403);

    const avatarRes = await usersRoutes.request(
      '/avatar',
      { method: 'POST', headers: authHeader, body: makeJpegForm(128) },
      fx.env,
    );
    assert.equal(avatarRes.status, 403);

    await assert.rejects(() => deleteUserAccount(fx.env, protectedUser), /protected system user/i);
  }

  assert.equal(r2.puts.length, 0);
  const remainingPost = fx.sqlite.prepare('SELECT id FROM posts WHERE id = ?').get('p-seed-1');
  assert.ok(remainingPost);
  fx.sqlite.close();
});

test('POST /apple/notifications accountDelete skips protected system users and deletes normal users', async () => {
  const fx = createFixture();
  const sharedSub = 'apple-del-sub-42';
  insertUser(fx.sqlite, { id: 'u-seed', device_id: CONFIG.seed.deviceId, auth_provider: 'system', apple_id: sharedSub });
  insertUser(fx.sqlite, { id: 'u-admin', device_id: 'dev-admin-2222', role: 'admin', apple_id: sharedSub });
  insertUser(fx.sqlite, { id: 'u-normal', device_id: 'dev-normal-2222', auth_provider: 'apple', apple_id: sharedSub });
  insertApprovedPost(fx.sqlite, 'p-seed', 'u-seed', Date.now());
  insertApprovedPost(fx.sqlite, 'p-normal', 'u-normal', Date.now());

  const { token, jwk } = await createSignedAppleEvent(
    { iss: 'https://appleid.apple.com', aud: 'app.panperyskop.ios', sub: sharedSub, event: 'accountDelete' },
    'kid-sec-test-1',
  );
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ keys: [jwk] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })) as typeof fetch;

  try {
    const res = await appleEventsRoutes.request(
      '/notifications',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ events: [token] }),
      },
      fx.env,
    );
    assert.equal(res.status, 200);
  } finally {
    globalThis.fetch = originalFetch;
  }

  const remainingUsers = (fx.sqlite.prepare('SELECT id FROM users ORDER BY id').all() as Array<{ id: string }>).map((r) => r.id);
  assert.deepEqual(remainingUsers, ['u-admin', 'u-seed']);
  assert.ok(fx.sqlite.prepare('SELECT id FROM posts WHERE id = ?').get('p-seed'));
  assert.equal(fx.sqlite.prepare('SELECT id FROM posts WHERE id = ?').get('p-normal'), undefined);
  fx.sqlite.close();
});

test('public stories and posts return unknown instead of device_id when username is blank or null', async () => {
  clearStoriesCache();
  const fx = createFixture();
  const nowMs = Date.now();
  insertUser(fx.sqlite, { id: 'u-null', device_id: 'secret-device-null-1', username: null });
  insertUser(fx.sqlite, { id: 'u-empty', device_id: 'secret-device-empty1', username: '' });
  insertUser(fx.sqlite, { id: 'u-named', device_id: 'secret-device-named1', username: 'Kasia' });
  insertApprovedPost(fx.sqlite, 'p-null', 'u-null', nowMs);
  insertApprovedPost(fx.sqlite, 'p-empty', 'u-empty', nowMs);
  insertApprovedPost(fx.sqlite, 'p-named', 'u-named', nowMs);

  const postNull = (await (await postsRoutes.request('/p-null', {}, fx.env)).json()) as { author_name: string };
  const postEmpty = (await (await postsRoutes.request('/p-empty', {}, fx.env)).json()) as { author_name: string };
  const postNamed = (await (await postsRoutes.request('/p-named', {}, fx.env)).json()) as { author_name: string };
  assert.equal(postNull.author_name, 'unknown');
  assert.equal(postEmpty.author_name, 'unknown');
  assert.equal(postNamed.author_name, 'Kasia');

  const storiesRes = await storiesRoutes.request('/by-ids?ids=p-null,p-empty,p-named', {}, fx.env);
  assert.equal(storiesRes.status, 200);
  const storiesBody = (await storiesRes.json()) as { stories: Array<{ id: string; author_name: string }> };
  assert.deepEqual(
    storiesBody.stories.map((s) => [s.id, s.author_name]),
    [
      ['p-null', 'unknown'],
      ['p-empty', 'unknown'],
      ['p-named', 'Kasia'],
    ],
  );
  fx.sqlite.close();
});

test('POST /auth/device enforces per-IP and isolate-wide rate limits with Retry-After before D1 queries', async () => {
  resetDeviceAuthRateLimit();
  const fx = createFixture();
  const baseNow = 1_800_000_000_000;

  await withMockedNow(baseNow, async () => {
    for (let i = 0; i < DEVICE_AUTH_IP_MAX; i++) {
      const res = await authRoutes.request(postJson('/device', { device_id: 'dev-repeat-1234' }, '198.51.100.1'), {}, fx.env);
      assert.equal(res.status === 200 || res.status === 201, true);
    }

    fx.resetQueries();
    const blockedIp = await authRoutes.request(postJson('/device', { device_id: 'dev-repeat-1234' }, '198.51.100.1'), {}, fx.env);
    assert.equal(blockedIp.status, 429);
    assert.equal(Number(blockedIp.headers.get('Retry-After')) > 0, true);
    assert.equal(fx.queries.length, 0);

    // Extra blocked calls from the abusive IP must not exhaust the global bucket.
    for (let i = 0; i < DEVICE_AUTH_GLOBAL_MAX; i++) {
      const res = await authRoutes.request(postJson('/device', { device_id: 'dev-repeat-1234' }, '198.51.100.1'), {}, fx.env);
      assert.equal(res.status, 429);
    }

    const otherIp = await authRoutes.request(postJson('/device', { device_id: 'dev-other-12345' }, '198.51.100.2'), {}, fx.env);
    assert.equal(otherIp.status, 201);

    const remainingGlobal = DEVICE_AUTH_GLOBAL_MAX - DEVICE_AUTH_IP_MAX - 1;
    for (let i = 0; i < remainingGlobal; i++) {
      const ip = `198.51.101.${Math.floor(i / 10) + 1}`;
      const res = await authRoutes.request(postJson('/device', { device_id: 'dev-other-12345' }, ip), {}, fx.env);
      assert.equal(res.status, 200);
    }

    fx.resetQueries();
    const blockedGlobal = await authRoutes.request(postJson('/device', { device_id: 'dev-fresh-99999' }, '198.51.102.9'), {}, fx.env);
    assert.equal(blockedGlobal.status, 429);
    assert.equal(Number(blockedGlobal.headers.get('Retry-After')) > 0, true);
    assert.equal(fx.queries.length, 0);
  });

  await withMockedNow(baseNow + DEVICE_AUTH_WINDOW_MS + 1, async () => {
    const recovered = await authRoutes.request(postJson('/device', { device_id: 'dev-repeat-1234' }, '198.51.100.1'), {}, fx.env);
    assert.equal(recovered.status, 200);
  });

  resetDeviceAuthRateLimit();
  fx.sqlite.close();
});

test('/media/* serves only allowlisted public prefixes and never reads seed/ or plan/ objects from R2', async () => {
  const allowed = [
    'posts/p1/media.jpg',
    'users/u1/avatar.jpg',
    'partners/revolut.png',
    'avatars/u1.jpg',
    'thumbs/t1.jpg',
    'defaults/club.jpg',
  ];
  const blocked = [
    'seed/ebilet-feed.json',
    'seed/awin-eventim.json',
    'seed/restaurant/thumb.jpg',
    'plan/tanie-loty.html',
    'internal/secret.json',
    'posts/..%2Fseed/ebilet-feed.json',
    'posts/%2e%2e/seed/ebilet-feed.json',
  ];
  const r2 = createMockR2([...allowed, 'seed/ebilet-feed.json', 'seed/awin-eventim.json', 'seed/restaurant/thumb.jpg', 'plan/tanie-loty.html', 'internal/secret.json']);
  const fx = createFixture(r2.bucket);

  const crestRes = (await worker.fetch!(
    new Request('https://api.panperyskop.app/media/crests/espn/1.png') as never,
    fx.env,
    DUMMY_CTX,
  )) as Response;
  assert.equal(crestRes.status, 404);
  assert.equal(crestRes.headers.get('Cache-Control'), 'public, max-age=86400');

  for (const key of blocked) {
    const res = (await worker.fetch!(
      new Request(`https://api.panperyskop.app/media/${key}`) as never,
      fx.env,
      DUMMY_CTX,
    )) as Response;
    assert.equal(res.status, 404, `expected 404 for ${key}`);
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=300');
  }
  assert.equal(r2.gets.length, 0);

  for (const key of allowed) {
    const res = (await worker.fetch!(
      new Request(`https://api.panperyskop.app/media/${key}`) as never,
      fx.env,
      DUMMY_CTX,
    )) as Response;
    assert.equal(res.status, 200, `expected 200 for ${key}`);
  }
  assert.deepEqual(r2.gets, allowed);
  fx.sqlite.close();
});

test('POST /users/avatar rejects files larger than 5 MB with 413 and accepts exact 5 MB JPEG', async () => {
  const r2 = createMockR2([]);
  const fx = createFixture(r2.bucket);
  insertUser(fx.sqlite, { id: 'u1', device_id: 'dev-avatar-1234', session_token: 'tok-u1' });
  const authHeader = { Authorization: 'Bearer tok-u1' };

  const headerOverRes = await usersRoutes.request(
    '/avatar',
    {
      method: 'POST',
      headers: { ...authHeader, 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(MAX_AVATAR_BYTES + 128 * 1024) },
      body: 'small',
    },
    fx.env,
  );
  assert.equal(headerOverRes.status, 413);

  const overRes = await usersRoutes.request(
    '/avatar',
    { method: 'POST', headers: authHeader, body: makeJpegForm(MAX_AVATAR_BYTES + 1) },
    fx.env,
  );
  assert.equal(overRes.status, 413);
  assert.equal(r2.puts.length, 0);

  const exactRes = await usersRoutes.request(
    '/avatar',
    { method: 'POST', headers: authHeader, body: makeJpegForm(MAX_AVATAR_BYTES) },
    fx.env,
  );
  assert.equal(exactRes.status, 200);
  assert.deepEqual(r2.puts, ['users/u1/avatar.jpg']);
  fx.sqlite.close();
});
