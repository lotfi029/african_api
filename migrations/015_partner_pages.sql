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
  ADD COLUMN slug            VARCHAR(191) NULL AFTER id,
  MODIFY COLUMN brief_ar     VARCHAR(600) NULL,
  MODIFY COLUMN brief_en     VARCHAR(600) NULL,
  ADD COLUMN body_ar         MEDIUMTEXT   NULL AFTER brief_en,
  ADD COLUMN body_en         MEDIUMTEXT   NULL AFTER body_ar,
  ADD COLUMN show_on_home    TINYINT(1)   NOT NULL DEFAULT 1 AFTER url,
  ADD COLUMN show_on_page    TINYINT(1)   NOT NULL DEFAULT 1 AFTER show_on_home,
  ADD COLUMN home_sort_order INT          NOT NULL DEFAULT 0 AFTER show_on_page;

UPDATE partners SET home_sort_order = sort_order;
-- AFRICA-FIX 1.2g: a partner with no logo starts off the landing page. D5
-- refuses to save a published partner shown there without a logo, so
-- leaving the column default (1) would make every logo-less partner
-- uneditable, including from the pre-doc-52 admin form, which never sends
-- the flag. Before the slug backfill so the bundle can guard it the same way.
UPDATE partners SET show_on_home = 0 WHERE logo_asset_id IS NULL AND slug IS NULL;
UPDATE partners SET slug = CONCAT('partner-', id) WHERE slug IS NULL;

ALTER TABLE partners
  MODIFY COLUMN slug VARCHAR(191) NOT NULL,
  ADD UNIQUE KEY uq_partners_slug (slug),
  ADD INDEX ix_partners_home (is_published, show_on_home, home_sort_order);

ALTER TABLE site_settings
  ADD COLUMN partners_home_limit    TINYINT UNSIGNED       NOT NULL DEFAULT 8,
  ADD COLUMN partners_home_style    ENUM('logos','cards')  NOT NULL DEFAULT 'cards',
  ADD COLUMN partners_page_intro_ar TEXT NULL,
  ADD COLUMN partners_page_intro_en TEXT NULL;
