import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';
import { decimalTransformer } from './decimal.transformer.js';
import { Product } from './product.entity.js';

export type DonationKind = 'one_off' | 'monthly' | 'endowment' | 'zakat';
export type DonationStatus = 'pending' | 'paid' | 'failed' | 'refunded';

/** No card data is stored — only the provider's reference (FR-D-03). */
@Entity('donations')
@Unique('uq_donation_ref', ['provider', 'providerRef'])
@Unique('uq_receipt', ['receiptNo'])
@Index('ix_donations_list', ['status', 'createdAt'])
export class Donation {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  /** NULL = general donation */
  @Column({ name: 'product_id', type: 'bigint', unsigned: true, nullable: true })
  productId: string | null;

  @ManyToOne(() => Product, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'product_id', foreignKeyConstraintName: 'fk_donations_product' })
  product?: Product | null;

  @Column({ name: 'amount_sar', type: 'decimal', precision: 12, scale: 2, transformer: decimalTransformer })
  amountSar: string;

  @Column({ type: 'enum', enum: ['one_off', 'monthly', 'endowment', 'zakat'] as DonationKind[], default: 'one_off' })
  kind: DonationKind;

  @Column({ type: 'enum', enum: ['pending', 'paid', 'failed', 'refunded'] as DonationStatus[], default: 'pending' })
  status: DonationStatus;

  @Column({ type: 'varchar', length: 40 })
  provider: string;

  /** provider session / payment id */
  @Column({ name: 'provider_ref', type: 'varchar', length: 120, nullable: true })
  providerRef: string | null;

  @Column({ name: 'receipt_no', type: 'varchar', length: 40, nullable: true })
  receiptNo: string | null;

  @Column({ name: 'donor_name', type: 'varchar', length: 191, nullable: true })
  donorName: string | null;

  @Column({ name: 'donor_email', type: 'varchar', length: 191, nullable: true })
  donorEmail: string | null;

  @Column({ name: 'paid_at', type: 'datetime', precision: 3, nullable: true })
  paidAt: Date | null;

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
