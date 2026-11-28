import { Column, CreateDateColumn, Entity, PrimaryGeneratedColumn, Unique, UpdateDateColumn } from 'typeorm';

export type UserRole = 'admin' | 'editor';

@Entity('users')
@Unique('uq_users_email', ['email'])
export class User {
  @PrimaryGeneratedColumn({ type: 'bigint', unsigned: true })
  id: string;

  @Column({ type: 'varchar', length: 120 })
  name: string;

  @Column({ type: 'varchar', length: 191 })
  email: string;

  /**
   * Argon2id. `select: false` keeps it out of every response and every
   * audit-log snapshot by default — the two call sites that genuinely need
   * it (login, change-password) opt back in with `.addSelect('u.passwordHash')`
   * on a query builder, the same way mail-settings.entity.ts does for its
   * own secret (`passwordEncrypted`). A plain `save()` or a `WHERE` on this
   * column is unaffected: TypeORM only omits `undefined` properties from
   * the generated UPDATE, and WHERE never needs the column selected.
   */
  @Column({ name: 'password_hash', type: 'varchar', length: 255, select: false })
  passwordHash: string;

  @Column({ type: 'enum', enum: ['admin', 'editor'] as UserRole[], default: 'editor' })
  role: UserRole;

  /**
   * Migration 025: set only by an admin. Emailed reset and invite links refuse
   * a locked account. Failed sign-ins never set this — see `lastFailedLoginAt`.
   */
  @Column({ name: 'is_locked', type: 'boolean', default: false })
  isLocked: boolean;

  /** Doc 49 §5: set when an admin creates the account (or sets its password); every admin route but me/logout/change-password answers 403 until the user changes it. */
  @Column({ name: 'must_change_password', type: 'boolean', default: false })
  mustChangePassword: boolean;

  @Column({ name: 'failed_logins', type: 'smallint', unsigned: true, default: 0 })
  failedLogins: number;

  /**
   * Migration 025: the last failed sign-in. `failedLogins` counts failures in
   * a rolling window from here; at the limit the account is refused sign-in
   * until the window has passed (auth.service.ts `isLockedOut`).
   */
  @Column({ name: 'last_failed_login_at', type: 'datetime', precision: 3, nullable: true })
  lastFailedLoginAt: Date | null;

  @Column({ name: 'last_login_at', type: 'datetime', precision: 3, nullable: true })
  lastLoginAt: Date | null;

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
