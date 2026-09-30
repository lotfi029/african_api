#!/usr/bin/env node
// scripts/audit-production-content.mjs — lists published content that looks
// like test or fixture data, as a Markdown report (doc 43 T5). REPORT ONLY:
// SELECT queries, nothing else, and the report generates no DELETE or UPDATE
// — deciding what goes, and unpublishing it, is a person's job in the admin
// dashboard.
//
// Credentials as for verify-production-041.mjs (scripts/lib/prod-env.mjs):
// the environment, else DOTENV_CONFIG_PATH, else .env.production.local.
//
//   npm run db:prod:audit-content                       writes docs/43a-production-content-audit.md
//   npm run db:prod:audit-content -- --out <file.md>    writes elsewhere
//
// The default output is in the parent docs folder, outside this repo, and
// is not meant to be committed.

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { connect, describeDbTarget, explainFatal, loadProdEnv, REPO_ROOT } from './lib/prod-env.mjs';
import { formatBytes, orphanAssets, ORPHAN_OWNER_COUNT } from './lib/orphan-assets.mjs';

const DEFAULT_OUT = path.join(REPO_ROOT, '..', '..', 'docs', '43a-production-content-audit.md');

/**
 * What each table calls its fields. `titles` are the human label and
 * `labels` other short fields (a member's role, a stat's subtitle) — both
 * keyword- and Arabic-checked. `texts` are descriptions and bodies, which
 * are also length-checked: a role of "عضواً" is fine, a body of "adfadf" is
 * not. Flags are worked out here in JS rather than in SQL so
 * that they behave identically on MySQL and MariaDB (regex and collation
 * rules differ between the two).
 */
const TABLES = [
  { table: 'library_items', slug: 'slug', titles: ['title_ar', 'title_en', 'native_title'], texts: ['description_ar', 'description_en'] },
  { table: 'posts', slug: 'slug', titles: ['title_ar', 'title_en'], texts: ['excerpt_ar', 'excerpt_en', 'body_ar', 'body_en'] },
  { table: 'products', slug: 'slug', titles: ['title_ar', 'title_en'], texts: ['summary_ar', 'summary_en'] },
  { table: 'partners', slug: null, titles: ['name_ar', 'name_en'], labels: ['brief_ar', 'brief_en'], texts: [] },
  { table: 'stats', slug: null, titles: ['label_ar', 'label_en'], labels: ['sub_ar', 'sub_en'], texts: [], extra: ['value'] },
  { table: 'about_items', slug: null, titles: ['title_ar', 'title_en'], texts: ['body_ar', 'body_en'] },
  { table: 'documents', slug: null, titles: ['title_ar', 'title_en'], texts: [] },
  { table: 'meetings', slug: null, titles: ['title_ar', 'title_en'], texts: ['summary_ar', 'summary_en', 'resolutions_ar', 'resolutions_en'] },
  { table: 'body_members', slug: null, titles: ['name_ar', 'name_en'], labels: ['role_ar', 'role_en'], texts: [] },
  { table: 'channels', slug: null, titles: ['label_ar', 'label_en'], texts: [], extra: ['value', 'url'] },
];

// `\btest\b` rather than `test`, so "latest" or "contest" never match.
const KEYWORDS = [/dev fixture/i, /unrelated content/i, /lorem/i, /\btest\b/i, /تجريبي/, /smoke/i];
const ARABIC = /[؀-ۿ]/;
const MIN_BODY_CHARS = 15;

function flagsFor(spec, row) {
  const why = [];
  const checked = [...spec.titles, ...(spec.labels ?? []), ...spec.texts];
  for (const field of checked) {
    const value = row[field];
    if (typeof value !== 'string' || value.trim() === '') continue;
    const hit = KEYWORDS.find((re) => re.test(value));
    if (hit) why.push(`\`${field}\` contains "${value.match(hit)[0]}"`);
  }
  for (const field of spec.texts) {
    const value = row[field];
    if (typeof value !== 'string' || value.trim() === '') continue;
    if (value.trim().length < MIN_BODY_CHARS) why.push(`\`${field}\` is only ${value.trim().length} characters ("${value.trim()}")`);
  }
  for (const field of checked.filter((f) => f.endsWith('_ar'))) {
    const value = row[field];
    if (typeof value === 'string' && value.trim() !== '' && !ARABIC.test(value)) why.push(`\`${field}\` has no Arabic letters ("${value.trim().slice(0, 40)}")`);
  }
  if (spec.table === 'partners' && [row.name_ar, row.name_en].some((v) => /^\s*partner\s*\d+\s*$/i.test(v ?? ''))) why.push('named "Partner N"');
  if (spec.table === 'products' && [row.title_ar, row.title_en].some((v) => /^\s*product\s*\d+\s*$/i.test(v ?? ''))) why.push('named "Product N"');
  if (spec.table === 'stats' && Number(row.value) < 10) why.push(`stat value is ${row.value}`);
  if (spec.table === 'channels' && !row.value?.trim() && !row.url?.trim()) why.push('both `value` and `url` are empty');
  return why;
}

const cell = (value) => String(value ?? '').replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim() || '—';

