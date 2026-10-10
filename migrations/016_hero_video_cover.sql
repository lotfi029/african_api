-- 016_hero_video_cover.sql — a thumbnail for the home page hero video.
--
-- site_settings.intro_cover_asset_id: the image shown on the hero's
-- click-to-play frame. Filled automatically from YouTube when the video link
-- is saved (copied into media_assets, FR-L-14 — never hot-linked), and
-- replaceable by any image from the file library. ON DELETE RESTRICT like
-- every other cover column: the media library refuses to delete it (409,
-- "used in") while the hero uses it.
--
-- Additive only: an API from before this migration runs unchanged on it.
-- Runs on MySQL 8 and MariaDB 10.11+.
ALTER TABLE site_settings
  ADD COLUMN intro_cover_asset_id BIGINT UNSIGNED NULL AFTER intro_embed_url,
  ADD CONSTRAINT fk_settings_intro_cover FOREIGN KEY (intro_cover_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT;
