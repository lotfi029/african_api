import { describe, expect, it } from 'vitest';
import { poolOptions } from './pool-options.js';
import type { Env } from '../config/env.js';

describe('poolOptions (AFRICA-PERF-1.4)', () => {
  it('sizes the pool from DB_POOL_SIZE and bounds connects, idles and the wait queue', () => {
    const opts = poolOptions({ DB_POOL_SIZE: 8 } as Env);
    expect(opts.poolSize).toBe(8);
    expect(opts.extra).toMatchObject({ connectTimeout: 10_000, enableKeepAlive: true, maxIdle: 2, idleTimeout: 30_000, waitForConnections: true });
    // Above one post-save /home burst (~17 queries x 40 requests), still finite.
    expect(opts.extra.queueLimit).toBeGreaterThan(17 * 40);
  });
});
