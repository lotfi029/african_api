-- =====================================================================
-- darafrica-production-005-007.sql
--
-- Incremental production update for docs/41 (hero CTA link + Beneficiaries),
-- for a database that already holds scripts/darafrica-production-import.sql.
-- Import through Hostinger's phpMyAdmin, for the same reason as that file:
-- `npm run migrate` cannot run on Hostinger shared hosting.
--
-- Contents, verbatim from migrations/:
--   005_cta_url.sql                        (adds site_settings.cta_url_ar/en)
--   006_beneficiary_posts.sql
--   007_beneficiary_post_attachments.sql
-- plus the schema_migrations rows scripts/migrate.mjs would have written.
--
-- ORDER OF DEPLOY: import this file BEFORE the new API ships. Every change is
-- additive, so the API that is running now keeps working with the new columns
-- and tables; the new API selects site_settings.cta_url_ar and would fail
-- every /home request with "Unknown column" if it started first.
--
-- NOT RE-RUNNABLE. MySQL/MariaDB commit DDL immediately, so a failure part-way
-- leaves earlier statements applied, and phpMyAdmin stops at the first error.
-- Re-importing the whole file then fails on what already exists ("Duplicate
-- column", "Table already exists").
--
-- BEFORE IMPORTING (and before any retry) — check what is already applied.
-- These are read-only; run them in phpMyAdmin's SQL tab:
--   SHOW COLUMNS FROM site_settings LIKE 'cta_url%';            -- (a)
--   SHOW TABLES LIKE 'beneficiary%';                            -- (b)
--   SELECT version FROM schema_migrations WHERE version >= '005';  -- (c)
--
-- Then import from the first section that is NOT yet applied:
--   (a) no rows                         → import the whole file
--   (a) 2 rows, (b) no rows             → start at "migrations/006_beneficiary_posts.sql"
--                                         (if SELECT cta_url_ar FROM site_settings is NULL,
--                                         run 005's UPDATE statement first)
--   (b) only beneficiary_posts          → start at "migrations/007_beneficiary_post_attachments.sql"
--   (b) both tables                     → run only the Bookkeeping INSERT at the end
--   (c) lists 005, 006 and 007          → nothing to do
-- To import part of the file, paste the sections from that point onward into
-- the SQL tab (keep the SET NAMES line) rather than using Import.
--
-- AFTER IMPORTING — verify:
--   SELECT cta_url_ar, cta_url_en FROM site_settings;   -- the two byenah.com URLs
--   SELECT COUNT(*) FROM beneficiary_posts;             -- 0
--   SELECT COUNT(*) FROM beneficiary_post_attachments;  -- 0
--   SELECT version FROM schema_migrations ORDER BY version;  -- 001, 002, 004, 005, 006, 007
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/005_cta_url.sql
-- ---------------------------------------------------------------------
-- Hero CTA target (docs/41 §1). The frontend used to hard-code the button's
-- link to the audio library; it is now a setting so changing it needs no
-- deploy. NULL = fall back to the library, exactly as before.
--
-- https:// only, enforced by the admin DTO (updateSiteSettingsSchema), so a
-- stored value is always safe to render as an <a href>.
ALTER TABLE site_settings
  ADD COLUMN cta_url_ar VARCHAR(500) NULL AFTER cta_label_en,
  ADD COLUMN cta_url_en VARCHAR(500) NULL AFTER cta_url_ar;

UPDATE site_settings
   SET cta_url_ar = 'https://african.byenah.com/ar',
       cta_url_en = 'https://african.byenah.com/en'
 WHERE id = 1;

-- ---------------------------------------------------------------------
-- migrations/006_beneficiary_posts.sql
-- ---------------------------------------------------------------------
-- المستفيدون — beneficiary feedback posts (docs/41 §3). Admin-authored only:
-- editors write each post from feedback received off-platform (WhatsApp,
-- email, paper, events), so there is no public submission and no personal
-- data beyond what the editor chooses to publish.
--
-- Split from the attachments table (007) on purpose: MySQL/MariaDB commit DDL
-- immediately, so scripts/migrate.mjs's per-file transaction cannot roll back
-- a half-applied file. One table per file keeps a failed migration retryable.
--
-- utf8mb4_unicode_ci like every other table (Hostinger runs MariaDB — see the
-- header of 001_schema.sql). Keep docs/12-database.md in step.
CREATE TABLE beneficiary_posts (
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug             VARCHAR(191)    NOT NULL,
  title_ar         VARCHAR(191)    NOT NULL,
  title_en         VARCHAR(191)    NULL,
  excerpt_ar       TEXT            NULL,          -- card text; derived from body_ar at read time when NULL
  excerpt_en       TEXT            NULL,
  body_ar          MEDIUMTEXT      NULL,          -- Markdown (the "text" of the post)
  body_en          MEDIUMTEXT      NULL,
  person_name_ar   VARCHAR(191)    NOT NULL,      -- who gave the feedback
  person_name_en   VARCHAR(191)    NULL,
  person_role_ar   VARCHAR(191)    NULL,          -- e.g. «خريج دورة الهوسا»
  person_role_en   VARCHAR(191)    NULL,
  country_ar       VARCHAR(191)    NULL,
  country_en       VARCHAR(191)    NULL,
  programme_ar     VARCHAR(191)    NULL,          -- the course / programme the feedback is about
  programme_en     VARCHAR(191)    NULL,
  rating           TINYINT UNSIGNED NULL,         -- 1..5 stars, optional
  language_code    VARCHAR(5)      NULL,          -- optional link to a language (chips + library link)
  cover_asset_id   BIGINT UNSIGNED NULL,          -- optional; the card falls back to the first image attachment
  published_on     DATE            NOT NULL,
  is_published     TINYINT(1)      NOT NULL DEFAULT 0,
  is_featured      TINYINT(1)      NOT NULL DEFAULT 0,  -- home teaser
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_benef_slug (slug),
  -- Newest first is `published_on DESC, id DESC`; InnoDB scans these backwards.
  KEY ix_benef_feed (is_published, published_on, id),
  KEY ix_benef_featured (is_published, is_featured, published_on, id),
  KEY ix_benef_lang (language_code, is_published),
  CONSTRAINT ck_benef_rating CHECK (rating IS NULL OR rating BETWEEN 1 AND 5),
  CONSTRAINT fk_benef_lang   FOREIGN KEY (language_code)  REFERENCES languages (code)   ON UPDATE CASCADE,
  CONSTRAINT fk_benef_cover  FOREIGN KEY (cover_asset_id) REFERENCES media_assets (id)  ON DELETE RESTRICT,
  CONSTRAINT fk_benef_author FOREIGN KEY (created_by)     REFERENCES users (id)         ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/007_beneficiary_post_attachments.sql
-- ---------------------------------------------------------------------
-- Attachments of a beneficiary post (docs/41 §3): images and PDFs from the
-- media library, any number per post (capped at 20 by the API), each with an
-- optional caption, in a chosen order. Same shape as meeting_attachments.
--
-- ON DELETE RESTRICT on asset_id: a file attached to a post cannot be deleted
-- from the media library (FR-F-04). Deleting the post cascades the rows only —
-- the files stay in the library.
CREATE TABLE beneficiary_post_attachments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  post_id     BIGINT UNSIGNED NOT NULL,
  asset_id    BIGINT UNSIGNED NOT NULL,          -- media_assets.kind = 'image' | 'pdf'
  caption_ar  VARCHAR(255)    NULL,
  caption_en  VARCHAR(255)    NULL,
  sort_order  INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_benef_att (post_id, asset_id),
  KEY ix_benef_att_order (post_id, sort_order),
  CONSTRAINT fk_benef_att_post  FOREIGN KEY (post_id)  REFERENCES beneficiary_posts (id) ON DELETE CASCADE,
  CONSTRAINT fk_benef_att_asset FOREIGN KEY (asset_id) REFERENCES media_assets (id)      ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- Bookkeeping (same rows migrate.mjs writes)
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES
  ('005_cta_url.sql'),
  ('006_beneficiary_posts.sql'),
  ('007_beneficiary_post_attachments.sql');
