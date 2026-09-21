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
--
-- PORT NOTE (20 Sep 2026): this expression was DATE_FORMAT(held_on,'%Y')
-- until the MariaDB port. MariaDB REFUSES DATE_FORMAT in a GENERATED ALWAYS
-- AS clause outright — "ERROR 1901: Function or expression 'date_format()'
-- cannot be used in the GENERATED ALWAYS AS clause" — because its result
-- depends on lc_time_names, so MariaDB classes it as non-deterministic.
-- CAST(YEAR(...) AS CHAR(4) CHARACTER SET utf8mb4) is accepted by both
-- MySQL 8 and MariaDB and produces the identical 4-character value, so the
-- local MySQL 8 dev database (docker-compose.yml) and Hostinger's MariaDB
-- keep one schema between them. The explicit CHARACTER SET matters: without
-- it MariaDB normalises the cast to `charset latin1`, which is harmless for
-- four ASCII digits but pointlessly inconsistent with the column itself.
--
-- Verified by importing this file into MariaDB 10.11.14 and reading the
-- values back, not by reading documentation.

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
