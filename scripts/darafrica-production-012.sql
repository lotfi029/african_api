-- =====================================================================
-- darafrica-production-012.sql
--
-- Production update for channel icons (doc 49 §4): adds channels.icon and
-- backfills it from each row's link and label. Import through Hostinger's
-- phpMyAdmin (`npm run migrate` cannot run on Hostinger shared hosting, and
-- refuses a remote host since doc 43).
--
-- Contents, from migrations/:
--   012_channel_icons.sql   (channels.icon + two backfill UPDATEs, verbatim)
-- with one change: ADD COLUMN IF NOT EXISTS (production is MariaDB 11.8;
-- MySQL 8 lacks it, which is why the migration itself doesn't use it). Plus
-- the schema_migrations row scripts/migrate.mjs would have written.
--
-- Needs 011 first (darafrica-production-011.sql).
--
-- ORDER OF DEPLOY: import this file BEFORE the API that needs it (API PR
-- feat/channel-icons). The new API selects channels.icon on /home, so
-- started first it fails the home page with "Unknown column". The change is
-- additive: the API running now keeps working with the new column.
--
-- RE-RUNNABLE: IF NOT EXISTS skips the column once added; both UPDATEs only
-- touch rows whose icon is still NULL, so an icon chosen in the admin since
-- is never overwritten; the bookkeeping row is INSERT IGNORE.
--
-- BEFORE IMPORTING — read-only:
--   SELECT VERSION();                                                  -- (a) MariaDB (11.8 expected)
--   SHOW COLUMNS FROM channels LIKE 'icon';                            -- (b)
--   SELECT version FROM schema_migrations WHERE version = '012_channel_icons.sql';  -- (c)
--   SELECT id, type, label_ar, label_en, url FROM channels ORDER BY type, sort_order;  -- (d) what the backfill will read
--
-- Then:
--   (a) not MariaDB        → stop: IF NOT EXISTS is MariaDB syntax
--   (b) 1 row and (c) 1 row → nothing to do
--   otherwise              → import the whole file
--
-- AFTER IMPORTING — verify:
--   SELECT id, type, label_ar, url, icon FROM channels ORDER BY type, sort_order;
--     -- social rows with a known link or label have an icon; the rest NULL
--     -- (served as the type's default: phone, whatsapp, email, address,
--     -- hours, or 'website' for social)
--   SELECT version FROM schema_migrations WHERE version = '012_channel_icons.sql';  -- 1 row
--
-- THEN, IN THE ADMIN: GET /admin/media/integrity → coverage.channelsFailingUrlRules
-- lists channels saved before the new link rules (e.g. a phone row with a
-- stored tel: link, a WhatsApp number without its country code). They are
-- still served; open and save each one to fix it.
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/012_channel_icons.sql (ADD COLUMN IF NOT EXISTS)
-- ---------------------------------------------------------------------
-- 012_channel_icons.sql — channel icon keys (doc 49 §4).
--
-- 1. channels.icon: a key from src/channels/channel-icons.ts (CHANNEL_ICONS),
--    separate from the channel type. VARCHAR, not ENUM, so a new network is
--    a code change only. NULL = the type's default (defaultIconFor).
-- 2. Backfill, so existing rows show the right logo without anyone
--    re-editing them — the same guess the web's footer makes today
--    (socialIconFor): the link's host first, then, for a social channel with
--    no recognised link, its label (English or Arabic).
--    Hosts are anchored: `x.com` matches https://x.com/… and
--    https://www.x.com/…, never https://xx.com/ or https://box.com/.
--    Patterns use [.] rather than \. so the file reads the same with or
--    without NO_BACKSLASH_ESCAPES, on MySQL 8 (ICU) and MariaDB (PCRE).
-- channels.icon_asset_id stays (deprecated); a later migration drops it.
--
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-012.sql (phpMyAdmin), not migrate.mjs.
ALTER TABLE channels ADD COLUMN IF NOT EXISTS icon VARCHAR(32) NULL AFTER type;

UPDATE channels SET icon = CASE
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*(facebook[.]com|fb[.]com|fb[.]me)([/:?#]|$)' THEN 'facebook'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*instagram[.]com([/:?#]|$)' THEN 'instagram'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*(twitter[.]com|x[.]com)([/:?#]|$)' THEN 'x'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*(youtube[.]com|youtu[.]be)([/:?#]|$)' THEN 'youtube'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*tiktok[.]com([/:?#]|$)' THEN 'tiktok'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*linkedin[.]com([/:?#]|$)' THEN 'linkedin'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*(t[.]me|telegram[.]me|telegram[.]org)([/:?#]|$)' THEN 'telegram'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*snapchat[.]com([/:?#]|$)' THEN 'snapchat'
  WHEN LOWER(url) REGEXP '^https?://([a-z0-9-]+[.])*(wa[.]me|whatsapp[.]com)([/:?#]|$)' THEN 'whatsapp'
  ELSE NULL END
WHERE icon IS NULL AND url IS NOT NULL;

UPDATE channels SET icon = CASE
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'facebook|فيسبوك|فيس بوك' THEN 'facebook'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'instagram|إنستغرام|انستغرام|إنستقرام|انستقرام' THEN 'instagram'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'you ?tube|يوتيوب' THEN 'youtube'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'tik ?tok|تيك توك|تيكتوك' THEN 'tiktok'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'linked ?in|لينكد' THEN 'linkedin'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'telegram|تيليجرام|تيليغرام|تلغرام|تليجرام' THEN 'telegram'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'snap ?chat|سناب' THEN 'snapchat'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'whats ?app|واتساب|واتس اب' THEN 'whatsapp'
  WHEN LOWER(CONCAT_WS(' ', label_en, label_ar)) REGEXP 'twitter|تويتر|(^|[^a-z])x([^a-z]|$)' THEN 'x'
  ELSE NULL END
WHERE icon IS NULL AND type = 'social';

-- ---------------------------------------------------------------------
-- Bookkeeping
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES ('012_channel_icons.sql');
