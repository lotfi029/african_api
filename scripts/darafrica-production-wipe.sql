-- =====================================================================
-- darafrica-production-wipe.sql
--
-- ONE-OFF, IRREVERSIBLE: empties the production site of all content and
-- keeps exactly one login, the admin whose email you type below. Owner
-- request, 9 Oct 2026 ("I don't need to save any data"). Import through
-- Hostinger's phpMyAdmin.
--
-- RUN ORDER
--   1. Export the database first (phpMyAdmin → Export → Quick → SQL) —
--      the only way back if the email below is wrong or you change your mind.
--   2. darafrica-production-014.sql, then darafrica-production-015.sql, so
--      the schema matches the API that is deployed (c9a9ae8 or later).
--   3. This file — after editing @keep_email on the first SET line below.
--   4. Restart the Node.js app in hPanel (clears the API's in-memory cache),
--      then purge the site cache.
--   5. Optional: empty the files folder (STORAGE_ROOT, e.g.
--      domains/api.africadawah.org/storage/assets/) in File Manager. This
--      script deletes the database rows only; the files on disk become
--      unreferenced and nothing serves them any more.
--
-- KEPT (configuration the site needs to run, not content):
--   users                (only the admin named below; every other account,
--                         session and invite is removed)
--   site_settings        (the one settings row — the hero title and tagline
--                         are required columns; edit them in the dashboard)
--   languages, doc_categories, governance_bodies (the page definitions;
--                         governance intro text and cover are cleared)
--   mail_settings, mail_templates, redirects, schema_migrations,
--   typeorm_metadata
--
-- DELETED (every row):
--   about_items, audit_log, auth_tokens, beneficiary_posts,
--   beneficiary_post_attachments, body_members, channels, contact_messages,
--   documents, donations, library_items, licences, mail_log, media_assets,
--   media_variants, meetings, meeting_attachments, partners, posts,
--   products, sessions, stats
--
-- SAFETY: if @keep_email does not match exactly one admin account, every
-- statement below matches zero rows and nothing changes — the last SELECT
-- reports `ok = 0`. Check its output.
--
-- AFTER IMPORTING — verify (the last SELECT prints these):
--   ok = 1, users = 1, and 0 in every content count.
-- =====================================================================

SET @keep_email = 'CHANGE_ME@example.com';

SET NAMES utf8mb4;

SET @keep_id = (SELECT id FROM users WHERE email = @keep_email AND role = 'admin' LIMIT 1);
SET @ok = (SELECT COUNT(*) FROM users WHERE email = @keep_email AND role = 'admin') = 1;

SET @old_fk = @@FOREIGN_KEY_CHECKS;
SET FOREIGN_KEY_CHECKS = 0;

-- Content.
DELETE FROM meeting_attachments          WHERE @ok;
DELETE FROM meetings                     WHERE @ok;
DELETE FROM body_members                 WHERE @ok;
DELETE FROM documents                    WHERE @ok;
DELETE FROM library_items                WHERE @ok;
DELETE FROM beneficiary_post_attachments WHERE @ok;
DELETE FROM beneficiary_posts            WHERE @ok;
DELETE FROM posts                        WHERE @ok;
DELETE FROM donations                    WHERE @ok;
DELETE FROM products                     WHERE @ok;
DELETE FROM partners                     WHERE @ok;
DELETE FROM licences                     WHERE @ok;
DELETE FROM channels                     WHERE @ok;
DELETE FROM about_items                  WHERE @ok;
DELETE FROM stats                        WHERE @ok;
DELETE FROM contact_messages             WHERE @ok;
DELETE FROM mail_log                     WHERE @ok;
DELETE FROM audit_log                    WHERE @ok;

-- Kept page definitions: drop the content that hangs off them.
UPDATE governance_bodies SET intro_ar = NULL, intro_en = NULL, cover_asset_id = NULL WHERE @ok;

-- Files (rows only — see step 5 above for the files on disk).
DELETE FROM media_variants               WHERE @ok;
DELETE FROM media_assets                 WHERE @ok;

-- Accounts: everyone but the admin, and every login session and invite.
DELETE FROM sessions                     WHERE @ok;
DELETE FROM auth_tokens                  WHERE @ok;
DELETE FROM users                        WHERE @ok AND id <> @keep_id;
UPDATE site_settings  SET updated_by = NULL WHERE @ok AND updated_by  <> @keep_id;
UPDATE mail_settings  SET updated_by = NULL WHERE @ok AND updated_by  <> @keep_id;
UPDATE mail_templates SET updated_by = NULL WHERE @ok AND updated_by  <> @keep_id;
UPDATE users SET failed_logins = 0, is_locked = 0 WHERE @ok AND id = @keep_id;

SET FOREIGN_KEY_CHECKS = @old_fk;

SELECT @ok AS ok,
       @keep_email AS kept_admin,
       (SELECT COUNT(*) FROM users)        AS users,
       (SELECT COUNT(*) FROM posts)        AS posts,
       (SELECT COUNT(*) FROM documents)    AS documents,
       (SELECT COUNT(*) FROM library_items) AS library_items,
       (SELECT COUNT(*) FROM partners)     AS partners,
       (SELECT COUNT(*) FROM body_members) AS members,
       (SELECT COUNT(*) FROM meetings)     AS meetings,
       (SELECT COUNT(*) FROM licences)     AS licences,
       (SELECT COUNT(*) FROM media_assets) AS media_assets;
