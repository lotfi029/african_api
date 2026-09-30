// scripts/lib/orphan-assets.mjs — media assets that nothing references.
//
// "Referenced" means exactly what MediaService.findUsages()
// (src/media/media.service.ts) means by it: the same twelve owners, the same
// columns. KEEP THE TWO IN SYNC — an owner added there and not here would
// make its assets look orphaned in these reports. An orphan is not an error:
// uploading a file and never attaching it is normal. The count is here so
// clean-up can be decided on, not so anything deletes it automatically.

const OWNERS = [
  'SELECT 1 FROM library_items o WHERE o.cover_asset_id = a.id OR o.file_asset_id = a.id',
  'SELECT 1 FROM documents o WHERE o.asset_id = a.id',
  'SELECT 1 FROM meetings o WHERE o.minutes_asset_id = a.id',
  'SELECT 1 FROM posts o WHERE o.cover_asset_id = a.id',
  'SELECT 1 FROM products o WHERE o.image_asset_id = a.id',
  'SELECT 1 FROM partners o WHERE o.logo_asset_id = a.id',
  'SELECT 1 FROM body_members o WHERE o.photo_asset_id = a.id',
  'SELECT 1 FROM channels o WHERE o.icon_asset_id = a.id',
  'SELECT 1 FROM meeting_attachments o WHERE o.asset_id = a.id',
  'SELECT 1 FROM beneficiary_posts o WHERE o.cover_asset_id = a.id',
  'SELECT 1 FROM beneficiary_post_attachments o WHERE o.asset_id = a.id',
];

// Owners added by a migration production may not have imported yet (these
// scripts run against production before and after each bundle): counted only
// when their table exists.
const LATER_OWNERS = [{ table: 'licences', sql: 'SELECT 1 FROM licences o WHERE o.asset_id = a.id' }]; // 010

/** Every owner, once every migration is applied. */
export const ORPHAN_OWNER_COUNT = OWNERS.length + LATER_OWNERS.length;

/** `{ count, originalBytes, variantBytes, ownerCount }` — read-only. `ownerCount` is how many owners this database has. */
export async function orphanAssets(connection) {
  const [present] = await connection.query(
    'SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME IN (?)',
    [LATER_OWNERS.map((o) => o.table)],
  );
  const presentTables = new Set(present.map((r) => r.t));
  const owners = [...OWNERS, ...LATER_OWNERS.filter((o) => presentTables.has(o.table)).map((o) => o.sql)];

  const [[row]] = await connection.query(
    `SELECT COUNT(*) AS n,
            COALESCE(SUM(a.size_bytes), 0) AS originalBytes,
            COALESCE(SUM(v.bytes), 0) AS variantBytes
       FROM media_assets a
       LEFT JOIN (SELECT asset_id, SUM(size_bytes) AS bytes FROM media_variants GROUP BY asset_id) v ON v.asset_id = a.id
      WHERE ${owners.map((owner) => `NOT EXISTS (${owner})`).join('\n        AND ')}`,
  );
  return { count: Number(row.n), originalBytes: Number(row.originalBytes), variantBytes: Number(row.variantBytes), ownerCount: owners.length };
}

export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}
