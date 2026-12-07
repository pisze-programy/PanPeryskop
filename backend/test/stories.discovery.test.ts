import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';
import { postsRoutes } from '../src/api/posts';
import { clearStoriesCache, storiesRoutes, storyJson } from '../src/api/stories';
import { BY_IDS_MAX, BY_IDS_MAX_ID_LEN, SEARCH_INDEX_ISOLATE_TTL_MS } from '../src/api/storiesDiscovery';
import { vpsAdminRoutes, VPS_POSTS_SIGNALS_MAX } from '../src/api/vpsAdmin';
import { geoTileId } from '../src/core/models';
import { addDaysWarsaw, warsawMidnightMs } from '../src/seed/core/dates';
import { SIGNAL_FESTIVAL, SIGNAL_POPULAR, SIGNAL_PROMOTED, SIGNAL_TOUR } from '../src/seed/core/signals';

const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');
const BASE_DAY = '2026-12-06';
const BASE_NOW_MS = Date.parse('2026-12-06T12:00:00+01:00');
const HOUR_MS = 3_600_000;
const DAY_MS = 86_400_000;

interface RecordedCall {
  kind: 'single' | 'batch';
  sqls: string[];
  binds: unknown[][];
}

interface SqliteFixture {
  sqlite: DatabaseSync;
  db: D1Database;
  env: Env;
  calls: RecordedCall[];
  resetCalls: () => void;
}

interface SeedPostOpts {
  id: string;
  externalId?: string | null;
  lat?: number;
  lng?: number;
  description?: string;
  status?: string;
  category?: string;
  eventDate?: string | null;
  createdAt?: number;
  showtimes?: string | null;
  tags?: string | null;
  isSoldOut?: number;
  rankScore?: number;
  signalFlags?: number;
  sourcesCount?: number;
  firstSeenAt?: number | null;
  meta?: string | null;
  externalThumbUrl?: string | null;
  externalMediaUrl?: string | null;
  thumbKey?: string | null;
  mediaKey?: string | null;
  linkUrl?: string | null;
}

function applyAllMigrations(sqlite: DatabaseSync): void {
  const files = readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  for (const file of files) {
    sqlite.exec(readFileSync(join(MIGRATIONS_DIR, file), 'utf8'));
  }
}

function toSqlValue(value: unknown): SQLInputValue {
  if (value === undefined || value === null) return null;
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint') return value;
  return String(value);
}

function isWriteStatement(sql: string): boolean {
  return /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(sql);
}

function executePrepared(
  sqlite: DatabaseSync,
  sql: string,
  args: unknown[],
): { results: Record<string, unknown>[]; meta: { changes: number; rows_written: number } } {
  const bound = args.map(toSqlValue);
  const stmt = sqlite.prepare(sql);
  if (isWriteStatement(sql)) {
    const info = stmt.run(...bound);
    const changes = Number(info.changes ?? 0);
    return { results: [], meta: { changes, rows_written: changes } };
  }
  const rows = stmt.all(...bound) as Record<string, unknown>[];
  return { results: rows, meta: { changes: 0, rows_written: 0 } };
}

function createSqliteFixture(): SqliteFixture {
  const sqlite = new DatabaseSync(':memory:');
  applyAllMigrations(sqlite);
  sqlite
    .prepare(
      "INSERT INTO users (id, device_id, session_token, role, created_at, username) VALUES ('u-seed', 'panperyskop-seed', 'tok-seed', 'user', 1, 'seed')",
    )
    .run();

  const calls: RecordedCall[] = [];
  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        sql,
        getArgs: () => args,
        bind(...next: unknown[]) {
          args = next;
          return stmt;
        },
        async all() {
          calls.push({ kind: 'single', sqls: [sql], binds: [args] });
          return executePrepared(sqlite, sql, args);
        },
        async first() {
          calls.push({ kind: 'single', sqls: [sql], binds: [args] });
          return executePrepared(sqlite, sql, args).results[0] ?? null;
        },
        async run() {
          calls.push({ kind: 'single', sqls: [sql], binds: [args] });
          return executePrepared(sqlite, sql, args);
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ sql: string; getArgs: () => unknown[] }>) {
      calls.push({
        kind: 'batch',
        sqls: stmts.map((s) => s.sql),
        binds: stmts.map((s) => s.getArgs()),
      });
      return stmts.map((s) => executePrepared(sqlite, s.sql, s.getArgs()));
    },
  } as unknown as D1Database;

  const env = {
    DB: db,
    SEED_VPS_TOKEN: 'vps-secret',
    ADMIN_SECRET: 'admin-secret',
  } as unknown as Env;

  return {
    sqlite,
    db,
    env,
    calls,
    resetCalls: () => {
      calls.length = 0;
    },
  };
}

function insertPost(sqlite: DatabaseSync, opts: SeedPostOpts): void {
  const lat = opts.lat ?? 52.23;
  const lng = opts.lng ?? 20.98;
  const eventDate = opts.eventDate === undefined ? addDaysWarsaw(BASE_DAY, 2) : opts.eventDate;
  const createdAt = opts.createdAt ?? (eventDate ? warsawMidnightMs(eventDate) + 6 * HOUR_MS : BASE_NOW_MS);
  sqlite
    .prepare(
      `INSERT INTO posts (
         id, user_id, type, lat, lng, description, status, media_key, thumb_key,
         external_media_url, external_thumb_url, created_at, is_sponsored, category,
         link_url, external_id, is_sold_out, event_date, showtimes, tags, meta,
         geo_tile, rank_score, signal_flags, sources_count, first_seen_at
       ) VALUES (?, 'u-seed', 'photo', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    )
    .run(
      opts.id,
      lat,
      lng,
      opts.description ?? `Event ${opts.id}: 20:00, Klub ${opts.id}, Warszawa`,
      opts.status ?? 'approved',
      opts.mediaKey ?? null,
      opts.thumbKey ?? null,
      opts.externalMediaUrl ?? null,
      opts.externalThumbUrl ?? null,
      createdAt,
      opts.category ?? 'events',
      opts.linkUrl ?? `https://example.pl/${opts.id}`,
      opts.externalId === undefined ? `going-${opts.id}` : opts.externalId,
      opts.isSoldOut ?? 0,
      eventDate,
      opts.showtimes === undefined ? '["20:00"]' : opts.showtimes,
      opts.tags === undefined ? '["muzyka"]' : opts.tags,
      opts.meta ?? null,
      geoTileId(lat, lng),
      opts.rankScore ?? 0,
      opts.signalFlags ?? 0,
      opts.sourcesCount ?? 1,
      opts.firstSeenAt === undefined ? null : opts.firstSeenAt,
    );
}

