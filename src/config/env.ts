import { z } from 'zod';

/**
 * Typed environment config (11-architecture.md §6, 13-backend-build-plan.md P1).
 * Parsed once at boot; the process exits on a missing or malformed value.
 * No JWT_SECRET (sessions are server-side, D-06) and no SMTP_* (mail is
 * configured in the dashboard, D-11).
 */
/**
 * One connection string instead of five DB_* variables:
 *   mysql://user:password@host:3306/database
 * `mariadb://` is accepted too; the port defaults to 3306. Characters in the
 * user or password that mean something in a URL (@ : / ? # % …) must be
 * percent-encoded — `encodeURIComponent(password)` gives the right form.
 * scripts/lib/database-url.mjs is the same parser for the plain-node scripts.
 */
export interface DbConfig {
  host: string;
  port: number;
  user: string;
  password: string;
  database: string;
}

const databaseUrl = z
  .string()
  .min(1)
  .transform((raw, ctx): DbConfig => {
    let url: URL;
    try {
      url = new URL(raw);
    } catch {
      ctx.addIssue({ code: 'custom', message: 'not a valid URL (mysql://user:password@host:3306/database)' });
      return z.NEVER;
    }
    if (url.protocol !== 'mysql:' && url.protocol !== 'mariadb:') {
      ctx.addIssue({ code: 'custom', message: 'must start with mysql:// or mariadb://' });
      return z.NEVER;
    }
    const database = decodeURIComponent(url.pathname.replace(/^\//, ''));
    if (!url.hostname || !url.username || !database) {
      ctx.addIssue({ code: 'custom', message: 'needs a user, a host and a database name' });
      return z.NEVER;
    }
    return {
      // URL keeps the brackets on an IPv6 host ([::1]); the driver wants it bare.
      host: url.hostname.replace(/^\[|\]$/g, ''),
      port: url.port ? Number(url.port) : 3306,
      user: decodeURIComponent(url.username),
      password: decodeURIComponent(url.password),
      database,
    };
  });

function boolFromString(defaultValue: 'true' | 'false') {
  return z
    .enum(['true', 'false'])
    .default(defaultValue)
    .transform((v) => v === 'true');
}

const envSchema = z.object({
  // No default (B0-1): two security behaviours key off this — the session
  // cookie's `secure` flag (auth.controller.ts) and the dev password fixup
  // (bootstrap.service.ts). A deploy that forgot to set it used to fall
  // through to 'development' and silently get both wrong; now it's a
  // startup error instead.
  NODE_ENV: z.enum(['development', 'test', 'staging', 'production']),
  PORT: z.coerce.number().int().positive().default(3000),

  DATABASE_URL: databaseUrl,
  // AFRICA-PERF-1.4: keep it below the server's max_user_connections (or max_connections).
  DB_POOL_SIZE: z.coerce.number().int().min(2).max(20).default(8),

  SESSION_COOKIE_NAME: z.string().min(1).default('ha_sid'),
  SESSION_IDLE_HOURS: z.coerce.number().positive().default(8),
  SESSION_ABSOLUTE_DAYS: z.coerce.number().positive().default(30),

  // 32 raw bytes, base64-encoded — encrypts the stored SMTP password (AES-256-GCM).
  // PERMANENT: rotating it makes the stored password unreadable (trap 10).
  APP_ENCRYPTION_KEY: z
    .string()
    .min(1)
    .refine((v) => {
      try {
        return Buffer.from(v, 'base64').length === 32;
      } catch {
        return false;
      }
    }, 'APP_ENCRYPTION_KEY must be 32 bytes, base64-encoded'),

  // B3-4: STORAGE_DRIVER (a single-member 'disk' enum with no code ever
  // switching on it) and PUBLIC_FILE_BASE (never read — FilesController's
  // path is the compile-time literal 'files', which a NestJS @Controller()
  // decorator can't take from an injected env value anyway) were both
  // validated at boot and dead. Removed rather than wired up — building a
  // real storage-driver abstraction for a single implementation isn't a
  // remediation-scope change.
  STORAGE_ROOT: z.string().min(1).default('./var/assets'),

  BOOTSTRAP_ADMIN_EMAIL: z.string().email(),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().min(8),

  IP_HASH_SALT: z.string().min(1),
  CORS_ORIGINS: z.string().min(1),
  PUBLIC_BASE_URL: z.string().url(),

  CACHE_TTL_SECONDS: z.coerce.number().positive().default(60),
  CACHE_MAX_ENTRIES: z.coerce.number().positive().default(500),

  FEATURE_DONATIONS: boolFromString('false'),
  // B3-4: now actually read (library-public.controller.ts) — was validated
  // at boot and never consumed; `?q=` search worked regardless of its value.
  FEATURE_LIBRARY_SEARCH: boolFromString('true'),
  // FEATURE_PODCAST_RSS removed (B3-4): no RSS route exists anywhere in
  // src/ to gate. Building a podcast RSS feed is a real feature, not a
  // wire-up — out of scope for this pass. Re-add the flag when that
  // feature is actually built.

  /**
   * B0-1/B0-6: lets BootstrapService turn a pending invitee's placeholder
   * hash (UNUSABLE_PASSWORD_HASH) into BOOTSTRAP_ADMIN_PASSWORD, for local
   * and staging convenience. Deliberately an explicit opt-in rather than
   * "not production" — the failure mode of getting this wrong is a known
   * password on a real account. Refused outright when NODE_ENV=production
   * (see the superRefine below), so the two can never be combined even if
   * a deploy's env is copied carelessly.
   */
  ALLOW_DEV_PASSWORD_FIXUP: boolFromString('false'),
}).superRefine((v, ctx) => {
  if (v.NODE_ENV === 'production' && v.ALLOW_DEV_PASSWORD_FIXUP) {
    ctx.addIssue({
      code: 'custom',
      path: ['ALLOW_DEV_PASSWORD_FIXUP'],
      message: 'ALLOW_DEV_PASSWORD_FIXUP must be false when NODE_ENV=production',
    });
  }
});

export type Env = z.infer<typeof envSchema>;

let cached: Env | undefined;

/** Parses and validates process.env once. Exits the process on failure. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  if (cached) return cached;

  const result = envSchema.safeParse(source);
  if (!result.success) {
    // eslint-disable-next-line no-console
    console.error('Invalid environment configuration:');
    for (const issue of result.error.issues) {
      // eslint-disable-next-line no-console
      console.error(`  - ${issue.path.join('.')}: ${issue.message}`);
    }
    process.exit(1);
  }

  cached = result.data;
  return cached;
}

export function corsOrigins(env: Env): string[] {
  return env.CORS_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}
