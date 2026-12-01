import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearStoriesCache, clearTagCountsCache, storiesRoutes, storyJson, TAG_COUNTS_MAX_ENTRIES } from '../src/api/stories';
import { authenticate } from '../src/api/auth';
import { CITIES } from '../src/admin/cities';
import { addDaysWarsaw, todayWarsaw } from '../src/seed/core/dates';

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
  clearStoriesCache();
  const bbox = 'sw_lat=52&sw_lng=20&ne_lat=53&ne_lng=22';

  const musicRun = makeRecordingDb();
  const musicRes = await storiesRoutes.request(`/?${bbox}&tags=muzyka`, {}, { DB: musicRun.db } as unknown as Env);
  assert.equal(musicRes.status, 200);
  const musicPostsSql = musicRun.queries.filter((sql) => sql.includes('FROM posts'));
  assert.equal(musicPostsSql.length, 2);
  assert.ok(musicPostsSql.some((sql) => sql.includes("p.category = 'events'")));
  assert.ok(musicPostsSql.some((sql) => sql.includes("p.category = 'live'")));
  assert.ok(!musicPostsSql.some((sql) => sql.includes("p.category = 'food'")));

  clearStoriesCache();
  const foodTagRun = makeRecordingDb();
  const foodTagRes = await storiesRoutes.request(`/?${bbox}&tags=restauracje`, {}, { DB: foodTagRun.db } as unknown as Env);
  assert.equal(foodTagRes.status, 200);
  const foodTagSql = foodTagRun.queries.filter((sql) => sql.includes('FROM posts'));
  assert.equal(foodTagSql.length, 3);
  assert.ok(foodTagSql.some((sql) => sql.includes("p.category = 'food'")));

  clearStoriesCache();
  const allRun = makeRecordingDb();
  const allRes = await storiesRoutes.request(`/?${bbox}`, {}, { DB: allRun.db } as unknown as Env);
  assert.equal(allRes.status, 200);
  const allPostsSql = allRun.queries.filter((sql) => sql.includes('FROM posts'));
  assert.equal(allPostsSql.length, 3);
  assert.ok(allPostsSql.some((sql) => sql.includes("p.category = 'food'")));
  clearStoriesCache();
});

test('GET /stories/tag-counts: scopes day events query to category=events for partial index', async () => {
  clearTagCountsCache();
  const run = makeRecordingDb();
  const day = todayWarsaw();
  const res = await storiesRoutes.request(`/tag-counts?city=warszawa&day=${day}`, {}, { DB: run.db } as unknown as Env);
  clearTagCountsCache();
  assert.equal(res.status, 200);
  const dayQuery = run.queries.find((sql) => sql.includes('event_date = ?'));
  assert.ok(dayQuery);
  assert.ok(dayQuery.includes("AND category = 'events'"));
});

test('GET /stories/ and /stories/tags: cache tagCatalog in isolate', async () => {
  clearTagCountsCache();
  const bbox = 'sw_lat=52&sw_lng=20&ne_lat=53&ne_lng=22';
  const first = makeRecordingDb();
  const res1 = await storiesRoutes.request(`/?${bbox}&tags=muzyka`, {}, { DB: first.db } as unknown as Env);
  assert.equal(res1.status, 200);
  assert.equal(first.queries.filter((q) => q.includes('admin_tags') || q.includes('tag_order')).length, 2);

  const second = makeRecordingDb();
  const res2 = await storiesRoutes.request(`/?${bbox}&tags=muzyka`, {}, { DB: second.db } as unknown as Env);
  assert.equal(res2.status, 200);
  assert.equal(second.queries.filter((q) => q.includes('admin_tags') || q.includes('tag_order')).length, 0);

  const tagsRun = makeRecordingDb();
  const res3 = await storiesRoutes.request('/tags', {}, { DB: tagsRun.db } as unknown as Env);
  assert.equal(res3.status, 200);
  assert.equal(tagsRun.queries.length, 0);
  clearTagCountsCache();
});

test('GET /stories/tag-counts: returns empty outside [today-1d .. today+366d] without querying D1', async () => {
  clearTagCountsCache();
  const today = todayWarsaw();
  const tooOld = addDaysWarsaw(today, -2);
  const tooFar = addDaysWarsaw(today, 367);
  const run = makeRecordingDb();

  const oldRes = await storiesRoutes.request(`/tag-counts?city=warszawa&day=${tooOld}`, {}, { DB: run.db } as unknown as Env);
  assert.equal(oldRes.status, 200);
  assert.deepEqual(await oldRes.json(), { total: 0, counts: [] });

  const farRes = await storiesRoutes.request(`/tag-counts?city=warszawa&day=${tooFar}`, {}, { DB: run.db } as unknown as Env);
  assert.equal(farRes.status, 200);
  assert.deepEqual(await farRes.json(), { total: 0, counts: [] });
  assert.equal(run.queries.length, 0);

  const boundaryMin = addDaysWarsaw(today, -1);
  const boundaryMax = addDaysWarsaw(today, 366);
  const minRes = await storiesRoutes.request(`/tag-counts?city=warszawa&day=${boundaryMin}`, {}, { DB: run.db } as unknown as Env);
  const maxRes = await storiesRoutes.request(`/tag-counts?city=warszawa&day=${boundaryMax}`, {}, { DB: run.db } as unknown as Env);
  assert.equal(minRes.status, 200);
  assert.equal(maxRes.status, 200);
  assert.equal(run.queries.length, 4);
  clearTagCountsCache();
});

