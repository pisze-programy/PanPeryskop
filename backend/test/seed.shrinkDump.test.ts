import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

interface ShrinkResult {
  mode: 'default' | 'fresh-seed';
  dbPath: string;
  beforeCounts: Record<string, number>;
  afterCounts: Record<string, number>;
  droppedTables: string[];
  droppedIndexes: string[];
  applied0083: string[];
  applied0084: string[];
  applied0085: string[];
  applied0086: string[];
  sizeBeforeVacuumBytes: number;
  sizeAfterVacuumBytes: number;
  foreignKeyViolations: number;
}

interface ExportResult {
  sql: string;
  statements: string[];
  schemaStatements: string[];
  indexStatements: string[];
  tableChunks: Array<{ name: string; rowCount: number; indexCount: number; totalEstimatedWrites: number }>;
  totalEstimatedWrites: number;
}

interface DailyChunk {
  day: number;
  filename: string;
  sql: string;
  statements: string[];
  estimatedWrites: number;
  statementCount: number;
  tables: string[];
}

interface ShrinkReport {
  mode: 'default' | 'fresh-seed';
  sqliteBytes: { beforeVacuum: number; afterVacuum: number };
  droppedTables: string[];
  droppedIndexes: string[];
  applied0083: string[];
  applied0084: string[];
  applied0085: string[];
  applied0086: string[];
  foreignKeyViolations: number;
  tables: Record<string, { before: number; after: number; indexCount: number; estimatedWrites: number }>;
  totalEstimatedWrites: number;
  dailyFiles: Array<{ day: number; filename: string; estimatedWrites: number; tables: string[] }>;
}

interface ShrinkModule {
  estimateRowWrites: (rowCount: number, indexCount: number) => number;
  shrinkSqliteDump: (options: {
    inputPath?: string;
    inputSql?: string;
    workDbPath?: string;
    freshSeed?: boolean;
    keepDays?: number;
    nowMs?: number;
  }) => ShrinkResult;
  exportCleanSql: (dbOrPath: string | DatabaseSync, options?: { maxStatementBytes?: number; maxRowsPerInsert?: number }) => ExportResult;
  splitForFreeTier: (source: string | DatabaseSync | ExportResult, options?: { maxWritesPerDay?: number; maxStatementBytes?: number }) => DailyChunk[];
  shrinkDumpToDir: (options: {
    inputPath: string;
    outDir: string;
    freshSeed?: boolean;
    keepDays?: number;
    maxWritesPerDay?: number;
    nowMs?: number;
  }) => ShrinkReport;
}

const DAY_MS = 86_400_000;
const NOW_MS = Date.parse('2026-11-30T12:00:00Z');
const MAX_STATEMENT_BYTES = 90_000;
const MIGRATIONS_DIR = path.join(import.meta.dirname, '..', 'migrations');

async function loadShrinkModule(): Promise<ShrinkModule> {
  const url = new URL('../scripts/shrink-d1-dump.mjs', import.meta.url).href;
  return (await import(url)) as ShrinkModule;
}

function listMigrationsUpTo0082(): string[] {
  return fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((file) => file.endsWith('.sql') && file < '0083_')
    .sort();
}

function applyMigrationsUpTo0082(db: DatabaseSync): string[] {
  const files = listMigrationsUpTo0082();
  db.exec(`
    CREATE TABLE d1_migrations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT UNIQUE,
      applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL
    );
    CREATE TABLE _cf_KV (key TEXT PRIMARY KEY, value BLOB);
  `);
  const insertMigration = db.prepare('INSERT INTO d1_migrations (name) VALUES (?)');
  for (const file of files) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
    insertMigration.run(file);
  }
  return files;
}

function seedUsersAndRedirects(db: DatabaseSync): void {
  db.prepare(
    "INSERT INTO users (id, device_id, session_token, role, created_at) VALUES ('u_active','dev-1','tok-1','user',?),('u_other','dev-2','tok-2','user',?)",
  ).run(NOW_MS - 50 * DAY_MS, NOW_MS - 40 * DAY_MS);

  const insertToken = db.prepare(
    `INSERT INTO redirect_tokens (token, kind, target_url, target_host, created_at, expires_at, active, hits)
     VALUES (?, ?, ?, ?, ?, ?, 1, 0)`,
  );
  insertToken.run('tok_active', 'flight', 'https://ryanair.com/pl', 'ryanair.com', NOW_MS - DAY_MS, NOW_MS + 5 * DAY_MS);
  for (let i = 0; i < 5; i++) {
    insertToken.run(
      `tok_exp_${i}`,
      'flight',
      `https://ryanair.com/old/${i}`,
      'ryanair.com',
      NOW_MS - 20 * DAY_MS,
      NOW_MS - DAY_MS,
    );
  }
}

