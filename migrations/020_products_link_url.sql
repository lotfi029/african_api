-- 020_products_link_url.sql — «منتجاتنا» becomes «مجالات عملنا» (our work fields).
--
-- The home section stops being a donation catalogue: each card now shows a
-- work field and leads somewhere — an absolute http(s) URL or a site-relative
-- path ("/ar/library/books"), set by an editor. price_sar is kept (no data is
-- dropped) but the web app no longer shows it.
--
-- Additive only: an API from before this migration never reads the column,
-- so it runs unchanged on it. Runs on MySQL 8 and MariaDB 10.11+.
-- Production gets this through scripts/darafrica-production-020-022.sql.
ALTER TABLE products
  ADD COLUMN link_url VARCHAR(2048) NULL AFTER price_sar;
