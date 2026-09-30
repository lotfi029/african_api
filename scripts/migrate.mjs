#!/usr/bin/env node
// Tiny migration runner (13-backend-build-plan.md P2, decision D-02).
//
// Migrations are plain numbered SQL files in migrations/, applied in order,
// each inside its own transaction, recorded in schema_migrations. Not
// TypeORM's generator — the schema is hand-reviewed SQL, transcribed
// verbatim from 12-database.md.
//
// B0-5: migrations/dev/ holds dev-and-staging-only fixtures
// (003_dev_sample.sql — fake content plus two dev user accounts) and is
// included only when NODE_ENV !== 'production'. Previously this glob had no
// environment check at all, so a production `npm run migrate` silently
// loaded the fake data (20-production-deploy-checklist.md's named blocker).
//
// Doc 43 T1: local databases only, unless ALLOW_REMOTE_MIGRATE=yes. On
// 29 Sep 2026 a dev machine whose .env pointed at production (with
// NODE_ENV=development) ran this against Hostinger and loaded 003_dev_sample
// — fake content plus two dev accounts — into the live site. Production is
// migrated by importing a SQL bundle in phpMyAdmin (DEPLOYMENT-HOSTINGER.md
// §1.4), so a remote DB_HOST here is almost always that same mistake. Even
// with the override, migrations/dev/ is never applied to a remote host,
// whatever NODE_ENV says.
//
// Usage:
//   npm run build && node scripts/migrate.mjs   apply every pending migration
//   node scripts/migrate.mjs --status           list applied / pending, apply nothing
//
// The build comes first because the typeorm_metadata value below is read
// from dist/ (CI already builds before it migrates).

import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import 'dotenv/config';
import mysql from 'mysql2/promise';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const migrationsDir = path.join(__dirname, '..', 'migrations');
const devMigrationsDir = path.join(migrationsDir, 'dev');
const expressionModule = path.join(__dirname, '..', 'dist', 'database', 'meeting-year.expression.js');

const statusOnly = process.argv.includes('--status');

