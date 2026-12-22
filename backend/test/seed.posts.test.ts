import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { doSavePost, prepareSavePostStmt } from '../src/api/posts';

test('doSavePost: persists is_sold_out flag on insert and update', async () => {
  // Fake DB recording bind values per statement.
  const calls: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...binds: unknown[]) => ({ run: async () => { calls.push({ sql, binds }); } }),
    }),
  } as unknown as D1Database;
  const env = { DB: db } as unknown as Env;
  const user = { id: 'u1' };
  const now = Date.parse('2026-08-17T04:00:00Z'); // 06:00 Warsaw CEST — event day 2026-08-17

  // Insert with sold out. Binds: (postId, user, type, lat, lng, desc, media, thumb,
  // createdAt, cellId, sponsored, category, linkUrl, externalId, is_sold_out, event_date, showtimes, showtime_booking, tags, partner_id, partner_name, price_pln).
  await doSavePost(env, user, 'p1', 'photo', 52.4, 16.9, 'Koncert: 20:00', 'm1', 't1', now, true, 'https://x.pl', 'ext-1', false, true);
  const ins = calls.find((c) => /INSERT INTO posts/i.test(c.sql));
  assert.ok(ins, 'INSERT statement executed');
  assert.equal(ins!.binds[ins!.binds.length - 14], 1, 'is_sold_out=1 on insert');
  assert.equal(ins!.binds[ins!.binds.length - 13], '2026-08-17', 'event_date set from created_at (events only)');
  assert.equal(ins!.binds[ins!.binds.length - 12], null, 'showtimes NULL by default');
  assert.equal(ins!.binds[ins!.binds.length - 11], null, 'showtime_booking NULL by default');
  assert.equal(ins!.binds[ins!.binds.length - 10], null, 'tags NULL by default');
  assert.equal(ins!.binds[ins!.binds.length - 9], null, 'partner_id NULL by default');
  assert.equal(ins!.binds[ins!.binds.length - 8], null, 'partner_name NULL by default');
  assert.equal(ins!.binds[ins!.binds.length - 7], null, 'price_pln NULL by default');
  assert.equal(ins!.binds[ins!.binds.length - 5], '104:33', 'geo_tile set from lat/lng on insert');
  assert.equal(ins!.binds[ins!.binds.length - 4], 0, 'rank_score defaults to 0 on insert');
  assert.equal(ins!.binds[ins!.binds.length - 3], 0, 'signal_flags defaults to 0 on insert');
  assert.equal(ins!.binds[ins!.binds.length - 2], 1, 'sources_count defaults to 1 on insert');
  assert.equal(ins!.binds[ins!.binds.length - 1], null, 'first_seen_at NULL by default on insert');
  assert.ok(/is_sold_out/.test(ins!.sql), 'INSERT includes is_sold_out column');
  assert.ok(/event_date/.test(ins!.sql), 'INSERT includes event_date column');
  assert.ok(/showtimes/.test(ins!.sql), 'INSERT includes showtimes column');
  assert.ok(/showtime_booking/.test(ins!.sql), 'INSERT includes showtime_booking column');
  assert.ok(/tags/.test(ins!.sql), 'INSERT includes tags column');
  assert.ok(/partner_id/.test(ins!.sql), 'INSERT includes partner_id column');
  assert.ok(/partner_name/.test(ins!.sql), 'INSERT includes partner_name column');
  assert.ok(/price_pln/.test(ins!.sql), 'INSERT includes price_pln column');
  assert.ok(/geo_tile/.test(ins!.sql), 'INSERT includes geo_tile column');
  assert.ok(/rank_score/.test(ins!.sql), 'INSERT includes rank_score column');
  assert.ok(/signal_flags/.test(ins!.sql), 'INSERT includes signal_flags column');
  assert.ok(/sources_count/.test(ins!.sql), 'INSERT includes sources_count column');
  assert.ok(/first_seen_at/.test(ins!.sql), 'INSERT includes first_seen_at column');

  calls.length = 0;
  await doSavePost(env, user, 'p1', 'photo', 52.4, 16.9, 'Koncert: 20:00', 'm1', 't1', now, true, 'https://x.pl', 'ext-1', true, false);
  const upd = calls.find((c) => /UPDATE posts/i.test(c.sql));
  assert.ok(upd, 'UPDATE statement executed');
  assert.equal(upd!.binds[upd!.binds.length - 16], 0, 'is_sold_out=0 on update');
  assert.equal(upd!.binds[upd!.binds.length - 15], '2026-08-17', 'event_date updated');
  assert.equal(upd!.binds[upd!.binds.length - 14], null, 'showtimes NULL on update');
  assert.equal(upd!.binds[upd!.binds.length - 13], null, 'showtime_booking NULL on update');
  assert.equal(upd!.binds[upd!.binds.length - 12], null, 'tags NULL on update');
  assert.equal(upd!.binds[upd!.binds.length - 11], null, 'partner_id NULL on update');
  assert.equal(upd!.binds[upd!.binds.length - 10], null, 'partner_name NULL on update');
  assert.equal(upd!.binds[upd!.binds.length - 9], null, 'price_pln NULL on update');
  assert.equal(upd!.binds[upd!.binds.length - 8], null, 'source_url NULL on update');
  assert.equal(upd!.binds[upd!.binds.length - 6], '104:33', 'geo_tile updated from lat/lng');
  assert.equal(upd!.binds[upd!.binds.length - 5], null, 'rank_score preserved when omitted on update');
  assert.equal(upd!.binds[upd!.binds.length - 4], null, 'signal_flags preserved when omitted on update');
  assert.equal(upd!.binds[upd!.binds.length - 3], null, 'sources_count preserved when omitted on update');
  assert.equal(upd!.binds[upd!.binds.length - 2], null, 'first_seen_at preserved when omitted on update');
  assert.ok(/is_sold_out/.test(upd!.sql), 'UPDATE includes is_sold_out column');
  assert.ok(/event_date/.test(upd!.sql), 'UPDATE includes event_date column');
  assert.ok(/showtimes/.test(upd!.sql), 'UPDATE includes showtimes column');
  assert.ok(/showtime_booking/.test(upd!.sql), 'UPDATE includes showtime_booking column');
  assert.ok(/tags/.test(upd!.sql), 'UPDATE includes tags column');
  assert.ok(/partner_id/.test(upd!.sql), 'UPDATE includes partner_id column');
  assert.ok(/partner_name/.test(upd!.sql), 'UPDATE includes partner_name column');
  assert.ok(/price_pln/.test(upd!.sql), 'UPDATE includes price_pln column');
  assert.ok(/source_url/.test(upd!.sql), 'UPDATE includes source_url column');
  assert.ok(/geo_tile = CASE WHEN geo_locked = 1 THEN geo_tile ELSE \? END/.test(upd!.sql), 'UPDATE guards geo_tile with geo_locked');
  assert.ok(/first_seen_at = COALESCE\(first_seen_at, \?\)/.test(upd!.sql), 'UPDATE preserves earliest first_seen_at');
});

