import { CONFIG } from '../src/config/index';
// Integration tests for the stories API and the VPS candidate mapper against the
// real schema (all migrations applied to an in-memory SQLite via node:sqlite).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { storiesRoutes } from '../src/api/stories';
import { parseStoriesLimit } from '../src/api/stories';
import { todayWarsaw, addDaysWarsaw, warsawMidnightMs } from '../src/seed/core/dates';
import { entryFor } from '../src/seed/executors/vps/runtime';

// ---------- D1 adapter over node:sqlite ----------
function d1(sqlite: DatabaseSync): D1Database {
  const bound = (ps: ReturnType<DatabaseSync['prepare']>, sql: string, args: unknown[]) => {
    const clean = args.map((a) => (a === undefined ? null : a)) as never[];
    const isSelect = /^\s*(SELECT|PRAGMA|EXPLAIN)/i.test(sql);
    return {
      _isSelect: isSelect,
      run: async () => {
        const r = ps.run(...clean);
        return { success: true, meta: { changes: Number(r.changes), last_row_id: Number(r.lastInsertRowid) }, results: [] };
      },
      first: async () => {
        const row = ps.get(...clean) as Record<string, unknown> | undefined;
        return row ? { ...row } : null;
      },
      all: async () => {
        const rows = ps.all(...clean) as Record<string, unknown>[];
        return { success: true, results: rows.map((r) => ({ ...r })) };
      },
    };
  };
  const prepare = (sql: string) => {
    const ps = sqlite.prepare(sql);
    return {
      bind: (...args: unknown[]) => bound(ps, sql, args),
      run: () => bound(ps, sql, []).run(),
      first: () => bound(ps, sql, []).first(),
      all: () => bound(ps, sql, []).all(),
    };
  };
  return {
    prepare,
    batch: async (stmts: D1PreparedStatement[]) => {
      const results: unknown[] = [];
      sqlite.exec('BEGIN');
      try {
        for (const s of stmts) {
          const item = s as unknown as { _isSelect?: boolean; all: () => Promise<unknown>; run: () => Promise<unknown> };
          results.push(item._isSelect ? await item.all() : await item.run());
        }
        sqlite.exec('COMMIT');
      } catch (e) {
        sqlite.exec('ROLLBACK');
        throw e;
      }
      return results;
    },
    exec: async (sql: string) => { sqlite.exec(sql); },
  } as unknown as D1Database;
}

function applyMigrations(sqlite: DatabaseSync) {
  const dir = join(import.meta.dirname, '..', 'migrations');
  for (const f of readdirSync(dir).sort()) {
    if (f.endsWith('.sql')) sqlite.exec(readFileSync(join(dir, f), 'utf8'));
  }
}

