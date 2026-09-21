-- =====================================================================
-- darafrica-production-import.sql
--
-- One-shot production schema + reference content for africa_api, ported to
-- MariaDB and intended to be imported through Hostinger's phpMyAdmin,
-- because `npm run migrate` cannot be run on Hostinger shared hosting
-- (npm is not available over SSH there, and scripts/migrate.mjs imports
-- `dotenv`, which is a devDependency).
--
-- Generated 20 September 2026 from:
--   migrations/001_schema.sql          (collation ported, see below)
--   migrations/002_seed.sql            (verbatim)
--   migrations/004_about_item_icon.sql (verbatim)
-- plus the schema_migrations / typeorm_metadata bookkeeping that
-- scripts/migrate.mjs would otherwise have written itself.
--
-- migrations/dev/003_dev_sample.sql is DELIBERATELY NOT INCLUDED. It holds
-- fake content and two dev user accounts. migrate.mjs gates it behind
-- NODE_ENV !== 'production'; a manual phpMyAdmin import has no such gate,
-- so this file is the gate. Do not add it.
--
-- PORT 2: meetings.meeting_year is generated with
-- CAST(YEAR(held_on) AS CHAR(4) CHARACTER SET utf8mb4), not
-- DATE_FORMAT(held_on,'%Y'). MariaDB refuses DATE_FORMAT in a GENERATED
-- ALWAYS AS clause outright (ERROR 1901). The replacement works on MySQL 8
-- too, so dev and production keep one schema.
--
-- PORT 1: every table collates utf8mb4_unicode_ci, not MySQL 8's
-- utf8mb4_0900_ai_ci, which does not exist in MariaDB. The same string must
-- appear as `charset` in src/database/database.module.ts or
-- MediaService.findUsages() dies with "Illegal mix of collations" and asset
-- deletion breaks. See 38-hostinger-shared-deployment-review.md §1.
--
-- BEFORE IMPORTING
--   1. Create the database in hPanel and select it in phpMyAdmin. Do not
--      add a CREATE DATABASE / USE statement here — hPanel owns the name.
--   2. Confirm the database's own default collation is utf8mb4_unicode_ci
--      (phpMyAdmin > Operations). Every CREATE TABLE below sets its own
--      collation explicitly, so this only affects the two bookkeeping
--      tables at the end, but it costs nothing to get right.
--
-- AFTER IMPORTING — verify, do not assume:
--   SELECT COUNT(*) FROM users;           -- must be 0
--   SELECT COUNT(*) FROM library_items;   -- must be 0
--   SELECT COUNT(*) FROM posts;           -- must be 0
--   SELECT COUNT(*) FROM meetings;        -- must be 0
--   SELECT COUNT(*) FROM products;        -- must be 0
--   SELECT COUNT(*) FROM partners;        -- must be 0
--   SELECT COUNT(*) FROM doc_categories;  -- must be 4   (reference content)
--   SELECT COUNT(*) FROM languages;       -- must be > 0 (reference content)
--   SELECT TABLE_NAME, TABLE_COLLATION FROM information_schema.TABLES
--     WHERE TABLE_SCHEMA = DATABASE();    -- all utf8mb4_unicode_ci, 27 rows
--                                         -- + schema_migrations + typeorm_metadata
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;
SET FOREIGN_KEY_CHECKS = 0;
SET SQL_MODE = 'STRICT_ALL_TABLES';



-- =====================================================================
-- 001_schema.sql  (collation ported to utf8mb4_unicode_ci)
-- =====================================================================

-- 001_schema.sql
-- Transcribed verbatim from 12-database.md §3. Do not edit ad hoc — if
-- something here looks wrong, fix 12-database.md and add a new migration;
-- the document and the database must stay in step (13-backend-build-plan.md
-- P2). Table order follows the FK order given in the build plan.
--
-- ONE DELIBERATE DEVIATION from 12-database.md, 20 September 2026
-- (38-hostinger-shared-deployment-review.md §1): every table below collates
-- utf8mb4_unicode_ci, not MySQL 8's utf8mb4_0900_ai_ci. The deployment target
-- is Hostinger shared hosting, which runs MariaDB, where 0900_ai_ci does not
-- exist at all — the first CREATE TABLE would fail with "Unknown collation".
-- utf8mb4_unicode_ci was chosen over the closer utf8mb4_uca1400_ai_ci because
-- it exists on every MariaDB from 5.5 onward and Hostinger does not publish
-- which version it runs; both are case- and accent-insensitive and both treat
-- أ/إ/آ/ا as equal.
--
-- This is safe here for a reason worth writing down: Arabic search does NOT
-- depend on the collation. normalizeAr() (src/common/text/normalize-ar.ts) is
-- applied on both sides — at write time when building search_text, and at read
-- time to the ?q= term before it reaches MATCH ... AGAINST — so the folding
-- happens in the application, not in the comparison. Slug uniqueness is
-- normalised in code before the unique key is consulted, for the same reason.
--
-- The collation IS load-bearing in exactly one place: MediaService.findUsages()
-- is a nine-way UNION ALL mixing string literals with table columns, and a
-- literal takes the CONNECTION's collation while a column takes the TABLE's.
-- If they differ, that query dies with "Illegal mix of collations" and asset
-- deletion breaks — nothing else does, so it ships unnoticed. Whatever
-- collation is on the tables here MUST also be the `charset` value in
-- src/database/database.module.ts. Change one, change the other.

-- ===================================================================
-- 3.1 Accounts
-- ===================================================================

