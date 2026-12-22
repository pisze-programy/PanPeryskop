import { test } from 'node:test';
import assert from 'node:assert/strict';
import { clearStoriesCache, clearTagCountsCache, storiesRoutes, storyJson, TAG_COUNTS_MAX_ENTRIES } from '../src/api/stories';
import { authenticate } from '../src/api/auth';
import { CITIES } from '../src/admin/cities';
import { addDaysWarsaw, todayWarsaw, warsawLocalMs } from '../src/seed/core/dates';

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
  const dayQuery = run.queries.find((sql) => sql.includes('event_date >= ?'));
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

async function withMockedNow<T>(nowMs: number, fn: () => Promise<T>): Promise<T> {
  const origNow = Date.now;
  Date.now = () => nowMs;
  try {
    return await fn();
  } finally {
    Date.now = origNow;
  }
}

function makeCategorySplitDb(
  eventRows: Array<Record<string, unknown>>,
  liveRows: Array<Record<string, unknown>>,
  foodRows: Array<Record<string, unknown>>,
): { db: D1Database; queries: string[] } {
  const queries: string[] = [];
  const eventsById = new Map(eventRows.map((r) => [String(r.id), r]));
  const db = {
    prepare(sql: string) {
      let args: unknown[] = [];
      const stmt = {
        sql,
        bind(...b: unknown[]) {
          args = b;
          return stmt;
        },
        async all() {
          queries.push(sql);
          if (sql.includes('WHERE p.id IN (')) {
            const matched = args.map((id) => eventsById.get(String(id))).filter(Boolean);
            return { results: matched };
          }
          if (sql.includes("p.category = 'events'")) return { results: eventRows };
          if (sql.includes("p.category = 'live'")) return { results: liveRows };
          if (sql.includes("p.category = 'food'")) return { results: foodRows };
          return { results: [] };
        },
      };
      return stmt;
    },
    async batch(stmts: Array<{ all: () => Promise<unknown> }>) {
      return Promise.all(stmts.map((s) => s.all()));
    },
  } as unknown as D1Database;
  return { db, queries };
}

test('GET /stories: rejects >16 tiles on range and /calendar, quantizes bbox cache key, and caps zoomed-out live map', async () => {
  clearStoriesCache();
  clearTagCountsCache();
  const run = makeRecordingDb();
  const env = { DB: run.db } as unknown as Env;
  const poland = 'sw_lat=49.0&sw_lng=14.1&ne_lat=54.9&ne_lng=24.2';

  const rangeRes = await storiesRoutes.request(`/?${poland}&from=2026-12-01&to=2026-12-07`, {}, env);
  assert.equal(rangeRes.status, 400);
  assert.deepEqual(await rangeRes.json(), { error: 'Bounding box too large' });

  const calRes = await storiesRoutes.request(`/calendar?${poland}&from=2026-12-01&to=2026-12-07`, {}, env);
  assert.equal(calRes.status, 400);
  assert.deepEqual(await calRes.json(), { error: 'Bounding box too large' });
  assert.equal(run.queries.length, 0);

  const liveZoomedOut = await storiesRoutes.request(`/?${poland}&limit=200`, {}, env);
  assert.equal(liveZoomedOut.status, 200);
  const eventsSql = run.queries.find((sql) => sql.includes("p.category = 'events'"));
  assert.ok(eventsSql);
  assert.ok(eventsSql.includes('LIMIT 150'));
  assert.equal(eventsSql.includes('ORDER BY'), false);

  clearStoriesCache();
  const q1 = makeRecordingDb();
  await storiesRoutes.request('/?sw_lat=52.1001&sw_lng=20.9001&ne_lat=52.3001&ne_lng=21.1001', {}, { DB: q1.db } as unknown as Env);
  assert.ok(q1.queries.length > 0);
  const q2 = makeRecordingDb();
  await storiesRoutes.request('/?sw_lat=52.1049&sw_lng=20.9049&ne_lat=52.3049&ne_lng=21.1049', {}, { DB: q2.db } as unknown as Env);
  assert.equal(q2.queries.length, 0);
  clearStoriesCache();
});

