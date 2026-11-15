-- =====================================================================
-- darafrica-production-020-022.sql
--
-- UPGRADES an existing production database from migration 019 to 022.
-- Keeps every row. Import through Hostinger's phpMyAdmin (database
-- selected, Import tab) BEFORE deploying the API build that needs it.
--
--   020  products.link_url          — «مجالات عملنا» cards link somewhere
--   021  library_documents (table)  — the library's «الكتب» / «الملفات» pages
--   022  about_items.kind + 'vision' — the /about/vision page
--
-- All three are additive (a new column, a new table, a widened ENUM): the
-- API currently live keeps working on the upgraded schema, so the order is
-- "import this, then deploy". Safe to import once; a second import fails on
-- the duplicate column / existing table and changes nothing.
--
-- VERIFY:
--   SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 3;
--     -- 022_about_vision.sql, 021_library_documents.sql, 020_products_link_url.sql
-- =====================================================================

SET NAMES utf8mb4;

-- 020_products_link_url.sql
ALTER TABLE products
  ADD COLUMN link_url VARCHAR(2048) NULL AFTER price_sar;

-- 021_library_documents.sql
CREATE TABLE library_documents (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type             ENUM('book','file') NOT NULL,
  slug             VARCHAR(191)    NOT NULL,
  title_ar         VARCHAR(191)    NOT NULL,
  title_en         VARCHAR(191)    NULL,
  description_ar   TEXT            NULL,
  description_en   TEXT            NULL,
  author_ar        VARCHAR(191)    NULL,
  author_en        VARCHAR(191)    NULL,
  language_code    VARCHAR(5)      NULL,
  cover_asset_id   BIGINT UNSIGNED NULL,
  file_asset_id    BIGINT UNSIGNED NULL,
  external_url     VARCHAR(2048)   NULL,
  is_published     TINYINT(1)      NOT NULL DEFAULT 0,
  sort_order       INT             NOT NULL DEFAULT 0,
  created_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_library_documents_slug (slug),
  KEY ix_library_documents_page (type, is_published, sort_order),
  CONSTRAINT fk_library_documents_lang  FOREIGN KEY (language_code)  REFERENCES languages (code) ON UPDATE CASCADE,
  CONSTRAINT fk_library_documents_cover FOREIGN KEY (cover_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT,
  CONSTRAINT fk_library_documents_file  FOREIGN KEY (file_asset_id)  REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- 022_about_vision.sql
ALTER TABLE about_items
  MODIFY kind ENUM('goal','mission','value','feature','vision') NOT NULL;

INSERT INTO schema_migrations (version, applied_at) VALUES
  ('020_products_link_url.sql', CURRENT_TIMESTAMP(3)),
  ('021_library_documents.sql', CURRENT_TIMESTAMP(3)),
  ('022_about_vision.sql',      CURRENT_TIMESTAMP(3));