function authHeaders(token: string): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    'Content-Type': 'application/json',
  };
}

async function withMockedNow<T>(nowMs: number, fn: () => Promise<T>): Promise<T> {
  const orig = Date.now;
  Date.now = () => nowMs;
  try {
    return await fn();
  } finally {
    Date.now = orig;
  }
}

interface MockEdgeCacheHandle {
  matchedRequests: Request[];
  putRequests: Request[];
  restore: () => void;
}

function installMockEdgeCache(): MockEdgeCacheHandle {
  const store = new Map<string, Response>();
  const matchedRequests: Request[] = [];
  const putRequests: Request[] = [];
  const target = globalThis as unknown as { caches?: { default?: Cache } };
  const prev = target.caches;
  target.caches = {
    default: {
      async match(req: RequestInfo | URL) {
        const request = req instanceof Request ? req : new Request(req);
        matchedRequests.push(request);
        const found = store.get(request.url);
        return found ? found.clone() : undefined;
      },
      async put(req: RequestInfo | URL, res: Response) {
        const request = req instanceof Request ? req : new Request(req);
        putRequests.push(request);
        store.set(request.url, res.clone());
      },
    } as unknown as Cache,
  };
  return {
    matchedRequests,
    putRequests,
    restore: () => {
      if (prev === undefined) {
        delete target.caches;
        return;
      }
      target.caches = prev;
    },
  };
}

function plainRow(value: unknown): Record<string, unknown> {
  return { ...(value as Record<string, unknown>) };
}

function queryPlanDetails(sqlite: DatabaseSync, sql: string, binds: unknown[]): string[] {
  const rows = sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...binds.map(toSqlValue)) as Array<{ detail: string }>;
  return rows.map((r) => r.detail);
}

function vdbeOpcodes(sqlite: DatabaseSync, sql: string, binds: unknown[]): string[] {
  const rows = sqlite.prepare(`EXPLAIN ${sql}`).all(...binds.map(toSqlValue)) as Array<{ opcode: string }>;
  return rows.map((r) => r.opcode);
}

test('POST /admin/seed/posts/signals enforces auth, 80-item cap, validation, idempotency, first_seen_at preservation, and 0 index writes', async () => {
  clearStoriesCache();
  const fx = createSqliteFixture();
  insertPost(fx.sqlite, { id: 'p-ext', externalId: 'going-1', rankScore: 0, signalFlags: 0, sourcesCount: 1, firstSeenAt: null });
  insertPost(fx.sqlite, { id: 'p-id', externalId: 'ebilet-2', rankScore: 10, signalFlags: 1, sourcesCount: 1, firstSeenAt: 1_700_000_000_000 });

  const unauth = await vpsAdminRoutes.request(
    '/seed/posts/signals',
    { method: 'POST', body: JSON.stringify({ items: [{ externalId: 'going-1', rankScore: 20, signalFlags: 1, sourcesCount: 1 }] }) },
    fx.env,
  );
  assert.equal(unauth.status, 403);

  const empty = await vpsAdminRoutes.request(
    '/seed/posts/signals',
    { method: 'POST', headers: authHeaders('vps-secret'), body: JSON.stringify({ items: [] }) },
    fx.env,
  );
  assert.equal(empty.status, 400);

  const overCapItems = Array.from({ length: VPS_POSTS_SIGNALS_MAX + 1 }, (_, i) => ({
    externalId: `going-${i}`,
    rankScore: 10,
    signalFlags: 0,
    sourcesCount: 1,
  }));
  const overCap = await vpsAdminRoutes.request(
    '/seed/posts/signals',
    { method: 'POST', headers: authHeaders('vps-secret'), body: JSON.stringify({ items: overCapItems }) },
    fx.env,
  );
  assert.equal(overCap.status, 400);

  const badPayloads = [
    { rankScore: 10, signalFlags: 0, sourcesCount: 1 },
    { externalId: 'going-1', rankScore: 101, signalFlags: 0, sourcesCount: 1 },
    { externalId: 'going-1', rankScore: -1, signalFlags: 0, sourcesCount: 1 },
    { externalId: 'going-1', rankScore: 10, signalFlags: 1.5, sourcesCount: 1 },
    { externalId: 'going-1', rankScore: 10, signalFlags: -1, sourcesCount: 1 },
    { externalId: 'going-1', rankScore: 10, signalFlags: 0, sourcesCount: 0 },
    { externalId: 'going-1', rankScore: 10, signalFlags: 0, sourcesCount: 1, firstSeenAt: 0 },
  ];
  for (const item of badPayloads) {
    const res = await vpsAdminRoutes.request(
      '/seed/posts/signals',
      { method: 'POST', headers: authHeaders('vps-secret'), body: JSON.stringify({ items: [item] }) },
      fx.env,
    );
    assert.equal(res.status, 400);
  }

  fx.resetCalls();
  const firstRes = await vpsAdminRoutes.request(
    '/seed/posts/signals',
    {
      method: 'POST',
      headers: authHeaders('vps-secret'),
      body: JSON.stringify({
        items: [
          { externalId: 'going-1', rankScore: 42.5, signalFlags: SIGNAL_PROMOTED | SIGNAL_POPULAR, sourcesCount: 2, firstSeenAt: 1_750_000_000_000 },
          { id: 'p-id', rankScore: 55, signalFlags: SIGNAL_TOUR, sourcesCount: 3, firstSeenAt: 1_790_000_000_000 },
        ],
      }),
    },
    fx.env,
  );
  assert.equal(firstRes.status, 200);
  assert.deepEqual(await firstRes.json(), { ok: true, updated: 2, unchanged: 0, rowsWritten: 2 });
  assert.equal(fx.calls.length, 1);
  assert.equal(fx.calls[0].kind, 'batch');

  for (let i = 0; i < fx.calls[0].sqls.length; i++) {
    const ops = vdbeOpcodes(fx.sqlite, fx.calls[0].sqls[i], fx.calls[0].binds[i]);
    assert.equal(ops.includes('IdxDelete'), false, 'signal UPDATE must emit 0 IdxDelete opcodes');
    assert.equal(ops.includes('IdxInsert'), false, 'signal UPDATE must emit 0 IdxInsert opcodes');
  }

  const rowExt = plainRow(
    fx.sqlite.prepare('SELECT rank_score, signal_flags, sources_count, first_seen_at FROM posts WHERE id = ?').get('p-ext'),
  );
  assert.deepEqual(rowExt, {
    rank_score: 42.5,
    signal_flags: SIGNAL_PROMOTED | SIGNAL_POPULAR,
    sources_count: 2,
    first_seen_at: 1_750_000_000_000,
  });

  const rowId = plainRow(
    fx.sqlite.prepare('SELECT rank_score, signal_flags, sources_count, first_seen_at FROM posts WHERE id = ?').get('p-id'),
  );
  assert.deepEqual(rowId, {
    rank_score: 55,
    signal_flags: SIGNAL_TOUR,
    sources_count: 3,
    first_seen_at: 1_700_000_000_000,
  });

  await withMockedNow(BASE_NOW_MS, async () => {
    const warm = await storiesRoutes.request('/search-index?city=warszawa', {}, fx.env);
    assert.equal(warm.status, 200);
    fx.resetCalls();

    const repeatRes = await vpsAdminRoutes.request(
      '/seed/posts/signals',
      {
        method: 'POST',
        headers: authHeaders('admin-secret'),
        body: JSON.stringify({
          items: [
            { externalId: 'going-1', rankScore: 42.5, signalFlags: SIGNAL_PROMOTED | SIGNAL_POPULAR, sourcesCount: 2, firstSeenAt: 1_800_000_000_000 },
            { id: 'p-id', rankScore: 55, signalFlags: SIGNAL_TOUR, sourcesCount: 3, firstSeenAt: null },
          ],
        }),
      },
      fx.env,
    );
    assert.equal(repeatRes.status, 200);
    assert.deepEqual(await repeatRes.json(), { ok: true, updated: 0, unchanged: 2, rowsWritten: 0 });

    const stillCached = await storiesRoutes.request('/search-index?city=warszawa', {}, fx.env);
    assert.equal(stillCached.status, 200);
    assert.equal(fx.calls.length, 1, 'unchanged signals batch must not clear stories cache');

    const changeRes = await vpsAdminRoutes.request(
      '/seed/posts/signals',
      {
        method: 'POST',
        headers: authHeaders('vps-secret'),
        body: JSON.stringify({
          items: [{ id: 'p-id', rankScore: 60, signalFlags: SIGNAL_TOUR, sourcesCount: 3, firstSeenAt: null }],
        }),
      },
      fx.env,
    );
    assert.equal(changeRes.status, 200);
    assert.deepEqual(await changeRes.json(), { ok: true, updated: 1, unchanged: 0, rowsWritten: 1 });

    fx.resetCalls();
    const afterInvalidation = await storiesRoutes.request('/search-index?city=warszawa', {}, fx.env);
    assert.equal(afterInvalidation.status, 200);
    assert.equal(fx.calls.length, 1, 'changed signals batch must clear stories cache');
  });
  clearStoriesCache();
});

