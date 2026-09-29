import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { Language } from './language.entity.js';
import { MediaAsset } from './media-asset.entity.js';
import { User } from './user.entity.js';

/**
 * المستفيدون — a beneficiary's feedback, written up by an editor (docs/41 §3).
 * Attachments live in `beneficiary_post_attachments`; there is deliberately no
 * OneToMany here (meetings have none either) — controllers query them directly.
 */
@Entity('beneficiary_posts')
@Unique('uq_benef_slug', ['slug'])
@Index('ix_benef_feed', ['isPublished', 'publishedOn', 'id'])
@Index('ix_benef_featured', ['isPublished', 'isFeatured', 'publishedOn', 'id'])
@Index('ix_benef_lang', ['languageCode', 'isPublished'])
@Check('ck_benef_rating', '`rating` IS NULL OR `rating` BETWEEN 1 AND 5')
export class BeneficiaryPost {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ type: 'varchar', length: 191 })
  slug: string;

  @Column({ name: 'title_ar', type: 'varchar', length: 191 })
  titleAr: string;

  @Column({ name: 'title_en', type: 'varchar', length: 191, nullable: true })
  titleEn: string | null;

  @Column({ name: 'excerpt_ar', type: 'text', nullable: true })
  excerptAr: string | null;

  @Column({ name: 'excerpt_en', type: 'text', nullable: true })
  excerptEn: string | null;

  /** Markdown */
  @Column({ name: 'body_ar', type: 'mediumtext', nullable: true })
  bodyAr: string | null;

  @Column({ name: 'body_en', type: 'mediumtext', nullable: true })
  bodyEn: string | null;

  @Column({ name: 'person_name_ar', type: 'varchar', length: 191 })
  personNameAr: string;

  @Column({ name: 'person_name_en', type: 'varchar', length: 191, nullable: true })
  personNameEn: string | null;

  @Column({ name: 'person_role_ar', type: 'varchar', length: 191, nullable: true })
  personRoleAr: string | null;

  @Column({ name: 'person_role_en', type: 'varchar', length: 191, nullable: true })
  personRoleEn: string | null;

  @Column({ name: 'country_ar', type: 'varchar', length: 191, nullable: true })
  countryAr: string | null;

  @Column({ name: 'country_en', type: 'varchar', length: 191, nullable: true })
  countryEn: string | null;

  @Column({ name: 'programme_ar', type: 'varchar', length: 191, nullable: true })
  programmeAr: string | null;

  @Column({ name: 'programme_en', type: 'varchar', length: 191, nullable: true })
  programmeEn: string | null;

  /** 1..5 stars */
  @Column({ type: 'tinyint', unsigned: true, nullable: true })
  rating: number | null;

  @Column({ name: 'language_code', type: 'varchar', length: 5, nullable: true })
  languageCode: string | null;

  @ManyToOne(() => Language, { onDelete: 'NO ACTION', onUpdate: 'CASCADE', nullable: true })
  @JoinColumn({ name: 'language_code', referencedColumnName: 'code', foreignKeyConstraintName: 'fk_benef_lang' })
  language?: Language | null;

  @Column({ name: 'cover_asset_id', type: 'bigint', unsigned: true, nullable: true })
  coverAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'cover_asset_id', foreignKeyConstraintName: 'fk_benef_cover' })
  coverAsset?: MediaAsset | null;

  @Column({ name: 'published_on', type: 'date' })
  publishedOn: string;

  @Column({ name: 'is_published', type: 'boolean', default: false })
  isPublished: boolean;

  @Column({ name: 'is_featured', type: 'boolean', default: false })
  isFeatured: boolean;

  @Column({ name: 'created_by', type: 'bigint', unsigned: true, nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_benef_author' })
  author?: User | null;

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
