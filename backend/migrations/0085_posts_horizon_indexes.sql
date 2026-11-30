DROP INDEX IF EXISTS idx_posts_status;
DROP INDEX IF EXISTS idx_posts_bbox;
DROP INDEX IF EXISTS idx_posts_event_date;
CREATE INDEX IF NOT EXISTS idx_posts_approved_events_day_geo
  ON posts(event_date, lat, lng, id, tags)
  WHERE status = 'approved' AND category = 'events';
