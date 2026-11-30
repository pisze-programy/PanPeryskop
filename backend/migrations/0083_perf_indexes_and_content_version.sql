CREATE INDEX IF NOT EXISTS idx_posts_approved_food_geo
  ON posts(category, status, lat, lng) WHERE status = 'approved' AND category = 'food';

CREATE INDEX IF NOT EXISTS idx_seed_units_batch ON seed_units(batch_id);
CREATE INDEX IF NOT EXISTS idx_views_post ON views(post_id);
CREATE INDEX IF NOT EXISTS idx_likes_post ON likes(post_id);
CREATE INDEX IF NOT EXISTS idx_dislikes_post ON dislikes(post_id);
CREATE INDEX IF NOT EXISTS idx_recon_failures_batch ON reconciliation_failures(batch_id);
CREATE INDEX IF NOT EXISTS idx_recon_failures_created ON reconciliation_failures(created_at);

ALTER TABLE content_pages ADD COLUMN template_version INTEGER NOT NULL DEFAULT 0;
