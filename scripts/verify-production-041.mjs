#!/usr/bin/env node
// scripts/verify-production-041.mjs — read-only check of a deployment against
// what docs/41 (CTA link, library counts, Beneficiaries) needs, run from a
// developer machine after any deploy that touches the schema (doc 43 T3).
//
// STRICTLY READ-ONLY. The database sees only SELECT / information_schema
// queries; the API sees only GETs, and every response body is abandoned
// (AbortController) as soon as the headers are in. Where something is wrong
// and the fix is a statement, the statement is PRINTED for phpMyAdmin — this
// script never runs it.
//
// Credentials: the environment, else DOTENV_CONFIG_PATH, else
// .env.production.local (scripts/lib/prod-env.mjs — never `.env`):
//   DATABASE_URL                                 the remote MariaDB (mysql://user:pass@host:3306/db)
//   API_ORIGIN                                   default https://api.africadawah.org
//   PDF_CATEGORY_SLUGS                           default policies,governance,plans,reports
//
// Needs `npm run build` first (it reads the generated-column expression from
// dist/, like migrate.mjs). Exits 1 on any FAIL. Never prints a password,
// hash or token.
//
//   npm run build && npm run db:prod:verify-041

import { readFile } from 'node:fs/promises';
import { randomBytes } from 'node:crypto';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { connect, describeDbTarget, explainFatal, loadProdEnv, REPO_ROOT } from './lib/prod-env.mjs';
import { formatBytes, orphanAssets } from './lib/orphan-assets.mjs';

const REQUIRED_MIGRATIONS = ['005_cta_url.sql', '006_beneficiary_posts.sql', '007_beneficiary_post_attachments.sql'];
const LIBRARY_COUNT_KEYS = ['audio', 'video', 'podcast', 'image'];
// 003_dev_sample.sql's two accounts, and the unusable placeholder hash they
// (and pending invites) are seeded with — users.service.ts UNUSABLE_PASSWORD_HASH.
const DEV_FIXTURE_EMAILS = ['lotfi@homeafrican.com', 'editor@homeafrican.com'];
const PLACEHOLDER_HASH = '$argon2id$v=19$m=1,t=1,p=1$AAAAAAAAAAAAAAAAAA$AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';

let failures = 0;

function report(status, label, detail) {
  if (status === 'FAIL') failures += 1;
  console.log(`  ${status.padEnd(4)}  ${label}${detail !== undefined && detail !== '' ? ` — ${detail}` : ''}`);
}
const check = (label, ok, detail) => report(ok ? 'PASS' : 'FAIL', label, detail);

// ---------------------------------------------------------------------------
// Database

/** Index and constraint names declared in a migration file, by table. */
async function declaredNames(file) {
  const sql = await readFile(path.join(REPO_ROOT, 'migrations', file), 'utf8');
  const table = /CREATE TABLE\s+`?(\w+)`?/i.exec(sql)[1];
  const indexes = [...sql.matchAll(/^\s*(?:UNIQUE\s+)?KEY\s+`?(\w+)`?/gim)].map((m) => m[1]);
  const constraints = [...sql.matchAll(/CONSTRAINT\s+`?(\w+)`?\s+(CHECK|FOREIGN KEY)/gi)].map((m) => ({ name: m[1], type: m[2].toUpperCase() }));
  return { table, indexes, constraints };
}

async function meetingYearExpression() {
  const file = path.join(REPO_ROOT, 'dist', 'database', 'meeting-year.expression.js');
  try {
    return (await import(pathToFileURL(file).href)).MEETING_YEAR_AS_EXPRESSION;
  } catch (err) {
    if (err.code !== 'ERR_MODULE_NOT_FOUND') throw err;
    return undefined;
  }
}