function seedPostsAndChildren(db: DatabaseSync): void {
  const insertPost = db.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date, geo_locked, tags_locked, time_locked, sold_out_locked)
     VALUES (?, 'u_active', 'photo', 52.23, 21.01, ?, 'approved', ?, ?, ?, ?, 0, 0, 0)`,
  );

  for (let i = 0; i < 3; i++) {
    insertPost.run(`p_exp_${i}`, `Past event ${i}`, NOW_MS - 25 * DAY_MS, 'events', '2026-11-10', 0);
  }
  insertPost.run('p_exp_locked', 'Locked past event', NOW_MS - 25 * DAY_MS, 'events', '2026-11-10', 1);

  for (let i = 0; i < 12; i++) {
    const desc = `Koncert ${i}; Łódź -- 'live' sqlite_sequence\nDruga linia`;
    insertPost.run(`p_act_${i}`, desc, NOW_MS - DAY_MS, 'events', '2026-12-01', 0);
  }
  insertPost.run('p_food_1', 'Michelin bistro', NOW_MS - 60 * DAY_MS, 'food', null, 0);
  insertPost.run('p_food_2', 'Bib Gourmand', NOW_MS - 60 * DAY_MS, 'food', null, 0);

  db.prepare("INSERT INTO views (user_id, post_id, created_at) VALUES ('u_other','p_exp_0',?),('u_other','p_act_0',?)").run(NOW_MS, NOW_MS);
  db.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES ('u_other','p_exp_1',?),('u_other','p_act_1',?)").run(NOW_MS, NOW_MS);
  db.prepare("INSERT INTO dislikes (user_id, post_id, created_at) VALUES ('u_other','p_exp_2',?),('u_other','p_act_2',?)").run(NOW_MS, NOW_MS);
  db.prepare("INSERT INTO shares (post_id, user_id, created_at) VALUES ('p_exp_0','u_other',?),('p_act_0','u_other',?)").run(NOW_MS, NOW_MS);
  db.prepare(
    "INSERT INTO reports (id, post_id, reporter_user_id, reason, status, created_at) VALUES ('rep_exp','p_exp_0','u_other','spam','open',?),('rep_act','p_act_0','u_other','spam','open',?)",
  ).run(NOW_MS, NOW_MS);
}

function seedPipelineTables(db: DatabaseSync): void {
  const oldMs = NOW_MS - 25 * DAY_MS;
  const activeMs = NOW_MS - 2 * DAY_MS;

  db.prepare(
    "INSERT INTO seed_batches (id, day, run_type, status, created_at, updated_at) VALUES ('b_old','2026-11-01','cron','done',?,?),('b_act','2026-11-29','cron','done',?,?)",
  ).run(oldMs, oldMs, activeMs, activeMs);
  db.prepare(
    "INSERT INTO seed_units (id, day, batch_id, provider, slice, executor, status, created_at, updated_at) VALUES ('u_old','2026-11-01','b_old','going','waw','vps','done',?,?),('u_act','2026-11-29','b_act','going','waw','vps','done',?,?)",
  ).run(oldMs, oldMs, activeMs, activeMs);
  db.prepare(
    `INSERT INTO seed_raw (id, day, batch_id, unit_id, provider, external_id, title, title_tokens, raw_venue, start_min, content_hash, status, created_at, updated_at)
     VALUES ('r_old','2026-11-01','b_old','u_old','going','g-old','Old','old','Club',1200,'h1','done',?,?),
            ('r_act','2026-11-29','b_act','u_act','going','g-act','Active','active','Club',1200,'h2','done',?,?)`,
  ).run(oldMs, oldMs, activeMs, activeMs);
  db.prepare(
    "INSERT INTO reconciliation_failures (id, day, batch_id, provider, external_id, reason, snapshot, created_at) VALUES ('rf_old','2026-11-01','b_old','going','g-old','dup','{}',?),('rf_act','2026-11-29','b_act','going','g-act','dup','{}',?)",
  ).run(oldMs, activeMs);
  db.prepare(
    "INSERT INTO seed_runs (id, run_type, day, provider, transport, created_at, batch_id) VALUES ('run_old','cron','2026-11-01','going','fetch',?,'b_old'),('run_act','cron','2026-11-29','going','fetch',?,'b_act')",
  ).run(oldMs, activeMs);
  db.prepare(
    "INSERT INTO seed_days (day, gen, reconciling, updated_at) VALUES ('2026-11-01',1,0,?),('2026-11-29',1,0,?)",
  ).run(oldMs, activeMs);
}

function seedCachesTelemetryAndDeadTables(db: DatabaseSync, largePayload: string): void {
  db.prepare("INSERT INTO flight_cache (cache_key, payload, expires_at) VALUES ('fc_old','{}',?),('fc_act','{}',?)").run(NOW_MS - DAY_MS, NOW_MS + DAY_MS);
  db.prepare("INSERT INTO stay_cache (cache_key, payload, expires_at) VALUES ('sc_old','{}',?),('sc_big',?,?)").run(NOW_MS - DAY_MS, largePayload, NOW_MS + DAY_MS);
  db.prepare("INSERT INTO image_cache (cache_key, payload, expires_at) VALUES ('ic_old','{}',?),('ic_act','{}',?)").run(NOW_MS - DAY_MS, NOW_MS + DAY_MS);

  db.prepare(
    "INSERT INTO viator_city_cache (cache_key, destination_id, window_start, window_end, total, pages, fetched_at) VALUES ('vk_old',1,'2026-11-01','2026-11-20',1,1,?),('vk_act',2,'2026-11-29','2026-12-05',1,1,?)",
  ).run(NOW_MS, NOW_MS);
  db.prepare(
    "INSERT INTO viator_products (cache_key, product_code, position, title, product_url, fetched_at) VALUES ('vk_old','P1',0,'Old tour','https://viator.com/1',?),('vk_act','P2',0,'Active tour','https://viator.com/2',?)",
  ).run(NOW_MS, NOW_MS);

  db.prepare("INSERT INTO client_errors (id, error_type, created_at) VALUES ('ce_old','net',?),('ce_act','net',?)").run(NOW_MS - 40 * DAY_MS, NOW_MS - DAY_MS);
  db.prepare("INSERT INTO admin_login_attempts (ip, attempted_at, success) VALUES ('1.1.1.1',?,0),('2.2.2.2',?,1)").run(NOW_MS - 40 * DAY_MS, NOW_MS - DAY_MS);
  db.prepare("INSERT INTO click_events (id, token, kind, target_host, created_at) VALUES ('ck_old','revolut','banner','revolut.com',?),('ck_act','revolut','banner','revolut.com',?)").run(NOW_MS - 100 * DAY_MS, NOW_MS - DAY_MS);
  db.prepare("INSERT INTO auth_events (id, event, created_at) VALUES ('ae_old','login',?),('ae_act','login',?)").run(NOW_MS - 100 * DAY_MS, NOW_MS - DAY_MS);
  db.prepare(
    "INSERT INTO travel_events (provider, external_id, title, lat, lng, city, country, start_ms, tag, created_at, updated_at) VALUES ('espn','old-1','Old match',41.9,12.5,'Rome','IT',?,'pilka-nozna',?,?),('espn','act-1','Future match',41.9,12.5,'Rome','IT',?,'pilka-nozna',?,?)",
  ).run(NOW_MS - 10 * DAY_MS, NOW_MS, NOW_MS, NOW_MS + 5 * DAY_MS, NOW_MS, NOW_MS);
  db.prepare("INSERT INTO seed_digest_incomplete (day, sent_at) VALUES ('2026-10-01',?),('2026-11-25',?)").run(NOW_MS, NOW_MS);

  db.prepare(
    `INSERT INTO content_docs (slug, origin_id, kind, bytes, updated_at, hash) VALUES
      ('tanie-loty-z-warszawy','waw','origin',100,?,'h1'),
      ('tanie-loty-z-warszawy/pazdziernik-2026','waw','month',100,?,'h2'),
      ('tanie-loty-do-rzymu-z-warszawy/styczen-2026','waw','deal',100,?,'h3'),
      ('tanie-loty-z-warszawy/listopad-2026','waw','month',100,?,'h4'),
      ('tanie-loty-do-rzymu-z-warszawy/grudzien-2026','waw','deal',100,?,'h5')`,
  ).run(NOW_MS, NOW_MS, NOW_MS, NOW_MS, NOW_MS);
  db.prepare("INSERT INTO content_pages (origin_id, slug, generated_at, updated_at) VALUES ('waw','tanie-loty-z-warszawy',?,?)").run(NOW_MS, NOW_MS);

  db.prepare("INSERT INTO grid_cells (id, lat, lng, heat) VALUES ('g1',52.2,21.0,1)").run();
  db.prepare("INSERT INTO media_requests (id, user_id, lat, lng, created_at) VALUES ('mr1','u_active',52.2,21.0,?)").run(NOW_MS);
  db.prepare("INSERT INTO seed_digest (day, provider, status, reported_at) VALUES ('2026-11-01','going','ok',?)").run(NOW_MS);
  db.prepare("INSERT INTO seed_digest_done (day, sent_at) VALUES ('2026-11-01',?)").run(NOW_MS);
  db.prepare("INSERT INTO _cf_KV (key, value) VALUES ('k', X'0102')").run();
}

function buildSyntheticDumpSql(mod: ShrinkModule, largePayload: string): { dumpSql: string; migrationCount: number } {
  const db = new DatabaseSync(':memory:');
  try {
    const files = applyMigrationsUpTo0082(db);
    seedUsersAndRedirects(db);
    seedPostsAndChildren(db);
    seedPipelineTables(db);
    seedCachesTelemetryAndDeadTables(db, largePayload);

    const raw = mod.exportCleanSql(db, { maxStatementBytes: 500_000 });
    const dumpSql = [
      'PRAGMA defer_foreign_keys=TRUE;',
      'BEGIN TRANSACTION;',
      raw.sql,
      'DELETE FROM sqlite_sequence;',
      `INSERT INTO "sqlite_sequence" VALUES('d1_migrations',${files.length});`,
      'COMMIT;',
    ].join('\n');
    return { dumpSql, migrationCount: files.length };
  } finally {
    db.close();
  }
}

function assertAllStatementsUnderLimit(statements: string[], maxBytes: number): void {
  for (const stmt of statements) {
    assert.ok(Buffer.byteLength(stmt, 'utf8') <= maxBytes, `statement exceeded ${maxBytes} bytes`);
  }
}

function countRows(db: DatabaseSync, table: string): number {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM "${table}"`).get() as { count: number };
  return Number(row.count);
}

