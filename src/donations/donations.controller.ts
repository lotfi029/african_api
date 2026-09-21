import { Body, Controller, Get, Inject, Post, Query } from '@nestjs/common';
import { ApiCookieAuth, ApiQuery } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { Public } from '../auth/decorators/public.decorator.js';
import { Roles } from '../auth/decorators/roles.decorator.js';
import { ProblemException } from '../common/problem-details/problem.exception.js';
import { ErrorCode } from '../common/problem-details/error-codes.js';
import { readPageLimit } from '../common/query/list-params.js';
import { ENV } from '../config/env.tokens.js';
import type { Env } from '../config/env.js';
import { Donation } from '../database/entities/donation.entity.js';

const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 100;

/**
 * FR-D-05 (7.3): "until a provider is connected, the donate action must be
 * hidden by configuration flag rather than shipped as a mock." Before this,
 * `assertEnabled()` read the flag only as `void this.env.FEATURE_DONATIONS`
 * and threw unconditionally regardless of its value — the flag controlled
 * nothing, and no endpoint told the frontend whether donations were on, so
 * the only way to honour FR-D-05 was to hardcode the switch in the client,
 * which is what the frontend did. `assertEnabled` now actually branches:
 * disabled is `FEATURE_DISABLED` (503, "not offered here"), enabled-but-
 * unbuilt is `NOT_IMPLEMENTED` (501, "offered but not working yet") — two
 * genuinely different states for an operator to distinguish once a real
 * integration exists and the flag starts doing something. `features.
 * donations` on `GET /home` (home.service.ts) is what lets the client
 * obey the same switch instead of its own hardcoded one.
 *
 * `@Throttle` added at the class level — this was the one public
 * controller with neither an explicit throttle nor `@SkipThrottle()`
 * (falling through to the global 100/min default by accident rather than
 * decision). A donation-adjacent endpoint deserves its own explicit limit
 * even while it does nothing but refuse.
 */
@Controller('donations')
@Throttle({ default: { limit: 10, ttl: 60_000 } })
export class DonationsController {
  constructor(@Inject(ENV) private readonly env: Env) {}

  @Public()
  @Post('intent')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  intent(@Body() _body: unknown): never {
    this.assertEnabled();
  }

  @Public()
  @Post('webhook')
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  webhook(@Body() _body: unknown): never {
    this.assertEnabled();
  }

  private assertEnabled(): never {
    if (!this.env.FEATURE_DONATIONS) {
      throw new ProblemException(503, ErrorCode.FEATURE_DISABLED, 'Donations are not available on this deployment');
    }
    // The flag is on, but there is still no payment provider behind this
    // route — a payment integration cannot be finished and tested in the
    // same session as everything else (13-backend-build-plan.md).
    throw new ProblemException(501, ErrorCode.NOT_IMPLEMENTED, 'Donations are enabled but the payment integration is not built yet');
  }
}

/**
 * Read-only — 11-architecture.md §3 lists `GET /donations` under the admin
 * surface; there's nothing to write until the integration exists.
 *
 * M4/5.1: had no `@Roles` at all, so every editor could read donor names,
 * emails and amounts — financial PII with no editorial workflow attached
 * (unlike `/admin/submissions`, which stays editor-accessible per FR-A-02
 * because editors genuinely triage that inbox).
 */
@Controller('admin/donations')
@Roles('admin')
@ApiCookieAuth()
export class AdminDonationsController {
  constructor(@InjectRepository(Donation) private readonly repo: Repository<Donation>) {}

  @ApiQuery({ name: 'page', required: false, type: String })
  @ApiQuery({ name: 'limit', required: false, type: String })
  @Get()
  async list(@Query() query: Record<string, unknown>) {
    // H1: clamp the computed offset, not just the page number.
    const { page, limit, offset, beyondMaxOffset } = readPageLimit(query, { defaultLimit: DEFAULT_LIMIT, maxLimit: MAX_LIMIT });
    // 30-backend-finishing-prompt.md §2.5 (task 5): report the real total
    // even past the last real page — see audit.controller.ts's identical
    // comment.
    if (beyondMaxOffset) {
      const total = await this.repo.count();
      return { data: [], total, page, limit };
    }

    const [data, total] = await this.repo.findAndCount({
      order: { createdAt: 'DESC' },
      skip: offset,
      take: limit,
    });
    return { data, total, page, limit };
  }
}
