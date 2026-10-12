import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtemp, utimes, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import type { Repository } from 'typeorm';
import { Logger } from '@nestjs/common';
import { MaintenanceService } from './maintenance.service.js';
import type { CacheService } from '../cache/cache.service.js';
import type { Env } from '../config/env.js';

// AFRICA-PERF-3.2: a missed 3 AM run is caught up two minutes after boot.
async function service(record: 'none' | 'fresh' | 'stale') {
  const root = await mkdtemp(path.join(tmpdir(), 'maint-'));
  const file = path.join(root, '.maintenance-last-run');
  if (record !== 'none') {
    await writeFile(file, 'x');
    if (record === 'stale') {
      const old = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await utimes(file, old, old);
    }
  }
  const repo = {} as Repository<never>;
  const svc = new MaintenanceService(repo, repo, repo, repo, repo, {} as CacheService, { STORAGE_ROOT: root } as Env);
  const run = vi.spyOn(svc, 'runNightlyJob').mockResolvedValue();
  return { svc, run };
}

describe('MaintenanceService catch-up', () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  for (const [record, expected] of [['none', 1], ['stale', 1], ['fresh', 0]] as const) {
    it(`runs ${expected ? 'once' : 'not at all'} 2 min after boot when the last run is ${record}`, async () => {
      vi.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
      const { svc, run } = await service(record);
      vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
      svc.onApplicationBootstrap();
      await vi.waitFor(async () => {
        await Promise.resolve();
        vi.advanceTimersByTime(2 * 60 * 1000);
        if (expected) expect(run).toHaveBeenCalled();
      });
      vi.advanceTimersByTime(10 * 60 * 1000);
      expect(run).toHaveBeenCalledTimes(expected);
      svc.onModuleDestroy();
    });
  }
});
