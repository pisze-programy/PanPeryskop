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
     WHERE p.status = 'approved' AND p.category = 'events' AND p.event_date = ? AND p.lat BETWEEN ? AND ? AND p.lng BETWEEN ? AND ?`,
    today, 52.0, 52.5, 20.9, 21.3,
  );
  assert.ok(dayPlan.includes('idx_posts_approved_events_day_geo'), `expected idx_posts_approved_events_day_geo, got:\n${dayPlan}`);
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

  const brokenMediaEnv = {
    DB: d1(sqlite),
    MEDIA: { list: async () => { throw new Error('r2 down'); }, delete: async () => {} },
  } as unknown as Env;
  const r2DownReport = await runCleanupCron(brokenMediaEnv);
  assert.equal(r2DownReport.failed.length, 0);
  assert.equal(r2DownReport.results.find((r) => r.task === 'manifests')?.deleted, 0);

  sqlite.prepare('INSERT INTO stay_cache (cache_key, payload, expires_at) VALUES (?, ?, ?)').run('stay-exp-2', '[]', now - 1000);
  const baseDb = d1(sqlite);
  const failingFlightsDb = {
    ...baseDb,
    prepare: (sql: string) => {
      if (sql.includes('DELETE FROM flight_cache')) {
        return {
          bind: () => ({
            run: async () => {
              throw new Error('flights db down');
            },
          }),
        };
      }
      return baseDb.prepare(sql);
    },
  } as unknown as D1Database;
  const brokenDbEnv = {
    DB: failingFlightsDb,
    MEDIA: { list: async () => ({ objects: [], truncated: false }), delete: async () => {} },
  } as unknown as Env;
  await assert.rejects(() => runCleanupCron(brokenDbEnv), /flights: flights db down/);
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

test('integration: unauthenticated /admin SSR pages redirect before touching D1', async () => {
  const { dashboardRoutes } = await import('../src/admin/dashboard');
  const { verifyPassword } = await import('../src/admin/auth');

  let dbCalls = 0;
  const countingDb = {
    prepare: () => {
      dbCalls += 1;
      throw new Error('D1 should not be queried before auth');
    },
  } as unknown as D1Database;
  const env = { DB: countingDb, ADMIN_COOKIE_SECRET: 'secret-key' } as unknown as Env;

  for (const path of ['/', '/events', '/blacklist', '/users', '/tags', '/stats', '/seed']) {
    const res = await dashboardRoutes.request(path, {}, env);
    assert.equal(res.status, 302, `expected 302 for ${path}`);
    assert.equal(res.headers.get('location'), '/admin/login');
  }
  assert.equal(dbCalls, 0);

  const apiRes = await dashboardRoutes.request('/api/overview', {}, env);
  assert.equal(apiRes.status, 401);
  assert.equal(dbCalls, 0);

  const loginRes = await dashboardRoutes.request('/login', {}, env);
  assert.equal(loginRes.status, 200);
  assert.equal(dbCalls, 0);

  const salt = '0123456789abcdef0123456789abcdef';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode('free-tier-pass'), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 10_000, hash: 'SHA-256' },
    key,
    256,
  );
  const digest = [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, '0')).join('');
  assert.equal(await verifyPassword('free-tier-pass', `${salt}:10000:${digest}`), true);
  assert.equal(await verifyPassword('free-tier-pass', `${salt}:9999:${digest}`), false);
  assert.equal(await verifyPassword('free-tier-pass', `${salt}:200000:${digest}`), false);
});

test('integration: plan routes return 404 on R2 miss and cache sitemap, llms, and coverage for 1h', async () => {
  const { contentRoutes, planRoutes, resetPlanCache } = await import('../src/api/plan');
  resetPlanCache();

  let dbQueries = 0;
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  sqlite
    .prepare("INSERT INTO content_docs (slug, origin_id, kind, bytes, hash, updated_at) VALUES ('tanie-loty-z-poznania', 'poznan', 'origin', 100, 'h1', ?)")
    .run(Date.now());
  const baseDb = d1(sqlite);
  const countingDb = {
    ...baseDb,
    prepare: (sql: string) => {
      dbQueries += 1;
      return baseDb.prepare(sql);
    },
  } as unknown as D1Database;
  const emptyMedia = { get: async () => null } as unknown as R2Bucket;
  const env = { DB: countingDb, MEDIA: emptyMedia } as unknown as Env;

  const missPage = await contentRoutes.request('/tanie-loty-z-poznania', {}, env);
  assert.equal(missPage.status, 404);
  const missJson = await planRoutes.request('/json/poznan', {}, env);
  assert.equal(missJson.status, 404);
  assert.equal(dbQueries, 0);

  const sm1 = await contentRoutes.request('/sitemap.xml', {}, env);
  assert.equal(sm1.status, 200);
  assert.equal(sm1.headers.get('cache-control'), 'public, max-age=3600');
  const afterSm1 = dbQueries;
  const sm2 = await planRoutes.request('/sitemap.xml', {}, env);
  assert.equal(sm2.status, 200);
  assert.equal(dbQueries, afterSm1);

  const llms1 = await contentRoutes.request('/llms.txt', {}, env);
  assert.equal(llms1.status, 200);
  assert.equal(llms1.headers.get('cache-control'), 'public, max-age=3600');
  const afterLlms1 = dbQueries;
  const llms2 = await contentRoutes.request('/llms.txt', {}, env);
  assert.equal(llms2.status, 200);
  assert.equal(dbQueries, afterLlms1);

  const cov1 = await contentRoutes.request('/coverage.json', {}, env);
  assert.equal(cov1.status, 200);
  assert.equal(cov1.headers.get('cache-control'), 'public, max-age=3600');
  const afterCov1 = dbQueries;
  const cov2 = await planRoutes.request('/coverage.json', {}, env);
  assert.equal(cov2.status, 200);
  assert.equal(dbQueries, afterCov1);
  resetPlanCache();
});

test('integration: POST /client/errors enforces per-IP rate limits and validates payload', async () => {
  const { clientErrorRoutes, resetClientErrorRateLimit } = await import('../src/api/clientErrors');
  resetClientErrorRateLimit();

  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  const env = { DB: d1(sqlite), META_CLIENT_TOKEN: 'ios-tok' } as unknown as Env;

  const badRes = await clientErrorRoutes.request(
    '/errors',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.1' },
      body: JSON.stringify({ device_id: 'd1' }),
    },
    env,
  );
  assert.equal(badRes.status, 400);

  for (let i = 0; i < 4; i++) {
    const okRes = await clientErrorRoutes.request(
      '/errors',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.1' },
        body: JSON.stringify({ device_id: 'd1', error_type: 'upload_failed', message: `err ${i}` }),
      },
      env,
    );
    assert.equal(okRes.status, 200);
  }

  const limitedRes = await clientErrorRoutes.request(
    '/errors',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '203.0.113.1' },
      body: JSON.stringify({ device_id: 'd1', error_type: 'upload_failed' }),
    },
    env,
  );
  assert.equal(limitedRes.status, 429);

  const count = sqlite.prepare('SELECT COUNT(*) AS n FROM client_errors').get() as { n: number };
  assert.equal(count.n, 4);
  resetClientErrorRateLimit();
});

test('integration: deleteUserAccount batches deletes with reports and media_requests FKs and bulk-deletes R2', async () => {
  const { deleteUserAccount } = await import('../src/api/users');
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  sqlite.exec('PRAGMA foreign_keys = ON');

  const now = Date.now();
  sqlite
    .prepare("INSERT INTO users (id, device_id, session_token, role, avatar_key, created_at) VALUES ('u_del', 'dev_del', 't1', 'user', 'users/u_del/avatar.jpg', ?), ('u_keep', 'dev_keep', 't2', 'user', NULL, ?)")
    .run(now, now);
  sqlite
    .prepare("INSERT INTO posts (id, user_id, type, media_key, thumb_key, lat, lng, description, status, created_at) VALUES ('p_del', 'u_del', 'photo', 'posts/p_del.jpg', 'posts/p_del_t.jpg', 52.2, 21.0, 'x', 'approved', ?), ('p_keep', 'u_keep', 'photo', NULL, NULL, 52.2, 21.0, 'y', 'approved', ?)")
    .run(now, now);
  sqlite.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES ('u_keep', 'p_del', ?)").run(now);
  sqlite
    .prepare("INSERT INTO reports (id, post_id, reporter_user_id, reason, status, created_at) VALUES ('r1', 'p_del', 'u_keep', 'spam', 'open', ?), ('r2', 'p_keep', 'u_del', 'other', 'open', ?)")
    .run(now, now);
  sqlite
    .prepare("INSERT INTO media_requests (id, user_id, lat, lng, created_at) VALUES ('mr1', 'u_del', 52.2, 21.0, ?)")
    .run(now);
  sqlite
    .prepare("INSERT INTO auth_events (id, user_id, device_id, event, provider, success, created_at) VALUES ('ae1', 'u_del', 'dev_del', 'login', 'apple', 1, ?)")
    .run(now);
  sqlite
    .prepare("INSERT INTO client_errors (id, device_id, error_type, message, meta, created_at) VALUES ('ce1', 'dev_del', 'err', 'm', NULL, ?)")
    .run(now);

  let batchCalls = 0;
  const baseDb = d1(sqlite);
  const wrappedDb = {
    ...baseDb,
    batch: async (stmts: D1PreparedStatement[]) => {
      batchCalls += 1;
      return baseDb.batch(stmts);
    },
  } as unknown as D1Database;
  const r2Deleted: Array<string | string[]> = [];
  const media = {
    delete: async (keys: string | string[]) => {
      r2Deleted.push(keys);
    },
  } as unknown as R2Bucket;

  await deleteUserAccount(
    { DB: wrappedDb, MEDIA: media },
    {
      id: 'u_del',
      device_id: 'dev_del',
      session_token: 't1',
      role: 'user',
      username: null,
      avatar_key: 'users/u_del/avatar.jpg',
      apple_id: null,
      google_id: null,
      auth_provider: 'device',
      created_at: now,
    },
  );

  assert.equal(batchCalls, 1);
  assert.deepEqual(r2Deleted, [['posts/p_del.jpg', 'posts/p_del_t.jpg', 'users/u_del/avatar.jpg']]);
  assert.deepEqual(sqlite.prepare('PRAGMA foreign_key_check').all(), []);
  assert.deepEqual((sqlite.prepare('SELECT id FROM users').all() as { id: string }[]).map((r) => r.id), ['u_keep']);
  assert.deepEqual((sqlite.prepare('SELECT id FROM posts').all() as { id: string }[]).map((r) => r.id), ['p_keep']);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM reports').get() as { n: number }).n, 0);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM media_requests').get() as { n: number }).n, 0);

  sqlite.exec('DROP TABLE media_requests');
  await deleteUserAccount(
    { DB: baseDb, MEDIA: media },
    {
      id: 'u_keep',
      device_id: 'dev_keep',
      session_token: 't2',
      role: 'user',
      username: null,
      avatar_key: null,
      apple_id: null,
      google_id: null,
      auth_provider: 'device',
      created_at: now,
    },
  );
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n, 0);
});

test('integration: telemetry and content drain tasks prune all 9 retention tables accurately', async () => {
  const { drainCleanupTask } = await import('../src/seed/pipeline/cleanupRunner');
  const sqlite = new DatabaseSync(':memory:');
  applyMigrations(sqlite);
  sqlite.exec('PRAGMA foreign_keys = ON');

  const now = Date.now();
  const dayMs = CONFIG.time.dayMs;
  const today = todayWarsaw();

  sqlite.prepare("INSERT INTO click_events (id, token, kind, target_host, created_at) VALUES ('c_old', 't', 'flight', 'ryanair.com', ?), ('c_new', 't', 'flight', 'ryanair.com', ?)")
    .run(now - 95 * dayMs, now - 5 * dayMs);
  sqlite.prepare("INSERT INTO auth_events (id, user_id, device_id, event, provider, success, created_at) VALUES ('a_old', 'u1', 'd1', 'login', 'apple', 1, ?), ('a_new', 'u1', 'd1', 'login', 'apple', 1, ?)")
    .run(now - 95 * dayMs, now - 5 * dayMs);
  sqlite.prepare("INSERT INTO client_errors (id, device_id, error_type, message, meta, created_at) VALUES ('e_old', 'd1', 'x', 'm', NULL, ?), ('e_new', 'd1', 'x', 'm', NULL, ?)")
    .run(now - 35 * dayMs, now - 5 * dayMs);
  sqlite.prepare("INSERT INTO admin_login_attempts (ip, attempted_at, success) VALUES ('1.1.1.1', ?, 0), ('1.1.1.1', ?, 1)")
    .run(now - 35 * dayMs, now - 5 * dayMs);
  sqlite.prepare('INSERT INTO seed_digest_incomplete (day, sent_at) VALUES (?, ?), (?, ?)')
    .run(addDaysWarsaw(today, -35), now - 35 * dayMs, addDaysWarsaw(today, -5), now - 5 * dayMs);
  sqlite.prepare(
    `INSERT INTO venues (id, name, aliases, lat, lng, city, sources, hit_count, first_seen, last_seen, created_at)
     VALUES ('v_stub_old', 'Old', '[]', NULL, NULL, 'Warszawa', '{}', 0, ?, ?, ?),
            ('v_stub_fresh', 'Fresh', '[]', NULL, NULL, 'Warszawa', '{}', 0, ?, ?, ?),
            ('v_geo_old', 'Geo', '[]', 52.2, 21.0, 'Warszawa', '{}', 0, ?, ?, ?),
            ('v_hit_old', 'Hit', '[]', NULL, NULL, 'Warszawa', '{}', 2, ?, ?, ?)`,
  ).run(
    now - 70 * dayMs, now - 70 * dayMs, now - 70 * dayMs,
    now - 10 * dayMs, now - 10 * dayMs, now - 10 * dayMs,
    now - 70 * dayMs, now - 70 * dayMs, now - 70 * dayMs,
    now - 70 * dayMs, now - 70 * dayMs, now - 70 * dayMs,
  );
  sqlite.prepare("INSERT INTO image_cache (cache_key, payload, expires_at) VALUES ('img_exp', '{}', ?), ('img_ok', '{}', ?)")
    .run(now - 1000, now + 60_000);
  sqlite.prepare(
    `INSERT INTO travel_events (provider, external_id, title, lat, lng, city, country, start_ms, tag, link, created_at, updated_at)
     VALUES ('espn', 'te_old', 'Old Match', 48.8, 2.3, 'Paris', 'FR', ?, 'pilka-nozna', NULL, ?, ?),
            ('espn', 'te_new', 'New Match', 48.8, 2.3, 'Paris', 'FR', ?, 'pilka-nozna', NULL, ?, ?)`,
  ).run(now - 10 * dayMs, now, now, now + 10 * dayMs, now, now);
  sqlite.prepare(
    `INSERT INTO content_docs (slug, origin_id, kind, bytes, hash, updated_at)
     VALUES ('tanie-loty-z-poznania/styczen-2020', 'poznan', 'month', 10, 'h1', ?),
            ('tanie-loty-do-rzym-z-poznania/luty-2020', 'poznan', 'deal', 10, 'h2', ?),
            ('tanie-loty-z-poznania/grudzien-2099', 'poznan', 'month', 10, 'h3', ?),
            ('tanie-loty-z-poznania', 'poznan', 'origin', 10, 'h4', ?)`,
  ).run(now, now, now, now);

  const deletedR2: Array<string | string[]> = [];
  const env = {
    DB: d1(sqlite),
    MEDIA: {
      delete: async (keys: string | string[]) => {
        deletedR2.push(keys);
      },
    },
  } as unknown as Env;

  const telemetryRes = await drainCleanupTask(env, 'telemetry');
  assert.deepEqual(telemetryRes, { task: 'telemetry', deleted: 6, done: true });

  const contentRes = await drainCleanupTask(env, 'content');
  assert.deepEqual(contentRes, { task: 'content', deleted: 4, done: true });

  assert.deepEqual((sqlite.prepare('SELECT id FROM click_events').all() as { id: string }[]).map((r) => r.id), ['c_new']);
  assert.deepEqual((sqlite.prepare('SELECT id FROM auth_events').all() as { id: string }[]).map((r) => r.id), ['a_new']);
  assert.deepEqual((sqlite.prepare('SELECT id FROM client_errors').all() as { id: string }[]).map((r) => r.id), ['e_new']);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM admin_login_attempts').get() as { n: number }).n, 1);
  assert.equal((sqlite.prepare('SELECT COUNT(*) AS n FROM seed_digest_incomplete').get() as { n: number }).n, 1);
  assert.deepEqual(
    (sqlite.prepare('SELECT id FROM venues ORDER BY id').all() as { id: string }[]).map((r) => r.id),
    ['v_geo_old', 'v_hit_old', 'v_stub_fresh'],
  );
  assert.deepEqual((sqlite.prepare('SELECT cache_key FROM image_cache').all() as { cache_key: string }[]).map((r) => r.cache_key), ['img_ok']);
  assert.deepEqual((sqlite.prepare('SELECT external_id FROM travel_events').all() as { external_id: string }[]).map((r) => r.external_id), ['te_new']);
  assert.deepEqual(
    (sqlite.prepare('SELECT slug FROM content_docs ORDER BY slug').all() as { slug: string }[]).map((r) => r.slug),
    ['tanie-loty-z-poznania', 'tanie-loty-z-poznania/grudzien-2099'],
  );
  assert.equal(deletedR2.length, 1);
  assert.deepEqual([...(deletedR2[0] as string[])].sort(), [
    'plan/tanie-loty-do-rzym-z-poznania/luty-2020.html',
    'plan/tanie-loty-z-poznania/styczen-2020.html',
  ]);
});
