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
  ADD COLUMN must_change_password TINYINT(1) NOT NULL DEFAULT 0 AFTER is_locked;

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
