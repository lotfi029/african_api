import type { Repository } from 'typeorm';
import { normalizeAr } from './normalize-ar.js';

/**
 * Same algorithm tools/seed-from-prototype.mjs uses for dev-sample slugs
 * (P3) — kept identical so a live create produces the same shape of slug a
 * regenerated seed would. `normalizeAr` only strips diacritics/hamza
 * variants; it does not transliterate to Latin, so an Arabic-only title
 * still falls through to the caller's fallback (trap 2: never derive a slug
 * from raw Arabic).
 */
function slugifyEn(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** `title_en` when present, else normalised `title_ar`, else '' (caller supplies the fallback). */
export function slugBase(titleEn: string | null | undefined, titleAr: string | null | undefined): string {
  if (titleEn && titleEn.trim()) return slugifyEn(titleEn);
  if (titleAr && titleAr.trim()) return slugifyEn(normalizeAr(titleAr));
  return '';
}

/**
 * Generates a slug and guarantees it's free by suffixing `-2`, `-3`, … —
 * this is the CREATE-time path (13-backend-build-plan.md P8: "generate from
 * title_en … never change a published slug"), so a collision here is
 * resolved silently rather than surfaced as SLUG_TAKEN; SLUG_TAKEN is for an
 * editor explicitly setting a slug by hand (posts/products/library_items
 * expose it as an optional field on update, not on create).
 */
export async function generateUniqueSlug<E extends { id: string; slug: string }>(
  repo: Repository<E>,
  titleEn: string | null | undefined,
  titleAr: string | null | undefined,
  fallback: string,
  reserved: ReadonlySet<string> = new Set(),
  // Nov 2026 review: every slug column is VARCHAR(191); with no limit, a
  // 190-character title used twice became `…-2` (192) and a 500.
  maxLength = 191,
): Promise<string> {
  const base = slugBase(titleEn, titleAr) || fallback;
  // AFRICA-FIX 1.3: the `-N` suffix must fit the column too; a 191-character
  // English name used twice was a 500 on the second create.
  const fit = (suffix: string) => `${base.slice(0, maxLength - suffix.length).replace(/-+$/, '')}${suffix}`;
  let candidate = fit('');
  let i = 2;
  // Doc 49: a reserved slug (one a sibling static route would shadow, e.g.
  // `GET /news/slugs`) is treated exactly like a taken one.
  // eslint-disable-next-line no-await-in-loop -- sequential by design: each check depends on the last candidate
  while (reserved.has(candidate) || (await repo.exists({ where: { slug: candidate } as object }))) {
    candidate = fit(`-${i++}`);
  }
  return candidate;
}
