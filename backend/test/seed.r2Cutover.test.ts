import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { test } from 'node:test';
import worker from '../src/index';
import { COOKIE_NAME, createSession } from '../src/admin/auth';
import { adminRoutes } from '../src/api/admin';
import { travelRoutes } from '../src/api/travel';
import { clearCitiesCache } from '../src/travel/cities';
import { ingestWinnerRow, type RawWinnerRow } from '../src/seed/pipeline/queue/ingest';
import { writeRawRows } from '../src/seed/pipeline/queue/raw';
import { VenueSession } from '../src/seed/venues/venueStore';
import { ProviderId, type SeedProvider } from '../src/seed/core/types';
import { configureNominatimPace } from '../src/seed/core/geo';
import { openLocalDb } from '../src/seed/executors/vps/localDb';
import { reconcileDayAndPreparePushes } from '../src/seed/executors/vps/seedJob';
import { todayWarsaw, warsawMidnightMs } from '../src/seed/core/dates';

function applyMigrations(sqlite: DatabaseSync): void {
  const dir = join(import.meta.dirname, '..', 'migrations');
  const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(dir, file), 'utf8'));
  }
}

function createSqliteD1(sqlite: DatabaseSync): D1Database {
  const bound = (ps: ReturnType<DatabaseSync['prepare']>, isSelect: boolean, args: unknown[]) => {
    const binds = args.map((v) => (v === undefined ? null : (v as SQLInputValue)));
    return {
      _execSync: () => {
        if (isSelect) {
          const rows = ps.all(...binds) as Record<string, unknown>[];
          return { success: true, meta: {}, results: rows.map((r) => ({ ...r })) };
        }
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
      },
      run: async () => {
        const r = ps.run(...binds);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
      },
      first: async () => {
        const row = ps.get(...binds) as Record<string, unknown> | undefined;
        return row ? { ...row } : null;
      },
      all: async () => {
        const rows = ps.all(...binds) as Record<string, unknown>[];
        return { success: true, meta: {}, results: rows.map((r) => ({ ...r })) };
      },
    };
  };
  const db = {
    prepare: (sql: string) => {
      const ps = sqlite.prepare(sql);
      const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
      return {
        bind: (...args: unknown[]) => bound(ps, isSelect, args),
        run: () => bound(ps, isSelect, []).run(),
        first: () => bound(ps, isSelect, []).first(),
        all: () => bound(ps, isSelect, []).all(),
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

function throwingR2(): R2Bucket {
  const fail = async () => {
    throw new Error('Please enable R2 through the Cloudflare Dashboard. [code: 10042]');
  };
  return { get: fail, head: fail, put: fail, delete: fail, list: fail } as unknown as R2Bucket;
}

const dummyCtx = {
  waitUntil: () => {},
  passThroughOnException: () => {},
} as unknown as ExecutionContext;

function callWorker(url: string, env: Env, init?: RequestInit): Promise<Response> {
  return worker.fetch!(new Request(url, init) as never, env, dummyCtx) as Promise<Response>;
}

function createFixture(media: R2Bucket | undefined): { sqlite: DatabaseSync; env: Env } {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const env = {
    DB: createSqliteD1(sqlite),
    MEDIA: media,
    ADMIN_SECRET: 'adm-secret',
    SEED_VPS_TOKEN: 'vps-secret',
    ADMIN_COOKIE_SECRET: 'cookie-secret-key',
  } as unknown as Env;
  return { sqlite, env };
}

function makeJpegForm(): FormData {
  const form = new FormData();
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
  form.set('file', new File([jpeg], 'avatar.jpg', { type: 'image/jpeg' }));
  return form;
}

function seedUserAndPost(sqlite: DatabaseSync): void {
  const now = Date.now();
  sqlite
    .prepare(
      `INSERT INTO users (id, device_id, session_token, role, created_at, avatar_key, username, auth_provider)
       VALUES ('u1', 'dev-1', 'sess-tok-1', 'user', ?, 'users/u1/avatar.jpg', 'Krystian', 'apple')`,
    )
    .run(now);
  sqlite
    .prepare(
      `INSERT INTO posts (id, user_id, type, lat, lng, description, status, media_key, thumb_key, external_media_url, external_thumb_url, created_at, is_sponsored, category, link_url, external_id, is_sold_out, event_date, showtimes, showtime_booking, tags, distinction, meta)
       VALUES ('p-event-1', 'u1', 'photo', 52.23, 21.01, 'Koncert: 20:00, Stodoła, Warszawa', 'approved', NULL, NULL, 'https://cdn.example/m.jpg', 'https://cdn.example/t.jpg', ?, 1, 'events', 'https://goingapp.pl/x', 'going-12345', 1, '2027-05-01', '["19:00","21:30"]', '[{"time":"19:00","kind":"link","params":{"url":"https://goingapp.pl/19"}}]', '["muzyka","koncert"]', NULL, NULL)`,
    )
    .run(now + 86_400_000);
}

test('GET /posts/:id serializes boolean is_sold_out, array showtimes, and derived source matching storyJson', async () => {
  const { sqlite, env } = createFixture(undefined);
  seedUserAndPost(sqlite);

  const res = await callWorker('https://api.panperyskop.app/posts/p-event-1', env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(typeof body.is_sold_out, 'boolean');
  assert.equal(body.is_sold_out, true);
  assert.equal(body.is_sponsored, true);
  assert.deepEqual(body.showtimes, ['19:00', '21:30']);
  assert.deepEqual(body.tags, ['muzyka', 'koncert']);
  assert.equal(body.source, 'going');
  assert.equal(body.media_url, 'https://cdn.example/m.jpg');
  assert.equal(body.thumb_url, 'https://cdn.example/t.jpg');
  assert.equal(body.disliked, false);
  assert.equal(body.watched, false);
  assert.equal(body.author_name, 'Krystian');
  sqlite.close();
});

async function assertR2DisabledMode(label: string, media: R2Bucket | undefined): Promise<void> {
  const { sqlite, env } = createFixture(media);
  seedUserAndPost(sqlite);

  const crestRes = await callWorker('https://api.panperyskop.app/media/crests/espn/359.png', env);
  assert.equal(crestRes.status, 404, `${label}: crest 404`);
  assert.equal(crestRes.headers.get('Cache-Control'), 'public, max-age=86400');

  const mediaRes = await callWorker('https://api.panperyskop.app/media/seed/restaurant/thumb.jpg', env);
  assert.equal(mediaRes.status, 404, `${label}: media 404`);
  assert.equal(mediaRes.headers.get('Cache-Control'), 'public, max-age=300');

  const partnerRes = await callWorker('https://api.panperyskop.app/media/partners/revolut.png', env);
  assert.equal(partnerRes.status, 404, `${label}: partner 404`);
  assert.equal(partnerRes.headers.get('Cache-Control'), 'public, max-age=300');

  const seoRes = await callWorker('https://api.panperyskop.app/tanie-loty', env);
  assert.equal(seoRes.status, 404, `${label}: /tanie-loty 404`);

  const planJsonRes = await callWorker('https://api.panperyskop.app/plan/json/poznan', env);
  assert.equal(planJsonRes.status, 404, `${label}: /plan/json 404`);

  const avatarRes = await callWorker('https://api.panperyskop.app/users/avatar', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer sess-tok-1' },
    body: makeJpegForm(),
  });
  assert.equal(avatarRes.status, 503, `${label}: avatar 503`);
  assert.deepEqual(await avatarRes.json(), { error: 'Media storage unavailable' });

  const stateRes = await callWorker('https://api.panperyskop.app/admin/content/state', env, {
    headers: { Authorization: 'Bearer adm-secret' },
  });
  assert.equal(stateRes.status, 200, `${label}: content/state 200`);
  const stateBody = (await stateRes.json()) as { originId: string | null; r2Available: boolean };
  assert.equal(stateBody.originId, null);
  assert.equal(stateBody.r2Available, false);

  const uploadRes = await callWorker('https://api.panperyskop.app/admin/content/upload', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer adm-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({
      pages: [{ slug: 'tanie-loty', originId: 'index', kind: 'index', html: '<p>x</p>', hash: 'abc', bytes: 8 }],
    }),
  });
  assert.equal(uploadRes.status, 503, `${label}: content/upload 503`);

  const finishRes = await callWorker('https://api.panperyskop.app/admin/content/finish', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer adm-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({ originId: 'poznan', slug: 'tanie-loty-z-poznania', json: '{}' }),
  });
  assert.equal(finishRes.status, 503, `${label}: content/finish 503`);

  const drainRes = await callWorker('https://api.panperyskop.app/admin/cleanup/drain', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer adm-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({ task: 'manifests' }),
  });
  assert.equal(drainRes.status, 200, `${label}: cleanup manifests 200`);
  assert.deepEqual(await drainRes.json(), { task: 'manifests', deleted: 0, done: true });

  const cleanupRes = await callWorker('https://api.panperyskop.app/admin/events/cleanup?source=going', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer adm-secret' },
  });
  assert.equal(cleanupRes.status, 200, `${label}: events/cleanup 200`);
  assert.deepEqual(await cleanupRes.json(), { deleted: 1, mediaDeleted: 0 });

  const ebiletFeedRes = await callWorker('https://api.panperyskop.app/admin/seed/ebilet/feed', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer adm-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({ products: Array.from({ length: 100 }, (_, i) => ({ id: i, name: `Event ${i}` })) }),
  });
  assert.equal(ebiletFeedRes.status, 503, `${label}: ebilet/feed 503`);

  const awinFeedRes = await callWorker('https://api.panperyskop.app/admin/seed/awin/feed', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer adm-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify(Array.from({ length: 12 }, (_, i) => ({ id: i }))),
  });
  assert.equal(awinFeedRes.status, 503, `${label}: awin/feed 503`);

  const kupDayRes = await callWorker('https://api.panperyskop.app/admin/seed/kupbilecik/day', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer adm-secret', 'Content-Type': 'application/json' },
    body: JSON.stringify({ day: '2026-12-15', events: [] }),
  });
  assert.equal(kupDayRes.status, 503, `${label}: kupbilecik/day 503`);

  const delUserRes = await callWorker('https://api.panperyskop.app/users/me/delete', env, {
    method: 'POST',
    headers: { Authorization: 'Bearer sess-tok-1' },
  });
  assert.equal(delUserRes.status, 200, `${label}: users/me/delete 200`);
  assert.deepEqual(await delUserRes.json(), { ok: true });

  sqlite.close();
}

