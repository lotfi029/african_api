import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';

export type LanguageDirection = 'ltr' | 'rtl';

/** اختر لغتك */
@Entity('languages')
@Unique('uq_lang_code', ['code'])
@Index('ix_lang_order', ['isPublished', 'sortOrder'])
export class Language {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  /** ha, am, ar, sw, yo, om, en, fr, pt */
  @Column({ type: 'varchar', length: 5 })
  code: string;

  @Column({ name: 'name_ar', type: 'varchar', length: 120 })
  nameAr: string;

  @Column({ name: 'name_en', type: 'varchar', length: 120, nullable: true })
  nameEn: string | null;

  /** Hausa, አማርኛ, Kiswahili … */
  @Column({ name: 'native_name', type: 'varchar', length: 120 })
  nativeName: string;

  @Column({ type: 'enum', enum: ['ltr', 'rtl'] as LanguageDirection[], default: 'ltr' })
  direction: LanguageDirection;

  @Column({ type: 'varchar', length: 255, nullable: true })
  url: string | null;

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
