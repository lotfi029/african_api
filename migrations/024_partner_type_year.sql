-- 024_partner_type_year.sql — partner groups and year (library & partners redesign, Nov 2026).
--
-- The partners page now follows ta3lom.sa/ar/partners: partners are listed
-- in groups (implementation partners, supporters/endowments, awards), and
-- each card and profile can show the year the partnership started.
--
-- Additive only: every existing partner becomes a 'supporter' (the closest
-- to how the association uses the word today) with no year, and an API from
-- before this migration never reads or writes either column, so it runs
-- unchanged on it. Release order: this file, then the API, then the web.
-- Runs on MySQL 8 and MariaDB 10.11+.
ALTER TABLE partners
  ADD COLUMN type ENUM('implementation','supporter','award') NOT NULL DEFAULT 'supporter' AFTER slug,
  ADD COLUMN year SMALLINT UNSIGNED NULL AFTER url,
  ADD KEY ix_partners_page_group (is_published, show_on_page, type, sort_order);