test('integration: /stories?day= browses that day even outside the live TTL window', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const env = { DB: d1(sqlite), MEDIA: { put: async () => {}, get: async () => null, delete: async () => {} } } as unknown as Env;

  sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','seed','t','user',0)").run();
  const ins = sqlite.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date)
     VALUES (?, 'u1', 'photo', ?, ?, ?, 'approved', ?, ?, ?)`
  );
  // Date-relative (the TTL window is 24h from created_at, so hardcoded days break
  // the live-window assertions depending on when the suite runs).
  const today = todayWarsaw();
  const futureDay = addDaysWarsaw(today, 2);
  const now = Date.now();
  // p_today — event today, created now (always inside the live window — the 06:00
  // anchor would be in the FUTURE when the suite runs before 06:00 Warsaw).
  ins.run('p_today', 52.2, 21.0, 'dzis', now, 'events', today);
  // p_future — event in +2 days, created_at 06:00 Warsaw that day (OUTSIDE the
  // live window because created_at > now).
  ins.run('p_future', 52.3, 21.1, 'jutro', Date.parse(`${futureDay}T04:00:00Z`), 'events', futureDay);

  const bbox = 'sw_lat=52.0&sw_lng=20.9&ne_lat=52.5&ne_lng=21.3';

  // Without day → the live window only (today's event; the future day is hidden).
  const resWindow = await storiesRoutes.request(`/?${bbox}`, {}, env);
  assert.equal(resWindow.status, 200);
  const windowBody = (await resWindow.json()) as { stories: { id: string }[] };
  assert.deepEqual(windowBody.stories.map((s) => s.id).sort(), ['p_today']);

  // day=<futureDay> → only that day's event, despite being outside the TTL window.
  const resDay = await storiesRoutes.request(`/?${bbox}&day=${futureDay}`, {}, env);
  assert.equal(resDay.status, 200);
  const dayBody = (await resDay.json()) as { stories: { id: string }[] };
  assert.deepEqual(dayBody.stories.map((s) => s.id), ['p_future']);

  // Invalid day format → 400.
  const resBad = await storiesRoutes.request(`/?${bbox}&day=17-08-2026`, {}, env);
  assert.equal(resBad.status, 400);

  // limit is respected and clamped.
  const resL1 = await storiesRoutes.request(`/?${bbox}&day=${futureDay}&limit=1`, {}, env);
  assert.equal(((await resL1.json()) as { stories: { id: string }[] }).stories.length, 1);
});

test('integration: /stories/tag-counts returns per-tag + total for a city+day', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const env = { DB: d1(sqlite), MEDIA: { put: async () => {}, get: async () => null, delete: async () => {} } } as unknown as Env;

  sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','seed','t','user',0)").run();
  const ins = sqlite.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date, tags)
     VALUES (?, 'u1', 'photo', ?, ?, ?, 'approved', ?, 'events', ?, ?)`
  );
  const today = todayWarsaw();
  const now = Date.now();
  // In Warszawa bbox (±0.2 ~ 52.03–52.43 / 20.81–21.21).
  ins.run('a', 52.23, 21.02, 'a', now, today, '["koncert","sport"]');
  ins.run('b', 52.20, 21.00, 'b', now, today, '["koncert"]');
  ins.run('c', 52.25, 21.05, 'c', now, today, null); // untagged → total only
  // Outside the city bbox — must NOT count.
  ins.run('d', 55.0, 21.0, 'd', now, today, '["koncert"]');
  // Wrong day — must NOT count.
  ins.run('e', 52.23, 21.02, 'e', now, addDaysWarsaw(today, 1), '["koncert"]');

  const res = await storiesRoutes.request('/tag-counts?city=warszawa&day=' + today, {}, env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { total: number; counts: { tag: string; count: number }[] };
  assert.equal(body.total, 3); // a + b + c
  const byTag = Object.fromEntries(body.counts.map((x) => [x.tag, x.count]));
  assert.deepEqual(byTag, { koncert: 2, sport: 1 });

  // Unknown city → 404; missing day → 400.
  assert.equal((await storiesRoutes.request('/tag-counts?city=nope&day=' + today, {}, env)).status, 404);
  assert.equal((await storiesRoutes.request('/tag-counts?city=warszawa', {}, env)).status, 400);
});

