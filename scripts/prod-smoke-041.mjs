#!/usr/bin/env node
// scripts/prod-smoke-041.mjs — exercises the whole Beneficiaries write path
// ONCE against a real deployment and leaves nothing behind (doc 43 T4). For
// after a deploy that changes write paths; `npm run smoke` is the local suite.
//
// THIS WRITES TO THE TARGET. It refuses to start unless all of these are set
// (environment, DOTENV_CONFIG_PATH, or .env.production.local — never .env):
//   CONFIRM_PROD_WRITE=yes
//   API_ORIGIN        e.g. https://api.africadawah.org
//   ADMIN_EMAIL / ADMIN_PASSWORD   an ADMIN account (post and media deletion are admin-only)
// then prints the target and waits 5 seconds (Ctrl-C to abort).
//
// What it does, in order — everything it creates carries a
// `[smoke-041 <ISO timestamp>]` marker in its title, captions and alt text:
//   1. uploads a unique PNG (Arabic alt text) and a unique minimal PDF
//   2. creates a draft post with text, rating, country and programme; attaches both
//   3. anonymously: the post and both files are 404
//   4. mints a preview token: the preview is 200 with Cache-Control private, no-store
//   5. publishes; anonymously: the page (attachment order, cover fallback,
//      counts), both files, the PDF inline without CSP, and /home's latest
//   6. renames the slug: /redirects/resolve maps the old path to the new one
//   7. unpublishes: the page and both files are 404 again
// Clean-up runs in `finally`, even after a failure: the post (attachment rows
// cascade), both assets, the redirect row. Anything it could not remove is
// listed at the end. Audit-log rows stay, by design.
//
// One login only (the login route allows 5/min per IP). Anonymous requests
// carry a cache-busting query parameter so a CDN in front of the API cannot
// answer them from cache, and any CDN cache headers seen are printed.
//
// Publishing puts the test post into /home's beneficiaries.latest for a few
// seconds — run it at a quiet time.

import { crc32 } from 'node:zlib';
import { randomBytes } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { createApiClient } from './lib/api-client.mjs';
import { loadProdEnv } from './lib/prod-env.mjs';

loadProdEnv();

const REQUIRED = ['API_ORIGIN', 'ADMIN_EMAIL', 'ADMIN_PASSWORD'];
if (process.env.CONFIRM_PROD_WRITE !== 'yes' || REQUIRED.some((name) => !process.env[name])) {
  console.error('prod-smoke-041 writes to the target deployment and refuses to start without:');
  console.error('  CONFIRM_PROD_WRITE=yes, API_ORIGIN, ADMIN_EMAIL, ADMIN_PASSWORD');
  const missing = [...(process.env.CONFIRM_PROD_WRITE === 'yes' ? [] : ['CONFIRM_PROD_WRITE=yes']), ...REQUIRED.filter((n) => !process.env[n])];
  console.error(`Missing: ${missing.join(', ')}`);
  process.exit(1);
}

const ORIGIN = process.env.API_ORIGIN.replace(/\/+$/, '');
const MARKER = `[smoke-041 ${new Date().toISOString()}]`;
const client = createApiClient({ origin: ORIGIN });
const CDN_HEADERS = ['age', 'x-cache', 'cf-cache-status', 'x-hcdn-cache-status', 'x-litespeed-cache', 'x-qc-cache', 'x-proxy-cache'];

let session;
const created = { postId: null, slug: null, oldSlug: null, assets: [] };
const cdnSeen = new Set();
let failures = 0;

function step(label) {
  console.log(`\n${label}`);
}