async function verifyDatabase(db) {
  console.log('\nDatabase:');

  const [migrationRows] = await db.query('SELECT version FROM schema_migrations');
  const applied = new Set(migrationRows.map((r) => r.version));
  const missing = REQUIRED_MIGRATIONS.filter((v) => !applied.has(v));
  check('schema_migrations records 005, 006 and 007', missing.length === 0, missing.length ? `missing ${missing.join(', ')}` : REQUIRED_MIGRATIONS.join(', '));
  if (missing.length) {
    console.log('        Only if the schema itself is already in place (the checks below pass), record it in phpMyAdmin with:');
    console.log(`        INSERT IGNORE INTO schema_migrations (version) VALUES ${missing.map((v) => `('${v}')`).join(', ')};`);
  }

  // Doc 43 Step 0: migrations/dev/003_dev_sample.sql is fake content plus two
  // seeded accounts. On production it means `npm run migrate` ran with a dev
  // NODE_ENV against it. Counts only — never an email or a hash.
  check('dev fixture 003_dev_sample.sql is not recorded', !applied.has('003_dev_sample.sql'), applied.has('003_dev_sample.sql') ? 'it is — see doc 43 Step 0' : undefined);
  const [[fixtureUsers]] = await db.query(
    `SELECT COUNT(*) AS n, SUM(password_hash <> ?) AS usable FROM users WHERE LOWER(email) IN (?)`,
    [PLACEHOLDER_HASH, DEV_FIXTURE_EMAILS],
  );
  check(
    'no dev-fixture accounts exist',
    Number(fixtureUsers.n) === 0,
    Number(fixtureUsers.n) ? `${fixtureUsers.n} found, ${Number(fixtureUsers.usable ?? 0)} with a real (usable) password — delete them in the dashboard` : undefined,
  );

  const [ctaColumns] = await db.query(
    `SELECT COLUMN_NAME AS name, DATA_TYPE AS type, CHARACTER_MAXIMUM_LENGTH AS len, IS_NULLABLE AS nullable
       FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'site_settings' AND COLUMN_NAME IN ('cta_url_ar', 'cta_url_en')
      ORDER BY COLUMN_NAME`,
  );
  for (const name of ['cta_url_ar', 'cta_url_en']) {
    const col = ctaColumns.find((c) => c.name === name);
    check(
      `site_settings.${name} is VARCHAR(500) NULL`,
      !!col && col.type.toLowerCase() === 'varchar' && Number(col.len) === 500 && col.nullable === 'YES',
      col ? `${col.type}(${col.len}) ${col.nullable === 'YES' ? 'NULL' : 'NOT NULL'}` : 'column missing',
    );
  }
  if (ctaColumns.length === 2) {
    const [[settings]] = await db.query('SELECT cta_url_ar AS ar, cta_url_en AS en FROM site_settings WHERE id = 1');
    for (const lang of ['ar', 'en']) {
      const value = settings?.[lang] ?? null;
      check(`site_settings row 1 cta_url_${lang} is an https:// URL`, typeof value === 'string' && value.startsWith('https://'), String(value));
    }
  }

  for (const file of ['006_beneficiary_posts.sql', '007_beneficiary_post_attachments.sql']) {
    const { table, indexes, constraints } = await declaredNames(file);
    const [[info]] = await db.query(
      `SELECT ENGINE AS engine, TABLE_COLLATION AS collation_name FROM information_schema.TABLES
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?`,
      [table],
    );
    if (!info) {
      check(`${table} exists`, false, `table missing (${file})`);
      continue;
    }
    check(`${table} is InnoDB, utf8mb4_unicode_ci`, info.engine === 'InnoDB' && info.collation_name === 'utf8mb4_unicode_ci', `${info.engine}, ${info.collation_name}`);

    const [indexRows] = await db.query(
      'SELECT DISTINCT INDEX_NAME AS name FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
      [table],
    );
    const haveIndexes = new Set(indexRows.map((r) => r.name));
    const missingIndexes = indexes.filter((n) => !haveIndexes.has(n));
    check(`${table} has every index in ${file}`, missingIndexes.length === 0, missingIndexes.length ? `missing ${missingIndexes.join(', ')}` : indexes.join(', '));

    const [constraintRows] = await db.query(
      'SELECT CONSTRAINT_NAME AS name, CONSTRAINT_TYPE AS type FROM information_schema.TABLE_CONSTRAINTS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
      [table],
    );
    const haveConstraints = new Set(constraintRows.map((r) => `${r.type}:${r.name}`));
    const missingConstraints = constraints.filter((c) => !haveConstraints.has(`${c.type}:${c.name}`)).map((c) => c.name);
    check(
      `${table} has every foreign key and CHECK in ${file}`,
      missingConstraints.length === 0,
      missingConstraints.length ? `missing ${missingConstraints.join(', ')}` : constraints.map((c) => c.name).join(', '),
    );
  }

  const [collations] = await db.query(
    `SELECT TABLE_NAME AS t, COLLATION_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE()
        AND ((TABLE_NAME = 'languages' AND COLUMN_NAME = 'code') OR (TABLE_NAME = 'beneficiary_posts' AND COLUMN_NAME = 'language_code'))`,
  );
  const languageCode = collations.find((r) => r.t === 'languages')?.c;
  const postLanguage = collations.find((r) => r.t === 'beneficiary_posts')?.c;
  check(
    'languages.code and beneficiary_posts.language_code share a collation (fk_benef_lang needs it)',
    !!languageCode && languageCode === postLanguage,
    `${languageCode ?? '?'} / ${postLanguage ?? '?'}`,
  );

  // Only `npm run schema:check` reads this row, never the running API — but
  // a wrong value there makes that check lie (doc 43 T1).
  const expected = await meetingYearExpression();
  if (expected === undefined) {
    report('SKIP', 'typeorm_metadata meeting_year expression', 'dist/ not built — run `npm run build` first');
  } else {
    const [metaRows] = await db.query(
      "SELECT `value` AS value FROM typeorm_metadata WHERE `type` = 'GENERATED_COLUMN' AND `table` = 'meetings' AND `name` = 'meeting_year'",
    );
    const recorded = metaRows[0]?.value ?? '(no row)';
    check("typeorm_metadata holds the entity's meeting_year expression", recorded === expected, recorded);
    if (recorded !== expected) {
      const quoted = `'${expected.replaceAll("'", "''")}'`;
      console.log('        Fix in phpMyAdmin with:');
      console.log(
        `        UPDATE typeorm_metadata SET \`value\` = ${quoted} WHERE \`type\` = 'GENERATED_COLUMN' AND \`table\` = 'meetings' AND \`name\` = 'meeting_year';`,
      );
    }
  }

  const orphans = await orphanAssets(db);
  report(
    'INFO',
    `media assets referenced by none of the ${orphans.ownerCount} owners`,
    `${orphans.count} (${formatBytes(orphans.originalBytes)} originals + ${formatBytes(orphans.variantBytes)} variants)`,
  );
}

