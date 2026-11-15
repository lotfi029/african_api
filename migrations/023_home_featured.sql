-- 023_home_featured.sql — «مميّز على الرئيسية» for news, library items and
-- work fields (products).
--
-- The landing page shows one main (large) card in its news, library and
-- work-fields sections. An editor picks it with this flag; when nothing is
-- flagged the newest (news, library) or first (work fields) item is used,
-- exactly as before.
--
-- Additive only: three new columns with a default, so the API currently
-- live keeps working on the upgraded schema. Runs on MySQL 8 and MariaDB 10.11+.
ALTER TABLE posts
  ADD COLUMN is_featured TINYINT(1) NOT NULL DEFAULT 0 AFTER is_published;
ALTER TABLE library_items
  ADD COLUMN is_featured TINYINT(1) NOT NULL DEFAULT 0 AFTER is_published;
ALTER TABLE products
  ADD COLUMN is_featured TINYINT(1) NOT NULL DEFAULT 0 AFTER is_published;