function check(label, ok, detail) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? ` — ${detail}` : ''}`);
  if (!ok) {
    failures += 1;
    throw new Error(`stopped at: ${label}`);
  }
}

function noteCdn(headers) {
  for (const name of CDN_HEADERS) {
    const value = headers.get(name);
    if (value !== null) cdnSeen.add(`${name}: ${value}`);
  }
}

const bust = () => `cb=${Date.now()}-${randomBytes(3).toString('hex')}`;
const withBust = (url) => `${url}${url.includes('?') ? '&' : '?'}${bust()}`;

/** Anonymous GET: no cookie, cache-busted, body read as JSON unless `headOnly`. */
async function anon(url, { headOnly = false } = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 30_000);
  try {
    const res = await fetch(withBust(url), { signal: controller.signal, redirect: 'manual' });
    noteCdn(res.headers);
    if (headOnly) {
      controller.abort();
      return { status: res.status, headers: res.headers };
    }
    const text = await res.text();
    let body = text;
    try {
      body = JSON.parse(text);
    } catch {
      // not JSON
    }
    return { status: res.status, headers: res.headers, body };
  } finally {
    clearTimeout(timer);
  }
}

const api = (method, path, body) => client.api(method, path, { body, session });

/**
 * Same trick as smoke.mjs's uniquePng(): a 1x1 PNG with a tEXt chunk holding
 * the marker plus random bytes, so checksum dedup can never hand back an asset
 * that already exists on the target (which clean-up would then delete).
 */
function uniquePng() {
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
  const data = Buffer.from(`Comment\0${MARKER} ${randomBytes(8).toString('hex')}`, 'latin1');
  const type = Buffer.from('tEXt', 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])) >>> 0);
  const iend = png.length - 12;
  return Buffer.concat([png.subarray(0, iend), length, type, data, crc, png.subarray(iend)]);
}

function uniquePdf() {
  return Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n% ${MARKER} ${randomBytes(8).toString('hex')}\n`, 'latin1');
}

/** Upload that insists on a NEW asset (201): a 200 would mean dedup matched an existing file. */
async function uploadNew(buffer, name, mime) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), name);
  const res = await fetch(`${client.base}/admin/media`, {
    method: 'POST',
    headers: { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken },
    body: form,
  });
  const json = await res.json();
  if (res.status === 201) created.assets.push({ id: json.id, publicId: json.publicId, kind: json.kind });
  return { status: res.status, body: json };
}

