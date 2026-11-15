import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { Language } from './language.entity.js';
import { MediaAsset } from './media-asset.entity.js';
import { User } from './user.entity.js';

export type LibraryItemType = 'audio' | 'video' | 'podcast' | 'image';
export type ProviderSourceType = 'youtube' | 'soundcloud' | 'spotify' | 'upload' | 'link';

/**
 * المكتبة: صوتيات · مرئيات · بودكاست · صور — mostly a catalogue of links
 * (decision D-12). `upload` is not offered for audio/video/podcast in v1;
 * `file_asset_id` stays reserved (12-database.md §3.5).
 */
@Entity('library_items')
@Unique('uq_library_slug', ['slug'])
@Index('ix_library_page', ['type', 'isPublished', 'sortOrder'])
@Index('ix_library_lang', ['type', 'languageCode', 'isPublished'])
@Index('ix_library_recent', ['isPublished', 'publishedOn'])
@Index('ix_library_source', ['sourceType', 'providerRef'])
@Index('ix_library_broken', ['isAvailable', 'checkedAt'])
@Index('ft_library_search', ['searchText'], { fulltext: true })
export class LibraryItem {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ type: 'enum', enum: ['audio', 'video', 'podcast', 'image'] as LibraryItemType[] })
  type: LibraryItemType;

  @Column({ type: 'varchar', length: 191 })
  slug: string;

  @Column({ name: 'title_ar', type: 'varchar', length: 191 })
  titleAr: string;

  @Column({ name: 'title_en', type: 'varchar', length: 191, nullable: true })
  titleEn: string | null;

  /** the title in the item's own language */
  @Column({ name: 'native_title', type: 'varchar', length: 191, nullable: true })
  nativeTitle: string | null;

  @Column({ name: 'description_ar', type: 'text', nullable: true })
  descriptionAr: string | null;

  @Column({ name: 'description_en', type: 'text', nullable: true })
  descriptionEn: string | null;

  @Column({ name: 'language_code', type: 'varchar', length: 5 })
  languageCode: string;

  // No ON DELETE clause in 001_schema.sql — MySQL's own default, which it
  // reports back as NO ACTION (not RESTRICT; confirmed against
  // information_schema.REFERENTIAL_CONSTRAINTS).
  @ManyToOne(() => Language, { onDelete: 'NO ACTION', onUpdate: 'CASCADE' })
  @JoinColumn({ name: 'language_code', referencedColumnName: 'code', foreignKeyConstraintName: 'fk_library_lang' })
  language?: Language;

  /** تقديم / إلقاء */
  @Column({ name: 'presenter_ar', type: 'varchar', length: 191, nullable: true })
  presenterAr: string | null;

  @Column({ name: 'presenter_en', type: 'varchar', length: 191, nullable: true })
  presenterEn: string | null;

  /** podcasts only */
  @Column({ name: 'series_ar', type: 'varchar', length: 191, nullable: true })
  seriesAr: string | null;

  @Column({ name: 'series_en', type: 'varchar', length: 191, nullable: true })
  seriesEn: string | null;

  /** podcasts only */
  @Column({ name: 'episode_no', type: 'smallint', unsigned: true, nullable: true })
  episodeNo: number | null;

  /** rendered as m:ss / h:mm:ss */
  @Column({ name: 'duration_seconds', type: 'int', unsigned: true, nullable: true })
  durationSeconds: number | null;

  @Column({ name: 'published_on', type: 'date', nullable: true })
  publishedOn: string | null;

  /** auto-filled from the provider's artwork on save */
  @Column({ name: 'cover_asset_id', type: 'bigint', unsigned: true, nullable: true })
  coverAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'cover_asset_id', foreignKeyConstraintName: 'fk_library_cover' })
  coverAsset?: MediaAsset | null;

  // Source: almost always a link to YouTube, SoundCloud or Spotify.
  @Column({ name: 'source_type', type: 'enum', enum: ['youtube', 'soundcloud', 'spotify', 'upload', 'link'] as ProviderSourceType[], default: 'link' })
  sourceType: ProviderSourceType;

  /** canonicalised form of what the editor pasted */
  @Column({ name: 'source_url', type: 'varchar', length: 500, nullable: true })
  sourceUrl: string | null;

  /** the id we embed with (video id, track id, episode id) */
  @Column({ name: 'provider_ref', type: 'varchar', length: 191, nullable: true })
  providerRef: string | null;

  /** built at save time; what the iframe loads (trap 15: never build one from source_url) */
  @Column({ name: 'embed_url', type: 'varchar', length: 500, nullable: true })
  embedUrl: string | null;

  /** title oEmbed reported, kept for reference only */
  @Column({ name: 'provider_title', type: 'varchar', length: 255, nullable: true })
  providerTitle: string | null;

  /** only when source_type = 'upload' */
  @Column({ name: 'file_asset_id', type: 'bigint', unsigned: true, nullable: true })
  fileAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'file_asset_id', foreignKeyConstraintName: 'fk_library_file' })
  fileAsset?: MediaAsset | null;

  /** cleared when the link checker gets a 404 */
  @Column({ name: 'is_available', type: 'boolean', default: true })
  isAvailable: boolean;

  @Column({ name: 'checked_at', type: 'datetime', precision: 3, nullable: true })
  checkedAt: Date | null;

  /**
   * Arabic-normalised copy of the searchable fields. Perf pass 2.2:
   * `select: false` — only the FULLTEXT `MATCH()` in library-public reads
   * it (in SQL), and no response ever carried it (public-library-item.ts
   * drops it), so every list and detail query stops loading a TEXT column
   * nobody uses. Writes still set it (library-items.controller.ts).
   */
  @Column({ name: 'search_text', type: 'text', nullable: true, select: false })
  searchText: string | null;

  @Column({ name: 'is_published', type: 'boolean', default: false })
  isPublished: boolean;

  /** Migration 023: the landing page's main card for this section. */
  @Column({ name: 'is_featured', type: 'boolean', default: false })
  isFeatured: boolean;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;

  @Column({ name: 'created_by', type: 'bigint', unsigned: true, nullable: true })
  createdBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'created_by', foreignKeyConstraintName: 'fk_library_user' })
  creator?: User | null;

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