test('POST /admin/seed/posts/upsert persists signal fields on INSERT and preserves earliest first_seen_at on UPDATE', async () => {
  clearStoriesCache();
  const fx = createSqliteFixture();
  const eventMs = warsawMidnightMs(addDaysWarsaw(BASE_DAY, 3)) + 6 * HOUR_MS;

  await withMockedNow(BASE_NOW_MS, async () => {
    const res1 = await vpsAdminRoutes.request(
      '/seed/posts/upsert',
      {
        method: 'POST',
        headers: authHeaders('vps-secret'),
        body: JSON.stringify({
          posts: [
            {
              externalId: 'going-new-1',
              lat: 52.23,
              lng: 21.01,
              description: 'Nowy Koncert: 20:00, Stodoła, Warszawa',
              createdAt: eventMs,
              linkUrl: 'https://goingapp.pl/1',
              rankScore: 35,
              signalFlags: SIGNAL_PROMOTED,
              sourcesCount: 2,
            },
            {
              externalId: 'kupbilecik-new-2',
              lat: 52.23,
              lng: 21.01,
              description: 'Trasa: 19:00, Torwar, Warszawa',
              createdAt: eventMs,
              linkUrl: 'https://kupbilecik.pl/2',
              rankScore: 22.5,
              signalFlags: SIGNAL_TOUR,
              sourcesCount: 1,
              firstSeenAt: 1_710_000_000_000,
            },
          ],
        }),
      },
      fx.env,
    );
    assert.equal(res1.status, 200);

    const p1 = plainRow(
      fx.sqlite.prepare('SELECT rank_score, signal_flags, sources_count, first_seen_at FROM posts WHERE external_id = ?').get('going-new-1'),
    );
    assert.deepEqual(p1, { rank_score: 35, signal_flags: SIGNAL_PROMOTED, sources_count: 2, first_seen_at: BASE_NOW_MS });

    const p2 = plainRow(
      fx.sqlite.prepare('SELECT rank_score, signal_flags, sources_count, first_seen_at FROM posts WHERE external_id = ?').get('kupbilecik-new-2'),
    );
    assert.deepEqual(p2, { rank_score: 22.5, signal_flags: SIGNAL_TOUR, sources_count: 1, first_seen_at: 1_710_000_000_000 });
  });

  await withMockedNow(BASE_NOW_MS + 5 * DAY_MS, async () => {
    const res2 = await vpsAdminRoutes.request(
      '/seed/posts/upsert',
      {
        method: 'POST',
        headers: authHeaders('vps-secret'),
        body: JSON.stringify({
          posts: [
            {
              externalId: 'going-new-1',
              lat: 52.23,
              lng: 21.01,
              description: 'Nowy Koncert: 20:00, Stodoła, Warszawa',
              createdAt: eventMs,
              linkUrl: 'https://goingapp.pl/1',
              firstSeenAt: BASE_NOW_MS + 5 * DAY_MS,
            },
            {
              externalId: 'kupbilecik-new-2',
              lat: 52.23,
              lng: 21.01,
              description: 'Trasa: 19:00, Torwar, Warszawa',
              createdAt: eventMs,
              linkUrl: 'https://kupbilecik.pl/2',
              rankScore: 0,
              signalFlags: 0,
              sourcesCount: 1,
              firstSeenAt: BASE_NOW_MS + 5 * DAY_MS,
            },
          ],
        }),
      },
      fx.env,
    );
    assert.equal(res2.status, 200);

    const p1 = plainRow(
      fx.sqlite.prepare('SELECT rank_score, signal_flags, sources_count, first_seen_at FROM posts WHERE external_id = ?').get('going-new-1'),
    );
    assert.deepEqual(p1, { rank_score: 35, signal_flags: SIGNAL_PROMOTED, sources_count: 2, first_seen_at: BASE_NOW_MS });

    const p2 = plainRow(
      fx.sqlite.prepare('SELECT rank_score, signal_flags, sources_count, first_seen_at FROM posts WHERE external_id = ?').get('kupbilecik-new-2'),
    );
    assert.deepEqual(p2, { rank_score: 0, signal_flags: 0, sources_count: 1, first_seen_at: 1_710_000_000_000 });
  });
  clearStoriesCache();
});