test('integration: /stories applies the +1h liveness rule to events and showtimes', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const env = { DB: d1(sqlite), MEDIA: { put: async () => {}, get: async () => null, delete: async () => {} } } as unknown as Env;

  sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','seed','t','user',0)").run();
  const ins = sqlite.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date, showtimes, showtime_booking)
     VALUES (?, 'u1', 'photo', ?, ?, ?, 'approved', ?, 'events', ?, ?, ?)`
  );

  const today = todayWarsaw();
  const now = Date.now();
  const dayStart = warsawMidnightMs(today);
  const warsawHhmm = (ms: number) => new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Warsaw', hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(ms));
  // Times relative to now — the test mirrors the rule (oracle) so it stays correct
  // regardless of the hour the suite runs (including Warsaw midnight rollover).
  const tPast = warsawHhmm(now - 2 * CONFIG.time.hourMs);   // 2h ago → over the grace
  const tGrace = warsawHhmm(now - 30 * 60_000);    // 30min ago → still within grace
  const tFuture = warsawHhmm(now + 2 * CONFIG.time.hourMs); // upcoming → kept
  const hhmmMs = (t: string) => (Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))) * 60_000;
  const isLive = (t: string) => t === '00:00' || dayStart + hhmmMs(t) + CONFIG.time.hourMs > now;

  const bbox = 'sw_lat=52.0&sw_lng=20.9&ne_lat=52.5&ne_lng=21.3';

  // Single showtime 2h in the past → the whole post must be dropped.
  ins.run('gone', 52.2, 21.0, 'gone', now, today, JSON.stringify([tPast]), null);
  // Single showtime within the 1h grace → kept.
  ins.run('grace', 52.2, 21.0, 'grace', now, today, JSON.stringify([tGrace]), null);
  // Multi-showtime: past trimmed, future kept; booking must follow the kept times.
  ins.run('multi', 52.2, 21.0, 'multi', now, today,
    JSON.stringify([tPast, tFuture]),
    JSON.stringify([
      { time: tPast, kind: 'link', params: { url: 'https://a' } },
      { time: tFuture, kind: 'link', params: { url: 'https://b' } },
    ]));
  // Unknown time ("00:00") → all-day event, never filtered.
  ins.run('allday', 52.2, 21.0, 'allday', now, today, JSON.stringify(['00:00']), null);
  // No showtimes → liveness unknown → kept.
  ins.run('notime', 52.2, 21.0, 'notime', now, today, null, null);

  const res = await storiesRoutes.request(`/?${bbox}&day=${today}`, {}, env);
  assert.equal(res.status, 200);
  const body = (await res.json()) as { stories: any[] };

  const expected = ['allday', 'grace', 'multi', 'notime'].filter((id) => {
    const times = { allday: ['00:00'], grace: [tGrace], multi: [tPast, tFuture], notime: null }[id];
    return !times || times.some(isLive);
  }).sort();
  assert.deepEqual(body.stories.map((s) => s.id).sort(), expected);
  assert.ok(!body.stories.some((s) => s.id === 'gone'));

  // Multi: only the future showtime survives and the booking is trimmed with it.
  const multi = body.stories.find((s) => s.id === 'multi');
  if (multi) {
    assert.deepEqual(multi.showtimes, [tFuture]);
    assert.deepEqual(multi.showtime_booking.map((b: any) => b.time), [tFuture]);
  }
  // Grace: single showtime intact.
  const grace = body.stories.find((s) => s.id === 'grace');
  if (grace) assert.deepEqual(grace.showtimes, [tGrace]);
});

test('integration: parseStoriesLimit defaults to 50, caps at 1000, clamps to >=1', () => {
  assert.equal(parseStoriesLimit(undefined), 50);
  assert.equal(parseStoriesLimit('0'), 1);
  assert.equal(parseStoriesLimit('42'), 42);
  assert.equal(parseStoriesLimit('5000'), 1000);
  assert.equal(parseStoriesLimit('abc'), 50);
});

test('vps entryFor: single startMs becomes a showtimes array (luma/meetup/going)', () => {
  const startMs = new Date('2026-06-15T11:00:00+02:00').getTime();
  const cand = {
    source: 'luma' as const, externalId: 'luma-x', title: 'Spacer', startMs,
    lat: 52.4, lng: 16.9, city: 'Poznań', venue: 'Park', address: '', link: '',
    // No `times` — single-time providers must still get a structured showtime.
  };
  const entry = entryFor(cand as any, 'media.jpg');
  assert.deepEqual(entry.showtimes, ['11:00']);

  // Cinema-style: the multi-showtime array wins as-is.
  const cinema = entryFor({ ...cand, externalId: 'cinemacity-x', times: ['10:10', '20:20'] } as any, 'm.jpg');
  assert.deepEqual(cinema.showtimes, ['10:10', '20:20']);
});

function seedPostsForDay(
  insPost: ReturnType<DatabaseSync['prepare']>,
  dayOffset: number,
  day: string,
  createdAt: number,
): void {
  for (let i = 0; i < 12; i++) {
    insPost.run(
      `bg_${dayOffset}_${i}`,
      `u${i % 30}`,
      52.1 + (i % 4) * 0.08,
      20.95 + (i % 5) * 0.06,
      'Bg',
      createdAt - i * 1000,
      'events',
      day,
      '["muzyka"]',
    );
  }
}

function seedPopulatedPosts(sqlite: DatabaseSync, today: string, now: number): void {
  const insUser = sqlite.prepare(
    "INSERT INTO users (id, device_id, session_token, role, created_at) VALUES (?, ?, 't', 'user', 0)",
  );
  for (let u = 0; u < 30; u++) {
    insUser.run(`u${u}`, `dev_${u}`);
  }

  const insPost = sqlite.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date, tags)
     VALUES (?, ?, 'photo', ?, ?, ?, 'approved', ?, ?, ?, ?)`,
  );
  for (let dayOffset = 2; dayOffset <= 30; dayOffset++) {
    const day = addDaysWarsaw(today, -dayOffset);
    const createdAt = now - dayOffset * CONFIG.time.dayMs;
    seedPostsForDay(insPost, dayOffset, day, createdAt);
  }
  const foodCreatedAt = now - 20 * CONFIG.time.dayMs;
  for (let i = 0; i < 20; i++) {
    insPost.run(`bg_food_${i}`, `u${i % 30}`, 50.0 + (i % 4) * 0.2, 17.0 + (i % 5) * 0.2, 'Food', foodCreatedAt, 'food', null, '["restauracje"]');
  }
  insPost.run('evt1', 'u0', 52.23, 21.02, 'Koncert', now, 'events', today, '["muzyka"]');
  insPost.run('food1', 'u0', 52.22, 21.01, 'Restauracja', foodCreatedAt, 'food', null, '["restauracje"]');
  insPost.run('old1', 'u0', 52.23, 21.02, 'Stary', now - 40 * CONFIG.time.dayMs, 'events', addDaysWarsaw(today, -40), '["muzyka"]');
}

