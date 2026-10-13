-- 018_org_chart.sql — the association's organisational structure («الهيكل
-- التنظيمي»), ported from ta3lom's job-title chart (safeer_api 023 is the
-- same design). A tree of positions — each reports to its parent — drawn on
-- /about/org-structure; a general-assembly or board member can hold one
-- position, and a position shows the names of the published members who
-- hold it.
--
-- Additive only: an API from before this migration runs unchanged on it.
-- Runs on MySQL 8 and MariaDB 10.11+.
CREATE TABLE org_positions (
  id           BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  name_ar      VARCHAR(190)    NOT NULL,
  name_en      VARCHAR(190)    NULL,
  parent_id    BIGINT UNSIGNED NULL,
  tone         ENUM('auto','neutral','sky','green','brand') NOT NULL DEFAULT 'auto',
  show_holders TINYINT(1)      NOT NULL DEFAULT 1,
  is_published TINYINT(1)      NOT NULL DEFAULT 1,
  sort_order   INT             NOT NULL DEFAULT 0,
  created_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at   DATETIME(3)     NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
  PRIMARY KEY (id),
  KEY ix_org_positions_tree (parent_id, sort_order),
  CONSTRAINT fk_org_positions_parent FOREIGN KEY (parent_id) REFERENCES org_positions (id) ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

ALTER TABLE body_members
  ADD COLUMN org_position_id BIGINT UNSIGNED NULL AFTER body_id,
  ADD KEY ix_members_org_position (org_position_id),
  ADD CONSTRAINT fk_members_org_position FOREIGN KEY (org_position_id) REFERENCES org_positions (id) ON DELETE RESTRICT;
