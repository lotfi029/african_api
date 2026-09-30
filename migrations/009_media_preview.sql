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
