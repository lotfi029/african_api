-- 025_login_lockout_window.sql — separate an admin's lock from the failed-sign-in lockout (Nov 2026 review).
--
-- Before: ten failed sign-ins set users.is_locked = 1, the same flag an admin
-- sets on purpose, and an emailed reset or invite cleared it. So a locked user
-- could unlock themselves through "forgot password", and anyone who knew an
-- email could lock that account for good (the counter never decayed).
--
-- After: is_locked means only "an admin locked this account" — reset and invite
-- links refuse it. Failed sign-ins lock the account for 15 minutes after the
-- last of ten failures, worked out from failed_logins + last_failed_login_at;
-- they never set is_locked.
--
-- Additive: one nullable column. Existing locks are all kept as admin locks
-- (the cause of an old lock isn't recorded); an admin unlocks them as before.
-- An API from before this migration never reads the column, so it runs
-- unchanged on it. Release order: this file, then the API.
-- Runs on MySQL 8 and MariaDB 10.11+.
ALTER TABLE users
  ADD COLUMN last_failed_login_at DATETIME(3) NULL AFTER failed_logins;
