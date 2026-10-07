#!/usr/bin/env node
// scripts/backfill-partner-slugs.mjs — rewrites the placeholder partner
// slugs migration 015 gave every existing row (`partner-<id>`) to name-based
// ones (doc 51 §3.1), with the same algorithm the API uses on create
// (src/common/text/slugify.ts's slugBase, read from dist/): the English
// name, slugified; `-2`, `-3`, … when taken. A partner with no English name
// keeps `partner-<id>` — the Arabic name is never used (slugify.ts doesn't
// transliterate, it would keep only stray digits).
//
// Only `partner-<id>` slugs matching their own id are touched, so a slug an
// editor already chose is never overwritten, and a second run finds nothing
// left to do.
//
//   npm run build                                              (slugify.ts → dist/)
//   node scripts/backfill-partner-slugs.mjs                    local, dry run
//   node scripts/backfill-partner-slugs.mjs --apply            local, writes
//   node scripts/backfill-partner-slugs.mjs --prod             production, dry run
//   CONFIRM_PROD_WRITE=yes node scripts/backfill-partner-slugs.mjs --prod --apply
//
// Local: DATABASE_URL from the environment or .env, refused unless it is
// 127.0.0.1/localhost. --prod: credentials as for verify-production-041.mjs
// (scripts/lib/prod-env.mjs — .env.production.local, never .env). Run it
// after darafrica-production-015.sql is imported and the API is deployed,
// then purge the cache (admin → Ops → Cache): a published partner's old
// /partners/partner-<id> URL stops resolving.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { dbFromEnv } from './lib/database-url.mjs';
import { connect, describeDbTarget, explainFatal, loadProdEnv, REPO_ROOT } from './lib/prod-env.mjs';

const prod = process.argv.includes('--prod');
const apply = process.argv.includes('--apply');
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const RESERVED = new Set(['slugs']); // RESERVED_PARTNER_SLUGS (src/partners/dto/partner.dto.ts)

async function open() {
  if (prod) {
    if (!loadProdEnv() && !process.env.DATABASE_URL) {
      console.error('No .env.production.local (or DOTENV_CONFIG_PATH) and no DATABASE_URL in the environment.');
      process.exit(1);
    }
    if (apply && process.env.CONFIRM_PROD_WRITE !== 'yes') {
      console.error('--prod --apply writes to the production database; set CONFIRM_PROD_WRITE=yes to confirm.');
      process.exit(1);
    }
    console.log(`Target: ${describeDbTarget()} (production)`);
    return (await connect()).connection;
  }
  dotenv.config({ quiet: true });
  const db = dbFromEnv();
  if (!LOCAL_HOSTS.has(db.host)) {
    console.error(`Refusing a non-local database host (${db.host}) without --prod.`);
    process.exit(1);
  }
  console.log(`Target: ${db.host}/${db.database} (local)`);
  return mysql.createConnection({ ...db, charset: 'utf8mb4_unicode_ci' });
}

async function main() {
  const { slugBase } = await import(pathToFileURL(path.join(REPO_ROOT, 'dist', 'common', 'text', 'slugify.js')).href);
  const connection = await open();
  try {
    const [rows] = await connection.query('SELECT id, slug, name_ar AS nameAr, name_en AS nameEn FROM partners ORDER BY sort_order, id');
    const taken = new Set(rows.map((r) => r.slug));
    const changes = [];
    for (const row of rows) {
      if (row.slug !== `partner-${row.id}`) continue;
      // English name only, like the API's create (partners.controller.ts).
      const base = slugBase(row.nameEn, null);
      if (!base) continue;
      taken.delete(row.slug); // its own placeholder never blocks it
      let candidate = base;
      for (let i = 2; taken.has(candidate) || RESERVED.has(candidate); i++) candidate = `${base}-${i}`;
      taken.add(candidate);
      if (candidate === row.slug) continue;
      changes.push({ id: String(row.id), from: row.slug, to: candidate, name: row.nameEn });
    }

    if (changes.length === 0) {
      console.log('Nothing to do: no partner still has a placeholder slug with an English name.');
      return;
    }
    for (const c of changes) console.log(`  #${c.id}  ${c.from}  →  ${c.to}   (${c.name})`);
    if (!apply) {
      console.log(`\n${changes.length} slug(s) would change. Re-run with --apply to write them.`);
      return;
    }
    await connection.beginTransaction();
    try {
      for (const c of changes) {
        await connection.query('UPDATE partners SET slug = ? WHERE id = ? AND slug = ?', [c.to, c.id, c.from]);
      }
      await connection.commit();
    } catch (err) {
      await connection.rollback();
      throw err;
    }
    console.log(`\n${changes.length} slug(s) updated. Purge the cache (admin → Ops → Cache).`);
  } finally {
    await connection.end();
  }
}

main().catch(explainFatal);