test('doSavePost: a post is an event with the day key', async () => {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...binds: unknown[]) => ({ run: async () => { calls.push({ sql, binds }); } }),
    }),
  } as unknown as D1Database;
  const env = { DB: db } as unknown as Env;
  const user = { id: 'u1' };
  const now = Date.parse('2026-08-17T04:00:00Z');

  await doSavePost(env, user, 'p2', 'photo', 52.4, 16.9, 'Koncert: 20:00', 'm2', 't2', now, false, null, 'ext-2', false, false);
  const ins = calls.find((c) => /INSERT INTO posts/i.test(c.sql));
  assert.ok(ins, 'INSERT executed');
  assert.equal(ins!.binds[ins!.binds.length - 13], '2026-08-17', 'event_date is the event day');
});

test('doSavePost: update promotes pending→approved (status bound) but preserves admin rejections', async () => {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const db = {
    prepare: (sql: string) => ({
      bind: (...binds: unknown[]) => ({ run: async () => { calls.push({ sql, binds }); } }),
    }),
  } as unknown as D1Database;
  const env = { DB: db } as unknown as Env;
  const user = { id: 'u1' };
  const now = Date.parse('2026-08-17T04:00:00Z');

  await doSavePost(env, user, 'p1', 'photo', 52.4, 16.9, 'Koncert: 20:00', 'm1', 't1', now, true, 'https://x.pl', 'ext-1', true, false, null, null, null, 'approved');
  const upd = calls.find((c) => /UPDATE posts/i.test(c.sql));
  assert.ok(upd, 'UPDATE executed');
  assert.equal(upd!.binds[13], 'approved', 'status column bound to the new status (pending→approved promotion)');
  assert.ok(
    /status = CASE WHEN status = 'rejected' AND COALESCE\(rejection_reason, ''\) NOT LIKE 'removed upstream%' THEN status ELSE \? END/i.test(upd!.sql),
    'UPDATE revives upstream removals while preserving non-upstream rejections',
  );
  assert.ok(
    /rejection_reason = CASE WHEN status = 'rejected' AND COALESCE\(rejection_reason, ''\) LIKE 'removed upstream%' THEN NULL ELSE rejection_reason END/i.test(upd!.sql),
    'UPDATE clears rejection_reason only when reviving an upstream removal',
  );
});

