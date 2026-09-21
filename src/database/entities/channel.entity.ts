import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, UpdateDateColumn } from 'typeorm';
import { MediaAsset } from './media-asset.entity.js';

export type ChannelType = 'phone' | 'whatsapp' | 'email' | 'address' | 'hours' | 'social';

/** تواصل معنا + التذييل */
@Entity('channels')
@Index('ix_channels_order', ['type', 'isPublished', 'sortOrder'])
export class Channel {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ type: 'enum', enum: ['phone', 'whatsapp', 'email', 'address', 'hours', 'social'] as ChannelType[] })
  type: ChannelType;

  @Column({ name: 'label_ar', type: 'varchar', length: 120 })
  labelAr: string;

  @Column({ name: 'label_en', type: 'varchar', length: 120, nullable: true })
  labelEn: string | null;

  @Column({ type: 'varchar', length: 255, nullable: true })
  value: string | null;

  /** empty = render as plain text */
  @Column({ type: 'varchar', length: 255, nullable: true })
  url: string | null;

  @Column({ name: 'icon_asset_id', type: 'bigint', unsigned: true, nullable: true })
  iconAssetId: string | null;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT', nullable: true })
  @JoinColumn({ name: 'icon_asset_id', foreignKeyConstraintName: 'fk_channels_icon' })
  iconAsset?: MediaAsset | null;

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
