import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getMetadataArgsStorage } from 'typeorm';
import * as entities from '../database/entities/index.js';

/**
 * Nov 2026 review guard. MediaService.isPubliclyReadable() decides whether
 * /files serves an asset to an anonymous visitor; findUsages() blocks deleting
 * one that is in use. Both list every table that points at media_assets, by
 * hand. library_documents was missing from the first, so every published
 * book's PDF, cover and preview 404'd for visitors while admins (who carry a
 * session) saw them fine. This fails the moment an entity gains a relation to
 * MediaAsset that either query does not mention.
 */
const source = readFileSync(fileURLToPath(new URL('./media.service.ts', import.meta.url)), 'utf8');

function block(start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`media.service.ts: could not find ${start} … ${end}`);
  return source.slice(from, to);
}

const publicQuery = block('private async queryIsPubliclyReadable', 'AS isPublic');
const usageQuery = block('async findUsages', 'return rows;');
const paramCount = Number(/const OWNER_QUERY_PARAMS = (\d+);/.exec(source)?.[1]);

/** Every (table, column) whose @ManyToOne points at MediaAsset, from TypeORM's decorator metadata. */
function assetOwners(): { table: string; column: string }[] {
  const storage = getMetadataArgsStorage();
  void entities; // the import registers the decorators
  const owners: { table: string; column: string }[] = [];
  for (const rel of storage.relations) {
    const type = typeof rel.type === 'function' ? (rel.type as () => unknown)() : rel.type;
    if (type !== entities.MediaAsset) continue;
    // MediaVariant is the asset's own derived files (ON DELETE CASCADE), not an owner.
    if (rel.target === entities.MediaVariant) continue;
    const table = storage.tables.find((t) => t.target === rel.target)?.name;
    const column = storage.joinColumns.find((j) => j.target === rel.target && j.propertyName === rel.propertyName)?.name;
    if (!table || !column) throw new Error(`no table/join column for ${String((rel.target as { name?: string }).name)}.${rel.propertyName}`);
    owners.push({ table, column });
  }
  return owners;
}

/** True when some line of the query selects FROM `table` and names `column` on that same line. */
function mentions(query: string, table: string, column: string): boolean {
  return query.split('\n').some((line) => new RegExp(`FROM ${table}\\b`).test(line) && line.includes(column));
}

describe('media asset owners (Nov 2026 review)', () => {
  const owners = assetOwners();

  it('finds the owners it is supposed to guard', () => {
    expect(owners.length).toBeGreaterThanOrEqual(15);
    expect(owners).toContainEqual({ table: 'library_documents', column: 'file_asset_id' });
  });

  it.each(owners)('isPubliclyReadable() covers $table.$column', ({ table, column }) => {
    expect(mentions(publicQuery, table, column)).toBe(true);
  });

  it.each(owners)('findUsages() covers $table.$column', ({ table, column }) => {
    expect(mentions(usageQuery, table, column)).toBe(true);
  });

  it('OWNER_QUERY_PARAMS matches the number of ? in both queries', () => {
    expect((publicQuery.match(/\?/g) ?? []).length).toBe(paramCount);
    expect((usageQuery.match(/\?/g) ?? []).length).toBe(paramCount);
  });
});
