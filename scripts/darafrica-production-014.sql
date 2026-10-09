-- =====================================================================
-- darafrica-production-014.sql
--
-- Production update for the General Assembly hub and the governance
-- document pages (doc 51 §1, PR E). Import through Hostinger's phpMyAdmin
-- (`npm run migrate` cannot run on Hostinger shared hosting, and refuses a
-- remote host since doc 43).
--
-- Contents, from migrations/:
--   014_assembly_and_doc_pages.sql   (4 doc categories, policies/plans
--   renames and page order, governance_bodies.intro_ar/intro_en/cover_asset_id)
-- with two changes: ADD COLUMN IF NOT EXISTS (production is MariaDB 11.8;
-- MySQL 8 lacks it, which is why the migration itself doesn't use it), and
-- the foreign key added in a separate, guarded step (below). Plus the
-- schema_migrations row scripts/migrate.mjs would have written.
--
-- Needs 013 first (darafrica-production-013.sql).
--
-- ORDER OF DEPLOY: import this file BEFORE the API that needs it (API PR
-- feat/assembly-and-doc-pages). The new API selects governance_bodies.intro_*
-- and cover_asset_id on every governance read, so started first it fails
-- them with "Unknown column". The change is additive: the API running now
-- keeps working with the new columns and categories (the new pages simply
-- have no link yet, and the renamed categories just read differently).
--
-- DOCUMENTS ARE NOT MOVED. Production content differs from the seed, so
-- every document stays in its category. After importing, move the ones that
-- belong on a new page with darafrica-production-014-moves.sql (optional,
-- filled in by hand).
--
-- RE-RUNNABLE: each category is inserted only if its slug is absent; the
-- renames set fixed values; IF NOT EXISTS skips the columns once added; the
-- foreign key is added only if information_schema doesn't list it yet; the
-- bookkeeping row is INSERT IGNORE.
--
-- NOTE: the foreign-key guard (information_schema + PREPARE) is a new
-- pattern for these bundles — earlier ones only declared foreign keys inside
-- CREATE TABLE. It is plain SQL (no MariaDB-only syntax) and was run on
-- MySQL 8 locally; the rest of this file has been checked by eye only.
--
-- BEFORE IMPORTING — read-only:
--   SELECT VERSION();                                                   -- (a) MariaDB (11.8 expected)
--   SELECT slug, name_ar, sort_order FROM doc_categories ORDER BY sort_order;      -- (b) today's categories
--   SHOW COLUMNS FROM governance_bodies WHERE Field IN ('intro_ar','intro_en','cover_asset_id');  -- (c)
--   SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
--    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_bodies_cover';  -- (d)
--   SELECT version FROM schema_migrations WHERE version = '014_assembly_and_doc_pages.sql';  -- (e)
--
-- Then:
--   (a) not MariaDB                                        → stop: IF NOT EXISTS is MariaDB syntax
--   (b) lists all 8 slugs, (c) 3 rows, (d) and (e) 1 row   → nothing to do
--   otherwise                                              → import the whole file
--
-- AFTER IMPORTING — verify:
--   SELECT slug, name_ar, name_en, layout, sort_order FROM doc_categories ORDER BY sort_order;
--     -- plans 1 · strategic-plans 2 · financial-reports 3 · reports 4 ·
--     -- policies 5 (السياسات) · regulations 6 · committees 7 · governance 8
--   SHOW COLUMNS FROM governance_bodies WHERE Field IN ('intro_ar','intro_en','cover_asset_id');  -- 3 rows
--   SELECT CONSTRAINT_NAME FROM information_schema.TABLE_CONSTRAINTS
--    WHERE CONSTRAINT_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'fk_bodies_cover';  -- 1 row
--   SELECT version FROM schema_migrations WHERE version = '014_assembly_and_doc_pages.sql';  -- 1 row
--
-- THEN: deploy the API, purge the cache (admin → Ops → Cache), and open
-- /api/v1/governance/categories and /api/v1/governance/bodies/assembly.
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/014_assembly_and_doc_pages.sql (ADD COLUMN IF NOT EXISTS;
-- foreign key moved to the guarded step below)
-- ---------------------------------------------------------------------
-- 014_assembly_and_doc_pages.sql — General Assembly hub + document pages (doc 51 §1.1).
--
-- 1. Four new document categories, same mechanism as plans/reports: a new
--    page is a row, not code. Guarded by NOT EXISTS on the slug, so a fresh
--    database (whose 002_seed.sql already has them) and a re-run are no-ops.
-- 2. "اللوائح والسياسات" is split: the existing `policies` row becomes
--    السياسات (slug kept, so URLs and its documents stay), اللوائح is new.
--    Final page order: الخطة التشغيلية · الخطة الاستراتيجية · التقارير المالية ·
--    التقارير السنوية · السياسات · اللوائح · اللجان · حوكمة (D1: kept, last).
--    No document moves here — production content differs from the seed; see
--    scripts/darafrica-production-014-moves.sql.
-- 3. governance_bodies.intro_ar/intro_en (Markdown) and cover_asset_id for
--    the hub page GET /governance/bodies/:slug.
--
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-014.sql (phpMyAdmin), not migrate.mjs.
INSERT INTO doc_categories (slug, name_ar, name_en, layout, is_published, sort_order)
SELECT 'financial-reports', 'التقارير المالية', 'Financial reports', 'by_year', 1, 3 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM doc_categories WHERE slug = 'financial-reports');
INSERT INTO doc_categories (slug, name_ar, name_en, layout, is_published, sort_order)
SELECT 'strategic-plans', 'الخطة الاستراتيجية', 'Strategic plan', 'by_year', 1, 2 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM doc_categories WHERE slug = 'strategic-plans');
INSERT INTO doc_categories (slug, name_ar, name_en, layout, is_published, sort_order)
SELECT 'regulations', 'اللوائح', 'Regulations', 'by_order', 1, 6 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM doc_categories WHERE slug = 'regulations');
INSERT INTO doc_categories (slug, name_ar, name_en, layout, is_published, sort_order)
SELECT 'committees', 'اللجان', 'Committees', 'by_order', 1, 7 FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM doc_categories WHERE slug = 'committees');

