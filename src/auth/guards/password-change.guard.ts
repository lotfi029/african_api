import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { ALLOW_DURING_PASSWORD_CHANGE_KEY } from '../decorators/allow-during-password-change.decorator.js';
import { ProblemException } from '../../common/problem-details/problem.exception.js';
import { ErrorCode } from '../../common/problem-details/error-codes.js';
import type { RequestContext } from '../../common/request-context.js';

/**
 * Doc 49 §5.3: an account an admin created (or gave a password to) with
 * "must change password" can sign in, but until it changes the password
 * every authenticated route answers 403 PASSWORD_CHANGE_REQUIRED, except
 * those marked @AllowDuringPasswordChange(). Runs after SessionGuard, which
 * sets `req.user.mustChangePassword`. A @Public() route is never blocked —
 * it never requires a session in the first place.
 */
@Injectable()
export class PasswordChangeGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<RequestContext>();
    if (!req.user?.mustChangePassword) return true;
    const targets = [context.getHandler(), context.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, targets)) return true;
    if (this.reflector.getAllAndOverride<boolean>(ALLOW_DURING_PASSWORD_CHANGE_KEY, targets)) return true;
    throw new ProblemException(403, ErrorCode.PASSWORD_CHANGE_REQUIRED, 'Change your password to continue');
  }
}
