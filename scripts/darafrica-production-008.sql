-- =====================================================================
-- darafrica-production-008.sql
--
-- Production update for the site rename: «البيت الأفريقي» / "Home African"
-- becomes «جمعية الدعوة والتعليم باللغات الأفريقية» / "Association for
-- Da'wah and Education in African Languages". Import through Hostinger's
-- phpMyAdmin (`npm run migrate` cannot run on Hostinger shared hosting, and
-- refuses a remote host since doc 43).
--
-- Contents, verbatim from migrations/:
--   008_site_name.sql   (mail sender names, three mail templates, the library
--                        gate's title — seeded text only)
-- plus the schema_migrations row scripts/migrate.mjs would have written.
--
-- ORDER OF DEPLOY: independent of the API — no code reads a new column. Import
-- any time; the frontend rename can ship before or after.
--
-- RE-RUNNABLE. Data changes only, and every UPDATE matches the exact text
-- 002_seed.sql wrote: a second import changes nothing, and a template or
-- setting an admin already edited in the dashboard is left as it is. If one
-- of them still shows the old name after importing, it was edited — change
-- it in the dashboard (Settings → Mail / Site settings).
--
-- BEFORE IMPORTING — optional, read-only:
--   SELECT from_name_ar, from_name_en FROM mail_settings;
--   SELECT `key`, subject_ar FROM mail_templates;
--
-- AFTER IMPORTING — verify (each should return 0):
--   SELECT COUNT(*) FROM mail_settings  WHERE from_name_ar LIKE '%البيت الأفريقي%' OR from_name_en LIKE '%Home African%';
--   SELECT COUNT(*) FROM mail_templates WHERE CONCAT_WS('|', subject_ar, body_ar) LIKE '%البيت الأفريقي%' OR CONCAT_WS('|', subject_en, body_en) LIKE '%Home African%';
--   SELECT COUNT(*) FROM site_settings  WHERE gate_title_ar LIKE '%البيت الأفريقي%' OR gate_title_en LIKE '%African House%';
--   SELECT version FROM schema_migrations WHERE version = '008_site_name.sql';  -- 1 row
-- =====================================================================

SET NAMES utf8mb4 COLLATE utf8mb4_unicode_ci;

-- ---------------------------------------------------------------------
-- migrations/008_site_name.sql
-- ---------------------------------------------------------------------
-- 008_site_name.sql — the site's name is now «جمعية الدعوة والتعليم باللغات
-- الأفريقية» / "Association for Da'wah and Education in African Languages",
-- replacing «البيت الأفريقي» / "Home African" (Lotfi, 29 Sep 2026).
--
-- Only seeded text changes: the mail sender names, three mail templates and
-- the library gate's title. Every UPDATE matches the EXACT text 002_seed.sql
-- wrote (binary collation, so not even a case change counts as a match): a
-- row an admin has already edited in the dashboard is theirs and is left
-- alone. Running it twice changes nothing the second time.
--
-- Not touched on purpose: e-mail addresses and domains (Info@homeafrican.com),
-- the database name, and 002_seed.sql itself (already applied everywhere).
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-008.sql (phpMyAdmin), not migrate.mjs.

UPDATE mail_settings
   SET from_name_ar = 'جمعية الدعوة والتعليم باللغات الأفريقية'
 WHERE id = 1 AND from_name_ar COLLATE utf8mb4_bin = 'البيت الأفريقي';
UPDATE mail_settings
   SET from_name_en = 'Association for Da\'wah and Education in African Languages'
 WHERE id = 1 AND from_name_en COLLATE utf8mb4_bin = 'Home African';

-- contact_ack: the old Arabic body named the association with «(البيت
-- الأفريقي)» after it; with the new name that parenthesis would only repeat it.
UPDATE mail_templates
   SET subject_ar = 'شكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية'
 WHERE `key` = 'contact_ack' AND subject_ar COLLATE utf8mb4_bin = 'شكرًا لتواصلك مع البيت الأفريقي';
UPDATE mail_templates
   SET subject_en = 'Thank you for contacting the Association for Da\'wah and Education in African Languages'
 WHERE `key` = 'contact_ack' AND subject_en COLLATE utf8mb4_bin = 'Thank you for contacting Home African';
UPDATE mail_templates
   SET body_ar = 'مرحبًا {{name}}،\n\nشكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية. لقد استلمنا رسالتك وسيقوم أحد أعضاء فريقنا بالرد عليك في أقرب وقت ممكن.\n\nمع خالص التقدير،\nفريق جمعية الدعوة والتعليم باللغات الأفريقية'
 WHERE `key` = 'contact_ack' AND body_ar COLLATE utf8mb4_bin = 'مرحبًا {{name}}،\n\nشكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية (البيت الأفريقي). لقد استلمنا رسالتك وسيقوم أحد أعضاء فريقنا بالرد عليك في أقرب وقت ممكن.\n\nمع خالص التقدير،\nفريق البيت الأفريقي';
UPDATE mail_templates
   SET body_en = 'Hello {{name}},\n\nThank you for contacting the Association for Da\'wah and Education in African Languages. We have received your message, and a member of our team will get back to you as soon as possible.\n\nWith appreciation,\nThe Association for Da\'wah and Education in African Languages'
 WHERE `key` = 'contact_ack' AND body_en COLLATE utf8mb4_bin = 'Hello {{name}},\n\nThank you for contacting Home African (the Association for Da\'wah and Education in African Languages). We have received your message, and a member of our team will get back to you as soon as possible.\n\nWith appreciation,\nThe Home African Team';

UPDATE mail_templates
   SET subject_ar = 'دعوة للانضمام إلى لوحة تحكم جمعية الدعوة والتعليم باللغات الأفريقية'
 WHERE `key` = 'user_invite' AND subject_ar COLLATE utf8mb4_bin = 'دعوة للانضمام إلى لوحة تحكم البيت الأفريقي';
UPDATE mail_templates
   SET subject_en = 'You\'re invited to the Association for Da\'wah and Education in African Languages dashboard'
 WHERE `key` = 'user_invite' AND subject_en COLLATE utf8mb4_bin = 'You\'re invited to the Home African dashboard';
UPDATE mail_templates
   SET body_ar = 'مرحبًا {{name}}،\n\nدعاك {{inviter}} للانضمام كعضو فريق في لوحة تحكم موقع جمعية الدعوة والتعليم باللغات الأفريقية. لإنشاء كلمة مرورك وتفعيل حسابك، يرجى الضغط على الرابط التالي خلال 48 ساعة:\n\n[{{link}}]({{link}})\n\nإذا لم تكن تتوقع هذه الدعوة، يمكنك تجاهل هذه الرسالة.'
 WHERE `key` = 'user_invite' AND body_ar COLLATE utf8mb4_bin = 'مرحبًا {{name}}،\n\nدعاك {{inviter}} للانضمام كعضو فريق في لوحة تحكم موقع البيت الأفريقي. لإنشاء كلمة مرورك وتفعيل حسابك، يرجى الضغط على الرابط التالي خلال 48 ساعة:\n\n[{{link}}]({{link}})\n\nإذا لم تكن تتوقع هذه الدعوة، يمكنك تجاهل هذه الرسالة.';
UPDATE mail_templates
   SET body_en = 'Hello {{name}},\n\n{{inviter}} has invited you to join the Association for Da\'wah and Education in African Languages dashboard as a team member. To set your password and activate your account, please follow this link within 48 hours:\n\n[{{link}}]({{link}})\n\nIf you weren\'t expecting this invitation, you can safely ignore this message.'
 WHERE `key` = 'user_invite' AND body_en COLLATE utf8mb4_bin = 'Hello {{name}},\n\n{{inviter}} has invited you to join the Home African dashboard as a team member. To set your password and activate your account, please follow this link within 48 hours:\n\n[{{link}}]({{link}})\n\nIf you weren\'t expecting this invitation, you can safely ignore this message.';

-- donation_receipt already spells out "da'wah and education in African
-- languages" in the same sentence, so it says «الجمعية» / "the Association"
-- rather than repeating the full name.
UPDATE mail_templates
   SET body_ar = 'مرحبًا {{name}}،\n\nشكرًا لتبرعك الكريم بمبلغ {{amount}} ريال سعودي لـ{{target}}. نقدّر دعمك لرسالة الجمعية في الدعوة والتعليم باللغات الأفريقية.\n\n**رقم الإيصال:** {{receiptNo}}\n**التاريخ:** {{date}}\n\nبارك الله فيك.'
 WHERE `key` = 'donation_receipt' AND body_ar COLLATE utf8mb4_bin = 'مرحبًا {{name}}،\n\nشكرًا لتبرعك الكريم بمبلغ {{amount}} ريال سعودي لـ{{target}}. نقدّر دعمك لرسالة البيت الأفريقي في الدعوة والتعليم باللغات الأفريقية.\n\n**رقم الإيصال:** {{receiptNo}}\n**التاريخ:** {{date}}\n\nبارك الله فيك.';
UPDATE mail_templates
   SET body_en = 'Hello {{name}},\n\nThank you for your generous donation of {{amount}} SAR to {{target}}. We appreciate your support of the Association\'s mission in da\'wah and education in African languages.\n\n**Receipt number:** {{receiptNo}}\n**Date:** {{date}}\n\nMay God bless you.'
 WHERE `key` = 'donation_receipt' AND body_en COLLATE utf8mb4_bin = 'Hello {{name}},\n\nThank you for your generous donation of {{amount}} SAR to {{target}}. We appreciate your support of Home African\'s mission in da\'wah and education in African languages.\n\n**Receipt number:** {{receiptNo}}\n**Date:** {{date}}\n\nMay God bless you.';

UPDATE site_settings
   SET gate_title_ar = 'مرحباً بك في جمعية الدعوة والتعليم باللغات الأفريقية، مكتبتك الإلكترونية الشاملة'
 WHERE id = 1 AND gate_title_ar COLLATE utf8mb4_bin = 'مرحباً بك في البيت الأفريقي، مكتبتك الإلكترونية الشاملة';
UPDATE site_settings
   SET gate_title_en = 'Welcome to the Association for Da\'wah and Education in African Languages, your comprehensive electronic library'
 WHERE id = 1 AND gate_title_en COLLATE utf8mb4_bin = 'Welcome to the African House, your comprehensive electronic library';

-- ---------------------------------------------------------------------
-- Bookkeeping
-- ---------------------------------------------------------------------
INSERT IGNORE INTO schema_migrations (version) VALUES ('008_site_name.sql');
