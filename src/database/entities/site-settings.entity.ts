import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { User } from './user.entity.js';
import type { ProviderSourceType } from './library-item.entity.js';

/** Singleton (CHECK id = 1) — the seed inserts the row; the service does UPDATE, never INSERT (trap 5). */
@Entity('site_settings')
export class SiteSettings {
  @PrimaryColumn({ type: 'bigint', unsigned: true, default: 1 })
  id: string;

  @Column({ name: 'licence_no', type: 'varchar', length: 40, nullable: true })
  licenceNo: string | null;

  @Column({ name: 'authority_ar', type: 'varchar', length: 191, nullable: true })
  authorityAr: string | null;

  @Column({ name: 'authority_en', type: 'varchar', length: 191, nullable: true })
  authorityEn: string | null;

  @Column({ name: 'founded_year', type: 'char', length: 4, nullable: true })
  foundedYear: string | null;

  @Column({ name: 'hero_title_ar', type: 'varchar', length: 191 })
  heroTitleAr: string;

  @Column({ name: 'hero_title_en', type: 'varchar', length: 191, nullable: true })
  heroTitleEn: string | null;

  @Column({ name: 'tagline_ar', type: 'text' })
  taglineAr: string;

  @Column({ name: 'tagline_en', type: 'text', nullable: true })
  taglineEn: string | null;

  @Column({ name: 'cta_label_ar', type: 'varchar', length: 120, nullable: true })
  ctaLabelAr: string | null;

  @Column({ name: 'cta_label_en', type: 'varchar', length: 120, nullable: true })
  ctaLabelEn: string | null;

  @Column({ name: 'cta_url_ar', type: 'varchar', length: 500, nullable: true })
  ctaUrlAr: string | null;

  @Column({ name: 'cta_url_en', type: 'varchar', length: 500, nullable: true })
  ctaUrlEn: string | null;

  @Column({ name: 'video_title_ar', type: 'varchar', length: 120, nullable: true })
  videoTitleAr: string | null;

  @Column({ name: 'video_title_en', type: 'varchar', length: 120, nullable: true })
  videoTitleEn: string | null;

  /** the hero video: resolved exactly like a library item */
  @Column({ name: 'intro_source_url', type: 'varchar', length: 500, nullable: true })
  introSourceUrl: string | null;

  @Column({ name: 'intro_source_type', type: 'enum', enum: ['youtube', 'soundcloud', 'spotify', 'upload', 'link'], nullable: true })
  introSourceType: ProviderSourceType | null;

  @Column({ name: 'intro_embed_url', type: 'varchar', length: 500, nullable: true })
  introEmbedUrl: string | null;

  @Column({ name: 'gate_title_ar', type: 'varchar', length: 191, nullable: true })
  gateTitleAr: string | null;

  @Column({ name: 'gate_title_en', type: 'varchar', length: 191, nullable: true })
  gateTitleEn: string | null;

  @Column({ name: 'gate_lede_ar', type: 'text', nullable: true })
  gateLedeAr: string | null;

  @Column({ name: 'gate_lede_en', type: 'text', nullable: true })
  gateLedeEn: string | null;

  @Column({ name: 'updated_by', type: 'bigint', unsigned: true, nullable: true })
  updatedBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'updated_by', foreignKeyConstraintName: 'fk_settings_user' })
  updater?: User | null;

  @UpdateDateColumn({
    name: 'updated_at',
    type: 'datetime',
    precision: 3,
    default: () => 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  })
  updatedAt: Date;
}