test('doSavePost: update preserves tags when tags_locked=1, applies the new tag when unlocked', async () => {
  const calls: { sql: string; binds: unknown[] }[] = [];
  const db = { prepare: (sql: string) => ({ bind: (...binds: unknown[]) => ({ run: async () => { calls.push({ sql, binds }); } }) }) } as unknown as D1Database;
  const env = { DB: db } as unknown as Env;
  const user = { id: 'u1' };
  const now = Date.parse('2026-08-17T04:00:00Z');

  await doSavePost(env, user, 'p1', 'photo', 52.4, 16.9, 'Koncert: 20:00', 'm1', 't1', now, true, 'https://x.pl', 'ext-1', true, false, null, null, '["sport"]', 'approved');
  const upd = calls.find((c) => /UPDATE posts/i.test(c.sql));
  assert.ok(upd, 'UPDATE executed');
  assert.ok(/tags = CASE WHEN tags_locked = 1 THEN tags ELSE \?/i.test(upd!.sql), 'UPDATE preserves locked tags');
  assert.equal(upd!.binds[18], '["sport"]', 'tags JSON bound for the unlocked path');
});

function createPostsSqliteDb(): { sqlite: DatabaseSync; db: D1Database } {
  const sqlite = new DatabaseSync(':memory:');
  sqlite.exec(`
    CREATE TABLE posts (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      type TEXT NOT NULL,
      lat REAL NOT NULL,
      lng REAL NOT NULL,
      description TEXT NOT NULL,
      status TEXT NOT NULL,
      rejection_reason TEXT,
      media_key TEXT,
      thumb_key TEXT,
      external_media_url TEXT,
      external_thumb_url TEXT,
      created_at INTEGER NOT NULL,
      grid_cell_id INTEGER NOT NULL,
      is_sponsored INTEGER NOT NULL DEFAULT 0,
      category TEXT NOT NULL DEFAULT 'events',
      link_url TEXT,
      source_url TEXT,
      external_id TEXT,
      is_sold_out INTEGER NOT NULL DEFAULT 0,
      event_date TEXT,
      showtimes TEXT,
      showtime_booking TEXT,
      tags TEXT,
      partner_id TEXT,
      partner_name TEXT,
      price_pln REAL,
      meta TEXT,
      geo_tile TEXT,
      rank_score REAL NOT NULL DEFAULT 0,
      signal_flags INTEGER NOT NULL DEFAULT 0,
      sources_count INTEGER NOT NULL DEFAULT 1,
      first_seen_at INTEGER,
      geo_locked INTEGER NOT NULL DEFAULT 0,
      tags_locked INTEGER NOT NULL DEFAULT 0,
      time_locked INTEGER NOT NULL DEFAULT 0,
      sold_out_locked INTEGER NOT NULL DEFAULT 0
    );
  `);
  const db = {
    prepare: (sql: string) => ({
      bind: (...binds: unknown[]) => ({
        run: async () => {
          sqlite.prepare(sql).run(...(binds as (string | number | null)[]));
        },
      }),
    }),
  } as unknown as D1Database;
  return { sqlite, db };
}