// ---------------------------------------------------------------------------
// HTTP

/** GET that returns status, headers and (optionally) parsed JSON; `headOnly` abandons the body. */
async function get(url, { json = true, headOnly = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(url, { signal: controller.signal, redirect: 'manual' });
    if (headOnly) {
      controller.abort(); // headers are in; don't download the file
      return { status: res.status, headers: res.headers };
    }
    const text = await res.text();
    let body = text;
    if (json) {
      try {
        body = JSON.parse(text);
      } catch {
        // leave as text
      }
    }
    return { status: res.status, headers: res.headers, body };
  } finally {
    clearTimeout(timer);
  }
}

const hasLibraryCounts = (lang) => !!lang?.libraryCounts && LIBRARY_COUNT_KEYS.every((k) => typeof lang.libraryCounts[k] === 'number');

async function verifyHttp(origin) {
  console.log(`\nAPI (${origin}):`);
  const api = `${origin}/api/v1`;

  const ready = await get(`${origin}/health/ready`);
  check('/health/ready reports ok', ready.status === 200 && ready.body?.status === 'ok', `${ready.status} ${JSON.stringify(ready.body?.checks ?? ready.body)}`);

  for (const lang of ['ar', 'en']) {
    const home = await get(`${api}/home?lang=${lang}`);
    if (home.status !== 200) {
      check(`/home?lang=${lang} responds`, false, String(home.status));
      continue;
    }
    const ctaUrl = home.body?.settings?.ctaUrl;
    check(`/home?lang=${lang} settings.ctaUrl ends in /${lang}`, typeof ctaUrl === 'string' && ctaUrl.endsWith(`/${lang}`), String(ctaUrl));
    check(
      `/home?lang=${lang} languages[0].libraryCounts has ${LIBRARY_COUNT_KEYS.join('/')}`,
      hasLibraryCounts(home.body?.languages?.[0]),
      JSON.stringify(home.body?.languages?.[0]?.libraryCounts ?? null),
    );
    const latest = home.body?.beneficiaries?.latest;
    check(`/home?lang=${lang} beneficiaries.latest is an array`, Array.isArray(latest), Array.isArray(latest) ? `${latest.length} item(s)` : typeof latest);
  }

  const languages = await get(`${api}/languages`);
  check(
    '/languages carries libraryCounts',
    languages.status === 200 && Array.isArray(languages.body) && languages.body.length > 0 && languages.body.every(hasLibraryCounts),
    `${languages.status}, ${Array.isArray(languages.body) ? `${languages.body.length} language(s)` : 'not an array'}`,
  );

  const list = await get(`${api}/beneficiaries`);
  check(
    '/beneficiaries returns the list envelope',
    list.status === 200 && Array.isArray(list.body?.data) && ['total', 'page', 'limit'].every((k) => typeof list.body?.[k] === 'number'),
    `${list.status}, total=${list.body?.total}`,
  );
  const slugs = await get(`${api}/beneficiaries/slugs`);
  check('/beneficiaries/slugs returns an array', slugs.status === 200 && Array.isArray(slugs.body), `${slugs.status}, ${Array.isArray(slugs.body) ? slugs.body.length : '?'} slug(s)`);
  const missing = await get(`${api}/beneficiaries/verify-041-${randomBytes(6).toString('hex')}`);
  check('an unknown beneficiary slug is 404 NOT_FOUND', missing.status === 404 && missing.body?.code === 'NOT_FOUND', `${missing.status} ${missing.body?.code}`);

  await verifyPdfHeaders(origin, api);
}