test('GET /stories: 23:59 Warsaw keeps late-night events, live, and food even when 325 earlier events expired', async () => {
  clearStoriesCache();
  const day = '2026-12-05';
  const lateNowMs = Date.parse('2026-12-05T23:59:00+01:00');
  const expiredEvents = Array.from({ length: 325 }, (_, i) => ({
    ...row,
    id: `exp-${i}`,
    event_date: day,
    showtimes: '["18:00"]',
    views_count: 1000 - i,
  }));
  const liveEvents = Array.from({ length: 25 }, (_, i) => ({
    ...row,
    id: `late-ev-${i}`,
    event_date: day,
    showtimes: '["23:30"]',
    views_count: 50 - i,
  }));
  const livePost = { ...row, id: 'live-1', category: 'live', event_date: null, created_at: lateNowMs - 60_000, views_count: 5 };
  const foodPost = { ...row, id: 'food-1', category: 'food', event_date: null, created_at: lateNowMs - 60_000, views_count: 5 };

  const { db } = makeCategorySplitDb([...expiredEvents, ...liveEvents], [livePost], [foodPost]);
  await withMockedNow(lateNowMs, async () => {
    const res50 = await storiesRoutes.request('/?city=warszawa&limit=50', {}, { DB: db } as unknown as Env);
    assert.equal(res50.status, 200);
    const body50 = (await res50.json()) as { stories: Array<{ id: string }> };
    const lateIds50 = body50.stories.map((s) => s.id).filter((id) => id.startsWith('late-ev-'));
    assert.equal(lateIds50.length, 25);
    assert.ok(body50.stories.some((s) => s.id === 'live-1'));
    assert.ok(body50.stories.some((s) => s.id === 'food-1'));

    clearStoriesCache();
    const res1000 = await storiesRoutes.request('/?city=warszawa&limit=1000', {}, { DB: db } as unknown as Env);
    assert.equal(res1000.status, 200);
    const body1000 = (await res1000.json()) as { stories: Array<{ id: string }> };
    const lateIds1000 = body1000.stories.map((s) => s.id).filter((id) => id.startsWith('late-ev-'));
    assert.equal(lateIds1000.length, 25);
  });
  clearStoriesCache();
});

test('GET /stories: DST transitions 2027-03-28 and 2027-10-31 keep exact Warsaw liveness without 1h drift', async () => {
  clearStoriesCache();
  assert.equal(warsawLocalMs('2027-03-28', '20:00'), Date.parse('2027-03-28T20:00:00+02:00'));
  assert.equal(warsawLocalMs('2027-10-31', '20:00'), Date.parse('2027-10-31T20:00:00+01:00'));

  const springRows = [
    { ...row, id: 'sp-drop', event_date: '2027-03-28', showtimes: '["19:30"]' },
    { ...row, id: 'sp-keep', event_date: '2027-03-28', showtimes: '["20:00"]' },
  ];
  await withMockedNow(Date.parse('2027-03-28T20:45:00+02:00'), async () => {
    const { db } = makeCategorySplitDb(springRows, [], []);
    const res = await storiesRoutes.request('/?city=warszawa&day=2027-03-28', {}, { DB: db } as unknown as Env);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { stories: Array<{ id: string }> };
    assert.deepEqual(body.stories.map((s) => s.id), ['sp-keep']);
  });

  clearStoriesCache();
  const autumnRows = [
    { ...row, id: 'au-keep-1', event_date: '2027-10-31', showtimes: '["19:30"]' },
    { ...row, id: 'au-keep-2', event_date: '2027-10-31', showtimes: '["20:00"]' },
  ];
  await withMockedNow(Date.parse('2027-10-31T20:05:00+01:00'), async () => {
    const { db } = makeCategorySplitDb(autumnRows, [], []);
    const res = await storiesRoutes.request('/?city=warszawa&day=2027-10-31', {}, { DB: db } as unknown as Env);
    assert.equal(res.status, 200);
    const body = (await res.json()) as { stories: Array<{ id: string }> };
    assert.deepEqual(body.stories.map((s) => s.id).sort(), ['au-keep-1', 'au-keep-2']);
  });
  clearStoriesCache();
});

test('GET /stories?category=live queries only live category for both day=null and day=today', async () => {
  clearStoriesCache();
  const today = todayWarsaw();
  const livePost = { ...row, id: 'live-only', category: 'live', event_date: null, created_at: Date.now() - 60_000 };

  const nullRun = makeCategorySplitDb([row], [livePost], [{ ...row, id: 'food-x', category: 'food' }]);
  const nullRes = await storiesRoutes.request('/?city=warszawa&category=live', {}, { DB: nullRun.db } as unknown as Env);
  assert.equal(nullRes.status, 200);
  const nullBody = (await nullRes.json()) as { stories: Array<{ id: string }> };
  assert.deepEqual(nullBody.stories.map((s) => s.id), ['live-only']);
  assert.equal(nullRun.queries.every((sql) => sql.includes("p.category = 'live'")), true);

  clearStoriesCache();
  const todayRun = makeCategorySplitDb([row], [livePost], [{ ...row, id: 'food-x', category: 'food' }]);
  const todayRes = await storiesRoutes.request(`/?city=warszawa&day=${today}&category=live`, {}, { DB: todayRun.db } as unknown as Env);
  assert.equal(todayRes.status, 200);
  const todayBody = (await todayRes.json()) as { stories: Array<{ id: string }> };
  assert.deepEqual(todayBody.stories.map((s) => s.id), ['live-only']);
  assert.equal(todayRun.queries.every((sql) => sql.includes("p.category = 'live'")), true);
  clearStoriesCache();
});