async function run() {
  step('1. Upload a unique PNG (Arabic alt text) and a unique PDF');
  const png = await uploadNew(uniquePng(), 'smoke-041.png', 'image/png');
  check('PNG uploaded as a new asset (201)', png.status === 201, `${png.status}`);
  const alt = await api('PATCH', `/admin/media/${png.body.id}`, { altAr: `صورة اختبار ${MARKER}`, altEn: `test image ${MARKER}` });
  check('Arabic alt text set', alt.status === 200, `${alt.status}`);
  const pdf = await uploadNew(uniquePdf(), 'smoke-041.pdf', 'application/pdf');
  check('PDF uploaded as a new asset (201)', pdf.status === 201, `${pdf.status}`);

  step('2. Create a draft post, attach both files');
  const today = new Date().toISOString().slice(0, 10);
  const post = await api('POST', '/admin/beneficiaries', {
    titleAr: `رأي مستفيد ${MARKER}`,
    titleEn: `Beneficiary ${MARKER}`,
    personNameAr: 'مستفيد اختبار',
    personNameEn: 'Test beneficiary',
    bodyAr: `نص اختبار تلقائي ${MARKER}`,
    rating: 5,
    countryAr: 'السنغال',
    countryEn: 'Senegal',
    programmeAr: 'برنامج الاختبار',
    programmeEn: 'Test programme',
    publishedOn: today,
  });
  check('draft created', post.status === 201 && post.body?.isPublished === false, `${post.status}`);
  created.postId = post.body.id;
  created.slug = post.body.slug;
  for (const [asset, caption] of [
    [png.body, `صورة ${MARKER}`],
    [pdf.body, `ملف ${MARKER}`],
  ]) {
    const res = await api('POST', `/admin/beneficiaries/${created.postId}/attachments`, { assetId: asset.id, captionAr: caption, captionEn: `${asset.kind} ${MARKER}` });
    check(`${asset.kind} attached`, res.status === 201, `${res.status}`);
  }

  step('3. Anonymous view of the draft');
  const draftPage = await anon(`${ORIGIN}/api/v1/beneficiaries/${created.slug}`);
  check('post page is 404', draftPage.status === 404, `${draftPage.status}`);
  for (const asset of [png.body, pdf.body]) {
    const res = await anon(`${ORIGIN}/files/${asset.publicId}`, { headOnly: true });
    check(`${asset.kind} file is 404`, res.status === 404, `${res.status}`);
  }

  step('4. Preview token');
  const token = await api('GET', `/admin/preview-token?collection=beneficiary_posts&id=${created.postId}`);
  check('preview token minted', token.status === 200 && typeof token.body?.token === 'string', `${token.status}`);
  const preview = await anon(`${ORIGIN}/api/v1/beneficiaries/${created.slug}?preview=${encodeURIComponent(token.body.token)}`);
  check('preview is 200', preview.status === 200, `${preview.status}`);
  check('preview is Cache-Control: private, no-store', preview.headers.get('cache-control') === 'private, no-store', `${preview.headers.get('cache-control')}`);

  step('5. Publish, then view anonymously');
  const published = await api('PATCH', `/admin/beneficiaries/${created.postId}/publish`, { isPublished: true });
  check('published', published.status === 200, `${published.status}`);
  const page = await anon(`${ORIGIN}/api/v1/beneficiaries/${created.slug}`);
  check('post page is 200', page.status === 200, `${page.status}`);
  const order = (page.body.attachments ?? []).map((a) => a.asset?.publicId);
  check('attachments in order (image, then PDF)', order.join() === [png.body.publicId, pdf.body.publicId].join(), order.join(', '));
  check('cover falls back to the image attachment', page.body.coverAsset?.publicId === png.body.publicId, `${page.body.coverAsset?.publicId}`);
  check('attachment counts are 1 image, 1 pdf', page.body.attachmentCounts?.image === 1 && page.body.attachmentCounts?.pdf === 1, JSON.stringify(page.body.attachmentCounts));
  for (const asset of [png.body, pdf.body]) {
    const res = await anon(`${ORIGIN}/files/${asset.publicId}`, { headOnly: true });
    check(`${asset.kind} file is 200`, res.status === 200, `${res.status}`);
  }
  const inline = await anon(`${ORIGIN}/files/${pdf.body.publicId}?inline=1`, { headOnly: true });
  check(
    'PDF ?inline=1 is inline with no Content-Security-Policy',
    inline.status === 200 && (inline.headers.get('content-disposition') ?? '').startsWith('inline') && inline.headers.get('content-security-policy') === null,
    `${inline.status} ${inline.headers.get('content-disposition')}`,
  );
  const home = await anon(`${ORIGIN}/api/v1/home`);
  const latest = home.body?.beneficiaries?.latest ?? [];
  check("/home's beneficiaries.latest contains the post", latest.some((card) => card.slug === created.slug), `${latest.length} card(s)`);

  step('6. Rename the slug');
  created.oldSlug = created.slug;
  const newSlug = `${created.slug.slice(0, 180)}-r`;
  const renamed = await api('PATCH', `/admin/beneficiaries/${created.postId}`, { slug: newSlug });
  check('slug renamed', renamed.status === 200 && renamed.body?.slug === newSlug, `${renamed.status}`);
  created.slug = newSlug;
  const resolved = await anon(`${ORIGIN}/api/v1/redirects/resolve?path=${encodeURIComponent(`/beneficiaries/${created.oldSlug}`)}`);
  check('the old path redirects to the new one', resolved.status === 200 && resolved.body?.toPath === `/beneficiaries/${newSlug}`, `${resolved.status} ${resolved.body?.toPath}`);

  step('7. Unpublish');
  const unpublished = await api('PATCH', `/admin/beneficiaries/${created.postId}/publish`, { isPublished: false });
  check('unpublished', unpublished.status === 200, `${unpublished.status}`);
  const gone = await anon(`${ORIGIN}/api/v1/beneficiaries/${created.slug}`);
  check('post page is 404 again', gone.status === 404, `${gone.status}`);
  for (const asset of [png.body, pdf.body]) {
    const res = await anon(`${ORIGIN}/files/${asset.publicId}`, { headOnly: true });
    check(`${asset.kind} file is 404 again`, res.status === 404, `${res.status}`);
  }
}

