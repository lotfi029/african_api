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
ALTER TABLE channels ADD COLUMN icon VARCHAR(32) NULL AFTER type;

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
