import type { HolidaySnapshotMetaRow } from './types';

export const META_ROW_KEY = 'META';
export const MAX_ORIGIN_COMMITS_PER_UTC_DAY = 3;
export const MAX_ESTIMATED_WRITES_PER_UTC_DAY = 1000;
const ROW_WRITE_MULTIPLIER = 2;

export interface StoredChunkSlice {
  chunk_idx: number;
  payload: string;
}

export interface WriteChunkInput {
  originCode: string;
  generation: string;
  chunkIdx: number;
  offerCount: number;
  rawBytes: number;
  innerPayload: string;
  nowMs: number;
  utcDay: string;
}

export interface CommitOriginInput {
  originCode: string;
  generation: string;
  chunkCount: number;
  offerCount: number;
  rawBytes: number;
  sourceUpdatedAt: number;
  nowMs: number;
  utcDay: string;
}

export interface CommitManifestInput {
  generation: string;
  offerCount: number;
  chunkCount: number;
  rawBytes: number;
  sourceUpdatedAt: number;
  nowMs: number;
}

export interface SetStatusInput {
  enabled: boolean;
  disabledMessage: string | null;
  nowMs: number;
}

export type StoreWriteResult<T> =
  | { ok: true; value: T }
  | { ok: false; status: 409 | 422 | 429; error: string };

export interface HolidaySnapshotStore {
  getAllMeta(): Promise<HolidaySnapshotMetaRow[]>;
  getOriginMeta(originCode: string): Promise<HolidaySnapshotMetaRow | null>;
  getOriginChunks(originCode: string, generation: string): Promise<StoredChunkSlice[]>;
  writeChunk(input: WriteChunkInput): Promise<StoreWriteResult<{ estimatedDailyWrites: number }>>;
  commitOrigin(input: CommitOriginInput): Promise<StoreWriteResult<{ etag: string; previousGeneration: string | null }>>;
  commitManifest(input: CommitManifestInput): Promise<void>;
  setKillSwitchStatus(input: SetStatusInput): Promise<void>;
}

export function utcDayOf(nowMs: number): string {
  return new Date(nowMs).toISOString().slice(0, 10);
}

export function assembleOriginSnapshotJson(
  origin: string,
  generation: string,
  updatedAt: number,
  chunks: readonly StoredChunkSlice[],
): string {
  const joined = chunks.map((row) => row.payload).join(',');
  return `{"v":1,"origin":"${origin}","gen":"${generation}","updatedAt":${updatedAt},"offers":[${joined}]}`;
}

export function hasContiguousChunkIndices(chunks: readonly StoredChunkSlice[]): boolean {
  for (let i = 0; i < chunks.length; i++) {
    if (Number(chunks[i].chunk_idx) !== i) return false;
  }
  return true;
}

function estimateRowDailyWrites(row: HolidaySnapshotMetaRow, utcDay: string): number {
  if (row.commits_utc_day !== utcDay) return 0;
  const commits = Number(row.commits_today ?? 0);
  if (commits <= 0) return 0;
  if (row.origin_code === META_ROW_KEY) return commits * ROW_WRITE_MULTIPLIER;
  const chunks = Math.max(1, Number(row.chunk_count ?? 1));
  return commits * (chunks * ROW_WRITE_MULTIPLIER * 2 + ROW_WRITE_MULTIPLIER);
}

function estimateTotalDailyWrites(rows: readonly HolidaySnapshotMetaRow[], utcDay: string): number {
  let total = 0;
  for (const row of rows) {
    total += estimateRowDailyWrites(row, utcDay);
  }
  return total;
}

function nextPreviousGeneration(
  existing: HolidaySnapshotMetaRow | null,
  nextGen: string,
): string | null {
  if (!existing) return null;
  if (existing.active_generation !== nextGen) return existing.active_generation;
  return existing.previous_generation ?? null;
}

export class D1HolidaySnapshotStore implements HolidaySnapshotStore {
  constructor(private readonly db: D1Database) {}

  async getAllMeta(): Promise<HolidaySnapshotMetaRow[]> {
    const { results } = await this.db
      .prepare(
        `SELECT origin_code, active_generation, previous_generation, etag, schema_version,
                offer_count, chunk_count, raw_bytes, source_updated_at, updated_at,
                enabled, disabled_message, commits_today, commits_utc_day
         FROM holiday_snapshot_meta`,
      )
      .all<HolidaySnapshotMetaRow>();
    return results ?? [];
  }

