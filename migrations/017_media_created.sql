-- 017_media_created.sql — the admin media library's sort.
--
-- GET /admin/media lists every kind ORDER BY created_at DESC. ix_assets_kind
-- (kind, created_at) cannot serve that across kinds, so MySQL sorted the
-- whole table on every page (EXPLAIN: Using filesort). AFRICA-PERF 5.8.
--
-- Additive only: an API from before this migration runs unchanged on it.
-- Runs on MySQL 8 and MariaDB 10.11+.
ALTER TABLE media_assets ADD KEY ix_assets_recent (created_at);
