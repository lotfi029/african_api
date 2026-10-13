import { describe, expect, it, vi } from 'vitest';
import type { EntityManager } from 'typeorm';
import { BATCH_SORT_CHUNK, batchSortUpdate } from './batch-sort-update.js';

class Thing {}

function managerFor(columns: Record<string, string>, tableName = 'things') {
  const query = vi.fn(async (_sql: string, _params: unknown[]) => undefined);
  const metadata = {
    name: 'Thing',
    tableName,
    findColumnWithPropertyName: (name: string) => (columns[name] ? { databaseName: columns[name] } : undefined),
  };
  const manager = { query, connection: { getMetadata: () => metadata } } as unknown as EntityManager;
  return { manager, query };
}

describe('batchSortUpdate (perf pass 2.1)', () => {
  it('writes every row in one CASE update', async () => {
    const { manager, query } = managerFor({ id: 'id', sortOrder: 'sort_order' });
    await batchSortUpdate(manager, Thing, 'sortOrder', [
      { id: 'a', sortOrder: 0 },
      { id: 'b', sortOrder: 1 },
    ]);
    expect(query).toHaveBeenCalledTimes(1);
    expect(query).toHaveBeenCalledWith(
      'UPDATE `things` SET `sort_order` = CASE `id` WHEN ? THEN ? WHEN ? THEN ? END WHERE `id` IN (?,?)',
      ['a', 0, 'b', 1, 'a', 'b'],
    );
  });

  it('splits large lists into chunks', async () => {
    const { manager, query } = managerFor({ id: 'id', sortOrder: 'sort_order' });
    const items = Array.from({ length: BATCH_SORT_CHUNK * 2 + 1 }, (_, i) => ({ id: `id${i}`, sortOrder: i }));
    await batchSortUpdate(manager, Thing, 'sortOrder', items);
    expect(query).toHaveBeenCalledTimes(3);
    const lastParams = query.mock.calls[2]![1];
    expect(lastParams).toEqual([`id${BATCH_SORT_CHUNK * 2}`, BATCH_SORT_CHUNK * 2, `id${BATCH_SORT_CHUNK * 2}`]);
  });

  it('adds scope columns to the WHERE so another parent is never touched', async () => {
    const { manager, query } = managerFor({ id: 'id', sortOrder: 'sort_order', postId: 'post_id' }, 'beneficiary_post_attachments');
    await batchSortUpdate(manager, Thing, 'sortOrder', [{ id: 'x', sortOrder: 2 }], { postId: '42' });
    expect(query).toHaveBeenCalledWith(
      'UPDATE `beneficiary_post_attachments` SET `sort_order` = CASE `id` WHEN ? THEN ? END WHERE `id` IN (?) AND `post_id` = ?',
      ['x', 2, 'x', '42'],
    );
  });

  it('maps a property to its database column (partners home order)', async () => {
    const { manager, query } = managerFor({ id: 'id', homeSortOrder: 'home_sort_order' }, 'partners');
    await batchSortUpdate(manager, Thing, 'homeSortOrder', [
      { id: 'p2', sortOrder: 0 },
      { id: 'p1', sortOrder: 1 },
    ]);
    expect(query.mock.calls[0]![0]).toBe('UPDATE `partners` SET `home_sort_order` = CASE `id` WHEN ? THEN ? WHEN ? THEN ? END WHERE `id` IN (?,?)');
    expect(query.mock.calls[0]![1]).toEqual(['p2', 0, 'p1', 1, 'p2', 'p1']);
  });

  it('keeps the last value when an id repeats, like the old per-row loop', async () => {
    const { manager, query } = managerFor({ id: 'id', sortOrder: 'sort_order' });
    await batchSortUpdate(manager, Thing, 'sortOrder', [
      { id: 'a', sortOrder: 0 },
      { id: 'a', sortOrder: 5 },
    ]);
    expect(query.mock.calls[0]![1]).toEqual(['a', 5, 'a']);
  });

  it('refuses an unknown property instead of guessing a column', async () => {
    const { manager, query } = managerFor({ id: 'id' });
    await expect(batchSortUpdate(manager, Thing, 'sortOrder', [{ id: 'a', sortOrder: 0 }])).rejects.toThrow(/no column/);
    expect(query).not.toHaveBeenCalled();
  });
});
