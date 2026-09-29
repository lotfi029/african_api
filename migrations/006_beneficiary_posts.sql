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
