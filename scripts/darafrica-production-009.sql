-- =====================================================================
-- darafrica-production-009.sql
--
-- Production update for PDF previews (doc 45 §B1): adds
-- media_assets.preview_ready. Import through Hostinger's phpMyAdmin
-- (`npm run migrate` cannot run on Hostinger shared hosting, and refuses a
-- remote host since doc 43).
--
-- Contents, verbatim from migrations/:
--   009_media_preview.sql   (media_assets.preview_ready; 1 for every image)
-- plus the schema_migrations row scripts/migrate.mjs would have written.
--
-- ORDER OF DEPLOY: import this file BEFORE the API that needs it. The new API
-- selects media_assets.preview_ready on every page with an image, so started
-- first it fails them with "Unknown column". The change is additive: the API
-- running now keeps working with the new column in the meantime.
--
-- NOT RE-RUNNABLE AS A WHOLE: the ALTER fails with "Duplicate column" the
-- second time. The UPDATE on its own is safe to repeat.
--
-- BEFORE IMPORTING (and before any retry) — read-only:
--   SHOW COLUMNS FROM media_assets LIKE 'preview_ready';                -- (a)
--   SELECT version FROM schema_migrations WHERE version = '009_media_preview.sql';  -- (b)
--
-- Then:
--   (a) no rows            → import the whole file
--   (a) 1 row, (b) no rows → paste the UPDATE and the Bookkeeping INSERT into
--                            the SQL tab (keep the SET NAMES line)
--   (b) 1 row              → nothing to do
--
-- AFTER IMPORTING — verify:
--   SELECT kind, preview_ready, COUNT(*) FROM media_assets GROUP BY kind, preview_ready;
--     -- every image row has preview_ready = 1; every pdf row 0
--   SELECT version FROM schema_migrations WHERE version = '009_media_preview.sql';  -- 1 row
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/009_media_preview.sql
-- ---------------------------------------------------------------------
-- 009_media_preview.sql — PDF previews (doc 45 §B1).
--
-- A PDF's first-page preview is stored as that PDF's own thumb/card/full
-- media_variants (uploaded by the admin's browser via
-- PUT /admin/media/:id/preview), so /files/:publicId/thumb works for a PDF
-- exactly as it does for an image, behind the same publication gate.
-- preview_ready says whether those variants exist yet: always 1 for an image
-- (its variants are made on upload), 0 for a PDF until a preview is uploaded.
--
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-009.sql (phpMyAdmin), not migrate.mjs.
ALTER TABLE media_assets
  ADD COLUMN preview_ready TINYINT(1) NOT NULL DEFAULT 0 AFTER height_px;

UPDATE media_assets SET preview_ready = 1 WHERE kind = 'image';

-- ---------------------------------------------------------------------
-- Bookkeeping
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES ('009_media_preview.sql');
