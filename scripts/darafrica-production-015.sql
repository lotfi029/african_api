-- =====================================================================
-- darafrica-production-015.sql
--
-- Production update for partner pages and the placement dashboard (doc 51
-- §3, PR G). Import through Hostinger's phpMyAdmin (`npm run migrate`
-- cannot run on Hostinger shared hosting, and refuses a remote host since
-- doc 43).
--
-- Contents, from migrations/:
--   015_partner_pages.sql   (partners.url clean-up; partners.slug, body_*,
--   show_on_home, show_on_page, home_sort_order, brief widened to 600;
--   site_settings.partners_home_limit/_style/_page_intro_*)
-- with these changes: ADD COLUMN IF NOT EXISTS (production is MariaDB 11.8;
-- MySQL 8 lacks it, which is why the migration itself doesn't use it); the
-- unique key and the index added in separate, guarded steps (below); and
-- the home_sort_order copy and the no-logo show_on_home reset run only
-- `WHERE slug IS NULL`, i.e. on the first import (see RE-RUNNABLE).
-- Plus the schema_migrations row scripts/migrate.mjs would have written.
-- (migrations/dev/015b_dev_partner_pages.sql is local sample data only —
-- never imported here.)
--
-- Needs 014 first (darafrica-production-014.sql).
--
-- ORDER OF DEPLOY: import this file BEFORE the API that needs it (API PR
-- feat/partner-pages). The new API selects partners.slug and the placement
-- columns on every /home read, so started first /home fails with "Unknown
-- column". The change is additive for the API running now: it never reads
-- the new columns, and every existing partner keeps showing (both flags
-- default to 1, home_sort_order copies sort_order).
--
-- PARTNERS.URL IS REWRITTEN: from this release the API only accepts an
-- http(s) URL, and the admin form re-sends the URL on every save — so a
-- stored "www.example.org" would make that partner impossible to edit.
-- Query (b) below lists every value the clean-up touches; note them first.
--   blank                               → NULL
--   leading/trailing spaces             → trimmed
--   bare host, e.g. www.example.org     → https://www.example.org
--   host:port, e.g. www.example.org:8080 → https://www.example.org:8080
--   anything else not http(s)           → NULL (re-enter it in the admin;
--                                          localhost:3000 is not a bare
--                                          host, it has no domain)
--
-- AFTER THE API IS DEPLOYED: run, once, from an up-to-date checkout of the
-- API's main branch, with the production env in .env.production.local
-- (and your IP on hPanel's Remote MySQL allowlist):
--   git switch main && git pull
--   npm run build
--   node scripts/backfill-partner-slugs.mjs --prod --dry-run
--   CONFIRM_PROD_WRITE=yes node scripts/backfill-partner-slugs.mjs --prod --apply
-- The first prints what would change and writes nothing; read it before the
-- second. It rewrites the placeholder `partner-<id>` slugs to name-based ones
-- (English name, else `partner-<id>` stays). Then purge the cache
-- (admin → Ops → Cache).
--
-- RE-RUNNABLE: the URL clean-up only touches values that still need it;
-- IF NOT EXISTS skips the columns once added; MODIFY sets fixed types;
-- both backfills only touch rows whose slug is still NULL (so a re-run
-- never overwrites a dashboard reorder of the landing page — the one
-- difference from the migration, which runs exactly once); the key and the
-- index are added only if information_schema doesn't list them; the
-- bookkeeping row is INSERT IGNORE.
--
-- NOTE: the key/index guard (information_schema + PREPARE) is the pattern
-- darafrica-production-014.sql introduced. This file has been checked by
-- eye; the guarded steps and the URL clean-up were run on MySQL 8 locally.
--
-- BEFORE IMPORTING — read-only:
--   SELECT VERSION();                                                   -- (a) MariaDB (11.8 expected)
--   SELECT id, name_ar, url FROM partners
--    WHERE url IS NOT NULL AND (TRIM(url) = '' OR url NOT REGEXP '^https?://' OR url REGEXP '[[:space:]]');  -- (b) URLs the clean-up changes
--   SELECT id, name_ar FROM partners WHERE is_published = 1 AND logo_asset_id IS NULL;   -- (c) see note below
--   SHOW COLUMNS FROM partners WHERE Field IN ('slug','body_ar','body_en','show_on_home','show_on_page','home_sort_order');  -- (d)
--   SHOW COLUMNS FROM site_settings LIKE 'partners_%';                  -- (e)
--   SELECT version FROM schema_migrations WHERE version = '015_partner_pages.sql';  -- (f)
--
-- Then:
--   (a) not MariaDB                                     → stop: IF NOT EXISTS is MariaDB syntax
--   (d) 6 rows, (e) 4 rows and (f) 1 row                → nothing to do
--   otherwise                                           → import the whole file
--
--   (c) lists published partners with no logo. This import sets their
--   show_on_home to 0 (AFRICA-FIX 1.2g): from this release the API refuses
--   to save a partner shown on the landing page without a logo (doc 51 D5),
--   so leaving them on it would make each one impossible to edit, including
--   from the admin form running today. They stay on the partners page; give
--   one a logo and tick "show on the landing page" to bring it back.
--
-- AFTER IMPORTING — verify:
--   SELECT id, slug, url, show_on_home, show_on_page, home_sort_order, sort_order FROM partners ORDER BY id;
--     -- every slug is partner-<id>; home_sort_order = sort_order; no url without http(s)://;
--     -- show_on_home = 0 exactly where logo_asset_id IS NULL (published or not;
--     -- (c) listed the published ones)
--   SELECT COUNT(*) FROM partners WHERE show_on_home = 1 AND logo_asset_id IS NULL;  -- 0
--   SHOW INDEX FROM partners WHERE Key_name IN ('uq_partners_slug','ix_partners_home');  -- 1 + 3 rows
--   SELECT partners_home_limit, partners_home_style FROM site_settings;  -- 8, cards
--   SELECT version FROM schema_migrations WHERE version = '015_partner_pages.sql';  -- 1 row
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/015_partner_pages.sql (ADD COLUMN IF NOT EXISTS; the key and
-- the index moved to the guarded steps below)
-- ---------------------------------------------------------------------
-- 015_partner_pages.sql — partner pages + placement dashboard (doc 51 §3.1).
--
-- 1. partners.url clean-up, before the API starts validating it: the admin
--    form sends the whole record on every save, and from this release `url`
--    must be an http(s) URL — a stored `www.example.org` would make that
--    partner impossible to save. Blank → NULL; a bare host (no scheme) gets
--    `https://`; anything else that isn't http(s) (or holds whitespace) →
--    NULL. Patterns use [.] rather than \. (see 012_channel_icons.sql).
-- 2. partners: slug (unique, backfilled `partner-<id>`; the API's
--    scripts/backfill-partner-slugs.mjs rewrites those to name-based slugs),
--    brief widened 255 → 600, body_ar/body_en (Markdown, the detail page),
--    show_on_home / show_on_page placement flags (show_on_home starts at 0
--    for a partner with no logo, D5), home_sort_order (the landing page's
--    own order, copied from sort_order).
-- 3. site_settings: the landing-page section's limit and style, and the
--    partners page intro.
--
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-015.sql (phpMyAdmin), not migrate.mjs.
UPDATE partners SET url = NULL WHERE url IS NOT NULL AND TRIM(url) = '';
-- CHAR_LENGTH, not `url <> TRIM(url)`: utf8mb4_unicode_ci is a PAD SPACE
-- collation, so 'https://x.org ' = 'https://x.org' and a trailing space
-- would never be trimmed, then the whitespace rule below would null the URL
-- (AFRICA-FIX 1.3b).
UPDATE partners SET url = TRIM(url) WHERE url IS NOT NULL AND CHAR_LENGTH(url) <> CHAR_LENGTH(TRIM(url));
UPDATE partners SET url = CONCAT('https://', url)
 WHERE url IS NOT NULL
   -- host:port (www.example.org:8080) is a bare host with a port, not a
   -- scheme, so it gets https:// too (AFRICA-FIX 1.3b).
   AND (url NOT REGEXP '^[a-z][a-z0-9+.-]*:' OR url REGEXP '^[^:/]+:[0-9]+([/?#].*)?$')
   AND url REGEXP '^[a-z0-9-]+([.][a-z0-9-]+)*[.][a-z]{2,}(:[0-9]+)?([/?#].*)?$'
   AND CHAR_LENGTH(url) <= 247;
UPDATE partners SET url = NULL
 WHERE url IS NOT NULL AND (url NOT REGEXP '^https?://[^/?#[:space:]]+' OR url REGEXP '[[:space:]]');

ALTER TABLE partners
  ADD COLUMN IF NOT EXISTS slug            VARCHAR(191) NULL AFTER id,
  MODIFY COLUMN brief_ar                   VARCHAR(600) NULL,
  MODIFY COLUMN brief_en                   VARCHAR(600) NULL,
  ADD COLUMN IF NOT EXISTS body_ar         MEDIUMTEXT   NULL AFTER brief_en,
  ADD COLUMN IF NOT EXISTS body_en         MEDIUMTEXT   NULL AFTER body_ar,
  ADD COLUMN IF NOT EXISTS show_on_home    TINYINT(1)   NOT NULL DEFAULT 1 AFTER url,
  ADD COLUMN IF NOT EXISTS show_on_page    TINYINT(1)   NOT NULL DEFAULT 1 AFTER show_on_home,
  ADD COLUMN IF NOT EXISTS home_sort_order INT          NOT NULL DEFAULT 0 AFTER show_on_page;

-- Only rows still without a slug, i.e. the first import: a re-run after the
-- dashboard has reordered the landing page must not copy sort_order over it.
UPDATE partners SET home_sort_order = sort_order WHERE slug IS NULL;
-- AFRICA-FIX 1.2g: no logo → off the landing page (D5), first import only.
UPDATE partners SET show_on_home = 0 WHERE logo_asset_id IS NULL AND slug IS NULL;
UPDATE partners SET slug = CONCAT('partner-', id) WHERE slug IS NULL;

ALTER TABLE partners MODIFY COLUMN slug VARCHAR(191) NOT NULL;

ALTER TABLE site_settings
  ADD COLUMN IF NOT EXISTS partners_home_limit    TINYINT UNSIGNED       NOT NULL DEFAULT 8,
  ADD COLUMN IF NOT EXISTS partners_home_style    ENUM('logos','cards')  NOT NULL DEFAULT 'cards',
  ADD COLUMN IF NOT EXISTS partners_page_intro_ar TEXT NULL,
  ADD COLUMN IF NOT EXISTS partners_page_intro_en TEXT NULL;

-- ---------------------------------------------------------------------
-- Unique key and index, each added only if absent (so a re-run doesn't
-- fail on a duplicate key name).
-- ---------------------------------------------------------------------
SET @has_key := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'partners' AND INDEX_NAME = 'uq_partners_slug');
SET @sql := IF(@has_key = 0, 'ALTER TABLE partners ADD UNIQUE KEY uq_partners_slug (slug)', 'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

SET @has_index := (
  SELECT COUNT(*) FROM information_schema.STATISTICS
   WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'partners' AND INDEX_NAME = 'ix_partners_home');
SET @sql := IF(@has_index = 0, 'ALTER TABLE partners ADD INDEX ix_partners_home (is_published, show_on_home, home_sort_order)', 'DO 0');
PREPARE stmt FROM @sql;
EXECUTE stmt;
DEALLOCATE PREPARE stmt;

-- ---------------------------------------------------------------------
-- Bookkeeping
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES ('015_partner_pages.sql');
