import { Column, Entity, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { MediaAsset } from './media-asset.entity.js';
import { Meeting } from './meeting.entity.js';

@Entity('meeting_attachments')
@Unique('uq_meeting_asset', ['meetingId', 'assetId'])
export class MeetingAttachment {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'meeting_id', type: 'bigint', unsigned: true })
  meetingId: string;

  @ManyToOne(() => Meeting, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'meeting_id', foreignKeyConstraintName: 'fk_att_meeting' })
  meeting?: Meeting;

  @Column({ name: 'asset_id', type: 'bigint', unsigned: true })
  assetId: string;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'asset_id', foreignKeyConstraintName: 'fk_att_asset' })
  asset?: MediaAsset;

  @Column({ name: 'caption_ar', type: 'varchar', length: 255, nullable: true })
  captionAr: string | null;

  @Column({ name: 'caption_en', type: 'varchar', length: 255, nullable: true })
  captionEn: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;
}
