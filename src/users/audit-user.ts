import type { PublicUser } from './public-user.js';

/**
 * Doc 49 §5.3: what an audit row records about a user — an explicit pick,
 * never the entity or the request body, so no password, hash or token can
 * reach `audit_log.diff` through a later field addition. `extra` carries the
 * action's own facts (mode, revokeSessions); callers never pass secrets.
 */
export function auditUser(user: PublicUser, extra: Record<string, string | number | boolean> = {}) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role,
    isLocked: user.isLocked,
    mustChangePassword: user.mustChangePassword,
    ...extra,
  };
}
