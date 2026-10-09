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
  ADD COLUMN intro_ar MEDIUMTEXT NULL AFTER description_en,
  ADD COLUMN intro_en MEDIUMTEXT NULL AFTER intro_ar,
  ADD COLUMN cover_asset_id BIGINT UNSIGNED NULL AFTER intro_en,
  ADD CONSTRAINT fk_bodies_cover FOREIGN KEY (cover_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT;
