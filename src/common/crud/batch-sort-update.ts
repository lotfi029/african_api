import type { EntityManager, EntityTarget, ObjectLiteral } from 'typeorm';

/** Rows per UPDATE: 3 placeholders a row, 1,500 at most — far under MariaDB's limit. */
export const BATCH_SORT_CHUNK = 500;

export interface SortItem {
  id: string;
  sortOrder: number;
}

/**
 * AFRICA-PERF-2.5 / perf pass 2.1: rewrite a sort column with one
 * `UPDATE … SET col = CASE id WHEN ? THEN ? … END WHERE id IN (…)` per
 * BATCH_SORT_CHUNK rows, instead of one UPDATE (and one round trip, with
 * its row lock held for the whole transaction) per row.
 *
 * Table and column names come from the entity metadata, never the
 * request. `scope` adds equality conditions to the WHERE (e.g. `postId`),
 * so an id that belongs to another parent is never touched even if the
 * caller's own ownership check is ever loosened. If an id repeats, the
 * last value wins, as it did with the old one-UPDATE-per-row loops.
 *
 * Run it inside the caller's transaction (`manager`).
 */
export async function batchSortUpdate<E extends ObjectLiteral>(
  manager: EntityManager,
  target: EntityTarget<E>,
  property: string,
  items: readonly SortItem[],
  scope: Record<string, string | number> = {},
): Promise<void> {
  const metadata = manager.connection.getMetadata(target);
  const columnOf = (name: string): string => {
    const column = metadata.findColumnWithPropertyName(name);
    if (!column) throw new Error(`batchSortUpdate: ${metadata.name} has no column for "${name}"`);
    return column.databaseName;
  };
  const sortColumn = columnOf(property);
  const idColumn = columnOf('id');
  const scopeEntries = Object.entries(scope).map(([name, value]) => [columnOf(name), value] as const);
  const deduped = [...new Map(items.map((item) => [item.id, item.sortOrder])).entries()];

  for (let i = 0; i < deduped.length; i += BATCH_SORT_CHUNK) {
    const part = deduped.slice(i, i + BATCH_SORT_CHUNK);
    const where = [`\`${idColumn}\` IN (${part.map(() => '?').join(',')})`, ...scopeEntries.map(([column]) => `\`${column}\` = ?`)];
    await manager.query(
      `UPDATE \`${metadata.tableName}\` SET \`${sortColumn}\` = CASE \`${idColumn}\` ${part.map(() => 'WHEN ? THEN ?').join(' ')} END WHERE ${where.join(' AND ')}`,
      [...part.flat(), ...part.map(([id]) => id), ...scopeEntries.map(([, value]) => value)],
    );
  }
}
