-- Attachments of a beneficiary post (docs/41 §3): images and PDFs from the
-- media library, any number per post (capped at 20 by the API), each with an
-- optional caption, in a chosen order. Same shape as meeting_attachments.
--
-- ON DELETE RESTRICT on asset_id: a file attached to a post cannot be deleted
-- from the media library (FR-F-04). Deleting the post cascades the rows only —
-- the files stay in the library.
CREATE TABLE beneficiary_post_attachments (
  id          BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
  post_id     BIGINT UNSIGNED NOT NULL,
  asset_id    BIGINT UNSIGNED NOT NULL,          -- media_assets.kind = 'image' | 'pdf'
  caption_ar  VARCHAR(255)    NULL,
  caption_en  VARCHAR(255)    NULL,
  sort_order  INT             NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  UNIQUE KEY uq_benef_att (post_id, asset_id),
  KEY ix_benef_att_order (post_id, sort_order),
  CONSTRAINT fk_benef_att_post  FOREIGN KEY (post_id)  REFERENCES beneficiary_posts (id) ON DELETE CASCADE,
  CONSTRAINT fk_benef_att_asset FOREIGN KEY (asset_id) REFERENCES media_assets (id)      ON DELETE RESTRICT
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
