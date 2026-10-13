import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { GovernanceBody } from './governance-body.entity.js';
import { MediaAsset } from './media-asset.entity.js';
import { OrgPosition } from './org-position.entity.js';

/** أعضاء الجمعية العمومية / مجلس الإدارة */
@Entity('body_members')
@Index('ix_members_body', ['bodyId', 'isPublished', 'sortOrder'])
@Index('ix_members_org_position', ['orgPositionId'])
export class BodyMember {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'body_id', type: 'bigint', unsigned: true })
  bodyId: string;

  @ManyToOne(() => GovernanceBody, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'body_id', foreignKeyConstraintName: 'fk_members_body' })
  body?: GovernanceBody;

  /** 018: the org-chart position this member holds, if any. */
  @Column({ name: 'org_position_id', type: 'bigint', unsigned: true, nullable: true })
  orgPositionId: string | null;

  @ManyToOne(() => OrgPosition, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'org_position_id', foreignKeyConstraintName: 'fk_members_org_position' })
  orgPosition?: OrgPosition | null;

  @Column({ name: 'name_ar', type: 'varchar', length: 191 })
  nameAr: string;

  @Column({ name: 'name_en', type: 'varchar', length: 191, nullable: true })
  nameEn: string | null;

  /** رئيساً / نائباً / عضواً */
  @Column({ name: 'role_ar', type: 'varchar', length: 120 })
  roleAr: string;

  @Column({ name: 'role_en', type: 'varchar', length: 120, nullable: true })
  roleEn: string | null;

  /** Doc 49 §3: one paragraph for the member's card. */
  @Column({ name: 'brief_ar', type: 'varchar', length: 600, nullable: true })
  briefAr: string | null;

  @Column({ name: 'brief_en', type: 'varchar', length: 600, nullable: true })
  briefEn: string | null;

  /** Doc 49 §3: Markdown, rendered on the profile page. */
  @Column({ name: 'body_ar', type: 'mediumtext', nullable: true })
  bodyAr: string | null;

  @Column({ name: 'body_en', type: 'mediumtext', nullable: true })
  bodyEn: string | null;

  /** Public: shown on the profile because the admin entered it on this record. */
  @Column({ type: 'varchar', length: 30, nullable: true })
  phone: string | null;

  /** Public, stored lowercase. */
  @Column({ type: 'varchar', length: 190, nullable: true })
  email: string | null;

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
