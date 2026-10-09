/**
 * AFRICA-FIX H5: which migration the database is at, compared with the one
 * this build expects. On 9 Oct the code went out before its migrations were
 * imported and /health/ready still said 200 while /home returned 500; with
 * this, readiness says `behind` (503) instead.
 *
 * Ordering is by the filename's leading number (`009` < `010`, never a string
 * compare across different widths), then by the full filename for two files
 * that share a number.
 */
export type SchemaState = 'up' | 'ahead' | 'behind';

export function migrationNumber(name: string): number {
  const m = /^(\d+)/.exec(name);
  return m ? Number.parseInt(m[1], 10) : Number.NaN;
}

export function compareMigrations(a: string, b: string): number {
  const na = migrationNumber(a);
  const nb = migrationNumber(b);
  if (na !== nb) return na - nb;
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * The highest applied migration, ignoring rows that are not plain numbered
 * filenames and the dev fixtures this build knows of (migrate.mjs records
 * migrations/dev/*.sql under the same bare filename as the real ones).
 */
export function latestApplied(versions: readonly string[], devMigrations: readonly string[] = []): string | null {
  const dev = new Set(devMigrations);
  const real = versions.filter((v) => !v.includes('/') && !v.includes('\\') && /^\d+.*\.sql$/.test(v) && !dev.has(v));
  if (real.length === 0) return null;
  return [...real].sort(compareMigrations).at(-1) ?? null;
}

export function schemaState(applied: string | null, expected: string | null): SchemaState | null {
  if (expected === null) return null;
  if (applied === null) return 'behind';
  const c = compareMigrations(applied, expected);
  return c === 0 ? 'up' : c > 0 ? 'ahead' : 'behind';
}
