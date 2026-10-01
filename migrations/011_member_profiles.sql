-- 011_member_profiles.sql — member profiles (doc 49 §3).
--
-- A governance member gets a profile page (GET /governance/members/:id):
--   1. brief_ar/en   — one paragraph, shown on the member's card (max 600);
--   2. body_ar/en    — Markdown, rendered on the profile page;
--   3. phone, email  — public contact details the admin chose to publish.
-- role_ar/en stays the job title (المسمى الوظيفي); no job-title catalogue.
-- Every column is NULL-able and additive: the API running before this keeps
-- working with them present.
--
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-011.sql (phpMyAdmin), not migrate.mjs.
ALTER TABLE body_members
  ADD COLUMN brief_ar VARCHAR(600) NULL AFTER role_en,
  ADD COLUMN brief_en VARCHAR(600) NULL AFTER brief_ar,
  ADD COLUMN body_ar  MEDIUMTEXT   NULL AFTER brief_en,
  ADD COLUMN body_en  MEDIUMTEXT   NULL AFTER body_ar,
  ADD COLUMN phone    VARCHAR(30)  NULL AFTER body_en,
  ADD COLUMN email    VARCHAR(190) NULL AFTER phone;
