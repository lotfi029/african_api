import { Body, Controller, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiCookieAuth } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthService } from './auth.service.js';
import { Roles } from './decorators/roles.decorator.js';
import { CreateUserDto, SetUserPasswordDto, type CreateUserInput } from './dto/admin-users.dto.js';
import { UsersService } from '../users/users.service.js';
import { toPublicUser, type PublicUser } from '../users/public-user.js';
import { auditUser } from '../users/audit-user.js';
import type { RequestContext } from '../common/request-context.js';

/** Doc 49 §5.3: account writes share one per-IP budget per route, on top of the global 100/min. */
export const ACCOUNT_WRITE_THROTTLE = { default: { limit: 10, ttl: 60_000 } };

/**
 * Doc 49 §5: an admin creates an account (with a password, or by invite),
 * sets another user's password, or re-sends an invite. Lives in AuthModule
 * beside AuthController because it needs AuthService (tokens, hashing,
 * mail); the read/update/delete routes for the same `admin/users` prefix
 * stay in users.controller.ts. Audit rows record picked fields only
 * (auditUser) — never a password or hash.
 */
@Controller('admin/users')
@Roles('admin')
@ApiCookieAuth()
export class AdminUsersController {
  constructor(
    private readonly authService: AuthService,
    private readonly usersService: UsersService,
  ) {}

  @Throttle(ACCOUNT_WRITE_THROTTLE)
  @Post()
  async create(@Body() body: CreateUserDto, @Req() req: RequestContext): Promise<PublicUser> {
    const dto = body as CreateUserInput;
    let created: PublicUser;
    if (dto.mode === 'invite') {
      const inviter = toPublicUser(await this.usersService.findById(req.user!.id));
      created = await this.authService.invite(inviter, dto.email, dto.name, dto.role);
    } else {
      created = await this.authService.createWithPassword(dto);
    }
    req.auditContext = {
      action: 'create',
      entityType: 'users',
      entityId: created.id,
      entityLabel: dto.mode === 'invite' ? 'Created (invite)' : 'Created (password)',
      after: auditUser(created, { mode: dto.mode, ...(dto.mode === 'password' ? { notify: dto.notify ?? false } : {}) }),
    };
    return created;
  }

  @Throttle(ACCOUNT_WRITE_THROTTLE)
  @HttpCode(200)
  @Post(':id/password')
  async setPassword(@Param('id') id: string, @Body() dto: SetUserPasswordDto, @Req() req: RequestContext): Promise<PublicUser & { revokedSessions: number }> {
    const { user, revokedSessions } = await this.authService.setPasswordByAdmin(req.user!.id, id, dto);
    req.auditContext = {
      action: 'update',
      entityType: 'users',
      entityId: id,
      entityLabel: 'Password set by admin',
      after: auditUser(user, { revokeSessions: dto.revokeSessions !== false, revokedSessions }),
    };
    return { ...user, revokedSessions };
  }

  @Throttle(ACCOUNT_WRITE_THROTTLE)
  @HttpCode(200)
  @Post(':id/resend-invite')
  async resendInvite(@Param('id') id: string, @Req() req: RequestContext): Promise<PublicUser> {
    const inviter = toPublicUser(await this.usersService.findById(req.user!.id));
    const user = await this.authService.resendInvite(inviter, id);
    req.auditContext = { action: 'update', entityType: 'users', entityId: id, entityLabel: 'Invite resent', after: auditUser(user) };
    return user;
  }
}