CREATE TABLE users (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name           VARCHAR(120)    NOT NULL,
  email          VARCHAR(191)    NOT NULL,
  password_hash  VARCHAR(255)    NOT NULL,           -- Argon2id
  role           ENUM('admin','editor') NOT NULL DEFAULT 'editor',
  is_locked      TINYINT(1)      NOT NULL DEFAULT 0, -- set after repeated failed sign-ins
  failed_logins  SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  last_login_at  DATETIME(3)     NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_users_email (email)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE sessions (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id        BIGINT UNSIGNED NOT NULL,
  token_hash     CHAR(64)        NOT NULL,           -- SHA-256 of the 32-byte cookie value
  expires_at     DATETIME(3)     NOT NULL,           -- absolute: created_at + 30 days
  last_seen_at   DATETIME(3)     NOT NULL,           -- idle timeout measured from here (8 h)
  revoked_at     DATETIME(3)     NULL,
  user_agent     VARCHAR(255)    NULL,
  ip_hash        CHAR(64)        NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_session_hash (token_hash),
  KEY ix_session_user (user_id, revoked_at, expires_at),
  CONSTRAINT fk_session_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE auth_tokens (                           -- invitations and password resets
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  user_id     BIGINT UNSIGNED NOT NULL,
  purpose     ENUM('invite','reset') NOT NULL,
  token_hash  CHAR(64)        NOT NULL,
  expires_at  DATETIME(3)     NOT NULL,              -- invite 48 h, reset 60 min
  used_at     DATETIME(3)     NULL,                  -- single use
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_authtok_hash (token_hash),
  KEY ix_authtok_user (user_id, purpose, used_at),
  CONSTRAINT fk_authtok_user FOREIGN KEY (user_id) REFERENCES users (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Session semantics (decision D-06): the cookie holds 32 random bytes; only
-- the SHA-256 lands in the table, so a database leak does not yield usable
-- sessions. A session is valid when
--   revoked_at IS NULL AND expires_at > NOW() AND last_seen_at > NOW() - INTERVAL 8 HOUR
-- last_seen_at is written at most once a minute, not on every request.
-- Sign-out, "end all other sessions", an admin locking an account and a
-- password change all work by setting revoked_at — each takes effect on the
-- very next request, which is the reason this design was chosen over JWTs.
-- Expired rows are removed by the nightly job; they are harmless until then.
--
-- Rule enforced in code, not SQL: the last remaining admin cannot be demoted
-- or deleted, and no user may change their own role or delete their own
-- account (FR-A-03).

-- ===================================================================
-- 3.2 Files
-- ===================================================================

CREATE TABLE media_assets (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  public_id      CHAR(36)        NOT NULL,            -- used in /files/:public_id
  kind           ENUM('image','pdf') NOT NULL,
  mime_type      VARCHAR(100)    NOT NULL,
  size_bytes     INT UNSIGNED    NOT NULL,
  original_name  VARCHAR(255)    NOT NULL,
  storage_key    VARCHAR(255)    NOT NULL,            -- assets/2026/09/<uuid>.webp
  checksum_sha256 CHAR(64)       NOT NULL,            -- duplicate detection
  width_px       SMALLINT UNSIGNED NULL,
  height_px      SMALLINT UNSIGNED NULL,
  alt_ar         VARCHAR(255)    NULL,                -- required before an image may be attached
  alt_en         VARCHAR(255)    NULL,
  uploaded_by    BIGINT UNSIGNED NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_assets_public (public_id),
  UNIQUE KEY uq_assets_checksum (checksum_sha256),
  KEY ix_assets_kind (kind, created_at),
  CONSTRAINT fk_assets_user FOREIGN KEY (uploaded_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE media_variants (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  asset_id   BIGINT UNSIGNED NOT NULL,
  label      ENUM('thumb','card','full') NOT NULL,    -- 400 / 800 / 1600 px wide, WebP
  storage_key VARCHAR(255)   NOT NULL,
  width_px   SMALLINT UNSIGNED NOT NULL,
  size_bytes INT UNSIGNED    NOT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_variant (asset_id, label),
  CONSTRAINT fk_variant_asset FOREIGN KEY (asset_id) REFERENCES media_assets (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Every foreign key pointing at media_assets in this file uses
-- ON DELETE RESTRICT. That is what makes FR-F-04 ("a file in use cannot be
-- deleted") a guarantee rather than a check the API might forget. The API
-- catches the constraint error and returns the list of usages.

-- ===================================================================
-- 3.3 Site settings (single row)
-- ===================================================================

CREATE TABLE site_settings (
  id                BIGINT UNSIGNED NOT NULL DEFAULT 1,
  licence_no        VARCHAR(40)  NULL,
  authority_ar      VARCHAR(191) NULL,
  authority_en      VARCHAR(191) NULL,
  founded_year      CHAR(4)      NULL,
  hero_title_ar     VARCHAR(191) NOT NULL,
  hero_title_en     VARCHAR(191) NULL,
  tagline_ar        TEXT         NOT NULL,
  tagline_en        TEXT         NULL,
  cta_label_ar      VARCHAR(120) NULL,
  cta_label_en      VARCHAR(120) NULL,
  video_title_ar    VARCHAR(120) NULL,
  video_title_en    VARCHAR(120) NULL,
  intro_source_url  VARCHAR(500) NULL,         -- the hero video: resolved exactly like a library item
  intro_source_type ENUM('youtube','soundcloud','spotify','upload','link') NULL,
  intro_embed_url   VARCHAR(500) NULL,
  gate_title_ar     VARCHAR(191) NULL,
  gate_title_en     VARCHAR(191) NULL,
  gate_lede_ar      TEXT         NULL,
  gate_lede_en      TEXT         NULL,
  updated_by        BIGINT UNSIGNED NULL,
  updated_at        DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT ck_settings_single CHECK (id = 1),
  CONSTRAINT fk_settings_user FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===================================================================
-- 3.4 Home page collections
-- ===================================================================

CREATE TABLE stats (                          -- أرقام وإحصائيات
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  value      BIGINT          NOT NULL,
  label_ar   VARCHAR(120)    NOT NULL,
  label_en   VARCHAR(120)    NULL,
  sub_ar     VARCHAR(191)    NULL,
  sub_en     VARCHAR(191)    NULL,
  is_published TINYINT(1)    NOT NULL DEFAULT 1,
  sort_order INT             NOT NULL DEFAULT 0,
  created_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_stats_order (is_published, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE about_items (                    -- من نحن + مميزات الجمعية
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  kind       ENUM('goal','mission','value','feature') NOT NULL,
  title_ar   VARCHAR(191)    NOT NULL,
  title_en   VARCHAR(191)    NULL,
  body_ar    TEXT            NULL,
  body_en    TEXT            NULL,
  is_published TINYINT(1)    NOT NULL DEFAULT 1,
  sort_order INT             NOT NULL DEFAULT 0,
  created_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_about_kind (kind, is_published, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE posts (                          -- آخر الأخبار
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug          VARCHAR(191)    NOT NULL,
  title_ar      VARCHAR(191)    NOT NULL,
  title_en      VARCHAR(191)    NULL,
  excerpt_ar    TEXT            NULL,
  excerpt_en    TEXT            NULL,
  body_ar       MEDIUMTEXT      NULL,          -- Markdown
  body_en       MEDIUMTEXT      NULL,
  cover_asset_id BIGINT UNSIGNED NULL,          -- required before publishing (the prototype marks it *)
  published_on  DATE            NOT NULL,
  is_published  TINYINT(1)      NOT NULL DEFAULT 0,
  created_by    BIGINT UNSIGNED NULL,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_posts_slug (slug),
  KEY ix_posts_feed (is_published, published_on DESC),
  CONSTRAINT fk_posts_cover FOREIGN KEY (cover_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT,
  CONSTRAINT fk_posts_author FOREIGN KEY (created_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE products (                       -- منتجاتنا
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug          VARCHAR(191)    NOT NULL,
  title_ar      VARCHAR(191)    NOT NULL,
  title_en      VARCHAR(191)    NULL,
  summary_ar    TEXT            NULL,
  summary_en    TEXT            NULL,
  price_sar     DECIMAL(12,2)   NULL,          -- NULL = donor chooses the amount (prototype wrote 0; the seed maps 0 → NULL)
  image_asset_id BIGINT UNSIGNED NULL,
  is_published  TINYINT(1)      NOT NULL DEFAULT 0,
  sort_order    INT             NOT NULL DEFAULT 0,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_products_slug (slug),
  KEY ix_products_order (is_published, sort_order),
  CONSTRAINT fk_products_image FOREIGN KEY (image_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE partners (                       -- شركاء النجاح
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name_ar       VARCHAR(191)    NOT NULL,
  name_en       VARCHAR(191)    NULL,
  brief_ar      VARCHAR(255)    NULL,
  brief_en      VARCHAR(255)    NULL,
  logo_asset_id BIGINT UNSIGNED NULL,
  url           VARCHAR(255)    NULL,
  is_published  TINYINT(1)      NOT NULL DEFAULT 1,
  sort_order    INT             NOT NULL DEFAULT 0,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_partners_order (is_published, sort_order),
  CONSTRAINT fk_partners_logo FOREIGN KEY (logo_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE channels (                       -- تواصل معنا + التذييل
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type          ENUM('phone','whatsapp','email','address','hours','social') NOT NULL,
  label_ar      VARCHAR(120)    NOT NULL,
  label_en      VARCHAR(120)    NULL,
  value         VARCHAR(255)    NULL,
  url           VARCHAR(255)    NULL,          -- empty = render as plain text
  icon_asset_id BIGINT UNSIGNED NULL,
  is_published  TINYINT(1)      NOT NULL DEFAULT 1,
  sort_order    INT             NOT NULL DEFAULT 0,
  created_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_channels_order (type, is_published, sort_order),
  CONSTRAINT fk_channels_icon FOREIGN KEY (icon_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===================================================================
-- 3.5 Languages and library
-- ===================================================================

CREATE TABLE languages (                      -- اختر لغتك
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  code         VARCHAR(5)      NOT NULL,       -- ha, am, ar, sw, yo, om, en, fr, pt
  name_ar      VARCHAR(120)    NOT NULL,
  name_en      VARCHAR(120)    NULL,
  native_name  VARCHAR(120)    NOT NULL,       -- Hausa, አማርኛ, Kiswahili …
  direction    ENUM('ltr','rtl') NOT NULL DEFAULT 'ltr',
  url          VARCHAR(255)    NULL,
  is_published TINYINT(1)      NOT NULL DEFAULT 1,
  sort_order   INT             NOT NULL DEFAULT 0,
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_lang_code (code),
  KEY ix_lang_order (is_published, sort_order)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE library_items (                  -- المكتبة: صوتيات · مرئيات · بودكاست · صور
  id               BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  type             ENUM('audio','video','podcast','image') NOT NULL,
  slug             VARCHAR(191)    NOT NULL,
  title_ar         VARCHAR(191)    NOT NULL,
  title_en         VARCHAR(191)    NULL,
  native_title     VARCHAR(191)    NULL,       -- the title in the item's own language
  description_ar   TEXT            NULL,
  description_en   TEXT            NULL,
  language_code    VARCHAR(5)      NOT NULL,
  presenter_ar     VARCHAR(191)    NULL,       -- تقديم / إلقاء
  presenter_en     VARCHAR(191)    NULL,
  series_ar        VARCHAR(191)    NULL,       -- podcasts only
  series_en        VARCHAR(191)    NULL,
  episode_no       SMALLINT UNSIGNED NULL,     -- podcasts only
  duration_seconds INT UNSIGNED    NULL,       -- rendered as m:ss / h:mm:ss
  published_on     DATE            NULL,
  cover_asset_id   BIGINT UNSIGNED NULL,       -- auto-filled from the provider's artwork on save

  -- Source: almost always a link to YouTube, SoundCloud or Spotify
  source_type      ENUM('youtube','soundcloud','spotify','upload','link') NOT NULL DEFAULT 'link',
  source_url       VARCHAR(500)    NULL,       -- canonicalised form of what the editor pasted
  provider_ref     VARCHAR(191)    NULL,       -- the id we embed with (video id, track id, episode id)
  embed_url        VARCHAR(500)    NULL,       -- built at save time; what the iframe loads
  provider_title   VARCHAR(255)    NULL,       -- title oEmbed reported, kept for reference only
  file_asset_id    BIGINT UNSIGNED NULL,       -- only when source_type = 'upload'
  is_available     TINYINT(1)      NOT NULL DEFAULT 1,  -- cleared when the link checker gets a 404
  checked_at       DATETIME(3)     NULL,

  search_text      TEXT            NULL,       -- Arabic-normalised copy of the searchable fields
  is_published     TINYINT(1)      NOT NULL DEFAULT 0,
  sort_order       INT             NOT NULL DEFAULT 0,
  created_by       BIGINT UNSIGNED NULL,
  created_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at       DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_library_slug (slug),
  KEY ix_library_page (type, is_published, sort_order),
  KEY ix_library_lang (type, language_code, is_published),
  KEY ix_library_recent (is_published, published_on DESC),
  KEY ix_library_source (source_type, provider_ref),
  KEY ix_library_broken (is_available, checked_at),
  FULLTEXT KEY ft_library_search (search_text),
  CONSTRAINT fk_library_lang  FOREIGN KEY (language_code) REFERENCES languages (code) ON UPDATE CASCADE,
  CONSTRAINT fk_library_cover FOREIGN KEY (cover_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT,
  CONSTRAINT fk_library_file  FOREIGN KEY (file_asset_id)  REFERENCES media_assets (id) ON DELETE RESTRICT,
  CONSTRAINT fk_library_user  FOREIGN KEY (created_by)     REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The library is mostly a catalogue of links (decision D-12). Accepted
-- source_type per type:
--   video   -> youtube, link
--   audio   -> soundcloud, spotify, link
--   podcast -> spotify, soundcloud, youtube, link
--   image   -> upload only (cover_asset_id is the image)
--
-- `upload` is not offered for audio, video or podcast in v1, and that is
-- deliberate: media_assets.kind is ENUM('image','pdf') and the upload
-- pipeline accepts only images and PDFs, so there is no way to store an
-- audio or video file. file_asset_id stays in the table, unused and
-- reserved. Hosting their own media later is one additive migration: add
-- 'audio' to media_assets.kind, raise the size cap for it, skip variant
-- generation, and add `upload` back to the two rows above.
--
-- Publish rules (application-enforced, FR-L-09 / FR-M-06): type='image'
-- requires cover_asset_id; every other type requires a resolved provider
-- source — both provider_ref and embed_url set. A row whose source_url
-- failed to resolve cannot be published, and source_type='link' with
-- nothing resolved is a draft by definition.
--
-- ix_library_source answers "is this video already in the library?" when an
-- editor pastes a link. It is deliberately not unique: the same episode may
-- legitimately appear under two types or in two series.
--
-- search_text is written on save: lowercase, tashkeel stripped, أإآ→ا,
-- ة→ه, ى→ي, ؤ→و, ئ→ي, then
-- title_ar · title_en · native_title · presenter_* · series_* · description_*
-- joined with spaces.

-- ===================================================================
-- 3.6 Governance
-- ===================================================================

CREATE TABLE governance_bodies (              -- الجمعية العمومية · مجلس الإدارة
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug           VARCHAR(64)     NOT NULL,     -- assembly | board
  name_ar        VARCHAR(191)    NOT NULL,
  name_en        VARCHAR(191)    NULL,
  description_ar TEXT            NULL,
  description_en TEXT            NULL,
  is_published   TINYINT(1)      NOT NULL DEFAULT 1,
  sort_order     INT             NOT NULL DEFAULT 0,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_body_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE body_members (                   -- أعضاء الجمعية العمومية / مجلس الإدارة
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  body_id        BIGINT UNSIGNED NOT NULL,
  name_ar        VARCHAR(191)    NOT NULL,
  name_en        VARCHAR(191)    NULL,
  role_ar        VARCHAR(120)    NOT NULL,     -- رئيساً / نائباً / عضواً
  role_en        VARCHAR(120)    NULL,
  photo_asset_id BIGINT UNSIGNED NULL,
  term_from_year CHAR(4)         NULL,
  is_published   TINYINT(1)      NOT NULL DEFAULT 1,
  sort_order     INT             NOT NULL DEFAULT 0,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_members_body (body_id, is_published, sort_order),
  CONSTRAINT fk_members_body  FOREIGN KEY (body_id) REFERENCES governance_bodies (id) ON DELETE CASCADE,
  CONSTRAINT fk_members_photo FOREIGN KEY (photo_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE meetings (                       -- اجتماعات الجمعية العمومية / مجلس الإدارة
  id                BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  body_id           BIGINT UNSIGNED NOT NULL,
  meeting_no        SMALLINT UNSIGNED NOT NULL,
  title_ar          VARCHAR(191)    NOT NULL,
  title_en          VARCHAR(191)    NULL,
  held_on           DATE            NOT NULL,
  venue_ar          VARCHAR(191)    NULL,
  venue_en          VARCHAR(191)    NULL,
  attendees_count   SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  total_members     SMALLINT UNSIGNED NOT NULL DEFAULT 0,
  summary_ar        TEXT            NULL,
  summary_en        TEXT            NULL,
  resolutions_ar    MEDIUMTEXT      NULL,      -- Markdown
  resolutions_en    MEDIUMTEXT      NULL,
  minutes_asset_id  BIGINT UNSIGNED NULL,      -- PDF
  is_published      TINYINT(1)      NOT NULL DEFAULT 0,
  meeting_year      CHAR(4) GENERATED ALWAYS AS (CAST(YEAR(held_on) AS CHAR(4) CHARACTER SET utf8mb4)) STORED,
  created_at        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_meeting_no (body_id, meeting_year, meeting_no),
  KEY ix_meetings_list (body_id, is_published, held_on DESC),
  CONSTRAINT ck_meeting_quorum CHECK (attendees_count <= total_members OR total_members = 0),
  CONSTRAINT fk_meetings_body    FOREIGN KEY (body_id) REFERENCES governance_bodies (id) ON DELETE RESTRICT,
  CONSTRAINT fk_meetings_minutes FOREIGN KEY (minutes_asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Meeting numbers restart each year ("الاجتماع الأول" of 2027 is not the one
-- of 2026), so the uniqueness that matters is per body per YEAR. A bare
-- (body_id, meeting_no) would block the second year; including the full
-- date instead would allow two "meeting 1" in one year. The stored
-- generated column gives the right key.

CREATE TABLE meeting_attachments (
  id         BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  meeting_id BIGINT UNSIGNED NOT NULL,
  asset_id   BIGINT UNSIGNED NOT NULL,
  caption_ar VARCHAR(255)    NULL,
  caption_en VARCHAR(255)    NULL,
  sort_order INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_meeting_asset (meeting_id, asset_id),
  CONSTRAINT fk_att_meeting FOREIGN KEY (meeting_id) REFERENCES meetings (id) ON DELETE CASCADE,
  CONSTRAINT fk_att_asset   FOREIGN KEY (asset_id)   REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Meetings are the only thing with attachments. The prototype's posts rows
-- carry a vestigial atts:[], but no editor writes to it and no page reads
-- it — so there is deliberately no post_attachments table.

-- ===================================================================
-- 3.7 Documents — one table, four pages
-- ===================================================================

CREATE TABLE doc_categories (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  slug         VARCHAR(64)     NOT NULL,       -- plans | reports | policies | governance
  name_ar      VARCHAR(191)    NOT NULL,
  name_en      VARCHAR(191)    NULL,
  layout       ENUM('by_year','by_order') NOT NULL DEFAULT 'by_order',
  is_published TINYINT(1)      NOT NULL DEFAULT 1,
  sort_order   INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_doccat_slug (slug)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE documents (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  category_id    BIGINT UNSIGNED NOT NULL,
  title_ar       VARCHAR(255)    NOT NULL,
  title_en       VARCHAR(255)    NULL,
  year           CHAR(4)         NULL,         -- plans and reports
  version        VARCHAR(20)     NULL,         -- policies
  effective_on   DATE            NULL,
  asset_id       BIGINT UNSIGNED NULL,         -- NULL renders as "coming soon" (FR-V-05)
  download_count INT UNSIGNED    NOT NULL DEFAULT 0,
  is_published   TINYINT(1)      NOT NULL DEFAULT 0,
  sort_order     INT             NOT NULL DEFAULT 0,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_docs_register (category_id, is_published, sort_order),
  KEY ix_docs_year (category_id, year DESC),
  CONSTRAINT fk_docs_cat   FOREIGN KEY (category_id) REFERENCES doc_categories (id) ON DELETE RESTRICT,
  CONSTRAINT fk_docs_asset FOREIGN KEY (asset_id)    REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- ===================================================================
-- 3.8 Inbound — messages and donations
-- ===================================================================

CREATE TABLE contact_messages (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  full_name    VARCHAR(191)    NOT NULL,
  email        VARCHAR(191)    NOT NULL,
  phone        VARCHAR(40)     NULL,
  message      TEXT            NOT NULL,
  status       ENUM('new','handled','spam') NOT NULL DEFAULT 'new',
  handled_by   BIGINT UNSIGNED NULL,
  handled_at   DATETIME(3)     NULL,
  ip_hash      CHAR(64)        NULL,           -- hashed, never the raw address
  user_agent   VARCHAR(255)    NULL,
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_msgs_inbox (status, created_at DESC),
  CONSTRAINT fk_msgs_user FOREIGN KEY (handled_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE donations (
  id             BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  product_id     BIGINT UNSIGNED NULL,         -- NULL = general donation
  amount_sar     DECIMAL(12,2)   NOT NULL,
  kind           ENUM('one_off','monthly','endowment','zakat') NOT NULL DEFAULT 'one_off',
  status         ENUM('pending','paid','failed','refunded') NOT NULL DEFAULT 'pending',
  provider       VARCHAR(40)     NOT NULL,
  provider_ref   VARCHAR(120)    NULL,         -- provider session / payment id
  receipt_no     VARCHAR(40)     NULL,
  donor_name     VARCHAR(191)    NULL,
  donor_email    VARCHAR(191)    NULL,
  paid_at        DATETIME(3)     NULL,
  created_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_donation_ref (provider, provider_ref),
  UNIQUE KEY uq_receipt (receipt_no),
  KEY ix_donations_list (status, created_at DESC),
  CONSTRAINT fk_donations_product FOREIGN KEY (product_id) REFERENCES products (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- No card data is stored — only the provider's reference (FR-D-03).

-- ===================================================================
-- 3.9 Audit log and redirects
-- ===================================================================

CREATE TABLE audit_log (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  actor_id     BIGINT UNSIGNED NULL,
  action       ENUM('create','update','delete','publish','unpublish','login','login_failed','upload') NOT NULL,
  entity_type  VARCHAR(64)     NOT NULL,       -- library_items, meetings, users …
  entity_id    BIGINT UNSIGNED NULL,
  entity_label VARCHAR(255)    NULL,           -- human title at the time of the action
  diff         JSON            NULL,           -- {before, after} — full snapshot on delete
  ip_hash      CHAR(64)        NULL,
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_audit_recent (created_at DESC),
  KEY ix_audit_entity (entity_type, entity_id, created_at DESC),
  CONSTRAINT fk_audit_user FOREIGN KEY (actor_id) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE redirects (                       -- legacy WordPress URLs (FR-G-08)
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  from_path   VARCHAR(255)    NOT NULL,        -- /?p=7497
  to_path     VARCHAR(255)    NOT NULL,        -- /ar/governance/assembly-members
  status_code SMALLINT UNSIGNED NOT NULL DEFAULT 301,
  hits        INT UNSIGNED    NOT NULL DEFAULT 0,
  created_at  DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_redirect_from (from_path)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The audit log is append-only: the application account is granted INSERT
-- and SELECT on it and no UPDATE or DELETE.

-- ===================================================================
-- 3.10 Mail
-- ===================================================================

CREATE TABLE mail_settings (                   -- single row, like site_settings
  id                 BIGINT UNSIGNED NOT NULL DEFAULT 1,
  is_enabled         TINYINT(1)   NOT NULL DEFAULT 0,
  driver             ENUM('smtp','log') NOT NULL DEFAULT 'log',
  host               VARCHAR(191) NULL,
  port               SMALLINT UNSIGNED NULL,
  encryption         ENUM('none','tls','starttls') NOT NULL DEFAULT 'starttls',
  username           VARCHAR(191) NULL,
  password_encrypted VARBINARY(512) NULL,      -- AES-256-GCM under APP_ENCRYPTION_KEY; never returned by the API
  from_name_ar       VARCHAR(120) NULL,
  from_name_en       VARCHAR(120) NULL,
  from_email         VARCHAR(191) NULL,
  reply_to           VARCHAR(191) NULL,
  notify_email       VARCHAR(191) NULL,        -- receives contact notifications
  last_test_at       DATETIME(3)  NULL,
  last_test_ok       TINYINT(1)   NULL,
  last_test_error    VARCHAR(500) NULL,
  updated_by         BIGINT UNSIGNED NULL,
  updated_at         DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  CONSTRAINT ck_mail_single CHECK (id = 1),
  CONSTRAINT fk_mail_user FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mail_templates (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  `key`        VARCHAR(64)  NOT NULL,          -- contact_ack | contact_notify | user_invite | password_reset | donation_receipt
  name_ar      VARCHAR(191) NOT NULL,          -- what an editor sees in the list
  name_en      VARCHAR(191) NULL,
  subject_ar   VARCHAR(255) NOT NULL,
  subject_en   VARCHAR(255) NULL,
  body_ar      MEDIUMTEXT   NOT NULL,          -- Markdown with {{variables}}
  body_en      MEDIUMTEXT   NULL,
  variables    JSON         NOT NULL,          -- ["name","link"] — the allow-list, owned by the code
  is_enabled   TINYINT(1)   NOT NULL DEFAULT 1,
  updated_by   BIGINT UNSIGNED NULL,
  created_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  UNIQUE KEY uq_tpl_key (`key`),
  CONSTRAINT fk_tpl_user FOREIGN KEY (updated_by) REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE mail_log (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  template_key  VARCHAR(64)  NOT NULL,         -- not a FK: the log outlives template deletion
  locale        ENUM('ar','en') NOT NULL DEFAULT 'ar',
  to_email      VARCHAR(191) NOT NULL,
  subject       VARCHAR(255) NOT NULL,         -- as actually rendered
  status        ENUM('queued','sent','failed','skipped') NOT NULL DEFAULT 'queued',
  attempts      TINYINT UNSIGNED NOT NULL DEFAULT 0,
  error         VARCHAR(1000) NULL,            -- the provider's own message
  payload       JSON         NULL,             -- {subject, html, text} as rendered; nulled once status reaches sent or terminal failed (I-6)
  entity_type   VARCHAR(64)  NULL,             -- what triggered it: contact_messages, users …
  entity_id     BIGINT UNSIGNED NULL,
  next_retry_at DATETIME(3)  NULL,
  sent_at       DATETIME(3)  NULL,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_mail_recent (status, created_at DESC),
  KEY ix_mail_retry (status, next_retry_at),
  KEY ix_mail_entity (entity_type, entity_id),
  KEY ix_mail_template (template_key, created_at DESC)   -- GET /mail/log?template=
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- password_encrypted is VARBINARY, holding iv || authTag || ciphertext. It
-- is excluded from every serialiser; the API answers {"passwordIsSet":
-- true}. It is the one column that becomes unreadable if
-- APP_ENCRYPTION_KEY changes — treat that key as permanent.
--
-- variables is written by the code, not by editors. A template save is
-- validated against it, so an editor cannot introduce {{unknown}} and
-- discover the problem when a real message fails.
--
-- mail_log.template_key is deliberately not a foreign key: the log is a
-- record of what happened and must survive a template being renamed or
-- removed.
--
-- mail_log.payload (I-6) holds the rendered subject/html/text so a retry
-- survives a process restart — MailService no longer depends solely on its
-- in-process `pending` map for that. It is nulled the moment a row reaches
-- `sent` or terminal `failed`, so a password-reset link doesn't sit in the
-- database for the log's full 90-day life, only for the ≤21-minute retry
-- window.
--
-- to_email is personal data. Admin-only, purged after 90 days by the
-- nightly job (FR-E-11).


-- =====================================================================
-- 002_seed.sql  (verbatim)
-- =====================================================================

-- 002_seed.sql — generated by tools/seed-from-prototype.mjs. Do not hand-edit.
-- Reference content for every environment (12-database.md §4). No media_assets are seeded here.

INSERT INTO doc_categories (slug, name_ar, name_en, layout, is_published, sort_order) VALUES
  ('policies', 'اللوائح والسياسات', 'Regulations & policies', 'by_order', 1, 3),
  ('governance', 'حوكمة', 'Governance', 'by_order', 1, 4),
  ('plans', 'الخطط التشغيلية', 'Operating plans', 'by_year', 1, 1),
  ('reports', 'التقارير السنوية', 'Annual reports', 'by_year', 1, 2);

INSERT INTO documents (category_id, title_ar, title_en, year, version, effective_on, asset_id, download_count, is_published, sort_order) VALUES
  ((SELECT id FROM doc_categories WHERE slug = 'governance'), 'اللائحة الأساسية', 'Articles of association', NULL, NULL, NULL, NULL, 0, 1, 1),
  ((SELECT id FROM doc_categories WHERE slug = 'governance'), 'الخطة الاستراتيجية', 'Strategic plan', NULL, NULL, NULL, NULL, 0, 1, 2),
  ((SELECT id FROM doc_categories WHERE slug = 'governance'), 'الهيكل التنظيمي', 'Organisational structure', NULL, NULL, NULL, NULL, 0, 1, 3),
  ((SELECT id FROM doc_categories WHERE slug = 'governance'), 'أعضاء مجلس الإدارة', 'Board members', NULL, NULL, NULL, NULL, 0, 1, 4),
  ((SELECT id FROM doc_categories WHERE slug = 'governance'), 'أعضاء الجمعية العمومية', 'General assembly members', NULL, NULL, NULL, NULL, 0, 1, 5),
  ((SELECT id FROM doc_categories WHERE slug = 'governance'), 'الموازنة المالية التقديرية', 'Estimated budget', NULL, NULL, NULL, NULL, 0, 1, 6),
  ((SELECT id FROM doc_categories WHERE slug = 'governance'), 'الخطة التشغيلية', 'Operating plan', NULL, NULL, NULL, NULL, 0, 1, 7),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة الصرف للبرامج والأنشطة والمصروفات الإدارية والعمومية', 'Spending policy for programs, activities and administrative expenses', NULL, NULL, NULL, NULL, 0, 1, 1),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة الاحتفاظ بالوثائق وإتلافها', 'Document retention and disposal policy', NULL, NULL, NULL, NULL, 0, 1, 2),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة الإبلاغ عن المخالفات وحماية مقدمي البلاغات', 'Whistleblowing and whistleblower protection policy', NULL, NULL, NULL, NULL, 0, 1, 3),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة إدارة المخاطر', 'Risk management policy', NULL, NULL, NULL, NULL, 0, 1, 4),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'دليل السياسات والإجراءات المالية والمحاسبية', 'Financial and accounting policies and procedures manual', NULL, NULL, NULL, NULL, 0, 1, 5),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'خصوصية المانحين', 'Donor privacy', NULL, NULL, NULL, NULL, 0, 1, 6),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة قواعد السلوك', 'Code of conduct policy', NULL, NULL, NULL, NULL, 0, 1, 7),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة خصوصية البيانات', 'Data privacy policy', NULL, NULL, NULL, NULL, 0, 1, 8),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة جمع التبرعات', 'Fundraising policy', NULL, NULL, NULL, NULL, 0, 1, 9),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة توجيه مبلغ التبرع إلى مشروع آخر', 'Policy on redirecting donations to another project', NULL, NULL, NULL, NULL, 0, 1, 10),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة تنظيم العلاقة مع المستفيدين', 'Beneficiary relations policy', NULL, NULL, NULL, NULL, 0, 1, 11),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة تقييم المخاطر المتأصلة والكامنة', 'Inherent and residual risk assessment policy', NULL, NULL, NULL, NULL, 0, 1, 12),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة تعارض المصالح', 'Conflict of interest policy', NULL, NULL, NULL, NULL, 0, 1, 13),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة آليات الرقابة والإشراف على الجمعية', 'Oversight and supervision mechanisms policy', NULL, NULL, NULL, NULL, 0, 1, 14),
  ((SELECT id FROM doc_categories WHERE slug = 'policies'), 'سياسة الوقاية من عمليات غسيل الأموال وجرائم تمويل الإرهاب', 'Anti-money-laundering and counter-terrorism-financing policy', NULL, NULL, NULL, NULL, 0, 1, 15),
  ((SELECT id FROM doc_categories WHERE slug = 'plans'), 'الخطة التشغيلية (2026)', 'Operating plan (2026)', '2026', NULL, NULL, NULL, 0, 1, 1),
  ((SELECT id FROM doc_categories WHERE slug = 'reports'), 'تقرير1 (2025)', 'Report 1 (2025)', '2025', NULL, NULL, NULL, 0, 1, 1);

INSERT INTO governance_bodies (slug, name_ar, name_en, description_ar, description_en, is_published, sort_order) VALUES
  ('assembly', 'الجمعية العمومية', 'General assembly', 'أعلى سلطة في الجمعية؛ تعتمد القوائم المالية والتقارير وتنتخب مجلس الإدارة.', 'The highest authority; approves financial statements and reports and elects the board.', 1, 1),
  ('board', 'مجلس الإدارة', 'Board of directors', 'يتولى إدارة شؤون الجمعية وتنفيذ قرارات الجمعية العمومية والإشراف على الخطط والسياسات.', 'Manages the association, executes assembly resolutions, and oversees plans and policies.', 1, 2);

INSERT INTO body_members (body_id, name_ar, name_en, role_ar, role_en, photo_asset_id, term_from_year, is_published, sort_order) VALUES
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الدكتور عبد الرحمن بن سعد العريفي', 'Dr. Abdulrahman bin Saad Al-Arifi', 'رئيساً', 'Chairman', NULL, NULL, 1, 1),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الأستاذ محمد بن إبراهيم السماعيل', 'Mohammed bin Ibrahim Al-Samail', 'عضواً', 'Member', NULL, NULL, 1, 2),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الأستاذ فهد بن سعيد السعيّد', 'Fahad bin Saeed Al-Saeed', 'عضواً', 'Member', NULL, NULL, 1, 3),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الدكتور محمد بن عبدالعزيز بن سعيد', 'Dr. Mohammed bin Abdulaziz bin Saeed', 'عضواً', 'Member', NULL, NULL, 1, 4),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الأستاذ سعد بن محمد المعيلي', 'Saad bin Mohammed Al-Muaili', 'عضواً', 'Member', NULL, NULL, 1, 5),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الشيخ ياسر سعيد بن سعيد', 'Sheikh Yasser Saeed bin Saeed', 'عضواً', 'Member', NULL, NULL, 1, 6),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الشيخ صالح بن عبدالله الغالب', 'Sheikh Saleh bin Abdullah Al-Ghalib', 'عضواً', 'Member', NULL, NULL, 1, 7),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الشيخ صالح بن عبدالعزيز السند', 'Sheikh Saleh bin Abdulaziz Al-Sanad', 'عضواً', 'Member', NULL, NULL, 1, 8),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الأستاذ علي بن صالح العايد', 'Ali bin Saleh Al-Ayed', 'عضواً', 'Member', NULL, NULL, 1, 9),
  ((SELECT id FROM governance_bodies WHERE slug = 'assembly'), 'الأستاذ محمد بن إبراهيم القصيبي', 'Mohammed bin Ibrahim Al-Gosaibi', 'عضواً', 'Member', NULL, NULL, 1, 10),
  ((SELECT id FROM governance_bodies WHERE slug = 'board'), 'الدكتور عبدالرحمن بن سعد العريفي', 'Dr. Abdulrahman bin Saad Al-Arifi', 'رئيساً', 'Chairman', NULL, NULL, 1, 1),
  ((SELECT id FROM governance_bodies WHERE slug = 'board'), 'الشيخ ياسر سعيد بن سعيد', 'Sheikh Yasser Saeed bin Saeed', 'نائباً', 'Vice chairman', NULL, NULL, 1, 2),
  ((SELECT id FROM governance_bodies WHERE slug = 'board'), 'الأستاذ محمد بن إبراهيم السماعيل', 'Mohammed bin Ibrahim Al-Samail', 'عضواً', 'Member', NULL, NULL, 1, 3),
  ((SELECT id FROM governance_bodies WHERE slug = 'board'), 'الأستاذ فهد سعيد بن سعيد', 'Fahad Saeed bin Saeed', 'عضواً', 'Member', NULL, NULL, 1, 4),
  ((SELECT id FROM governance_bodies WHERE slug = 'board'), 'الشيخ صالح بن عبدالله الغالب', 'Sheikh Saleh bin Abdullah Al-Ghalib', 'عضواً', 'Member', NULL, NULL, 1, 5);

INSERT INTO languages (code, name_ar, name_en, native_name, direction, url, is_published, sort_order) VALUES
  ('ha', 'الهوسا', 'Hausa', 'Hausa', 'ltr', NULL, 1, 1),
  ('am', 'الأمهرية', 'Amharic', 'አማርኛ', 'ltr', NULL, 1, 2),
  ('ar', 'العربية', 'Arabic', 'العربية', 'rtl', NULL, 1, 3),
  ('sw', 'السواحلية', 'Swahili', 'Kiswahili', 'ltr', NULL, 1, 4),
  ('yo', 'اليوروبا', 'Yoruba', 'Yorùbá', 'ltr', NULL, 1, 5),
  ('om', 'الأورومو', 'Oromo', 'Afaan Oromoo', 'ltr', NULL, 1, 6),
  ('en', 'الإنجليزية', 'English', 'English', 'ltr', NULL, 1, 7),
  ('fr', 'الفرنسية', 'French', 'Français', 'ltr', NULL, 1, 8),
  ('pt', 'البرتغالية', 'Portuguese', 'Português', 'ltr', NULL, 1, 9);

INSERT INTO about_items (kind, title_ar, title_en, body_ar, body_en, is_published, sort_order) VALUES
  ('goal', 'أهدافنا', 'Our goals', 'أن تكون الجمعية مرجعية رائدة في الدعوة الإسلامية باللغات الإفريقية وأن تصل رسالتها إلى ملايين الناس.', 'To be a leading reference in Islamic da\'wah in African languages, with a message that reaches millions.', 1, 1),
  ('mission', 'الرسالة', 'Mission', 'إنتاج ونشر محتوى دعوي باللغات الأم الإفريقية، وتأهيل دعاة ناطقين، وإقامة الجسور الحضارية والثقافية بين المجتمعات الإسلامية والإفريقية من خلال وسائل حضارية مبتكرة.', 'Produce and publish da\'wah content in African mother tongues, train native-speaking preachers, and build cultural bridges between Muslim and African communities through innovative means.', 1, 1),
  ('value', 'الصدق والشفافية', 'Honesty & transparency', NULL, NULL, 1, 1),
  ('value', 'الجودة والاحترافية', 'Quality & professionalism', NULL, NULL, 1, 2),
  ('value', 'الاحترام الثقافي والتناغم الحضاري', 'Cultural respect & harmony', NULL, NULL, 1, 3),
  ('value', 'التنمية المستدامة', 'Sustainable development', NULL, NULL, 1, 4),
  ('value', 'المشاركة والتعاون', 'Participation & cooperation', NULL, NULL, 1, 5),
  ('feature', 'تنوع المحتوى', 'Content diversity', 'كتب، صوتيات، فيديوهات، تدريبات، مكتبة فتاوى – كل ما تحتاجه في مكان واحد.', 'Books, audio, video, training and a fatwa library — everything in one place.', 1, 1),
  ('feature', 'الثقة والأمان', 'Trust and security', 'حماية البيانات، سياسات واضحة، الامتثال الكامل لمعايير الحوكمة السعودية.', 'Data protection, clear policies, full compliance with Saudi governance standards.', 1, 2),
  ('feature', 'سهولة الاستخدام', 'Ease of use', 'واجهة بسيطة، بحث سريع، تصميم متجاوب يعمل على جميع الأجهزة.', 'A simple interface, fast search, and a responsive design that works on every device.', 1, 3),
  ('feature', 'تجربة شخصية', 'Personalized experience', 'توصيات ذكية، قوائم قراءة، تتبع التقدم الشخصي.', 'Smart recommendations, reading lists, personal progress tracking.', 1, 4),
  ('feature', 'دعم المجتمع', 'Community support', 'موارد تدريبية، محتوى موثوق، التفاعل مع الخبراء والمتخصصين.', 'Training resources, trusted content, and interaction with experts.', 1, 5),
  ('feature', 'متاح دائمًا', 'Always available', 'خدمة 24/7، محتوى محدث، تحديثات مستمرة.', '24/7 service, refreshed content, continuous updates.', 1, 6);

INSERT INTO stats (value, label_ar, label_en, sub_ar, sub_en, is_published, sort_order) VALUES
  (8, 'عدد الزوار', 'Visitors', NULL, NULL, 1, 1),
  (5000, 'مسلم جديد', 'New Muslims', NULL, NULL, 1, 2);

INSERT INTO channels (type, label_ar, label_en, value, url, icon_asset_id, is_published, sort_order) VALUES
  ('phone', 'الهاتف', 'Phone', '0561680733', 'tel:+966561680733', NULL, 1, 1),
  ('whatsapp', 'واتساب', 'WhatsApp', '0561680733', 'https://wa.me/966561680733', NULL, 1, 2),
  ('email', 'البريد الإلكتروني', 'Email', 'Info@homeafrican.com', 'mailto:Info@homeafrican.com', NULL, 1, 3),
  ('social', 'X (تويتر)', 'X', NULL, NULL, NULL, 1, 1),
  ('social', 'يوتيوب', 'YouTube', NULL, NULL, NULL, 1, 2),
  ('social', 'إنستغرام', 'Instagram', NULL, NULL, NULL, 1, 3),
  ('social', 'فيسبوك', 'Facebook', NULL, NULL, NULL, 1, 4),
  ('social', 'تيك توك', 'TikTok', NULL, NULL, NULL, 1, 5),
  ('social', 'سناب شات', 'Snapchat', NULL, NULL, NULL, 1, 6);

INSERT INTO site_settings (id, licence_no, authority_ar, authority_en, founded_year, hero_title_ar, hero_title_en, tagline_ar, tagline_en, cta_label_ar, cta_label_en, video_title_ar, video_title_en, intro_source_url, intro_source_type, intro_embed_url, gate_title_ar, gate_title_en, gate_lede_ar, gate_lede_en, updated_by) VALUES
  (1, NULL, NULL, NULL, NULL, 'جمعية الدعوة والتعليم باللغات الأفريقية', 'Da\'wah and Education in African Languages', 'جمعية أهلية غير ربحية تعنى بالدعوة الإسلامية والتعليم والتواصل الثقافي مع المجتمعات الأفريقية', 'A non-profit association dedicated to Islamic da\'wah, education and cultural exchange with African communities', 'ابدأ رحلتك التعليمية', 'Start your learning journey', 'تعرّف علينا', 'Get to know us', NULL, NULL, NULL, 'مرحباً بك في البيت الأفريقي، مكتبتك الإلكترونية الشاملة', 'Welcome to the African House, your comprehensive electronic library', 'نقدم لك مكتبة متنوعة تحتوي على كتب صوتية ومرئية، وفتاوى شرعية، ودورات تعليمية مميزة لجميع أفراد المجتمع الأفريقي.', 'We offer you a diverse library containing audio and video books, religious fatwas, and distinguished educational courses for all members of the African community.', NULL);

INSERT INTO redirects (from_path, to_path, status_code, hits) VALUES
  ('/?p=7497', '/ar/governance/assembly-members', 301, 0),
  ('/?p=7539', '/ar/governance/board-members', 301, 0),
  ('/?p=7598', '/ar/governance/assembly-meetings', 301, 0),
  ('/?p=7526', '/ar/governance/board-meetings', 301, 0),
  ('/?p=7513', '/ar/governance/reports', 301, 0),
  ('/الخطط-التشغيلية', '/ar/governance/plans', 301, 0),
  ('/governance-category/اللوائح-والسياسات/', '/ar/governance/policies', 301, 0),
  ('/governance-category/حوكمة/', '/ar/governance/governance', 301, 0),
  ('/?p=7818', '/en/governance', 301, 0),
  ('/?p=7839', '/en/governance', 301, 0),
  ('/?p=7812', '/en/governance', 301, 0),
  ('/?p=7824', '/en/governance', 301, 0),
  ('/?p=7829', '/en/governance', 301, 0),
  ('/?p=7834', '/en/governance', 301, 0);

INSERT INTO mail_settings (id, is_enabled, driver, host, port, encryption, username, password_encrypted, from_name_ar, from_name_en, from_email, reply_to, notify_email, last_test_at, last_test_ok, last_test_error, updated_by) VALUES
  (1, 0, 'log', NULL, NULL, 'starttls', NULL, NULL, 'البيت الأفريقي', 'Home African', NULL, NULL, 'Info@homeafrican.com', NULL, NULL, NULL, NULL);

INSERT INTO mail_templates (`key`, name_ar, name_en, subject_ar, subject_en, body_ar, body_en, variables, is_enabled, updated_by) VALUES
  ('contact_ack', 'تأكيد استلام رسالة التواصل', 'Contact acknowledgement', 'شكرًا لتواصلك مع البيت الأفريقي', 'Thank you for contacting Home African', 'مرحبًا {{name}}،\n\nشكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية (البيت الأفريقي). لقد استلمنا رسالتك وسيقوم أحد أعضاء فريقنا بالرد عليك في أقرب وقت ممكن.\n\nمع خالص التقدير،\nفريق البيت الأفريقي', 'Hello {{name}},\n\nThank you for contacting Home African (the Association for Da\'wah and Education in African Languages). We have received your message, and a member of our team will get back to you as soon as possible.\n\nWith appreciation,\nThe Home African Team', '[\"name\"]', 1, NULL),
  ('contact_notify', 'إشعار رسالة تواصل جديدة', 'Contact notification', 'رسالة تواصل جديدة من {{name}}', 'New contact message from {{name}}', 'وصلت رسالة تواصل جديدة عبر الموقع.\n\n**الاسم:** {{name}}\n**البريد الإلكتروني:** {{email}}\n**الهاتف:** {{phone}}\n\n**الرسالة:**\n{{message}}\n\nيمكنك عرض الرسالة في لوحة التحكم: [{{link}}]({{link}})', 'A new contact message has arrived through the website.\n\n**Name:** {{name}}\n**Email:** {{email}}\n**Phone:** {{phone}}\n\n**Message:**\n{{message}}\n\nView it in the dashboard: [{{link}}]({{link}})', '[\"name\",\"email\",\"phone\",\"message\",\"link\"]', 1, NULL),
  ('user_invite', 'دعوة مستخدم جديد', 'User invitation', 'دعوة للانضمام إلى لوحة تحكم البيت الأفريقي', 'You\'re invited to the Home African dashboard', 'مرحبًا {{name}}،\n\nدعاك {{inviter}} للانضمام كعضو فريق في لوحة تحكم موقع البيت الأفريقي. لإنشاء كلمة مرورك وتفعيل حسابك، يرجى الضغط على الرابط التالي خلال 48 ساعة:\n\n[{{link}}]({{link}})\n\nإذا لم تكن تتوقع هذه الدعوة، يمكنك تجاهل هذه الرسالة.', 'Hello {{name}},\n\n{{inviter}} has invited you to join the Home African dashboard as a team member. To set your password and activate your account, please follow this link within 48 hours:\n\n[{{link}}]({{link}})\n\nIf you weren\'t expecting this invitation, you can safely ignore this message.', '[\"name\",\"inviter\",\"link\"]', 1, NULL),
  ('password_reset', 'إعادة تعيين كلمة المرور', 'Password reset', 'إعادة تعيين كلمة المرور', 'Reset your password', 'مرحبًا {{name}}،\n\nتلقينا طلبًا لإعادة تعيين كلمة المرور الخاصة بحسابك. يرجى الضغط على الرابط التالي خلال 60 دقيقة لتعيين كلمة مرور جديدة:\n\n[{{link}}]({{link}})\n\nإذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة ولن يتغير شيء في حسابك.', 'Hello {{name}},\n\nWe received a request to reset the password for your account. Please follow this link within 60 minutes to set a new password:\n\n[{{link}}]({{link}})\n\nIf you didn\'t request this, you can safely ignore this message and nothing will change.', '[\"name\",\"link\"]', 1, NULL),
  ('donation_receipt', 'إيصال التبرع', 'Donation receipt', 'إيصال تبرعك — {{receiptNo}}', 'Your donation receipt — {{receiptNo}}', 'مرحبًا {{name}}،\n\nشكرًا لتبرعك الكريم بمبلغ {{amount}} ريال سعودي لـ{{target}}. نقدّر دعمك لرسالة البيت الأفريقي في الدعوة والتعليم باللغات الأفريقية.\n\n**رقم الإيصال:** {{receiptNo}}\n**التاريخ:** {{date}}\n\nبارك الله فيك.', 'Hello {{name}},\n\nThank you for your generous donation of {{amount}} SAR to {{target}}. We appreciate your support of Home African\'s mission in da\'wah and education in African languages.\n\n**Receipt number:** {{receiptNo}}\n**Date:** {{date}}\n\nMay God bless you.', '[\"name\",\"amount\",\"target\",\"receiptNo\",\"date\"]', 1, NULL);



-- =====================================================================
-- 004_about_item_icon.sql  (verbatim)
-- =====================================================================

-- FR-H-10 (26-backend-fix-prompt.md 7.1): مميزات الجمعية requires "every
-- published feature with an icon, title and body". `about_items` backs both
-- من نحن and مميزات الجمعية via the `kind` discriminator and already carries
-- title/body/publish/order, but nothing to read for an icon — the frontend
-- (features.component.ts) currently hashes the item's own id into a fixed
-- icon pool just to have *something* stable to show, which means the editor
-- cannot choose an icon and it carries no actual meaning.
--
-- A short token string, not a `media_assets` reference: the frontend's icon
-- set (src/app/shared/ui/icon/icon.component.ts) is a fixed, hand-authored
-- set of 21 inline SVGs, not uploadable artwork — an icon_asset_id would
-- force an editor to source and upload an SVG-free image per feature and
-- satisfy the alt-text gate for what is, on every other page, a stroke icon
-- matching the rest of the site's visual language. VARCHAR(40) is generous
-- headroom over the longest current name ('podcast', 7 chars).
ALTER TABLE about_items
  ADD COLUMN icon VARCHAR(40) NULL AFTER kind;


-- =====================================================================
-- Migration bookkeeping
--
-- scripts/migrate.mjs creates both of these tables itself and records each
-- applied file. Since this import bypasses that runner, the rows are written
-- here instead — otherwise a later `npm run migrate` (run from a workstation
-- against a remote connection, if Hostinger ever allows one) would see zero
-- applied migrations and try to re-run 001 over a populated schema.
--
-- Column layout copied exactly from scripts/migrate.mjs. Neither table
-- declares a charset there either; both inherit the database default, and
-- the running application never reads either one.
-- =====================================================================

CREATE TABLE IF NOT EXISTS schema_migrations (
  version    VARCHAR(255) NOT NULL,
  applied_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (version)
) ENGINE=InnoDB;

INSERT IGNORE INTO schema_migrations (version) VALUES
  ('001_schema.sql'),
  ('002_seed.sql'),
  ('004_about_item_icon.sql');

-- TypeORM's own bookkeeping. Needed only by `npm run schema:check`, never by
-- the running app (synchronize is off, D-02) — included so that tool still
-- works if it is ever pointed at production.
CREATE TABLE IF NOT EXISTS typeorm_metadata (
  `type`     VARCHAR(255) NOT NULL,
  `database` VARCHAR(255) NULL,
  `schema`   VARCHAR(255) NULL,
  `table`    VARCHAR(255) NULL,
  `name`     VARCHAR(255) NULL,
  `value`    TEXT NULL
) ENGINE=InnoDB;

-- The `value` must equal the server's OWN normalised echo of the generated
-- column's expression, not what 001_schema.sql literally wrote.
-- migrate.mjs hardcodes MySQL 8's normalisation of the OLD expression:
--
--     date_format(`held_on`,_utf8mb4'%Y')
--
-- That expression no longer exists — MariaDB refuses DATE_FORMAT in a
-- generated column (ERROR 1901), so 001_schema.sql now uses
-- CAST(YEAR(held_on) AS CHAR(4) CHARACTER SET utf8mb4). The value below is
-- MariaDB 10.11.14's verbatim echo of that, read back from
-- information_schema after a real import — not a guess.
--
-- If Hostinger runs a MariaDB that normalises it differently, confirm with:
--
--   SELECT GENERATION_EXPRESSION FROM information_schema.COLUMNS
--    WHERE TABLE_SCHEMA = DATABASE()
--      AND TABLE_NAME = 'meetings' AND COLUMN_NAME = 'meeting_year';
--
-- and UPDATE typeorm_metadata to match. Getting this wrong breaks only
-- `npm run schema:check`; nothing at runtime reads it, because synchronize
-- is off (D-02).
--
-- NOTE: src/database/entities/meeting.entity.ts carries the same string in
-- its `asExpression`, and scripts/migrate.mjs still hardcodes the OLD
-- MySQL 8 one. If you ever run that script again, fix it there too.
--
-- `schema` (not `database`) holds the database name — that is TypeORM's own
-- layout for MySQL, not a mistake here. DATABASE() fills it in from
-- whichever database you imported into.

DELETE FROM typeorm_metadata
 WHERE `type` = 'GENERATED_COLUMN' AND `table` = 'meetings' AND `name` = 'meeting_year';

INSERT INTO typeorm_metadata (`type`, `schema`, `table`, `name`, `value`) VALUES
  ('GENERATED_COLUMN', DATABASE(), 'meetings', 'meeting_year', 'cast(year(`held_on`) as char(4) charset utf8mb4)');


SET FOREIGN_KEY_CHECKS = 1;

-- End of import.
