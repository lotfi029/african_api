-- =====================================================================
-- darafrica-production-025.sql
--
-- UPGRADES an existing production database from migration 024 to 025.
-- Keeps every row. Import BEFORE deploying the API build that needs it
-- (on the VPS: the runbook in deploy/vps/README.md).
--
--   025  users.last_failed_login_at — failed sign-ins lock an account for
--        15 minutes instead of setting the admin's lock for good; emailed
--        reset and invite links no longer lift an admin's lock
--
-- Additive (one nullable column): the API currently live keeps working on
-- the upgraded schema, so the order is "import this, then deploy". Every
-- existing lock stays in place; an admin unlocks it as before. Safe to
-- import once; a second import fails on the duplicate column and changes
-- nothing.
--
-- VERIFY:
--   SELECT version FROM schema_migrations ORDER BY version DESC LIMIT 2;
--     -- 025_login_lockout_window.sql, 024_partner_type_year.sql
--   SHOW COLUMNS FROM users LIKE 'last_failed_login_at';
-- =====================================================================

SET NAMES utf8mb4;

-- 025_login_lockout_window.sql
ALTER TABLE users
  ADD COLUMN last_failed_login_at DATETIME(3) NULL AFTER failed_logins;

INSERT INTO schema_migrations (version) VALUES ('025_login_lockout_window.sql');