test('prepareSavePostStmt: revives only upstream-removed rejections in SQLite and preserves all others', async () => {
  const { sqlite, db } = createPostsSqliteDb();
  const now = Date.parse('2026-12-30T18:00:00Z');
  const cases: Array<{
    id: string;
    initialStatus: string;
    initialReason: string | null;
    incomingStatus: string;
    expectedStatus: string;
    expectedReason: string | null;
  }> = [
    {
      id: 'revive-2-misses',
      initialStatus: 'rejected',
      initialReason: 'removed upstream (2 consecutive misses)',
      incomingStatus: 'approved',
      expectedStatus: 'approved',
      expectedReason: null,
    },
    {
      id: 'revive-prefix',
      initialStatus: 'rejected',
      initialReason: 'removed upstream',
      incomingStatus: 'approved',
      expectedStatus: 'approved',
      expectedReason: null,
    },
    {
      id: 'revive-to-pending',
      initialStatus: 'rejected',
      initialReason: 'removed upstream (2 consecutive misses)',
      incomingStatus: 'pending',
      expectedStatus: 'pending',
      expectedReason: null,
    },
    {
      id: 'keep-incoming-rejected',
      initialStatus: 'rejected',
      initialReason: 'removed upstream (2 consecutive misses)',
      incomingStatus: 'rejected',
      expectedStatus: 'rejected',
      expectedReason: 'removed upstream (2 consecutive misses)',
    },
    {
      id: 'keep-manual-null',
      initialStatus: 'rejected',
      initialReason: null,
      incomingStatus: 'approved',
      expectedStatus: 'rejected',
      expectedReason: null,
    },
    {
      id: 'keep-manual-reason',
      initialStatus: 'rejected',
      initialReason: 'admin: spam',
      incomingStatus: 'approved',
      expectedStatus: 'rejected',
      expectedReason: 'admin: spam',
    },
    {
      id: 'keep-blacklist',
      initialStatus: 'rejected',
      initialReason: 'blacklist: Body Worlds',
      incomingStatus: 'approved',
      expectedStatus: 'rejected',
      expectedReason: 'blacklist: Body Worlds',
    },
    {
      id: 'keep-duplicate',
      initialStatus: 'rejected',
      initialReason: 'duplicate of going-2412328 (going)',
      incomingStatus: 'approved',
      expectedStatus: 'rejected',
      expectedReason: 'duplicate of going-2412328 (going)',
    },
    {
      id: 'keep-covered',
      initialStatus: 'rejected',
      initialReason: 'covered by going/going-2418588',
      incomingStatus: 'approved',
      expectedStatus: 'rejected',
      expectedReason: 'covered by going/going-2418588',
    },
    {
      id: 'keep-cancelled',
      initialStatus: 'rejected',
      initialReason: 'title: cancelled',
      incomingStatus: 'approved',
      expectedStatus: 'rejected',
      expectedReason: 'title: cancelled',
    },
    {
      id: 'promote-pending',
      initialStatus: 'pending',
      initialReason: null,
      incomingStatus: 'approved',
      expectedStatus: 'approved',
      expectedReason: null,
    },
  ];

  for (const tc of cases) {
    await prepareSavePostStmt(db, {
      userId: 'u1',
      postId: tc.id,
      type: 'photo',
      lat: 52.23,
      lng: 21.01,
      description: 'Lady Pank: 20:00, Stodoła, Warszawa',
      mediaKey: null,
      thumbKey: null,
      createdAt: now,
      isSponsored: true,
      linkUrl: 'https://ebilet.pl/x',
      externalId: `ebilet-${tc.id}`,
      isUpdate: false,
      status: tc.initialStatus,
    }).run();
    sqlite
      .prepare('UPDATE posts SET status = ?, rejection_reason = ? WHERE id = ?')
      .run(tc.initialStatus, tc.initialReason, tc.id);

    await prepareSavePostStmt(db, {
      userId: 'u1',
      postId: tc.id,
      type: 'photo',
      lat: 52.23,
      lng: 21.01,
      description: 'Lady Pank: 20:00, Stodoła, Warszawa',
      mediaKey: null,
      thumbKey: null,
      createdAt: now,
      isSponsored: true,
      linkUrl: 'https://ebilet.pl/x',
      externalId: `ebilet-${tc.id}`,
      isUpdate: true,
      status: tc.incomingStatus,
    }).run();

    const row = sqlite
      .prepare('SELECT status, rejection_reason FROM posts WHERE id = ?')
      .get(tc.id) as { status: string; rejection_reason: string | null };
    assert.equal(row.status, tc.expectedStatus, `${tc.id}: status`);
    assert.equal(row.rejection_reason, tc.expectedReason, `${tc.id}: rejection_reason`);
  }
});

