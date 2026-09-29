-- Hero CTA target (docs/41 §1). The frontend used to hard-code the button's
-- link to the audio library; it is now a setting so changing it needs no
-- deploy. NULL = fall back to the library, exactly as before.
--
-- https:// only, enforced by the admin DTO (updateSiteSettingsSchema), so a
-- stored value is always safe to render as an <a href>.
ALTER TABLE site_settings
  ADD COLUMN cta_url_ar VARCHAR(500) NULL AFTER cta_label_en,
  ADD COLUMN cta_url_en VARCHAR(500) NULL AFTER cta_url_ar;

UPDATE site_settings
   SET cta_url_ar = 'https://african.byenah.com/ar',
       cta_url_en = 'https://african.byenah.com/en'
 WHERE id = 1;
