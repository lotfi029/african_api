import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { decimalTransformer } from './decimal.transformer.js';
import { MediaAsset } from './media-asset.entity.js';

/** مجالات عملنا (formerly منتجاتنا) — work-field cards on the home page. */
@Entity('products')
@Unique('uq_products_slug', ['slug'])
@Index('ix_products_order', ['isPublished', 'sortOrder'])
export class Product {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ type: 'varchar', length: 191 })
  slug: string;

  @Column({ name: 'title_ar', type: 'varchar', length: 191 })
  titleAr: string;

  @Column({ name: 'title_en', type: 'varchar', length: 191, nullable: true })
  titleEn: string | null;

  @Column({ name: 'summary_ar', type: 'text', nullable: true })
  summaryAr: string | null;

  @Column({ name: 'summary_en', type: 'text', nullable: true })
  summaryEn: string | null;

  /** NULL = donor chooses the amount */
  @Column({ name: 'price_sar', type: 'decimal', precision: 12, scale: 2, nullable: true, transformer: decimalTransformer })
  priceSar: string | null;

  /**
   * Where the work-field card leads: an absolute http(s) URL or a
   * site-relative path ("/ar/library/books"). NULL = the card has no link.
   * Migration 020.
   */
  @Column({ name: 'link_url', type: 'varchar', length: 2048, nullable: true })
  linkUrl: string | null;

  @Column({ name: 'image_asset_id', type: 'bigint', unsigned: true, nullable: true })
  imageAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'image_asset_id', foreignKeyConstraintName: 'fk_products_image' })
  imageAsset?: MediaAsset | null;

  @Column({ name: 'is_published', type: 'boolean', default: false })
  isPublished: boolean;

  /** Migration 023: the landing page's main card for this section. */
  @Column({ name: 'is_featured', type: 'boolean', default: false })
  isFeatured: boolean;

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
