import { describe, expect, it, vi } from 'vitest';
import type { ExecutionContext } from '@nestjs/common';
import type { Reflector } from '@nestjs/core';
import type { Repository } from 'typeorm';
import { SessionGuard } from './session.guard.js';
import { IS_PUBLIC_KEY } from '../decorators/public.decorator.js';
import { LAZY_SESSION_KEY } from '../decorators/lazy-session.decorator.js';
import type { Session } from '../../database/entities/session.entity.js';
import type { Env } from '../../config/env.js';
import type { RequestContext } from '../../common/request-context.js';

// AFRICA-PERF-2.1: on a @LazySession() public route the session query runs
// only when the handler asks, and at most once per request.
function setup(meta: Record<string, boolean>) {
  const getOne = vi.fn(async () => ({ id: 's1', lastSeenAt: new Date(), user: { id: 'u1', role: 'admin', mustChangePassword: false } }));
  const qb = { innerJoinAndSelect: () => qb, where: () => qb, andWhere: () => qb, getOne };
  const repo = { createQueryBuilder: () => qb } as unknown as Repository<Session>;
  const reflector = { getAllAndOverride: (key: string) => meta[key] ?? false } as unknown as Reflector;
  const guard = new SessionGuard(reflector, repo, { SESSION_COOKIE_NAME: 'ha_sid', SESSION_IDLE_HOURS: 8 } as Env);
  const req = { cookies: { ha_sid: 'token' } } as unknown as RequestContext;
  const ctx = { getHandler: () => null, getClass: () => null, switchToHttp: () => ({ getRequest: () => req }) } as unknown as ExecutionContext;
  return { guard, req, ctx, getOne };
}

describe('SessionGuard lazy sessions', () => {
  it('defers the lookup on a lazy public route, and runs it once however often it is asked', async () => {
    const { guard, req, ctx, getOne } = setup({ [IS_PUBLIC_KEY]: true, [LAZY_SESSION_KEY]: true });
    await expect(guard.canActivate(ctx)).resolves.toBe(true);
    expect(getOne).not.toHaveBeenCalled();
    expect(req.user).toBeUndefined();

    await Promise.all([req.resolveSession!(), req.resolveSession!()]);
    await req.resolveSession!();
    expect(getOne).toHaveBeenCalledOnce();
    expect(req.user?.id).toBe('u1');
  });

  it('still resolves eagerly on an ordinary public route', async () => {
    const { guard, req, ctx, getOne } = setup({ [IS_PUBLIC_KEY]: true });
    await guard.canActivate(ctx);
    expect(getOne).toHaveBeenCalledOnce();
    expect(req.resolveSession).toBeUndefined();
    expect(req.user?.id).toBe('u1');
  });
});
