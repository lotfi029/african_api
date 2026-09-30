// scripts/lib/prod-env.mjs — environment and database connection for the
// scripts that run from a developer machine against a real deployment
// (doc 43: verify-production-041, audit-production-content,
// backfill-sanitize-originals).
//
// Where the credentials come from, in order:
//   1. the process environment (always wins — dotenv never overrides it);
//   2. the file named by DOTENV_CONFIG_PATH, if set;
//   3. otherwise .env.production.local at the repo root (git-ignored).
// Never the repo's plain `.env`: that is the local dev file, and on
// 29 Sep 2026 a dev `.env` pointing at production is how the dev fixture
// reached the live database. Keeping production credentials in their own,
// explicitly named file is what makes "which database am I talking to?"
// answerable by looking at the command.

import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';

export const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

/** Loads the credentials file (see the header). Returns the path it read, or null. */
export function loadProdEnv() {
  const file = process.env.DOTENV_CONFIG_PATH ?? path.join(REPO_ROOT, '.env.production.local');
  if (!existsSync(file)) return null;
  dotenv.config({ path: file, quiet: true });
  return file;
}

// `allowEmpty` is for DB_PASSWORD only (same rule as import-production-db.mjs).
export function env(name, { fallback, allowEmpty = false } = {}) {
  const value = process.env[name] ?? fallback;
  if (value === undefined || (value === '' && !allowEmpty)) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

/** What a script prints before it does anything: host and database, never a user or password. */
export function describeDbTarget() {
  return `${process.env.DB_NAME} @ ${process.env.DB_HOST}:${process.env.DB_PORT ?? 3306}`;
}

/**
 * A single connection. `charset` is the full collation name, the same string
 * as src/database/database.module.ts (the single source of truth) — a
 * mismatch makes the orphan-asset UNION fail with "Illegal mix of
 * collations". No `multipleStatements`: nothing here needs it, and a
 * read-only script is safer without it.
 */
export async function connect() {
  const connection = await mysql.createConnection({
    host: env('DB_HOST'),
    port: Number(env('DB_PORT', { fallback: '3306' })),
    user: env('DB_USER'),
    password: env('DB_PASSWORD', { allowEmpty: true }),
    database: env('DB_NAME'),
    charset: 'utf8mb4_unicode_ci',
  });
  const [[{ version }]] = await connection.query('SELECT VERSION() AS version');
  return { connection, version };
}

/** The three connection failures that are never a bug in the script (import-production-db.mjs). */
export function explainFatal(err) {
  if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT' || err.code === 'ENOTFOUND') {
    console.error(`\nCannot reach ${process.env.DB_HOST}:${process.env.DB_PORT ?? 3306} (${err.code}).`);
    console.error('Check DB_HOST, and that remote MySQL access is enabled for your IP');
    console.error('in hPanel > Databases > Remote MySQL.');
  } else if (err.code === 'ER_ACCESS_DENIED_ERROR') {
    console.error('\nAccess denied — check DB_USER and DB_PASSWORD.');
  } else {
    console.error(`\n${err.sqlMessage ?? err.stack ?? err.message}`);
  }
  process.exit(1);
}