function hasTable(db: DatabaseSync, table: string): boolean {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  return Boolean(row);
}

function hasIndex(db: DatabaseSync, name: string): boolean {
  const row = db.prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'index' AND name = ?").get(name);
  return Boolean(row);
}

function assertCleanedDatabaseState(db: DatabaseSync, migrationCount: number, largePayload: string): void {
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);

  const tokens = db
    .prepare('SELECT token FROM redirect_tokens ORDER BY token')
    .all()
    .map((r) => String(r.token));
  assert.deepEqual(tokens, ['airalo', 'airhelp', 'revolut', 'saily', 'tok_active']);

  assert.equal(countRows(db, 'posts'), 15);
  assert.equal(countRows(db, 'views'), 1);
  assert.equal(countRows(db, 'likes'), 1);
  assert.equal(countRows(db, 'dislikes'), 1);
  assert.equal(countRows(db, 'shares'), 1);
  assert.equal(countRows(db, 'reports'), 1);

  assert.equal(countRows(db, 'seed_batches'), 1);
  assert.equal(countRows(db, 'seed_units'), 1);
  assert.equal(countRows(db, 'seed_raw'), 1);
  assert.equal(countRows(db, 'reconciliation_failures'), 1);
  assert.equal(countRows(db, 'seed_runs'), 1);
  assert.equal(countRows(db, 'seed_days'), 1);

  assert.equal(countRows(db, 'flight_cache'), 1);
  assert.equal(countRows(db, 'stay_cache'), 1);
  assert.equal(countRows(db, 'image_cache'), 1);
  assert.equal(countRows(db, 'viator_city_cache'), 1);
  assert.equal(countRows(db, 'viator_products'), 1);

  assert.equal(countRows(db, 'client_errors'), 1);
  assert.equal(countRows(db, 'admin_login_attempts'), 1);
  assert.equal(countRows(db, 'click_events'), 1);
  assert.equal(countRows(db, 'auth_events'), 1);
  assert.equal(countRows(db, 'travel_events'), 1);
  assert.equal(countRows(db, 'seed_digest_incomplete'), 1);
  assert.equal(countRows(db, 'content_docs'), 3);

  assert.equal(countRows(db, 'd1_migrations'), migrationCount + 4);

  const bigRow = db.prepare("SELECT payload FROM stay_cache WHERE cache_key = 'sc_big'").get() as { payload: string };
  assert.equal(bigRow.payload, largePayload);

  assert.equal(hasTable(db, 'grid_cells'), false);
  assert.equal(hasTable(db, 'media_requests'), false);
  assert.equal(hasTable(db, 'seed_digest'), false);
  assert.equal(hasTable(db, 'seed_digest_done'), false);
  assert.equal(hasTable(db, '_cf_KV'), false);

  assert.equal(hasIndex(db, 'idx_seed_raw_hash'), false);
  assert.equal(hasIndex(db, 'idx_seed_raw_venue'), false);
  assert.equal(hasIndex(db, 'idx_posts_status'), false);
  assert.equal(hasIndex(db, 'idx_posts_bbox'), false);
  assert.equal(hasIndex(db, 'idx_posts_event_date'), false);
  assert.equal(hasIndex(db, 'idx_posts_approved_events_day_geo'), false);

  assert.equal(hasIndex(db, 'idx_posts_approved_food_geo'), true);
  assert.equal(hasIndex(db, 'idx_posts_approved_events_tile_day'), true);
  assert.equal(hasIndex(db, 'idx_posts_approved_live_created'), true);
  assert.equal(hasIndex(db, 'idx_posts_rejected'), true);
  assert.equal(hasIndex(db, 'idx_users_session_token'), true);
  assert.equal(hasIndex(db, 'idx_views_post'), true);
  assert.equal(hasIndex(db, 'idx_likes_post'), true);
  assert.equal(hasIndex(db, 'idx_dislikes_post'), true);
  assert.equal(hasIndex(db, 'idx_recon_failures_batch'), true);
  assert.equal(hasIndex(db, 'idx_recon_failures_created'), true);
  assert.equal(hasIndex(db, 'idx_seed_units_batch'), true);
  assert.equal(hasIndex(db, 'idx_travel_events_start'), true);
  assert.equal(hasIndex(db, 'idx_travel_events_tag_start'), true);

  const nullTiles = db.prepare('SELECT COUNT(*) AS n FROM posts WHERE geo_tile IS NULL').get() as { n: number };
  assert.equal(nullTiles.n, 0);
  const samplePost = db.prepare("SELECT geo_tile FROM posts WHERE id = 'p_act_0'").get() as { geo_tile: string };
  assert.equal(samplePost.geo_tile, '104:42');

  const pageRow = db.prepare("SELECT template_version FROM content_pages WHERE origin_id = 'waw'").get() as { template_version: number };
  assert.equal(pageRow.template_version, 0);
}