test('GET /stories/highlights avoids Warszawa 21.0 meridian clipping, filters sold-out/cinema/expired, enforces diversity and newest fallback', async () => {
  clearStoriesCache();
  const fx = createSqliteFixture();

  const westTileDay = addDaysWarsaw(BASE_DAY, 1);
  fx.sqlite.exec('BEGIN');
  for (let i = 0; i < 850; i++) {
    insertPost(fx.sqlite, {
      id: `west-pad-${String(i).padStart(4, '0')}`,
      lng: 20.95,
      eventDate: westTileDay,
      description: `Spacer ${i}: 18:00, Park ${i}, Warszawa`,
      rankScore: 0,
      firstSeenAt: null,
    });
  }
  fx.sqlite.exec('COMMIT');

  insertPost(fx.sqlite, {
    id: 'east-narodowy',
    lng: 21.0457,
    eventDate: addDaysWarsaw(BASE_DAY, 110),
    description: 'Dawid Podsiadło: 20:00, PGE Narodowy, Warszawa',
    rankScore: 95,
    signalFlags: SIGNAL_PROMOTED | SIGNAL_POPULAR,
    sourcesCount: 3,
    firstSeenAt: BASE_NOW_MS - 2 * HOUR_MS,
  });
  insertPost(fx.sqlite, {
    id: 'dup-title-polish',
    lng: 21.05,
    eventDate: addDaysWarsaw(BASE_DAY, 111),
    description: 'Dawid Podsiadlo: 21:00, Torwar, Warszawa',
    rankScore: 90,
    signalFlags: SIGNAL_PROMOTED,
    sourcesCount: 2,
  });
  insertPost(fx.sqlite, {
    id: 'standup-a',
    lng: 21.05,
    eventDate: addDaysWarsaw(BASE_DAY, 5),
    description: 'Stand-up: Adam Van Bendler: 19:00, Klub Stodoła, Warszawa',
    rankScore: 80,
  });
  insertPost(fx.sqlite, {
    id: 'standup-b',
    lng: 21.05,
    eventDate: addDaysWarsaw(BASE_DAY, 6),
    description: 'Stand-up: Piotr Bałtroczyk: 19:00, Klub Stodoła, Warszawa',
    rankScore: 75,
  });
  insertPost(fx.sqlite, {
    id: 'venue-third-capped',
    lng: 21.05,
    eventDate: addDaysWarsaw(BASE_DAY, 7),
    description: 'Trzeci Koncert w Stodole: 20:00, Klub Stodoła, Warszawa',
    rankScore: 70,
  });
  insertPost(fx.sqlite, {
    id: 'sold-out',
    lng: 21.05,
    description: 'Wyprzedany Hit: 20:00, Arena, Warszawa',
    isSoldOut: 1,
    rankScore: 99,
  });
  insertPost(fx.sqlite, {
    id: 'cinema-source',
    externalId: 'multikino-55',
    lng: 21.05,
    description: 'Premiera Kina: 19:00, Złote Tarasy, Warszawa',
    tags: '["inne"]',
    rankScore: 98,
  });
  insertPost(fx.sqlite, {
    id: 'cinema-tag',
    externalId: 'going-film-1',
    lng: 21.05,
    description: 'Pokaz Filmowy: 19:00, Kino Muranów, Warszawa',
    tags: '["filmy"]',
    rankScore: 97,
  });
  insertPost(fx.sqlite, {
    id: 'expired-today',
    lng: 21.05,
    eventDate: BASE_DAY,
    showtimes: '["09:00"]',
    description: 'Poranny Koncert: 09:00, Filharmonia, Warszawa',
    rankScore: 96,
  });

  insertPost(fx.sqlite, {
    id: 'new-72h-1',
    lng: 21.05,
    description: 'Świeży Jazz: 20:00, Jassmine, Warszawa',
    firstSeenAt: BASE_NOW_MS - 3 * HOUR_MS,
  });
  insertPost(fx.sqlite, {
    id: 'new-72h-2',
    lng: 21.05,
    description: 'Świeży Teatr: 19:00, Teatr Studio, Warszawa',
    firstSeenAt: BASE_NOW_MS - 20 * HOUR_MS,
  });
  insertPost(fx.sqlite, {
    id: 'new-10d-fallback',
    lng: 21.05,
    description: 'Tydzień Temu Dodane: 20:00, Niebo, Warszawa',
    firstSeenAt: BASE_NOW_MS - 10 * DAY_MS,
  });
  insertPost(fx.sqlite, {
    id: 'old-20d-excluded',
    lng: 21.05,
    description: 'Stare Wydarzenie: 20:00, Hydrozagadka, Warszawa',
    firstSeenAt: BASE_NOW_MS - 20 * DAY_MS,
  });
  insertPost(fx.sqlite, {
    id: 'future-skew-excluded',
    lng: 21.05,
    description: 'Przyszła Data: 20:00, Progresja, Warszawa',
    firstSeenAt: BASE_NOW_MS + 2 * DAY_MS,
  });
  insertPost(fx.sqlite, {
    id: 'null-first-seen',
    lng: 21.05,
    description: 'Legacy Null: 20:00, Palladium, Warszawa',
    firstSeenAt: null,
  });

  const missingCity = await storiesRoutes.request('/highlights', {}, fx.env);
  assert.equal(missingCity.status, 400);
  const badCity = await storiesRoutes.request('/highlights?city=atlantis', {}, fx.env);
  assert.equal(badCity.status, 400);

  await withMockedNow(BASE_NOW_MS, async () => {
    fx.resetCalls();
    const res = await storiesRoutes.request('/highlights?city=warszawa&limit=10&days=366', {}, fx.env);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('Cache-Control'), 'public, max-age=1800, stale-while-revalidate=3600');
    assert.equal(res.headers.get('Vary'), null);
    assert.ok(res.headers.get('ETag')?.startsWith('W/"'));

    const tileBatch = fx.calls[0];
    assert.equal(tileBatch.kind, 'batch');
    assert.equal(tileBatch.sqls.length, 2);
    for (let i = 0; i < tileBatch.sqls.length; i++) {
      const plan = queryPlanDetails(fx.sqlite, tileBatch.sqls[i], tileBatch.binds[i]);
      assert.ok(plan.some((line) => line.includes('idx_posts_approved_events_tile_day')), plan.join(' | '));
      assert.equal(plan.some((line) => line.includes('TEMP B-TREE')), false, plan.join(' | '));
    }

    const body = (await res.json()) as {
      city: string;
      featured: Array<{ id: string; badges: string[] }>;
      newest: Array<{ id: string; first_seen_at: number | null }>;
      generatedAt: number;
    };
    assert.equal(body.city, 'warszawa');
    assert.equal(body.generatedAt, BASE_NOW_MS);
    assert.deepEqual(
      body.featured.map((s) => s.id),
      ['standup-a', 'standup-b', 'east-narodowy'],
    );
    assert.deepEqual(body.featured[2].badges, ['popular']);
    assert.deepEqual(
      body.newest.map((s) => s.id),
      ['new-10d-fallback', 'new-72h-1', 'new-72h-2'],
    );
    assert.equal(body.newest.every((s) => s.first_seen_at !== null), true);
    assert.equal(body.newest.some((s) => s.id === 'east-narodowy'), false);

    fx.resetCalls();
    const includeCinemaRes = await storiesRoutes.request('/highlights?city=warszawa&includeCinema=1', {}, fx.env);
    assert.equal(includeCinemaRes.status, 200);
    assert.equal(fx.calls.length, 0);
    const incBody = (await includeCinemaRes.json()) as { featured: Array<{ id: string }> };
    assert.equal(incBody.featured.some((s) => s.id === 'cinema-source'), false);
    assert.equal(incBody.featured.some((s) => s.id === 'cinema-tag'), false);

    const clampedRes = await storiesRoutes.request('/highlights?city=warszawa&limit=99&days=10', {}, fx.env);
    assert.equal(clampedRes.status, 200);
    assert.equal(fx.calls.length, 0);
    const clampedBody = (await clampedRes.json()) as { featured: Array<{ id: string }> };
    assert.equal(clampedBody.featured.some((s) => s.id === 'east-narodowy'), true);
  });

  const edge = installMockEdgeCache();
  try {
    clearStoriesCache();
    await withMockedNow(BASE_NOW_MS, async () => {
      fx.resetCalls();
      const first = await storiesRoutes.request(
        'https://api.panperyskop.app/highlights?city=warszawa',
        { headers: { Authorization: 'Bearer tok-a' } },
        fx.env,
      );
      assert.equal(first.status, 200);
      const etag = first.headers.get('ETag')!;
      assert.equal(edge.putRequests.length, 1);
      assert.equal(edge.putRequests[0].url, `https://api.panperyskop.app/stories/highlights?city=warszawa&day=${BASE_DAY}`);
      assert.equal(edge.putRequests[0].headers.get('Authorization'), null);

      fx.resetCalls();
      clearStoriesCache();
      const edge304 = await storiesRoutes.request(
        'https://api.panperyskop.app/highlights?city=warszawa&limit=3&days=7&includeCinema=1',
        { headers: { Authorization: 'Bearer tok-b', 'If-None-Match': etag } },
        fx.env,
      );
      assert.equal(edge304.status, 304);
      assert.equal(fx.calls.length, 0);
    });
  } finally {
    edge.restore();
  }
  clearStoriesCache();
});

