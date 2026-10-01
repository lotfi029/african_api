-- =====================================================================
-- darafrica-production-013.sql
--
-- Production update for admin-created accounts (doc 49 §5): adds
-- users.must_change_password and the user_created mail template. Import
-- through Hostinger's phpMyAdmin (`npm run migrate` cannot run on Hostinger
-- shared hosting, and refuses a remote host since doc 43).
--
-- Contents, from migrations/:
--   013_user_create.sql   (users.must_change_password; user_created template, verbatim)
-- with one change: ADD COLUMN IF NOT EXISTS (production is MariaDB 11.8;
-- MySQL 8 lacks it, which is why the migration itself doesn't use it). Plus
-- the schema_migrations row scripts/migrate.mjs would have written.
--
-- Needs 012 first (darafrica-production-012.sql).
--
-- ORDER OF DEPLOY: import this file BEFORE the API that needs it (API PR
-- feat/user-create). The new API reads users.must_change_password on every
-- signed-in request, so started first it fails every admin request with
-- "Unknown column". The change is additive: the API running now keeps
-- working with the new column (default 0 = no account is affected).
--
-- RE-RUNNABLE: IF NOT EXISTS skips the column once added; the template is
-- inserted only if no 'user_created' row exists (an admin edit is never
-- overwritten); the bookkeeping row is INSERT IGNORE.
--
-- BEFORE IMPORTING — read-only:
--   SELECT VERSION();                                                   -- (a) MariaDB (11.8 expected)
--   SHOW COLUMNS FROM users LIKE 'must_change_password';                -- (b)
--   SELECT `key` FROM mail_templates WHERE `key` = 'user_created';     -- (c)
--   SELECT version FROM schema_migrations WHERE version = '013_user_create.sql';  -- (d)
--
-- Then:
--   (a) not MariaDB                       → stop: IF NOT EXISTS is MariaDB syntax
--   (b), (c) and (d) each return 1 row    → nothing to do
--   otherwise                             → import the whole file
--
-- AFTER IMPORTING — verify:
--   SELECT COUNT(*) FROM users WHERE must_change_password = 1;          -- 0
--   SELECT `key`, is_enabled, variables FROM mail_templates WHERE `key` = 'user_created';  -- 1 row, ["name","loginUrl"]
--   SELECT version FROM schema_migrations WHERE version = '013_user_create.sql';  -- 1 row
--
-- THEN, ONCE: create a test account from the admin with "notify" ticked, and
-- check the email arrives, reads right-to-left, and its link uses
-- PUBLIC_BASE_URL. Send one invite too. Delete the test accounts after.
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/013_user_create.sql (ADD COLUMN IF NOT EXISTS)
-- ---------------------------------------------------------------------
-- 013_user_create.sql — admin-created accounts (doc 49 §5).
--
-- 1. users.must_change_password: an account an admin created with a
--    password (or gave a new one) may sign in, but every admin route except
--    me / logout / change-password answers 403 PASSWORD_CHANGE_REQUIRED
--    until the user picks their own. Default 0, so every existing account
--    is unaffected.
-- 2. The `user_created` mail template, sent when the admin ticks "notify".
--    It says an account exists and links to the sign-in page — it never
--    contains the password (decision 5: no password is ever emailed).
--    Sent with locale 'ar' like every account email, so body_ar carries the
--    Arabic text, a rule, then the English text: one message serves both
--    readers. body_en is the English text alone, for an admin who switches
--    the template's language later. Inserted only if absent, so an edit
--    made in the admin is never overwritten.
--
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-013.sql (phpMyAdmin), not migrate.mjs.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER is_locked;

INSERT INTO mail_templates (`key`, name_ar, name_en, subject_ar, subject_en, body_ar, body_en, variables, is_enabled, updated_by)
SELECT 'user_created',
       'إنشاء حساب',
       'Account created',
       'تم إنشاء حسابك في لوحة التحكم | Your dashboard account is ready',
       'Your dashboard account is ready',
       'مرحبًا {{name}}،\n\nأُنشئ لك حساب في لوحة تحكم موقع جمعية الدعوة والتعليم باللغات الأفريقية. سيسلّمك مسؤول الموقع كلمة المرور بنفسه، ولن تُرسل بالبريد الإلكتروني. قد يُطلب منك اختيار كلمة مرور جديدة عند أول دخول.\n\nلتسجيل الدخول: [{{loginUrl}}]({{loginUrl}})\n\nإذا لم تكن تتوقع هذه الرسالة، فيُرجى إبلاغ مسؤول الموقع.\n\n---\n\nHello {{name}},\n\nAn account has been created for you on the Association for Da\'wah and Education in African Languages dashboard. The site administrator will give you your password in person; it is never sent by email. You may be asked to choose a new password the first time you sign in.\n\nSign in: [{{loginUrl}}]({{loginUrl}})\n\nIf you were not expecting this message, please tell the site administrator.',
       'Hello {{name}},\n\nAn account has been created for you on the Association for Da\'wah and Education in African Languages dashboard. The site administrator will give you your password in person; it is never sent by email. You may be asked to choose a new password the first time you sign in.\n\nSign in: [{{loginUrl}}]({{loginUrl}})\n\nIf you were not expecting this message, please tell the site administrator.',
       '["name","loginUrl"]',
       1,
       NULL
  FROM DUAL
 WHERE NOT EXISTS (SELECT 1 FROM mail_templates WHERE `key` = 'user_created');

-- ---------------------------------------------------------------------
-- Bookkeeping
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES ('013_user_create.sql');