test('GET /stories: preserves all zero-view restaurants on busy zoomed-out and zoomed-in days', async () => {
  clearStoriesCache();
  const poland = 'sw_lat=49&sw_lng=14&ne_lat=55&ne_lng=24';
  const day = '2026-12-31';
  const polandEvents = Array.from({ length: 150 }, (_, i) => ({
    ...row,
    id: `ev-pl-${i}`,
    event_date: day,
    views_count: i < 20 ? 5 : 0,
  }));
  const polandFood = Array.from({ length: 49 }, (_, i) => ({
    ...row,
    id: `food-pl-${i}`,
    category: 'food',
    event_date: null,
    tags: '["restauracje"]',
    views_count: i < 19 ? 1 : 0,
  }));

  const zoomedOutDb = makeCategorySplitDb(polandEvents, [], polandFood).db;
  const zoomedOutRes = await storiesRoutes.request(`/?${poland}&day=${day}&limit=1000`, {}, { DB: zoomedOutDb } as unknown as Env);
  assert.equal(zoomedOutRes.status, 200);
  const zoomedOutBody = (await zoomedOutRes.json()) as { stories: Array<{ id: string; category: string }> };
  assert.equal(zoomedOutBody.stories.length, 150);
  assert.equal(zoomedOutBody.stories.filter((s) => s.category === 'food').length, 49);
  assert.equal(zoomedOutBody.stories.filter((s) => s.category === 'events').length, 101);

  clearStoriesCache();
  const busyDay = '2026-12-12';
  const busyNowMs = Date.parse('2026-12-12T07:00:00+01:00');
  const wawEvents = Array.from({ length: 325 }, (_, i) => ({
    ...row,
    id: `ev-waw-${i}`,
    event_date: busyDay,
    showtimes: '["20:00"]',
    views_count: 5,
  }));
  const wawFood = Array.from({ length: 14 }, (_, i) => ({
    ...row,
    id: `food-waw-${i}`,
    category: 'food',
    event_date: null,
    tags: '["restauracje"]',
    views_count: 0,
  }));

  await withMockedNow(busyNowMs, async () => {
    const todayDb = makeCategorySplitDb(wawEvents, [], wawFood).db;
    const todayRes = await storiesRoutes.request(`/?city=warszawa&day=${busyDay}&limit=1000`, {}, { DB: todayDb } as unknown as Env);
    assert.equal(todayRes.status, 200);
    const todayBody = (await todayRes.json()) as { stories: Array<{ id: string; category: string }> };
    assert.equal(todayBody.stories.length, 300);
    assert.equal(todayBody.stories.filter((s) => s.category === 'food').length, 14);
    assert.equal(todayBody.stories.filter((s) => s.category === 'events').length, 286);

    clearStoriesCache();
    const futureDay = '2026-12-13';
    const futureEvents = wawEvents.map((e, i) => ({ ...e, id: `ev-fut-${i}`, event_date: futureDay }));
    const futureDb = makeCategorySplitDb(futureEvents, [], wawFood).db;
    const futureRes = await storiesRoutes.request(`/?city=warszawa&day=${futureDay}&limit=1000`, {}, { DB: futureDb } as unknown as Env);
    assert.equal(futureRes.status, 200);
    const futureBody = (await futureRes.json()) as { stories: Array<{ id: string; category: string }> };
    assert.equal(futureBody.stories.length, 300);
    assert.equal(futureBody.stories.filter((s) => s.category === 'food').length, 14);
    assert.equal(futureBody.stories.filter((s) => s.category === 'events').length, 286);
  });

  clearStoriesCache();
  const manyFood = Array.from({ length: 120 }, (_, i) => ({
    ...row,
    id: `food-many-${i}`,
    category: 'food',
    event_date: null,
    tags: '["restauracje"]',
    views_count: 0,
  }));
  const foodOnlyDb = makeCategorySplitDb([], [], manyFood).db;
  const foodOnlyRes = await storiesRoutes.request(`/?${poland}&day=${day}&tags=restauracje&limit=1000`, {}, { DB: foodOnlyDb } as unknown as Env);
  assert.equal(foodOnlyRes.status, 200);
  const foodOnlyBody = (await foodOnlyRes.json()) as { stories: Array<{ category: string }> };
  assert.equal(foodOnlyBody.stories.length, 120);

  clearStoriesCache();
  const balancedDb = makeCategorySplitDb(polandEvents, [], manyFood).db;
  const balancedRes = await storiesRoutes.request(`/?${poland}&day=${day}&limit=1000`, {}, { DB: balancedDb } as unknown as Env);
  assert.equal(balancedRes.status, 200);
  const balancedBody = (await balancedRes.json()) as { stories: Array<{ category: string }> };
  assert.equal(balancedBody.stories.length, 150);
  assert.equal(balancedBody.stories.filter((s) => s.category === 'food').length, 75);
  assert.equal(balancedBody.stories.filter((s) => s.category === 'events').length, 75);
  clearStoriesCache();
});
