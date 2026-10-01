import type { User, UserRole } from '../database/entities/user.entity.js';

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
  isLocked: boolean;
  /** Doc 49 §5: true until the user changes the password an admin gave them. */
  mustChangePassword: boolean;
  /** Doc 49 §5.3: invited, password never set (resend-invite applies). Only on the admin users list and detail. */
  invitePending?: boolean;
  failedLogins: number;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

/** Never include passwordHash in an API response or an audit-log snapshot. */
export function toPublicUser(user: User): PublicUser {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    isLocked: user.isLocked,
    mustChangePassword: user.mustChangePassword,
    failedLogins: user.failedLogins,
    lastLoginAt: user.lastLoginAt,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
  };
}
