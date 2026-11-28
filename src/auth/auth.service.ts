import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { randomBytes } from 'node:crypto';
import { LRUCache } from 'lru-cache';
import { User } from '../database/entities/user.entity.js';
import { Session } from '../database/entities/session.entity.js';
import { AuthToken, type AuthTokenPurpose } from '../database/entities/auth-token.entity.js';
import { AuditLog } from '../database/entities/audit-log.entity.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { PasswordService } from './password.service.js';
import { generateSessionToken, hashToken } from './session-token.util.js';
import { computeCsrfToken } from './csrf.util.js';
import { MAIL_SERVICE, type MailServiceInterface } from '../mail/mail.service.interface.js';
import { UsersService, UNUSABLE_PASSWORD_HASH } from '../users/users.service.js';
import { toPublicUser, type PublicUser } from '../users/public-user.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import type { RequestContext } from '../common/request-context.js';
import { assertPasswordPolicy } from './password-policy.js';
import { revokeOpenTokens, revokeUserSessions } from './credentials.util.js';

const LOGIN_ATTEMPT_LIMIT = 5;
const LOGIN_ATTEMPT_WINDOW_MS = 60_000;
/**
 * B1-7: this counter used to live in the shared response CacheService — a
 * flood of junk query keys against a cached public route (`/home?x=1…600`)
 * could evict it early, silently resetting the limit, and raising
 * CACHE_TTL_SECONDS for unrelated performance reasons would have silently
 * lengthened every login lockout too. Its own bounded LRU, sized well
 * beyond anything this API's real login traffic could produce, closes both.
 */
const LOGIN_ATTEMPT_MAX_TRACKED = 10_000;
const INVITE_TOKEN_HOURS = 48;
const RESET_TOKEN_MINUTES = 60;

/**
 * Migration 025: ten failed sign-ins within 15 minutes of each other refuse
 * sign-in until 15 minutes after the last one. It used to set the admin's
 * `isLocked` flag for good, so anyone who knew an email could lock that
 * account in about two minutes and keep it locked; now it lifts on its own.
 */
export const FAILED_LOGIN_LIMIT = 10;
export const FAILED_LOGIN_WINDOW_MS = 15 * 60 * 1000;

/** Failures still counted at `now`: the count resets once the window since the last failure has passed. */
export function liveFailedLogins(user: Pick<User, 'failedLogins' | 'lastFailedLoginAt'>, now = Date.now()): number {
  if (!user.lastFailedLoginAt) return 0;
  return now - new Date(user.lastFailedLoginAt).getTime() < FAILED_LOGIN_WINDOW_MS ? user.failedLogins : 0;
}

export function isLockedOut(user: Pick<User, 'failedLogins' | 'lastFailedLoginAt'>, now = Date.now()): boolean {
  return liveFailedLogins(user, now) >= FAILED_LOGIN_LIMIT;
}

export interface LoginResult {
  token: string;
  user: PublicUser;
  csrfToken: string;
}