test('GET /stories/search-index returns compact JSON, survives malformed JSON fields, uses covering index with 0 temp B-trees, and honors ETag + caches.default without Authorization', async () => {
  clearStoriesCache();
  const fx = createSqliteFixture();
  const edge = installMockEdgeCache();

  try {
    insertPost(fx.sqlite, {
      id: 'near-ok',
      externalId: 'kupbilecik-42',
      lng: 20.98,
      eventDate: addDaysWarsaw(BASE_DAY, 2),
      description: 'Adam Van Bendler: 19:00, Stodoła, Warszawa',
      showtimes: '["19:00","21:30"]',
      tags: '["komedia"]',
      externalThumbUrl: '',
      externalMediaUrl: 'https://img.kupbilecik.pl/poster.jpg',
      rankScore: 82.5,
      signalFlags: SIGNAL_TOUR,
      sourcesCount: 2,
      firstSeenAt: 1_796_400_123_999,
      meta: '{"venue":"Klub Stodoła","lineup":["Adam"]}',
    });
    insertPost(fx.sqlite, {
      id: 'far-malformed',
      externalId: 'ra-99',
      lng: 21.05,
      eventDate: addDaysWarsaw(BASE_DAY, 120),
      description: 'Klubowa Noc: 23:00, Smolna, Warszawa',
      showtimes: '{not-valid-json',
      tags: '123',
      meta: '[bad',
      thumbKey: 'thumbs/ra-99.jpg',
      mediaKey: 'media/ra-99.jpg',
      isSoldOut: 1,
      firstSeenAt: null,
    });
    insertPost(fx.sqlite, {
      id: 'media-key-fallback',
      externalId: 'manual',
      lng: 21.05,
      eventDate: addDaysWarsaw(BASE_DAY, 10),
      description: 'Bez Miniatury: 18:00, Bar Studio, Warszawa',
      mediaKey: 'media/manual.jpg',
      meta: '{"venue":{"nested":1}}',
    });
    insertPost(fx.sqlite, {
      id: 'food-skip',
      category: 'food',
      eventDate: null,
      lng: 21.05,
    });
    insertPost(fx.sqlite, {
      id: 'rejected-skip',
      status: 'rejected',
      lng: 21.05,
      eventDate: addDaysWarsaw(BASE_DAY, 2),
    });
    insertPost(fx.sqlite, {
      id: 'past-skip',
      lng: 21.05,
      eventDate: addDaysWarsaw(BASE_DAY, -1),
    });
    insertPost(fx.sqlite, {
      id: 'too-far-skip',
      lng: 21.05,
      eventDate: addDaysWarsaw(BASE_DAY, 367),
    });

    const bad = await storiesRoutes.request('/search-index?city=nope', {}, fx.env);
    assert.equal(bad.status, 400);

    await withMockedNow(BASE_NOW_MS, async () => {
      fx.resetCalls();
      const res1 = await storiesRoutes.request(
        'https://api.panperyskop.app/search-index?city=warszawa',
        { headers: { Authorization: 'Bearer secret-user-token' } },
        fx.env,
      );
      assert.equal(res1.status, 200);
      assert.equal(res1.headers.get('Cache-Control'), 'public, max-age=7200, stale-while-revalidate=14400');
      assert.equal(res1.headers.get('Vary'), null);
      const etag = res1.headers.get('ETag');
      assert.ok(etag && etag.startsWith('W/"warszawa-2026-12-06-3-'));

      assert.equal(fx.calls.length, 1);
      assert.equal(fx.calls[0].kind, 'batch');
      assert.equal(fx.calls[0].sqls.length, 4);
      for (let i = 0; i < fx.calls[0].sqls.length; i++) {
        const plan = queryPlanDetails(fx.sqlite, fx.calls[0].sqls[i], fx.calls[0].binds[i]);
        assert.ok(plan.some((line) => line.includes('idx_posts_approved_events_tile_day')), plan.join(' | '));
        assert.equal(plan.some((line) => line.includes('TEMP B-TREE')), false, plan.join(' | '));
      }

      assert.equal(edge.putRequests.length, 1);
      assert.equal(edge.putRequests[0].url, 'https://api.panperyskop.app/stories/search-index?city=warszawa');
      assert.equal(edge.putRequests[0].headers.get('Authorization'), null);

      const body = (await res1.json()) as {
        city: string;
        v: number;
        generatedAt: number;
        count: number;
        items: Array<Record<string, unknown>>;
      };
      assert.equal(body.city, 'warszawa');
      assert.equal(body.v, 1);
      assert.equal(body.generatedAt, BASE_NOW_MS);
      assert.equal(body.count, 3);

      const byId = new Map(body.items.map((item) => [String(item.id), item]));
      assert.deepEqual(byId.get('near-ok'), {
        id: 'near-ok',
        ds: 'Adam Van Bendler: 19:00, Stodoła, Warszawa',
        d: addDaysWarsaw(BASE_DAY, 2),
        tm: ['19:00', '21:30'],
        tg: ['komedia'],
        s: 'kupbilecik',
        th: 'https://img.kupbilecik.pl/poster.jpg',
        so: 0,
        rk: 82.5,
        fl: SIGNAL_TOUR,
        sc: 2,
        fs: 1_796_400_123,
        lu: 'Klub Stodoła',
        ar: 'Adam',
      });
      assert.deepEqual(byId.get('far-malformed'), {
        id: 'far-malformed',
        ds: 'Klubowa Noc: 23:00, Smolna, Warszawa',
        d: addDaysWarsaw(BASE_DAY, 120),
        tm: [],
        tg: [],
        s: 'ra',
        th: '/media/thumbs/ra-99.jpg',
        so: 1,
        rk: 0,
        fl: 0,
        sc: 1,
        fs: null,
        lu: null,
        ar: null,
      });
      assert.equal(byId.get('media-key-fallback')?.th, '/media/media/manual.jpg');
      assert.equal(byId.get('media-key-fallback')?.s, 'manual');
      assert.equal(byId.get('media-key-fallback')?.lu, null);
      assert.equal(byId.get('media-key-fallback')?.ar, null);

      fx.resetCalls();
      const notModified = await storiesRoutes.request(
        'https://api.panperyskop.app/search-index?city=warszawa',
        { headers: { 'If-None-Match': etag } },
        fx.env,
      );
      assert.equal(notModified.status, 304);
      assert.equal(notModified.headers.get('Cache-Control'), 'public, max-age=7200, stale-while-revalidate=14400');
      assert.equal(fx.calls.length, 0);

      clearStoriesCache();
      const edgeHitRes = await storiesRoutes.request(
        'https://api.panperyskop.app/search-index?city=warszawa',
        { headers: { Authorization: 'Bearer another-user' } },
        fx.env,
      );
      assert.equal(edgeHitRes.status, 200);
      assert.equal(edgeHitRes.headers.get('Cache-Control'), 'public, max-age=7200, stale-while-revalidate=14400');
      assert.equal(fx.calls.length, 0, 'edge cache must serve cold isolate without hitting D1');
      assert.equal(edge.matchedRequests.every((r) => r.headers.get('Authorization') === null), true);
    });

    await withMockedNow(BASE_NOW_MS + SEARCH_INDEX_ISOLATE_TTL_MS - 60_000, async () => {
      fx.resetCalls();
      const warmRes = await storiesRoutes.request(
        'https://api.panperyskop.app/search-index?city=warszawa',
        {},
        fx.env,
      );
      assert.equal(warmRes.status, 200);
      assert.equal(fx.calls.length, 0);
    });
  } finally {
    edge.restore();
    clearStoriesCache();
  }
});

