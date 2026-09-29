import type { Repository } from 'typeorm';
import type { LibraryItem, LibraryItemType } from '../database/entities/library-item.entity.js';

export type LibraryCounts = Record<LibraryItemType, number>;

export const EMPTY_LIBRARY_COUNTS: Readonly<LibraryCounts> = Object.freeze({ audio: 0, video: 0, podcast: 0, image: 0 });

/**
 * docs/41 §2: published library items per language, split by type, so the
 * frontend can send a visitor to a library type that actually has content
 * for the language they picked. One grouped query, shared by `GET /languages`
 * and `GET /home` (the home page's language strip reads its languages from
 * /home, not /languages).
 */
export async function loadLibraryCounts(repo: Repository<LibraryItem>): Promise<Map<string, LibraryCounts>> {
  const rows = await repo
    .createQueryBuilder('i')
    .select('i.languageCode', 'languageCode')
    .addSelect('i.type', 'type')
    .addSelect('COUNT(*)', 'count')
    .where('i.isPublished = true')
    .groupBy('i.languageCode')
    .addGroupBy('i.type')
    .getRawMany<{ languageCode: string; type: LibraryItemType; count: string }>();

  const byLanguage = new Map<string, LibraryCounts>();
  for (const row of rows) {
    const counts = byLanguage.get(row.languageCode) ?? { ...EMPTY_LIBRARY_COUNTS };
    counts[row.type] = Number(row.count);
    byLanguage.set(row.languageCode, counts);
  }
  return byLanguage;
}
