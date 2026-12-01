ALTER TABLE posts ADD COLUMN geo_tile TEXT;

UPDATE posts
SET geo_tile = (CAST(lat * 2 AS INTEGER) - (lat * 2 < CAST(lat * 2 AS INTEGER)))
  || ':'
  || (CAST(lng * 2 AS INTEGER) - (lng * 2 < CAST(lng * 2 AS INTEGER)))
WHERE lat IS NOT NULL AND lng IS NOT NULL;

DROP INDEX IF EXISTS idx_posts_approved_events_day_geo;

CREATE INDEX IF NOT EXISTS idx_posts_approved_events_tile_day
  ON posts(geo_tile, event_date, id, lat, lng, tags)
  WHERE status = 'approved' AND category = 'events';

CREATE INDEX IF NOT EXISTS idx_posts_approved_live_created
  ON posts(created_at, lat, lng)
  WHERE status = 'approved' AND category = 'live';

CREATE INDEX IF NOT EXISTS idx_posts_rejected
  ON posts(event_date, created_at)
  WHERE status = 'rejected';

CREATE INDEX IF NOT EXISTS idx_users_session_token
  ON users(session_token)
  WHERE session_token IS NOT NULL;
