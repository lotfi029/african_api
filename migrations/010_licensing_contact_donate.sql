-- 010_licensing_contact_donate.sql — the licensing, contact and donate pages
-- (doc 45 §E1), ported in behaviour from ta3lom.sa.
--
-- 1. licences: the association's licences, each with its document (a PDF or
--    image in media_assets). At most one row is primary; that rule is kept by
--    the API inside a transaction (MariaDB has no partial unique index), and
--    the primary's number and issuer are written through to
--    site_settings.licence_no / authority_ar / authority_en, which the footer,
--    the contact page and /home keep reading.
-- 2. contact_messages.message_type: enquiry / complaint / suggestion.
-- 3. site_settings: the contact page's map point (numbers and a label only —
--    never an embed URL or HTML) and the donate page's "how to donate" note
--    (Markdown, rendered and sanitised on read like every other body).
-- 4. contact_notify's subject gains a [type] prefix so complaints stand out —
--    only where the subject is still the seeded text.
--
-- Runs on MySQL 8 and MariaDB 10.11+. Production gets it through
-- scripts/darafrica-production-010.sql (phpMyAdmin), not migrate.mjs.

CREATE TABLE licences (
  id            BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  title_ar      VARCHAR(191) NOT NULL,
  title_en      VARCHAR(191) NULL,
  number        VARCHAR(60)  NOT NULL,
  issuer_ar     VARCHAR(191) NULL,
  issuer_en     VARCHAR(191) NULL,
  issued_on     DATE         NULL,
  expires_on    DATE         NULL,
  asset_id      BIGINT UNSIGNED NULL,
  is_primary    TINYINT(1)   NOT NULL DEFAULT 0,
  is_published  TINYINT(1)   NOT NULL DEFAULT 0,
  sort_order    INT          NOT NULL DEFAULT 0,
  created_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at    DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_licences_public (is_published, sort_order),
  KEY ix_licences_asset (asset_id),
  CONSTRAINT fk_licences_asset FOREIGN KEY (asset_id) REFERENCES media_assets (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- The licence number the site already shows becomes the first, primary
-- licence — unpublished, because it has no document yet; an admin attaches
-- the document and publishes it. NOT EXISTS: a retried import must never
-- create a second primary.
INSERT INTO licences (title_ar, title_en, number, issuer_ar, issuer_en, is_primary, is_published)
SELECT 'ترخيص الجمعية', 'Association licence', licence_no, authority_ar, authority_en, 1, 0
  FROM site_settings
 WHERE id = 1 AND licence_no IS NOT NULL AND licence_no <> ''
   AND NOT EXISTS (SELECT 1 FROM licences);

ALTER TABLE contact_messages
  ADD COLUMN message_type ENUM('enquiry','complaint','suggestion') NOT NULL DEFAULT 'enquiry' AFTER phone;

-- licence_no was VARCHAR(40); a licence number is up to 60 and is written
-- through to it.
ALTER TABLE site_settings
  MODIFY COLUMN licence_no VARCHAR(60) NULL,
  ADD COLUMN map_lat        DECIMAL(9,6)     NULL AFTER gate_lede_en,
  ADD COLUMN map_lng        DECIMAL(9,6)     NULL AFTER map_lat,
  ADD COLUMN map_zoom       TINYINT UNSIGNED NULL AFTER map_lng,
  ADD COLUMN map_label_ar   VARCHAR(120)     NULL AFTER map_zoom,
  ADD COLUMN map_label_en   VARCHAR(120)     NULL AFTER map_label_ar,
  ADD COLUMN map_provider   ENUM('osm','google') NULL AFTER map_label_en,
  ADD COLUMN donate_note_ar TEXT             NULL AFTER map_provider,
  ADD COLUMN donate_note_en TEXT             NULL AFTER donate_note_ar;

UPDATE mail_templates
   SET subject_ar = '[{{messageType}}] رسالة تواصل جديدة من {{name}}'
 WHERE `key` = 'contact_notify' AND subject_ar COLLATE utf8mb4_bin = 'رسالة تواصل جديدة من {{name}}';
UPDATE mail_templates
   SET subject_en = '[{{messageType}}] New contact message from {{name}}'
 WHERE `key` = 'contact_notify' AND subject_en COLLATE utf8mb4_bin = 'New contact message from {{name}}';
-- The allow-list is owned by the code (001_schema.sql), not the admin: the
-- variable is always passed now, so it is allowed in every template text.
UPDATE mail_templates
   SET variables = JSON_ARRAY_APPEND(variables, '$', 'messageType')
 WHERE `key` = 'contact_notify' AND NOT JSON_CONTAINS(variables, '"messageType"');
