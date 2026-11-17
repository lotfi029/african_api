import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { MediaAsset } from './media-asset.entity.js';

/** Migration 024: the partners page's groups, in their display order. */
export type PartnerType = 'implementation' | 'supporter' | 'award';
export const PARTNER_TYPES: readonly PartnerType[] = ['implementation', 'supporter', 'award'];

/** شركاء النجاح */
@Entity('partners')
@Index('ix_partners_order', ['isPublished', 'sortOrder'])
@Index('ix_partners_home', ['isPublished', 'showOnHome', 'homeSortOrder'])
@Unique('uq_partners_slug', ['slug'])
export class Partner {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  /** Doc 51 §3: the detail page's URL, /partners/:slug. Generated on create (partners.controller.ts). */
  @Column({ type: 'varchar', length: 191 })
  slug: string;

  /** Migration 024: which group the partners page lists this partner under. */
  @Column({ type: 'enum', enum: ['implementation', 'supporter', 'award'] as PartnerType[], default: 'supporter' })
  type: PartnerType;

  @Column({ name: 'name_ar', type: 'varchar', length: 191 })
  nameAr: string;

  @Column({ name: 'name_en', type: 'varchar', length: 191, nullable: true })
  nameEn: string | null;

  @Column({ name: 'brief_ar', type: 'varchar', length: 600, nullable: true })
  briefAr: string | null;

  @Column({ name: 'brief_en', type: 'varchar', length: 600, nullable: true })
  briefEn: string | null;

  /** Doc 51 §3: Markdown, rendered on GET /partners/:slug. */
  @Column({ name: 'body_ar', type: 'mediumtext', nullable: true })
  bodyAr: string | null;

  @Column({ name: 'body_en', type: 'mediumtext', nullable: true })
  bodyEn: string | null;

  @Column({ name: 'logo_asset_id', type: 'bigint', unsigned: true, nullable: true })
  logoAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'logo_asset_id', foreignKeyConstraintName: 'fk_partners_logo' })
  logoAsset?: MediaAsset | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  url: string | null;

  /** Migration 024: the year the partnership started, shown on the card and profile. */
  @Column({ type: 'smallint', unsigned: true, nullable: true })
  year: number | null;

  /** Doc 51 §3.1: shown in /home's partners section, ordered by homeSortOrder. */
  @Column({ name: 'show_on_home', type: 'boolean', default: true })
  showOnHome: boolean;

  /** Doc 51 §3.1: listed on GET /partners, ordered by sortOrder. */
  @Column({ name: 'show_on_page', type: 'boolean', default: true })
  showOnPage: boolean;

  @Column({ name: 'home_sort_order', type: 'int', default: 0 })
  homeSortOrder: number;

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
