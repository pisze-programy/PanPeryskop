import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearTagCountsCache, storiesRoutes, storyJson } from '../src/api/stories';

// The list feed is the only one the story viewer reads. If `meta` is dropped
// here the app can never build the club/run mask, so this pins it.
const row = {
  id: 'p1', user_id: 'u1', type: 'photo', lat: 52, lng: 21,
  description: 'Tytuł: 20:00, Klub', status: 'approved',
  media_key: null, thumb_key: null, external_media_url: '', external_thumb_url: null,
  duration_ms: null, created_at: 1, likes_count: 0, views_count: 0, shares_count: 0,
  dislikes_count: 0, grid_cell_id: null, is_sponsored: 0, category: 'events',
  link_url: null, external_id: 'ra-1', is_sold_out: 0, event_date: '2026-09-25',
  showtimes: null, showtime_booking: null, tags: '["muzyka"]', price_pln: null,
  distinction: null, meta: '{"lineup":["A"]}', watched: 0, disliked: 0,
  author_name: 'seed', author_avatar_key: null,
};

function makeRecordingDb(): { db: D1Database; queries: string[] } {
  const queries: string[] = [];
  const db = {
    prepare(sql: string) {
      const stmt = {
        sql,
        bind() {
          return stmt;
        },
        async all<T>() {
          queries.push(sql);
          return { results: [] as T[] };
        },
      };
      return stmt;
    },
    async batch<T>(stmts: { sql: string }[]) {
      return stmts.map((stmt) => {
        queries.push(stmt.sql);
        return { results: [] as T[] };
      });
    },
  } as unknown as D1Database;
  return { db, queries };
}

test('storyJson: meta reaches the wire so the app can build the mask', () => {
  const c = { env: {} as Env, req: { url: 'https://api.panperyskop.app/stories' } };
  const j = storyJson(row as never, c as never);
  assert.equal(j.meta, '{"lineup":["A"]}');
  assert.equal(j.source, 'ra');
  assert.equal(j.media_url, null, 'empty external URL reads as absent');
});

test('GET /stories/: skips foodStmt for non-restaurant tags and includes it for restauracje or unfiltered requests', async () => {
  const bbox = 'sw_lat=52&sw_lng=20&ne_lat=53&ne_lng=22';

  const musicRun = makeRecordingDb();
  const musicRes = await storiesRoutes.request(`/?${bbox}&tags=muzyka`, {}, { DB: musicRun.db } as unknown as Env);
  assert.equal(musicRes.status, 200);
  const musicPostsSql = musicRun.queries.filter((sql) => sql.includes('FROM posts'));
  assert.equal(musicPostsSql.length, 1);
  assert.ok(musicPostsSql[0].includes("p.category != 'food'"));
  assert.ok(!musicPostsSql.some((sql) => sql.includes("p.category = 'food'")));

  const foodTagRun = makeRecordingDb();
  const foodTagRes = await storiesRoutes.request(`/?${bbox}&tags=restauracje`, {}, { DB: foodTagRun.db } as unknown as Env);
  assert.equal(foodTagRes.status, 200);
  const foodTagSql = foodTagRun.queries.filter((sql) => sql.includes('FROM posts'));
  assert.equal(foodTagSql.length, 2);
  assert.ok(foodTagSql.some((sql) => sql.includes("p.category = 'food'")));

  const allRun = makeRecordingDb();
  const allRes = await storiesRoutes.request(`/?${bbox}`, {}, { DB: allRun.db } as unknown as Env);
  assert.equal(allRes.status, 200);
  const allPostsSql = allRun.queries.filter((sql) => sql.includes('FROM posts'));
  assert.equal(allPostsSql.length, 2);
  assert.ok(allPostsSql.some((sql) => sql.includes("p.category = 'food'")));
});

test('GET /stories/tag-counts: excludes food category from the day events query', async () => {
  clearTagCountsCache();
  const run = makeRecordingDb();
  const res = await storiesRoutes.request('/tag-counts?city=warszawa&day=2026-09-25', {}, { DB: run.db } as unknown as Env);
  clearTagCountsCache();
  assert.equal(res.status, 200);
  const dayQuery = run.queries.find((sql) => sql.includes('event_date = ?'));
  assert.ok(dayQuery);
  assert.ok(dayQuery.includes("AND category != 'food'"));
});