async function main() {
  const outArg = process.argv.indexOf('--out');
  const out = outArg > -1 ? path.resolve(process.argv[outArg + 1]) : DEFAULT_OUT;

  loadProdEnv();
  const { connection: db, version } = await connect();
  console.log(`audit-production-content — read-only, ${describeDbTarget()} (${version})`);

  const flagged = [];
  const scanned = {};
  try {
    for (const spec of TABLES) {
      const columns = ['id', ...(spec.slug ? [spec.slug] : []), ...spec.titles, ...(spec.labels ?? []), ...spec.texts, ...(spec.extra ?? [])];
      const [rows] = await db.query(`SELECT ${columns.map((c) => `\`${c}\``).join(', ')} FROM \`${spec.table}\` WHERE is_published = 1 ORDER BY id`);
      scanned[spec.table] = rows.length;
      for (const row of rows) {
        const why = flagsFor(spec, row);
        if (why.length) flagged.push({ table: spec.table, id: row.id, slug: spec.slug ? row[spec.slug] : null, title: row[spec.titles[0]] ?? row[spec.titles[1]], why });
      }
    }
    const [unavailable] = await db.query('SELECT id, slug, title_ar, is_published, checked_at FROM library_items WHERE is_available = 0 ORDER BY id');
    const orphans = await orphanAssets(db);
    const [[devFixture]] = await db.query("SELECT COUNT(*) AS n FROM schema_migrations WHERE version = '003_dev_sample.sql'");

    const lines = [
      '# 43a — Production content audit',
      '',
      `Generated ${new Date().toISOString()} by \`scripts/audit-production-content.mjs\` (read-only) against \`${describeDbTarget()}\` (${version}).`,
      '',
      'Published rows that look like test or fixture content. Nothing here was changed; each row needs a person to decide.',
      '',
    ];
    if (Number(devFixture.n) > 0) {
      lines.push(
        '> **`migrations/dev/003_dev_sample.sql` is recorded in `schema_migrations`.** The dev fixture — sample content and two dev accounts — was loaded into this database. Most rows below come from it. See doc 43 Step 0.',
        '',
      );
    }
    lines.push(
      '## Summary',
      '',
      '| Table | Published rows scanned | Flagged |',
      '|---|---:|---:|',
      ...TABLES.map((s) => `| \`${s.table}\` | ${scanned[s.table]} | ${flagged.filter((f) => f.table === s.table).length} |`),
      '',
      `- Media assets referenced by none of the ${ORPHAN_OWNER_COUNT} owners (same rule as \`MediaService.findUsages\`): **${orphans.count}**, ${formatBytes(orphans.originalBytes)} originals + ${formatBytes(orphans.variantBytes)} variants.`,
      `- Library items marked unavailable (\`is_available = 0\`, the link checker got a 404): **${unavailable.length}**.`,
      '',
      '## Flagged published rows',
      '',
      'A row is flagged when a title or description contains `dev fixture`, `unrelated content`, `lorem`, `test` (as a whole word), `تجريبي` or `smoke`; a text body is shorter than 15 characters; an Arabic field has no Arabic letters; a partner is named `Partner N` or a product `Product N`; a stat is below 10; or a channel has neither a value nor a URL.',
      '',
    );
    if (flagged.length === 0) {
      lines.push('None.', '');
    } else {
      lines.push('| Table | id | Slug | Title | Why |', '|---|---:|---|---|---|');
      for (const f of flagged) lines.push(`| \`${f.table}\` | ${f.id} | ${cell(f.slug)} | ${cell(f.title)} | ${f.why.map(cell).join('; ')} |`);
      lines.push('');
    }
    lines.push('## Library items marked unavailable', '');
    if (unavailable.length === 0) {
      lines.push('None.', '');
    } else {
      lines.push('| id | Slug | Title | Published | Last checked |', '|---:|---|---|---|---|');
      for (const r of unavailable) lines.push(`| ${r.id} | ${cell(r.slug)} | ${cell(r.title_ar)} | ${Number(r.is_published) ? 'yes' : 'no'} | ${r.checked_at ? new Date(r.checked_at).toISOString().slice(0, 10) : '—'} |`);
      lines.push('');
    }
    lines.push(
      '## How to clean up',
      '',
      '- **Unpublish, don\'t delete.** Use the admin dashboard to unpublish each row you decide is test content. Unpublishing hides it everywhere at once, breaks nothing that points at it (media, redirects, attachments all stay valid), is recorded in the audit log with who and when, and can be undone.',
      '- Delete later, and only in the dashboard, once you are sure — the dashboard refuses a delete that would break a reference, where raw SQL would not.',
      '- Dev-fixture accounts (see doc 43 Step 0) are a different matter: delete those now, under Users.',
      '- Orphaned media is harmless where it is. Remove it from the media library only after the content clean-up, since unpublishing never orphans anything but deleting can.',
      '- Re-run this report afterwards to confirm the list is empty.',
      '',
    );

    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, lines.join('\n'), 'utf8');
    console.log(`  ${flagged.length} flagged row(s), ${unavailable.length} unavailable library item(s), ${orphans.count} orphaned asset(s)`);
    console.log(`  report: ${out}`);
  } finally {
    await db.end();
  }
}

await main().catch(explainFatal);
