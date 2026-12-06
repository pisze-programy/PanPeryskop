import { test } from 'node:test';
import assert from 'node:assert/strict';
import { doSavePost } from '../src/api/posts';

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
  assert.ok(/status = CASE WHEN status = 'rejected' THEN status ELSE \?/i.test(upd!.sql), 'UPDATE keeps status but preserves admin rejection');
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
  // The lock decision lives in SQL: keep current tags when tags_locked=1, else take the bound value.
  assert.ok(/tags = CASE WHEN tags_locked = 1 THEN tags ELSE \?/i.test(upd!.sql), 'UPDATE preserves locked tags');
  assert.equal(upd!.binds[18], '["sport"]', 'tags JSON bound for the unlocked path');
});