function seedCleanupRows(sqlite: DatabaseSync, today: string, now: number): void {
  const insView = sqlite.prepare('INSERT INTO views (user_id, post_id, created_at) VALUES (?, ?, ?)');
  const insLike = sqlite.prepare('INSERT INTO likes (user_id, post_id, created_at) VALUES (?, ?, ?)');
  const insDislike = sqlite.prepare('INSERT INTO dislikes (user_id, post_id, created_at) VALUES (?, ?, ?)');
  for (let i = 0; i < 20; i++) {
    const postId = `bg_${i + 2}_0`;
    const ts = now - (i + 1) * CONFIG.time.dayMs;
    insView.run(`u${i}`, postId, ts);
    insLike.run(`u${i}`, postId, ts);
    insDislike.run(`u${i}`, postId, ts);
  }
  const insBatch = sqlite.prepare(
    `INSERT INTO seed_batches (id, day, run_type, status, providers_total, providers_done, scopes_total, scopes_done, created_at, updated_at)
     VALUES (?, ?, 'cron', 'created', 1, 0, 1, 0, ?, ?)`,
  );
  const insUnit = sqlite.prepare(
    `INSERT INTO seed_units (id, day, batch_id, provider, slice, executor, kind, generation, status, attempts, rows_written, created_at, updated_at)
     VALUES (?, ?, ?, 'going', ?, 'vps', 'window', 1, 'done', 1, 0, ?, ?)`,
  );
  const insRecon = sqlite.prepare(
    `INSERT INTO reconciliation_failures (id, day, batch_id, provider, external_id, title, reason, snapshot, created_at)
     VALUES (?, ?, ?, 'going', ?, 'T', 'ambiguous', '{}', ?)`,
  );
  for (let i = 0; i < 200; i++) {
    const ts = now - (i + 1) * CONFIG.time.hourMs * 4;
    const day = addDaysWarsaw(today, -Math.floor(i / 6));
    insBatch.run(`b_${i}`, day, ts, ts);
    insUnit.run(`su_${i}`, day, `b_${i}`, `slice_${i}`, ts, ts);
    insRecon.run(`rf_${i}`, day, `b_${i}`, `going-${i}`, ts);
  }
}

function queryPlan(sqlite: DatabaseSync, sql: string, ...args: (string | number)[]): string {
  return (sqlite.prepare(`EXPLAIN QUERY PLAN ${sql}`).all(...args) as { detail: string }[])
    .map((r) => r.detail)
    .join('\n');
}

