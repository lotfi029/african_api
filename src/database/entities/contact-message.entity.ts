import { Column, CreateDateColumn, Entity, Index, JoinColumn, ManyToOne, PrimaryGeneratedColumn } from 'typeorm';
import { User } from './user.entity.js';

export type ContactMessageStatus = 'new' | 'handled' | 'spam';
export type ContactMessageType = 'enquiry' | 'complaint' | 'suggestion';

@Entity('contact_messages')
@Index('ix_msgs_inbox', ['status', 'createdAt'])
export class ContactMessage {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ name: 'full_name', type: 'varchar', length: 191 })
  fullName: string;

  @Column({ type: 'varchar', length: 191 })
  email: string;

  @Column({ type: 'varchar', length: 40, nullable: true })
  phone: string | null;

  /** Doc 45 §E3 (migration 010) */
  @Column({ name: 'message_type', type: 'enum', enum: ['enquiry', 'complaint', 'suggestion'] as ContactMessageType[], default: 'enquiry' })
  messageType: ContactMessageType;

  @Column({ type: 'text' })
  message: string;

  @Column({ type: 'enum', enum: ['new', 'handled', 'spam'] as ContactMessageStatus[], default: 'new' })
  status: ContactMessageStatus;

  @Column({ name: 'handled_by', type: 'bigint', unsigned: true, nullable: true })
  handledBy: string | null;

  @ManyToOne(() => User, { onDelete: 'SET NULL', nullable: true })
  @JoinColumn({ name: 'handled_by', foreignKeyConstraintName: 'fk_msgs_user' })
  handler?: User | null;

  @Column({ name: 'handled_at', type: 'datetime', precision: 3, nullable: true })
  handledAt: Date | null;

  /** hashed, never the raw address */
  @Column({ name: 'ip_hash', type: 'char', length: 64, nullable: true })
  ipHash: string | null;

  @Column({ name: 'user_agent', type: 'varchar', length: 255, nullable: true })
  userAgent: string | null;

  @CreateDateColumn({ name: 'created_at', type: 'datetime', precision: 3, default: () => 'CURRENT_TIMESTAMP(3)' })
  createdAt: Date;
}
