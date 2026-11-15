-- =====================================================================
-- darafrica-production-fresh.sql
--
-- RESETS THE DATABASE: drops and recreates every application table at the
-- current schema (migrations 001-018), with configuration seed rows only and
-- no content. Owner decision, 9 Oct 2026 - production data is not kept.
-- Import through Hostinger's phpMyAdmin (database selected, Import tab).
--
-- KEPT AS SEED (what the site needs to run):
--   languages, doc_categories (the 8 document pages), governance_bodies
--   (board / assembly - no intro, no cover), site_settings (title, tagline,
--   placement defaults - edit them in the dashboard), mail_settings,
--   mail_templates, redirects (old-site URLs), schema_migrations (001-022,
--   no dev fixtures), typeorm_metadata.
-- EMPTY: every content table - posts, library, documents, members,
--   meetings, partners, licences, products (work fields), library documents, donations, about items, stats,
--   channels, beneficiary posts, org-chart positions, media, messages, logs -
--   and users/sessions.
--
-- THE ADMIN is not in this file (no password hash in SQL). On the next app
-- start, src/auth/bootstrap.service.ts creates BOOTSTRAP_ADMIN_EMAIL with
-- BOOTSTRAP_ADMIN_PASSWORD - both already set in hPanel's environment.
--
-- STEPS
--   1. Optional: export the database first (Export -> Quick -> SQL).
--   2. Import this file.
--   3. hPanel -> Node.js -> restart the app (creates the admin, clears the
--      API's in-memory cache). Then purge the site cache.
--   4. Optional: empty the files folder (STORAGE_ROOT, e.g.
--      domains/api.africadawah.org/storage/assets/) in File Manager - no row
--      points at those files any more.
--   5. Check: https://api.africadawah.org/health/ready -> 200, schema "up";
--      sign in to the dashboard with the bootstrap admin.
--
-- VERIFY (after step 2):
--   SELECT COUNT(*) FROM schema_migrations;   -- 21
--   SELECT COUNT(*) FROM users;               -- 0 (1 after step 3)
--   SELECT COUNT(*) FROM posts;               -- 0
--
-- Tables that exist in the database but are not part of this schema (none
-- expected) are left alone. Re-importing this file gives the same result.
--
-- GENERATED, do not hand-edit: migrations 001-015 applied with production
-- rules (no migrations/dev/) to an empty MariaDB 11.8, then mariadb-dump
-- (schema, plus data for the seed tables above). A new migration needs its
-- own phpMyAdmin bundle or a regenerated copy of this file
-- (DEPLOYMENT-HOSTINGER.md, "Fresh install / reset").
-- =====================================================================

SET NAMES utf8mb4;


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*M!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */;
DROP TABLE IF EXISTS `about_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `about_items` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `kind` enum('goal','mission','value','feature','vision') NOT NULL,
  `icon` varchar(40) DEFAULT NULL,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `body_ar` text DEFAULT NULL,
  `body_en` text DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_about_kind` (`kind`,`is_published`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `audit_log`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `audit_log` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `actor_id` bigint(20) unsigned DEFAULT NULL,
  `action` enum('create','update','delete','publish','unpublish','login','login_failed','upload') NOT NULL,
  `entity_type` varchar(64) NOT NULL,
  `entity_id` bigint(20) unsigned DEFAULT NULL,
  `entity_label` varchar(255) DEFAULT NULL,
  `diff` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`diff`)),
  `ip_hash` char(64) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_audit_recent` (`created_at` DESC),
  KEY `ix_audit_entity` (`entity_type`,`entity_id`,`created_at` DESC),
  KEY `fk_audit_user` (`actor_id`),
  CONSTRAINT `fk_audit_user` FOREIGN KEY (`actor_id`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `auth_tokens`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `auth_tokens` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `purpose` enum('invite','reset') NOT NULL,
  `token_hash` char(64) NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `used_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_authtok_hash` (`token_hash`),
  KEY `ix_authtok_user` (`user_id`,`purpose`,`used_at`),
  CONSTRAINT `fk_authtok_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `beneficiary_post_attachments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `beneficiary_post_attachments` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `post_id` bigint(20) unsigned NOT NULL,
  `asset_id` bigint(20) unsigned NOT NULL,
  `caption_ar` varchar(255) DEFAULT NULL,
  `caption_en` varchar(255) DEFAULT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_benef_att` (`post_id`,`asset_id`),
  KEY `ix_benef_att_order` (`post_id`,`sort_order`),
  KEY `fk_benef_att_asset` (`asset_id`),
  CONSTRAINT `fk_benef_att_asset` FOREIGN KEY (`asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_benef_att_post` FOREIGN KEY (`post_id`) REFERENCES `beneficiary_posts` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `beneficiary_posts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `beneficiary_posts` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slug` varchar(191) NOT NULL,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `excerpt_ar` text DEFAULT NULL,
  `excerpt_en` text DEFAULT NULL,
  `body_ar` mediumtext DEFAULT NULL,
  `body_en` mediumtext DEFAULT NULL,
  `person_name_ar` varchar(191) NOT NULL,
  `person_name_en` varchar(191) DEFAULT NULL,
  `person_role_ar` varchar(191) DEFAULT NULL,
  `person_role_en` varchar(191) DEFAULT NULL,
  `country_ar` varchar(191) DEFAULT NULL,
  `country_en` varchar(191) DEFAULT NULL,
  `programme_ar` varchar(191) DEFAULT NULL,
  `programme_en` varchar(191) DEFAULT NULL,
  `rating` tinyint(3) unsigned DEFAULT NULL,
  `language_code` varchar(5) DEFAULT NULL,
  `cover_asset_id` bigint(20) unsigned DEFAULT NULL,
  `published_on` date NOT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `is_featured` tinyint(1) NOT NULL DEFAULT 0,
  `created_by` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_benef_slug` (`slug`),
  KEY `ix_benef_feed` (`is_published`,`published_on`,`id`),
  KEY `ix_benef_featured` (`is_published`,`is_featured`,`published_on`,`id`),
  KEY `ix_benef_lang` (`language_code`,`is_published`),
  KEY `fk_benef_cover` (`cover_asset_id`),
  KEY `fk_benef_author` (`created_by`),
  CONSTRAINT `fk_benef_author` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_benef_cover` FOREIGN KEY (`cover_asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_benef_lang` FOREIGN KEY (`language_code`) REFERENCES `languages` (`code`) ON UPDATE CASCADE,
  CONSTRAINT `ck_benef_rating` CHECK (`rating` is null or `rating` between 1 and 5)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `body_members`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `body_members` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `body_id` bigint(20) unsigned NOT NULL,
  `org_position_id` bigint(20) unsigned DEFAULT NULL,
  `name_ar` varchar(191) NOT NULL,
  `name_en` varchar(191) DEFAULT NULL,
  `role_ar` varchar(120) NOT NULL,
  `role_en` varchar(120) DEFAULT NULL,
  `brief_ar` varchar(600) DEFAULT NULL,
  `brief_en` varchar(600) DEFAULT NULL,
  `body_ar` mediumtext DEFAULT NULL,
  `body_en` mediumtext DEFAULT NULL,
  `phone` varchar(30) DEFAULT NULL,
  `email` varchar(190) DEFAULT NULL,
  `photo_asset_id` bigint(20) unsigned DEFAULT NULL,
  `term_from_year` char(4) DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_members_body` (`body_id`,`is_published`,`sort_order`),
  KEY `fk_members_photo` (`photo_asset_id`),
  KEY `ix_members_org_position` (`org_position_id`),
  CONSTRAINT `fk_members_body` FOREIGN KEY (`body_id`) REFERENCES `governance_bodies` (`id`) ON DELETE CASCADE,
  CONSTRAINT `fk_members_org_position` FOREIGN KEY (`org_position_id`) REFERENCES `org_positions` (`id`),
  CONSTRAINT `fk_members_photo` FOREIGN KEY (`photo_asset_id`) REFERENCES `media_assets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `channels`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `channels` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `type` enum('phone','whatsapp','email','address','hours','social') NOT NULL,
  `icon` varchar(32) DEFAULT NULL,
  `label_ar` varchar(120) NOT NULL,
  `label_en` varchar(120) DEFAULT NULL,
  `value` varchar(255) DEFAULT NULL,
  `url` varchar(255) DEFAULT NULL,
  `icon_asset_id` bigint(20) unsigned DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_channels_order` (`type`,`is_published`,`sort_order`),
  KEY `fk_channels_icon` (`icon_asset_id`),
  CONSTRAINT `fk_channels_icon` FOREIGN KEY (`icon_asset_id`) REFERENCES `media_assets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `contact_messages`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `contact_messages` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `full_name` varchar(191) NOT NULL,
  `email` varchar(191) NOT NULL,
  `phone` varchar(40) DEFAULT NULL,
  `message_type` enum('enquiry','complaint','suggestion') NOT NULL DEFAULT 'enquiry',
  `message` text NOT NULL,
  `status` enum('new','handled','spam') NOT NULL DEFAULT 'new',
  `handled_by` bigint(20) unsigned DEFAULT NULL,
  `handled_at` datetime(3) DEFAULT NULL,
  `ip_hash` char(64) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_msgs_inbox` (`status`,`created_at` DESC),
  KEY `fk_msgs_user` (`handled_by`),
  CONSTRAINT `fk_msgs_user` FOREIGN KEY (`handled_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `doc_categories`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `doc_categories` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slug` varchar(64) NOT NULL,
  `name_ar` varchar(191) NOT NULL,
  `name_en` varchar(191) DEFAULT NULL,
  `layout` enum('by_year','by_order') NOT NULL DEFAULT 'by_order',
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_doccat_slug` (`slug`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `documents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `documents` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `category_id` bigint(20) unsigned NOT NULL,
  `title_ar` varchar(255) NOT NULL,
  `title_en` varchar(255) DEFAULT NULL,
  `year` char(4) DEFAULT NULL,
  `version` varchar(20) DEFAULT NULL,
  `effective_on` date DEFAULT NULL,
  `asset_id` bigint(20) unsigned DEFAULT NULL,
  `download_count` int(10) unsigned NOT NULL DEFAULT 0,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_docs_register` (`category_id`,`is_published`,`sort_order`),
  KEY `ix_docs_year` (`category_id`,`year` DESC),
  KEY `fk_docs_asset` (`asset_id`),
  CONSTRAINT `fk_docs_asset` FOREIGN KEY (`asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_docs_cat` FOREIGN KEY (`category_id`) REFERENCES `doc_categories` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `donations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `donations` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `product_id` bigint(20) unsigned DEFAULT NULL,
  `amount_sar` decimal(12,2) NOT NULL,
  `kind` enum('one_off','monthly','endowment','zakat') NOT NULL DEFAULT 'one_off',
  `status` enum('pending','paid','failed','refunded') NOT NULL DEFAULT 'pending',
  `provider` varchar(40) NOT NULL,
  `provider_ref` varchar(120) DEFAULT NULL,
  `receipt_no` varchar(40) DEFAULT NULL,
  `donor_name` varchar(191) DEFAULT NULL,
  `donor_email` varchar(191) DEFAULT NULL,
  `paid_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_donation_ref` (`provider`,`provider_ref`),
  UNIQUE KEY `uq_receipt` (`receipt_no`),
  KEY `ix_donations_list` (`status`,`created_at` DESC),
  KEY `fk_donations_product` (`product_id`),
  CONSTRAINT `fk_donations_product` FOREIGN KEY (`product_id`) REFERENCES `products` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `governance_bodies`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `governance_bodies` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slug` varchar(64) NOT NULL,
  `name_ar` varchar(191) NOT NULL,
  `name_en` varchar(191) DEFAULT NULL,
  `description_ar` text DEFAULT NULL,
  `description_en` text DEFAULT NULL,
  `intro_ar` mediumtext DEFAULT NULL,
  `intro_en` mediumtext DEFAULT NULL,
  `cover_asset_id` bigint(20) unsigned DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_body_slug` (`slug`),
  KEY `fk_bodies_cover` (`cover_asset_id`),
  CONSTRAINT `fk_bodies_cover` FOREIGN KEY (`cover_asset_id`) REFERENCES `media_assets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `languages`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `languages` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `code` varchar(5) NOT NULL,
  `name_ar` varchar(120) NOT NULL,
  `name_en` varchar(120) DEFAULT NULL,
  `native_name` varchar(120) NOT NULL,
  `direction` enum('ltr','rtl') NOT NULL DEFAULT 'ltr',
  `url` varchar(255) DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_lang_code` (`code`),
  KEY `ix_lang_order` (`is_published`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `library_documents`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `library_documents` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `type` enum('book','file') NOT NULL,
  `slug` varchar(191) NOT NULL,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `description_ar` text DEFAULT NULL,
  `description_en` text DEFAULT NULL,
  `author_ar` varchar(191) DEFAULT NULL,
  `author_en` varchar(191) DEFAULT NULL,
  `language_code` varchar(5) DEFAULT NULL,
  `cover_asset_id` bigint(20) unsigned DEFAULT NULL,
  `file_asset_id` bigint(20) unsigned DEFAULT NULL,
  `external_url` varchar(2048) DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_library_documents_slug` (`slug`),
  KEY `ix_library_documents_page` (`type`,`is_published`,`sort_order`),
  KEY `fk_library_documents_lang` (`language_code`),
  KEY `fk_library_documents_cover` (`cover_asset_id`),
  KEY `fk_library_documents_file` (`file_asset_id`),
  CONSTRAINT `fk_library_documents_cover` FOREIGN KEY (`cover_asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_library_documents_file` FOREIGN KEY (`file_asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_library_documents_lang` FOREIGN KEY (`language_code`) REFERENCES `languages` (`code`) ON UPDATE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `library_items`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `library_items` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `type` enum('audio','video','podcast','image') NOT NULL,
  `slug` varchar(191) NOT NULL,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `native_title` varchar(191) DEFAULT NULL,
  `description_ar` text DEFAULT NULL,
  `description_en` text DEFAULT NULL,
  `language_code` varchar(5) NOT NULL,
  `presenter_ar` varchar(191) DEFAULT NULL,
  `presenter_en` varchar(191) DEFAULT NULL,
  `series_ar` varchar(191) DEFAULT NULL,
  `series_en` varchar(191) DEFAULT NULL,
  `episode_no` smallint(5) unsigned DEFAULT NULL,
  `duration_seconds` int(10) unsigned DEFAULT NULL,
  `published_on` date DEFAULT NULL,
  `cover_asset_id` bigint(20) unsigned DEFAULT NULL,
  `source_type` enum('youtube','soundcloud','spotify','upload','link') NOT NULL DEFAULT 'link',
  `source_url` varchar(500) DEFAULT NULL,
  `provider_ref` varchar(191) DEFAULT NULL,
  `embed_url` varchar(500) DEFAULT NULL,
  `provider_title` varchar(255) DEFAULT NULL,
  `file_asset_id` bigint(20) unsigned DEFAULT NULL,
  `is_available` tinyint(1) NOT NULL DEFAULT 1,
  `checked_at` datetime(3) DEFAULT NULL,
  `search_text` text DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_by` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_library_slug` (`slug`),
  KEY `ix_library_page` (`type`,`is_published`,`sort_order`),
  KEY `ix_library_lang` (`type`,`language_code`,`is_published`),
  KEY `ix_library_recent` (`is_published`,`published_on` DESC),
  KEY `ix_library_source` (`source_type`,`provider_ref`),
  KEY `ix_library_broken` (`is_available`,`checked_at`),
  KEY `fk_library_lang` (`language_code`),
  KEY `fk_library_cover` (`cover_asset_id`),
  KEY `fk_library_file` (`file_asset_id`),
  KEY `fk_library_user` (`created_by`),
  FULLTEXT KEY `ft_library_search` (`search_text`),
  CONSTRAINT `fk_library_cover` FOREIGN KEY (`cover_asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_library_file` FOREIGN KEY (`file_asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_library_lang` FOREIGN KEY (`language_code`) REFERENCES `languages` (`code`) ON UPDATE CASCADE,
  CONSTRAINT `fk_library_user` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `licences`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `licences` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `number` varchar(60) NOT NULL,
  `issuer_ar` varchar(191) DEFAULT NULL,
  `issuer_en` varchar(191) DEFAULT NULL,
  `issued_on` date DEFAULT NULL,
  `expires_on` date DEFAULT NULL,
  `asset_id` bigint(20) unsigned DEFAULT NULL,
  `is_primary` tinyint(1) NOT NULL DEFAULT 0,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_licences_public` (`is_published`,`sort_order`),
  KEY `ix_licences_asset` (`asset_id`),
  CONSTRAINT `fk_licences_asset` FOREIGN KEY (`asset_id`) REFERENCES `media_assets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mail_log`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `mail_log` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `template_key` varchar(64) NOT NULL,
  `locale` enum('ar','en') NOT NULL DEFAULT 'ar',
  `to_email` varchar(191) NOT NULL,
  `subject` varchar(255) NOT NULL,
  `status` enum('queued','sent','failed','skipped') NOT NULL DEFAULT 'queued',
  `attempts` tinyint(3) unsigned NOT NULL DEFAULT 0,
  `error` varchar(1000) DEFAULT NULL,
  `payload` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin DEFAULT NULL CHECK (json_valid(`payload`)),
  `entity_type` varchar(64) DEFAULT NULL,
  `entity_id` bigint(20) unsigned DEFAULT NULL,
  `next_retry_at` datetime(3) DEFAULT NULL,
  `sent_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_mail_recent` (`status`,`created_at` DESC),
  KEY `ix_mail_retry` (`status`,`next_retry_at`),
  KEY `ix_mail_entity` (`entity_type`,`entity_id`),
  KEY `ix_mail_template` (`template_key`,`created_at` DESC)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mail_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `mail_settings` (
  `id` bigint(20) unsigned NOT NULL DEFAULT 1,
  `is_enabled` tinyint(1) NOT NULL DEFAULT 0,
  `driver` enum('smtp','log') NOT NULL DEFAULT 'log',
  `host` varchar(191) DEFAULT NULL,
  `port` smallint(5) unsigned DEFAULT NULL,
  `encryption` enum('none','tls','starttls') NOT NULL DEFAULT 'starttls',
  `username` varchar(191) DEFAULT NULL,
  `password_encrypted` varbinary(512) DEFAULT NULL,
  `from_name_ar` varchar(120) DEFAULT NULL,
  `from_name_en` varchar(120) DEFAULT NULL,
  `from_email` varchar(191) DEFAULT NULL,
  `reply_to` varchar(191) DEFAULT NULL,
  `notify_email` varchar(191) DEFAULT NULL,
  `last_test_at` datetime(3) DEFAULT NULL,
  `last_test_ok` tinyint(1) DEFAULT NULL,
  `last_test_error` varchar(500) DEFAULT NULL,
  `updated_by` bigint(20) unsigned DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `fk_mail_user` (`updated_by`),
  CONSTRAINT `fk_mail_user` FOREIGN KEY (`updated_by`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `ck_mail_single` CHECK (`id` = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `mail_templates`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `mail_templates` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `key` varchar(64) NOT NULL,
  `name_ar` varchar(191) NOT NULL,
  `name_en` varchar(191) DEFAULT NULL,
  `subject_ar` varchar(255) NOT NULL,
  `subject_en` varchar(255) DEFAULT NULL,
  `body_ar` mediumtext NOT NULL,
  `body_en` mediumtext DEFAULT NULL,
  `variables` longtext CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL CHECK (json_valid(`variables`)),
  `is_enabled` tinyint(1) NOT NULL DEFAULT 1,
  `updated_by` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_tpl_key` (`key`),
  KEY `fk_tpl_user` (`updated_by`),
  CONSTRAINT `fk_tpl_user` FOREIGN KEY (`updated_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `media_assets`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `media_assets` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `public_id` char(36) NOT NULL,
  `kind` enum('image','pdf') NOT NULL,
  `mime_type` varchar(100) NOT NULL,
  `size_bytes` int(10) unsigned NOT NULL,
  `original_name` varchar(255) NOT NULL,
  `storage_key` varchar(255) NOT NULL,
  `checksum_sha256` char(64) NOT NULL,
  `width_px` smallint(5) unsigned DEFAULT NULL,
  `height_px` smallint(5) unsigned DEFAULT NULL,
  `preview_ready` tinyint(1) NOT NULL DEFAULT 0,
  `alt_ar` varchar(255) DEFAULT NULL,
  `alt_en` varchar(255) DEFAULT NULL,
  `uploaded_by` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_assets_public` (`public_id`),
  UNIQUE KEY `uq_assets_checksum` (`checksum_sha256`),
  KEY `ix_assets_kind` (`kind`,`created_at`),
  KEY `ix_assets_recent` (`created_at`),
  KEY `fk_assets_user` (`uploaded_by`),
  CONSTRAINT `fk_assets_user` FOREIGN KEY (`uploaded_by`) REFERENCES `users` (`id`) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `media_variants`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `media_variants` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `asset_id` bigint(20) unsigned NOT NULL,
  `label` enum('thumb','card','full') NOT NULL,
  `storage_key` varchar(255) NOT NULL,
  `width_px` smallint(5) unsigned NOT NULL,
  `size_bytes` int(10) unsigned NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_variant` (`asset_id`,`label`),
  CONSTRAINT `fk_variant_asset` FOREIGN KEY (`asset_id`) REFERENCES `media_assets` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `meeting_attachments`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `meeting_attachments` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `meeting_id` bigint(20) unsigned NOT NULL,
  `asset_id` bigint(20) unsigned NOT NULL,
  `caption_ar` varchar(255) DEFAULT NULL,
  `caption_en` varchar(255) DEFAULT NULL,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_meeting_asset` (`meeting_id`,`asset_id`),
  KEY `fk_att_asset` (`asset_id`),
  CONSTRAINT `fk_att_asset` FOREIGN KEY (`asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `fk_att_meeting` FOREIGN KEY (`meeting_id`) REFERENCES `meetings` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `meetings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `meetings` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `body_id` bigint(20) unsigned NOT NULL,
  `meeting_no` smallint(5) unsigned NOT NULL,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `held_on` date NOT NULL,
  `venue_ar` varchar(191) DEFAULT NULL,
  `venue_en` varchar(191) DEFAULT NULL,
  `attendees_count` smallint(5) unsigned NOT NULL DEFAULT 0,
  `total_members` smallint(5) unsigned NOT NULL DEFAULT 0,
  `summary_ar` text DEFAULT NULL,
  `summary_en` text DEFAULT NULL,
  `resolutions_ar` mediumtext DEFAULT NULL,
  `resolutions_en` mediumtext DEFAULT NULL,
  `minutes_asset_id` bigint(20) unsigned DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `meeting_year` char(4) GENERATED ALWAYS AS (cast(year(`held_on`) as char(4) charset utf8mb4)) STORED,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_meeting_no` (`body_id`,`meeting_year`,`meeting_no`),
  KEY `ix_meetings_list` (`body_id`,`is_published`,`held_on` DESC),
  KEY `fk_meetings_minutes` (`minutes_asset_id`),
  CONSTRAINT `fk_meetings_body` FOREIGN KEY (`body_id`) REFERENCES `governance_bodies` (`id`),
  CONSTRAINT `fk_meetings_minutes` FOREIGN KEY (`minutes_asset_id`) REFERENCES `media_assets` (`id`),
  CONSTRAINT `ck_meeting_quorum` CHECK (`attendees_count` <= `total_members` or `total_members` = 0)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `org_positions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `org_positions` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `name_ar` varchar(190) NOT NULL,
  `name_en` varchar(190) DEFAULT NULL,
  `parent_id` bigint(20) unsigned DEFAULT NULL,
  `tone` enum('auto','neutral','sky','green','brand') NOT NULL DEFAULT 'auto',
  `show_holders` tinyint(1) NOT NULL DEFAULT 1,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_org_positions_tree` (`parent_id`,`sort_order`),
  CONSTRAINT `fk_org_positions_parent` FOREIGN KEY (`parent_id`) REFERENCES `org_positions` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `partners`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `partners` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slug` varchar(191) NOT NULL,
  `name_ar` varchar(191) NOT NULL,
  `name_en` varchar(191) DEFAULT NULL,
  `brief_ar` varchar(600) DEFAULT NULL,
  `brief_en` varchar(600) DEFAULT NULL,
  `body_ar` mediumtext DEFAULT NULL,
  `body_en` mediumtext DEFAULT NULL,
  `logo_asset_id` bigint(20) unsigned DEFAULT NULL,
  `url` varchar(255) DEFAULT NULL,
  `show_on_home` tinyint(1) NOT NULL DEFAULT 1,
  `show_on_page` tinyint(1) NOT NULL DEFAULT 1,
  `home_sort_order` int(11) NOT NULL DEFAULT 0,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_partners_slug` (`slug`),
  KEY `ix_partners_order` (`is_published`,`sort_order`),
  KEY `fk_partners_logo` (`logo_asset_id`),
  KEY `ix_partners_home` (`is_published`,`show_on_home`,`home_sort_order`),
  CONSTRAINT `fk_partners_logo` FOREIGN KEY (`logo_asset_id`) REFERENCES `media_assets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `posts`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `posts` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slug` varchar(191) NOT NULL,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `excerpt_ar` text DEFAULT NULL,
  `excerpt_en` text DEFAULT NULL,
  `body_ar` mediumtext DEFAULT NULL,
  `body_en` mediumtext DEFAULT NULL,
  `cover_asset_id` bigint(20) unsigned DEFAULT NULL,
  `published_on` date NOT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `created_by` bigint(20) unsigned DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_posts_slug` (`slug`),
  KEY `ix_posts_feed` (`is_published`,`published_on` DESC),
  KEY `fk_posts_cover` (`cover_asset_id`),
  KEY `fk_posts_author` (`created_by`),
  CONSTRAINT `fk_posts_author` FOREIGN KEY (`created_by`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `fk_posts_cover` FOREIGN KEY (`cover_asset_id`) REFERENCES `media_assets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `products`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `products` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `slug` varchar(191) NOT NULL,
  `title_ar` varchar(191) NOT NULL,
  `title_en` varchar(191) DEFAULT NULL,
  `summary_ar` text DEFAULT NULL,
  `summary_en` text DEFAULT NULL,
  `price_sar` decimal(12,2) DEFAULT NULL,
  `link_url` varchar(2048) DEFAULT NULL,
  `image_asset_id` bigint(20) unsigned DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 0,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_products_slug` (`slug`),
  KEY `ix_products_order` (`is_published`,`sort_order`),
  KEY `fk_products_image` (`image_asset_id`),
  CONSTRAINT `fk_products_image` FOREIGN KEY (`image_asset_id`) REFERENCES `media_assets` (`id`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `redirects`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `redirects` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `from_path` varchar(255) NOT NULL,
  `to_path` varchar(255) NOT NULL,
  `status_code` smallint(5) unsigned NOT NULL DEFAULT 301,
  `hits` int(10) unsigned NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_redirect_from` (`from_path`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `schema_migrations`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `schema_migrations` (
  `version` varchar(255) NOT NULL,
  `applied_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`version`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `sessions`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `sessions` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `user_id` bigint(20) unsigned NOT NULL,
  `token_hash` char(64) NOT NULL,
  `expires_at` datetime(3) NOT NULL,
  `last_seen_at` datetime(3) NOT NULL,
  `revoked_at` datetime(3) DEFAULT NULL,
  `user_agent` varchar(255) DEFAULT NULL,
  `ip_hash` char(64) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_session_hash` (`token_hash`),
  KEY `ix_session_user` (`user_id`,`revoked_at`,`expires_at`),
  CONSTRAINT `fk_session_user` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `site_settings`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `site_settings` (
  `id` bigint(20) unsigned NOT NULL DEFAULT 1,
  `licence_no` varchar(60) DEFAULT NULL,
  `authority_ar` varchar(191) DEFAULT NULL,
  `authority_en` varchar(191) DEFAULT NULL,
  `founded_year` char(4) DEFAULT NULL,
  `hero_title_ar` varchar(191) NOT NULL,
  `hero_title_en` varchar(191) DEFAULT NULL,
  `tagline_ar` text NOT NULL,
  `tagline_en` text DEFAULT NULL,
  `cta_label_ar` varchar(120) DEFAULT NULL,
  `cta_label_en` varchar(120) DEFAULT NULL,
  `cta_url_ar` varchar(500) DEFAULT NULL,
  `cta_url_en` varchar(500) DEFAULT NULL,
  `video_title_ar` varchar(120) DEFAULT NULL,
  `video_title_en` varchar(120) DEFAULT NULL,
  `intro_source_url` varchar(500) DEFAULT NULL,
  `intro_source_type` enum('youtube','soundcloud','spotify','upload','link') DEFAULT NULL,
  `intro_embed_url` varchar(500) DEFAULT NULL,
  `intro_cover_asset_id` bigint(20) unsigned DEFAULT NULL,
  `gate_title_ar` varchar(191) DEFAULT NULL,
  `gate_title_en` varchar(191) DEFAULT NULL,
  `gate_lede_ar` text DEFAULT NULL,
  `gate_lede_en` text DEFAULT NULL,
  `map_lat` decimal(9,6) DEFAULT NULL,
  `map_lng` decimal(9,6) DEFAULT NULL,
  `map_zoom` tinyint(3) unsigned DEFAULT NULL,
  `map_label_ar` varchar(120) DEFAULT NULL,
  `map_label_en` varchar(120) DEFAULT NULL,
  `map_provider` enum('osm','google') DEFAULT NULL,
  `donate_note_ar` text DEFAULT NULL,
  `donate_note_en` text DEFAULT NULL,
  `updated_by` bigint(20) unsigned DEFAULT NULL,
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  `partners_home_limit` tinyint(3) unsigned NOT NULL DEFAULT 8,
  `partners_home_style` enum('logos','cards','spotlight') NOT NULL DEFAULT 'cards',
  `partners_page_intro_ar` text DEFAULT NULL,
  `partners_page_intro_en` text DEFAULT NULL,
  PRIMARY KEY (`id`),
  KEY `fk_settings_user` (`updated_by`),
  KEY `fk_settings_intro_cover` (`intro_cover_asset_id`),
  CONSTRAINT `fk_settings_intro_cover` FOREIGN KEY (`intro_cover_asset_id`) REFERENCES `media_assets` (`id`) ON DELETE RESTRICT,
  CONSTRAINT `fk_settings_user` FOREIGN KEY (`updated_by`) REFERENCES `users` (`id`) ON DELETE SET NULL,
  CONSTRAINT `ck_settings_single` CHECK (`id` = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `stats`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `stats` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `value` bigint(20) NOT NULL,
  `label_ar` varchar(120) NOT NULL,
  `label_en` varchar(120) DEFAULT NULL,
  `sub_ar` varchar(191) DEFAULT NULL,
  `sub_en` varchar(191) DEFAULT NULL,
  `is_published` tinyint(1) NOT NULL DEFAULT 1,
  `sort_order` int(11) NOT NULL DEFAULT 0,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  KEY `ix_stats_order` (`is_published`,`sort_order`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `typeorm_metadata`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `typeorm_metadata` (
  `type` varchar(255) NOT NULL,
  `database` varchar(255) DEFAULT NULL,
  `schema` varchar(255) DEFAULT NULL,
  `table` varchar(255) DEFAULT NULL,
  `name` varchar(255) DEFAULT NULL,
  `value` text DEFAULT NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
DROP TABLE IF EXISTS `users`;
/*!40101 SET @saved_cs_client     = @@character_set_client */;
/*!40101 SET character_set_client = utf8mb4 */;
CREATE TABLE `users` (
  `id` bigint(20) unsigned NOT NULL AUTO_INCREMENT,
  `name` varchar(120) NOT NULL,
  `email` varchar(191) NOT NULL,
  `password_hash` varchar(255) NOT NULL,
  `role` enum('admin','editor') NOT NULL DEFAULT 'editor',
  `is_locked` tinyint(1) NOT NULL DEFAULT 0,
  `must_change_password` tinyint(1) NOT NULL DEFAULT 0,
  `failed_logins` smallint(5) unsigned NOT NULL DEFAULT 0,
  `last_login_at` datetime(3) DEFAULT NULL,
  `created_at` datetime(3) NOT NULL DEFAULT current_timestamp(3),
  `updated_at` datetime(3) NOT NULL DEFAULT current_timestamp(3) ON UPDATE current_timestamp(3),
  PRIMARY KEY (`id`),
  UNIQUE KEY `uq_users_email` (`email`)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
/*!40101 SET character_set_client = @saved_cs_client */;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40014 SET UNIQUE_CHECKS=@OLD_UNIQUE_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*M!100616 SET NOTE_VERBOSITY=@OLD_NOTE_VERBOSITY */;


-- ---------------------------------------------------------------------
-- Seed rows
-- ---------------------------------------------------------------------


/*!40101 SET @OLD_CHARACTER_SET_CLIENT=@@CHARACTER_SET_CLIENT */;
/*!40101 SET @OLD_CHARACTER_SET_RESULTS=@@CHARACTER_SET_RESULTS */;
/*!40101 SET @OLD_COLLATION_CONNECTION=@@COLLATION_CONNECTION */;
/*!40101 SET NAMES utf8mb4 */;
/*!40103 SET @OLD_TIME_ZONE=@@TIME_ZONE */;
/*!40103 SET TIME_ZONE='+00:00' */;
/*!40014 SET @OLD_UNIQUE_CHECKS=@@UNIQUE_CHECKS, UNIQUE_CHECKS=0 */;
/*!40014 SET @OLD_FOREIGN_KEY_CHECKS=@@FOREIGN_KEY_CHECKS, FOREIGN_KEY_CHECKS=0 */;
/*!40101 SET @OLD_SQL_MODE=@@SQL_MODE, SQL_MODE='NO_AUTO_VALUE_ON_ZERO' */;
/*M!100616 SET @OLD_NOTE_VERBOSITY=@@NOTE_VERBOSITY, NOTE_VERBOSITY=0 */;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (1,'ha','الهوسا','Hausa','Hausa','ltr',NULL,1,1,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (2,'am','الأمهرية','Amharic','አማርኛ','ltr',NULL,1,2,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (3,'ar','العربية','Arabic','العربية','rtl',NULL,1,3,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (4,'sw','السواحلية','Swahili','Kiswahili','ltr',NULL,1,4,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (5,'yo','اليوروبا','Yoruba','Yorùbá','ltr',NULL,1,5,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (6,'om','الأورومو','Oromo','Afaan Oromoo','ltr',NULL,1,6,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (7,'en','الإنجليزية','English','English','ltr',NULL,1,7,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (8,'fr','الفرنسية','French','Français','ltr',NULL,1,8,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
INSERT INTO `languages` (`id`, `code`, `name_ar`, `name_en`, `native_name`, `direction`, `url`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (9,'pt','البرتغالية','Portuguese','Português','ltr',NULL,1,9,'2026-10-09 21:53:47.810','2026-10-09 21:53:47.810');
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (1,'policies','السياسات','Policies','by_order',1,5);
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (2,'governance','حوكمة','Governance','by_order',1,8);
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (3,'plans','الخطة التشغيلية','Operating plan','by_year',1,1);
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (4,'reports','التقارير السنوية','Annual reports','by_year',1,4);
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (5,'financial-reports','التقارير المالية','Financial reports','by_year',1,3);
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (6,'strategic-plans','الخطة الاستراتيجية','Strategic plan','by_year',1,2);
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (7,'regulations','اللوائح','Regulations','by_order',1,6);
INSERT INTO `doc_categories` (`id`, `slug`, `name_ar`, `name_en`, `layout`, `is_published`, `sort_order`) VALUES (8,'committees','اللجان','Committees','by_order',1,7);
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `governance_bodies` (`id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `intro_ar`, `intro_en`, `cover_asset_id`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (1,'assembly','الجمعية العمومية','General assembly','أعلى سلطة في الجمعية؛ تعتمد القوائم المالية والتقارير وتنتخب مجلس الإدارة.','The highest authority; approves financial statements and reports and elects the board.',NULL,NULL,NULL,1,1,'2026-10-09 21:53:47.804','2026-10-09 21:53:47.804');
INSERT INTO `governance_bodies` (`id`, `slug`, `name_ar`, `name_en`, `description_ar`, `description_en`, `intro_ar`, `intro_en`, `cover_asset_id`, `is_published`, `sort_order`, `created_at`, `updated_at`) VALUES (2,'board','مجلس الإدارة','Board of directors','يتولى إدارة شؤون الجمعية وتنفيذ قرارات الجمعية العمومية والإشراف على الخطط والسياسات.','Manages the association, executes assembly resolutions, and oversees plans and policies.',NULL,NULL,NULL,1,2,'2026-10-09 21:53:47.804','2026-10-09 21:53:47.804');
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `site_settings` (`id`, `licence_no`, `authority_ar`, `authority_en`, `founded_year`, `hero_title_ar`, `hero_title_en`, `tagline_ar`, `tagline_en`, `cta_label_ar`, `cta_label_en`, `cta_url_ar`, `cta_url_en`, `video_title_ar`, `video_title_en`, `intro_source_url`, `intro_source_type`, `intro_embed_url`, `gate_title_ar`, `gate_title_en`, `gate_lede_ar`, `gate_lede_en`, `map_lat`, `map_lng`, `map_zoom`, `map_label_ar`, `map_label_en`, `map_provider`, `donate_note_ar`, `donate_note_en`, `updated_by`, `updated_at`, `partners_home_limit`, `partners_home_style`, `partners_page_intro_ar`, `partners_page_intro_en`) VALUES (1,NULL,NULL,NULL,NULL,'جمعية الدعوة والتعليم باللغات الأفريقية','Da\'wah and Education in African Languages','جمعية أهلية غير ربحية تعنى بالدعوة الإسلامية والتعليم والتواصل الثقافي مع المجتمعات الأفريقية','A non-profit association dedicated to Islamic da\'wah, education and cultural exchange with African communities','ابدأ رحلتك التعليمية','Start your learning journey','https://african.byenah.com/ar','https://african.byenah.com/en','تعرّف علينا','Get to know us',NULL,NULL,NULL,'مرحباً بك في جمعية الدعوة والتعليم باللغات الأفريقية، مكتبتك الإلكترونية الشاملة','Welcome to the Association for Da\'wah and Education in African Languages, your comprehensive electronic library','نقدم لك مكتبة متنوعة تحتوي على كتب صوتية ومرئية، وفتاوى شرعية، ودورات تعليمية مميزة لجميع أفراد المجتمع الأفريقي.','We offer you a diverse library containing audio and video books, religious fatwas, and distinguished educational courses for all members of the African community.',NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL,'2026-10-09 21:53:47.851',8,'cards',NULL,NULL);
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `mail_settings` (`id`, `is_enabled`, `driver`, `host`, `port`, `encryption`, `username`, `password_encrypted`, `from_name_ar`, `from_name_en`, `from_email`, `reply_to`, `notify_email`, `last_test_at`, `last_test_ok`, `last_test_error`, `updated_by`, `updated_at`) VALUES (1,0,'log',NULL,NULL,'starttls',NULL,NULL,'جمعية الدعوة والتعليم باللغات الأفريقية','Association for Da\'wah and Education in African Languages',NULL,NULL,'Info@homeafrican.com',NULL,NULL,NULL,NULL,'2026-10-09 21:53:47.850');
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `mail_templates` (`id`, `key`, `name_ar`, `name_en`, `subject_ar`, `subject_en`, `body_ar`, `body_en`, `variables`, `is_enabled`, `updated_by`, `created_at`, `updated_at`) VALUES (1,'contact_ack','تأكيد استلام رسالة التواصل','Contact acknowledgement','شكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية','Thank you for contacting the Association for Da\'wah and Education in African Languages','مرحبًا {{name}}،\n\nشكرًا لتواصلك مع جمعية الدعوة والتعليم باللغات الأفريقية. لقد استلمنا رسالتك وسيقوم أحد أعضاء فريقنا بالرد عليك في أقرب وقت ممكن.\n\nمع خالص التقدير،\nفريق جمعية الدعوة والتعليم باللغات الأفريقية','Hello {{name}},\n\nThank you for contacting the Association for Da\'wah and Education in African Languages. We have received your message, and a member of our team will get back to you as soon as possible.\n\nWith appreciation,\nThe Association for Da\'wah and Education in African Languages','[\"name\"]',1,NULL,'2026-10-09 21:53:47.815','2026-10-09 21:53:47.850');
INSERT INTO `mail_templates` (`id`, `key`, `name_ar`, `name_en`, `subject_ar`, `subject_en`, `body_ar`, `body_en`, `variables`, `is_enabled`, `updated_by`, `created_at`, `updated_at`) VALUES (2,'contact_notify','إشعار رسالة تواصل جديدة','Contact notification','[{{messageType}}] رسالة تواصل جديدة من {{name}}','[{{messageType}}] New contact message from {{name}}','وصلت رسالة تواصل جديدة عبر الموقع.\n\n**الاسم:** {{name}}\n**البريد الإلكتروني:** {{email}}\n**الهاتف:** {{phone}}\n\n**الرسالة:**\n{{message}}\n\nيمكنك عرض الرسالة في لوحة التحكم: [{{link}}]({{link}})','A new contact message has arrived through the website.\n\n**Name:** {{name}}\n**Email:** {{email}}\n**Phone:** {{phone}}\n\n**Message:**\n{{message}}\n\nView it in the dashboard: [{{link}}]({{link}})','[\"name\", \"email\", \"phone\", \"message\", \"link\", \"messageType\"]',1,NULL,'2026-10-09 21:53:47.815','2026-10-09 21:53:47.880');
INSERT INTO `mail_templates` (`id`, `key`, `name_ar`, `name_en`, `subject_ar`, `subject_en`, `body_ar`, `body_en`, `variables`, `is_enabled`, `updated_by`, `created_at`, `updated_at`) VALUES (3,'user_invite','دعوة مستخدم جديد','User invitation','دعوة للانضمام إلى لوحة تحكم جمعية الدعوة والتعليم باللغات الأفريقية','You\'re invited to the Association for Da\'wah and Education in African Languages dashboard','مرحبًا {{name}}،\n\nدعاك {{inviter}} للانضمام كعضو فريق في لوحة تحكم موقع جمعية الدعوة والتعليم باللغات الأفريقية. لإنشاء كلمة مرورك وتفعيل حسابك، يرجى الضغط على الرابط التالي خلال 48 ساعة:\n\n[{{link}}]({{link}})\n\nإذا لم تكن تتوقع هذه الدعوة، يمكنك تجاهل هذه الرسالة.','Hello {{name}},\n\n{{inviter}} has invited you to join the Association for Da\'wah and Education in African Languages dashboard as a team member. To set your password and activate your account, please follow this link within 48 hours:\n\n[{{link}}]({{link}})\n\nIf you weren\'t expecting this invitation, you can safely ignore this message.','[\"name\",\"inviter\",\"link\"]',1,NULL,'2026-10-09 21:53:47.815','2026-10-09 21:53:47.851');
INSERT INTO `mail_templates` (`id`, `key`, `name_ar`, `name_en`, `subject_ar`, `subject_en`, `body_ar`, `body_en`, `variables`, `is_enabled`, `updated_by`, `created_at`, `updated_at`) VALUES (4,'password_reset','إعادة تعيين كلمة المرور','Password reset','إعادة تعيين كلمة المرور','Reset your password','مرحبًا {{name}}،\n\nتلقينا طلبًا لإعادة تعيين كلمة المرور الخاصة بحسابك. يرجى الضغط على الرابط التالي خلال 60 دقيقة لتعيين كلمة مرور جديدة:\n\n[{{link}}]({{link}})\n\nإذا لم تطلب ذلك، يمكنك تجاهل هذه الرسالة ولن يتغير شيء في حسابك.','Hello {{name}},\n\nWe received a request to reset the password for your account. Please follow this link within 60 minutes to set a new password:\n\n[{{link}}]({{link}})\n\nIf you didn\'t request this, you can safely ignore this message and nothing will change.','[\"name\",\"link\"]',1,NULL,'2026-10-09 21:53:47.815','2026-10-09 21:53:47.815');
INSERT INTO `mail_templates` (`id`, `key`, `name_ar`, `name_en`, `subject_ar`, `subject_en`, `body_ar`, `body_en`, `variables`, `is_enabled`, `updated_by`, `created_at`, `updated_at`) VALUES (5,'donation_receipt','إيصال التبرع','Donation receipt','إيصال تبرعك — {{receiptNo}}','Your donation receipt — {{receiptNo}}','مرحبًا {{name}}،\n\nشكرًا لتبرعك الكريم بمبلغ {{amount}} ريال سعودي لـ{{target}}. نقدّر دعمك لرسالة الجمعية في الدعوة والتعليم باللغات الأفريقية.\n\n**رقم الإيصال:** {{receiptNo}}\n**التاريخ:** {{date}}\n\nبارك الله فيك.','Hello {{name}},\n\nThank you for your generous donation of {{amount}} SAR to {{target}}. We appreciate your support of the Association\'s mission in da\'wah and education in African languages.\n\n**Receipt number:** {{receiptNo}}\n**Date:** {{date}}\n\nMay God bless you.','[\"name\",\"amount\",\"target\",\"receiptNo\",\"date\"]',1,NULL,'2026-10-09 21:53:47.815','2026-10-09 21:53:47.851');
INSERT INTO `mail_templates` (`id`, `key`, `name_ar`, `name_en`, `subject_ar`, `subject_en`, `body_ar`, `body_en`, `variables`, `is_enabled`, `updated_by`, `created_at`, `updated_at`) VALUES (6,'user_created','إنشاء حساب','Account created','تم إنشاء حسابك في لوحة التحكم | Your dashboard account is ready','Your dashboard account is ready','مرحبًا {{name}}،\n\nأُنشئ لك حساب في لوحة تحكم موقع جمعية الدعوة والتعليم باللغات الأفريقية. سيسلّمك مسؤول الموقع كلمة المرور بنفسه، ولن تُرسل بالبريد الإلكتروني. قد يُطلب منك اختيار كلمة مرور جديدة عند أول دخول.\n\nلتسجيل الدخول: [{{loginUrl}}]({{loginUrl}})\n\nإذا لم تكن تتوقع هذه الرسالة، فيُرجى إبلاغ مسؤول الموقع.\n\n---\n\nHello {{name}},\n\nAn account has been created for you on the Association for Da\'wah and Education in African Languages dashboard. The site administrator will give you your password in person; it is never sent by email. You may be asked to choose a new password the first time you sign in.\n\nSign in: [{{loginUrl}}]({{loginUrl}})\n\nIf you were not expecting this message, please tell the site administrator.','Hello {{name}},\n\nAn account has been created for you on the Association for Da\'wah and Education in African Languages dashboard. The site administrator will give you your password in person; it is never sent by email. You may be asked to choose a new password the first time you sign in.\n\nSign in: [{{loginUrl}}]({{loginUrl}})\n\nIf you were not expecting this message, please tell the site administrator.','[\"name\",\"loginUrl\"]',1,NULL,'2026-10-09 21:53:47.908','2026-10-09 21:53:47.908');
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (1,'/?p=7497','/ar/governance/assembly-members',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (2,'/?p=7539','/ar/governance/board-members',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (3,'/?p=7598','/ar/governance/assembly-meetings',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (4,'/?p=7526','/ar/governance/board-meetings',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (5,'/?p=7513','/ar/governance/reports',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (6,'/الخطط-التشغيلية','/ar/governance/plans',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (7,'/governance-category/اللوائح-والسياسات/','/ar/governance/policies',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (8,'/governance-category/حوكمة/','/ar/governance/governance',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (9,'/?p=7818','/en/governance',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (10,'/?p=7839','/en/governance',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (11,'/?p=7812','/en/governance',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (12,'/?p=7824','/en/governance',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (13,'/?p=7829','/en/governance',301,0,'2026-10-09 21:53:47.814');
INSERT INTO `redirects` (`id`, `from_path`, `to_path`, `status_code`, `hits`, `created_at`) VALUES (14,'/?p=7834','/en/governance',301,0,'2026-10-09 21:53:47.814');
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `typeorm_metadata` (`type`, `database`, `schema`, `table`, `name`, `value`) VALUES ('GENERATED_COLUMN',NULL,'homeafrican','meetings','meeting_year','cast(year(`held_on`) as char(4) charset utf8mb4)');
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;

SET @OLD_AUTOCOMMIT=@@AUTOCOMMIT, @@AUTOCOMMIT=0;
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('001_schema.sql','2026-10-09 21:53:47.795');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('002_seed.sql','2026-10-09 21:53:47.817');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('004_about_item_icon.sql','2026-10-09 21:53:47.825');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('005_cta_url.sql','2026-10-09 21:53:47.833');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('006_beneficiary_posts.sql','2026-10-09 21:53:47.842');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('007_beneficiary_post_attachments.sql','2026-10-09 21:53:47.847');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('008_site_name.sql','2026-10-09 21:53:47.851');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('009_media_preview.sql','2026-10-09 21:53:47.860');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('010_licensing_contact_donate.sql','2026-10-09 21:53:47.883');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('011_member_profiles.sql','2026-10-09 21:53:47.892');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('012_channel_icons.sql','2026-10-09 21:53:47.903');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('013_user_create.sql','2026-10-09 21:53:47.909');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('014_assembly_and_doc_pages.sql','2026-10-09 21:53:47.918');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('015_partner_pages.sql','2026-10-09 21:53:47.940');
INSERT INTO `schema_migrations` (`version`, `applied_at`) VALUES ('016_hero_video_cover.sql','2026-10-10 15:00:00.000'),('017_media_created.sql','2026-10-12 23:00:00.000'),('018_org_chart.sql','2026-10-13 09:00:00.000'),('019_partners_spotlight.sql','2026-10-13 14:40:00.000'),('020_products_link_url.sql','2026-11-15 12:00:00.000'),('021_library_documents.sql','2026-11-15 12:00:00.000'),('022_about_vision.sql','2026-11-15 12:00:00.000');
COMMIT;
SET AUTOCOMMIT=@OLD_AUTOCOMMIT;
/*!40103 SET TIME_ZONE=@OLD_TIME_ZONE */;

/*!40101 SET SQL_MODE=@OLD_SQL_MODE */;
/*!40014 SET FOREIGN_KEY_CHECKS=@OLD_FOREIGN_KEY_CHECKS */;
/*!40101 SET CHARACTER_SET_CLIENT=@OLD_CHARACTER_SET_CLIENT */;
/*!40101 SET CHARACTER_SET_RESULTS=@OLD_CHARACTER_SET_RESULTS */;
/*!40101 SET COLLATION_CONNECTION=@OLD_COLLATION_CONNECTION */;
/*M!100616 SET NOTE_VERBOSITY=@OLD_NOTE_VERBOSITY */;

