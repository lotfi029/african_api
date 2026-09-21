import { normalizeAr } from '../common/text/normalize-ar.js';

/**
 * Same field list and order as `librarySearchText` in
 * tools/seed-from-prototype.mjs (P3) — search only works if every write path
 * (a live create/update here, a regenerated dev seed there) normalises the
 * identical set of columns.
 */
export function buildLibrarySearchText(item: {
  titleAr: string;
  titleEn?: string | null;
  nativeTitle?: string | null;
  presenterAr?: string | null;
  presenterEn?: string | null;
  seriesAr?: string | null;
  seriesEn?: string | null;
  descriptionAr?: string | null;
  descriptionEn?: string | null;
}): string {
  const parts = [
    item.titleAr,
    item.titleEn,
    item.nativeTitle,
    item.presenterAr,
    item.presenterEn,
    item.seriesAr,
    item.seriesEn,
    item.descriptionAr,
    item.descriptionEn,
  ].filter((p): p is string => Boolean(p));
  return normalizeAr(parts.join(' '));
}
