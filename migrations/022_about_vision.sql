-- 022_about_vision.sql — «الرؤية» (vision) for the new /about/vision page.
--
-- The vision is edited in the dashboard like goals/mission/values: one
-- about_items row per statement (the first is the headline, the rest are
-- pillars). about_items.kind is an ENUM, so the new value has to exist in
-- the column before the API that writes it is released.
--
-- Widening only: an API from before this migration never writes 'vision',
-- so it runs unchanged on it. Runs on MySQL 8 and MariaDB 10.11+.
-- Production gets this through scripts/darafrica-production-020-022.sql.
ALTER TABLE about_items
  MODIFY kind ENUM('goal','mission','value','feature','vision') NOT NULL;
