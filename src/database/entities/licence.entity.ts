import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { MediaAsset } from './media-asset.entity.js';

/**
 * Doc 45 §E1 (migration 010): the association's licences, shown on
 * /:lang/governance/licensing. At most one row is primary — kept by
 * licences-admin.controller.ts inside a transaction, since MariaDB has no
 * partial unique index — and the primary's number and issuer are written
 * through to site_settings.
 */
@Entity('licences')
@Index('ix_licences_public', ['isPublished', 'sortOrder'])
@Index('ix_licences_asset', ['assetId'])
export class Licence {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'title_ar', type: 'varchar', length: 191 })
  titleAr: string;

  @Column({ name: 'title_en', type: 'varchar', length: 191, nullable: true })
  titleEn: string | null;

  /** shown LTR, monospace */
  @Column({ type: 'varchar', length: 60 })
  number: string;

  @Column({ name: 'issuer_ar', type: 'varchar', length: 191, nullable: true })
  issuerAr: string | null;

  @Column({ name: 'issuer_en', type: 'varchar', length: 191, nullable: true })
  issuerEn: string | null;

  @Column({ name: 'issued_on', type: 'date', nullable: true })
  issuedOn: string | null;

  @Column({ name: 'expires_on', type: 'date', nullable: true })
  expiresOn: string | null;

  /** the licence document, a PDF or an image — required to publish */
  @Column({ name: 'asset_id', type: 'bigint', unsigned: true, nullable: true })
  assetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'asset_id', foreignKeyConstraintName: 'fk_licences_asset' })
  asset?: MediaAsset | null;

  @Column({ name: 'is_primary', type: 'boolean', default: false })
  isPrimary: boolean;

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
