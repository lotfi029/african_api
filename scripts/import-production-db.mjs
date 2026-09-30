#!/usr/bin/env node
// Applies scripts/darafrica-production-import.sql to a remote MariaDB, and
// verifies the result.
//
// Why this exists rather than `npm run migrate`: migrate.mjs is for local
// databases (it refuses a remote DB_HOST since doc 43), and npm cannot run on
// Hostinger itself (DEPLOYMENT-HOSTINGER.md §1.4). Until doc 43 migrate.mjs
// also connected with MySQL 8's utf8mb4_0900_ai_ci, which MariaDB 10.11 does
// not have. darafrica-production-import.sql is the ported one-shot
// equivalent; this script is just a runner for it that reports errors
// properly and then checks the header's own verification queries instead of
// trusting a green tick.
//
// It talks to the database over the remote connection, so it runs from a
// developer machine, not from the server. Hostinger shared hosting gives no
// usable npm over SSH.
//
// Usage:
//   node scripts/import-production-db.mjs             verify only (read-only)
//   node scripts/import-production-db.mjs --import    import, then verify
//   node scripts/import-production-db.mjs --import --force
//                                                     import over existing tables
//
// Credentials come from the environment (or a local .env). Never pass a
// password on the command line — it lands in your shell history:
//
//   DB_HOST=srv2081.hstgr.io DB_USER=u915282432_african_api \
//   DB_NAME=u915282432_african_db DB_PASSWORD=... \
//   node scripts/import-production-db.mjs

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import 'dotenv/config';
import mysql from 'mysql2/promise';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const sqlFile = path.join(__dirname, 'darafrica-production-import.sql');

const doImport = process.argv.includes('--import');
const force = process.argv.includes('--force');

// `allowEmpty` is for DB_PASSWORD only: a blank password is a real
// configuration (the CI workflow's MySQL service uses one), while a blank
// DB_HOST or DB_NAME is always a mistake worth catching here rather than as a
// confusing driver error.
function env(name, { fallback, allowEmpty = false } = {}) {
  const value = process.env[name] ?? fallback;
  if (value === undefined || (value === '' && !allowEmpty)) {
    console.error(`Missing required env var: ${name}`);
    process.exit(1);
  }
  return value;
}

/**
 * The counts the import file's own header says to check. Reference content
 * is seeded by 002_seed.sql; everything else must be empty, because
 * migrations/dev/003_dev_sample.sql is deliberately not part of this import.
 */
const EXPECTED_EMPTY = ['users', 'library_items', 'posts', 'meetings', 'products', 'partners'];

let failures = 0;

function check(label, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures += 1;
}

async function tableNames(connection) {
  const [rows] = await connection.query(
    'SELECT TABLE_NAME AS name FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE()',
  );
  return rows.map((r) => r.name);
}

async function verify(connection) {
  console.log('\nVerifying:');

  const names = await tableNames(connection);
  check('schema present', names.length > 0, `${names.length} tables`);
  if (names.length === 0) {
    console.log('\n  Nothing imported yet. Re-run with --import.');
    return;
  }

  check(
    'bookkeeping tables exist',
    names.includes('schema_migrations') && names.includes('typeorm_metadata'),
    'schema_migrations, typeorm_metadata',
  );

  // Collation is the one that fails quietly: text reads back fine, but any
  // query mixing a literal with a column (MediaService.findUsages()'s
  // eleven-owner UNION) dies with "Illegal mix of collations", so asset
  // deletion breaks and nothing else does.
  const [wrongCollation] = await connection.query(
    `SELECT TABLE_NAME AS name, TABLE_COLLATION AS collation_name
       FROM information_schema.TABLES
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_COLLATION <> 'utf8mb4_unicode_ci'`,
  );
  check(
    'every table collates utf8mb4_unicode_ci',
    wrongCollation.length === 0,
    wrongCollation.length ? wrongCollation.map((r) => `${r.name}=${r.collation_name}`).join(', ') : undefined,
  );

  for (const table of EXPECTED_EMPTY) {
    if (!names.includes(table)) {
      check(`${table} is empty`, false, 'table missing');
      continue;
    }
    const [[{ n }]] = await connection.query(`SELECT COUNT(*) AS n FROM \`${table}\``);
    // Non-zero here most likely means the dev fixture got imported too.
    check(`${table} is empty`, Number(n) === 0, `${n} rows`);
  }

  if (names.includes('doc_categories')) {
    const [[{ n }]] = await connection.query('SELECT COUNT(*) AS n FROM doc_categories');
    check('doc_categories seeded', Number(n) === 4, `${n} rows, expected 4`);
  }
  if (names.includes('languages')) {
    const [[{ n }]] = await connection.query('SELECT COUNT(*) AS n FROM languages');
    check('languages seeded', Number(n) > 0, `${n} rows`);
  }

  // typeorm_metadata must hold the entity's own asExpression
  // (src/database/meeting-year.expression.ts) — the string schema:check
  // compares it with — not the server's echo (see migrate.mjs, doc 43 T1).
  // Only `npm run schema:check` reads it (synchronize is off), so a mismatch
  // is a warning, not a broken deploy — but it is exactly the sort of thing
  // that wastes an afternoon later.
  if (names.includes('typeorm_metadata')) {
    const expected = await meetingYearExpression();
    const [metaRows] = await connection.query(
      `SELECT \`value\` AS value FROM typeorm_metadata
        WHERE \`type\` = 'GENERATED_COLUMN' AND \`table\` = 'meetings' AND \`name\` = 'meeting_year'`,
    );
    const recorded = metaRows.length ? metaRows[0].value : '(no row)';
    check(
      'typeorm_metadata holds the entity\'s generated-column expression',
      recorded === expected,
      recorded === expected ? undefined : `recorded "${recorded}", entity says "${expected}"`,
    );
  }
}

