import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';

const DAY_MS = 86_400_000;
const DEFAULT_KEEP_DAYS = 7;
const DEFAULT_MAX_WRITES_PER_DAY = 75_000;
const DEFAULT_MAX_STATEMENT_BYTES = 90_000;
const DEFAULT_ROWS_PER_INSERT = 50;
const STREAM_CHUNK_BYTES = 1024 * 1024;
const LOAD_TX_BATCH = 5000;
const SEED_RETENTION_DAYS = 14;
const VIATOR_RETENTION_DAYS = 3;
const ERROR_RETENTION_DAYS = 30;
const ANALYTICS_RETENTION_DAYS = 90;
const TRAVEL_EVENT_RETENTION_DAYS = 7;
const DIGEST_INCOMPLETE_RETENTION_DAYS = 30;
const PRAGMA_DEFER_FK = 'PRAGMA defer_foreign_keys = TRUE;';
const MIGRATION_0083_NAME = '0083_perf_indexes_and_content_version.sql';
const MIGRATION_0084_NAME = '0084_travel_horizon_indexes.sql';
const MIGRATION_0085_NAME = '0085_posts_horizon_indexes.sql';
const MIGRATION_0086_NAME = '0086_geo_tile_and_auth_index.sql';

const DEAD_TABLES = ['grid_cells', 'media_requests', 'seed_digest', 'seed_digest_done'];
const DEAD_INDEXES = ['idx_seed_raw_hash', 'idx_seed_raw_venue'];
const INTERNAL_DROP_TABLES = ['_cf_KV', '_cf_METADATA'];
const POST_CHILD_TABLES = ['views', 'likes', 'dislikes', 'shares', 'reports'];
const POST_LOCK_COLUMNS = ['geo_locked', 'tags_locked', 'time_locked', 'sold_out_locked'];
const SEED_USER_ID = 'u-seed';
const SEED_DEVICE_ID = 'panperyskop-seed';
const PERMANENT_BANNER_TOKENS = ['airalo', 'airhelp', 'revolut', 'saily'];
const PERMANENT_BANNER_EXPIRES_MS = 4102444800000;
const MANUAL_POST_EXTERNAL_PREFIXES = ['facebook-', 'mtp-', 'restaurant-'];