// Same set as db-reset.mjs.
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function env(name, fallback) {
  const value = process.env[name] ?? fallback;
  if (value === undefined) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

/**
 * Resolves the migration file list. `version` is always the bare filename,
 * never a path — every already-migrated database already holds
 * `schema_migrations.version = '003_dev_sample.sql'` (no directory prefix)
 * from before this file moved under migrations/dev/. Keying on the path
 * instead would orphan that row and re-apply the whole dev fixture set over
 * a populated schema. The duplicate-name guard below is what buys back the
 * safety a path prefix would otherwise have given.
 */
async function resolveMigrationFiles(isLocalHost) {
  const nodeEnv = env('NODE_ENV'); // no fallback: refuse to guess the environment
  const includeDev = nodeEnv !== 'production' && isLocalHost;

  const rootEntries = await readdir(migrationsDir, { withFileTypes: true });
  const rootNames = rootEntries.filter((d) => d.isFile() && d.name.endsWith('.sql')).map((d) => d.name);

  let devNames = [];
  if (includeDev) {
    try {
      devNames = (await readdir(devMigrationsDir)).filter((f) => f.endsWith('.sql'));
    } catch (err) {
      if (err.code !== 'ENOENT') throw err;
    }
  }

  const files = [
    ...rootNames.map((name) => ({ version: name, fullPath: path.join(migrationsDir, name) })),
    ...devNames.map((name) => ({ version: name, fullPath: path.join(devMigrationsDir, name) })),
  ].sort((a, b) => a.version.localeCompare(b.version));

  const seen = new Set();
  for (const file of files) {
    if (seen.has(file.version)) {
      console.error(`Duplicate migration name in migrations/ and migrations/dev/: ${file.version}`);
      process.exit(1);
    }
    seen.add(file.version);
  }

  return files;
}

async function main() {
  const host = env('DB_HOST');
  const isLocalHost = LOCAL_HOSTS.has(host);
  if (!isLocalHost && process.env.ALLOW_REMOTE_MIGRATE !== 'yes') {
    console.error(
      `Refusing to migrate a non-local DB_HOST (${host}).\n` +
        'Production is migrated by importing a SQL bundle (DEPLOYMENT-HOSTINGER.md §1.4).\n' +
        'If this really is a remote database you mean to migrate, set ALLOW_REMOTE_MIGRATE=yes.',
    );
    process.exit(1);
  }

  // Resolved before touching the database — a missing NODE_ENV, or a
  // duplicate migration name, should fail fast without needing a live
  // connection (and is what lets this be checked with `--status` alone).
  const files = await resolveMigrationFiles(isLocalHost);
  const meetingYearExpression = statusOnly ? undefined : await loadMeetingYearExpression();

  const connection = await mysql.createConnection({
    host,
    port: Number(env('DB_PORT', '3306')),
    user: env('DB_USER'),
    password: env('DB_PASSWORD'),
    database: env('DB_NAME'),
    // Full collation, not just the charset name — src/database/database.module.ts
    // is the single source of truth for this string, and every table in
    // 001_schema.sql uses it. mysql2 otherwise negotiates utf8mb4_general_ci;
    // MySQL 8's utf8mb4_0900_ai_ci (used here until doc 43) does not exist
    // on MariaDB 10.11 at all.
    charset: 'utf8mb4_unicode_ci',
    multipleStatements: true,
  });

  await connection.query(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version    VARCHAR(255) NOT NULL,
      applied_at DATETIME(3)  NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
      PRIMARY KEY (version)
    ) ENGINE=InnoDB;
  `);

  // TypeORM's own bookkeeping table (not one of our 27 domain tables, and
  // not created by us via a numbered migration for that reason). Its schema
  // reader unconditionally queries this table for any column MySQL reports
  // as GENERATED — meetings.meeting_year, in our case — even when nothing
  // asked it to; without it, `npm run schema:check` (P4) fails outright.
  // TypeORM would normally create it the first time `synchronize` runs,
  // which never happens here (D-02), so it's created once, idempotently,
  // alongside our own tooling table.
  await connection.query(`
    CREATE TABLE IF NOT EXISTS typeorm_metadata (
      \`type\`     VARCHAR(255) NOT NULL,
      \`database\` VARCHAR(255) NULL,
      \`schema\`   VARCHAR(255) NULL,
      \`table\`    VARCHAR(255) NULL,
      \`name\`     VARCHAR(255) NULL,
      \`value\`    TEXT NULL
    ) ENGINE=InnoDB;
  `);

  const [appliedRows] = await connection.query('SELECT version FROM schema_migrations');
  const applied = new Set(appliedRows.map((r) => r.version));

  if (statusOnly) {
    for (const file of files) {
      console.log(`${applied.has(file.version) ? '[applied]' : '[pending]'} ${file.version}`);
    }
    await connection.end();
    return;
  }

  for (const file of files) {
    if (applied.has(file.version)) continue;

    const sql = await readFile(file.fullPath, 'utf8');
    console.log(`Applying ${file.version} ...`);

    // Note: MySQL DDL statements implicitly commit, so for a pure-DDL file
    // (001_schema.sql) this transaction cannot fully roll back a partial
    // failure the way it can for the pure-DML seed files (002/003) — that
    // is an InnoDB limitation, not something this runner can work around.
    await connection.beginTransaction();
    try {
      await connection.query(sql);
      await connection.query('INSERT INTO schema_migrations (version) VALUES (?)', [file.version]);
      await connection.commit();
      console.log(`  done`);
    } catch (err) {
      await connection.rollback();
      console.error(`  failed: ${err.message}`);
      await connection.end();
      process.exit(1);
    }
  }

  await writeMeetingYearMetadata(connection, meetingYearExpression);

  await connection.end();
  console.log('All migrations applied.');
}

async function loadMeetingYearExpression() {
  try {
    const { MEETING_YEAR_AS_EXPRESSION } = await import(pathToFileURL(expressionModule).href);
    return MEETING_YEAR_AS_EXPRESSION;
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    console.error(`Cannot find ${path.relative(process.cwd(), expressionModule)} — run \`npm run build\` first.`);
    process.exit(1);
  }
}

/**
 * TypeORM expects one `typeorm_metadata` row per hand-written GENERATED
 * column, recording the expression it would have written itself had it
 * created the column via synchronize. For MySQL-family servers it stores the
 * database name under the `schema` column, not `database` — that is
 * TypeORM's own layout, not a typo here.
 *
 * The value is the entity's own `asExpression` (meeting-year.expression.ts),
 * NOT the server's echo in information_schema.COLUMNS.GENERATION_EXPRESSION:
 * `schema:check` compares the entity against this row and never against the
 * echo, and the echo differs by engine (doc 38 §1.5 — MariaDB returns
 * cast(year(`held_on`) as char(4) charset utf8mb4), MySQL 8 its own form).
 * Storing the echo made schema:check clean on one engine only; this string is
 * clean on both. Written after the migrations run so a fresh database gets it
 * in the same pass that creates `meetings`.
 */
async function writeMeetingYearMetadata(connection, expression) {
  const dbName = env('DB_NAME');
  const [[column]] = await connection.query(
    `SELECT GENERATION_EXPRESSION AS expr FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'meetings' AND COLUMN_NAME = 'meeting_year'`,
  );
  if (!column) return; // no meetings table (yet): nothing for TypeORM to read

  await connection.query(
    'DELETE FROM typeorm_metadata WHERE `type` = ? AND `schema` = ? AND `table` = ? AND `name` = ?',
    ['GENERATED_COLUMN', dbName, 'meetings', 'meeting_year'],
  );
  await connection.query(
    'INSERT INTO typeorm_metadata (`type`, `schema`, `table`, `name`, `value`) VALUES (?, ?, ?, ?, ?)',
    ['GENERATED_COLUMN', dbName, 'meetings', 'meeting_year', expression],
  );
  if (column.expr !== expression) {
    console.log(`  note: the server echoes meetings.meeting_year as ${column.expr} (expected; see migrate.mjs)`);
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