async function cleanUp() {
  console.log('\nClean-up');
  const leftovers = [];
  if (!session) return leftovers;

  if (created.postId) {
    const res = await api('DELETE', `/admin/beneficiaries/${created.postId}`);
    const ok = res.status === 200 || res.status === 404;
    console.log(`  ${ok ? 'done' : 'FAILED'}  post ${created.postId} (attachment rows cascade) — ${res.status}`);
    if (!ok) leftovers.push(`beneficiary post id ${created.postId} ("${MARKER}") — delete it in the dashboard`);
  }
  for (const asset of created.assets) {
    const res = await api('DELETE', `/admin/media/${asset.id}`);
    const ok = res.status === 200 || res.status === 404;
    console.log(`  ${ok ? 'done' : 'FAILED'}  ${asset.kind} asset ${asset.id} — ${res.status}`);
    if (!ok) leftovers.push(`media asset id ${asset.id} (${asset.kind}, ${asset.publicId}) — delete it in the media library`);
  }
  if (created.oldSlug) {
    const fromPath = `/beneficiaries/${created.oldSlug}`;
    const found = await api('GET', `/admin/redirects?q=${encodeURIComponent(created.oldSlug)}&limit=100`);
    const row = (found.body?.data ?? []).find((r) => r.fromPath === fromPath);
    if (!row) {
      console.log(`  none   no redirect row for ${fromPath}`);
    } else {
      const res = await api('DELETE', `/admin/redirects/${row.id}`);
      const ok = res.status === 200;
      console.log(`  ${ok ? 'done' : 'FAILED'}  redirect ${row.id} (${fromPath}) — ${res.status}`);
      if (!ok) leftovers.push(`redirect id ${row.id} (${fromPath}) — delete it under Redirects in the dashboard`);
    }
  }
  const out = await api('POST', '/admin/auth/logout');
  console.log(`  ${out.status < 300 ? 'done' : 'note'}  signed out — ${out.status}`);
  console.log('  kept   audit-log rows for everything above — the audit log is append-only by design');
  return leftovers;
}

async function main() {
  console.log(`prod-smoke-041 — WRITES to ${ORIGIN} as ${process.env.ADMIN_EMAIL.replace(/^(.).*@/, '$1***@')}`);
  console.log(`Marker: ${MARKER}`);
  console.log('Starting in 5 seconds — Ctrl-C to abort.');
  await sleep(5000);

  // From here on something may exist on the target, so a Ctrl-C cleans up
  // before exiting instead of leaving it there. A second Ctrl-C exits at once.
  process.once('SIGINT', async () => {
    console.log('\nInterrupted — cleaning up (Ctrl-C again to exit immediately).');
    process.once('SIGINT', () => process.exit(130));
    const left = await cleanUp().catch((err) => [`clean-up itself failed: ${err.message}`]);
    for (const item of left) console.log(`  could NOT clean up: ${item}`);
    process.exit(130);
  });

  let leftovers = [];
  try {
    session = await client.loginAs(process.env.ADMIN_EMAIL, process.env.ADMIN_PASSWORD);
    const me = await api('GET', '/admin/me');
    const role = me.body?.user?.role ?? me.body?.role;
    check('signed in as an admin (clean-up needs admin-only deletes)', me.status === 200 && role === 'admin', `${me.status} ${role}`);
    await run();
  } catch (err) {
    if (!/^stopped at:/.test(err.message)) {
      failures += 1;
      console.log(`  ERROR ${err.message}`);
    }
  } finally {
    leftovers = await cleanUp().catch((err) => [`clean-up itself failed: ${err.message} — check the post, assets and redirect marked "${MARKER}"`]);
  }

  if (cdnSeen.size) console.log(`\nCDN/cache headers seen on anonymous responses: ${[...cdnSeen].join('; ')}`);
  if (leftovers.length) {
    console.log('\nCould NOT clean up:');
    for (const item of leftovers) console.log(`  - ${item}`);
  }
  console.log(failures || leftovers.length ? `\nFAILED (${failures} check(s), ${leftovers.length} leftover(s)).` : '\nAll steps passed; nothing left behind.');
  process.exit(failures || leftovers.length ? 1 : 0);
}

await main();
