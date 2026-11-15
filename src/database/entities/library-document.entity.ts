import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { Language } from './language.entity.js';
import { MediaAsset } from './media-asset.entity.js';

export type LibraryDocumentType = 'book' | 'file';
export const LIBRARY_DOCUMENT_TYPES: readonly LibraryDocumentType[] = ['book', 'file'];

/** المكتبة: الكتب · الملفات (migration 021). An uploaded PDF or an external link. */
@Entity('library_documents')
@Unique('uq_library_documents_slug', ['slug'])
@Index('ix_library_documents_page', ['type', 'isPublished', 'sortOrder'])
export class LibraryDocument {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ type: 'enum', enum: ['book', 'file'] as LibraryDocumentType[] })
  type: LibraryDocumentType;

  @Column({ type: 'varchar', length: 191 })
  slug: string;

  @Column({ name: 'title_ar', type: 'varchar', length: 191 })
  titleAr: string;

  @Column({ name: 'title_en', type: 'varchar', length: 191, nullable: true })
  titleEn: string | null;

  @Column({ name: 'description_ar', type: 'text', nullable: true })
  descriptionAr: string | null;

  @Column({ name: 'description_en', type: 'text', nullable: true })
  descriptionEn: string | null;

  /** Books: the author. */
  @Column({ name: 'author_ar', type: 'varchar', length: 191, nullable: true })
  authorAr: string | null;

  @Column({ name: 'author_en', type: 'varchar', length: 191, nullable: true })
  authorEn: string | null;

  @Column({ name: 'language_code', type: 'varchar', length: 5, nullable: true })
  languageCode: string | null;

  @ManyToOne(() => Language, { onDelete: 'NO ACTION', onUpdate: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'language_code', referencedColumnName: 'code', foreignKeyConstraintName: 'fk_library_documents_lang' })
  language?: Language | null;

  @Column({ name: 'cover_asset_id', type: 'bigint', unsigned: true, nullable: true })
  coverAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'cover_asset_id', foreignKeyConstraintName: 'fk_library_documents_cover' })
  coverAsset?: MediaAsset | null;

  /** An uploaded PDF. */
  @Column({ name: 'file_asset_id', type: 'bigint', unsigned: true, nullable: true })
  fileAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'file_asset_id', foreignKeyConstraintName: 'fk_library_documents_file' })
  fileAsset?: MediaAsset | null;

  /** Or a link to anywhere else (another page, a drive, a site). */
  @Column({ name: 'external_url', type: 'varchar', length: 2048, nullable: true })
  externalUrl: string | null;

  @Column({ name: 'is_published', type: 'boolean', default: false })
  isPublished: boolean;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' })
  createdAt: Date;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  })
  updatedAt: Date;
}
