-- =====================================================================
-- darafrica-production-011.sql
--
-- Production update for member profiles (doc 49 §3): adds brief, body,
-- phone and email to body_members. Import through Hostinger's phpMyAdmin
-- (`npm run migrate` cannot run on Hostinger shared hosting, and refuses a
-- remote host since doc 43).
--
-- Contents, from migrations/:
--   011_member_profiles.sql   (six NULL-able body_members columns)
-- with one change: every ADD COLUMN is ADD COLUMN IF NOT EXISTS. Production
-- is MariaDB 11.8, which supports it (MySQL 8 does not, which is why the
-- migration file itself doesn't use it). Plus the schema_migrations row
-- scripts/migrate.mjs would have written.
--
-- Needs 010 first (darafrica-production-010.sql).
--
-- ORDER OF DEPLOY: import this file BEFORE the API that needs it (API PR
-- feat/member-profiles). The new API selects these columns on every
-- governance members page, so started first it fails them with "Unknown
-- column". The change is additive: the API running now keeps working with
-- the new columns in the meantime.
--
-- RE-RUNNABLE: IF NOT EXISTS skips columns already added, and the
-- bookkeeping row is INSERT IGNORE. A partial import can simply be run again.
--
-- BEFORE IMPORTING — read-only:
--   SELECT VERSION();                                                         -- (a) MariaDB 10.0.2+ (11.8 expected)
--   SHOW COLUMNS FROM body_members WHERE Field IN ('brief_ar','brief_en','body_ar','body_en','phone','email');  -- (b)
--   SELECT version FROM schema_migrations WHERE version = '011_member_profiles.sql';  -- (c)
--
-- Then:
--   (a) not MariaDB        → stop: IF NOT EXISTS is MariaDB syntax
--   (c) 1 row and (b) 6 rows → nothing to do
--   otherwise              → import the whole file
--
-- AFTER IMPORTING — verify:
--   SHOW COLUMNS FROM body_members WHERE Field IN ('brief_ar','brief_en','body_ar','body_en','phone','email');  -- 6 rows
--   SELECT version FROM schema_migrations WHERE version = '011_member_profiles.sql';  -- 1 row
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/011_member_profiles.sql (ADD COLUMN IF NOT EXISTS)
-- ---------------------------------------------------------------------
ALTER TABLE body_members
  ADD COLUMN IF NOT EXISTS brief_ar VARCHAR(600) NULL AFTER role_en,
  ADD COLUMN IF NOT EXISTS brief_en VARCHAR(600) NULL AFTER brief_ar,
  ADD COLUMN IF NOT EXISTS body_ar  MEDIUMTEXT   NULL AFTER brief_en,
  ADD COLUMN IF NOT EXISTS body_en  MEDIUMTEXT   NULL AFTER body_ar,
  ADD COLUMN IF NOT EXISTS phone    VARCHAR(30)  NULL AFTER body_en,
  ADD COLUMN IF NOT EXISTS email    VARCHAR(190) NULL AFTER phone;

-- ---------------------------------------------------------------------
-- Bookkeeping
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES ('011_member_profiles.sql');