test('R2-disabled paths degrade cleanly with MEDIA undefined and throwing R2 (10042)', async () => {
  await assertR2DisabledMode('undefined', undefined);
  await assertR2DisabledMode('throwing', throwingR2());
});

test('GET /travel/catalogue returns 304 for unquoted, quoted, and weak If-None-Match', async () => {
  const first = await travelRoutes.request('http://test/catalogue');
  assert.equal(first.status, 200);
  const etag = first.headers.get('ETag') ?? '';
  const raw = etag.replace(/^"|"$/g, '');
  assert.ok(raw.length > 10);

  const unquoted = await travelRoutes.request('http://test/catalogue', { headers: { 'If-None-Match': raw } });
  assert.equal(unquoted.status, 304);

  const quoted = await travelRoutes.request('http://test/catalogue', { headers: { 'If-None-Match': `"${raw}"` } });
  assert.equal(quoted.status, 304);

  const weak = await travelRoutes.request('http://test/catalogue', { headers: { 'If-None-Match': `W/"${raw}"` } });
  assert.equal(weak.status, 304);

  const mismatch = await travelRoutes.request('http://test/catalogue', { headers: { 'If-None-Match': '"wrong"' } });
  assert.equal(mismatch.status, 200);
});

test('GET /travel/cities falls back to static routes with scheduleConfirmed=false on cold empty route_days', async () => {
  clearCitiesCache();
  const { sqlite, env } = createFixture(undefined);
  sqlite
    .prepare(
      `INSERT INTO travel_cities (id, name, name_pl, country, country_code, lat, lng, band_rank, cost_usd, population, airports, image_url, image_large_url, nearby, next, similar, facts, updated_at)
       VALUES ('rome-italy', 'Rome', 'Rzym', 'Italy', 'IT', 41.9, 12.5, 2, 1500, 2800000, '["FCO","CIA"]', 'https://x/1.jpg', 'https://x/2.jpg', '[]', '[]', '[]', '{}', 1)`,
    )
    .run();

  const res = await callWorker('https://api.panperyskop.app/travel/cities?day=2026-12-15&origins=WAW', env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { cities: Array<{ id: string; reachable: boolean; scheduleConfirmed: boolean }> };
  const rome = body.cities.find((c) => c.id === 'rome-italy');
  assert.equal(rome?.reachable, true);
  assert.equal(rome?.scheduleConfirmed, false);

  clearCitiesCache();
  sqlite.close();
});

async function verifyWorkerUnknownTownPending(day: string): Promise<void> {
  const { sqlite, env } = createFixture(undefined);
  try {
    sqlite
      .prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u-seed', 'panperyskop-seed', 't', 'user', 1)")
      .run();
    sqlite
      .prepare("INSERT INTO seed_batches (id, day, run_type, status, created_at, updated_at) VALUES ('b1', ?, 'cron', 'ingesting', 1, 1)")
      .run(day);
    sqlite
      .prepare("INSERT INTO seed_units (id, day, batch_id, provider, slice, kind, executor, status, created_at, updated_at) VALUES ('un1', ?, 'b1', 'ebilet', 'all', 'day', 'vps', 'done', 1, 1)")
      .run(day);
    await writeRawRows(
      env.DB,
      {
        day,
        batchId: 'b1',
        unitId: 'un1',
        provider: ProviderId.EBILET,
        candidates: [
          {
            source: ProviderId.EBILET,
            externalId: 'ebilet-zakopane-1',
            title: 'Koncert w Zakopanem',
            startMs: warsawMidnightMs(day) + 20 * 3_600_000,
            lat: null,
            lng: null,
            city: 'Zakopane',
            venue: 'Nieznany Klub',
            link: 'https://ebilet.pl/zakopane-1',
            mediaUrl: 'https://cdn.example/zakopane1.jpg',
            thumbUrl: null,
          },
        ],
      },
      50,
    );
    sqlite.prepare("UPDATE seed_raw SET status = 'winner' WHERE external_id = 'ebilet-zakopane-1'").run();
    const row = sqlite.prepare("SELECT * FROM seed_raw WHERE external_id = 'ebilet-zakopane-1'").get() as unknown as RawWinnerRow;
    const provider: SeedProvider = {
      id: ProviderId.EBILET,
      transport: 'fetch',
      scopes: ['all'],
      fetchCandidates: async () => [],
      fetchScope: async () => [],
      fetchBytes: async () => new Uint8Array(),
    };
    const ingestRes = await ingestWinnerRow(env, provider, 'u-seed', day, row, []);
    assert.equal(ingestRes.pendingGeo, true);
    const saved = sqlite.prepare('SELECT lat, lng, status FROM posts WHERE external_id = ?').get('ebilet-zakopane-1') as {
      lat: number;
      lng: number;
      status: string;
    };
    assert.equal(saved.lat, 0);
    assert.equal(saved.lng, 0);
    assert.equal(saved.status, 'pending');
  } finally {
    sqlite.close();
  }
}

async function verifyLocalUnknownTownPending(day: string): Promise<void> {
  const handle = openLocalDb(':memory:');
  try {
    const venueSession = new VenueSession(handle.d1);
    await writeRawRows(
      handle.d1,
      {
        day,
        batchId: 'b-local',
        unitId: 'u-local',
        provider: ProviderId.EBILET,
        candidates: [
          {
            source: ProviderId.EBILET,
            externalId: 'ebilet-zakopane-2',
            title: 'Spektakl w Zakopanem',
            startMs: warsawMidnightMs(day) + 19 * 3_600_000,
            lat: null,
            lng: null,
            city: 'Zakopane',
            venue: 'Nieznany Dom',
            link: 'https://ebilet.pl/zakopane-2',
            mediaUrl: 'https://cdn.example/zakopane2.jpg',
            thumbUrl: null,
          },
        ],
      },
      50,
      venueSession,
    );
    const localRes = await reconcileDayAndPreparePushes(handle, {}, day, 'b-local', [], venueSession);
    assert.equal(localRes.pushes.length, 1);
    assert.equal(localRes.pushes[0].post.lat, 0);
    assert.equal(localRes.pushes[0].post.lng, 0);
    assert.equal(localRes.pushes[0].post.status, 'pending');
  } finally {
    handle.close();
  }
}

test('unknown town outside CITIES sets geoPending=true instead of auto-approving at (0,0)', async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('[]', { status: 200 })) as typeof fetch;
  configureNominatimPace(0);
  try {
    const day = todayWarsaw();
    await verifyWorkerUnknownTownPending(day);
    await verifyLocalUnknownTownPending(day);
  } finally {
    configureNominatimPace(15_000);
    globalThis.fetch = origFetch;
  }
});

