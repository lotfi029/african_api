-- 021_library_documents.sql — the library's «الكتب» (books) and «الملفات» (files) pages.
--
-- library_items is a catalogue of provider links (audio/video/podcast/image,
-- decision D-12) whose publish rules require a resolved embed, so books and
-- files get their own table. A row points either at an uploaded PDF
-- (file_asset_id → media_assets, kind 'pdf') or at any external URL
-- (external_url) — a file can simply redirect to another page. At least one
-- of the two is required to publish (enforced in the API, not here, so a
-- draft can be saved half-filled).
--
-- A new table only: an API from before this migration never touches it.
-- Runs on MySQL 8 and MariaDB 10.11+.
-- Production gets this through scripts/darafrica-production-020-022.sql.
CREATE TABLE library_documents (               -- المكتبة: الكتب · الملفات
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type             ENUM('book','file') NOT NULL,
  slug             VARCHAR(191)    NOT NULL,
  title_ar         VARCHAR(191)    NOT NULL,
  title_en         VARCHAR(191)    NULL,
  description_ar   TEXT            NULL,
  description_en   TEXT            NULL,
  author_ar        VARCHAR(191)    NULL,       -- books: المؤلف
  author_en        VARCHAR(191)    NULL,
  language_code    VARCHAR(5)      NULL,       -- the document's own language, optional
  cover_asset_id   BIGINT UNSIGNED NULL,       -- an image
  file_asset_id    BIGINT UNSIGNED NULL,       -- an uploaded PDF
  external_url     VARCHAR(2048)   NULL,       -- or a link to anywhere else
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