const FRESH_SEED_WIPE_TABLES = [
  'seed_raw',
  'reconciliation_failures',
  'seed_units',
  'seed_candidates',
  'seed_scopes',
  'seed_batches',
  'seed_runs',
  'seed_days',
  'seed_venue_cache',
  'seed_cadence',
  'seed_digest_incomplete',
  'viator_products',
  'viator_city_cache',
  'viator_destinations',
  'flight_cache',
  'stay_cache',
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

const POLISH_MONTHS = [
  'styczen',
  'luty',
  'marzec',
  'kwiecien',
  'maj',
  'czerwiec',
  'lipiec',
  'sierpien',
  'wrzesien',
  'pazdziernik',
  'listopad',
  'grudzien',
];

const MIGRATION_0083_INDEXES = [
  {
    name: 'idx_posts_approved_food_geo',
    table: 'posts',
    columns: ['category', 'status', 'lat', 'lng'],
    sql: "CREATE INDEX IF NOT EXISTS idx_posts_approved_food_geo ON posts(category, status, lat, lng) WHERE status = 'approved' AND category = 'food'",
  },
  {
    name: 'idx_seed_units_batch',
    table: 'seed_units',
    columns: ['batch_id'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_seed_units_batch ON seed_units(batch_id)',
  },
  {
    name: 'idx_views_post',
    table: 'views',
    columns: ['post_id'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_views_post ON views(post_id)',
  },
  {
    name: 'idx_likes_post',
    table: 'likes',
    columns: ['post_id'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_likes_post ON likes(post_id)',
  },
  {
    name: 'idx_dislikes_post',
    table: 'dislikes',
    columns: ['post_id'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_dislikes_post ON dislikes(post_id)',
  },
  {
    name: 'idx_recon_failures_batch',
    table: 'reconciliation_failures',
    columns: ['batch_id'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_recon_failures_batch ON reconciliation_failures(batch_id)',
  },
  {
    name: 'idx_recon_failures_created',
    table: 'reconciliation_failures',
    columns: ['created_at'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_recon_failures_created ON reconciliation_failures(created_at)',
  },
];

const MIGRATION_0084_INDEXES = [
  {
    name: 'idx_travel_events_start',
    table: 'travel_events',
    columns: ['start_ms'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_travel_events_start ON travel_events(start_ms)',
  },
  {
    name: 'idx_travel_events_tag_start',
    table: 'travel_events',
    columns: ['tag', 'start_ms'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_travel_events_tag_start ON travel_events(tag, start_ms)',
  },
];

const MIGRATION_0085_DROP_INDEXES = ['idx_posts_status', 'idx_posts_bbox', 'idx_posts_event_date'];

const MIGRATION_0085_INDEXES = [
  {
    name: 'idx_posts_approved_events_day_geo',
    table: 'posts',
    columns: ['event_date', 'lat', 'lng', 'id', 'tags', 'status', 'category'],
    sql: "CREATE INDEX IF NOT EXISTS idx_posts_approved_events_day_geo ON posts(event_date, lat, lng, id, tags) WHERE status = 'approved' AND category = 'events'",
  },
];

const MIGRATION_0086_DROP_INDEXES = ['idx_posts_approved_events_day_geo'];

const MIGRATION_0086_INDEXES = [
  {
    name: 'idx_posts_approved_events_tile_day',
    table: 'posts',
    columns: ['geo_tile', 'event_date', 'id', 'lat', 'lng', 'tags', 'status', 'category'],
    sql: "CREATE INDEX IF NOT EXISTS idx_posts_approved_events_tile_day ON posts(geo_tile, event_date, id, lat, lng, tags) WHERE status = 'approved' AND category = 'events'",
  },
  {
    name: 'idx_posts_approved_live_created',
    table: 'posts',
    columns: ['created_at', 'lat', 'lng', 'status', 'category'],
    sql: "CREATE INDEX IF NOT EXISTS idx_posts_approved_live_created ON posts(created_at, lat, lng) WHERE status = 'approved' AND category = 'live'",
  },
  {
    name: 'idx_posts_rejected',
    table: 'posts',
    columns: ['event_date', 'created_at', 'status'],
    sql: "CREATE INDEX IF NOT EXISTS idx_posts_rejected ON posts(event_date, created_at) WHERE status = 'rejected'",
  },
  {
    name: 'idx_users_session_token',
    table: 'users',
    columns: ['session_token'],
    sql: 'CREATE INDEX IF NOT EXISTS idx_users_session_token ON users(session_token) WHERE session_token IS NOT NULL',
  },
];

const BACKFILL_GEO_TILE_SQL = `
  UPDATE posts
  SET geo_tile = (CAST(lat * 2 AS INTEGER) - (lat * 2 < CAST(lat * 2 AS INTEGER)))
    || ':'
    || (CAST(lng * 2 AS INTEGER) - (lng * 2 < CAST(lng * 2 AS INTEGER)))
  WHERE geo_tile IS NULL AND lat IS NOT NULL AND lng IS NOT NULL
`;

const TABLE_PRIORITY = [
  'd1_migrations',
  'redirect_tokens',
  'users',
  'banned_devices',
  'admin_tags',
  'tag_order',
  'event_blacklist',
  'mk_session',
  'seed_cadence',
  'travel_cities',
  'city_season',
  'city_hotel_stats',
  'route_days',
  'viator_destinations',
  'venues',
  'content_pages',
  'content_docs',
  'travel_events',
  'viator_city_cache',
  'viator_products',
  'seed_batches',
  'seed_days',
  'seed_runs',
  'seed_digest_incomplete',
  'posts',
  'views',
  'likes',
  'dislikes',
  'shares',
  'reports',
  'seed_units',
  'reconciliation_failures',
  'seed_raw',
  'flight_cache',
  'stay_cache',
  'image_cache',
  'click_events',
  'auth_events',
  'client_errors',
  'admin_login_attempts',
];

const WARSAW_YMD = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Europe/Warsaw',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const SKIP_TX_RE = /^(BEGIN(\s+TRANSACTION)?|COMMIT(\s+TRANSACTION)?|END(\s+TRANSACTION)?|ROLLBACK(\s+TRANSACTION)?)\s*;?$/i;
const SKIP_PRAGMA_RE = /^PRAGMA\s+(foreign_keys|defer_foreign_keys)\b/i;
const SKIP_INTERNAL_RE = /^(?:CREATE\s+(?:TEMP\s+|TEMPORARY\s+)?TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?|DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?|INSERT\s+(?:OR\s+\w+\s+)?INTO\s+|DELETE\s+FROM\s+|UPDATE\s+(?:OR\s+\w+\s+)?|ALTER\s+TABLE\s+|ANALYZE\s+)["`[]?(?:_cf_kv|_cf_metadata|sqlite_sequence|sqlite_stat\d+|sqlite_master)["`\]]?(?:\s|\(|;|$)/i;

function warsawDay(ms) {
  // formatToParts avoids locale short-date drift on Alpine/Node 24 ICU builds.
  const parts = WARSAW_YMD.formatToParts(new Date(ms));
  const year = parts.find((p) => p.type === 'year')?.value ?? '1970';
  const month = parts.find((p) => p.type === 'month')?.value ?? '01';
  const day = parts.find((p) => p.type === 'day')?.value ?? '01';
  return `${year}-${month}-${day}`;
}

function quoteIdent(name) {
  return `"${String(name).replace(/"/g, '""')}"`;
}

function isInternalTable(name) {
  return name.startsWith('sqlite_') || name.startsWith('_cf_');
}

function tableExists(db, name) {
  const row = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?")
    .get(name);
  return Boolean(row);
}

function indexExists(db, name) {
  const row = db
    .prepare("SELECT 1 AS ok FROM sqlite_master WHERE type = 'index' AND name = ?")
    .get(name);
  return Boolean(row);
}

function columnExists(db, table, column) {
  if (!tableExists(db, table)) return false;
  const cols = db.prepare(`PRAGMA table_info(${quoteIdent(table)})`).all();
  return cols.some((col) => col.name === column);
}

function listUserTables(db) {
  const rows = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name")
    .all();
  return rows.map((row) => String(row.name)).filter((name) => !isInternalTable(name));
}

function countTableRows(db, name) {
  const row = db.prepare(`SELECT COUNT(*) AS count FROM ${quoteIdent(name)}`).get();
  return Number(row?.count ?? 0);
}

function collectRowCounts(db) {
  const counts = {};
  for (const name of listUserTables(db)) {
    counts[name] = countTableRows(db, name);
  }
  return counts;
}

export function getTableIndexCount(db, name) {
  return db.prepare(`PRAGMA index_list(${quoteIdent(name)})`).all().length;
}

export function estimateRowWrites(rowCount, indexCount) {
  if (rowCount <= 0) return 0;
  return rowCount * (1 + Math.max(0, indexCount));
}

function stripLeadingComments(sql) {
  let rest = sql.trimStart();
  while (rest.startsWith('--') || rest.startsWith('/*')) {
    rest = stripOneLeadingComment(rest).trimStart();
  }
  return rest;
}

function stripOneLeadingComment(sql) {
  if (sql.startsWith('--')) {
    const nl = sql.indexOf('\n');
    return nl < 0 ? '' : sql.slice(nl + 1);
  }
  const end = sql.indexOf('*/');
  return end < 0 ? '' : sql.slice(end + 2);
}

function shouldSkipLoadedStatement(stmt) {
  const head = stripLeadingComments(stmt);
  if (!head) return true;
  if (SKIP_TX_RE.test(head)) return true;
  if (SKIP_PRAGMA_RE.test(head)) return true;
  return SKIP_INTERNAL_RE.test(head.slice(0, 160));
}

function flushScannerStatement(scanner) {
  const stmt = scanner.parts.join('').trim();
  scanner.parts.length = 0;
  if (stmt) scanner.onStatement(stmt);
}

function stepNormal(scanner, ch) {
  if (ch === ';') {
    scanner.parts.push(ch);
    flushScannerStatement(scanner);
    return;
  }
  if (ch === "'") {
    scanner.parts.push(ch);
    scanner.state = 'single_quote';
    return;
  }
  if (ch === '"') {
    scanner.parts.push(ch);
    scanner.state = 'double_quote';
    return;
  }
  if (ch === '`') {
    scanner.parts.push(ch);
    scanner.state = 'backtick';
    return;
  }
  if (ch === '-') {
    scanner.state = 'maybe_line_comment';
    return;
  }
  if (ch === '/') {
    scanner.state = 'maybe_block_comment';
    return;
  }
  scanner.parts.push(ch);
}

function stepMaybeLineComment(scanner, ch) {
  if (ch === '-') {
    scanner.parts.push('--');
    scanner.state = 'line_comment';
    return;
  }
  scanner.parts.push('-');
  scanner.state = 'normal';
  stepNormal(scanner, ch);
}

function stepLineComment(scanner, ch) {
  scanner.parts.push(ch);
  if (ch === '\n') scanner.state = 'normal';
}

function stepMaybeBlockComment(scanner, ch) {
  if (ch === '*') {
    scanner.parts.push('/*');
    scanner.state = 'block_comment';
    return;
  }
  scanner.parts.push('/');
  scanner.state = 'normal';
  stepNormal(scanner, ch);
}

function stepBlockComment(scanner, ch) {
  scanner.parts.push(ch);
  if (ch === '*') scanner.state = 'maybe_block_comment_end';
}

function stepMaybeBlockCommentEnd(scanner, ch) {
  scanner.parts.push(ch);
  if (ch === '/') {
    scanner.state = 'normal';
    return;
  }
  if (ch !== '*') scanner.state = 'block_comment';
}

function stepSingleQuote(scanner, ch) {
  scanner.parts.push(ch);
  if (ch === "'") scanner.state = 'maybe_single_quote_end';
}

function stepMaybeSingleQuoteEnd(scanner, ch) {
  if (ch === "'") {
    scanner.parts.push(ch);
    scanner.state = 'single_quote';
    return;
  }
  scanner.state = 'normal';
  stepNormal(scanner, ch);
}

function stepDoubleQuote(scanner, ch) {
  scanner.parts.push(ch);
  if (ch === '"') scanner.state = 'maybe_double_quote_end';
}

function stepMaybeDoubleQuoteEnd(scanner, ch) {
  if (ch === '"') {
    scanner.parts.push(ch);
    scanner.state = 'double_quote';
    return;
  }
  scanner.state = 'normal';
  stepNormal(scanner, ch);
}

function stepBacktick(scanner, ch) {
  scanner.parts.push(ch);
  if (ch === '`') scanner.state = 'maybe_backtick_end';
}

function stepMaybeBacktickEnd(scanner, ch) {
  if (ch === '`') {
    scanner.parts.push(ch);
    scanner.state = 'backtick';
    return;
  }
  scanner.state = 'normal';
  stepNormal(scanner, ch);
}

const STEP_HANDLERS = {
  normal: stepNormal,
  maybe_line_comment: stepMaybeLineComment,
  line_comment: stepLineComment,
  maybe_block_comment: stepMaybeBlockComment,
  block_comment: stepBlockComment,
  maybe_block_comment_end: stepMaybeBlockCommentEnd,
  single_quote: stepSingleQuote,
  maybe_single_quote_end: stepMaybeSingleQuoteEnd,
  double_quote: stepDoubleQuote,
  maybe_double_quote_end: stepMaybeDoubleQuoteEnd,
  backtick: stepBacktick,
  maybe_backtick_end: stepMaybeBacktickEnd,
};

function createSqlScanner(onStatement) {
  return { state: 'normal', parts: [], onStatement };
}

function feedScanner(scanner, text) {
  for (let i = 0; i < text.length; i++) {
    STEP_HANDLERS[scanner.state](scanner, text[i]);
  }
}

function finishScanner(scanner) {
  if (scanner.state === 'maybe_line_comment') scanner.parts.push('-');
  if (scanner.state === 'maybe_block_comment') scanner.parts.push('/');
  scanner.state = 'normal';
  flushScannerStatement(scanner);
}

function createBatchLoader(db) {
  let inTx = false;
  let pending = 0;

  function beginIfNeeded() {
    if (inTx) return;
    db.exec('BEGIN');
    inTx = true;
  }

  function commitIfNeeded() {
    if (!inTx) return;
    db.exec('COMMIT');
    inTx = false;
    pending = 0;
  }

  function execStatement(stmt) {
    if (shouldSkipLoadedStatement(stmt)) return;
    beginIfNeeded();
    db.exec(stmt);
    pending += 1;
    if (pending >= LOAD_TX_BATCH) commitIfNeeded();
  }

  return { execStatement, finalize: commitIfNeeded };
}

function streamFdIntoScanner(fd, scanner) {
  const decoder = new StringDecoder('utf8');
  const buf = Buffer.allocUnsafe(STREAM_CHUNK_BYTES);
  let bytesRead = fs.readSync(fd, buf, 0, STREAM_CHUNK_BYTES, null);
  while (bytesRead > 0) {
    feedScanner(scanner, decoder.write(buf.subarray(0, bytesRead)));
    bytesRead = fs.readSync(fd, buf, 0, STREAM_CHUNK_BYTES, null);
  }
  feedScanner(scanner, decoder.end());
  finishScanner(scanner);
}

function loadSqlFile(db, inputPath) {
  const loader = createBatchLoader(db);
  const scanner = createSqlScanner(loader.execStatement);
  const fd = fs.openSync(inputPath, 'r');
  try {
    streamFdIntoScanner(fd, scanner);
    loader.finalize();
  } finally {
    fs.closeSync(fd);
  }
}

function loadSqlString(db, sql) {
  const loader = createBatchLoader(db);
  const scanner = createSqlScanner(loader.execStatement);
  feedScanner(scanner, sql);
  finishScanner(scanner);
  loader.finalize();
}

function dropInternalTables(db) {
  for (const name of INTERNAL_DROP_TABLES) {
    db.exec(`DROP TABLE IF EXISTS ${quoteIdent(name)}`);
  }
}

function pruneRedirectTokens(db, nowMs) {
  if (!tableExists(db, 'redirect_tokens')) return;
  db.prepare('DELETE FROM redirect_tokens WHERE expires_at < ?').run(nowMs);
}

function buildPostLockPredicate(db) {
  return POST_LOCK_COLUMNS
    .filter((col) => columnExists(db, 'posts', col))
    .map((col) => `AND COALESCE(${quoteIdent(col)}, 0) = 0`)
    .join(' ');
}

function deletePostChildRows(db, childTable) {
  if (!tableExists(db, childTable)) return;
  db.exec(`DELETE FROM ${quoteIdent(childTable)} WHERE post_id IN (SELECT id FROM _prune_posts)`);
}

function deletePrunedPostsAndChildren(db) {
  for (const childTable of POST_CHILD_TABLES) {
    deletePostChildRows(db, childTable);
  }
  db.exec('DELETE FROM posts WHERE id IN (SELECT id FROM _prune_posts)');
  db.exec('DROP TABLE temp._prune_posts');
}

function pruneExpiredPosts(db, cutoffDay) {
  if (!tableExists(db, 'posts')) return;
  if (!columnExists(db, 'posts', 'event_date')) return;
  const lockPredicate = buildPostLockPredicate(db);
  const foodGuard = columnExists(db, 'posts', 'category') ? "AND COALESCE(category, '') != 'food'" : '';
  db.exec('DROP TABLE IF EXISTS temp._prune_posts');
  db.exec('CREATE TEMP TABLE _prune_posts (id TEXT PRIMARY KEY)');
  db.prepare(
    `INSERT INTO _prune_posts (id)
     SELECT id FROM posts
     WHERE event_date IS NOT NULL AND event_date != '' AND event_date < ? ${foodGuard} ${lockPredicate}`,
  ).run(cutoffDay);
  deletePrunedPostsAndChildren(db);
}

function buildSeedUserPredicate(db) {
  if (columnExists(db, 'users', 'device_id')) {
    return `(user_id = '${SEED_USER_ID}' OR user_id IN (SELECT id FROM users WHERE device_id = '${SEED_DEVICE_ID}'))`;
  }
  return `user_id = '${SEED_USER_ID}'`;
}

function buildManualSourceGuard(db) {
  if (!columnExists(db, 'posts', 'external_id')) return '';
  return MANUAL_POST_EXTERNAL_PREFIXES
    .map((prefix) => `AND COALESCE(external_id, '') NOT LIKE '${prefix}%'`)
    .join(' ');
}

function pruneFreshSeedPosts(db) {
  if (!tableExists(db, 'posts')) return;
  const seedUserPredicate = buildSeedUserPredicate(db);
  const lockPredicate = buildPostLockPredicate(db);
  const foodGuard = columnExists(db, 'posts', 'category') ? "AND COALESCE(category, '') != 'food'" : '';
  const manualGuard = buildManualSourceGuard(db);
  db.exec('DROP TABLE IF EXISTS temp._prune_posts');
  db.exec('CREATE TEMP TABLE _prune_posts (id TEXT PRIMARY KEY)');
  db.exec(
    `INSERT INTO _prune_posts (id)
     SELECT id FROM posts
     WHERE ${seedUserPredicate} ${foodGuard} ${lockPredicate} ${manualGuard}`,
  );
  deletePrunedPostsAndChildren(db);
}

function pruneRedirectTokensFreshSeed(db) {
  if (!tableExists(db, 'redirect_tokens')) return;
  if (!columnExists(db, 'redirect_tokens', 'token')) return;
  const tokenPlaceholders = PERMANENT_BANNER_TOKENS.map(() => '?').join(',');
  const expiryGuard = columnExists(db, 'redirect_tokens', 'expires_at')
    ? `AND expires_at < ${PERMANENT_BANNER_EXPIRES_MS}`
    : '';
  db.prepare(
    `DELETE FROM redirect_tokens WHERE token NOT IN (${tokenPlaceholders}) ${expiryGuard}`,
  ).run(...PERMANENT_BANNER_TOKENS);
}

function buildVenueStubPredicate(db) {
  const parts = ['lat IS NULL', 'lng IS NULL'];
  if (columnExists(db, 'venues', 'hit_count')) parts.push('COALESCE(hit_count, 0) = 0');
  if (columnExists(db, 'venues', 'geo_locked')) parts.push('COALESCE(geo_locked, 0) = 0');
  return parts.join(' AND ');
}

function pruneFreshSeedVenues(db) {
  if (!tableExists(db, 'venues')) return;
  if (!columnExists(db, 'venues', 'lat') || !columnExists(db, 'venues', 'lng')) return;
  db.exec(`DELETE FROM venues WHERE ${buildVenueStubPredicate(db)}`);
}

function wipeTableIfExists(db, tableName) {
  if (!tableExists(db, tableName)) return;
  db.exec(`DELETE FROM ${quoteIdent(tableName)}`);
}

function wipeFreshSeedTables(db) {
  for (const tableName of FRESH_SEED_WIPE_TABLES) {
    wipeTableIfExists(db, tableName);
  }
}

function deleteSeedRaw(db, cutoffMs, cutoffDay) {
  if (!tableExists(db, 'seed_raw')) return;
  db.prepare('DELETE FROM seed_raw WHERE created_at < ? OR day < ?').run(cutoffMs, cutoffDay);
}

function deleteReconFailures(db, cutoffMs, cutoffDay) {
  if (!tableExists(db, 'reconciliation_failures')) return;
  db.prepare('DELETE FROM reconciliation_failures WHERE created_at < ? OR day < ?').run(cutoffMs, cutoffDay);
}

function deleteSeedUnits(db, cutoffMs, cutoffDay) {
  if (!tableExists(db, 'seed_units')) return;
  const rawGuard = tableExists(db, 'seed_raw')
    ? 'AND NOT EXISTS (SELECT 1 FROM seed_raw r WHERE r.unit_id = seed_units.id)'
    : '';
  db.prepare(
    `DELETE FROM seed_units WHERE (updated_at < ? OR day < ?) ${rawGuard}`,
  ).run(cutoffMs, cutoffDay);
}

function deleteSeedDays(db, cutoffMs, cutoffDay) {
  if (!tableExists(db, 'seed_days')) return;
  db.prepare('DELETE FROM seed_days WHERE (updated_at < ? OR day < ?) AND reconciling = 0').run(cutoffMs, cutoffDay);
}

function buildBatchFkGuards(db) {
  const guards = [];
  if (tableExists(db, 'seed_units')) {
    guards.push('AND NOT EXISTS (SELECT 1 FROM seed_units u WHERE u.batch_id = seed_batches.id)');
  }
  if (tableExists(db, 'seed_raw')) {
    guards.push('AND NOT EXISTS (SELECT 1 FROM seed_raw r WHERE r.batch_id = seed_batches.id)');
  }
  if (tableExists(db, 'reconciliation_failures')) {
    guards.push('AND NOT EXISTS (SELECT 1 FROM reconciliation_failures f WHERE f.batch_id = seed_batches.id)');
  }
  return guards.join(' ');
}

function deleteSeedBatches(db, cutoffMs, cutoffDay) {
  if (!tableExists(db, 'seed_batches')) return;
  const guards = buildBatchFkGuards(db);
  db.prepare(
    `DELETE FROM seed_batches WHERE (created_at < ? OR day < ?) ${guards}`,
  ).run(cutoffMs, cutoffDay);
}

function deleteSeedRuns(db, cutoffMs, cutoffDay) {
  if (!tableExists(db, 'seed_runs')) return;
  db.prepare('DELETE FROM seed_runs WHERE created_at < ? OR day < ?').run(cutoffMs, cutoffDay);
}

function pruneSeedTables(db, nowMs) {
  const cutoffMs = nowMs - SEED_RETENTION_DAYS * DAY_MS;
  const cutoffDay = warsawDay(cutoffMs);
  deleteSeedRaw(db, cutoffMs, cutoffDay);
  deleteReconFailures(db, cutoffMs, cutoffDay);
  deleteSeedUnits(db, cutoffMs, cutoffDay);
  deleteSeedDays(db, cutoffMs, cutoffDay);
  deleteSeedBatches(db, cutoffMs, cutoffDay);
  deleteSeedRuns(db, cutoffMs, cutoffDay);
}

function pruneCacheTable(db, tableName, nowMs) {
  if (!tableExists(db, tableName)) return;
  db.prepare(`DELETE FROM ${quoteIdent(tableName)} WHERE expires_at < ?`).run(nowMs);
}

function pruneViatorTables(db, nowMs) {
  if (!tableExists(db, 'viator_city_cache')) return;
  const cutoffDay = warsawDay(nowMs - VIATOR_RETENTION_DAYS * DAY_MS);
  if (tableExists(db, 'viator_products')) {
    db.prepare(
      'DELETE FROM viator_products WHERE cache_key IN (SELECT cache_key FROM viator_city_cache WHERE window_end < ?)',
    ).run(cutoffDay);
  }
  db.prepare('DELETE FROM viator_city_cache WHERE window_end < ?').run(cutoffDay);
}

function pruneByCutoff(db, tableName, columnName, cutoffValue) {
  if (!columnExists(db, tableName, columnName)) return;
  db.prepare(`DELETE FROM ${quoteIdent(tableName)} WHERE ${quoteIdent(columnName)} < ?`).run(cutoffValue);
}

function monthKeyOfSlug(slug) {
  const tail = String(slug).split('/').at(-1) ?? '';
  const isoMatch = tail.match(/^(\d{4})-(\d{2})$/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}`;
  const plMatch = tail.match(/^([a-z]+)-(\d{4})$/);
  if (!plMatch) return null;
  const idx = POLISH_MONTHS.indexOf(plMatch[1]);
  if (idx < 0) return null;
  return `${plMatch[2]}-${String(idx + 1).padStart(2, '0')}`;
}

function isExpiredContentDocSlug(slug, currentMonth) {
  const key = monthKeyOfSlug(slug);
  return key !== null && key < currentMonth;
}

function deleteContentDocSlugs(db, slugs) {
  const del = db.prepare('DELETE FROM content_docs WHERE slug = ?');
  for (const slug of slugs) {
    del.run(slug);
  }
}

function pruneContentDocs(db, nowMs) {
  if (!tableExists(db, 'content_docs')) return;
  const currentMonth = warsawDay(nowMs).slice(0, 7);
  const rows = db
    .prepare("SELECT slug FROM content_docs WHERE kind IN ('month', 'deal')")
    .all();
  const expiredSlugs = rows
    .map((row) => String(row.slug))
    .filter((slug) => isExpiredContentDocSlug(slug, currentMonth));
  if (expiredSlugs.length === 0) return;
  db.exec('BEGIN');
  try {
    deleteContentDocSlugs(db, expiredSlugs);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function pruneTelemetryAndHistory(db, nowMs) {
  pruneByCutoff(db, 'client_errors', 'created_at', nowMs - ERROR_RETENTION_DAYS * DAY_MS);
  pruneByCutoff(db, 'admin_login_attempts', 'attempted_at', nowMs - ERROR_RETENTION_DAYS * DAY_MS);
  pruneByCutoff(db, 'click_events', 'created_at', nowMs - ANALYTICS_RETENTION_DAYS * DAY_MS);
  pruneByCutoff(db, 'auth_events', 'created_at', nowMs - ANALYTICS_RETENTION_DAYS * DAY_MS);
  pruneByCutoff(db, 'travel_events', 'start_ms', nowMs - TRAVEL_EVENT_RETENTION_DAYS * DAY_MS);
  pruneByCutoff(
    db,
    'seed_digest_incomplete',
    'day',
    warsawDay(nowMs - DIGEST_INCOMPLETE_RETENTION_DAYS * DAY_MS),
  );
  pruneContentDocs(db, nowMs);
}

function dropDeadTable(db, name) {
  if (!tableExists(db, name)) return false;
  db.exec(`DROP TABLE ${quoteIdent(name)}`);
  return true;
}

function dropDeadIndex(db, name) {
  if (!indexExists(db, name)) return false;
  db.exec(`DROP INDEX ${quoteIdent(name)}`);
  return true;
}

function dropDeadSchemaObjects(db) {
  const droppedTables = DEAD_TABLES.filter((name) => dropDeadTable(db, name));
  const droppedIndexes = DEAD_INDEXES.filter((name) => dropDeadIndex(db, name));
  return { droppedTables, droppedIndexes };
}

function hasAllColumns(db, table, columns) {
  return columns.every((col) => columnExists(db, table, col));
}

function applyMigrationIndex(db, spec) {
  if (!tableExists(db, spec.table)) return false;
  if (!hasAllColumns(db, spec.table, spec.columns)) return false;
  if (indexExists(db, spec.name)) return false;
  db.exec(spec.sql);
  return true;
}

function apply0083TemplateVersion(db) {
  if (!tableExists(db, 'content_pages')) return false;
  if (columnExists(db, 'content_pages', 'template_version')) return false;
  db.exec('ALTER TABLE content_pages ADD COLUMN template_version INTEGER NOT NULL DEFAULT 0');
  return true;
}

function recordMigrationApplied(db, name, appliedCount) {
  if (appliedCount === 0) return;
  if (!columnExists(db, 'd1_migrations', 'name')) return;
  db.prepare('INSERT OR IGNORE INTO d1_migrations (name) VALUES (?)').run(name);
}

function applyLightweight0083(db) {
  const applied = MIGRATION_0083_INDEXES
    .filter((spec) => applyMigrationIndex(db, spec))
    .map((spec) => spec.name);
  if (apply0083TemplateVersion(db)) applied.push('content_pages.template_version');
  recordMigrationApplied(db, MIGRATION_0083_NAME, applied.length);
  return applied;
}

function applyLightweight0084(db) {
  const applied = MIGRATION_0084_INDEXES
    .filter((spec) => applyMigrationIndex(db, spec))
    .map((spec) => spec.name);
  recordMigrationApplied(db, MIGRATION_0084_NAME, applied.length);
  return applied;
}

function applyLightweight0085(db) {
  const dropped = MIGRATION_0085_DROP_INDEXES.filter((name) => dropDeadIndex(db, name));
  const created = MIGRATION_0085_INDEXES
    .filter((spec) => applyMigrationIndex(db, spec))
    .map((spec) => spec.name);
  const applied = [...dropped, ...created];
  recordMigrationApplied(db, MIGRATION_0085_NAME, applied.length);
  return applied;
}

function apply0086GeoTileColumn(db) {
  if (!tableExists(db, 'posts')) return false;
  if (columnExists(db, 'posts', 'geo_tile')) return false;
  db.exec('ALTER TABLE posts ADD COLUMN geo_tile TEXT');
  return true;
}

function backfill0086GeoTile(db) {
  if (!hasAllColumns(db, 'posts', ['geo_tile', 'lat', 'lng'])) return 0;
  return Number(db.prepare(BACKFILL_GEO_TILE_SQL).run().changes);
}

function applyLightweight0086(db) {
  const applied = [];
  if (apply0086GeoTileColumn(db)) applied.push('posts.geo_tile');
  backfill0086GeoTile(db);
  const dropped = MIGRATION_0086_DROP_INDEXES.filter((name) => dropDeadIndex(db, name));
  const created = MIGRATION_0086_INDEXES
    .filter((spec) => applyMigrationIndex(db, spec))
    .map((spec) => spec.name);
  applied.push(...dropped, ...created);
  recordMigrationApplied(db, MIGRATION_0086_NAME, applied.length);
  return applied;
}

function formatFkViolation(row) {
  return `${row.table}(rowid=${row.rowid}) -> ${row.parent}`;
}

function assertNoForeignKeyViolations(db) {
  const rows = db.prepare('PRAGMA foreign_key_check').all();
  if (rows.length === 0) return;
  const sample = rows.slice(0, 10).map(formatFkViolation).join(', ');
  throw new Error(`Foreign key check failed with ${rows.length} violation(s): ${sample}`);
}

function resolveWorkDbPath(workDbPath) {
  if (workDbPath) return workDbPath;
  const suffix = `${process.pid}-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
  return path.join(os.tmpdir(), `pp-d1-shrink-${suffix}.sqlite`);
}

function removeFileIfPresent(filePath) {
  if (!fs.existsSync(filePath)) return;
  fs.rmSync(filePath, { force: true });
}

function loadInputIntoDb(db, inputPath, inputSql) {
  if (typeof inputSql === 'string') {
    loadSqlString(db, inputSql);
    return;
  }
  if (!inputPath) throw new Error('shrinkSqliteDump requires inputPath or inputSql');
  loadSqlFile(db, inputPath);
}

function pruneDefaultMode(db, nowMs, cutoffDay) {
  pruneRedirectTokens(db, nowMs);
  pruneExpiredPosts(db, cutoffDay);
  pruneSeedTables(db, nowMs);
  pruneCacheTable(db, 'flight_cache', nowMs);
  pruneCacheTable(db, 'stay_cache', nowMs);
  pruneCacheTable(db, 'image_cache', nowMs);
  pruneViatorTables(db, nowMs);
  pruneTelemetryAndHistory(db, nowMs);
}

function pruneFreshSeedMode(db) {
  pruneRedirectTokensFreshSeed(db);
  pruneFreshSeedPosts(db);
  pruneFreshSeedVenues(db);
  wipeFreshSeedTables(db);
}

function pruneDatabaseRows(db, freshSeed, nowMs, cutoffDay) {
  if (freshSeed) {
    pruneFreshSeedMode(db);
    return;
  }
  pruneDefaultMode(db, nowMs, cutoffDay);
}

export function shrinkSqliteDump(options) {
  const freshSeed = Boolean(options.freshSeed);
  const mode = freshSeed ? 'fresh-seed' : 'default';
  const keepDays = options.keepDays ?? DEFAULT_KEEP_DAYS;
  const nowMs = options.nowMs ?? Date.now();
  const dbPath = resolveWorkDbPath(options.workDbPath);
  const cutoffDay = warsawDay(nowMs - keepDays * DAY_MS);

  removeFileIfPresent(dbPath);
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });

  const db = new DatabaseSync(dbPath);
  try {
    db.exec('PRAGMA foreign_keys = OFF; PRAGMA synchronous = OFF; PRAGMA temp_store = MEMORY;');
    loadInputIntoDb(db, options.inputPath, options.inputSql);
    dropInternalTables(db);

    const beforeCounts = collectRowCounts(db);

    pruneDatabaseRows(db, freshSeed, nowMs, cutoffDay);

    const { droppedTables, droppedIndexes } = dropDeadSchemaObjects(db);
    const applied0083 = applyLightweight0083(db);
    const applied0084 = applyLightweight0084(db);
    const applied0085 = applyLightweight0085(db);
    const applied0086 = applyLightweight0086(db);
    const afterCounts = collectRowCounts(db);

    assertNoForeignKeyViolations(db);

    const sizeBeforeVacuumBytes = fs.statSync(dbPath).size;
    db.exec('VACUUM');
    db.close();
    const sizeAfterVacuumBytes = fs.statSync(dbPath).size;

    return {
      mode,
      dbPath,
      beforeCounts,
      afterCounts,
      droppedTables,
      droppedIndexes,
      applied0083,
      applied0084,
      applied0085,
      applied0086,
      sizeBeforeVacuumBytes,
      sizeAfterVacuumBytes,
      foreignKeyViolations: 0,
    };
  } catch (err) {
    db.close();
    throw err;
  }
}

function tablePriority(name) {
  const idx = TABLE_PRIORITY.indexOf(name);
  return idx < 0 ? TABLE_PRIORITY.length : idx;
}

function compareTablePriority(a, b) {
  const diff = tablePriority(a) - tablePriority(b);
  return diff !== 0 ? diff : a.localeCompare(b);
}

function collectParentTables(db, tableName, tableSet) {
  const rows = db.prepare(`PRAGMA foreign_key_list(${quoteIdent(tableName)})`).all();
  const parents = rows
    .map((row) => String(row.table))
    .filter((parent) => parent !== tableName && tableSet.has(parent));
  return [...new Set(parents)];
}

function registerChildEdges(childrenByParent, inDegree, table, parents) {
  inDegree.set(table, parents.length);
  for (const parent of parents) {
    childrenByParent.get(parent).push(table);
  }
}

function decrementChild(child, inDegree, ready) {
  const next = inDegree.get(child) - 1;
  inDegree.set(child, next);
  if (next === 0) ready.push(child);
}

function decrementChildren(children, inDegree, ready) {
  for (const child of children) {
    decrementChild(child, inDegree, ready);
  }
}

function topologicalSortTables(db, tables) {
  const tableSet = new Set(tables);
  const childrenByParent = new Map(tables.map((t) => [t, []]));
  const inDegree = new Map();
  for (const table of tables) {
    registerChildEdges(childrenByParent, inDegree, table, collectParentTables(db, table, tableSet));
  }

  const ready = tables.filter((t) => inDegree.get(t) === 0).sort(compareTablePriority);
  const ordered = [];
  while (ready.length > 0) {
    const current = ready.shift();
    ordered.push(current);
    decrementChildren(childrenByParent.get(current), inDegree, ready);
    ready.sort(compareTablePriority);
  }

  const remaining = tables.filter((t) => !ordered.includes(t)).sort(compareTablePriority);
  return [...ordered, ...remaining];
}

function normalizeCreateTableSql(sql) {
  const trimmed = sql.trim().replace(/;+$/, '');
  return `${trimmed.replace(/^CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS\b)/i, 'CREATE TABLE IF NOT EXISTS ')};`;
}

function normalizeCreateIndexSql(sql) {
  const trimmed = sql.trim().replace(/;+$/, '');
  return `${trimmed.replace(/^CREATE\s+(UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS\b)/i, 'CREATE $1INDEX IF NOT EXISTS ')};`;
}

function collectSchemaStatements(db, orderedTables) {
  const tableSqlRows = db
    .prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table' AND sql IS NOT NULL")
    .all();
  const tableSqlMap = new Map(tableSqlRows.map((row) => [String(row.name), String(row.sql)]));
  const schemaStatements = orderedTables
    .filter((name) => tableSqlMap.has(name))
    .map((name) => normalizeCreateTableSql(tableSqlMap.get(name)));

  const tableSet = new Set(orderedTables);
  const indexRows = db
    .prepare("SELECT tbl_name, name, sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL ORDER BY tbl_name, name")
    .all();
  const indexStatements = indexRows
    .filter((row) => tableSet.has(String(row.tbl_name)))
    .map((row) => normalizeCreateIndexSql(String(row.sql)));

  return { schemaStatements, indexStatements };
}

function sqlLiteral(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return Number.isFinite(value) ? String(value) : 'NULL';
  if (typeof value === 'bigint') return String(value);
  if (value instanceof Uint8Array) return `X'${Buffer.from(value).toString('hex')}'`;
  const text = String(value);
  // NUL bytes truncate C-string SQL parsers, so hex-encode strings that contain them.
  if (text.includes('\0')) return `CAST(X'${Buffer.from(text, 'utf8').toString('hex')}' AS TEXT)`;
  return `'${text.replace(/'/g, "''")}'`;
}

function serializeRowTuple(row, columns) {
  return `(${columns.map((col) => sqlLiteral(row[col])).join(',')})`;
}

function sliceFittingStringChunk(text, startIndex, maxEncodedBytes) {
  let end = Math.min(text.length, startIndex + Math.max(1, maxEncodedBytes - 2));
  let chunk = text.slice(startIndex, end);
  while (end > startIndex && Buffer.byteLength(sqlLiteral(chunk), 'utf8') > maxEncodedBytes) {
    end = startIndex + Math.max(1, Math.floor((end - startIndex) / 2));
    chunk = text.slice(startIndex, end);
  }
  const code = text.charCodeAt(end - 1);
  // Avoid cutting between UTF-16 surrogate pair halves.
  if (end < text.length && code >= 0xd800 && code <= 0xdbff && end - startIndex > 1) {
    end -= 1;
  }
  return end;
}

function splitLargeString(text, maxEncodedBytes) {
  const chunks = [];
  let pos = 0;
  while (pos < text.length) {
    const nextPos = sliceFittingStringChunk(text, pos, maxEncodedBytes);
    chunks.push(text.slice(pos, nextPos));
    pos = nextPos;
  }
  return chunks;
}

function buildPkWhereClause(pkColumns, row) {
  return pkColumns.map((col) => `${quoteIdent(col)} = ${sqlLiteral(row[col])}`).join(' AND ');
}

function appendColumnUpdateStatements(statements, tableName, col, value, whereClause, writesPerRow, maxStatementBytes) {
  const prefix = `UPDATE ${quoteIdent(tableName)} SET ${quoteIdent(col)} = ${quoteIdent(col)} || `;
  const suffix = ` WHERE ${whereClause};`;
  const budget = maxStatementBytes - Buffer.byteLength(prefix, 'utf8') - Buffer.byteLength(suffix, 'utf8');
  if (budget < 16) throw new Error(`Statement size cap ${maxStatementBytes} too small for ${tableName}.${col}`);
  const chunks = splitLargeString(value, budget);
  for (const chunk of chunks) {
    statements.push({
      sql: `${prefix}${sqlLiteral(chunk)}${suffix}`,
      rows: 1,
      estimatedWrites: writesPerRow,
      writesPerRow,
    });
  }
}

function findOversizedStringColumns(columns, pkSet, row) {
  return columns
    .filter((col) => !pkSet.has(col) && typeof row[col] === 'string' && Buffer.byteLength(sqlLiteral(row[col]), 'utf8') > 512)
    .sort((a, b) => Buffer.byteLength(sqlLiteral(row[b]), 'utf8') - Buffer.byteLength(sqlLiteral(row[a]), 'utf8'));
}

function buildOversizedRowStatements(tableName, insertPrefix, columns, pkColumns, row, writesPerRow, maxStatementBytes) {
  if (pkColumns.length === 0) {
    throw new Error(`Oversized single row in keyless table ${tableName} exceeds ${maxStatementBytes} bytes`);
  }
  const pkSet = new Set(pkColumns);
  const deferredCols = findOversizedStringColumns(columns, pkSet, row);
  const baseRow = { ...row };
  for (const col of deferredCols) {
    baseRow[col] = '';
  }
  const baseSql = `${insertPrefix} VALUES ${serializeRowTuple(baseRow, columns)};`;
  if (Buffer.byteLength(baseSql, 'utf8') > maxStatementBytes) {
    throw new Error(`Base row in ${tableName} still exceeds ${maxStatementBytes} bytes after splitting text columns`);
  }
  const statements = [{ sql: baseSql, rows: 1, estimatedWrites: writesPerRow, writesPerRow }];
  const whereClause = buildPkWhereClause(pkColumns, row);
  for (const col of deferredCols) {
    appendColumnUpdateStatements(statements, tableName, col, row[col], whereClause, writesPerRow, maxStatementBytes);
  }
  return statements;
}

function flushInsertBatch(statements, insertPrefix, batchTuples, writesPerRow) {
  if (batchTuples.length === 0) return;
  const rows = batchTuples.length;
  statements.push({
    sql: `${insertPrefix} VALUES ${batchTuples.join(',')};`,
    rows,
    estimatedWrites: rows * writesPerRow,
    writesPerRow,
  });
  batchTuples.length = 0;
}

function packRowIntoStatements(ctx, row) {
  const tuple = serializeRowTuple(row, ctx.columns);
  const singleBytes = ctx.prefixBytes + Buffer.byteLength(tuple, 'utf8') + 1;
  if (singleBytes > ctx.maxStatementBytes) {
    flushInsertBatch(ctx.statements, ctx.insertPrefix, ctx.batchTuples, ctx.writesPerRow);
    ctx.batchBytes = ctx.prefixBytes + 1;
    const splitStmts = buildOversizedRowStatements(
      ctx.tableName,
      ctx.insertPrefix,
      ctx.columns,
      ctx.pkColumns,
      row,
      ctx.writesPerRow,
      ctx.maxStatementBytes,
    );
    ctx.statements.push(...splitStmts);
    return;
  }
  const extraBytes = Buffer.byteLength(tuple, 'utf8') + (ctx.batchTuples.length > 0 ? 1 : 0);
  const wouldOverflow = ctx.batchBytes + extraBytes > ctx.maxStatementBytes || ctx.batchTuples.length >= ctx.maxRowsPerInsert;
  if (wouldOverflow) {
    flushInsertBatch(ctx.statements, ctx.insertPrefix, ctx.batchTuples, ctx.writesPerRow);
    ctx.batchBytes = ctx.prefixBytes + 1;
  }
  ctx.batchTuples.push(tuple);
  ctx.batchBytes += Buffer.byteLength(tuple, 'utf8') + (ctx.batchTuples.length > 1 ? 1 : 0);
}

function exportTableStatements(db, tableName, maxStatementBytes, maxRowsPerInsert) {
  const colInfo = db.prepare(`PRAGMA table_info(${quoteIdent(tableName)})`).all();
  const columns = colInfo.map((col) => String(col.name));
  const pkColumns = colInfo
    .filter((col) => Number(col.pk) > 0)
    .sort((a, b) => Number(a.pk) - Number(b.pk))
    .map((col) => String(col.name));

  const indexCount = getTableIndexCount(db, tableName);
  const writesPerRow = estimateRowWrites(1, indexCount);
  const colList = columns.map(quoteIdent).join(',');
  const insertPrefix = `INSERT INTO ${quoteIdent(tableName)} (${colList})`;
  const prefixBytes = Buffer.byteLength(`${insertPrefix} VALUES `, 'utf8');

  const ctx = {
    tableName,
    columns,
    pkColumns,
    insertPrefix,
    prefixBytes,
    writesPerRow,
    maxStatementBytes,
    maxRowsPerInsert,
    batchTuples: [],
    batchBytes: prefixBytes + 1,
    statements: [],
  };

  let rowCount = 0;
  const stmt = db.prepare(`SELECT * FROM ${quoteIdent(tableName)}`);
  for (const row of stmt.iterate()) {
    rowCount += 1;
    packRowIntoStatements(ctx, row);
  }
  flushInsertBatch(ctx.statements, insertPrefix, ctx.batchTuples, writesPerRow);

  const totalEstimatedWrites = ctx.statements.reduce((sum, item) => sum + item.estimatedWrites, 0);
  return { name: tableName, rowCount, indexCount, writesPerRow, statements: ctx.statements, totalEstimatedWrites };
}

function assertStatementWithinByteLimit(sql, maxStatementBytes) {
  const bytes = Buffer.byteLength(sql, 'utf8');
  if (bytes > maxStatementBytes) {
    throw new Error(`Exported statement exceeds ${maxStatementBytes} bytes (${bytes} bytes)`);
  }
}

function assertStatementsWithinByteLimit(statements, maxStatementBytes) {
  for (const sql of statements) {
    assertStatementWithinByteLimit(sql, maxStatementBytes);
  }
}

function withReadOnlyDb(dbOrPath, fn) {
  if (typeof dbOrPath !== 'string') return fn(dbOrPath);
  const db = new DatabaseSync(dbOrPath, { readOnly: true });
  try {
    return fn(db);
  } finally {
    db.close();
  }
}

export function exportCleanSql(dbOrPath, options = {}) {
  const maxStatementBytes = options.maxStatementBytes ?? DEFAULT_MAX_STATEMENT_BYTES;
  const maxRowsPerInsert = options.maxRowsPerInsert ?? DEFAULT_ROWS_PER_INSERT;

  return withReadOnlyDb(dbOrPath, (db) => {
    const orderedTables = topologicalSortTables(db, listUserTables(db));
    const { schemaStatements, indexStatements } = collectSchemaStatements(db, orderedTables);
    const tableChunks = orderedTables.map((name) =>
      exportTableStatements(db, name, maxStatementBytes, maxRowsPerInsert),
    );
    const dataStatements = tableChunks.flatMap((chunk) => chunk.statements.map((item) => item.sql));
    const statements = [PRAGMA_DEFER_FK, ...schemaStatements, ...indexStatements, ...dataStatements];
    assertStatementsWithinByteLimit(statements, maxStatementBytes);

    const ddlWrites = schemaStatements.length + indexStatements.length;
    const dataWrites = tableChunks.reduce((sum, chunk) => sum + chunk.totalEstimatedWrites, 0);

    return {
      sql: `${statements.join('\n')}\n`,
      statements,
      schemaStatements,
      indexStatements,
      tableChunks,
      ddlWrites,
      totalEstimatedWrites: ddlWrites + dataWrites,
    };
  });
}

function stepOpenParen(state, index) {
  if (state.depth === 0) state.tupleStart = index;
  state.depth += 1;
}

function stepCloseParen(state, index) {
  state.depth -= 1;
  if (state.depth !== 0 || state.tupleStart < 0) return;
  state.tuples.push(state.valuesPart.slice(state.tupleStart, index + 1));
  state.tupleStart = -1;
}

function stepTupleSplitter(state, ch, index) {
  if (state.inQuote) {
    state.inQuote = ch !== "'";
    return;
  }
  if (ch === "'") {
    state.inQuote = true;
    return;
  }
  if (ch === '(') {
    stepOpenParen(state, index);
    return;
  }
  if (ch === ')') {
    stepCloseParen(state, index);
  }
}

function parseMultiRowInsert(sql) {
  const marker = ' VALUES ';
  const pos = sql.indexOf(marker);
  if (pos < 0) return null;
  const prefix = sql.slice(0, pos);
  const valuesPart = sql.slice(pos + marker.length).replace(/;\s*$/, '');
  const state = { inQuote: false, depth: 0, tupleStart: -1, tuples: [], valuesPart };
  for (let i = 0; i < valuesPart.length; i++) {
    stepTupleSplitter(state, valuesPart[i], i);
  }
  return { prefix, tuples: state.tuples };
}

function buildSplitStatement(prefix, tuples, writesPerRow) {
  const rows = tuples.length;
  return {
    sql: `${prefix} VALUES ${tuples.join(',')};`,
    rows,
    estimatedWrites: rows * writesPerRow,
    writesPerRow,
  };
}

function createDayState(dayNumber) {
  return { day: dayNumber, statements: [], estimatedWrites: 0, tables: new Set() };
}

function finalizeDayState(state) {
  const statements = [PRAGMA_DEFER_FK, ...state.statements];
  return {
    day: state.day,
    filename: `free-day-${String(state.day).padStart(2, '0')}.sql`,
    sql: `${statements.join('\n')}\n`,
    statements,
    estimatedWrites: state.estimatedWrites,
    statementCount: statements.length,
    tables: [...state.tables],
  };
}

function openNextDay(packer) {
  packer.days.push(finalizeDayState(packer.current));
  packer.current = createDayState(packer.days.length + 1);
}

function appendItemToCurrentDay(packer, tableName, item) {
  packer.current.statements.push(item.sql);
  packer.current.estimatedWrites += item.estimatedWrites;
  packer.current.tables.add(tableName);
}

function packNextTupleSlice(packer, tableName, prefix, tuples, offset, writesPerRow) {
  const remainingWrites = packer.maxWritesPerDay - packer.current.estimatedWrites;
  const fitRows = Math.floor(remainingWrites / writesPerRow);
  if (fitRows <= 0) {
    openNextDay(packer);
    return offset;
  }
  const take = Math.min(fitRows, tuples.length - offset);
  const slice = tuples.slice(offset, offset + take);
  appendItemToCurrentDay(packer, tableName, buildSplitStatement(prefix, slice, writesPerRow));
  return offset + take;
}

function packParsedTuples(packer, tableName, prefix, tuples, writesPerRow) {
  let offset = 0;
  while (offset < tuples.length) {
    offset = packNextTupleSlice(packer, tableName, prefix, tuples, offset, writesPerRow);
  }
}

function tryPackSplitMultiRow(packer, tableName, item) {
  if (item.rows <= 1) return false;
  const parsed = parseMultiRowInsert(item.sql);
  if (!parsed || parsed.tuples.length <= 1) return false;
  packParsedTuples(packer, tableName, parsed.prefix, parsed.tuples, item.writesPerRow);
  return true;
}

function packStatementIntoDays(packer, tableName, item) {
  if (item.writesPerRow > packer.maxWritesPerDay) {
    throw new Error(
      `Table ${tableName} needs ${item.writesPerRow} writes/row, exceeding maxWritesPerDay (${packer.maxWritesPerDay})`,
    );
  }
  if (packer.current.estimatedWrites + item.estimatedWrites <= packer.maxWritesPerDay) {
    appendItemToCurrentDay(packer, tableName, item);
    return;
  }
  if (tryPackSplitMultiRow(packer, tableName, item)) return;
  openNextDay(packer);
  appendItemToCurrentDay(packer, tableName, item);
}

function packTableIntoDays(packer, tableChunk) {
  for (const item of tableChunk.statements) {
    packStatementIntoDays(packer, tableChunk.name, item);
  }
}

function resolveExportForSplit(source, maxStatementBytes) {
  if (source && typeof source === 'object' && Array.isArray(source.tableChunks)) {
    return source;
  }
  return exportCleanSql(source, { maxStatementBytes });
}

export function splitForFreeTier(source, options = {}) {
  const maxWritesPerDay = options.maxWritesPerDay ?? DEFAULT_MAX_WRITES_PER_DAY;
  const maxStatementBytes = options.maxStatementBytes ?? DEFAULT_MAX_STATEMENT_BYTES;
  const exported = resolveExportForSplit(source, maxStatementBytes);
  const ddlStatements = [...exported.schemaStatements, ...exported.indexStatements];
  const ddlWrites = ddlStatements.length;
  if (ddlWrites > maxWritesPerDay) {
    throw new Error(`Schema DDL needs ${ddlWrites} writes, exceeding maxWritesPerDay (${maxWritesPerDay})`);
  }

  const day1 = createDayState(1);
  day1.statements.push(...ddlStatements);
  day1.estimatedWrites = ddlWrites;

  const packer = { maxWritesPerDay, days: [], current: day1 };
  for (const tableChunk of exported.tableChunks) {
    packTableIntoDays(packer, tableChunk);
  }
  packer.days.push(finalizeDayState(packer.current));
  return packer.days;
}

function buildTableReport(beforeCounts, afterCounts, tableChunks) {
  const chunkMap = new Map(tableChunks.map((chunk) => [chunk.name, chunk]));
  const names = [...new Set([...Object.keys(beforeCounts), ...Object.keys(afterCounts)])].sort();
  const report = {};
  for (const name of names) {
    const chunk = chunkMap.get(name);
    report[name] = {
      before: beforeCounts[name] ?? 0,
      after: afterCounts[name] ?? 0,
      indexCount: chunk?.indexCount ?? 0,
      estimatedWrites: chunk?.totalEstimatedWrites ?? 0,
    };
  }
  return report;
}

function writeDailyFiles(outDir, dailyChunks) {
  return dailyChunks.map((chunk) => {
    const outPath = path.join(outDir, chunk.filename);
    fs.writeFileSync(outPath, chunk.sql, 'utf8');
    return {
      day: chunk.day,
      filename: chunk.filename,
      estimatedWrites: chunk.estimatedWrites,
      statementCount: chunk.statementCount,
      bytes: Buffer.byteLength(chunk.sql, 'utf8'),
      tables: chunk.tables,
    };
  });
}

export function shrinkDumpToDir(options) {
  const freshSeed = Boolean(options.freshSeed);
  const keepDays = options.keepDays ?? DEFAULT_KEEP_DAYS;
  const maxWritesPerDay = options.maxWritesPerDay ?? DEFAULT_MAX_WRITES_PER_DAY;
  const maxStatementBytes = options.maxStatementBytes ?? DEFAULT_MAX_STATEMENT_BYTES;
  const nowMs = options.nowMs ?? Date.now();
  const shrunk = shrinkSqliteDump({
    inputPath: options.inputPath,
    inputSql: options.inputSql,
    freshSeed,
    keepDays,
    nowMs,
  });

  try {
    fs.mkdirSync(options.outDir, { recursive: true });
    const exported = exportCleanSql(shrunk.dbPath, { maxStatementBytes });
    const dailyChunks = splitForFreeTier(exported, { maxWritesPerDay, maxStatementBytes });

    fs.writeFileSync(path.join(options.outDir, 'clean-all.sql'), exported.sql, 'utf8');
    const dailyFiles = writeDailyFiles(options.outDir, dailyChunks);

    const report = {
      mode: shrunk.mode,
      generatedAt: new Date(nowMs).toISOString(),
      inputPath: options.inputPath ?? null,
      keepDays,
      maxWritesPerDay,
      maxStatementBytes,
      sqliteBytes: {
        beforeVacuum: shrunk.sizeBeforeVacuumBytes,
        afterVacuum: shrunk.sizeAfterVacuumBytes,
      },
      droppedTables: shrunk.droppedTables,
      droppedIndexes: shrunk.droppedIndexes,
      applied0083: shrunk.applied0083,
      applied0084: shrunk.applied0084,
      applied0085: shrunk.applied0085,
      applied0086: shrunk.applied0086,
      foreignKeyViolations: shrunk.foreignKeyViolations,
      tables: buildTableReport(shrunk.beforeCounts, shrunk.afterCounts, exported.tableChunks),
      totalEstimatedWrites: exported.totalEstimatedWrites,
      dailyFiles,
    };
    fs.writeFileSync(path.join(options.outDir, 'report.json'), `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return report;
  } finally {
    removeFileIfPresent(shrunk.dbPath);
  }
}

function parsePositiveInt(flag, raw) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value <= 0) {
    throw new Error(`Invalid integer for ${flag}: ${raw}`);
  }
  return value;
}

function parseNonNegativeInt(flag, raw) {
  const value = Number(raw);
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(`Invalid non-negative integer for ${flag}: ${raw}`);
  }
  return value;
}

function readNextArg(argv, index, flag) {
  const value = argv[index + 1];
  if (value === undefined) throw new Error(`Missing value for ${flag}`);
  return value;
}

function applyCliFlag(parsed, argv, index) {
  const flag = argv[index];
  if (flag === '--input') {
    parsed.inputPath = readNextArg(argv, index, flag);
    return 2;
  }
  if (flag === '--out-dir') {
    parsed.outDir = readNextArg(argv, index, flag);
    return 2;
  }
  if (flag === '--keep-days') {
    parsed.keepDays = parseNonNegativeInt(flag, readNextArg(argv, index, flag));
    return 2;
  }
  if (flag === '--max-writes-per-day') {
    parsed.maxWritesPerDay = parsePositiveInt(flag, readNextArg(argv, index, flag));
    return 2;
  }
  if (flag === '--max-statement-bytes') {
    parsed.maxStatementBytes = parsePositiveInt(flag, readNextArg(argv, index, flag));
    return 2;
  }
  if (flag === '--now-ms') {
    parsed.nowMs = parsePositiveInt(flag, readNextArg(argv, index, flag));
    return 2;
  }
  if (flag === '--fresh-seed') {
    parsed.freshSeed = true;
    return 1;
  }
  if (flag === '--help' || flag === '-h') {
    parsed.help = true;
    return 1;
  }
  throw new Error(`Unknown flag: ${flag}`);
}

function parseCliArgs(argv) {
  const parsed = {
    inputPath: '',
    outDir: '',
    freshSeed: false,
    keepDays: DEFAULT_KEEP_DAYS,
    maxWritesPerDay: DEFAULT_MAX_WRITES_PER_DAY,
    maxStatementBytes: DEFAULT_MAX_STATEMENT_BYTES,
    nowMs: undefined,
    help: false,
  };
  let index = 0;
  while (index < argv.length) {
    index += applyCliFlag(parsed, argv, index);
  }
  return parsed;
}

function printUsage() {
  console.log(
    'Usage: node backend/scripts/shrink-d1-dump.mjs --input <backup.sql> --out-dir <dir> [--fresh-seed] [--keep-days 7] [--max-writes-per-day 75000]',
  );
}

function runCli(argv) {
  const args = parseCliArgs(argv);
  if (args.help) {
    printUsage();
    return;
  }
  if (!args.inputPath || !args.outDir) {
    printUsage();
    throw new Error('Both --input and --out-dir are required');
  }
  const report = shrinkDumpToDir(args);
  const beforeMb = (report.sqliteBytes.beforeVacuum / 1e6).toFixed(2);
  const afterMb = (report.sqliteBytes.afterVacuum / 1e6).toFixed(2);
  console.log(
    `Shrunk SQLite (${report.mode}) ${beforeMb} MB -> ${afterMb} MB | est writes: ${report.totalEstimatedWrites} | daily files: ${report.dailyFiles.length}`,
  );
}

function isMainModule() {
  if (!process.argv[1]) return false;
  return path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
}

if (isMainModule()) {
  runCli(process.argv.slice(2));
}