  async getOriginMeta(originCode: string): Promise<HolidaySnapshotMetaRow | null> {
    return this.db
      .prepare(
        `SELECT origin_code, active_generation, previous_generation, etag, schema_version,
                offer_count, chunk_count, raw_bytes, source_updated_at, updated_at,
                enabled, disabled_message, commits_today, commits_utc_day
         FROM holiday_snapshot_meta
         WHERE origin_code = ?1`,
      )
      .bind(originCode)
      .first<HolidaySnapshotMetaRow>();
  }

  async getOriginChunks(originCode: string, generation: string): Promise<StoredChunkSlice[]> {
    const { results } = await this.db
      .prepare(
        `SELECT chunk_idx, payload
         FROM holiday_snapshot_chunks
         WHERE origin_code = ?1 AND generation = ?2
         ORDER BY chunk_idx ASC`,
      )
      .bind(originCode, generation)
      .all<StoredChunkSlice>();
    return results ?? [];
  }

  async writeChunk(
    input: WriteChunkInput,
  ): Promise<StoreWriteResult<{ estimatedDailyWrites: number }>> {
    const allMeta = await this.getAllMeta();
    const originMeta = allMeta.find((row) => row.origin_code === input.originCode) ?? null;
    if (originMeta && originMeta.commits_utc_day === input.utcDay && originMeta.commits_today >= MAX_ORIGIN_COMMITS_PER_UTC_DAY) {
      return { ok: false, status: 429, error: `Origin ${input.originCode} reached daily commit cap` };
    }
    const pendingRow = await this.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM holiday_snapshot_chunks
         WHERE origin_code = ?1 AND generation = ?2`,
      )
      .bind(input.originCode, input.generation)
      .first<{ cnt: number }>();
    const pendingWrites = (Number(pendingRow?.cnt ?? 0) + 1) * ROW_WRITE_MULTIPLIER;
    const estimatedDailyWrites = estimateTotalDailyWrites(allMeta, input.utcDay) + pendingWrites;
    if (estimatedDailyWrites > MAX_ESTIMATED_WRITES_PER_UTC_DAY) {
      return { ok: false, status: 429, error: 'Daily D1 write cap exceeded for holidays' };
    }
    await this.db
      .prepare(
        `INSERT INTO holiday_snapshot_chunks (
           origin_code, generation, chunk_idx, offer_count, raw_bytes, payload, created_at
         ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(origin_code, generation, chunk_idx) DO UPDATE SET
           offer_count = excluded.offer_count,
           raw_bytes = excluded.raw_bytes,
           payload = excluded.payload,
           created_at = excluded.created_at`,
      )
      .bind(
        input.originCode,
        input.generation,
        input.chunkIdx,
        input.offerCount,
        input.rawBytes,
        input.innerPayload,
        input.nowMs,
      )
      .run();
    return { ok: true, value: { estimatedDailyWrites } };
  }

  async commitOrigin(
    input: CommitOriginInput,
  ): Promise<StoreWriteResult<{ etag: string; previousGeneration: string | null }>> {
    const allMeta = await this.getAllMeta();
    const existing = allMeta.find((row) => row.origin_code === input.originCode) ?? null;
    const commitsToday = existing && existing.commits_utc_day === input.utcDay ? Number(existing.commits_today) : 0;
    if (commitsToday >= MAX_ORIGIN_COMMITS_PER_UTC_DAY) {
      return { ok: false, status: 429, error: `Origin ${input.originCode} reached daily commit cap` };
    }
    const nextCommitEstimate = input.chunkCount * ROW_WRITE_MULTIPLIER * 2 + ROW_WRITE_MULTIPLIER;
    if (estimateTotalDailyWrites(allMeta, input.utcDay) + nextCommitEstimate > MAX_ESTIMATED_WRITES_PER_UTC_DAY) {
      return { ok: false, status: 429, error: 'Daily D1 write cap exceeded for holidays' };
    }
    const uploaded = await this.getOriginChunks(input.originCode, input.generation);
    if (uploaded.length !== input.chunkCount || !hasContiguousChunkIndices(uploaded)) {
      return {
        ok: false,
        status: 409,
        error: `Chunk count mismatch: expected ${input.chunkCount}, found ${uploaded.length}`,
      };
    }
    const previousGeneration = nextPreviousGeneration(existing, input.generation);
    const etag = `"${input.generation}"`;
    const nextCommitsToday = commitsToday + 1;
    await this.db.batch([
      this.db
        .prepare(
          `INSERT INTO holiday_snapshot_meta (
             origin_code, active_generation, previous_generation, etag, schema_version,
             offer_count, chunk_count, raw_bytes, source_updated_at, updated_at,
             enabled, disabled_message, commits_today, commits_utc_day
           ) VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, ?7, ?8, ?9, 1, NULL, ?10, ?11)
           ON CONFLICT(origin_code) DO UPDATE SET
             previous_generation = excluded.previous_generation,
             active_generation = excluded.active_generation,
             etag = excluded.etag,
             schema_version = excluded.schema_version,
             offer_count = excluded.offer_count,
             chunk_count = excluded.chunk_count,
             raw_bytes = excluded.raw_bytes,
             source_updated_at = excluded.source_updated_at,
             updated_at = excluded.updated_at,
             commits_today = excluded.commits_today,
             commits_utc_day = excluded.commits_utc_day`,
        )
        .bind(
          input.originCode,
          input.generation,
          previousGeneration,
          etag,
          input.offerCount,
          input.chunkCount,
          input.rawBytes,
          input.sourceUpdatedAt,
          input.nowMs,
          nextCommitsToday,
          input.utcDay,
        ),
      this.db
        .prepare(
          `DELETE FROM holiday_snapshot_chunks
           WHERE origin_code = ?1
             AND generation NOT IN (?2, COALESCE(?3, ?2))`,
        )
        .bind(input.originCode, input.generation, previousGeneration),
    ]);
    return { ok: true, value: { etag, previousGeneration } };
  }

  async commitManifest(input: CommitManifestInput): Promise<void> {
    const etag = `"${input.generation}"`;
    const utcDay = utcDayOf(input.nowMs);
    const existing = await this.getOriginMeta(META_ROW_KEY);
    const commitsToday =
      existing && existing.commits_utc_day === utcDay ? Number(existing.commits_today) + 1 : 1;
    await this.db
      .prepare(
        `INSERT INTO holiday_snapshot_meta (
           origin_code, active_generation, previous_generation, etag, schema_version,
           offer_count, chunk_count, raw_bytes, source_updated_at, updated_at,
           enabled, disabled_message, commits_today, commits_utc_day
         ) VALUES (?1, ?2, NULL, ?3, 1, ?4, ?5, ?6, ?7, ?8, 1, NULL, ?9, ?10)
         ON CONFLICT(origin_code) DO UPDATE SET
           active_generation = excluded.active_generation,
           etag = excluded.etag,
           schema_version = excluded.schema_version,
           offer_count = excluded.offer_count,
           chunk_count = excluded.chunk_count,
           raw_bytes = excluded.raw_bytes,
           source_updated_at = excluded.source_updated_at,
           updated_at = excluded.updated_at,
           commits_today = excluded.commits_today,
           commits_utc_day = excluded.commits_utc_day`,
      )
      .bind(
        META_ROW_KEY,
        input.generation,
        etag,
        input.offerCount,
        input.chunkCount,
        input.rawBytes,
        input.sourceUpdatedAt,
        input.nowMs,
        commitsToday,
        utcDay,
      )
      .run();
  }

  async setKillSwitchStatus(input: SetStatusInput): Promise<void> {
    const enabledInt = input.enabled ? 1 : 0;
    await this.db
      .prepare(
        `INSERT INTO holiday_snapshot_meta (
           origin_code, active_generation, previous_generation, etag, schema_version,
           offer_count, chunk_count, raw_bytes, source_updated_at, updated_at,
           enabled, disabled_message, commits_today, commits_utc_day
         ) VALUES (?1, 'status0000', NULL, '"status0000"', 1, 0, 0, 0, ?2, ?2, ?3, ?4, 0, '')
         ON CONFLICT(origin_code) DO UPDATE SET
           enabled = excluded.enabled,
           disabled_message = excluded.disabled_message,
           updated_at = excluded.updated_at`,
      )
      .bind(META_ROW_KEY, input.nowMs, enabledInt, input.disabledMessage)
      .run();
  }
}