test('GET /stories/by-ids hydrates unique approved rows, filters >64-char ids, rejects >30, and uses canonical edge cache', async () => {
  const fx = createSqliteFixture();
  const edge = installMockEdgeCache();
  try {
    await withMockedNow(BASE_NOW_MS, async () => {
      const exactLenId = 'b'.repeat(BY_IDS_MAX_ID_LEN);
      const overLenId = 'x'.repeat(BY_IDS_MAX_ID_LEN + 1);
      insertPost(fx.sqlite, { id: 'a1', rankScore: 40, signalFlags: SIGNAL_FESTIVAL, sourcesCount: 1 });
      insertPost(fx.sqlite, { id: 'a2', rankScore: 0, firstSeenAt: BASE_NOW_MS - HOUR_MS });
      insertPost(fx.sqlite, { id: exactLenId, rankScore: 0 });
      insertPost(fx.sqlite, { id: 'rej', status: 'rejected' });
      insertPost(fx.sqlite, { id: 'old-live', category: 'live', eventDate: null, createdAt: BASE_NOW_MS - 2 * DAY_MS });

      fx.resetCalls();
      const emptyRes = await storiesRoutes.request('/by-ids?ids= , ', {}, fx.env);
      assert.equal(emptyRes.status, 200);
      assert.equal(emptyRes.headers.get('Cache-Control'), 'public, max-age=300');
      assert.deepEqual(await emptyRes.json(), { stories: [] });
      assert.equal(fx.calls.length, 0);

      const onlyLongRes = await storiesRoutes.request(`/by-ids?ids=${overLenId}`, {}, fx.env);
      assert.equal(onlyLongRes.status, 200);
      assert.deepEqual(await onlyLongRes.json(), { stories: [] });
      assert.equal(fx.calls.length, 0);

      const tooMany = Array.from({ length: BY_IDS_MAX + 1 }, (_, i) => `id-${i}`).join(',');
      const overRes = await storiesRoutes.request(`/by-ids?ids=${tooMany}`, {}, fx.env);
      assert.equal(overRes.status, 400);

      const okRes = await storiesRoutes.request(
        `https://api.panperyskop.app/by-ids?ids=a2, a1, a2, ${overLenId}, ${exactLenId}, rej, old-live, missing`,
        { headers: { Authorization: 'Bearer secret-token' } },
        fx.env,
      );
      assert.equal(okRes.status, 200);
      assert.equal(okRes.headers.get('Cache-Control'), 'public, max-age=300');
      const body = (await okRes.json()) as { stories: Array<{ id: string; badges: string[] }> };
      assert.deepEqual(body.stories.map((s) => s.id), ['a2', 'a1', exactLenId]);
      assert.deepEqual(body.stories[0].badges, ['new']);
      assert.deepEqual(body.stories[1].badges, ['featured']);

      assert.equal(edge.putRequests.length, 1);
      assert.equal(
        edge.putRequests[0].url,
        `https://api.panperyskop.app/stories/by-ids?ids=a1,a2,${exactLenId},missing,old-live,rej`,
      );
      assert.equal(edge.putRequests[0].headers.get('Authorization'), null);

      fx.resetCalls();
      const reorderedRes = await storiesRoutes.request(
        `https://api.panperyskop.app/by-ids?ids=${exactLenId},a1,a2,missing,old-live,rej`,
        { headers: { Authorization: 'Bearer another-token' } },
        fx.env,
      );
      assert.equal(reorderedRes.status, 200);
      assert.equal(reorderedRes.headers.get('Cache-Control'), 'public, max-age=300');
      assert.equal(fx.calls.length, 0);
      const reorderedBody = (await reorderedRes.json()) as { stories: Array<{ id: string }> };
      assert.deepEqual(reorderedBody.stories.map((s) => s.id), [exactLenId, 'a1', 'a2']);
      assert.equal(edge.matchedRequests.every((r) => r.headers.get('Authorization') === null), true);
    });
  } finally {
    edge.restore();
  }
});