/**
 * Finds a published PDF through the public governance-documents API — not the
 * database, which could pick a file nobody may download — then checks the two
 * dispositions without downloading either body.
 */
async function verifyPdfHeaders(origin, api) {
  const slugs = (process.env.PDF_CATEGORY_SLUGS ?? 'policies,governance,plans,reports').split(',').map((s) => s.trim()).filter(Boolean);
  let publicId;
  for (const slug of slugs) {
    for (let page = 1; page <= 5 && !publicId; page++) {
      const res = await get(`${api}/governance/documents/${encodeURIComponent(slug)}?page=${page}&limit=100`);
      if (res.status !== 200) break;
      publicId = res.body.documents?.find((d) => d.asset?.kind === 'pdf')?.asset.publicId;
      if ((res.body.documents?.length ?? 0) < 100) break;
    }
    if (publicId) break;
  }
  if (!publicId) {
    report('SKIP', 'PDF headers', `no published PDF found in governance documents (${slugs.join(', ')})`);
    return;
  }

  const download = await get(`${origin}/files/${publicId}`, { headOnly: true });
  const expected = `attachment; filename="${publicId}.pdf"`;
  check(`/files/<pdf> is ${expected.replace(publicId, '<publicId>')}`, download.status === 200 && download.headers.get('content-disposition') === expected, `${download.status} ${download.headers.get('content-disposition')}`);

  const inline = await get(`${origin}/files/${publicId}?inline=1`, { headOnly: true });
  const disposition = inline.headers.get('content-disposition') ?? '';
  const csp = inline.headers.get('content-security-policy');
  check('/files/<pdf>?inline=1 is inline with no Content-Security-Policy', inline.status === 200 && disposition.startsWith('inline') && csp === null, `${inline.status} ${disposition}${csp ? ` + CSP present` : ''}`);
}

// ---------------------------------------------------------------------------

async function main() {
  const envFile = loadProdEnv();
  const origin = (process.env.API_ORIGIN ?? 'https://api.africadawah.org').replace(/\/+$/, '');
  console.log('verify-production-041 — read-only (SELECT / information_schema, HTTP GET)');
  console.log(`  credentials from: ${envFile ? path.relative(process.cwd(), envFile) || envFile : 'the environment only'}`);

  const { connection, version } = await connect();
  console.log(`  database: ${describeDbTarget()} (${version})`);
  try {
    await verifyDatabase(connection);
  } finally {
    await connection.end();
  }
  await verifyHttp(origin);

  if (failures > 0) {
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log('\nAll checks passed.');
}

await main().catch(explainFatal);