test('integration: stories queries use expected indexes after ANALYZE and include food without duplicates', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  sqlite.exec('PRAGMA foreign_keys = ON');
  const env = { DB: d1(sqlite), MEDIA: { put: async () => {}, get: async () => null, delete: async () => {} } } as unknown as Env;

  const today = todayWarsaw();
  const now = Date.now();
  seedPopulatedPosts(sqlite, today, now);
  sqlite.exec('ANALYZE');

  const dayPlan = queryPlan(
    sqlite,
    `SELECT p.* FROM posts p JOIN users u ON p.user_id = u.id
     WHERE p.status = 'approved' AND p.event_date = ? AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ?`,
    today, 52.0, 52.5, 20.9, 21.3,
  );
  assert.ok(dayPlan.includes('idx_posts_event_date'), `expected idx_posts_event_date, got:\n${dayPlan}`);
  assert.ok(!dayPlan.includes('idx_posts_status'), `unexpected idx_posts_status:\n${dayPlan}`);
  assert.ok(!dayPlan.includes('SCAN p'), `unexpected SCAN p:\n${dayPlan}`);

  const foodPlan = queryPlan(
    sqlite,
    `SELECT p.* FROM posts p JOIN users u ON p.user_id = u.id
     WHERE p.status = 'approved' AND p.category = 'food' AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ?`,
    52.0, 52.5, 20.9, 21.3,
  );
  assert.ok(foodPlan.includes('idx_posts_approved_food_geo'), `expected idx_posts_approved_food_geo, got:\n${foodPlan}`);
  assert.ok(!foodPlan.includes('idx_posts_status'), `unexpected idx_posts_status:\n${foodPlan}`);
  assert.ok(!foodPlan.includes('SCAN p'), `unexpected SCAN p:\n${foodPlan}`);

  const livePlan = queryPlan(
    sqlite,
    `SELECT p.* FROM posts p JOIN users u ON p.user_id = u.id
     WHERE p.status = 'approved' AND p.created_at >= ? AND p.created_at <= ? AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ? AND p.category != 'food'`,
    now - 86_400_000, now, 52.0, 52.5, 20.9, 21.3,
  );
  assert.ok(livePlan.includes('idx_posts_created'), `expected idx_posts_created, got:\n${livePlan}`);
  assert.ok(!livePlan.includes('idx_posts_status'), `unexpected idx_posts_status:\n${livePlan}`);
  assert.ok(!livePlan.includes('SCAN p'), `unexpected SCAN p:\n${livePlan}`);

  const bbox = 'sw_lat=52.0&sw_lng=20.9&ne_lat=52.5&ne_lng=21.3';
  const resDay = await storiesRoutes.request(`/?${bbox}&day=${today}`, {}, env);
  assert.equal(resDay.status, 200);
  const dayBody = (await resDay.json()) as { stories: { id: string }[] };
  assert.deepEqual(dayBody.stories.map((s) => s.id).sort(), ['evt1', 'food1']);

  const resLive = await storiesRoutes.request(`/?${bbox}`, {}, env);
  assert.equal(resLive.status, 200);
  const liveBody = (await resLive.json()) as { stories: { id: string }[] };
  assert.deepEqual(liveBody.stories.map((s) => s.id).sort(), ['evt1', 'food1']);
});