test('adminAuth/unitAuth require Bearer prefix and authenticated GET /admin/ redirects to /admin', async () => {
  const { sqlite, env } = createFixture(undefined);

  const rawSecretRes = await adminRoutes.request(
    'http://test/seed/cadence',
    { headers: { Authorization: 'adm-secret' } },
    env,
  );
  assert.equal(rawSecretRes.status, 403);

  const bearerRes = await adminRoutes.request(
    'http://test/seed/cadence',
    { headers: { Authorization: 'Bearer adm-secret' } },
    env,
  );
  assert.equal(bearerRes.status, 200);

  const rawUnitRes = await adminRoutes.request(
    'http://test/seed/units/status?day=2026-12-15',
    { headers: { Authorization: 'vps-secret' } },
    env,
  );
  assert.equal(rawUnitRes.status, 403);

  const bearerUnitRes = await adminRoutes.request(
    'http://test/seed/units/status?day=2026-12-15',
    { headers: { Authorization: 'Bearer vps-secret' } },
    env,
  );
  assert.equal(bearerUnitRes.status, 200);

  const unauthedSlash = await callWorker('https://api.panperyskop.app/admin/', env);
  assert.equal(unauthedSlash.status, 302);
  assert.equal(unauthedSlash.headers.get('Location'), '/admin/login');

  const cookie = await createSession(env);
  const authedSlash = await callWorker('https://api.panperyskop.app/admin/', env, {
    headers: { Cookie: `${COOKIE_NAME}=${cookie}` },
  });
  assert.equal(authedSlash.status, 302);
  assert.equal(authedSlash.headers.get('Location'), '/admin');

  sqlite.close();
});
