import type { EntityManager } from 'typeorm';
import { Session } from '../database/entities/session.entity.js';
import { AuthToken, type AuthTokenPurpose } from '../database/entities/auth-token.entity.js';

/**
 * Signs a user out everywhere (every live session revoked), optionally
 * keeping one — change-password keeps the session it was made from. Was
 * four copies of the same query (lock, failed-login lockout, reset,
 * end-other-sessions) before doc 49 added a fifth (admin sets a password).
 * Returns how many sessions were ended.
 */
export async function revokeUserSessions(manager: EntityManager, userId: string, exceptSessionId?: string): Promise<number> {
  const query = manager
    .createQueryBuilder()
    .update(Session)
    .set({ revokedAt: () => 'CURRENT_TIMESTAMP(3)' })
    .where('user_id = :userId', { userId })
    .andWhere('revoked_at IS NULL');
  if (exceptSessionId) query.andWhere('id != :exceptSessionId', { exceptSessionId });
  const result = await query.execute();
  return result.affected ?? 0;
}

/**
 * Doc 49 §5.3: makes every still-usable emailed link for this user dead —
 * an admin setting the password, or re-sending an invite, must leave no
 * older link that could set a different one. Same mechanism as a consumed
 * token (`used_at` set), so `consumeToken` needs no change.
 */
export async function revokeOpenTokens(manager: EntityManager, userId: string, purpose?: AuthTokenPurpose): Promise<number> {
  const query = manager
    .createQueryBuilder()
    .update(AuthToken)
    .set({ usedAt: () => 'CURRENT_TIMESTAMP(3)' })
    .where('user_id = :userId', { userId })
    .andWhere('used_at IS NULL');
  if (purpose) query.andWhere('purpose = :purpose', { purpose });
  const result = await query.execute();
  return result.affected ?? 0;
}
