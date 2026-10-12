import type { Env } from '../config/env.js';

/**
 * AFRICA-PERF-1.4: the mysql2 pool, shared by the app (database.module.ts)
 * and the CLI DataSource (data-source.ts) so both behave the same. TypeORM's
 * defaults were 10 connections, an unbounded wait queue, no keep-alive and no
 * idle timeout: a dead connect hung for ~2 minutes, idle sockets were dropped
 * silently, and a burst of requests queued without limit.
 */
export function poolOptions(env: Env) {
  return {
    poolSize: env.DB_POOL_SIZE,
    extra: {
      connectTimeout: 10_000, // fail a dead connect in 10 s, not ~2 min
      enableKeepAlive: true, // stop idle sockets being dropped silently
      keepAliveInitialDelay: 10_000,
      maxIdle: 2, // close spare connections
      idleTimeout: 30_000,
      waitForConnections: true,
      // Bounded, but well above a real burst: one uncached /home runs ~17
      // queries at once, so 40 visitors after a save queue ~680. At 50 (the
      // first draft) that burst got 500s instead of slow answers (smoke #3).
      queueLimit: 1000,
    },
  };
}