test('GET /posts/:id sets Cache-Control: public, max-age=300 for public event and food posts', async () => {
  const fx = createSqliteFixture();
  await withMockedNow(BASE_NOW_MS, async () => {
    insertPost(fx.sqlite, { id: 'ev-1', category: 'events', createdAt: BASE_NOW_MS + DAY_MS, rankScore: 50 });
    insertPost(fx.sqlite, { id: 'food-1', category: 'food', eventDate: null, createdAt: 1 });
    insertPost(fx.sqlite, { id: 'live-1', category: 'live', eventDate: null, createdAt: BASE_NOW_MS - HOUR_MS });

    const evRes = await postsRoutes.request('/ev-1', {}, fx.env);
    assert.equal(evRes.status, 200);
    assert.equal(evRes.headers.get('Cache-Control'), 'public, max-age=300');

    const foodRes = await postsRoutes.request('/food-1', {}, fx.env);
    assert.equal(foodRes.status, 200);
    assert.equal(foodRes.headers.get('Cache-Control'), 'public, max-age=300');

    const liveRes = await postsRoutes.request('/live-1', {}, fx.env);
    assert.equal(liveRes.status, 200);
    assert.equal(liveRes.headers.get('Cache-Control'), null);

    const missingRes = await postsRoutes.request('/missing', {}, fx.env);
    assert.equal(missingRes.status, 404);
    assert.equal(missingRes.headers.get('Cache-Control'), null);
  });
});

test('storyJson keeps backward-compatible defaults when signal columns are absent and maps badges', async () => {
  const ctx = { env: {} as Env, req: { url: 'https://api.panperyskop.app/stories' } };
  const legacyRow = {
    id: 'legacy-1',
    user_id: 'u1',
    type: 'photo',
    lat: 52.2,
    lng: 21.0,
    description: 'Koncert: 20:00, Klub',
    status: 'approved',
    media_key: null,
    thumb_key: null,
    duration_ms: null,
    created_at: BASE_NOW_MS,
    likes_count: 0,
    views_count: 0,
    shares_count: 0,
    dislikes_count: 0,
    grid_cell_id: null,
    is_sponsored: 1,
    category: 'events',
    link_url: null,
    external_id: 'going-100',
    rejection_reason: null,
    is_sold_out: 0,
    event_date: BASE_DAY,
    price_pln: null,
    meta: null,
    author_name: 'seed',
    author_avatar_key: null,
  };

  await withMockedNow(BASE_NOW_MS, async () => {
    const legacy = storyJson(legacyRow, ctx);
    assert.equal(legacy.rank_score, 0);
    assert.equal(legacy.signal_flags, 0);
    assert.equal(legacy.sources_count, 1);
    assert.equal(legacy.first_seen_at, null);
    assert.deepEqual(legacy.badges, []);

    const popular = storyJson({ ...legacyRow, rank_score: 77.5, signal_flags: SIGNAL_PROMOTED, sources_count: 2, first_seen_at: BASE_NOW_MS - HOUR_MS }, ctx);
    assert.equal(popular.rank_score, 77.5);
    assert.equal(popular.signal_flags, SIGNAL_PROMOTED);
    assert.equal(popular.sources_count, 2);
    assert.equal(popular.first_seen_at, BASE_NOW_MS - HOUR_MS);
    assert.deepEqual(popular.badges, ['popular']);

    const soldOut = storyJson({ ...legacyRow, is_sold_out: 1, rank_score: 99, sources_count: 3 }, ctx);
    assert.deepEqual(soldOut.badges, []);

    const cinema = storyJson({ ...legacyRow, external_id: 'helios-1', rank_score: 99, sources_count: 3 }, ctx);
    assert.deepEqual(cinema.badges, []);
  });
});

