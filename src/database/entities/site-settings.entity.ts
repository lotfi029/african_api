import { Column, Entity, JoinColumn, ManyToOne, PrimaryColumn, UpdateDateColumn } from 'typeorm';
import { User } from './user.entity.js';
import { MediaAsset } from './media-asset.entity.js';
import type { ProviderSourceType } from './library-item.entity.js';

export type MapProvider = 'osm' | 'google';
/** Migration 019 adds 'spotlight' (design C: one featured partner, rotating). */
export type PartnersHomeStyle = 'logos' | 'cards' | 'spotlight';

/** Singleton (CHECK id = 1) — the seed inserts the row; the service does UPDATE, never INSERT (trap 5). */
@Entity('site_settings')
export class SiteSettings {
  @PrimaryColumn({ type: 'bigint', unsigned: true, default: 1 })
  id: string;

  /** Doc 45 §E2: written through from the primary licence once one exists (VARCHAR(60) since migration 010). */
  @Column({ name: 'licence_no', type: 'varchar', length: 60, nullable: true })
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

  /** 016: the hero video's thumbnail — auto-filled from YouTube on save, replaceable from the file library. */
  @Column({ name: 'intro_cover_asset_id', type: 'bigint', unsigned: true, nullable: true })
  introCoverAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'intro_cover_asset_id', foreignKeyConstraintName: 'fk_settings_intro_cover' })
  introCoverAsset?: MediaAsset | null;

  @Column({ name: 'gate_title_ar', type: 'varchar', length: 191, nullable: true })
  gateTitleAr: string | null;

  @Column({ name: 'gate_title_en', type: 'varchar', length: 191, nullable: true })
  gateTitleEn: string | null;

  @Column({ name: 'gate_lede_ar', type: 'text', nullable: true })
  gateLedeAr: string | null;

  @Column({ name: 'gate_lede_en', type: 'text', nullable: true })
  gateLedeEn: string | null;

  // Doc 45 §E4 (migration 010): the contact page's map point — numbers and a
  // label only, never an embed URL. DECIMAL comes back from mysql2 as a string.
  @Column({ name: 'map_lat', type: 'decimal', precision: 9, scale: 6, nullable: true })
  mapLat: string | null;

  @Column({ name: 'map_lng', type: 'decimal', precision: 9, scale: 6, nullable: true })
  mapLng: string | null;

  @Column({ name: 'map_zoom', type: 'tinyint', unsigned: true, nullable: true })
  mapZoom: number | null;

  @Column({ name: 'map_label_ar', type: 'varchar', length: 120, nullable: true })
  mapLabelAr: string | null;

  @Column({ name: 'map_label_en', type: 'varchar', length: 120, nullable: true })
  mapLabelEn: string | null;

  @Column({ name: 'map_provider', type: 'enum', enum: ['osm', 'google'] as MapProvider[], nullable: true })
  mapProvider: MapProvider | null;

  /** Doc 45 §E5: the donate page's "how to donate" text — Markdown, rendered and sanitised on read. */
  @Column({ name: 'donate_note_ar', type: 'text', nullable: true })
  donateNoteAr: string | null;

  @Column({ name: 'donate_note_en', type: 'text', nullable: true })
  donateNoteEn: string | null;

  /** Doc 51 §3.1: how many partners /home shows (1–24). */
  @Column({ name: 'partners_home_limit', type: 'tinyint', unsigned: true, default: 8 })
  partnersHomeLimit: number;

  /** Doc 51 §3.1: how the web draws /home's partners section. */
  @Column({ name: 'partners_home_style', type: 'enum', enum: ['logos', 'cards', 'spotlight'] as PartnersHomeStyle[], default: 'cards' })
  partnersHomeStyle: PartnersHomeStyle;

  /** Doc 51 §3.4: the partners page intro — Markdown, rendered on GET /partners. */
  @Column({ name: 'partners_page_intro_ar', type: 'text', nullable: true })
  partnersPageIntroAr: string | null;

  @Column({ name: 'partners_page_intro_en', type: 'text', nullable: true })
  partnersPageIntroEn: string | null;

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
