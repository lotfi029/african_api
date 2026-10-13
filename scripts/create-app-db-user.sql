-- scripts/create-app-db-user.sql — B2/19-work-list.md §E: a least-privilege
-- MySQL account for the running application, separate from the account
-- `npm run migrate` uses.
--
-- Two accounts, two jobs:
--   - The DB_USER in .env (whatever ran `npm run migrate`) needs DDL rights
--     to create tables, including schema_migrations and typeorm_metadata
--     (scripts/migrate.mjs creates both itself). Keep using that account
--     only for migrations, never for the running process.
--   - This script creates a second account for the running process, with
--     no DDL rights at all, and no access to schema_migrations or
--     typeorm_metadata — the app never reads or writes either table, only
--     the migration runner does.
--
-- audit_log gets SELECT + INSERT only (the app only ever inserts audit
-- rows via AuditInterceptor — never updates or deletes one, by design:
-- audit_log is append-only). Every other domain table gets the full
-- SELECT/INSERT/UPDATE/DELETE the CRUD kernel and hand-written services
-- actually need.
--
-- Usage (as a privileged/root MySQL user):
--   mysql -u root -p < scripts/create-app-db-user.sql
-- Then set DB_USER/DB_PASSWORD in the running process's .env to the values
-- below (change the password first — this file will likely end up
-- committed, so treat the placeholder as public, same as every other
-- secret in the repo per 20-production-deploy-checklist.md).
--
-- Verify after running:
--   SHOW GRANTS FOR 'homeafrican_app'@'%';
--   -- must show no DDL (CREATE/ALTER/DROP/INDEX) anywhere, and only
--   -- SELECT/INSERT on audit_log specifically.
--
-- Assumes the database name is `homeafrican` (.env.example's DB_NAME) —
-- find-and-replace both `homeafrican.` (the schema prefix on every GRANT
-- below) and the account password if your deployment uses a different one.

CREATE USER IF NOT EXISTS 'homeafrican_app'@'%' IDENTIFIED BY 'CHANGE_ME_BEFORE_USE';

GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.users               TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.sessions            TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.auth_tokens         TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.media_assets        TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.media_variants      TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.site_settings       TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.stats               TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.about_items         TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.posts               TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.products            TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.partners            TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.channels            TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.languages           TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.library_items       TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.governance_bodies   TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.body_members        TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.org_positions       TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.meetings            TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.meeting_attachments TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.doc_categories      TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.documents           TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.contact_messages    TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.donations           TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.redirects           TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.mail_settings       TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.mail_templates      TO 'homeafrican_app'@'%';
GRANT SELECT, INSERT, UPDATE, DELETE ON homeafrican.mail_log            TO 'homeafrican_app'@'%';

-- Append-only by design (AuditInterceptor never updates or deletes a row).
GRANT SELECT, INSERT ON homeafrican.audit_log TO 'homeafrican_app'@'%';

-- Deliberately no grant at all on schema_migrations or typeorm_metadata —
-- the running app never touches either table; only `npm run migrate` does,
-- under the separate, more privileged DB_USER.

FLUSH PRIVILEGES;
