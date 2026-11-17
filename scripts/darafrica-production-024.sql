-- =====================================================================
-- darafrica-production-024.sql
--
-- UPGRADES an existing production database from migration 023 to 024.
-- Keeps every row. Import through Hostinger's phpMyAdmin (database
-- selected, Import tab) BEFORE deploying the API build that needs it.
--
--   024  partners.type + partners.year — the partners page's groups and the
--        year each partnership started (library & partners redesign)
--
-- Additive (two new columns with defaults, one new index): the API currently
-- live keeps working on the upgraded schema, so the order is "import this,
-- then deploy". Every existing partner becomes a 'supporter' with no year;
-- change either in the admin afterwards. Safe to import once; a second
-- import fails on the duplicate column and changes nothing.
--
-- VERIFY:
--   SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 2;
--     -- 024_partner_type_year.sql, 023_home_featured.sql
--   SHOW COLUMNS FROM partners LIKE 'type';
-- =====================================================================

SET NAMES utf8mb4;

-- 024_partner_type_year.sql
ALTER TABLE partners
  ADD COLUMN type ENUM('implementation','supporter','award') NOT NULL DEFAULT 'supporter' AFTER slug,
  ADD COLUMN year SMALLINT UNSIGNED NULL AFTER url,
  ADD KEY ix_partners_page_group (is_published, show_on_page, type, sort_order);

INSERT INTO schema_migrations (version, applied_at) VALUES
  ('024_partner_type_year.sql', CURRENT_TIMESTAMP(3));
