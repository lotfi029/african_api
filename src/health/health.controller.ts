import { Controller, Get, Res } from '@nestjs/common';
import type { Response } from 'express';
import { HealthService } from './health.service.js';
import { Public } from '../auth/decorators/public.decorator.js';

/**
 * Load balancers and monitoring can't authenticate — both routes are
 * @Public() so SessionGuard (a global guard, P6) never blocks them. Being
 * outside the api/v1 prefix (main.ts) only affects routing, not guards.
 */
@Controller('health')
export class HealthController {
  constructor(private readonly health: HealthService) {}

  /**
   * AFRICA-FIX H5: which code is running and which migration the database is
   * at, public on purpose (a 7-character sha and a filename, no secrets), so
   * a deploy that skips its migration is visible in seconds. Always 200:
   * `lastMigration` is null when the database is down.
   *
   * AFRICA-PERF-1.3: `memory` is three integers in MB (RSS, heap used, heap
   * limit): numbers only, no paths or secrets. Never cached, so it is live.
   */
  @Public()
  @Get()
  async liveness(): Promise<{
    status: string;
    commit: string;
    lastMigration: string | null;
    memory: { rssMb: number; heapUsedMb: number; heapLimitMb: number };
  }> {
    return { status: 'ok', commit: this.health.commit(), lastMigration: await this.health.lastMigration(), memory: this.health.memory() };
  }

  @Public()
  @Get('ready')
  async readiness(@Res() res: Response): Promise<void> {
    const [database, storage, schema] = await Promise.all([
      this.health.checkDatabase(),
      this.health.checkStorage(),
      this.health.schema(),
    ]);
    // AFRICA-FIX H5: code deployed before its migration (9 Oct) is `behind`
    // and fails readiness. `ahead` is fine: a code rollback leaves the
    // database legitimately newer than the code.
    const allUp = database && storage && schema.state !== 'behind';

    res.status(allUp ? 200 : 503).json({
      status: allUp ? 'ok' : 'degraded',
      checks: {
        database: database ? 'up' : 'down',
        storage: storage ? 'up' : 'down',
        schema: schema.state ?? 'unknown',
      },
      schema: { applied: schema.applied, expected: schema.expected },
      // AFRICA-FIX H2: where the storage root points, as booleans. Does not
      // change the status: a relative root works until the next deploy.
      storage: { writable: storage, ...this.health.storageLocation() },
    });
  }
}
