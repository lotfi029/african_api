import { Column, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { BeneficiaryPost } from './beneficiary-post.entity.js';
import { MediaAsset } from './media-asset.entity.js';

@Entity('beneficiary_post_attachments')
@Unique('uq_benef_att', ['postId', 'assetId'])
@Index('ix_benef_att_order', ['postId', 'sortOrder'])
export class BeneficiaryPostAttachment {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'post_id', type: 'bigint', unsigned: true })
  postId: string;

  @ManyToOne(() => BeneficiaryPost, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'post_id', foreignKeyConstraintName: 'fk_benef_att_post' })
  post?: BeneficiaryPost;

  @Column({ name: 'asset_id', type: 'bigint', unsigned: true })
  assetId: string;

  @ManyToOne(() => MediaAsset, { onDelete: 'RESTRICT' })
  @JoinColumn({ name: 'asset_id', foreignKeyConstraintName: 'fk_benef_att_asset' })
  asset?: MediaAsset;

  @Column({ name: 'caption_ar', type: 'varchar', length: 255, nullable: true })
  captionAr: string | null;

  @Column({ name: 'caption_en', type: 'varchar', length: 255, nullable: true })
  captionEn: string | null;

  @Column({ name: 'sort_order', type: 'int', default: 0 })
  sortOrder: number;
}
