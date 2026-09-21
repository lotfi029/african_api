-- FR-H-10 (26-backend-fix-prompt.md 7.1): مميزات الجمعية requires "every
-- published feature with an icon, title and body". `about_items` backs both
-- من نحن and مميزات الجمعية via the `kind` discriminator and already carries
-- title/body/publish/order, but nothing to read for an icon — the frontend
-- (features.component.ts) currently hashes the item's own id into a fixed
-- icon pool just to have *something* stable to show, which means the editor
-- cannot choose an icon and it carries no actual meaning.
--
-- A short token string, not a `media_assets` reference: the frontend's icon
-- set (src/app/shared/ui/icon/icon.component.ts) is a fixed, hand-authored
-- set of 21 inline SVGs, not uploadable artwork — an icon_asset_id would
-- force an editor to source and upload an SVG-free image per feature and
-- satisfy the alt-text gate for what is, on every other page, a stroke icon
-- matching the rest of the site's visual language. VARCHAR(40) is generous
-- headroom over the longest current name ('podcast', 7 chars).
ALTER TABLE about_items
  ADD COLUMN icon VARCHAR(40) NULL AFTER kind;
