import { Column, CreateDateColumn, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { MediaAsset } from './media-asset.entity.js';

/** الجمعية العمومية · مجلس الإدارة */
@Entity('governance_bodies')
@Unique('uq_body_slug', ['slug'])
export class GovernanceBody {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  /** assembly | board */
  @Column({ type: 'varchar', length: 64 })
  slug: string;

  @Column({ name: 'name_ar', type: 'varchar', length: 191 })
  nameAr: string;

  @Column({ name: 'name_en', type: 'varchar', length: 191, nullable: true })
  nameEn: string | null;

  @Column({ name: 'description_ar', type: 'text', nullable: true })
  descriptionAr: string | null;

  @Column({ name: 'description_en', type: 'text', nullable: true })
  descriptionEn: string | null;

  /** Doc 51 §1.1: the hub page's intro. Markdown, rendered on GET /governance/bodies/:slug. */
  @Column({ name: 'intro_ar', type: 'mediumtext', nullable: true })
  introAr: string | null;

  @Column({ name: 'intro_en', type: 'mediumtext', nullable: true })
  introEn: string | null;

  @Column({ name: 'cover_asset_id', type: 'bigint', unsigned: true, nullable: true })
  coverAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'cover_asset_id', foreignKeyConstraintName: 'fk_bodies_cover' })
  coverAsset?: MediaAsset | null;

  @Column({ name: 'is_published', type: 'boolean', default: true })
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
