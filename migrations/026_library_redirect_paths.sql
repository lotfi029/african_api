-- 026_library_redirect_paths.sql — library slug redirects keyed on the web page path (Nov 2026 review).
--
-- Before: renaming a published library item stored `/library/items/<old>` →
-- `/library/items/<new>`, the API route's shape. Visitors open the web page
-- `/<lang>/library/item/<slug>`, which the SSR server looks up as
-- `/library/item/<slug>`, so the redirect never matched and an old link 404'd.
--
-- After: the API stores `/library/item/<slug>` (and `/library/doc/<slug>` for
-- books and files, which stored nothing before). This rewrites the rows
-- already saved in the old form. Data only, no schema change; an API from
-- before this migration keeps working (its new rows just stay unmatched).
-- Runs on MySQL 8 and MariaDB 10.11+.

-- to_path first: it carries no unique key.
UPDATE redirects
   SET to_path = CONCAT('/library/item/', SUBSTRING(to_path, CHAR_LENGTH('/library/items/') + 1))
 WHERE to_path LIKE '/library/items/%';

-- from_path is unique (uq_redirect_from). IGNORE skips a row whose new form
-- already exists; the DELETE then drops that now-redundant old row.
UPDATE IGNORE redirects
   SET from_path = CONCAT('/library/item/', SUBSTRING(from_path, CHAR_LENGTH('/library/items/') + 1))
 WHERE from_path LIKE '/library/items/%';

DELETE FROM redirects WHERE from_path LIKE '/library/items/%';