export interface SessionSummary {
  id: string;
  userAgent: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  isCurrent: boolean;
}

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  private readonly loginAttempts = new LRUCache<string, number>({
    max: LOGIN_ATTEMPT_MAX_TRACKED,
    ttl: LOGIN_ATTEMPT_WINDOW_MS,
  });

  constructor(
    @InjectRepository(User) private readonly userRepo: Repository<User>,
    @InjectRepository(Session) private readonly sessionRepo: Repository<Session>,
    @InjectRepository(AuthToken) private readonly authTokenRepo: Repository<AuthToken>,
    @InjectRepository(AuditLog) private readonly auditRepo: Repository<AuditLog>,
    private readonly passwordService: PasswordService,
    private readonly usersService: UsersService,
    @Inject(MAIL_SERVICE) private readonly mailService: MailServiceInterface,
    @Inject(ENV) private readonly env: Env,
  ) {}

  // -------------------------------------------------------------------
  // Login / logout
  // -------------------------------------------------------------------

  /**
   * Login writes its own audit rows directly rather than through
   * AuditInterceptor's req.auditContext mechanism: a failed login always
   * ends in a thrown 401, and the interceptor only fires on a successful
   * (next-channel) response (13-backend-build-plan.md P5) — the exact
   * opposite of when `login_failed` needs to be written.
   */
  async login(email: string, password: string, req: RequestContext): Promise<LoginResult> {
    this.checkEmailRateLimit(email);

    // passwordHash is `select: false` on the entity — opt back in explicitly,
    // the same pattern mail-transport.service.ts uses for its own secret.
    const user = await this.userRepo
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.email = :email', { email })
      .getOne();

    // B1 (timing oracle): verify against a real hash unconditionally,
    // before either branch below can return early. An unknown or locked
    // account used to skip Argon2 entirely and return in the time a single
    // indexed SELECT takes, while a known account with a wrong password
    // paid Argon2's deliberately-expensive cost — an easily measurable,
    // reliable signal for enumerating valid emails. UNUSABLE_PASSWORD_HASH
    // is guaranteed to fail verification (users.service.ts) but has the
    // same Argon2id shape and cost as a real one, so both paths now take
    // the same time regardless of which branch is about to be taken.
    const refused = !user || user.isLocked || isLockedOut(user);
    const ok = await this.passwordService.verify(user && !refused ? user.passwordHash : UNUSABLE_PASSWORD_HASH, password);

    // A failure during a lockout isn't counted, so the lockout ends 15 minutes
    // after the tenth failure however many more guesses arrive.
    if (!user || refused) {
      await this.writeAudit(user?.id ?? null, 'login_failed', user?.id ?? null, user?.name ?? email, req.ipHash);
      throw new ProblemException(401, ErrorCode.UNAUTHENTICATED, 'Invalid email or password');
    }

    if (!ok) {
      await this.registerFailedAttempt(user);
      await this.writeAudit(user.id, 'login_failed', user.id, user.name, req.ipHash);
      throw new ProblemException(401, ErrorCode.UNAUTHENTICATED, 'Invalid email or password');
    }

    user.failedLogins = 0;
    user.lastFailedLoginAt = null;
    user.lastLoginAt = new Date();
    await this.userRepo.save(user);
    this.resetEmailRateLimit(email);

    const token = generateSessionToken();
    const tokenHash = hashToken(token);
    const now = Date.now();
    const session = this.sessionRepo.create({
      userId: user.id,
      tokenHash,
      expiresAt: new Date(now + this.env.SESSION_ABSOLUTE_DAYS * 24 * 60 * 60 * 1000),
      lastSeenAt: new Date(now),
      userAgent: (req.headers['user-agent'] as string | undefined)?.slice(0, 255) ?? null,
      ipHash: req.ipHash ?? null,
    });
    await this.sessionRepo.save(session);

    await this.writeAudit(user.id, 'login', user.id, user.name, req.ipHash);

    return {
      token,
      user: toPublicUser(user),
      csrfToken: computeCsrfToken(this.env.APP_ENCRYPTION_KEY, tokenHash),
    };
  }

  async logout(sessionId: string): Promise<void> {
    await this.sessionRepo.update(sessionId, { revokedAt: new Date() });
  }

  // -------------------------------------------------------------------
  // Sessions
  // -------------------------------------------------------------------

  async listSessions(userId: string, currentSessionId: string): Promise<SessionSummary[]> {
    const sessions = await this.sessionRepo.find({
      where: { userId },
      order: { lastSeenAt: 'DESC' },
    });
    return sessions
      .filter((s) => !s.revokedAt && s.expiresAt > new Date())
      .map((s) => ({
        id: s.id,
        userAgent: s.userAgent,
        createdAt: s.createdAt,
        lastSeenAt: s.lastSeenAt,
        isCurrent: s.id === currentSessionId,
      }));
  }

  /** A user ends their own session; an admin may end any user's (FR-A-08). */
  async endSession(actorId: string, actorRole: string, targetSessionId: string): Promise<void> {
    const session = await this.sessionRepo.findOne({ where: { id: targetSessionId } });
    if (!session) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'Session not found');
    if (session.userId !== actorId && actorRole !== 'admin') {
      throw new ProblemException(403, ErrorCode.FORBIDDEN, 'You can only end your own sessions');
    }
    session.revokedAt = new Date();
    await this.sessionRepo.save(session);
  }

  async endOtherSessions(userId: string, currentSessionId: string): Promise<number> {
    return revokeUserSessions(this.sessionRepo.manager, userId, currentSessionId);
  }

  // -------------------------------------------------------------------
  // Password
  // -------------------------------------------------------------------

  /**
   * Changing a password ends every session but the current one (FR-A-08).
   * Doc 49: checked by the shared policy, and clears must_change_password.
   */
  async changePassword(userId: string, currentPassword: string, newPassword: string, currentSessionId: string): Promise<void> {
    // passwordHash is `select: false` — opt back in, same as login().
    const user = await this.userRepo
      .createQueryBuilder('u')
      .addSelect('u.passwordHash')
      .where('u.id = :id', { id: userId })
      .getOne();
    if (!user) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'User not found');

    const ok = await this.passwordService.verify(user.passwordHash, currentPassword);
    if (!ok) {
      throw new ProblemException(401, ErrorCode.UNAUTHENTICATED, 'Current password is incorrect');
    }
    assertPasswordPolicy(newPassword, user, 'newPassword');

    user.passwordHash = await this.passwordService.hash(newPassword);
    user.mustChangePassword = false;
    await this.userRepo.save(user);
    await this.endOtherSessions(userId, currentSessionId);
  }

  // -------------------------------------------------------------------
  // Invitations
  // -------------------------------------------------------------------

  async invite(inviter: PublicUser, email: string, name: string, role: 'admin' | 'editor'): Promise<PublicUser> {
    const user = await this.usersService.createInvitedUser(email, name, role);
    await this.issueInvite(user, inviter.name);
    return toPublicUser(user);
  }

  /** The invite token and the `user_invite` email — shared by invite and resend-invite (doc 49 §5.3). */
  private async issueInvite(user: User, inviterName: string): Promise<void> {
    const rawToken = randomBytes(32).toString('base64url');
    await this.authTokenRepo.save(
      this.authTokenRepo.create({
        userId: user.id,
        purpose: 'invite',
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + INVITE_TOKEN_HOURS * 60 * 60 * 1000),
      }),
    );

    const link = `${this.env.PUBLIC_BASE_URL}/admin/accept/${rawToken}`;
    await this.mailService.send({
      key: 'user_invite',
      to: user.email,
      vars: { name: user.name, inviter: inviterName, link },
      locale: 'ar',
      entity: { type: 'users', id: user.id },
    });
  }

  /**
   * Doc 49 §5.3: `POST /admin/users` in `password` mode — a working,
   * unlocked account with the password the admin typed, flagged to change
   * it at first sign-in unless the admin unticked that. The optional
   * `user_created` email only says the account exists and links to the
   * sign-in page: the password is never emailed (decision 5).
   */
  async createWithPassword(input: {
    name: string;
    email: string;
    role: 'admin' | 'editor';
    password: string;
    mustChangePassword?: boolean;
    notify?: boolean;
  }): Promise<PublicUser> {
    assertPasswordPolicy(input.password, input);
    if (await this.usersService.findByEmail(input.email)) {
      throw new ProblemException(409, ErrorCode.EMAIL_TAKEN, 'A user with that email already exists', { field: 'email' });
    }
    const user = await this.userRepo.save(
      this.userRepo.create({
        name: input.name,
        email: input.email,
        role: input.role,
        passwordHash: await this.passwordService.hash(input.password),
        mustChangePassword: input.mustChangePassword ?? true,
        isLocked: false,
        failedLogins: 0,
      }),
    );
    if (input.notify) {
      await this.mailService.send({
        key: 'user_created',
        to: user.email,
        vars: { name: user.name, loginUrl: `${this.env.PUBLIC_BASE_URL}/admin/login` },
        locale: 'ar',
        entity: { type: 'users', id: user.id },
      });
    }
    return toPublicUser(user);
  }

  /**
   * Doc 49 §5.3: an admin sets another user's password. Never your own —
   * that is change-password, which asks for the current one. Every emailed
   * invite or reset link still open for the user is killed, and (by
   * default) every session is ended. A lock is left as it is: a pending
   * invitee is never locked (createInvitedUser), so the only locks are
   * deliberate ones (an admin, or ten failed sign-ins), and lifting those
   * is PATCH /admin/users/:id's job.
   */
  async setPasswordByAdmin(
    actorId: string,
    targetId: string,
    input: { password: string; mustChangePassword?: boolean; revokeSessions?: boolean },
  ): Promise<{ user: PublicUser; revokedSessions: number }> {
    if (actorId === targetId) {
      throw new ProblemException(403, ErrorCode.FORBIDDEN, 'Use change-password to change your own password');
    }
    return this.userRepo.manager.transaction(async (manager) => {
      const user = await manager.createQueryBuilder(User, 'u').setLock('pessimistic_write').where('u.id = :id', { id: targetId }).getOne();
      if (!user) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'User not found');
      assertPasswordPolicy(input.password, user);
      user.passwordHash = await this.passwordService.hash(input.password);
      user.mustChangePassword = input.mustChangePassword ?? true;
      user.failedLogins = 0;
      user.lastFailedLoginAt = null;
      await manager.save(user);
      await revokeOpenTokens(manager, user.id);
      const revokedSessions = input.revokeSessions === false ? 0 : await revokeUserSessions(manager, user.id);
      return { user: toPublicUser(user), revokedSessions };
    });
  }

  /** Doc 49 §5.3: a fresh invite link for someone who never accepted; the old link stops working. */
  async resendInvite(inviter: PublicUser, targetId: string): Promise<PublicUser> {
    const user = await this.userRepo.createQueryBuilder('u').addSelect('u.passwordHash').where('u.id = :id', { id: targetId }).getOne();
    if (!user) throw new ProblemException(404, ErrorCode.NOT_FOUND, 'User not found');
    if (user.passwordHash !== UNUSABLE_PASSWORD_HASH) {
      throw new ProblemException(409, ErrorCode.ALREADY_ACTIVE, 'This user has already set a password');
    }
    await revokeOpenTokens(this.authTokenRepo.manager, user.id, 'invite');
    await this.issueInvite(user, inviter.name);
    return toPublicUser(user);
  }

  async acceptInvite(rawToken: string, newPassword: string): Promise<PublicUser> {
    // Doc 49: the policy is checked inside the token transaction, so a weak
    // password leaves the link usable for a second try.
    const user = await this.consumeToken(rawToken, 'invite', (u) => assertPasswordPolicy(newPassword, u));
    user.passwordHash = await this.passwordService.hash(newPassword);
    user.mustChangePassword = false;
    // Migration 025: no longer clears isLocked — an admin's lock is lifted
    // only by an admin, and consumeToken refuses a locked account.
    await this.userRepo.save(user);
    return toPublicUser(user);
  }

  // -------------------------------------------------------------------
  // Forgot / reset
  // -------------------------------------------------------------------

  /** The response is identical whether or not the email exists (FR-A-10) — never used to enumerate staff. */
  async forgotPassword(email: string): Promise<void> {
    const user = await this.userRepo.findOne({ where: { email } });
    // Migration 025: an admin-locked account gets no link (and the same
    // silent response), so a reset can't undo the lock.
    if (!user || user.isLocked) return;

    // Only the newest reset link works; earlier ones stop when a new one is sent.
    await revokeOpenTokens(this.authTokenRepo.manager, user.id, 'reset');
    const rawToken = randomBytes(32).toString('base64url');
    await this.authTokenRepo.save(
      this.authTokenRepo.create({
        userId: user.id,
        purpose: 'reset',
        tokenHash: hashToken(rawToken),
        expiresAt: new Date(Date.now() + RESET_TOKEN_MINUTES * 60 * 1000),
      }),
    );

    const link = `${this.env.PUBLIC_BASE_URL}/admin/reset/${rawToken}`;
    await this.mailService.send({
      key: 'password_reset',
      to: user.email,
      vars: { name: user.name, link },
      locale: 'ar',
      entity: { type: 'users', id: user.id },
    });
  }

  async resetPassword(rawToken: string, newPassword: string): Promise<PublicUser> {
    const user = await this.consumeToken(rawToken, 'reset', (u) => assertPasswordPolicy(newPassword, u));
    user.passwordHash = await this.passwordService.hash(newPassword);
    user.mustChangePassword = false;
    // M1, revised by migration 025: a completed reset proves mailbox control,
    // so it ends a failed-sign-in lockout at once. It never lifts an admin's
    // lock — consumeToken refuses a locked account before getting here.
    user.failedLogins = 0;
    user.lastFailedLoginAt = null;
    await this.userRepo.save(user);
    await revokeUserSessions(this.sessionRepo.manager, user.id);
    return toPublicUser(user);
  }

  // -------------------------------------------------------------------
  // Internals
  // -------------------------------------------------------------------

  /**
   * Single-use: the password write and `used_at` land in the same transaction.
   * `check` runs before the token is spent — throwing there (a weak
   * password) rolls back and leaves the link usable.
   */
  private async consumeToken(rawToken: string, purpose: AuthTokenPurpose, check?: (user: User) => void): Promise<User> {
    const tokenHash = hashToken(rawToken);
    return this.authTokenRepo.manager.transaction(async (manager) => {
      const authToken = await manager
        .createQueryBuilder(AuthToken, 't')
        .setLock('pessimistic_write')
        .where('t.token_hash = :tokenHash', { tokenHash })
        .andWhere('t.purpose = :purpose', { purpose })
        .andWhere('t.used_at IS NULL')
        .andWhere('t.expires_at > NOW()')
        .getOne();

      if (!authToken) {
        throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'This link is invalid or has expired');
      }

      const user = await manager.findOne(User, { where: { id: authToken.userId } });
      // Migration 025: an admin-locked account's links are revoked when it is
      // locked; this also covers a link issued before that change shipped.
      if (!user || user.isLocked) {
        throw new ProblemException(400, ErrorCode.VALIDATION_FAILED, 'This link is invalid or has expired');
      }

      check?.(user);
      authToken.usedAt = new Date();
      await manager.save(authToken);

      return user;
    });
  }

  /** Migration 025: counts within the rolling window and never sets isLocked (that is the admin's lock). */
  private async registerFailedAttempt(user: User): Promise<void> {
    const now = Date.now();
    user.failedLogins = liveFailedLogins(user, now) + 1;
    user.lastFailedLoginAt = new Date(now);
    await this.userRepo.save(user);

    // Reaching the limit still ends every session, as the old lock did.
    if (user.failedLogins === FAILED_LOGIN_LIMIT) {
      await revokeUserSessions(this.sessionRepo.manager, user.id);
    }
  }

  private async writeAudit(
    actorId: string | null,
    action: 'login' | 'login_failed',
    entityId: string | null,
    entityLabel: string | null,
    ipHash?: string | null,
  ): Promise<void> {
    try {
      await this.auditRepo.insert({
        actorId,
        action,
        entityType: 'users',
        entityId,
        entityLabel,
        diff: null,
        ipHash: ipHash ?? null,
      });
    } catch (err) {
      this.logger.error('Failed to write login audit row', err instanceof Error ? err.stack : String(err));
    }
  }

  /** 5/min per email (throttled per-IP separately, via @Throttle on the route). */
  private checkEmailRateLimit(email: string): void {
    const key = email.toLowerCase();
    const attempts = this.loginAttempts.get(key) ?? 0;
    if (attempts >= LOGIN_ATTEMPT_LIMIT) {
      throw new ProblemException(429, ErrorCode.RATE_LIMITED, 'Too many login attempts for this account — try again shortly');
    }
    this.loginAttempts.set(key, attempts + 1);
  }

  /**
   * Called unconditionally at the top of `login()`, before the password is
   * even checked (so the limiter itself can't be used to brute-force
   * timing) — which means a *successful* sign-in had already incremented
   * this counter with no way to bring it back down. Five correct
   * sign-ins in a row used to be indistinguishable from five guesses.
   */
  private resetEmailRateLimit(email: string): void {
    this.loginAttempts.delete(email.toLowerCase());
  }
}