test('prepareSavePostStmt: time_locked preserves created_at, event_date, showtimes, and description', async () => {
  const { sqlite, db } = createPostsSqliteDb();
  const dayA = Date.parse('2027-01-18T05:00:00Z');
  const dayB = Date.parse('2027-01-25T05:00:00Z');
  const insertPost = (postId: string, externalId: string) =>
    prepareSavePostStmt(db, {
      userId: 'u1',
      postId,
      type: 'photo',
      lat: 52.4,
      lng: 16.9,
      description: 'Show A: 18:00, Apollo, Poznań',
      mediaKey: null,
      thumbKey: null,
      createdAt: dayA,
      isSponsored: true,
      linkUrl: 'https://example.pl/a',
      externalId,
      isUpdate: false,
      showtimes: '["18:00"]',
      showtimeBooking: '[{"time":"18:00","kind":"link","params":{"url":"https://example.pl/a"}}]',
    }).run();

  await insertPost('p-locked', 'ext-locked');
  await insertPost('p-unlocked', 'ext-unlocked');
  sqlite.prepare('UPDATE posts SET time_locked = 1 WHERE id = ?').run('p-locked');

  const updatePost = (postId: string, externalId: string) =>
    prepareSavePostStmt(db, {
      userId: 'u1',
      postId,
      type: 'photo',
      lat: 52.4,
      lng: 16.9,
      description: 'Show B: 20:00, Apollo, Poznań',
      mediaKey: null,
      thumbKey: null,
      createdAt: dayB,
      isSponsored: true,
      linkUrl: 'https://example.pl/b',
      externalId,
      isUpdate: true,
      showtimes: '["20:00"]',
      showtimeBooking: '[{"time":"20:00","kind":"link","params":{"url":"https://example.pl/b"}}]',
    }).run();

  await updatePost('p-locked', 'ext-locked');
  await updatePost('p-unlocked', 'ext-unlocked');

  const locked = sqlite
    .prepare('SELECT created_at, event_date, showtimes, showtime_booking, description FROM posts WHERE id = ?')
    .get('p-locked') as Record<string, unknown>;
  assert.equal(locked.created_at, dayA);
  assert.equal(locked.event_date, '2027-01-18');
  assert.equal(locked.showtimes, '["18:00"]');
  assert.equal(locked.showtime_booking, '[{"time":"18:00","kind":"link","params":{"url":"https://example.pl/a"}}]');
  assert.equal(locked.description, 'Show A: 18:00, Apollo, Poznań');

  const unlocked = sqlite
    .prepare('SELECT created_at, event_date, showtimes, showtime_booking, description FROM posts WHERE id = ?')
    .get('p-unlocked') as Record<string, unknown>;
  assert.equal(unlocked.created_at, dayB);
  assert.equal(unlocked.event_date, '2027-01-25');
  assert.equal(unlocked.showtimes, '["20:00"]');
  assert.equal(unlocked.showtime_booking, '[{"time":"20:00","kind":"link","params":{"url":"https://example.pl/b"}}]');
  assert.equal(unlocked.description, 'Show B: 20:00, Apollo, Poznań');
});
