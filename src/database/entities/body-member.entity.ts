import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { GovernanceBody } from './governance-body.entity.js';
import { MediaAsset } from './media-asset.entity.js';

/** أعضاء الجمعية العمومية / مجلس الإدارة */
@Entity('body_members')
@Index('ix_members_body', ['bodyId', 'isPublished', 'sortOrder'])
export class BodyMember {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'body_id', type: 'bigint', unsigned: true })
  bodyId: string;

  @ManyToOne(() => GovernanceBody, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'body_id', foreignKeyConstraintName: 'fk_members_body' })
  body?: GovernanceBody;

  @Column({ name: 'name_ar', type: 'varchar', length: 191 })
  nameAr: string;

  @Column({ name: 'name_en', type: 'varchar', length: 191, nullable: true })
  nameEn: string | null;

  /** رئيساً / نائباً / عضواً */
  @Column({ name: 'role_ar', type: 'varchar', length: 120 })
  roleAr: string;

  @Column({ name: 'role_en', type: 'varchar', length: 120, nullable: true })
  roleEn: string | null;

  @Column({ name: 'photo_asset_id', type: 'bigint', unsigned: true, nullable: true })
  photoAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'photo_asset_id', foreignKeyConstraintName: 'fk_members_photo' })
  photoAsset?: MediaAsset | null;

  @Column({ name: 'term_from_year', type: 'char', length: 4, nullable: true })
  termFromYear: string | null;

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
