import type { Repository } from 'typeorm';
import type { LibraryItem, LibraryItemType } from '../database/entities/library-item.entity.js';
import type { LibraryDocument, LibraryDocumentType } from '../database/entities/library-document.entity.js';

/** Every library section a language can have content in: the four link types plus books and files. */
export type LibrarySectionType = LibraryItemType | LibraryDocumentType;
export type LibraryCounts = Record<LibrarySectionType, number>;

export const EMPTY_LIBRARY_COUNTS: Readonly<LibraryCounts> = Object.freeze({ audio: 0, video: 0, podcast: 0, image: 0, book: 0, file: 0 });

/**
 * docs/41 §2: published library content per language, split by type, so the
 * frontend can send a visitor to the content that actually exists for the
 * language they picked. Books and files (library_documents) count too —
 * before, a language whose only content was a book showed as "coming soon"
 * on the home page's language strip. A document with no language is not
 * counted anywhere (it belongs to no language). One grouped query per table,
 * shared by `GET /languages` and `GET /home`.
 */
export async function loadLibraryCounts(
  itemRepo: Repository<LibraryItem>,
  documentRepo: Repository<LibraryDocument>,
): Promise<Map<string, LibraryCounts>> {
  const [itemRows, documentRows] = await Promise.all([
    itemRepo
      .createQueryBuilder('i')
      .select('i.languageCode', 'languageCode')
      .addSelect('i.type', 'type')
      .addSelect('COUNT(*)', 'count')
      .where('i.isPublished = true')
      .groupBy('i.languageCode')
      .addGroupBy('i.type')
      .getRawMany<{ languageCode: string; type: LibrarySectionType; count: string }>(),
    documentRepo
      .createQueryBuilder('d')
      .select('d.languageCode', 'languageCode')
      .addSelect('d.type', 'type')
      .addSelect('COUNT(*)', 'count')
      .where('d.isPublished = true')
      .andWhere('d.languageCode IS NOT NULL')
      .groupBy('d.languageCode')
      .addGroupBy('d.type')
      .getRawMany<{ languageCode: string; type: LibrarySectionType; count: string }>(),
  ]);

  const byLanguage = new Map<string, LibraryCounts>();
  for (const row of [...itemRows, ...documentRows]) {
    const counts = byLanguage.get(row.languageCode) ?? { ...EMPTY_LIBRARY_COUNTS };
    counts[row.type] = Number(row.count);
    byLanguage.set(row.languageCode, counts);
  }
  return byLanguage;
}

/** Total published content for one language, across every section. */
export function totalLibraryCount(counts: LibraryCounts | undefined): number {
  if (!counts) return 0;
  return Object.values(counts).reduce((sum, n) => sum + n, 0);
}