function verifySequentialDailyImport(
  chunks: DailyChunk[],
  maxWritesPerDay: number,
  migrationCount: number,
  largePayload: string,
): void {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    applyAndVerifyDailyChunks(db, chunks, maxWritesPerDay);
    assertCleanedDatabaseState(db, migrationCount, largePayload);
  } finally {
    db.close();
  }
}

function applyAndVerifyDailyChunks(db: DatabaseSync, chunks: DailyChunk[], maxWritesPerDay: number): void {
  for (const chunk of chunks) {
    assert.ok(chunk.estimatedWrites <= maxWritesPerDay, `${chunk.filename} exceeded ${maxWritesPerDay}`);
    assertAllStatementsUnderLimit(chunk.statements, MAX_STATEMENT_BYTES);
    db.exec(chunk.sql);
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  }
}

function verifyDailyFilesOnDisk(outDir: string, dailyFiles: ShrinkReport['dailyFiles'], maxWrites: number): void {
  for (const daily of dailyFiles) {
    assert.ok(fs.existsSync(path.join(outDir, daily.filename)));
    assert.ok(daily.estimatedWrites <= maxWrites);
  }
}

test('estimateRowWrites multiplies rows by 1 plus indexCount', async () => {
  const mod = await loadShrinkModule();
  assert.equal(mod.estimateRowWrites(0, 8), 0);
  assert.equal(mod.estimateRowWrites(-5, 3), 0);
  assert.equal(mod.estimateRowWrites(10, 0), 10);
  assert.equal(mod.estimateRowWrites(10, 9), 100);
  assert.equal(mod.estimateRowWrites(4, 2), 12);
});