test('GET /stories/highlights selects top ranked cards first then sorts featured and newest chronologically', async () => {
  clearStoriesCache();
  const fx = createSqliteFixture();

  insertPost(fx.sqlite, {
    id: 'feat-far-top',
    eventDate: addDaysWarsaw(BASE_DAY, 90),
    showtimes: '["18:00"]',
    description: 'Son Lux: 18:00, Tama, Warszawa',
    rankScore: 95,
  });
  insertPost(fx.sqlite, {
    id: 'feat-mid',
    eventDate: addDaysWarsaw(BASE_DAY, 60),
    showtimes: '["20:00"]',
    description: 'YONAKA: 20:00, Niebo, Warszawa',
    rankScore: 80,
  });
  insertPost(fx.sqlite, {
    id: 'feat-today-late',
    eventDate: BASE_DAY,
    showtimes: '["09:00","21:00"]',
    description: 'Wieczorny Jazz: 09:00, Jassmine, Warszawa',
    rankScore: 70,
  });
  insertPost(fx.sqlite, {
    id: 'feat-today-early',
    eventDate: BASE_DAY,
    showtimes: '["19:00"]',
    description: 'Tarja Turunen: 19:00, Stodoła, Warszawa',
    rankScore: 60,
  });
  insertPost(fx.sqlite, {
    id: 'feat-today-unknown',
    eventDate: BASE_DAY,
    showtimes: '["00:00"]',
    description: 'Całodniowe Targi: 00:00, Expo, Warszawa',
    rankScore: 55,
  });
  for (let i = 1; i <= 5; i++) {
    insertPost(fx.sqlite, {
      id: `feat-fill-${i}`,
      eventDate: addDaysWarsaw(BASE_DAY, 20 + i),
      showtimes: '["20:00"]',
      description: `Koncert Fill ${i}: 20:00, Sala ${i}, Warszawa`,
      rankScore: 50 - i,
    });
  }
  insertPost(fx.sqlite, {
    id: 'feat-near-low-excluded',
    eventDate: addDaysWarsaw(BASE_DAY, 1),
    showtimes: '["17:00"]',
    description: 'Niski Ranking: 17:00, Bar Studio, Warszawa',
    rankScore: 10,
  });

  insertPost(fx.sqlite, {
    id: 'new-b',
    eventDate: addDaysWarsaw(BASE_DAY, 4),
    showtimes: '["19:00"]',
    description: 'Nowe B: 19:00, Klub B, Warszawa',
    firstSeenAt: BASE_NOW_MS - 1 * HOUR_MS,
  });
  insertPost(fx.sqlite, {
    id: 'new-a',
    eventDate: addDaysWarsaw(BASE_DAY, 4),
    showtimes: '["19:00"]',
    description: 'Nowe A: 19:00, Klub A, Warszawa',
    firstSeenAt: BASE_NOW_MS - 2 * HOUR_MS,
  });
  insertPost(fx.sqlite, {
    id: 'new-sooner',
    eventDate: addDaysWarsaw(BASE_DAY, 3),
    showtimes: '["20:00"]',
    description: 'Nowe Wcześniej: 20:00, Klub C, Warszawa',
    firstSeenAt: BASE_NOW_MS - 5 * HOUR_MS,
  });
  insertPost(fx.sqlite, {
    id: 'new-later-day',
    eventDate: addDaysWarsaw(BASE_DAY, 12),
    showtimes: '["16:00"]',
    description: 'Nowe Później: 16:00, Klub D, Warszawa',
    firstSeenAt: BASE_NOW_MS - 30 * 60_000,
  });

  await withMockedNow(BASE_NOW_MS, async () => {
    const res = await storiesRoutes.request('/highlights?city=warszawa', {}, fx.env);
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      featured: Array<{ id: string }>;
      newest: Array<{ id: string }>;
    };
    assert.deepEqual(
      body.featured.map((s) => s.id),
      [
        'feat-today-early',
        'feat-today-late',
        'feat-today-unknown',
        'feat-fill-1',
        'feat-fill-2',
        'feat-fill-3',
        'feat-fill-4',
        'feat-fill-5',
        'feat-mid',
        'feat-far-top',
      ],
    );
    assert.deepEqual(
      body.newest.map((s) => s.id),
      ['new-sooner', 'new-a', 'new-b', 'new-later-day'],
    );
  });
  clearStoriesCache();
});

test('GET /stories/search-index exposes ar from meta.artist with fallback to meta.lineup[0]', async () => {
  clearStoriesCache();
  const fx = createSqliteFixture();
  insertPost(fx.sqlite, {
    id: 'ar-artist',
    meta: '{"artist":"Urszula","lineup":["Support"]}',
  });
  insertPost(fx.sqlite, {
    id: 'ar-blank-artist',
    meta: '{"artist":"   ","lineup":["Headliner"]}',
  });
  insertPost(fx.sqlite, {
    id: 'ar-non-text',
    meta: '{"artist":123,"lineup":[456]}',
  });

  await withMockedNow(BASE_NOW_MS, async () => {
    const res = await storiesRoutes.request('/search-index?city=warszawa', {}, fx.env);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { items: Array<{ id: string; ar: string | null }> };
    const byId = new Map(body.items.map((item) => [item.id, item.ar]));
    assert.equal(byId.get('ar-artist'), 'Urszula');
    assert.equal(byId.get('ar-blank-artist'), 'Headliner');
    assert.equal(byId.get('ar-non-text'), null);
  });
  clearStoriesCache();
});
