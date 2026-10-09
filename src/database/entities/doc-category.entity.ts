import { Column, Entity, PrimaryGeneratedColumn, Unique } from 'typeorm';

export type DocCategoryLayout = 'by_year' | 'by_order';

/** الخطط التشغيلية, التقارير السنوية, اللوائح والسياسات, حوكمة — one table, four pages. */
@Entity('doc_categories')
@Unique('uq_doccat_slug', ['slug'])
export class DocCategory {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  /**
   * plans | strategic-plans | financial-reports | reports | policies |
   * regulations | committees | governance (doc 51 §1.1). A new page is a row.
   */
  @Column({ type: 'varchar', length: 64 })
  slug: string;

  @Column({ name: 'name_ar', type: 'varchar', length: 191 })
  nameAr: string;

  @Column({ name: 'name_en', type: 'varchar', length: 191, nullable: true })
  nameEn: string | null;

  @Column({ type: 'enum', enum: ['by_year', 'by_order'] as DocCategoryLayout[], default: 'by_order' })
  layout: DocCategoryLayout;

  @Column({ name: 'is_published', type: 'boolean', default: true })
  isPublished: boolean;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;
}
