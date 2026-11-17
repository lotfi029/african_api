import type { SelectQueryBuilder } from 'typeorm';
import { readString } from '../common/query/list-params.js';

/**
 * Library list options shared by GET /library/:type, GET /library-documents/:type
 * and the cross-type feed GET /library/all (library redesign, option D):
 *
 *   sort  editor (default for one type) | newest (default for "all") | title
 *   dur   comma-separated duration buckets — short (< 15 min), medium
 *         (15–45 min), long (> 45 min). Only link items have a duration, so a
 *         `dur` filter leaves books and files out of the result.
 */
export type LibrarySort = 'editor' | 'newest' | 'title';
export type DurationBucket = 'short' | 'medium' | 'long';

export const LIBRARY_SORTS: readonly LibrarySort[] = ['editor', 'newest', 'title'];
export const DURATION_BUCKETS: readonly DurationBucket[] = ['short', 'medium', 'long'];

const SHORT_MAX = 15 * 60;
const MEDIUM_MAX = 45 * 60;

export function readSort(query: Record<string, unknown>, fallback: LibrarySort): LibrarySort {
  const raw = readString(query, 'sort');
  return LIBRARY_SORTS.includes(raw as LibrarySort) ? (raw as LibrarySort) : fallback;
}

/** Unknown buckets are ignored; none (or all three) means no filter. */
export function readDurations(query: Record<string, unknown>): DurationBucket[] {
  const raw = readString(query, 'dur');
  if (!raw) return [];
  const picked = [...new Set(raw.split(',').map((s) => s.trim()))].filter((s): s is DurationBucket =>
    DURATION_BUCKETS.includes(s as DurationBucket),
  );
  return picked.length === DURATION_BUCKETS.length ? [] : picked;
}

/** Whether a duration (seconds, possibly unknown) falls in any of the buckets. */
export function inDurationBuckets(seconds: number | null, buckets: readonly DurationBucket[]): boolean {
  if (!buckets.length) return true;
  if (seconds === null) return false;
  return buckets.some((b) => (b === 'short' ? seconds < SHORT_MAX : b === 'medium' ? seconds >= SHORT_MAX && seconds <= MEDIUM_MAX : seconds > MEDIUM_MAX));
}

/** Adds the duration filter to a library_items query aliased `alias`. */
export function applyDurationFilter<T extends object>(qb: SelectQueryBuilder<T>, alias: string, buckets: readonly DurationBucket[]): void {
  if (!buckets.length) return;
  const parts: string[] = [];
  const col = `${alias}.durationSeconds`;
  for (const b of buckets) {
    if (b === 'short') parts.push(`${col} < ${SHORT_MAX}`);
    if (b === 'medium') parts.push(`(${col} >= ${SHORT_MAX} AND ${col} <= ${MEDIUM_MAX})`);
    if (b === 'long') parts.push(`${col} > ${MEDIUM_MAX}`);
  }
  qb.andWhere(`(${parts.join(' OR ')})`);
}

/**
 * Orders a library query. `dateColumn` is what "newest" means for that table:
 * publishedOn (falling back to createdAt) for link items, createdAt for documents.
 * `id` is always the last tiebreaker so paging is deterministic.
 */
export function applySort<T extends object>(qb: SelectQueryBuilder<T>, alias: string, sort: LibrarySort, dateColumns: string[]): void {
  if (sort === 'newest') {
    const expr = dateColumns.length > 1 ? `COALESCE(${dateColumns.map((c) => `${alias}.${c}`).join(', ')})` : `${alias}.${dateColumns[0]}`;
    qb.orderBy(expr, 'DESC');
  } else if (sort === 'title') {
    qb.orderBy(`${alias}.titleAr`, 'ASC');
  } else {
    qb.orderBy(`${alias}.sortOrder`, 'ASC');
  }
  qb.addOrderBy(`${alias}.id`, sort === 'newest' ? 'DESC' : 'ASC');
}

/** A LIKE pattern for a plain substring match, with the user's own % and _ escaped. */
export function likePattern(term: string): string {
  return `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
}