test('GET /stories/sources: returns static enabled providers with 0 D1 queries', async () => {
  const run = makeRecordingDb();
  const res = await storiesRoutes.request('/sources', {}, { DB: run.db } as unknown as Env);
  assert.equal(res.status, 200);
  assert.equal(run.queries.length, 0);
  const body = (await res.json()) as { sources: string[] };
  assert.ok(body.sources.includes('going'));
  assert.ok(body.sources.includes('kupbilecik'));
  assert.equal(body.sources.includes('getyourguide'), false);
});

test('GET /stories/tag-counts: caps cache at 200 entries and evicts oldest', async () => {
  clearTagCountsCache();
  const today = todayWarsaw();
  const days = Array.from({ length: 16 }, (_, i) => addDaysWarsaw(today, i - 1));
  const pairs = CITIES.flatMap((city) => days.map((day) => ({ city: city.id, day }))).slice(0, TAG_COUNTS_MAX_ENTRIES + 1);
  const run = makeRecordingDb();

  for (const pair of pairs) {
    const res = await storiesRoutes.request(`/tag-counts?city=${pair.city}&day=${pair.day}`, {}, { DB: run.db } as unknown as Env);
    assert.equal(res.status, 200);
  }
  const countAfterFill = run.queries.length;

  const newest = pairs[pairs.length - 1];
  await storiesRoutes.request(`/tag-counts?city=${newest.city}&day=${newest.day}`, {}, { DB: run.db } as unknown as Env);
  assert.equal(run.queries.length, countAfterFill);

  const oldest = pairs[0];
  await storiesRoutes.request(`/tag-counts?city=${oldest.city}&day=${oldest.day}`, {}, { DB: run.db } as unknown as Env);
  assert.equal(run.queries.length, countAfterFill + 2);
  clearTagCountsCache();
});

function makeAuthDb(lastSeen: number | null, executed: string[]): D1Database {
  const userRow = {
    id: 'u1',
    device_id: 'dev-12345678',
    session_token: 'tok-abc',
    role: 'user',
    created_at: 1,
    avatar_key: null,
    username: 'test',
    auth_provider: 'device',
    apple_id: null,
    google_id: null,
    last_seen: lastSeen,
  };
  return {
    prepare(sql: string) {
      return {
        bind() {
          return {
            async first() {
              executed.push(sql);
              if (sql.includes('FROM users WHERE session_token')) return userRow;
              return null;
            },
            async run() {
              executed.push(sql);
              return { meta: { changes: 1 } };
            },
          };
        },
      };
    },
  } as unknown as D1Database;
}

test('authenticate: throttles last_seen updates to once per hour', async () => {
  const freshQueries: string[] = [];
  const freshUser = await authenticate({
    env: { DB: makeAuthDb(Date.now() - 10 * 60_000, freshQueries) } as unknown as Env,
    req: { header: (name: string) => (name === 'Authorization' ? 'Bearer tok-abc' : undefined) },
  });
  assert.equal(freshUser?.id, 'u1');
  assert.equal(freshQueries.some((sql) => sql.startsWith('UPDATE users SET last_seen')), false);

  const staleQueries: string[] = [];
  const staleUser = await authenticate({
    env: { DB: makeAuthDb(Date.now() - 3_700_000, staleQueries) } as unknown as Env,
    req: { header: (name: string) => (name === 'Authorization' ? 'Bearer tok-abc' : undefined) },
  });
  assert.equal(staleUser?.id, 'u1');
  assert.equal(staleQueries.some((sql) => sql.startsWith('UPDATE users SET last_seen')), true);

  const nullQueries: string[] = [];
  const nullUser = await authenticate({
    env: { DB: makeAuthDb(null, nullQueries) } as unknown as Env,
    req: { header: (name: string) => (name === 'Authorization' ? 'Bearer tok-abc' : undefined) },
  });
  assert.equal(nullUser?.id, 'u1');
  assert.equal(nullQueries.some((sql) => sql.startsWith('UPDATE users SET last_seen')), true);
});