async function meetingYearExpression() {
  const file = path.join(__dirname, '..', 'dist', 'database', 'meeting-year.expression.js');
  try {
    return (await import(pathToFileURL(file).href)).MEETING_YEAR_AS_EXPRESSION;
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    throw new Error('dist/database/meeting-year.expression.js not found — run `npm run build` first.');
  }
}

async function main() {
  const host = env('DB_HOST');
  const database = env('DB_NAME');

  const connection = await mysql.createConnection({
    host,
    port: Number(env('DB_PORT', { fallback: '3306' })),
    user: env('DB_USER'),
    password: env('DB_PASSWORD', { allowEmpty: true }),
    database,
    // Matches src/database/database.module.ts. The full collation name, not
    // the bare charset: mysql2 negotiates utf8mb4_general_ci for 'utf8mb4'.
    charset: 'utf8mb4_unicode_ci',
    multipleStatements: true,
  });

  const [[{ version }]] = await connection.query('SELECT VERSION() AS version');
  console.log(`Connected to ${database} at ${host} (${version})`);

  if (doImport) {
    const existing = await tableNames(connection);
    if (existing.length > 0 && !force) {
      console.error(
        `\nRefusing to import: ${database} already holds ${existing.length} tables.\n` +
          'This file is a one-shot CREATE TABLE import, not an idempotent migration —\n' +
          'running it over a populated schema will fail partway and leave a mess.\n' +
          'Verify the current state first (run without --import). Use --force only if\n' +
          'you are certain the database should be rebuilt from scratch.',
      );
      await connection.end();
      process.exit(1);
    }

    const sql = await readFile(sqlFile, 'utf8');
    console.log(`Importing ${path.basename(sqlFile)} (${(sql.length / 1024).toFixed(0)} KB)...`);
    try {
      await connection.query(sql);
      console.log('Import finished without error.');
    } catch (err) {
      console.error('\nImport FAILED:', err.sqlMessage ?? err.message);
      console.error(
        'The file is not transactional as a whole (DDL auto-commits), so the\n' +
          'database is now partly built. Drop the tables and start over rather\n' +
          'than re-running this on top.',
      );
      await connection.end();
      process.exit(1);
    }
  }

  await verify(connection);
  await connection.end();

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll checks passed.');
}

await main().catch((err) => {
  // A bare stack trace here is almost always one of three things, and none
  // of them is a bug in this script.
  if (err.code === 'ECONNREFUSED' || err.code === 'ETIMEDOUT' || err.code === 'ENOTFOUND') {
    console.error(`\nCannot reach ${process.env.DB_HOST}:${process.env.DB_PORT ?? 3306} (${err.code}).`);
    console.error('Check DB_HOST, and that remote MySQL access is enabled for your IP');
    console.error('in hPanel > Databases > Remote MySQL.');
  } else if (err.code === 'ER_ACCESS_DENIED_ERROR') {
    console.error('\nAccess denied — check DB_USER and DB_PASSWORD.');
  } else {
    console.error(`\n${err.sqlMessage ?? err.message}`);
  }
  process.exit(1);
});
