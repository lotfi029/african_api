import { Check, Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { GovernanceBody } from './governance-body.entity.js';
import { MediaAsset } from './media-asset.entity.js';

/** اجتماعات الجمعية العمومية / مجلس الإدارة */
@Entity('meetings')
@Unique('uq_meeting_no', ['bodyId', 'meetingYear', 'meetingNo'])
@Index('ix_meetings_list', ['bodyId', 'isPublished', 'heldOn'])
@Check('ck_meeting_quorum', '`attendees_count` <= `total_members` OR `total_members` = 0')
export class Meeting {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'body_id', type: 'bigint', unsigned: true })
  bodyId: string;

  @ManyToOne(() => GovernanceBody, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'body_id', foreignKeyConstraintName: 'fk_meetings_body' })
  body?: GovernanceBody;

  @Column({ name: 'meeting_no', type: 'smallint', unsigned: true })
  meetingNo: number;

  @Column({ name: 'title_ar', type: 'varchar', length: 191 })
  titleAr: string;

  @Column({ name: 'title_en', type: 'varchar', length: 191, nullable: true })
  titleEn: string | null;

  @Column({ name: 'held_on', type: 'date' })
  heldOn: string;

  @Column({ name: 'venue_ar', type: 'varchar', length: 191, nullable: true })
  venueAr: string | null;

  @Column({ name: 'venue_en', type: 'varchar', length: 191, nullable: true })
  venueEn: string | null;

  @Column({ name: 'attendees_count', type: 'smallint', unsigned: true, default: 0 })
  attendeesCount: number;

  @Column({ name: 'total_members', type: 'smallint', unsigned: true, default: 0 })
  totalMembers: number;

  @Column({ name: 'summary_ar', type: 'text', nullable: true })
  summaryAr: string | null;

  @Column({ name: 'summary_en', type: 'text', nullable: true })
  summaryEn: string | null;

  /** Markdown */
  @Column({ name: 'resolutions_ar', type: 'mediumtext', nullable: true })
  resolutionsAr: string | null;

  @Column({ name: 'resolutions_en', type: 'mediumtext', nullable: true })
  resolutionsEn: string | null;

  /** PDF */
  @Column({ name: 'minutes_asset_id', type: 'bigint', unsigned: true, nullable: true })
  minutesAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'minutes_asset_id', foreignKeyConstraintName: 'fk_meetings_minutes' })
  minutesAsset?: MediaAsset | null;

  @Column({ name: 'is_published', type: 'boolean', default: false })
  isPublished: boolean;

  /**
   * Meeting numbers restart each year, so the uniqueness that matters is per
   * body per YEAR (12-database.md §3.6). Stored, generated — never written
   * to directly. TypeORM's schema reader queries its own internal
   * `typeorm_metadata` bookkeeping table for any live GENERATED column
   * (unconditionally, regardless of entity metadata); that table is created
   * once by scripts/migrate.mjs, since `synchronize` never runs here (D-02)
   * to create it automatically the way it normally would.
   */
  @Column({
    name: 'meeting_year',
    type: 'char',
    length: 4,
    // 001_schema.sql never adds NOT NULL to this column, so it is nullable
    // like any other MySQL generated column without one (confirmed against
    // information_schema.COLUMNS.IS_NULLABLE).
    nullable: true,
    generatedType: 'STORED',
    // Matched to the server's own normalized echo of the expression
    // (information_schema.COLUMNS.GENERATION_EXPRESSION) — the server
    // lowercases the function name and backtick-quotes the column reference
    // when it stores a generated column, regardless of how the original DDL
    // wrote it.
    //
    // Was date_format(`held_on`,_utf8mb4'%Y') until the MariaDB port
    // (20 Sep 2026): MariaDB refuses DATE_FORMAT in a generated column at
    // all (ERROR 1901 — it depends on lc_time_names, so MariaDB treats it as
    // non-deterministic). The value below is MariaDB 10.11.14's verbatim
    // echo, read back from information_schema after a real import.
    //
    // If this ever disagrees with the server, `npm run schema:check` fails
    // and nothing at runtime does — synchronize is off (D-02), so TypeORM
    // never consults this at boot.
    asExpression: 'cast(year(`held_on`) as char(4) charset utf8mb4)',
    insert: false,
    update: false,
  })
  meetingYear: string;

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
