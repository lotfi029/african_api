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
// A row whose slug is still NULL (possible only if 015 was imported in its
// expand-only form, before a later NOT NULL step) gets one too: the
// name-based slug, else `partner-<id>`. Every slug fits the column
// (VARCHAR(191)), the `-N` suffix included.
//
// Run from an up-to-date checkout of main (git switch main && git pull):
//
//   npm run build                                              (slugify.ts → dist/)
//   node scripts/backfill-partner-slugs.mjs [--dry-run]        local, dry run (the default)
//   node scripts/backfill-partner-slugs.mjs --apply            local, writes
//   node scripts/backfill-partner-slugs.mjs --prod --dry-run   production, dry run
//   CONFIRM_PROD_WRITE=yes node scripts/backfill-partner-slugs.mjs --prod --apply
//
// Local: DATABASE_URL from the environment or .env, refused unless it is
// 127.0.0.1/localhost. --prod: credentials come from .env.production.local
// at the repo root and nowhere else. A DATABASE_URL or DOTENV_CONFIG_PATH
// already in the shell is refused, so the target is always the one file you
// can read before running. It connects through Hostinger's Remote MySQL, so
// your IP must be on hPanel's allowlist. Run it after
// darafrica-production-015.sql is imported and the API is deployed, then
// purge the cache (admin → Ops → Cache): a published partner's old
// /partners/partner-<id> URL stops resolving.

import path from 'node:path';
import { pathToFileURL } from 'node:url';
import dotenv from 'dotenv';
import mysql from 'mysql2/promise';
import { dbFromEnv } from './lib/database-url.mjs';
import { existsSync } from 'node:fs';
import { connect, describeDbTarget, explainFatal, REPO_ROOT } from './lib/prod-env.mjs';

const prod = process.argv.includes('--prod');
const apply = process.argv.includes('--apply');
const dryRun = process.argv.includes('--dry-run');
const SLUG_MAX = 191; // partners.slug VARCHAR(191)

if (apply && dryRun) {
  console.error('--apply and --dry-run contradict each other; pass one.');
  process.exit(1);
}

/** `base` or `base-N`, cut so the whole slug fits SLUG_MAX (no trailing hyphen). */
function fitSlug(base, n) {
  const suffix = n > 1 ? `-${n}` : '';
  const head = base.slice(0, SLUG_MAX - suffix.length).replace(/-+$/, '');
  return `${head}${suffix}`;
}
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);
const RESERVED = new Set(['slugs']); // RESERVED_PARTNER_SLUGS (src/partners/dto/partner.dto.ts)

async function open() {
  if (prod) {
    if (process.env.DATABASE_URL || process.env.DOTENV_CONFIG_PATH) {
      console.error('--prod reads .env.production.local only: unset DATABASE_URL / DOTENV_CONFIG_PATH in this shell first.');
      process.exit(1);
    }
    const file = path.join(REPO_ROOT, '.env.production.local');
    if (!existsSync(file)) {
      console.error(`No ${file}.`);
      process.exit(1);
    }
    dotenv.config({ path: file, quiet: true });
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
    taken.delete(null);
    for (const row of rows) {
      const isNull = row.slug === null;
      if (!isNull && row.slug !== `partner-${row.id}`) continue;
      // English name only, like the API's create (partners.controller.ts).
      const base = slugBase(row.nameEn, null) || (isNull ? `partner-${row.id}` : '');
      if (!base) continue;
      if (!isNull) taken.delete(row.slug); // its own placeholder never blocks it
      let candidate = fitSlug(base, 1);
      for (let i = 2; taken.has(candidate) || RESERVED.has(candidate); i++) candidate = fitSlug(base, i);
      taken.add(candidate);
      if (candidate === row.slug) continue;
      changes.push({ id: String(row.id), from: row.slug, to: candidate, name: row.nameEn });
    }

    if (changes.length === 0) {
      console.log('Nothing to do: no partner still has a placeholder (or missing) slug with an English name.');
      return;
    }
    for (const c of changes) console.log(`  #${c.id}  ${c.from ?? '(none)'}  →  ${c.to}   (${c.name ?? ''})`);
    if (!apply) {
      console.log(`\n${changes.length} slug(s) would change (dry run, nothing written). Re-run with --apply to write them.`);
      return;
    }
    await connection.beginTransaction();
    try {
      for (const c of changes) {
        await connection.query(
          c.from === null ? 'UPDATE partners SET slug = ? WHERE id = ? AND slug IS NULL' : 'UPDATE partners SET slug = ? WHERE id = ? AND slug = ?',
          c.from === null ? [c.to, c.id] : [c.to, c.id, c.from],
        );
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