test('shrinkSqliteDump, exportCleanSql, and splitForFreeTier preserve banners/active data and re-import cleanly', async () => {
  const mod = await loadShrinkModule();
  const largePayload = `{"data":"${'Łódź-hotel-payload-'.repeat(6500)}"}`;
  assert.ok(Buffer.byteLength(largePayload, 'utf8') > 120_000);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-shrink-test-'));
  const dumpPath = path.join(tmpDir, 'backup.sql');
  const workDbPath = path.join(tmpDir, 'work.sqlite');
  try {
    const { dumpSql, migrationCount } = buildSyntheticDumpSql(mod, largePayload);
    fs.writeFileSync(dumpPath, dumpSql, 'utf8');

    const shrunk = mod.shrinkSqliteDump({ inputPath: dumpPath, workDbPath, keepDays: 7, nowMs: NOW_MS });
    assert.equal(shrunk.foreignKeyViolations, 0);
    assert.equal(shrunk.droppedTables.length, 4);
    assert.deepEqual(shrunk.droppedIndexes.sort(), ['idx_seed_raw_hash', 'idx_seed_raw_venue']);
    assert.equal(shrunk.applied0083.length, 8);
    assert.deepEqual(shrunk.applied0084, ['idx_travel_events_start', 'idx_travel_events_tag_start']);
    assert.deepEqual(shrunk.applied0085, [
      'idx_posts_status',
      'idx_posts_bbox',
      'idx_posts_event_date',
      'idx_posts_approved_events_day_geo',
    ]);
    assert.deepEqual(shrunk.applied0086, [
      'posts.geo_tile',
      'idx_posts_approved_events_day_geo',
      'idx_posts_approved_events_tile_day',
      'idx_posts_approved_live_created',
      'idx_posts_rejected',
      'idx_users_session_token',
    ]);
    assert.ok(shrunk.sizeAfterVacuumBytes <= shrunk.sizeBeforeVacuumBytes);

    const exported = mod.exportCleanSql(shrunk.dbPath, { maxStatementBytes: MAX_STATEMENT_BYTES });
    assertAllStatementsUnderLimit(exported.statements, MAX_STATEMENT_BYTES);

    const cleanDb = new DatabaseSync(':memory:');
    cleanDb.exec('PRAGMA foreign_keys = ON;');
    cleanDb.exec(exported.sql);
    assertCleanedDatabaseState(cleanDb, migrationCount, largePayload);
    cleanDb.close();

    const maxWritesPerDay = 300;
    const chunks = mod.splitForFreeTier(exported, { maxWritesPerDay, maxStatementBytes: MAX_STATEMENT_BYTES });
    assert.ok(chunks.length >= 2, `expected multiple daily chunks, got ${chunks.length}`);
    assert.ok(chunks[0].tables.includes('d1_migrations'));
    assert.ok(chunks[0].tables.includes('redirect_tokens'));
    verifySequentialDailyImport(chunks, maxWritesPerDay, migrationCount, largePayload);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('shrinkSqliteDump fails loudly when foreign key violations exist', async () => {
  const mod = await loadShrinkModule();
  const brokenSql = `
    CREATE TABLE users (id TEXT PRIMARY KEY);
    CREATE TABLE posts (id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES users(id));
    INSERT INTO posts (id, user_id) VALUES ('p1', 'missing_user');
  `;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-shrink-fk-'));
  try {
    assert.throws(
      () => mod.shrinkSqliteDump({ inputSql: brokenSql, workDbPath: path.join(tmpDir, 'bad.sqlite'), nowMs: NOW_MS }),
      /Foreign key check failed/,
    );
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('CLI shrink-d1-dump.mjs writes clean-all.sql, daily chunks, and report.json', async () => {
  const mod = await loadShrinkModule();
  const scriptPath = path.join(import.meta.dirname, '..', 'scripts', 'shrink-d1-dump.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-shrink-cli-'));
  const inputPath = path.join(tmpDir, 'backup.sql');
  const outDir = path.join(tmpDir, 'out');
  try {
    const { dumpSql } = buildSyntheticDumpSql(mod, '{"ok":true}');
    fs.writeFileSync(inputPath, dumpSql, 'utf8');

    const stdout = execFileSync(
      process.execPath,
      [
        scriptPath,
        '--input',
        inputPath,
        '--out-dir',
        outDir,
        '--keep-days',
        '7',
        '--max-writes-per-day',
        '300',
        '--now-ms',
        String(NOW_MS),
      ],
      { encoding: 'utf8' },
    );
    assert.match(stdout, /Shrunk SQLite/);
    assert.ok(fs.existsSync(path.join(outDir, 'clean-all.sql')));
    assert.ok(fs.existsSync(path.join(outDir, 'report.json')));

    const diskReport = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8')) as ShrinkReport;
    assert.equal(diskReport.mode, 'default');
    assert.equal(diskReport.foreignKeyViolations, 0);
    assert.ok(diskReport.dailyFiles.length >= 2);
    verifyDailyFilesOnDisk(outDir, diskReport.dailyFiles, 300);
    assert.equal(diskReport.tables.redirect_tokens.after, 5);
    assert.equal(diskReport.tables.posts.before, 18);
    assert.equal(diskReport.tables.posts.after, 15);
    assert.ok(diskReport.sqliteBytes.afterVacuum > 0);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

const FRESH_SEED_WIPED_TABLES = [
  'seed_raw',
  'seed_units',
  'seed_batches',
  'seed_runs',
  'seed_days',
  'seed_cadence',
  'seed_digest_incomplete',
  'reconciliation_failures',
  'flight_cache',
  'stay_cache',
  'viator_city_cache',
  'viator_products',
  'viator_destinations',
  'image_cache',
  'mk_session',
  'travel_events',
  'route_days',
  'content_pages',
  'content_docs',
  'click_events',
  'auth_events',
  'client_errors',
  'admin_login_attempts',
];

function seedFreshSeedUsersAndStaticTables(db: DatabaseSync): void {
  db.prepare(
    `INSERT INTO users (id, device_id, session_token, role, created_at) VALUES
      ('u-seed', 'legacy-seed-dev', 'tok-seed-1', 'user', ?),
      ('seed_prod_nanoid', 'panperyskop-seed', 'tok-seed-2', 'user', ?)`,
  ).run(NOW_MS - 30 * DAY_MS, NOW_MS - 30 * DAY_MS);

  db.prepare("INSERT INTO banned_devices (device_id, reason, banned_at) VALUES ('dev-banned', 'abuse', ?)").run(NOW_MS);
  db.prepare("INSERT INTO admin_tags (id, label, created_at) VALUES ('tag_custom', 'Custom', ?)").run(NOW_MS);
  db.prepare("INSERT INTO tag_order (tag_id, position) VALUES ('muzyka', 1), ('tag_custom', 2)").run();
  db.prepare(
    "INSERT INTO event_blacklist (id, pattern, active, created_at) VALUES ('bl_custom', 'bad organizer', 1, ?)",
  ).run(NOW_MS);

  db.prepare(
    `INSERT INTO venues (id, name, aliases, lat, lng, city, sources, hit_count, first_seen, last_seen, created_at) VALUES
      ('v_geo', 'Klub Tama', '[]', 52.4032, 16.9222, 'poznan', '{}', 0, ?, ?, ?),
      ('v_hits', 'Pending Club', '[]', NULL, NULL, 'warszawa', '{}', 3, ?, ?, ?),
      ('v_stub', 'Empty Stub', '[]', NULL, NULL, 'krakow', '{}', 0, ?, ?, ?)`,
  ).run(NOW_MS, NOW_MS, NOW_MS, NOW_MS, NOW_MS, NOW_MS, NOW_MS, NOW_MS, NOW_MS);

  db.prepare(
    `INSERT INTO travel_cities (id, name, name_pl, country, country_code, lat, lng, band_rank, cost_usd, population, airports, image_url, image_large_url, nearby, next, similar, facts, updated_at)
     VALUES ('rome', 'Rome', 'Rzym', 'Italy', 'IT', 41.9, 12.5, 1, 90, 2800000, '["FCO"]', 'https://img/1', 'https://img/2', '[]', '[]', '[]', '{}', ?)`,
  ).run(NOW_MS);
  db.prepare(
    "INSERT INTO city_season (city_id, month, nights, idx, temp_c, precip_mm, sun, weather) VALUES ('rome', 5, 1000, 1.2, 22.5, 40.0, 9.0, 0)",
  ).run();
}

function seedFreshSeedRegeneratableTables(db: DatabaseSync): void {
  db.prepare("INSERT INTO seed_cadence (key, value) VALUES ('last_seed_day', '2026-11-30')").run();
  db.prepare("INSERT INTO mk_session (id, token, exp) VALUES (1, 'jwt-tok', ?)").run(NOW_MS + DAY_MS);
  db.prepare(
    "INSERT INTO viator_destinations (destination_id, name, type, updated_at) VALUES (511, 'Rome', 'CITY', ?)",
  ).run(NOW_MS);
  db.prepare(
    "INSERT INTO route_days (origin, dest, carrier, horizon_start, horizon_days, mask, fetched_at) VALUES ('WAW', 'FCO', 'FR', ?, 90, '1111111', ?)",
  ).run(NOW_MS, NOW_MS);
}

function seedFreshSeedPostsAndChildren(db: DatabaseSync): void {
  const insertPost = db.prepare(
    `INSERT INTO posts (id, user_id, type, lat, lng, description, status, created_at, category, event_date, external_id, geo_locked, tags_locked, time_locked, sold_out_locked)
     VALUES (?, ?, 'photo', 52.23, 21.01, ?, 'approved', ?, ?, ?, ?, ?, 0, 0, 0)`,
  );

  insertPost.run('p_user_live', 'u_active', 'User photo', NOW_MS, 'live', null, null, 0);
  insertPost.run('p_user_ev', 'u_other', 'User event', NOW_MS, 'events', '2026-12-10', null, 0);
  insertPost.run('p_fb', 'seed_prod_nanoid', 'Facebook party', NOW_MS, 'events', '2026-12-05', 'facebook-1001', 0);
  insertPost.run('p_mtp', 'u-seed', 'MTP fair', NOW_MS, 'events', '2026-12-06', 'mtp-pyrkon-2026-12-06', 0);
  insertPost.run('p_locked_legacy', 'u-seed', 'Locked cinema', NOW_MS, 'events', '2026-11-10', 'multikino-lock-1', 1);
  insertPost.run('p_locked_prod', 'seed_prod_nanoid', 'Locked concert', NOW_MS, 'events', '2026-12-02', 'going-lock-2', 1);
  insertPost.run('p_food_michelin', 'seed_prod_nanoid', 'Muga', NOW_MS, 'food', null, 'restaurant-muga', 0);

  const autoSources = [
    ['p_auto_helios', 'u-seed', 'helios-1', '2026-12-02'],
    ['p_auto_mk', 'seed_prod_nanoid', 'multikino-1', '2026-12-03'],
    ['p_auto_cc', 'seed_prod_nanoid', 'cinemacity-1', '2026-11-01'],
    ['p_auto_kup', 'u-seed', 'kupbilecik-1', '2026-12-04'],
    ['p_auto_ev', 'seed_prod_nanoid', 'eventim-1', '2026-12-05'],
    ['p_auto_eb', 'seed_prod_nanoid', 'ebilet-1', '2026-12-06'],
    ['p_auto_go', 'seed_prod_nanoid', 'going-1', '2026-12-07'],
    ['p_auto_luma', 'u-seed', 'luma-1', '2026-12-08'],
    ['p_auto_mu', 'seed_prod_nanoid', 'meetup-1', '2026-12-09'],
    ['p_auto_tm', 'seed_prod_nanoid', 'ticketmaster-1', '2026-12-10'],
    ['p_auto_ra', 'seed_prod_nanoid', 'ra-1', '2026-12-11'],
    ['p_auto_mp', 'seed_prod_nanoid', 'maratonypolskie-1', '2026-12-12'],
  ];
  for (const [id, userId, extId, day] of autoSources) {
    insertPost.run(id, userId, `Auto ${extId}`, NOW_MS, 'events', day, extId, 0);
  }

  db.prepare("INSERT INTO views (user_id, post_id, created_at) VALUES ('u_other','p_fb',?),('u_other','p_auto_go',?)").run(NOW_MS, NOW_MS);
  db.prepare("INSERT INTO likes (user_id, post_id, created_at) VALUES ('u_other','p_mtp',?),('u_other','p_auto_helios',?)").run(NOW_MS, NOW_MS);
  db.prepare("INSERT INTO dislikes (user_id, post_id, created_at) VALUES ('u_other','p_locked_prod',?),('u_other','p_auto_mk',?)").run(NOW_MS, NOW_MS);
  db.prepare("INSERT INTO shares (post_id, user_id, created_at) VALUES ('p_food_michelin','u_other',?),('p_auto_kup','u_other',?)").run(NOW_MS, NOW_MS);
  db.prepare(
    "INSERT INTO reports (id, post_id, reporter_user_id, reason, status, created_at) VALUES ('rep_keep','p_user_live','u_other','spam','open',?),('rep_drop','p_auto_ra','u_other','spam','open',?)",
  ).run(NOW_MS, NOW_MS);
}

function buildFreshSeedDumpSql(mod: ShrinkModule): { dumpSql: string; migrationCount: number; blacklistCount: number } {
  const db = new DatabaseSync(':memory:');
  try {
    const files = applyMigrationsUpTo0082(db);
    seedUsersAndRedirects(db);
    seedPipelineTables(db);
    seedCachesTelemetryAndDeadTables(db, '{"big":"stay"}');
    seedFreshSeedUsersAndStaticTables(db);
    seedFreshSeedRegeneratableTables(db);
    seedFreshSeedPostsAndChildren(db);

    const blacklistCount = countRows(db, 'event_blacklist');
    const raw = mod.exportCleanSql(db, { maxStatementBytes: 500_000 });
    const dumpSql = ['PRAGMA defer_foreign_keys=TRUE;', 'BEGIN TRANSACTION;', raw.sql, 'COMMIT;'].join('\n');
    return { dumpSql, migrationCount: files.length, blacklistCount };
  } finally {
    db.close();
  }
}

function assertAllWipedTablesEmpty(db: DatabaseSync): void {
  for (const table of FRESH_SEED_WIPED_TABLES) {
    assert.equal(hasTable(db, table), true, `expected wiped table ${table} schema to remain`);
    assert.equal(countRows(db, table), 0, `expected wiped table ${table} to have 0 rows`);
  }
}

function assertFreshSeedDbState(db: DatabaseSync, migrationCount: number, blacklistCount: number): void {
  assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(), []);
  assert.equal(countRows(db, 'users'), 4);
  assert.equal(countRows(db, 'banned_devices'), 1);
  assert.equal(countRows(db, 'event_blacklist'), blacklistCount);
  assert.equal(countRows(db, 'admin_tags'), 1);
  assert.equal(countRows(db, 'tag_order'), 2);
  assert.equal(countRows(db, 'travel_cities'), 1);
  assert.equal(countRows(db, 'city_season'), 1);
  assert.equal(countRows(db, 'd1_migrations'), migrationCount + 4);

  const tokens = db
    .prepare('SELECT token FROM redirect_tokens ORDER BY token')
    .all()
    .map((r) => String(r.token));
  assert.deepEqual(tokens, ['airalo', 'airhelp', 'revolut', 'saily']);

  const keptPosts = db
    .prepare('SELECT id FROM posts ORDER BY id')
    .all()
    .map((r) => String(r.id));
  assert.deepEqual(keptPosts, [
    'p_fb',
    'p_food_michelin',
    'p_locked_legacy',
    'p_locked_prod',
    'p_mtp',
    'p_user_ev',
    'p_user_live',
  ]);

  assert.equal(countRows(db, 'views'), 1);
  assert.equal(countRows(db, 'likes'), 1);
  assert.equal(countRows(db, 'dislikes'), 1);
  assert.equal(countRows(db, 'shares'), 1);
  assert.equal(countRows(db, 'reports'), 1);

  const keptVenues = db
    .prepare('SELECT id FROM venues ORDER BY id')
    .all()
    .map((r) => String(r.id));
  assert.deepEqual(keptVenues, ['v_geo', 'v_hits']);

  assertAllWipedTablesEmpty(db);
  assert.equal(hasTable(db, 'grid_cells'), false);
  assert.equal(hasTable(db, 'media_requests'), false);
  assert.equal(hasTable(db, 'seed_digest'), false);
  assert.equal(hasTable(db, 'seed_digest_done'), false);
  assert.equal(hasIndex(db, 'idx_posts_approved_events_day_geo'), false);
  assert.equal(hasIndex(db, 'idx_posts_approved_events_tile_day'), true);
  assert.equal(hasIndex(db, 'idx_posts_approved_live_created'), true);
  assert.equal(hasIndex(db, 'idx_posts_rejected'), true);
  assert.equal(hasIndex(db, 'idx_users_session_token'), true);
  assert.equal(hasIndex(db, 'idx_travel_events_start'), true);
  const missingTiles = db.prepare('SELECT COUNT(*) AS n FROM posts WHERE geo_tile IS NULL').get() as { n: number };
  assert.equal(missingTiles.n, 0);
}

function reloadSqlAndAssertFreshSeed(sql: string, migrationCount: number, blacklistCount: number): void {
  const db = new DatabaseSync(':memory:');
  try {
    db.exec('PRAGMA foreign_keys = ON;');
    db.exec(sql);
    assertFreshSeedDbState(db, migrationCount, blacklistCount);
  } finally {
    db.close();
  }
}

test('CLI --fresh-seed mode keeps only non-recreatable data and reloads into 1 daily file cleanly', async () => {
  const mod = await loadShrinkModule();
  const scriptPath = path.join(import.meta.dirname, '..', 'scripts', 'shrink-d1-dump.mjs');
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-shrink-fresh-'));
  const inputPath = path.join(tmpDir, 'backup.sql');
  const outDir = path.join(tmpDir, 'out');
  try {
    const { dumpSql, migrationCount, blacklistCount } = buildFreshSeedDumpSql(mod);
    fs.writeFileSync(inputPath, dumpSql, 'utf8');

    const stdout = execFileSync(
      process.execPath,
      [scriptPath, '--fresh-seed', '--input', inputPath, '--out-dir', outDir, '--now-ms', String(NOW_MS)],
      { encoding: 'utf8' },
    );
    assert.match(stdout, /Shrunk SQLite \(fresh-seed\)/);

    const report = JSON.parse(fs.readFileSync(path.join(outDir, 'report.json'), 'utf8')) as ShrinkReport;
    assert.equal(report.mode, 'fresh-seed');
    assert.equal(report.foreignKeyViolations, 0);
    assert.equal(report.dailyFiles.length, 1);
    assert.equal(report.dailyFiles[0].filename, 'free-day-01.sql');
    assert.equal(report.tables.posts.before, 19);
    assert.equal(report.tables.posts.after, 7);
    assert.equal(report.tables.venues.before, 3);
    assert.equal(report.tables.venues.after, 2);
    assert.equal(report.tables.redirect_tokens.after, 4);
    assert.equal(report.applied0083.length, 8);
    assert.equal(report.applied0084.length, 2);
    assert.equal(report.applied0085.length, 4);
    assert.equal(report.applied0086.length, 6);

    reloadSqlAndAssertFreshSeed(fs.readFileSync(path.join(outDir, 'clean-all.sql'), 'utf8'), migrationCount, blacklistCount);
    reloadSqlAndAssertFreshSeed(fs.readFileSync(path.join(outDir, 'free-day-01.sql'), 'utf8'), migrationCount, blacklistCount);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('fresh-seed mode preserves legacy city_hotel_stats and geo_locked venues while wiping legacy seed tables', async () => {
  const mod = await loadShrinkModule();
  const legacySql = `
    CREATE TABLE seed_batches (id TEXT PRIMARY KEY);
    CREATE TABLE seed_candidates (id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES seed_batches(id));
    CREATE TABLE seed_scopes (id TEXT PRIMARY KEY, batch_id TEXT NOT NULL REFERENCES seed_batches(id));
    CREATE TABLE seed_venue_cache (id TEXT PRIMARY KEY);
    CREATE TABLE city_hotel_stats (city_id TEXT PRIMARY KEY, p33 REAL NOT NULL);
    CREATE TABLE venues (id TEXT PRIMARY KEY, lat REAL, lng REAL, hit_count INTEGER DEFAULT 0, geo_locked INTEGER DEFAULT 0);
    INSERT INTO seed_batches VALUES ('b1');
    INSERT INTO seed_candidates VALUES ('c1', 'b1');
    INSERT INTO seed_scopes VALUES ('s1', 'b1');
    INSERT INTO seed_venue_cache VALUES ('vc1');
    INSERT INTO city_hotel_stats VALUES ('rome', 85.5);
    INSERT INTO venues VALUES ('v_locked_null', NULL, NULL, 0, 1);
    INSERT INTO venues VALUES ('v_unlocked_null', NULL, NULL, 0, 0);
  `;
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'pp-shrink-legacy-'));
  try {
    const shrunk = mod.shrinkSqliteDump({
      inputSql: legacySql,
      workDbPath: path.join(tmpDir, 'legacy.sqlite'),
      freshSeed: true,
      nowMs: NOW_MS,
    });
    assert.equal(shrunk.mode, 'fresh-seed');
    assert.equal(shrunk.foreignKeyViolations, 0);
    assert.equal(shrunk.afterCounts.seed_batches, 0);
    assert.equal(shrunk.afterCounts.seed_candidates, 0);
    assert.equal(shrunk.afterCounts.seed_scopes, 0);
    assert.equal(shrunk.afterCounts.seed_venue_cache, 0);
    assert.equal(shrunk.afterCounts.city_hotel_stats, 1);
    assert.equal(shrunk.afterCounts.venues, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
