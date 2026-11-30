CREATE INDEX IF NOT EXISTS idx_travel_events_start ON travel_events(start_ms);
CREATE INDEX IF NOT EXISTS idx_travel_events_tag_start ON travel_events(tag, start_ms);