test('integration: cleanup queries use FK and retention indexes with zero child-table scans', async () => {
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  sqlite.exec('PRAGMA foreign_keys = ON');

  const today = todayWarsaw();
  const now = Date.now();
  seedPopulatedPosts(sqlite, today, now);
  seedCleanupRows(sqlite, today, now);
  sqlite.exec('ANALYZE');

  const viewsPlan = queryPlan(sqlite, 'DELETE FROM views WHERE post_id IN (?, ?)', 'old1', 'evt1');
  assert.ok(viewsPlan.includes('idx_views_post'), `expected idx_views_post, got:\n${viewsPlan}`);
  assert.ok(!viewsPlan.includes('SCAN views'), `unexpected SCAN views:\n${viewsPlan}`);

  const likesPlan = queryPlan(sqlite, 'DELETE FROM likes WHERE post_id IN (?, ?)', 'old1', 'evt1');
  assert.ok(likesPlan.includes('idx_likes_post'), `expected idx_likes_post, got:\n${likesPlan}`);
  assert.ok(!likesPlan.includes('SCAN likes'), `unexpected SCAN likes:\n${likesPlan}`);

  const dislikesPlan = queryPlan(sqlite, 'DELETE FROM dislikes WHERE post_id IN (?, ?)', 'old1', 'evt1');
  assert.ok(dislikesPlan.includes('idx_dislikes_post'), `expected idx_dislikes_post, got:\n${dislikesPlan}`);
  assert.ok(!dislikesPlan.includes('SCAN dislikes'), `unexpected SCAN dislikes:\n${dislikesPlan}`);

  const postsPlan = queryPlan(sqlite, 'DELETE FROM posts WHERE id IN (?, ?)', 'old1', 'evt1');
  assert.ok(postsPlan.includes('idx_views_post'), `expected idx_views_post on posts delete, got:\n${postsPlan}`);
  assert.ok(postsPlan.includes('idx_likes_post'), `expected idx_likes_post on posts delete, got:\n${postsPlan}`);
  assert.ok(postsPlan.includes('idx_dislikes_post'), `expected idx_dislikes_post on posts delete, got:\n${postsPlan}`);
  assert.ok(!postsPlan.includes('SCAN views'), `unexpected SCAN views:\n${postsPlan}`);
  assert.ok(!postsPlan.includes('SCAN likes'), `unexpected SCAN likes:\n${postsPlan}`);
  assert.ok(!postsPlan.includes('SCAN dislikes'), `unexpected SCAN dislikes:\n${postsPlan}`);

  const cutoff = now - 15 * CONFIG.time.dayMs;
  const reconPlan = queryPlan(
    sqlite,
    'DELETE FROM reconciliation_failures WHERE id IN (SELECT id FROM reconciliation_failures WHERE created_at < ? LIMIT ?)',
    cutoff,
    100,
  );
  assert.ok(reconPlan.includes('idx_recon_failures_created'), `expected idx_recon_failures_created, got:\n${reconPlan}`);
  assert.ok(!reconPlan.includes('SCAN reconciliation_failures'), `unexpected SCAN reconciliation_failures:\n${reconPlan}`);

  const batchesPlan = queryPlan(
    sqlite,
    `DELETE FROM seed_batches
      WHERE id IN (
        SELECT sb.id FROM seed_batches sb
        WHERE sb.created_at < ?
          AND NOT EXISTS (SELECT 1 FROM seed_units u WHERE u.batch_id = sb.id)
          AND NOT EXISTS (SELECT 1 FROM seed_raw r WHERE r.batch_id = sb.id)
          AND NOT EXISTS (SELECT 1 FROM reconciliation_failures f WHERE f.batch_id = sb.id)
        LIMIT ?
      )`,
    cutoff,
    100,
  );
  assert.ok(batchesPlan.includes('idx_recon_failures_batch'), `expected idx_recon_failures_batch, got:\n${batchesPlan}`);
  assert.ok(batchesPlan.includes('idx_seed_units_batch'), `expected idx_seed_units_batch, got:\n${batchesPlan}`);
  assert.ok(!batchesPlan.includes('SCAN reconciliation_failures'), `unexpected SCAN reconciliation_failures:\n${batchesPlan}`);
  assert.ok(!batchesPlan.includes('SCAN f'), `unexpected SCAN f:\n${batchesPlan}`);
});

