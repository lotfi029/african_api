import { describe, expect, it, vi } from 'vitest';
import type { DataSource, Repository } from 'typeorm';
import { OverviewController } from './overview.controller.js';
import type { AuditLog } from '../database/entities/audit-log.entity.js';

describe('OverviewController counts (AFRICA-PERF-2.4)', () => {
  it('counts every publishable collection in one UNION ALL query', async () => {
    const meta = (tableName: string, publishable: boolean) => ({ tableName, columns: publishable ? [{ propertyName: 'isPublished', databaseName: 'is_published' }] : [] });
    const query = vi.fn(async (sql: string) => {
      if (sql.includes('doc_categories c')) return [];
      return [
        { collection: 'posts', total: '3', published: '2' },
        { collection: 'documents', total: '5', published: null },
      ];
    });
    const dataSource = { entityMetadatas: [meta('posts', true), meta('redirects', false), meta('documents', true)], query } as unknown as DataSource;
    const audit = { find: async () => [] } as unknown as Repository<AuditLog>;
    const out = await new OverviewController(dataSource, audit).get();
    const countSql = query.mock.calls.map((c) => c[0]).filter((s) => s.includes('UNION ALL'));
    expect(countSql).toHaveLength(1);
    expect(countSql[0]).not.toContain('redirects');
    expect(out.collections).toEqual([
      { collection: 'documents', total: 5, published: 0 },
      { collection: 'posts', total: 3, published: 2 },
    ]);
  });
});
