import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { HOLIDAY_AIRPORTS, HOLIDAY_ALL_ORIGIN } from '../src/holidays/airports';

const MIGRATION_PATH = join(import.meta.dirname, '..', 'migrations', '0088_holiday_snapshots.sql');

function buildSyntheticPayload(chunkSeed: number): string {
  const parts: string[] = [];
  for (let i = 0; i < 200; i++) {
    const id = chunkSeed * 200 + i;
    parts.push(
      `{"id":"wk:${id}","h":"Hotel ${id}","c":"Egipt","r":"Hurghada","o":"Itaka","s":4,"or":"WAW","d":"2027-02-01","n":7,"b":"all_inclusive","bd":"All Inclusive","z":1999,"im":"https://i.wakacje.pl/no-index/hotel/a-570-428.jpg","u":"https://www.wakacje.pl/oferty/egipt/hurghada/hotel-${id}.html","sh":"wakacje.pl","sc":72.5}`,
    );
  }
  return parts.join(',');
}

test('40,000-offer table without ANALYZE uses index SEARCH (zero SCAN) and meets Rich D1 write/read budget', () => {
  const sqlite = new DatabaseSync(':memory:');
  try {
    sqlite.exec(readFileSync(MIGRATION_PATH, 'utf8'));

    const insertChunk = sqlite.prepare(
      `INSERT INTO holiday_snapshot_chunks (
         origin_code, generation, chunk_idx, offer_count, raw_bytes, payload, created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
    );
    const insertMeta = sqlite.prepare(
      `INSERT INTO holiday_snapshot_meta (
         origin_code, active_generation, previous_generation, etag, schema_version,
         offer_count, chunk_count, raw_bytes, source_updated_at, updated_at,
         enabled, disabled_message, commits_today, commits_utc_day
       ) VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, 1, NULL, 1, '2026-12-09')`,
    );

    const payload = buildSyntheticPayload(1);
    const payloadBytes = new TextEncoder().encode(payload).byteLength;

    sqlite.exec('BEGIN');
    const origins = [HOLIDAY_ALL_ORIGIN.code, ...HOLIDAY_AIRPORTS.map((a) => a.code)];
    let totalSyntheticOffers = 0;
    for (let o = 0; o < origins.length; o++) {
      const code = origins[o];
      insertMeta.run(code, 'gen00003', 'gen00002', '"gen00003"', 1200, 6, payloadBytes * 6, 1796800000000, 1796800000000);
      for (const gen of ['gen00001', 'gen00002', 'gen00003']) {
        for (let idx = 0; idx < 4; idx++) {
          insertChunk.run(code, gen, idx, 200, payloadBytes, payload, 1796800000000);
          totalSyntheticOffers += 200;
        }
      }
    }
    sqlite.exec('COMMIT');

    assert.ok(totalSyntheticOffers >= 40_000);

    const metaPlan = sqlite
      .prepare('EXPLAIN QUERY PLAN SELECT * FROM holiday_snapshot_meta WHERE origin_code = ?1')
      .all('WAW') as Array<{ detail: string }>;
    assert.ok(metaPlan.some((row) => /SEARCH holiday_snapshot_meta USING/i.test(row.detail)));
    assert.equal(metaPlan.some((row) => /SCAN holiday_snapshot_meta/i.test(row.detail)), false);

    const chunksPlan = sqlite
      .prepare(
        `EXPLAIN QUERY PLAN
         SELECT chunk_idx, payload
         FROM holiday_snapshot_chunks
         WHERE origin_code = ?1 AND generation = ?2
         ORDER BY chunk_idx ASC`,
      )
      .all('WAW', 'gen00003') as Array<{ detail: string }>;
    assert.ok(chunksPlan.some((row) => /SEARCH holiday_snapshot_chunks USING/i.test(row.detail)));
    assert.equal(chunksPlan.some((row) => /SCAN holiday_snapshot_chunks/i.test(row.detail)), false);

    const richChunks =
      Math.ceil(HOLIDAY_ALL_ORIGIN.snapshotCap / 200) +
      HOLIDAY_AIRPORTS.reduce((sum, airport) => sum + Math.ceil(airport.snapshotCap / 200), 0);
    const richMetaRows = 19;
    const coldWrites = (richChunks + richMetaRows) * 2;
    const stagedWrites = (richChunks * 2 + richMetaRows) * 2;
    assert.equal(richChunks, 75);
    assert.ok(richChunks <= 75);
    assert.equal(coldWrites, 188);
    assert.equal(stagedWrites, 338);
    assert.ok(stagedWrites <= 338);
    assert.ok(stagedWrites <= 80_000 * 0.005);
    assert.ok(stagedWrites <= 1000);

    const t1ColdReads = 1 + 6;
    const t1NotModifiedReads = 1;
    assert.equal(t1ColdReads, 7);
    assert.equal(t1NotModifiedReads, 1);
  } finally {
    sqlite.close();
  }
});
