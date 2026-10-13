-- 019_partners_spotlight.sql — the home partners section's third style.
--
-- Design C (docs/darafrica-design-implementation-plan.md §6, 13 Oct 2026):
-- one featured partner that rotates every 5 s, with a picker of logos.
-- site_settings.partners_home_style is an ENUM, so the new value has to
-- exist in the column before the API that writes it is released.
--
-- Widening only: an API from before this migration never writes
-- 'spotlight', so it runs unchanged on it. Runs on MySQL 8 and MariaDB 10.11+.
ALTER TABLE site_settings
  MODIFY partners_home_style ENUM('logos','cards','spotlight') NOT NULL DEFAULT 'cards';
