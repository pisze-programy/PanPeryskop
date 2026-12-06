ALTER TABLE posts ADD COLUMN rank_score REAL NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN signal_flags INTEGER NOT NULL DEFAULT 0;
ALTER TABLE posts ADD COLUMN sources_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE posts ADD COLUMN first_seen_at INTEGER;

-- Keep legacy D1 seed_raw parity for writeRawRows() and unit tests.
ALTER TABLE seed_raw ADD COLUMN raw_rank_score REAL NOT NULL DEFAULT 0;
ALTER TABLE seed_raw ADD COLUMN raw_signal_flags INTEGER NOT NULL DEFAULT 0;
ALTER TABLE seed_raw ADD COLUMN sources_count INTEGER NOT NULL DEFAULT 1;
ALTER TABLE seed_raw ADD COLUMN first_seen_at INTEGER;
