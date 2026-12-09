CREATE TABLE IF NOT EXISTS holiday_snapshot_meta (
  origin_code TEXT PRIMARY KEY,
  active_generation TEXT NOT NULL,
  previous_generation TEXT,
  etag TEXT NOT NULL,
  schema_version INTEGER NOT NULL DEFAULT 1,
  offer_count INTEGER NOT NULL DEFAULT 0,
  chunk_count INTEGER NOT NULL DEFAULT 0,
  raw_bytes INTEGER NOT NULL DEFAULT 0,
  source_updated_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  enabled INTEGER NOT NULL DEFAULT 1,
  disabled_message TEXT,
  commits_today INTEGER NOT NULL DEFAULT 0,
  commits_utc_day TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS holiday_snapshot_chunks (
  origin_code TEXT NOT NULL,
  generation TEXT NOT NULL,
  chunk_idx INTEGER NOT NULL,
  offer_count INTEGER NOT NULL,
  raw_bytes INTEGER NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (origin_code, generation, chunk_idx)
);