test('integration: cleanup enforces FK safety when seed_raw points to old unit/batch, prunes stay_cache, and isolates errors', async () => {
  const { runCleanupCron } = await import('../src/seed/pipeline/cleanupRunner');
  const { summarizeTagRows } = await import('../src/admin/dashboard/pages/tags');
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  sqlite.exec('PRAGMA foreign_keys = ON');

  const now = Date.now();
  const oldMs = now - 30 * CONFIG.time.dayMs;
  const today = todayWarsaw();
  const oldDay = addDaysWarsaw(today, -30);

  sqlite.prepare("INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u1','seed','t','user',0)").run();
  sqlite.prepare(
    `INSERT INTO seed_batches (id, day, run_type, status, providers_total, providers_done, scopes_total, scopes_done, created_at, updated_at)
     VALUES ('b_ref', ?, 'cron', 'created', 1, 0, 1, 0, ?, ?), ('b_old', ?, 'cron', 'created', 1, 0, 1, 0, ?, ?)`,
  ).run(oldDay, oldMs, oldMs, oldDay, oldMs, oldMs);
  sqlite.prepare(
    `INSERT INTO seed_units (id, day, batch_id, provider, slice, executor, kind, generation, status, attempts, rows_written, created_at, updated_at)
     VALUES ('u_ref', ?, 'b_ref', 'going', 'poznan', 'vps', 'window', 1, 'done', 1, 1, ?, ?),
            ('u_old', ?, 'b_old', 'going', 'krakow', 'vps', 'window', 1, 'done', 1, 1, ?, ?)`,
  ).run(oldDay, oldMs, oldMs, oldDay, oldMs, oldMs);
  sqlite.prepare(
    `INSERT INTO seed_raw (id, day, batch_id, unit_id, provider, external_id, title, title_tokens, raw_venue, start_min, content_hash, status, created_at, updated_at)
     VALUES ('r_live', ?, 'b_ref', 'u_ref', 'going', 'going-1', 'Koncert', '["koncert"]', 'Sala', 1140, 'h1', 'done', ?, ?)`,
  ).run(today, now, now);
  sqlite.prepare('INSERT INTO stay_cache (cache_key, payload, expires_at) VALUES (?, ?, ?), (?, ?, ?)')
    .run('stay-expired', '[]', now - 1000, 'stay-fresh', '[]', now + 60_000);
  sqlite.prepare(
    `INSERT INTO redirect_tokens (token, kind, target_url, target_host, created_at, expires_at, active, hits)
     VALUES ('t_exp', 'flight', 'https://ryanair.com', 'ryanair.com', ?, ?, 1, 0)`,
  ).run(oldMs, now - 1000);
  sqlite.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date)
     VALUES ('p_old', 'u1', 'photo', 52.2, 21.0, 'old', 'approved', ?, 'events', ?),
            ('p_food', 'u1', 'photo', 52.2, 21.0, 'food', 'approved', ?, 'food', NULL)`,
  ).run(oldMs, oldDay, oldMs);

  const env = {
    DB: d1(sqlite),
    MEDIA: { list: async () => ({ objects: [], truncated: false }), delete: async () => {} },
  } as unknown as Env;

  const report = await runCleanupCron(env);
  assert.equal(report.failed.length, 0);

  const remainingUnits = (sqlite.prepare('SELECT id FROM seed_units').all() as { id: string }[]).map((r) => r.id);
  const remainingBatches = (sqlite.prepare('SELECT id FROM seed_batches').all() as { id: string }[]).map((r) => r.id);
  const remainingStays = (sqlite.prepare('SELECT cache_key FROM stay_cache').all() as { cache_key: string }[]).map((r) => r.cache_key);
  const remainingTokens = (sqlite.prepare('SELECT token FROM redirect_tokens').all() as { token: string }[]).map((r) => r.token);
  const remainingPosts = (sqlite.prepare('SELECT id FROM posts').all() as { id: string }[]).map((r) => r.id);

  assert.deepEqual(remainingUnits, ['u_ref']);
  assert.deepEqual(remainingBatches, ['b_ref']);
  assert.deepEqual(remainingStays, ['stay-fresh']);
  assert.ok(!remainingTokens.includes('t_exp'));
  assert.ok(remainingTokens.includes('revolut'));
  assert.deepEqual(remainingPosts, ['p_food']);

  sqlite.prepare('INSERT INTO stay_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)').run('stay-exp-2', '[]', now - 1000);
  const brokenMediaEnv = {
    DB: d1(sqlite),
    MEDIA: { list: async () => { throw new Error('r2 down'); }, delete: async () => {} },
  } as unknown as Env;
  await assert.rejects(() => runCleanupCron(brokenMediaEnv), /manifests: r2 down/);
  const staysAfterFailure = (sqlite.prepare('SELECT cache_key FROM stay_cache').all() as { cache_key: string }[]).map((r) => r.cache_key);
  assert.deepEqual(staysAfterFailure, ['stay-fresh']);

  const stats = summarizeTagRows([
    { status: 'approved', tags: '["filmy"]', source: 'helios' },
    { status: 'approved', tags: '["muzyka","komedia"]', source: 'going' },
    { status: 'pending', tags: '[]', source: 'going' },
  ]);
  assert.equal(stats.total, 3);
  assert.equal(stats.tagged, 2);
  assert.equal(stats.multi, 1);
  assert.equal(stats.counts.get('filmy'), 1);
  assert.equal(stats.nonCinemaCounts.get('filmy'), undefined);
  assert.equal(stats.nonCinemaCounts.get('muzyka'), 1);
});