UPDATE doc_categories SET name_ar = 'السياسات', name_en = 'Policies', sort_order = 5 WHERE slug = 'policies';
UPDATE doc_categories SET name_ar = 'الخطة التشغيلية', name_en = 'Operating plan', sort_order = 1 WHERE slug = 'plans';
UPDATE doc_categories SET sort_order = 4 WHERE slug = 'reports';
UPDATE doc_categories SET sort_order = 8 WHERE slug = 'governance';

ALTER TABLE governance_bodies
  ADD COLUMN IF NOT EXISTS intro_ar MEDIUMTEXT NULL AFTER description_en,
  ADD COLUMN IF NOT EXISTS intro_en MEDIUMTEXT NULL AFTER intro_ar,
  ADD COLUMN IF NOT EXISTS cover_asset_id BIGINT UNSIGNED NULL AFTER intro_en;

-- ---------------------------------------------------------------------
-- Foreign key, added only if absent (so a re-run doesn't fail on a
-- duplicate constraint name).
-- ---------------------------------------------------------------------
SET @fk_bodies_cover := (
  SELECT COUNT(*) FROM information_schema.TABLE_CONSTRAINTS
   WHERE CONSTRAINT_SCHEMA = DATABASE() AND TABLE_NAME = 'governance_bodies'
     AND CONSTRAINT_NAME = 'fk_bodies_cover' AND CONSTRAINT_TYPE = 'FOREIGN KEY');
SET @sql := IF(@fk_bodies_cover = 0,
  'ALTER TABLE governance_bodies ADD CONSTRAINT fk_bodies_cover FOREIGN KEY (cover_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT',
  'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------
-- Bookkeeping
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES ('014_assembly_and_doc_pages.sql');
