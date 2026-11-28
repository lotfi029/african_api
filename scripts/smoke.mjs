#!/usr/bin/env node
// scripts/smoke.mjs — grows one case per completion-plan fix (18-completion-plan.md),
// instead of being written from scratch at the end. Each case hits the running
// API over HTTP as an authenticated admin and asserts one documented
// behaviour. Not a full test suite: no fixtures, no isolation between runs,
// created rows are deleted by each case itself on the way out.
//
// Usage:
//   npm run build && npm start   (or start:dev) in one terminal
//   node scripts/smoke.mjs       in another
//
// Requires BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD in .env and a
// migrated + seeded database.

import 'dotenv/config';
import { crc32 } from 'node:zlib';
import { createHash, randomBytes } from 'node:crypto';
import { readFile, stat, unlink } from 'node:fs/promises';
import path from 'node:path';
import sharp from 'sharp';
import mysql from 'mysql2/promise';
import { dbFromEnv } from './lib/database-url.mjs';
import { createApiClient } from './lib/api-client.mjs';

const PORT = process.env.PORT ?? '3900';
const BASE = `http://localhost:${PORT}/api/v1`;
const HEALTH_URL = `http://localhost:${PORT}/health`;
const EMAIL = process.env.BOOTSTRAP_ADMIN_EMAIL;
const PASSWORD = process.env.BOOTSTRAP_ADMIN_PASSWORD;

// A minimal, valid 1x1 transparent PNG — real magic bytes, so `file-type`
// classifies it as `image/png` the same way a real upload would.
const TINY_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64',
);

/**
 * `MediaService.upload()` dedupes by checksum (trap 4) — re-uploading the
 * exact same bytes returns the *existing* asset, alt text and all. Every
 * case that needs a fresh, alt-less asset must upload genuinely unique
 * bytes, or it silently inherits state an earlier case already mutated.
 * Inserts a spec-compliant `tEXt` chunk (correct length + CRC32) before
 * `IEND` so the PNG stays valid for both `file-type`'s magic-byte sniff and
 * sharp's real decode, just no longer byte-identical between calls.
 */
function uniquePng() {
  const type = Buffer.from('tEXt', 'ascii');
  const data = Buffer.from(`smoke:${Date.now()}:${Math.random()}`, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([type, data])) >>> 0);
  const chunk = Buffer.concat([length, type, data, crc]);
  const iendStart = TINY_PNG.length - 12; // IEND is always the trailing 4(length)+4(type)+0(data)+4(crc)
  return Buffer.concat([TINY_PNG.subarray(0, iendStart), chunk, TINY_PNG.subarray(iendStart)]);
}

// `admin` is the default session every existing case implicitly used before
// B0-4 needed a second, non-admin one — kept as a mutable object (not the
// old bare `let cookie`/`let csrfToken`) so `api()` can default its
// `session` parameter to it without every call site changing.
let admin = { cookie: '', csrfToken: '' };

// The session handling itself lives in scripts/lib/api-client.mjs (doc 43 T4);
// these wrappers keep every call site here unchanged, including `session`
// defaulting to `admin`.
const client = createApiClient({ origin: `http://localhost:${PORT}` });

function api(method, path, { body, session = admin } = {}) {
  return client.api(method, path, { body, session });
}

const loginAs = client.loginAs;

// /admin/auth/login carries its own @Throttle (5/min per IP, independent of
// AuthService's per-email limiter — see M1/5.2's comment). Across a full
// suite run, every real login-route hit shares that one budget: the initial
// admin login in main(), B0-6's pending-invitee attempt, M1/5.2's two raw
// logins around the reset, and (without this) two separate loginAs() calls
// for the same seeded editor in the 7.4/7.5 and B0-4 tests — six total,
// enough to 429 the last one on a fast run where the whole suite finishes
// inside one 60s window. The editor's credentials and role don't change
// between those two tests (both run before M1/5.2 resets that account), so
// caching the session here removes one of the six.
let cachedEditorSession;
async function editorSession() {
  cachedEditorSession ??= await loginAs('editor@homeafrican.com', PASSWORD);
  return cachedEditorSession;
}

async function uploadTinyPng(session = admin) {
  const form = new FormData();
  form.append('file', new Blob([uniquePng()], { type: 'image/png' }), `smoke-${Date.now()}.png`);
  const res = await fetch(`${BASE}/admin/media`, {
    method: 'POST',
    headers: { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken },
    body: form,
  });
  const json = await res.json();
  if (!res.ok) throw new Error(`upload failed: ${res.status} ${JSON.stringify(json)}`);
  return json;
}

/**
 * 7.6: GET /admin/media is now genuinely paginated (max 100/page, NFR-12),
 * so a specific known asset is no longer guaranteed to be on the first
 * page once the library accumulates enough rows — this repo's dev
 * database alone has passed 200 from repeated test runs. No `GET /:id` on
 * media.controller.ts, so paging through is the correct way to look one up
 * (bounded at 20 pages / 2000 assets, well beyond anything a dev run
 * accumulates).
 */
async function findMediaById(id) {
  for (let page = 1; page <= 20; page++) {
    const res = await api('GET', `/admin/media?page=${page}&limit=100`);
    const found = res.body.data.find((a) => a.id === id);
    if (found) return found;
    if (res.body.data.length < 100) return null; // last page
  }
  return null;
}

/**
 * M1/5.2's lockout-then-reset flow needs a raw, single-use reset token
 * bound to a specific account, and the only way that token is ever handed
 * out is by email — there is no HTTP endpoint that returns one. Seeding
 * one directly mirrors exactly what `AuthService.forgotPassword()` does
 * internally (`INSERT INTO auth_tokens`, `hashToken()` is a bare SHA-256),
 * which is the standard way to test a token-delivery flow without a real
 * mailbox. Every other smoke case in this file is HTTP-only by design;
 * this is the one exception, scoped to setup, not to performing the reset
 * itself (still a real `POST /admin/auth/reset/:token` over HTTP).
 */
async function withDb(fn) {
  const conn = await mysql.createConnection({
    ...dbFromEnv(),
    // Same collation as src/database/database.module.ts, the single source of
    // truth; 0900_ai_ci (used here until doc 43) does not exist on MariaDB 10.11.
    charset: 'utf8mb4_unicode_ci',
  });
  try {
    return await fn(conn);
  } finally {
    await conn.end();
  }
}

function hashToken(token) {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * A flat-color PNG at the given dimensions, heavily compressed so the file
 * size stays tiny regardless of pixel count — this is exactly
 * 26-backend-code-review.md H4's "a 2 MB PNG at 16000x16000px" shape (a
 * small file that decodes to an enormous pixel buffer), generated on the
 * fly instead of checking in a multi-hundred-KB fixture.
 */
async function hugePng(width, height) {
  return sharp({ create: { width, height, channels: 3, background: { r: 12, g: 34, b: 56 } } })
    .png({ compressionLevel: 9, effort: 10 })
    .toBuffer();
}

function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const cases = [];
function test(name, fn) {
  cases.push({ name, fn });
}

// ---------------------------------------------------------------------------
// C1

test('I-1: alt-text gate blocks an attach with no altAr, allows it once set', async () => {
  const asset = await uploadTinyPng();

  const blocked = await api('POST', '/admin/channels', {
    body: { type: 'phone', value: '+966500000000', labelAr: `smoke ${Date.now()}`, iconAssetId: asset.id },
  });
  assert(blocked.status === 409, `expected 409, got ${blocked.status}: ${JSON.stringify(blocked.body)}`);
  assert(blocked.body?.code === 'ALT_TEXT_REQUIRED', `expected ALT_TEXT_REQUIRED, got ${blocked.body?.code}`);

  const altSet = await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'نص بديل تجريبي' } });
  assert(altSet.status === 200, `setAltText failed: ${altSet.status}`);

  const allowed = await api('POST', '/admin/channels', {
    body: { type: 'phone', value: '+966500000000', labelAr: `smoke ${Date.now()}`, iconAssetId: asset.id },
  });
  assert(allowed.status === 201, `expected 201 once alt text is set, got ${allowed.status}: ${JSON.stringify(allowed.body)}`);

  await api('DELETE', `/admin/channels/${allowed.body.id}`);
});

test('I-1: the meeting_attachments bypass controller enforces the same gate', async () => {
  const meetings = await api('GET', '/admin/meetings?limit=1');
  if (!meetings.body?.data?.length) {
    console.log('    (skipped — no meetings in the seed to attach to)');
    return;
  }
  const meetingId = meetings.body.data[0].id;
  const asset = await uploadTinyPng();

  const blocked = await api('POST', `/admin/meetings/${meetingId}/attachments`, { body: { assetId: asset.id } });
  assert(blocked.status === 409, `expected 409, got ${blocked.status}: ${JSON.stringify(blocked.body)}`);
  assert(blocked.body?.code === 'ALT_TEXT_REQUIRED', `expected ALT_TEXT_REQUIRED, got ${blocked.body?.code}`);
});

test('H4: an image over the pixel budget is refused with a typed 422, not a crash', async () => {
  // 12000x12000 = 144 MP, well over image-pipeline.ts's 24 MP
  // limitInputPixels, but a tiny file — the process must reject this fast
  // and stay alive, not decode ~1.7 GB of RGBA and OOM.
  const buffer = await hugePng(12000, 12000);
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'image/png' }), `huge-${Date.now()}.png`);
  const res = await fetch(`${BASE}/admin/media`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
    body: form,
  });
  const body = await res.json();
  assert(res.status === 422, `expected 422, got ${res.status}: ${JSON.stringify(body)}`);
  assert(body.code === 'VALIDATION_FAILED', `expected VALIDATION_FAILED, got ${body.code}`);

  const health = await fetch(HEALTH_URL);
  assert(health.status === 200, `process did not survive the rejected upload: ${health.status}`);
});

test('H4: an image within the pixel budget but exceeding the SMALLINT dimension column is also a typed 422', async () => {
  // 70000x300 = 21 MP (under the 24 MP pixel budget) but 70000px wide — over
  // media_assets.width_px's SMALLINT UNSIGNED range (max 65535).
  const buffer = await hugePng(70000, 300);
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'image/png' }), `thin-${Date.now()}.png`);
  const res = await fetch(`${BASE}/admin/media`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
    body: form,
  });
  const body = await res.json();
  assert(res.status === 422, `expected 422, got ${res.status}: ${JSON.stringify(body)}`);
});

test('I-4: an update that would invalidate a published row is refused', async () => {
  const asset = await uploadTinyPng();
  await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'غلاف تجريبي' } });

  const created = await api('POST', '/admin/library', {
    body: { type: 'image', titleAr: `عنصر تجريبي ${Date.now()}`, languageCode: 'ar', coverAssetId: asset.id },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  const id = created.body.id;

  const published = await api('PATCH', `/admin/library/${id}/publish`, { body: { isPublished: true } });
  assert(published.status === 200 && published.body.isPublished === true, 'publish failed');

  const invalidated = await api('PATCH', `/admin/library/${id}`, { body: { coverAssetId: null } });
  assert(invalidated.status === 409, `expected 409, got ${invalidated.status}: ${JSON.stringify(invalidated.body)}`);
  assert(invalidated.body?.code === 'PUBLISH_BLOCKED', `expected PUBLISH_BLOCKED, got ${invalidated.body?.code}`);

  const stillPublished = await api('GET', `/admin/library/${id}`);
  assert(stillPublished.body.isPublished === true, 'row must remain published after a rejected update');

  await api('DELETE', `/admin/library/${id}`);
});

test('I-3: a mail delivery failure does not take the process down', async () => {
  const before = await api('GET', '/admin/mail/settings');
  await api('PUT', '/admin/mail/settings', {
    body: { isEnabled: true, driver: 'smtp', host: '127.0.0.1', port: 1, encryption: 'none' },
  });
  try {
    const res = await fetch('http://localhost:' + PORT + '/api/v1/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Smoke Test',
        email: 'smoke@example.com',
        message: 'smoke test — please ignore',
        formRenderedAt: Date.now() - 5000,
      }),
    });
    assert(res.status === 201 || res.status === 200, `contact submit itself failed: ${res.status}`);
    // give attemptDelivery's fire-and-forget call a moment to run and fail
    await new Promise((r) => setTimeout(r, 800));
    const health = await fetch(HEALTH_URL);
    assert(health.status === 200, `server did not stay up: /health returned ${health.status}`);
  } finally {
    await api('PUT', '/admin/mail/settings', {
      body: {
        isEnabled: before.body.isEnabled,
        driver: before.body.driver,
        host: before.body.host,
        port: before.body.port,
        encryption: before.body.encryption,
      },
    });
  }
});

test('I-6: mail_log.payload is cleared once a delivery reaches a terminal state', async () => {
  // The seeded mail_settings row is disabled by default (12-database.md §4)
  // — send() marks a disabled-mail message 'skipped' without ever touching
  // `payload`, so this needs mail enabled first to actually exercise the
  // queued -> attemptDelivery -> terminal path I-6 is about. Deliberately
  // *not* setting host/port: MailTransportService.build() returns a null
  // transporter whenever they're unset, which attemptDelivery treats as
  // forceTerminal=true immediately — deterministic, no retry-backoff wait
  // needed (a reachable-but-refused host like 127.0.0.1:1 fails but isn't
  // terminal until MAX_ATTEMPTS, which is a 1+5+15 minute window — too slow
  // for a smoke case to wait out).
  const before = await api('GET', '/admin/mail/settings');
  await api('PUT', '/admin/mail/settings', { body: { isEnabled: true, driver: 'smtp' } });
  try {
    const email = `smoke-i6-${Date.now()}@example.com`;
    const res = await fetch('http://localhost:' + PORT + '/api/v1/contact', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Smoke Test I-6',
        email,
        message: 'smoke test — please ignore',
        formRenderedAt: Date.now() - 5000,
      }),
    });
    assert(res.status === 200 || res.status === 201, `contact submit failed: ${res.status}`);

    await new Promise((r) => setTimeout(r, 800));
    const log = await api('GET', '/admin/mail/log?template=contact_ack&limit=20');
    assert(log.status === 200, `mail log fetch failed: ${log.status}`);
    const row = log.body.data.find((r) => r.toEmail === email);
    assert(row, 'no mail_log row found for this submission — did the request even reach ContactService.submit?');
    assert(row.status === 'sent' || row.status === 'failed', `expected a terminal status, got ${row.status}`);
    // H3: the API no longer returns `payload` at all (it could contain a
    // live reset/invite link) — `hasPayload` is the projection's stand-in,
    // and it must still reflect the same nulled-at-terminal-state fact.
    assert('payload' in row === false, `expected "payload" to be absent from the API response entirely, got ${JSON.stringify(row)}`);
    assert(row.hasPayload === false, `expected hasPayload to be false once terminal, got ${JSON.stringify(row.hasPayload)}`);
  } finally {
    await api('PUT', '/admin/mail/settings', {
      body: {
        isEnabled: before.body.isEnabled,
        driver: before.body.driver,
        host: before.body.host,
        port: before.body.port,
        encryption: before.body.encryption,
      },
    });
  }
});

test('B1-4: an unrecognised library link is refused at save, not saved as a silent draft', async () => {
  // No network needed — matchProviderUrl() rejects this purely on shape,
  // before resolveProvider() would ever attempt an oEmbed call.
  const created = await api('POST', '/admin/library', {
    body: {
      type: 'video',
      titleAr: `فيديو تجريبي ${Date.now()}`,
      languageCode: 'ar',
      sourceUrl: 'https://example.com/not-a-supported-provider',
    },
  });
  assert(created.status === 422, `expected 422, got ${created.status}: ${JSON.stringify(created.body)}`);
  assert(created.body?.code === 'UNSUPPORTED_PROVIDER', `expected UNSUPPORTED_PROVIDER, got ${created.body?.code}`);

  // The preview endpoint must throw the identical thing — that consistency
  // is the whole point of B1-4.
  const previewed = await api('POST', '/admin/library/resolve', { body: { url: 'https://example.com/not-a-supported-provider' } });
  assert(previewed.status === created.status && previewed.body?.code === created.body?.code,
    `resolve() and create() disagree on an unsupported link: ${previewed.status}/${previewed.body?.code} vs ${created.status}/${created.body?.code}`);
});

test('I-2/I-5: a resolved library item never gets a null-alt cover (best-effort, needs network)', async () => {
  const resolved = await api('POST', '/admin/library/resolve', {
    body: { url: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ' }, // Blender's "Big Buck Bunny" trailer — public, stable
  });
  if (resolved.status !== 201 && resolved.status !== 200) {
    console.log(`    (skipped — resolver call failed, likely no network in this environment: ${resolved.status})`);
    return;
  }
  const created = await api('POST', '/admin/library', {
    body: {
      type: 'video',
      titleAr: `فيديو تجريبي ${Date.now()}`,
      languageCode: 'ar',
      sourceUrl: 'https://www.youtube.com/watch?v=aqz-KE-bpKQ',
    },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  try {
    if (!created.body.coverAssetId) {
      console.log('    (skipped — resolver did not return artwork this time)');
      return;
    }
    const cover = await findMediaById(created.body.coverAssetId);
    assert(cover, 'resolved cover asset not found in media list');
    assert(cover.altAr, 'resolved cover asset has a null altAr — I-2 regressed');
  } finally {
    await api('DELETE', `/admin/library/${created.body.id}`);
  }
});

// ---------------------------------------------------------------------------
// Task 1 (26-backend-code-review.md / 28-caching-review.md) — the library
// public cache tag mismatch: writes purged `library_items` (the table
// name) and `home`, but the public routes are stored under `'library'`, so
// nothing ever purged the tag the public site actually reads from. Fixed by
// adding 'library' to the collection's extraPurgeTags (library-items.
// controller.ts) plus a boot-time assertion (CacheTagAssertion) that makes
// this category of mistake unshippable. Uses an `image` item, not a
// provider link, so this needs no network call — `publishRules` only
// requires a coverAssetId for that type.

test('cache: publishing, reordering and unpublishing a library item is immediately visible on the public site', async () => {
  const asset = await uploadTinyPng();
  await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'غلاف تجريبي' } });

  const created = await api('POST', '/admin/library', {
    body: {
      type: 'image',
      titleAr: `صورة تجريبية ${Date.now()}`,
      languageCode: 'ar',
      coverAssetId: asset.id,
      isPublished: false,
    },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  const id = created.body.id;

  try {
    // publish → must appear on the public list immediately, not after the TTL.
    const published = await api('PATCH', `/admin/library/${id}/publish`, { body: { isPublished: true } });
    assert(published.status === 200, `publish failed: ${published.status}: ${JSON.stringify(published.body)}`);

    const afterPublish = await fetch(`${BASE}/library/images`).then((r) => r.json());
    assert(
      afterPublish.data.some((i) => i.id === id),
      'a freshly published library item did not appear on GET /library/images — the "library" cache tag is not being purged',
    );

    // reorder → the new order must be visible immediately.
    const reordered = await api('POST', '/admin/library/reorder', { body: [{ id, sortOrder: -1 }] });
    assert(reordered.status === 200 || reordered.status === 201, `reorder failed: ${reordered.status}`);
    const afterReorder = await fetch(`${BASE}/library/images`).then((r) => r.json());
    assert(
      afterReorder.data[0]?.id === id,
      'reordering to sortOrder -1 did not move the item to the front of the public list — reorder is not purging "library"',
    );

    // unpublish → the content-safety case: must disappear immediately, not
    // stay visible for up to CACHE_TTL_SECONDS * 10 behind a CDN.
    const unpublished = await api('PATCH', `/admin/library/${id}/publish`, { body: { isPublished: false } });
    assert(unpublished.status === 200, `unpublish failed: ${unpublished.status}`);
    const afterUnpublish = await fetch(`${BASE}/library/images`).then((r) => r.json());
    assert(
      !afterUnpublish.data.some((i) => i.id === id),
      'an unpublished library item is still visible on GET /library/images — this is the content-safety case Task 1 exists for',
    );
  } finally {
    await api('DELETE', `/admin/library/${id}`);
  }
});

// ---------------------------------------------------------------------------
// Task 2 (26-backend-code-review.md / 28-caching-review.md §3) — error
// responses on a cached route used to inherit the "public, max-age=..."
// header CacheInterceptor set unconditionally at the top of intercept(),
// before the handler had run. HttpExceptionFilter's response.status()...
// never cleared it, so a transient 500 (a MySQL blip during a deploy) would
// be cached by a CDN as fresh for the full TTL and served stale for up to
// 10x that afterwards. Fixed by moving the header writes into the only
// paths that are actually known-cacheable (a hit, and tap() on success),
// plus a route-independent `Cache-Control: no-store` in the exception
// filter for every response >=400.
//
// Correction to 26-backend-code-review.md H2/3.3: that finding assumes
// Express's `qs`-style query parser turns `?q[x]=y` into an object
// (`query.q = {x:'y'}`). Verified directly against this app (Express 5.2.1,
// no `app.set('query parser', 'extended')` anywhere in main.ts): Express 5's
// *default* query parser is `'simple'` (Node's built-in `querystring`), not
// `qs` — `qs` is present in package-lock.json only as some other package's
// transitive dependency. `querystring.parse('lang[a]=b')` produces the flat
// key `{'lang[a]': 'b'}`, not a nested object, and a live `?lang[a]=b` /
// `?q[x]=y` request against this app returns a normal 200. The underlying
// H2 severity claim was still correct, via a different, real mechanism:
// `querystring.parse` turns a *repeated* key into an array
// (`?q=a&q=b` → `{q:['a','b']}`), and `normalizeAr(['a','b'])` threw the
// same "s.toLowerCase is not a function" — and, more broadly than H2 named,
// the identical shape crashed `LocaleInterceptor.resolveLocale()` on a
// repeated `?lang=` key, which — being a global `APP_INTERCEPTOR` — was
// reachable from *every* route in the app, not only the ones H2 lists.
// Task 3.3's `readString()`/`asString()` guards (`typeof value === 'string'`)
// now cover every one of these call sites, including that global one, so
// `?q=a&q=b` and `?lang=a&lang=b` are both a plain 200 today — which means
// this Task 2 test can no longer use either as its forcing mechanism.

test('cache: an error response on a cached route is never served with a public Cache-Control', async () => {
  // An unknown library `:type` is a permanent, un-fixable-away 404
  // (ProblemException) on the same cached, @CacheTags('library') route —
  // unlike the query-parsing bugs above, there is no future fix that turns
  // this into a 200, so it is a stable forcing mechanism for this
  // assertion regardless of what else changes in this controller.
  const res = await fetch(`${BASE}/library/not-a-real-library-type`);
  assert(res.status === 404, `expected 404 for an unknown library type, got ${res.status}`);
  const cacheControl = res.headers.get('cache-control');
  assert(cacheControl === 'no-store', `error response on a cached route must be Cache-Control: no-store, got: ${cacheControl}`);

  // And the success path must still be genuinely cacheable — the fix must
  // not have accidentally suppressed the header on the happy path.
  const ok = await fetch(`${BASE}/library/videos`);
  assert(ok.status === 200, `sanity check failed: ${ok.status}`);
  const okCacheControl = ok.headers.get('cache-control');
  assert(okCacheControl?.includes('public') && okCacheControl?.includes('max-age'), `expected a public Cache-Control on success, got: ${okCacheControl}`);
});

// ---------------------------------------------------------------------------

test('H1/H2: an absurd page number and a non-string query value never 500 on either public list controller', async () => {
  // H1: a huge page must clamp to an empty page, not a multi-billion-row
  // OFFSET query against MySQL.
  for (const path of ['/library/videos', '/news']) {
    const res = await fetch(`${BASE}${path}?page=900000000&limit=48`);
    assert(res.status === 200, `${path}?page=900000000 must not error, got ${res.status}`);
    const body = await res.json();
    assert(Array.isArray(body.data) && body.data.length === 0, `${path}?page=900000000 must return an empty page, got ${JSON.stringify(body).slice(0, 200)}`);
  }

  // H2: bracket notation does NOT reproduce on this app (Express 5's
  // default 'simple' query parser, not qs — see the correction above) but
  // must still never 500 even if that assumption changes later.
  for (const suffix of ['q%5Bx%5D=y', 'lang%5Ba%5D=b']) {
    const res = await fetch(`${BASE}/library/videos?${suffix}`);
    assert(res.status < 500, `?${suffix} must not 500, got ${res.status}`);
  }

  // H2, the real mechanism: a repeated key becomes an array under
  // querystring.parse. Must never 500 on either public list controller,
  // and — the case that actually broke, since LocaleInterceptor is global —
  // must not 500 on completely unrelated routes either.
  for (const path of ['/library/videos?q=a&q=b', '/library/videos?lang=a&lang=b', '/news?page=a&page=b', '/home?lang=a&lang=b', '/languages?lang=a&lang=b']) {
    const res = await fetch(`${BASE}${path}`);
    assert(res.status < 500, `${path} must not 500, got ${res.status}`);
  }
});

// ---------------------------------------------------------------------------
// H5

test('016: the hero video thumbnail — picked image is public on /home, refuses deletion while used, and clears', async () => {
  const before = (await api('GET', '/admin/settings')).body;
  const noAlt = await uploadTinyPng();
  const refused = await api('PUT', '/admin/settings', { body: { introCoverAssetId: noAlt.id } });
  assert(refused.status === 409, `an alt-less image must be refused (409), got ${refused.status}`);

  const asset = await uploadAltImage();
  try {
    const set = await api('PUT', '/admin/settings', { body: { introCoverAssetId: asset.id } });
    assert(set.status === 200 && set.body.introCoverAssetId === asset.id, `set failed: ${set.status} ${JSON.stringify(set.body)}`);

    const home = await fetch(`${BASE}/home`).then((r) => r.json());
    assert(home.settings.introCoverAsset?.publicId === asset.publicId, `/home settings.introCoverAsset: ${JSON.stringify(home.settings.introCoverAsset)}`);
    const pub = await fetch(filesUrl(asset.publicId, '/card'));
    assert(pub.status === 200, `the hero thumbnail must be public, got ${pub.status}`);

    const del = await api('DELETE', `/admin/media/${asset.id}`);
    assert(del.status === 409, `deleting a used thumbnail must be 409, got ${del.status}`);
    assert(del.body.usages?.some((u) => u.entity === 'site_settings'), `usages: ${JSON.stringify(del.body.usages)}`);
  } finally {
    const cleared = await api('PUT', '/admin/settings', { body: { introCoverAssetId: before.introCoverAssetId ?? null } });
    assert(cleared.status === 200, `restore failed: ${cleared.status}`);
  }
  const after = await fetch(`${BASE}/home`).then((r) => r.json());
  assert((after.settings.introCoverAsset?.publicId ?? null) !== asset.publicId || before.introCoverAssetId === asset.id, 'cleared thumbnail still on /home');
});

test('018: the org chart — a position tree with a member holder, tree rules, delete refused while used', async () => {
  const bodies = (await api('GET', '/admin/bodies')).body.data ?? [];
  const board = bodies.find((b) => b.slug === 'board') ?? bodies[0];
  assert(board, 'no governance body to attach a member to');
  const ids = [];
  let memberId;
  try {
    const root = await api('POST', '/admin/org-positions', { body: { nameAr: 'هيكل تجريبي', nameEn: 'Smoke structure' } });
    assert(root.status === 201, `creating a position failed: ${root.status} ${JSON.stringify(root.body)}`);
    ids.push(root.body.id);
    const child = await api('POST', '/admin/org-positions', { body: { nameAr: 'منصب تابع', parentId: root.body.id } });
    assert(child.status === 201, `creating a child position failed: ${child.status}`);
    ids.push(child.body.id);

    const cycle = await api('PATCH', `/admin/org-positions/${root.body.id}`, { body: { parentId: child.body.id } });
    assert(cycle.status === 400 && cycle.body.field === 'parentId' && cycle.body.reason === 'CYCLE', `a cycle must be 400 CYCLE on parentId: ${cycle.status} ${JSON.stringify(cycle.body)}`);
    const self = await api('PATCH', `/admin/org-positions/${root.body.id}`, { body: { parentId: root.body.id } });
    assert(self.status === 400 && self.body.reason === 'SELF_PARENT', `self-parent must be 400, got ${self.status}`);

    const bad = await api('POST', '/admin/members', { body: { bodyId: board.id, nameAr: 'عضو', roleAr: 'عضو', orgPositionId: '999999999' } });
    assert(bad.status === 400 && bad.body.field === 'orgPositionId', `a missing position must be 400 on orgPositionId, got ${bad.status}`);
    const member = await api('POST', '/admin/members', {
      body: { bodyId: board.id, nameAr: 'عضو تجريبي', nameEn: 'Smoke member', roleAr: 'عضو', orgPositionId: child.body.id },
    });
    assert(member.status === 201, `linking a member failed: ${member.status} ${JSON.stringify(member.body)}`);
    memberId = member.body.id;

    const chart = await fetch(`${BASE}/org-chart?lang=en`).then((r) => r.json());
    const node = chart.data.find((n) => n.id === root.body.id);
    assert(node?.name === 'Smoke structure' && node.tone === 'neutral', `GET /org-chart root: ${JSON.stringify(node)}`);
    assert(node.children[0]?.holders[0]?.name === 'Smoke member' && node.children[0].tone === 'sky', `holder: ${JSON.stringify(node.children)}`);

    const inUse = await api('DELETE', `/admin/org-positions/${child.body.id}`);
    assert(inUse.status === 409 && inUse.body.code === 'RESOURCE_IN_USE', `deleting a held position must be 409, got ${inUse.status}`);
    assert(inUse.body.usages?.some((u) => u.entity === 'body_members'), `usages: ${JSON.stringify(inUse.body.usages)}`);
  } finally {
    if (memberId) await api('DELETE', `/admin/members/${memberId}`);
    for (const id of ids.reverse()) await api('DELETE', `/admin/org-positions/${id}`);
  }
});

test('H5: /files/:publicId is gated on the owning row\'s publish state', async () => {
  // A fresh, unpublished item this case owns (finding D in 29-backend-
  // fix-prompt.md's plan: the dev fixtures already contain 40 orphaned
  // assets referencing no row at all — never hardcode an asset id from
  // fixture data, since it may be one of those and prove nothing).
  const asset = await uploadTinyPng();
  await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'غلاف تجريبي H5' } });
  const created = await api('POST', '/admin/library', {
    body: {
      type: 'image',
      titleAr: `صورة H5 ${Date.now()}`,
      languageCode: 'ar',
      coverAssetId: asset.id,
      isPublished: false,
    },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  const itemId = created.body.id;

  // /files/* is deliberately excluded from the versioned /api/v1 prefix
  // (main.ts's setGlobalPrefix `exclude` list) — BASE must not be used here.
  const filesUrl = `http://localhost:${PORT}/files/${asset.publicId}`;

  try {
    // Anonymous, unpublished: 404, indistinguishable from a missing asset,
    // and never cached.
    let res = await fetch(filesUrl);
    assert(res.status === 404, `anonymous fetch of an unpublished asset must 404, got ${res.status}`);
    assert(res.headers.get('cache-control') === 'no-store', `a 404 here must be no-store, got: ${res.headers.get('cache-control')}`);

    // Signed-in (editor previewing their own draft): 200, but private/
    // no-store — must never be handed the year-long immutable header.
    res = await fetch(filesUrl, { headers: { Cookie: admin.cookie } });
    assert(res.status === 200, `signed-in fetch of an unpublished asset must succeed, got ${res.status}`);
    assert(res.headers.get('cache-control') === 'private, no-store', `expected private/no-store, got: ${res.headers.get('cache-control')}`);

    // Publish it — now anonymous access must succeed, with the normal
    // public/immutable header.
    const published = await api('PATCH', `/admin/library/${itemId}/publish`, { body: { isPublished: true } });
    assert(published.status === 200, `publish failed: ${published.status}`);
    res = await fetch(filesUrl);
    assert(res.status === 200, `anonymous fetch of a now-published asset must succeed, got ${res.status}`);
    assert(res.headers.get('cache-control') === 'public, max-age=31536000, immutable', `expected the public immutable header, got: ${res.headers.get('cache-control')}`);
  } finally {
    await api('DELETE', `/admin/library/${itemId}`);
  }
});

// ---------------------------------------------------------------------------
// Task 4 (unblock the frontend)

test('4.1/3a: ?itemLang= narrows the library list (incl. on a second cache-key request); ?lang= (the UI locale) must not', async () => {
  const unfiltered = await api('GET', '/library/videos');
  const languages = new Set(unfiltered.body.data.map((i) => i.languageCode));
  if (languages.size < 2) {
    console.log('    (skipped — seed data spans fewer than 2 languages for this type)');
    return;
  }
  const [lang] = languages;

  const first = await api('GET', `/library/videos?itemLang=${lang}`);
  assert(first.status === 200, `first itemLang request failed: ${first.status}`);
  assert(first.body.data.every((i) => i.languageCode === lang), `itemLang=${lang} did not narrow the list: ${JSON.stringify(first.body.data.map((i) => i.languageCode))}`);
  assert(first.body.total < unfiltered.body.total, 'itemLang filter did not reduce the total — is it being applied at all?');

  // Same query again — if the cache key doesn't include itemLang, this
  // would silently return whatever the *first* cached itemLang value was.
  const second = await api('GET', `/library/videos?itemLang=${lang}`);
  assert(second.body.data.every((i) => i.languageCode === lang), 'second request with the same itemLang returned a different (stale/wrong) list — the cache key is not keyed on itemLang');

  // 30-backend-finishing-prompt.md §2 task 3a: `?lang=` is the UI locale
  // (the frontend's HTTP interceptor appends it to *every* request) and
  // must never be read as this endpoint's content-language facet — the
  // fallback this replaces (`itemLang ?? lang`) silently facet-filtered
  // every library page by the visitor's UI locale. `en` is deliberately
  // not among this type's seeded languageCodes (ar/ha only), so the old
  // fallback would have narrowed this to an empty list; the fix must
  // return the same total as no filter at all.
  const viaUiLocale = await api('GET', '/library/videos?lang=en');
  assert(viaUiLocale.body.total === unfiltered.body.total, `?lang= (UI locale) must be ignored as a content filter, got total ${viaUiLocale.body.total} vs unfiltered ${unfiltered.body.total}`);
});

test('4.2: /home carries governance counts that match the database', async () => {
  const home = await api('GET', '/home');
  assert(home.status === 200, `GET /home failed: ${home.status}`);
  const gov = home.body.governance;
  assert(gov, 'GET /home is missing "governance"');
  for (const section of ['documents', 'members', 'meetings']) {
    assert(section in gov, `governance.${section} is missing`);
  }
  assert(typeof gov.documents.total === 'number', 'governance.documents.total must be a number');
  const sumByCategory = Object.values(gov.documents.byCategory).reduce((a, b) => a + b, 0);
  assert(sumByCategory === gov.documents.total, `governance.documents.total (${gov.documents.total}) must equal the sum of byCategory (${sumByCategory})`);
  for (const body of ['assembly', 'board']) {
    assert(typeof gov.members[body] === 'number', `governance.members.${body} must be a number`);
    assert(typeof gov.meetings[body] === 'number', `governance.meetings.${body} must be a number`);
  }
});

test('4.3: GET /redirects/resolve serves a legacy path and increments hits, with per-path cache isolation', async () => {
  const list = await api('GET', '/admin/redirects?limit=1');
  if (list.body.data.length < 1) {
    console.log('    (skipped — no seeded redirects to resolve against)');
    return;
  }
  const row = list.body.data[0];
  const hitsBefore = row.hits;

  const encodedPath = encodeURIComponent(row.fromPath);
  const resolved = await fetch(`${BASE}/redirects/resolve?path=${encodedPath}`);
  assert(resolved.status === 200, `resolve failed: ${resolved.status}`);
  const body = await resolved.json();
  assert(body.toPath === row.toPath, `expected toPath ${row.toPath}, got ${body.toPath}`);
  assert(body.statusCode === row.statusCode, `expected statusCode ${row.statusCode}, got ${body.statusCode}`);

  // Missing/unknown path — a typed 4xx, never a 500 or a silent match.
  const unknown = await fetch(`${BASE}/redirects/resolve?path=/this-path-does-not-exist-${Date.now()}`);
  assert(unknown.status === 404, `expected 404 for an unknown path, got ${unknown.status}`);
  const missingParam = await fetch(`${BASE}/redirects/resolve`);
  assert(missingParam.status === 400, `expected 400 with no path param, got ${missingParam.status}`);

  await new Promise((r) => setTimeout(r, 300)); // the hits increment is fire-and-forget
  const after = await api('GET', `/admin/redirects/${row.id}`);
  assert(after.body.hits === hitsBefore + 1, `expected hits to increment from ${hitsBefore} to ${hitsBefore + 1}, got ${after.body.hits}`);
});

// ---------------------------------------------------------------------------

test('7.1: FR-H-10 feature icons — a valid token round-trips through /home, an invalid one is rejected', async () => {
  const created = await api('POST', '/admin/about-items', {
    body: { kind: 'feature', icon: 'globe', titleAr: `ميزة تجريبية ${Date.now()}`, isPublished: true },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  const id = created.body.id;

  try {
    assert(created.body.icon === 'globe', `expected icon 'globe' on create, got ${created.body.icon}`);

    const invalid = await api('PATCH', `/admin/about-items/${id}`, { body: { icon: 'not-a-real-icon' } });
    assert(invalid.status === 400, `expected 400 for an unknown icon token, got ${invalid.status}`);

    const home = await api('GET', '/home');
    const feature = home.body.aboutItems.feature.find((f) => f.id === id);
    assert(feature, 'newly created published feature not found on /home');
    assert(feature.icon === 'globe', `expected /home to carry the icon, got ${JSON.stringify(feature.icon)}`);
  } finally {
    await api('DELETE', `/admin/about-items/${id}`);
  }
});

test('7.2: FR-V-02 hasMinutes reports whether a meeting has minutes attached, on the list and the detail route', async () => {
  const meetings = await api('GET', '/admin/meetings?limit=1');
  if (meetings.body.data.length < 1) {
    console.log('    (skipped — no seeded meetings to attach minutes to)');
    return;
  }
  const meeting = meetings.body.data[0];
  const originalMinutesAssetId = meeting.minutesAssetId ?? null;
  const bodies = await api('GET', '/admin/bodies');
  const body = bodies.body.data.find((b) => b.id === meeting.bodyId);
  assert(body, `could not find the governance body (${meeting.bodyId}) owning this meeting`);

  // A PDF, not an image: assertAltTextReady's ALT_TEXT_REQUIRED gate (crud.
  // factory.ts) only blocks kind='image' assets with no altAr — a real
  // minutes attachment is a PDF and is exempt, same as media.service.ts's
  // magic-byte check requires.
  const pdfBuffer = Buffer.from(`%PDF-1.4\n1 0 obj<<>>endobj\n%%EOF smoke-7.2-${Date.now()}`);
  const form = new FormData();
  form.append('file', new Blob([pdfBuffer], { type: 'application/pdf' }), `minutes-${Date.now()}.pdf`);
  const uploadRes = await fetch(`${BASE}/admin/media`, {
    method: 'POST',
    headers: { Cookie: admin.cookie, 'X-CSRF-Token': admin.csrfToken },
    body: form,
  });
  const asset = await uploadRes.json();
  assert(uploadRes.status === 201, `PDF upload failed: ${uploadRes.status}: ${JSON.stringify(asset)}`);

  try {
    const patched = await api('PATCH', `/admin/meetings/${meeting.id}`, { body: { minutesAssetId: asset.id } });
    assert(patched.status === 200, `attaching minutes failed: ${patched.status}: ${JSON.stringify(patched.body)}`);

    const list = await fetch(`${BASE}/governance/bodies/${body.slug}/meetings`).then((r) => r.json());
    const listRow = list.meetings.find((m) => m.id === meeting.id);
    assert(listRow, 'meeting not found on its own public list after attaching minutes');
    assert(listRow.hasMinutes === true, `expected hasMinutes: true on the list, got ${JSON.stringify(listRow.hasMinutes)}`);

    const detail = await fetch(`${BASE}/governance/meetings/${meeting.id}`).then((r) => r.json());
    assert(detail.meeting.hasMinutes === true, `expected hasMinutes: true on the detail route, got ${JSON.stringify(detail.meeting.hasMinutes)}`);
    assert(detail.meeting.minutesAsset !== null, 'detail route should also have a populated minutesAsset');
  } finally {
    // Detach before deleting — media.service.ts's remove() refuses
    // (ASSET_IN_USE) while any row still references it.
    await api('PATCH', `/admin/meetings/${meeting.id}`, { body: { minutesAssetId: originalMinutesAssetId } });
    await api('DELETE', `/admin/media/${asset.id}`);
    const restored = await fetch(`${BASE}/governance/bodies/${body.slug}/meetings`).then((r) => r.json());
    const restoredRow = restored.meetings.find((m) => m.id === meeting.id);
    assert(restoredRow?.hasMinutes === (originalMinutesAssetId !== null), 'hasMinutes did not revert to the original state after restoring minutesAssetId');
  }
});

/**
 * Doc 45 §E3, checked on the 7.4 case's submission below (a complaint with an
 * Arabic-Indic phone): /contact is throttled to 3/hour/IP and the suite
 * already spends all three.
 */
async function assertContactMessageType(row, email) {
  const stored = await withDb(async (conn) => (await conn.query('SELECT message_type AS type, phone FROM contact_messages WHERE id = ?', [row.id]))[0][0]);
  assert(stored?.type === 'complaint', `the type must be stored, got ${stored?.type}`);
  assert(stored.phone === '056 1680733', `the phone must keep digits and spaces only, got ${JSON.stringify(stored.phone)}`);
  assert(row.messageType === 'complaint', `the inbox must carry messageType, got ${row.messageType}`);

  const complaints = await api('GET', '/admin/submissions?type=complaint&limit=100');
  assert(complaints.body.data.some((s) => s.email === email), '?type=complaint must list it');
  assert(complaints.body.data.every((s) => s.kind === 'message' && s.messageType === 'complaint'), 'a type filter must return only messages of that type');
  const enquiries = await api('GET', '/admin/submissions?type=enquiry&limit=100');
  assert(!enquiries.body.data.some((s) => s.email === email), '?type=enquiry must not list a complaint');
  assert((await api('GET', '/admin/submissions?type=spam')).status === 400, 'an unknown type must 400');

  const subject = await withDb(async (conn) => (await conn.query("SELECT subject FROM mail_log WHERE entity_type = 'contact_messages' AND entity_id = ? AND template_key = 'contact_notify'", [row.id]))[0][0]?.subject);
  assert(typeof subject === 'string' && subject.startsWith('[شكوى]'), `the notification subject must start with [شكوى], got ${subject}`);
}

test('7.4/7.5/NFR-09/task4 + doc 45 §E3: FR-E-04 notifyStatus (incl. notify_email unset with mail otherwise enabled), PDPL delete cascades to mail_log, and neither handle() nor remove() ever writes the submitter\'s name/email into audit_log', async () => {
  // Combined into one test, one /contact submission: contact.controller.ts
  // throttles the public endpoint to 3/hour/IP, and I-3 and I-6 already
  // spend two of those three on a single smoke run. A fourth call here
  // (this used to be two separate tests, 7.4 and 7.5) deterministically
  // 429s on every run, clean server or not — not a flaky timing issue, an
  // arithmetic one. One submission is enough to prove all of: it's
  // un-notified (7.4, and 30-backend-finishing-prompt.md §2.4's task 4 —
  // see below); PATCH .../handle and DELETE are both audited without ever
  // recording the name/email (the PDPL fix — handle() is the routine click
  // that runs on every submission, not just a deletion); DELETE is
  // admin-only (7.5); and the delete cascades to mail_log (NFR-09), so the
  // submitter's address doesn't outlive the row it came from by up to 90
  // more days.
  const before = await api('GET', '/admin/mail/settings');
  // task 4: mail *enabled* (not the pre-existing "mail globally disabled"
  // skip cause I-3/I-6 already exercise) but notify_email cleared — the
  // scenario contact.service.ts used to skip the contact_notify send
  // entirely for, writing no mail_log row at all, so notifyStatus read
  // `null`, indistinguishable from a message that predates mail logging.
  await api('PUT', '/admin/mail/settings', { body: { isEnabled: true, driver: before.body.driver, notifyEmail: null } });
  try {
    const fullName = 'Smoke Test 7.4 PDPL';
    const email = `smoke-74-${Date.now()}@example.com`;
    const res = await fetch(`${BASE}/contact`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // Doc 45 §E3 rides on this same submission (the 3/hour budget): a
      // complaint, with a phone typed in Arabic-Indic digits.
      body: JSON.stringify({ fullName, email, phone: ' ٠٥٦ ١٦٨-٠٧٣٣ ', messageType: 'complaint', message: 'un-notified test', formRenderedAt: Date.now() - 5000 }),
    });
    assert(res.status === 200 || res.status === 201, `contact submit failed: ${res.status}`);

    await new Promise((r) => setTimeout(r, 300));
    const subs = await api('GET', '/admin/submissions?limit=20');
    const row = subs.body.data.find((s) => s.email === email);
    assert(row, 'submission not found in the admin list');
    await assertContactMessageType(row, email);
    assert(row.notifyStatus === 'skipped', `expected notifyStatus 'skipped' with notify_email unset, got ${JSON.stringify(row.notifyStatus)}`);

    // NFR-09 precondition: the /contact submission above left at least one
    // mail_log row for this message. Confirmed present now so its absence
    // after the delete below is actually evidence of the cascade, not just
    // of there never having been a row.
    const mailLogBefore = await api('GET', '/admin/mail/log?limit=200');
    const mailRowsBefore = mailLogBefore.body.data.filter((m) => m.entityType === 'contact_messages' && m.entityId === row.id);
    assert(mailRowsBefore.length > 0, 'expected at least one mail_log row for this submission before deletion');

    // task 4: the contact_notify row specifically must exist (not just
    // contact_ack) and carry an error naming the missing recipient — before
    // this fix, mail.service.ts's send() was never even called for
    // contact_notify when notifyEmail was unset, so this row would not
    // exist at all.
    const notifyRow = mailRowsBefore.find((m) => m.templateKey === 'contact_notify');
    assert(notifyRow, 'expected a contact_notify mail_log row even though notify_email is unset — send() must not be skipped by the caller');
    assert(notifyRow.status === 'skipped', `expected the contact_notify row to be 'skipped', got ${notifyRow.status}`);
    assert(notifyRow.error && notifyRow.error.length > 0, 'expected the skipped contact_notify row to carry an error naming the missing recipient');

    // PDPL: mark it handled first — the routine editorial click, and the
    // write most submissions actually go through (unlike the deletion
    // below). Must audit without the name.
    const handled = await api('PATCH', `/admin/submissions/${row.id}/handle`);
    assert(handled.status === 200, `handle failed: ${handled.status}: ${JSON.stringify(handled.body)}`);

    // 7.5: same row, editor is refused, admin succeeds and the deletion is audited.
    let editor;
    try {
      editor = await editorSession();
    } catch {
      editor = null;
    }
    if (editor) {
      const asEditor = await api('DELETE', `/admin/submissions/${row.id}`, { session: editor });
      assert(asEditor.status === 403, `editor deleted a submission (status ${asEditor.status}): ${JSON.stringify(asEditor.body)}`);
    } else {
      console.log('    (editor-role check skipped — no signed-in-able seeded editor)');
    }

    const asAdmin = await api('DELETE', `/admin/submissions/${row.id}`);
    assert(asAdmin.status === 200, `admin delete failed: ${asAdmin.status}: ${JSON.stringify(asAdmin.body)}`);
    assert(asAdmin.body?.deleted === true, `expected { deleted: true }, got ${JSON.stringify(asAdmin.body)}`);

    // NFR-09 cascade: the mail_log row(s) for this entity must be gone too,
    // not just the contact_messages row — otherwise the submitter's address
    // (and, while queued, the rendered name/email/phone/message in
    // `payload`) would sit in mail_log for up to 90 more days.
    const mailLogAfter = await api('GET', '/admin/mail/log?limit=200');
    const mailRowsAfter = mailLogAfter.body.data.filter((m) => m.entityType === 'contact_messages' && m.entityId === row.id);
    assert(mailRowsAfter.length === 0, `expected mail_log rows for this entity to be deleted alongside the message, found ${mailRowsAfter.length}`);

    // audit.interceptor.ts writes the row fire-and-forget (`.insert(...).catch(...)`,
    // never awaited into the response pipeline) — deliberately, so an
    // audit-log failure can never surface as the write's own failure. That
    // means the DELETE's response can reach us before the insert commits;
    // same reasoning as the 300ms wait after the /contact POST above.
    await new Promise((r) => setTimeout(r, 300));
    const audit = await api(`GET`, `/admin/audit?entity=contact_messages&limit=10`);
    const auditRows = audit.body.data.filter((a) => a.entityId === row.id);
    assert(auditRows.some((a) => a.action === 'delete'), 'no delete audit row found for the removed submission');
    assert(auditRows.some((a) => a.action === 'update'), 'no update audit row found for the handle() call');
    // PDPL: neither write (the routine handle(), or the deletion) may put
    // the submitter's name or email anywhere in audit_log — not in the
    // diff, and not in entityLabel, which held the full name before this
    // fix and is otherwise easy to overlook since JSON.stringify(diff)
    // alone wouldn't catch it.
    for (const a of auditRows) {
      const rowText = JSON.stringify(a);
      assert(!rowText.includes(email), `audit row (action=${a.action}) must not preserve the deleted message's email, found it in: ${rowText}`);
      assert(!rowText.includes(fullName), `audit row (action=${a.action}) must not preserve the submitter's name, found it in: ${rowText}`);
    }
  } finally {
    await api('PUT', '/admin/mail/settings', {
      body: {
        isEnabled: before.body.isEnabled,
        driver: before.body.driver,
        host: before.body.host,
        port: before.body.port,
        encryption: before.body.encryption,
        notifyEmail: before.body.notifyEmail,
      },
    });
  }
});

test('7.6: GET /admin/media and the public governance routes are paginated', async () => {
  const media = await api('GET', '/admin/media?page=1&limit=5');
  assert(media.status === 200, `GET /admin/media failed: ${media.status}`);
  for (const key of ['data', 'total', 'page', 'limit']) {
    assert(key in media.body, `/admin/media is missing "${key}" — expected the standard envelope`);
  }
  assert(media.body.data.length <= 5, `expected at most 5 rows for limit=5, got ${media.body.data.length}`);

  // Additive pagination on governance's existing {body,...}/{category,...}
  // shapes — the pre-existing keys must survive untouched (african_web
  // reads them directly) alongside the new total/page/limit.
  const members = await fetch(`${BASE}/governance/bodies/assembly/members?limit=2`).then((r) => r.json());
  assert('body' in members && 'members' in members, 'governance members response lost its existing body/members keys');
  for (const key of ['total', 'page', 'limit']) {
    assert(key in members, `governance members response is missing "${key}"`);
  }
  assert(members.members.length <= 2, `expected at most 2 rows for limit=2, got ${members.members.length}`);
});

test('7.7: FR-M-08 GET /admin/overview gives per-collection counts and a recent-changes feed, to editors too', async () => {
  const res = await api('GET', '/admin/overview');
  assert(res.status === 200, `GET /admin/overview failed: ${res.status}`);
  assert(Array.isArray(res.body.collections) && res.body.collections.length > 0, 'expected a non-empty collections array');
  const libraryItems = res.body.collections.find((c) => c.collection === 'library_items');
  assert(libraryItems, 'expected a library_items row in the collection counts');
  assert(typeof libraryItems.total === 'number' && typeof libraryItems.published === 'number', 'total/published must be numbers, not strings — dataSource.query() returns COUNT/SUM as strings');
  assert(libraryItems.published <= libraryItems.total, `published (${libraryItems.published}) cannot exceed total (${libraryItems.total})`);
  // redirects has no isPublished column — must not appear as a false 0/0 row.
  assert(!res.body.collections.some((c) => c.collection === 'redirects'), 'redirects has no publish concept and should be excluded, not shown as a fake published/total row');

  assert(Array.isArray(res.body.recentActivity) && res.body.recentActivity.length > 0, 'expected a non-empty recentActivity array');
  const entry = res.body.recentActivity[0];
  for (const key of ['entityType', 'action', 'entityLabel', 'createdAt']) {
    assert(key in entry, `recentActivity row is missing "${key}"`);
  }
  // B0-4: audit.controller.ts's actorId/ip_hash/diff are admin-only for a
  // reason (PII in a diff, who-did-what in actorId) — this dashboard route
  // must not leak them back out to every editor through a side door.
  for (const key of ['actorId', 'ipHash', 'diff']) {
    assert(!(key in entry), `recentActivity must not carry "${key}" — B0-4 restricts that to the admin-only audit log`);
  }

  let editor;
  try {
    editor = await editorSession();
  } catch {
    console.log('    (editor-role check skipped — no signed-in-able seeded editor)');
    return;
  }
  const asEditor = await api('GET', '/admin/overview', { session: editor });
  assert(asEditor.status === 200, `FR-M-08 says editors see this dashboard too, got ${asEditor.status}`);
});

test('7.8: FR-G-05 a preview token unlocks exactly the (collection,id) row it was minted for, and is never cached', async () => {
  const asset = await uploadTinyPng();
  await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'غلاف معاينة' } });

  const created = await api('POST', '/admin/library', {
    body: { type: 'image', titleAr: `عنصر معاينة ${Date.now()}`, languageCode: 'ar', coverAssetId: asset.id },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  assert(created.body.isPublished === false, 'a freshly created item must start unpublished for this test to prove anything');
  const { id, slug } = created.body;

  // A second, unrelated row — proves a token only unlocks the exact
  // (collection, id) it was minted for, not just "some valid token".
  const otherPost = await api('POST', '/admin/news', { body: { titleAr: `خبر آخر ${Date.now()}`, publishedOn: '2026-01-01' } });
  assert(otherPost.status === 201, `unrelated post create failed: ${otherPost.status}: ${JSON.stringify(otherPost.body)}`);

  try {
    const noToken = await fetch(`${BASE}/library/items/${slug}`);
    assert(noToken.status === 404, `unpublished item must 404 with no ?preview=, got ${noToken.status}`);

    const badCollection = await api('GET', `/admin/preview-token?collection=nonsense&id=${id}`);
    assert(badCollection.status === 400, `an unknown collection must be rejected at mint time, got ${badCollection.status}`);

    const wrongResource = await api('GET', `/admin/preview-token?collection=posts&id=${otherPost.body.id}`);
    assert(wrongResource.status === 200, `minting a token for a real, different row should succeed, got ${wrongResource.status}`);
    const wrongTokenRes = await fetch(`${BASE}/library/items/${slug}?preview=${wrongResource.body.token}`);
    assert(wrongTokenRes.status === 404, `a token minted for posts/${otherPost.body.id} must not unlock library_items/${id}, got ${wrongTokenRes.status}`);

    const garbage = await fetch(`${BASE}/library/items/${slug}?preview=garbage.garbage`);
    assert(garbage.status === 404, `a malformed token must not unlock preview, got ${garbage.status}`);

    const minted = await api('GET', `/admin/preview-token?collection=library_items&id=${id}`);
    assert(minted.status === 200, `mint failed: ${minted.status}: ${JSON.stringify(minted.body)}`);
    assert(typeof minted.body.token === 'string' && minted.body.token.length > 0, 'expected a non-empty token');

    const previewRes = await fetch(`${BASE}/library/items/${slug}?preview=${minted.body.token}`);
    assert(previewRes.status === 200, `a valid token must unlock the exact row it was minted for, got ${previewRes.status}`);
    assert(previewRes.headers.get('cache-control') === 'private, no-store', `a preview response must never be publicly cacheable, got: ${previewRes.headers.get('cache-control')}`);
    const previewBody = await previewRes.json();
    assert(previewBody.slug === slug, 'preview response is not the row the token was minted for');

    // The trap: a preview request must never poison the shared cache — the
    // very next anonymous request for the same slug, with no token, must
    // still 404, not silently start serving what the preview just saw.
    const stillHidden = await fetch(`${BASE}/library/items/${slug}`);
    assert(stillHidden.status === 404, `a plain request right after a preview must still 404 — the preview must not have been cached, got ${stillHidden.status}`);
  } finally {
    await api('DELETE', `/admin/library/${id}`);
    await api('DELETE', `/admin/news/${otherPost.body.id}`);
  }
});

// ---------------------------------------------------------------------------
// C4

test('C4: POST /reorder on a sortable collection works, PATCH /reorder no longer does', async () => {
  const list = await api('GET', '/admin/channels?limit=2');
  assert(list.status === 200, `list failed: ${list.status}`);
  if (list.body.data.length < 1) {
    console.log('    (skipped — no channels in the seed to reorder)');
    return;
  }
  const body = list.body.data.map((c, i) => ({ id: c.id, sortOrder: i }));
  const reordered = await api('POST', '/admin/channels/reorder', { body });
  assert(reordered.status === 200 || reordered.status === 201, `expected 200/201, got ${reordered.status}: ${JSON.stringify(reordered.body)}`);
  assert(reordered.body?.reordered === body.length, `expected reordered:${body.length}, got ${JSON.stringify(reordered.body)}`);

  // Proves the method split is what's doing the work, not an accident of
  // route order: PATCH now falls through to `update` with id='reorder'
  // instead of performing a reorder — a reorder array isn't a valid update
  // body, so the zod pipe rejects it with 400 before an id lookup even
  // happens (an authenticated request past that point would 404, per
  // findOrNotFound). Either way, it must not succeed as a reorder.
  const oldVerb = await api('PATCH', '/admin/channels/reorder', { body });
  assert(oldVerb.status !== 200 && oldVerb.status !== 201, `PATCH /reorder must not succeed as a reorder, got ${oldVerb.status}: ${JSON.stringify(oldVerb.body)}`);
  assert(oldVerb.body?.reordered === undefined, `PATCH /reorder must not report a reordered count, got ${JSON.stringify(oldVerb.body)}`);
});

// ---------------------------------------------------------------------------

test('B0-0: GET /news/:slug never exposes the author\'s credentials or asset storage internals', async () => {
  const asset = await uploadTinyPng();
  await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'غلاف تجريبي' } });

  const created = await api('POST', '/admin/news', {
    body: {
      titleAr: `خبر تجريبي ${Date.now()}`,
      publishedOn: '2026-01-01',
      coverAssetId: asset.id,
    },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);

  try {
    const published = await api('PATCH', `/admin/news/${created.body.id}/publish`, { body: {} });
    assert(published.status === 200, `publish failed: ${published.status}: ${JSON.stringify(published.body)}`);

    // Anonymous — no cookie, no CSRF header. Two fetches: the first hits
    // the database, the second must come back from CacheInterceptor's LRU
    // (@CacheTags('news')) — the leak this case guards against was cached,
    // not just served once.
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(`${BASE}/news/${created.body.slug}`);
      assert(res.status === 200, `public read #${attempt + 1} failed: ${res.status}`);
      const raw = await res.text();
      for (const leak of ['passwordHash', 'password_hash', '$argon2', 'isLocked', 'failedLogins', 'lastLoginAt', 'author', 'storageKey', 'checksumSha256', 'uploadedBy', 'originalName']) {
        assert(!raw.includes(leak), `public news payload (attempt ${attempt + 1}) leaks "${leak}"`);
      }
      const body = JSON.parse(raw);
      assert(body.coverAsset?.publicId, 'coverAsset.publicId must survive the projection — the frontend renders from it');
      assert(typeof body.title === 'string', 'the bilingual collapse must still produce `title`');
    }

    const list = await api('GET', '/news');
    assert(list.status === 200, `news list failed: ${list.status}`);
    const raw = JSON.stringify(list.body);
    assert(!raw.includes('storageKey') && !raw.includes('checksumSha256'), 'GET /news list leaks asset storage internals');
  } finally {
    await api('DELETE', `/admin/news/${created.body.id}`);
  }
});

// ---------------------------------------------------------------------------

test('B0-1: the process refuses to boot without NODE_ENV, and refuses NODE_ENV=production + ALLOW_DEV_PASSWORD_FIXUP=true', async () => {
  const { spawnSync } = await import('node:child_process');

  // loadEnv() needs the rest of the schema to parse before its own checks
  // matter — a minimal but complete set, independent of whatever .env this
  // machine actually has.
  const REQUIRED = {
    DATABASE_URL: 'mysql://x:x@x/x',
    APP_ENCRYPTION_KEY: Buffer.alloc(32).toString('base64'),
    BOOTSTRAP_ADMIN_EMAIL: 'a@b.com', BOOTSTRAP_ADMIN_PASSWORD: 'longenoughpw',
    IP_HASH_SALT: 'x', CORS_ORIGINS: 'http://x', PUBLIC_BASE_URL: 'http://x',
  };

  function probe(overrides) {
    const env = { ...REQUIRED, ...overrides };
    const script = `
      import { loadEnv } from '../dist/config/env.js';
      loadEnv(${JSON.stringify(env)});
      console.log('LOADED_OK');
    `;
    return spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: import.meta.dirname, encoding: 'utf8' });
  }

  const missing = probe({});
  assert(missing.status === 1, `missing NODE_ENV must be a startup failure, got status ${missing.status}`);
  assert(/NODE_ENV/.test(missing.stderr), `the error must name NODE_ENV, got: ${missing.stderr}`);

  const combo = probe({ NODE_ENV: 'production', ALLOW_DEV_PASSWORD_FIXUP: 'true' });
  assert(combo.status === 1, `production + ALLOW_DEV_PASSWORD_FIXUP=true must be refused at boot, got status ${combo.status}`);
  assert(/ALLOW_DEV_PASSWORD_FIXUP/.test(combo.stderr), `the error must name the offending key, got: ${combo.stderr}`);

  const validDev = probe({ NODE_ENV: 'development' });
  assert(validDev.status === 0 && validDev.stdout.includes('LOADED_OK'), `a valid dev env must still load: ${validDev.stderr}`);

  const validProd = probe({ NODE_ENV: 'production' });
  assert(validProd.status === 0 && validProd.stdout.includes('LOADED_OK'), `NODE_ENV=production without the fixup flag must still load: ${validProd.stderr}`);
});

// ---------------------------------------------------------------------------

test('B0-6: a pending invitee is never given BOOTSTRAP_ADMIN_PASSWORD by the dev fixup', async () => {
  // The fixup itself only runs once, in BootstrapService.onApplicationBootstrap
  // — it cannot be re-triggered over HTTP. This case asserts the invariant
  // it must hold (an invitee's password is never BOOTSTRAP_ADMIN_PASSWORD);
  // the regression it guards against — every unfiltered restart handing out
  // that password — only reproduces across an actual restart. Full manual
  // check: invite, restart the API, then run `npm run smoke` again and
  // confirm this case still passes.
  const email = `smoke-invite-${Date.now()}@example.com`;
  const invited = await api('POST', '/admin/auth/invite', { body: { email, name: 'Smoke Invitee', role: 'editor' } });
  assert(invited.status === 201 || invited.status === 200, `invite failed: ${invited.status}: ${JSON.stringify(invited.body)}`);

  try {
    const res = await fetch(`${BASE}/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    assert(res.status === 401, `a pending invitee signed in with BOOTSTRAP_ADMIN_PASSWORD (status ${res.status}) — B0-6 regressed`);
  } finally {
    await api('DELETE', `/admin/users/${invited.body.id}`);
  }
});

// ---------------------------------------------------------------------------

test('B0-5: a production migrate never sees migrations/dev/, and refuses to run with no NODE_ENV', async () => {
  const { spawnSync } = await import('node:child_process');
  const run = (overrides) => {
    const env = { ...process.env, ...overrides };
    return spawnSync(process.execPath, ['scripts/migrate.mjs', '--status'], { env, encoding: 'utf8' });
  };

  const prod = run({ NODE_ENV: 'production' });
  assert(prod.status === 0, `--status failed under NODE_ENV=production: ${prod.stderr}`);
  assert(!prod.stdout.includes('003_dev_sample.sql'), `production migrate still sees the dev sample:\n${prod.stdout}`);
  assert(prod.stdout.includes('001_schema.sql') && prod.stdout.includes('002_seed.sql'), `real migrations must still be listed:\n${prod.stdout}`);

  const dev = run({ NODE_ENV: 'development' });
  assert(dev.status === 0, `--status failed under NODE_ENV=development: ${dev.stderr}`);
  assert(dev.stdout.includes('003_dev_sample.sql'), `dev migrate must still include migrations/dev/:\n${dev.stdout}`);
  assert(dev.stdout.includes('[applied] 003_dev_sample.sql'),
    `the pre-move schema_migrations row must still match after the migrations/dev/ move (bare-basename version key):\n${dev.stdout}`);

  // A deleted key plus a nonexistent DOTENV_CONFIG_PATH is what makes this
  // "no NODE_ENV" rather than "empty string" — migrate.mjs's own `import
  // 'dotenv/config'` would otherwise re-populate NODE_ENV from this repo's
  // .env, which every dev machine running this suite has.
  const noEnvEnv = { ...process.env, DOTENV_CONFIG_PATH: 'does-not-exist.env' };
  delete noEnvEnv.NODE_ENV;
  const noEnv = spawnSync(process.execPath, ['scripts/migrate.mjs', '--status'], { env: noEnvEnv, encoding: 'utf8' });
  assert(noEnv.status === 1, `migrate must refuse to run with no NODE_ENV, got status ${noEnv.status}`);
  assert(/NODE_ENV/.test(noEnv.stderr), `the error must name NODE_ENV, got: ${noEnv.stderr}`);
});

// ---------------------------------------------------------------------------

test('B0-4: an editor cannot delete content, delete media, or read the audit log', async () => {
  // Needs the seeded editor (003_dev_sample.sql) to actually be able to
  // sign in, which only happens when ALLOW_DEV_PASSWORD_FIXUP=true. Skip
  // cleanly rather than fail when that isn't this environment's setup.
  let editor;
  try {
    editor = await editorSession();
  } catch {
    console.log('    (skipped — no signed-in-able seeded editor; needs migrations/dev + ALLOW_DEV_PASSWORD_FIXUP=true)');
    return;
  }

  const created = await api('POST', '/admin/channels', { body: { type: 'phone', value: '+966500000000', labelAr: `smoke b0-4 ${Date.now()}` } });
  assert(created.status === 201, `admin create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  const asset = await uploadTinyPng();

  try {
    const del = await api('DELETE', `/admin/channels/${created.body.id}`, { session: editor });
    assert(del.status === 403, `editor deleted a content row (status ${del.status}): ${JSON.stringify(del.body)}`);
    assert(del.body?.code === 'FORBIDDEN', `expected FORBIDDEN, got ${del.body?.code}`);

    const media = await api('DELETE', `/admin/media/${asset.id}`, { session: editor });
    assert(media.status === 403, `editor deleted a media asset (status ${media.status}): ${JSON.stringify(media.body)}`);

    const audit = await api('GET', '/admin/audit?limit=1', { session: editor });
    assert(audit.status === 403, `editor read the audit log (status ${audit.status}): ${JSON.stringify(audit.body)}`);

    // The gate must be scoped to `remove`, not the whole controller — an
    // editor still needs list/create/update/upload to do their actual job.
    const patched = await api('PATCH', `/admin/channels/${created.body.id}`, { session: editor, body: { labelAr: 'تعديل محرر' } });
    assert(patched.status === 200, `editor can no longer edit content (status ${patched.status}) — the delete gate is too wide`);
    const list = await api('GET', '/admin/media', { session: editor });
    assert(list.status === 200, `editor can no longer list media (status ${list.status}) — media gating must be per-handler, not class-level`);

    // M4/5.1: two spots B0-4 missed. AdminDonationsController had no
    // @Roles at all; MeetingAttachmentsController.remove is hand-written
    // and bypasses the kernel's deleteRoles default.
    const donations = await api('GET', '/admin/donations', { session: editor });
    assert(donations.status === 403, `editor read donor PII (status ${donations.status}): ${JSON.stringify(donations.body)}`);

    const meetings = await api('GET', '/admin/meetings?limit=1');
    const meetingId = meetings.body.data[0]?.id;
    if (meetingId) {
      const meetingAsset = await uploadTinyPng();
      await api('PATCH', `/admin/media/${meetingAsset.id}`, { body: { altAr: 'مرفق تجريبي M4' } });
      const attachment = await api('POST', `/admin/meetings/${meetingId}/attachments`, { body: { assetId: meetingAsset.id } });
      if (attachment.status === 201) {
        try {
          const attDel = await api('DELETE', `/admin/meetings/${meetingId}/attachments/${attachment.body.id}`, { session: editor });
          assert(attDel.status === 403, `editor deleted a meeting attachment (status ${attDel.status}): ${JSON.stringify(attDel.body)}`);
        } finally {
          await api('DELETE', `/admin/meetings/${meetingId}/attachments/${attachment.body.id}`);
        }
      }
    }
  } finally {
    await api('DELETE', `/admin/channels/${created.body.id}`);
    await api('DELETE', `/admin/media/${asset.id}`);
  }
});

// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// docs/41 — hero CTA link, per-language library counts, Beneficiaries, and the
// upload hygiene (EXIF / orientation) that the beneficiaries page made urgent.

/** A tiny but real PDF (correct `%PDF-` magic bytes); unique bytes per call so checksum dedup never reuses an asset. */
function uniquePdf() {
  return Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n% smoke:${Date.now()}:${Math.random()}\n`, 'ascii');
}

function uploadBuffer(buffer, name, mime, session = admin) {
  return client.upload(buffer, name, mime, session);
}

const uploadPdf = () => uploadBuffer(uniquePdf(), `smoke-${Date.now()}.pdf`, 'application/pdf');

/** An image asset that already has Arabic alt text, so it can be attached. */
async function uploadAltImage() {
  const asset = await uploadTinyPng();
  const patched = await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'صورة اختبار' } });
  assert(patched.status === 200, `alt text patch failed: ${patched.status}`);
  return asset;
}

/**
 * Library & partners redesign: a partner logo must pass the logo rules
 * (src/media/logo-check.ts — at least 400px on its long side), so the 1x1
 * TINY_PNG no longer works as one. A 600x300 transparent PNG with a solid
 * mark; the random colour keeps the bytes unique (see uniquePng above).
 */
async function logoPng() {
  const c = () => Math.floor(Math.random() * 200);
  const mark = await sharp({ create: { width: 560, height: 260, channels: 4, background: { r: c(), g: c(), b: c(), alpha: 1 } } }).png().toBuffer();
  return sharp({ create: { width: 600, height: 300, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } } })
    .composite([{ input: mark, left: 20, top: 20 }])
    .png()
    .toBuffer();
}

/** A logo-sized image without alt text. */
const uploadBareLogo = async () => uploadBuffer(await logoPng(), `smoke-logo-${Date.now()}.png`, 'image/png');

/** A logo-sized image with Arabic alt text, ready to put on a partner. */
async function uploadLogoImage() {
  const asset = await uploadBareLogo();
  const patched = await api('PATCH', `/admin/media/${asset.id}`, { body: { altAr: 'صورة اختبار' } });
  assert(patched.status === 200, `alt text patch failed: ${patched.status}`);
  return asset;
}

const filesUrl = (publicId, qs = '') => `http://localhost:${PORT}/files/${publicId}${qs}`;
const uniqueTitle = (label) => `${label} ${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function createBeneficiary(overrides = {}) {
  const res = await api('POST', '/admin/beneficiaries', {
    body: {
      titleAr: uniqueTitle('رأي مستفيد'),
      titleEn: uniqueTitle('smoke beneficiary').replace(/\s+/g, ' '),
      personNameAr: 'مستفيد تجريبي',
      bodyAr: 'نص **تجريبي** للرأي',
      publishedOn: '2026-05-01',
      ...overrides,
    },
  });
  assert(res.status === 201, `beneficiary create failed: ${res.status}: ${JSON.stringify(res.body)}`);
  return res.body;
}

test('docs/41 §3.5: an editor can write beneficiary posts and detach their attachments (detaching deletes no file)', async () => {
  const editor = await editorSession();
  const pdf = await uploadPdf();
  const created = await api('POST', '/admin/beneficiaries', {
    session: editor,
    body: { titleAr: uniqueTitle('رأي المحرر'), personNameAr: 'مستفيد', bodyAr: 'نص', publishedOn: '2026-05-02' },
  });
  assert(created.status === 201, `an editor must be able to create a post, got ${created.status}: ${JSON.stringify(created.body)}`);
  const att = `/admin/beneficiaries/${created.body.id}/attachments`;
  try {
    const attached = await api('POST', att, { session: editor, body: { assetId: pdf.id } });
    assert(attached.status === 201, `an editor must be able to attach, got ${attached.status}`);
    const detached = await api('DELETE', `${att}/${attached.body.id}`, { session: editor });
    assert(detached.status === 200, `an editor must be able to detach, got ${detached.status}`);
    assert((await findMediaById(pdf.id)) !== null, 'detaching must leave the file in the media library');
    // Deleting the post itself stays admin-only, like every other collection (B0-4).
    const denied = await api('DELETE', `/admin/beneficiaries/${created.body.id}`, { session: editor });
    assert(denied.status === 403, `an editor must not delete a post, got ${denied.status}`);
  } finally {
    await api('DELETE', `/admin/beneficiaries/${created.body.id}`);
  }
});

test('M1/5.2: a locked-out account can recover via password reset', async () => {
  // Same underlying requirement as B0-4 (the seeded editor must be able to
  // sign in with BOOTSTRAP_ADMIN_PASSWORD) — checked via the env flag
  // rather than an extra login call: /admin/auth/login carries its own
  // @Throttle (5/min per IP, independent of AuthService's per-email
  // limiter — a NestJS route throttle, not reset by a successful login),
  // and this test already needs two login calls of its own on top of
  // whatever the rest of the suite has already spent from the same IP.
  if (process.env.ALLOW_DEV_PASSWORD_FIXUP !== 'true') {
    console.log('    (skipped — needs migrations/dev + ALLOW_DEV_PASSWORD_FIXUP=true)');
    return;
  }

  const EMAIL = 'editor@homeafrican.com';
  await withDb(async (conn) => {
    const [[before]] = await conn.query('SELECT is_locked, failed_logins, last_failed_login_at FROM users WHERE email = ?', [EMAIL]);
    try {
      // Simulate the lockout directly — tripping it via 10 real HTTP
      // failures would also have to survive AuthService's own 5-per-60s
      // per-email rate limit (a *separate* mechanism from the 10-failure
      // lockout, checkEmailRateLimit), which would make this take minutes
      // to run. Migration 025: the lockout is failed_logins within the
      // window of last_failed_login_at; it never sets is_locked. The time
      // goes through mysql2 like the app's own write, not SQL NOW(): with no
      // connection timezone set, a database clock in another zone would put
      // it hours away from what the app reads back.
      await conn.query('UPDATE users SET is_locked = 0, failed_logins = 10, last_failed_login_at = ? WHERE email = ?', [new Date(), EMAIL]);

      const lockedLogin = await fetch(`${BASE}/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
      });
      assert(lockedLogin.status === 401, `expected 401 for a locked account even with the correct password, got ${lockedLogin.status}`);

      const [[user]] = await conn.query('SELECT id FROM users WHERE email = ?', [EMAIL]);
      const rawToken = randomBytes(32).toString('base64url');
      await conn.query(
        'INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 60 MINUTE))',
        [user.id, 'reset', hashToken(rawToken)],
      );

      const resetRes = await fetch(`${BASE}/admin/auth/reset/${rawToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: PASSWORD }),
      });
      assert(resetRes.status === 200 || resetRes.status === 201, `reset failed: ${resetRes.status}: ${JSON.stringify(await resetRes.text())}`);
      // A reset revokes every session of the account, the cached one included;
      // a later case calling editorSession() signs in again.
      cachedEditorSession = undefined;

      const [[after]] = await conn.query('SELECT is_locked, failed_logins, last_failed_login_at FROM users WHERE email = ?', [EMAIL]);
      assert(Number(after.is_locked) === 0, `a reset must not lock the account, got is_locked=${after.is_locked}`);
      assert(Number(after.failed_logins) === 0, `expected failedLogins cleared after reset, got failed_logins=${after.failed_logins}`);
      assert(after.last_failed_login_at === null, 'expected last_failed_login_at cleared after reset');

      const finalLogin = await fetch(`${BASE}/admin/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: EMAIL, password: PASSWORD }),
      });
      assert(finalLogin.status === 200 || finalLogin.status === 201, `login after reset should succeed, got ${finalLogin.status}`);
      // Reused as the cached editor session for later cases: the login route's
      // 5/min throttle leaves no room for another sign-in in a fast run.
      cachedEditorSession = {
        cookie: (finalLogin.headers.get('set-cookie') ?? '').split(';')[0],
        csrfToken: (await finalLogin.json()).csrfToken,
      };
    } finally {
      await conn.query('UPDATE users SET is_locked = ?, failed_logins = ?, last_failed_login_at = ? WHERE email = ?', [
        before.is_locked,
        before.failed_logins,
        before.last_failed_login_at,
        EMAIL,
      ]);
    }
  });
});

test('migration 025: an admin lock is not undone by an emailed link', async () => {
  // Uses the accept route (no route throttle) and one forgot call, so it
  // leaves the 3-per-hour reset budget to the cases above and below.
  const EMAIL = 'editor@homeafrican.com';
  await withDb(async (conn) => {
    const [[before]] = await conn.query('SELECT id, is_locked FROM users WHERE email = ?', [EMAIL]);
    try {
      await conn.query('UPDATE users SET is_locked = 1 WHERE id = ?', [before.id]);
      await conn.query("UPDATE auth_tokens SET used_at = NOW(3) WHERE user_id = ? AND used_at IS NULL", [before.id]);

      // forgot-password answers as usual but issues no link for a locked account.
      const forgot = await fetch(`${BASE}/admin/auth/forgot`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: EMAIL }),
      });
      assert(forgot.status < 300, `forgot must answer as usual, got ${forgot.status}`);
      const [[{ open }]] = await conn.query('SELECT COUNT(*) AS open FROM auth_tokens WHERE user_id = ? AND used_at IS NULL', [before.id]);
      assert(Number(open) === 0, `a locked account must get no reset link, found ${open} open`);

      // A link issued before the lock is refused, and the lock stays.
      const rawToken = randomBytes(32).toString('base64url');
      await conn.query(
        'INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, ?, ?, DATE_ADD(NOW(), INTERVAL 60 MINUTE))',
        [before.id, 'invite', hashToken(rawToken)],
      );
      const accept = await fetch(`${BASE}/admin/auth/accept/${rawToken}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password: PASSWORD }),
      });
      assert(accept.status === 400, `a link for a locked account must be refused, got ${accept.status}`);
      const [[after]] = await conn.query('SELECT is_locked FROM users WHERE id = ?', [before.id]);
      assert(Number(after.is_locked) === 1, 'the admin lock must stay after a refused link');
    } finally {
      await conn.query('UPDATE users SET is_locked = ? WHERE id = ?', [before.is_locked, before.id]);
      await conn.query("UPDATE auth_tokens SET used_at = NOW(3) WHERE user_id = ? AND used_at IS NULL", [before.id]);
    }
  });
});

// ---------------------------------------------------------------------------

test('B0-2: /api/docs is served only outside production', async () => {
  // /api/docs sits outside setGlobalPrefix (main.ts), and outside the guard
  // chain too — that's the whole point of gating it at bootstrap instead.
  const res = await fetch(`http://localhost:${PORT}/api/docs`, { redirect: 'manual' });
  const json = await fetch(`http://localhost:${PORT}/api/docs-json`);
  if (process.env.NODE_ENV === 'production') {
    assert(res.status === 404, `Swagger UI is reachable in production (status ${res.status})`);
    assert(json.status === 404, `the OpenAPI JSON is reachable in production (status ${json.status})`);
  } else {
    assert(res.status === 200 || res.status === 301, `Swagger UI should still be available outside production, got ${res.status}`);
    assert(json.status === 200, `the OpenAPI JSON should still be available outside production, got ${json.status}`);
  }
});

// ---------------------------------------------------------------------------

test('B3-1: the OpenAPI document has the /api/v1 server prefix and no array-of-string leftovers', async () => {
  if (process.env.NODE_ENV === 'production') {
    console.log('    (skipped — /api/docs-json is gated off in production, per B0-2)');
    return;
  }
  const doc = await (await fetch(`http://localhost:${PORT}/api/docs-json`)).json();

  assert(Array.isArray(doc.servers) && doc.servers.some((s) => s.url === '/api/v1'),
    `servers must include /api/v1, got ${JSON.stringify(doc.servers)}`);

  let brokenCount = 0;
  const brokenExamples = [];
  for (const [schemaName, schema] of Object.entries(doc.components?.schemas ?? {})) {
    for (const [propName, prop] of Object.entries(schema.properties ?? {})) {
      if (prop.type === 'array' && prop.items?.type === 'string' && prop['x-nestjs_zod-empty-type']) {
        brokenCount++;
        brokenExamples.push(`${schemaName}.${propName}`);
      }
    }
  }
  assert(brokenCount === 0, `${brokenCount} propert${brokenCount === 1 ? 'y' : 'ies'} still shaped as a broken array-of-string: ${brokenExamples.slice(0, 5).join(', ')}`);
});

// ---------------------------------------------------------------------------

test('B2: cached public routes set Cache-Control and Vary: Accept-Language', async () => {
  // NFR-02 — without this, a CDN or Nginx cache in front of the API would
  // serve whichever locale answered first to every visitor for the TTL.
  for (const path of ['/home', '/news', '/library/videos']) {
    const res = await fetch(`${BASE}${path}`);
    assert(res.status === 200, `${path} failed: ${res.status}`);
    const cacheControl = res.headers.get('cache-control');
    assert(cacheControl?.includes('max-age') && cacheControl?.includes('public'), `${path} missing a public Cache-Control, got: ${cacheControl}`);
    const vary = res.headers.get('vary');
    assert(vary?.includes('Accept-Language'), `${path} missing Vary: Accept-Language, got: ${vary}`);
  }
});

// ---------------------------------------------------------------------------

test('B2: FR-G-12 cache admin — stats and purge (whole and per-tag)', async () => {
  // Warm the cache under a known tag, then confirm a targeted purge drops
  // it and a full clear drops everything.
  await api('GET', '/news');

  const stats = await api('GET', '/admin/cache/stats');
  assert(stats.status === 200, `stats failed: ${stats.status}`);
  for (const key of ['entries', 'maxEntries', 'hits', 'misses', 'hitRate', 'uptimeSeconds']) {
    assert(key in stats.body, `cache stats missing "${key}"`);
  }
  assert(stats.body.entries >= 1, `expected at least the warmed /news entry, got ${stats.body.entries}`);

  const purgedTag = await api('DELETE', '/admin/cache?tag=news');
  assert(purgedTag.status === 200, `tag purge failed: ${purgedTag.status}`);
  assert(purgedTag.body.purged >= 1, `expected at least 1 purged entry, got ${JSON.stringify(purgedTag.body)}`);

  await api('GET', '/library/videos');
  const cleared = await api('DELETE', '/admin/cache');
  assert(cleared.status === 200, `full clear failed: ${cleared.status}`);

  const afterClear = await api('GET', '/admin/cache/stats');
  assert(afterClear.body.entries === 0, `cache should be empty after a full clear, got ${afterClear.body.entries}`);
});

// ---------------------------------------------------------------------------

test('task 5: a repeated ?tag= on DELETE /admin/cache purges nothing — and never falls through to a full clear', async () => {
  // 30-backend-finishing-prompt.md §2.5: `?tag=a&tag=b` used to arrive as
  // `['a', 'b']` (querystring.parse) and reach `purgeTag()` directly,
  // reporting a misleading "successful" purge of 0 entries. The fix
  // (`asString`) must land on the *same* branch as a valid single tag —
  // report 0 and touch nothing — never on the full-clear branch, which
  // would be a worse regression (a malformed request wiping the whole
  // cache).
  await api('GET', '/news');
  await api('GET', '/library/videos');
  const before = await api('GET', '/admin/cache/stats');
  assert(before.body.entries >= 2, `expected at least 2 warmed entries, got ${before.body.entries}`);

  const malformed = await api('DELETE', '/admin/cache?tag=a&tag=b');
  assert(malformed.status === 200, `malformed purge failed: ${malformed.status}`);
  assert(malformed.body.purged === 0, `expected purged:0 for a repeated tag, got ${JSON.stringify(malformed.body)}`);

  const after = await api('GET', '/admin/cache/stats');
  assert(after.body.entries === before.body.entries, `a malformed ?tag= must not change entry count, went from ${before.body.entries} to ${after.body.entries}`);
});

test('task 5: a page past the last one reports the real total, not 0', async () => {
  // 30-backend-finishing-prompt.md §2.5: MAX_OFFSET used to sit exactly at
  // NFR-12's 10,000-item ceiling, and every `beyondMaxOffset` short-circuit
  // reported `total: 0` instead of the real (possibly non-zero) total.
  // Checked against two independent call shapes: a TypeORM query builder
  // (audit) and a raw-SQL UNION (submissions) — the fix touched both.
  const audit = await api('GET', '/admin/audit?page=999999&limit=200');
  assert(audit.status === 200, `audit list failed: ${audit.status}`);
  assert(audit.body.data.length === 0, 'expected an empty data page past the last real page');
  assert(audit.body.total > 0, `expected a real (non-zero) total, got ${audit.body.total}`);

  const submissions = await api('GET', '/admin/submissions?page=999999&limit=100');
  assert(submissions.status === 200, `submissions list failed: ${submissions.status}`);
  assert(submissions.body.data.length === 0, 'expected an empty data page past the last real page');
  assert(submissions.body.total > 0, `expected a real (non-zero) total, got ${submissions.body.total}`);
});

test('task 5: /home projects every governance body/document-category slug, not just the six frontend-contract ones', async () => {
  const home = await api('GET', '/home');
  assert(home.status === 200, `GET /home failed: ${home.status}`);
  const gov = home.body.governance;
  // The frontend-contract slugs must always be present (possibly 0).
  for (const slug of ['assembly', 'board']) {
    assert(slug in gov.members, `governance.members missing frontend-contract slug "${slug}"`);
    assert(slug in gov.meetings, `governance.meetings missing frontend-contract slug "${slug}"`);
  }
  for (const slug of ['plans', 'reports', 'policies', 'governance']) {
    assert(slug in gov.documents.byCategory, `governance.documents.byCategory missing frontend-contract slug "${slug}"`);
  }
  // documents.total must equal the sum of every category actually
  // returned, not just the four contract ones — otherwise a category
  // outside that list would be counted then silently dropped from the total.
  const sum = Object.values(gov.documents.byCategory).reduce((a, b) => a + b, 0);
  assert(gov.documents.total === sum, `documents.total (${gov.documents.total}) must equal the sum of byCategory (${sum})`);
});

// ---------------------------------------------------------------------------

test('3: /home?path=<n> cannot mint unbounded cache keys and evict the LRU (run this suite with CACHE_TTL_SECONDS >= 600)', async () => {
  // 30-backend-finishing-prompt.md §2.3: before this fix, buildCacheKey()
  // read one fixed allowlist shared by every cached route — which included
  // `path` (added for /redirects/resolve's 4.3 fix) even on routes that
  // never read it, so `GET /home?path=<n>` minted a distinct entry per
  // `n`. ~500 of those (CACHE_MAX_ENTRIES' default) evicted every other
  // cached response, including /library/videos below. `/home` now
  // declares `@CacheKeyParams()` (no query dimension), so every one of
  // these 600 distinct `?path=` requests collapses onto the same cache
  // key as a bare `GET /home`.
  //
  // Run this case (and ideally the whole suite) with CACHE_TTL_SECONDS
  // raised well above how long 600 requests take — at the default 60s,
  // the flood itself could outlast the TTL and the final assertion would
  // fail for the wrong reason (a real expiry, not an eviction).
  await api('DELETE', '/admin/cache'); // clean slate so the entry count below is exact

  // Warm the entry this flood must not evict.
  const warm = await api('GET', '/library/videos');
  assert(warm.status === 200, `warm /library/videos failed: ${warm.status}`);

  const before = await api('GET', '/admin/cache/stats');
  const entriesBefore = before.body.entries;

  // 600 distinct ?path= values against the deliberately @SkipThrottle()d
  // /home route, in batches so as not to open 600 concurrent sockets.
  const FLOOD_SIZE = 600;
  const BATCH = 40;
  for (let i = 0; i < FLOOD_SIZE; i += BATCH) {
    const batch = [];
    for (let j = i; j < Math.min(i + BATCH, FLOOD_SIZE); j++) {
      batch.push(api('GET', `/home?path=${j}`));
    }
    const results = await Promise.all(batch);
    for (const r of results) assert(r.status === 200, `GET /home?path= failed: ${r.status}`);
  }

  const afterFlood = await api('GET', '/admin/cache/stats');
  // With no query dimension declared for /home, all 600 requests above
  // collapsed onto the *same* cache key — the LRU should have grown by at
  // most 1 entry (the /home entry itself), not by hundreds.
  assert(
    afterFlood.body.entries <= entriesBefore + 1,
    `expected the /home flood to add at most 1 entry, went from ${entriesBefore} to ${afterFlood.body.entries} — the cache key is not bounded`,
  );

  // Direct residency proof (stats() exposes no key list, so this is the
  // closest thing to one): a hit here, with zero additional misses, is
  // only possible if /library/videos's entry from the warm-up above
  // survived the flood untouched.
  const beforeCheck = await api('GET', '/admin/cache/stats');
  const check = await api('GET', '/library/videos');
  assert(check.status === 200, `residency check request failed: ${check.status}`);
  const afterCheck = await api('GET', '/admin/cache/stats');
  assert(
    afterCheck.body.hits === beforeCheck.body.hits + 1 && afterCheck.body.misses === beforeCheck.body.misses,
    `expected /library/videos to still be cached (hits +1, misses +0), got hits ${beforeCheck.body.hits}->${afterCheck.body.hits}, misses ${beforeCheck.body.misses}->${afterCheck.body.misses}`,
  );
});

// ---------------------------------------------------------------------------

test('B2: FR-L-18 GET /admin/library/broken lists only published+unavailable items', async () => {
  // Exercises the endpoint's shape, not the nightly job itself — that only
  // runs on its @Cron schedule (maintenance.service.ts), nothing here can
  // trigger it on demand. This just proves the route exists, doesn't
  // collide with GET /admin/library/:id (route-order note in the
  // controller), and the filter is correct against whatever the database
  // already has.
  const res = await api('GET', '/admin/library/broken');
  assert(res.status === 200, `expected 200, got ${res.status}: ${JSON.stringify(res.body)}`);
  assert(Array.isArray(res.body), `expected an array, got ${typeof res.body}`);
  for (const item of res.body) {
    assert(item.isPublished === true, `broken list included an unpublished item: ${item.id}`);
    assert(item.isAvailable === false, `broken list included an available item: ${item.id}`);
  }

  // The route-collision guard, explicitly: a real numeric id must still
  // reach get(':id'), not fall through to broken()'s handler.
  const notFound = await api('GET', '/admin/library/999999999');
  assert(notFound.status === 404, `a nonexistent numeric id should 404 via get(':id'), got ${notFound.status}`);
});

// ---------------------------------------------------------------------------

test('M3/B2: NFR-11 structured JSON logging redacts header-shaped secrets, in string and object form', async () => {
  // Standalone — the logger has no DB dependency, so this checks the
  // compiled module directly rather than the running server's own stdout
  // (which this script has no access to anyway).
  const { spawnSync } = await import('node:child_process');
  const script = `
    import { RedactingJsonLogger } from '../dist/common/logging/redacting-json-logger.js';
    import { Logger } from '@nestjs/common';
    Logger.overrideLogger(new RedactingJsonLogger());
    const logger = new Logger('SmokeTest');
    logger.log('Bootstrap admin created: admin@homeafrican.com');
    logger.warn('dump: Cookie: ha_sid=abcdef1234567890 more');
    // The JSON-quoted shape this logger's own { json: true } mode actually
    // emits — the original patterns required the delimiter immediately
    // after the bare key name, which this never satisfies.
    logger.warn('payload: "cookie":"ha_sid=jsonformvalue" end');
    // M3(b): the gap the original review flagged as the most likely future
    // regression — passing a raw object (not a pre-stringified string).
    // redact() used to return non-strings untouched.
    logger.error({ headers: { cookie: 'ha_sid=objectform', authorization: 'Bearer topsecret', accept: 'application/json' }, requestId: 'abc-123' });
  `;
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], { cwd: import.meta.dirname, encoding: 'utf8' });
  assert(result.status === 0, `logger probe failed: ${result.stderr}`);

  // log()/warn() go to stdout, error() to stderr (ConsoleLogger's own
  // documented split) — read both rather than assuming one stream or a
  // fixed line order across them.
  const lines = [...result.stdout.trim().split('\n'), ...result.stderr.trim().split('\n')]
    .filter(Boolean)
    .map((l) => JSON.parse(l));
  assert(lines.length === 4, `expected 4 JSON log lines total, got ${lines.length}: stdout=${result.stdout} stderr=${result.stderr}`);

  const bootstrapLine = lines.find((l) => typeof l.message === 'string' && l.message.includes('admin@homeafrican.com'));
  assert(bootstrapLine, 'a non-sensitive message must survive untouched');

  const cookieLine = lines.find((l) => typeof l.message === 'string' && l.message.includes('dump:'));
  assert(cookieLine && !cookieLine.message.includes('abcdef1234567890'), `cookie value leaked: ${cookieLine?.message}`);
  assert(cookieLine.message.includes('[REDACTED]'), `cookie line should show [REDACTED]: ${cookieLine.message}`);

  const jsonFormLine = lines.find((l) => typeof l.message === 'string' && l.message.includes('payload:'));
  assert(jsonFormLine && !jsonFormLine.message.includes('jsonformvalue'), `JSON-quoted cookie value leaked: ${jsonFormLine?.message}`);
  assert(jsonFormLine.message.includes('[REDACTED]'), `JSON-form cookie line should show [REDACTED]: ${jsonFormLine.message}`);

  // Hostinger's log reader needs `message` to be a string, so an object
  // message is JSON-encoded (after redaction) rather than nested.
  const objectLine = lines.find((l) => l.level === 'ERROR');
  assert(objectLine, 'expected the object-message error line');
  const raw = objectLine.message;
  assert(typeof raw === 'string', `object message should be JSON-encoded into a string, got: ${typeof raw}`);
  assert(!raw.includes('objectform'), `object-form cookie leaked: ${raw}`);
  assert(!raw.includes('topsecret'), `object-form authorization token leaked: ${raw}`);
  const parsed = JSON.parse(raw);
  assert(parsed.headers.cookie === '[REDACTED]', `expected headers.cookie to be redacted, got: ${parsed.headers.cookie}`);
  assert(parsed.headers.authorization === '[REDACTED]', `expected headers.authorization to be redacted, got: ${parsed.headers.authorization}`);
  assert(parsed.headers.accept === 'application/json', 'a non-sensitive nested key must survive untouched');
  assert(parsed.requestId === 'abc-123', 'a non-sensitive top-level key must survive untouched');

  // The shape Hostinger's runtime-log reader accepts: every line JSON with
  // a string ISO timestamp, an upper-case level and a string message.
  for (const line of lines) {
    for (const key of ['level', 'pid', 'timestamp', 'message']) {
      assert(key in line, `log line missing "${key}": ${JSON.stringify(line)}`);
    }
    assert(typeof line.message === 'string', `message must be a string: ${JSON.stringify(line)}`);
    assert(line.level === line.level.toUpperCase(), `level must be upper-case: ${line.level}`);
    assert(!Number.isNaN(Date.parse(line.timestamp)) && typeof line.timestamp === 'string', `timestamp must be an ISO string: ${line.timestamp}`);
  }
});

// ---------------------------------------------------------------------------

test('B0-3: public reads never leak media-asset storage internals, and keep the fields the frontend declares', async () => {
  const LEAKS = ['storageKey', 'storage_key', 'checksumSha256', 'checksum_sha256', 'uploadedBy', 'uploaded_by', 'originalName', 'original_name'];

  async function checkPublic(path, label, requiredKeysRaw) {
    const res = await fetch(`${BASE}${path}`);
    assert(res.status === 200, `${label} failed: ${res.status}`);
    const raw = await res.text();
    for (const leak of LEAKS) {
      assert(!raw.includes(leak), `${label} leaks "${leak}"`);
    }
    return JSON.parse(raw);
  }

  // library — sourceUrl/isAvailable/sortOrder must survive: the frontend's
  // check-contract.mjs declares them required, and D-12 only forbids
  // building an iframe from sourceUrl, it doesn't make the field private.
  const library = await checkPublic('/library/videos?limit=1', 'GET /library/videos');
  if (library.data.length > 0) {
    const item = library.data[0];
    for (const key of ['sourceUrl', 'isAvailable', 'sortOrder', 'embedUrl', 'sourceType']) {
      assert(key in item, `library item is missing "${key}" — B0-3's projection must not drop frontend-required fields`);
    }
    for (const key of ['searchText', 'createdBy', 'providerRef', 'checkedAt']) {
      assert(!(key in item), `library item still exposes internal-only field "${key}"`);
    }
  }

  // governance — closes KNOWN-ISSUES.md #3 (termFromYear missing from the wire)
  const members = await checkPublic('/governance/bodies/assembly/members', 'GET /governance/bodies/assembly/members');
  assert('termFromYear' in (members.members[0] ?? { termFromYear: null }), 'body member is missing termFromYear (KNOWN-ISSUES #3)');

  await checkPublic('/governance/bodies/board/meetings', 'GET /governance/bodies/board/meetings');
  await checkPublic('/governance/documents/reports', 'GET /governance/documents/reports');

  // home — the four asset-joining arrays (news/products/partners/library.latest)
  const home = await checkPublic('/home', 'GET /home');
  for (const key of ['settings', 'stats', 'aboutItems', 'news', 'products', 'partners', 'channels', 'languages', 'library', 'governance']) {
    assert(key in home, `GET /home is missing "${key}" — the payload shape must not change`);
  }
});

// ---------------------------------------------------------------------------

test('B3-4: FEATURE_LIBRARY_SEARCH is actually read, not just validated at boot', async () => {
  // Was previously read nowhere — `?q=` worked unconditionally regardless
  // of the flag. Only asserts the enabled path (the default), since flipping
  // it off needs a restart; the disabled path is a one-line env.ts read.
  const res = await api('GET', '/library/videos?q=test&limit=1');
  assert(res.status === 200, `search query failed with FEATURE_LIBRARY_SEARCH default (enabled): ${res.status}`);
  assert(Array.isArray(res.body?.data), 'expected a paginated result even for a query with no matches');
});

// ---------------------------------------------------------------------------

test('B3-2: the CRUD kernel and the audit log use the same pagination envelope as the public routes', async () => {
  const kernel = await api('GET', '/admin/channels?limit=1');
  assert(kernel.status === 200, `kernel list failed: ${kernel.status}`);
  for (const key of ['data', 'total', 'page', 'limit']) {
    assert(key in kernel.body, `admin/channels is missing "${key}" — expected {data,total,page,limit}`);
  }
  assert(!('pageSize' in kernel.body), 'admin/channels still returns the old "pageSize" field');
  assert(!('rows' in kernel.body), 'admin/channels unexpectedly returns "rows"');

  const audit = await api('GET', '/admin/audit?limit=1');
  assert(audit.status === 200, `audit list failed: ${audit.status}`);
  for (const key of ['data', 'total', 'page', 'limit']) {
    assert(key in audit.body, `admin/audit is missing "${key}" — expected {data,total,page,limit}`);
  }
  assert(!('rows' in audit.body), 'admin/audit still returns the old "rows" field');
});

test('docs/41 §1: the hero CTA link is a setting — https only, exposed on /home as ctaUrl', async () => {
  const before = await api('GET', '/admin/settings');
  assert(before.status === 200, `settings read failed: ${before.status}`);
  try {
    for (const bad of ['http://african.byenah.com/ar', 'javascript:alert(1)', 'not a url']) {
      const res = await api('PUT', '/admin/settings', { body: { ctaUrlAr: bad } });
      assert(res.status === 400, `"${bad}" must be rejected, got ${res.status}`);
    }
    const ok = await api('PUT', '/admin/settings', {
      body: { ctaUrlAr: 'https://example.org/ar-target', ctaUrlEn: 'https://example.org/en-target' },
    });
    assert(ok.status === 200, `an https URL must be accepted, got ${ok.status}: ${JSON.stringify(ok.body)}`);

    const ar = await fetch(`${BASE}/home?lang=ar`).then((r) => r.json());
    assert(ar.settings.ctaUrl === 'https://example.org/ar-target', `expected the Arabic target, got ${ar.settings.ctaUrl}`);
    const en = await fetch(`${BASE}/home?lang=en`).then((r) => r.json());
    assert(en.settings.ctaUrl === 'https://example.org/en-target', `expected the English target, got ${en.settings.ctaUrl}`);
  } finally {
    await api('PUT', '/admin/settings', { body: { ctaUrlAr: before.body.ctaUrlAr, ctaUrlEn: before.body.ctaUrlEn } });
  }
});

test('docs/41 §2: /languages and /home carry per-language libraryCounts, refreshed on publish', async () => {
  const counts = async () => {
    const langs = await fetch(`${BASE}/languages`).then((r) => r.json());
    const home = await fetch(`${BASE}/home`).then((r) => r.json());
    const pick = (list) => list.find((l) => l.code === 'ar')?.libraryCounts;
    return { languages: pick(langs), home: pick(home.languages) };
  };
  const start = await counts();
  for (const [where, c] of Object.entries(start)) {
    assert(c && ['audio', 'video', 'podcast', 'image'].every((k) => typeof c[k] === 'number'), `${where}: expected numeric libraryCounts for every type, got ${JSON.stringify(c)}`);
  }

  const asset = await uploadAltImage();
  const created = await api('POST', '/admin/library', {
    body: { type: 'image', titleAr: uniqueTitle('عد الصور'), languageCode: 'ar', coverAssetId: asset.id, isPublished: false },
  });
  assert(created.status === 201, `library create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  try {
    const drafted = await counts();
    assert(drafted.languages.image === start.languages.image, 'an unpublished item must not be counted');

    await api('PATCH', `/admin/library/${created.body.id}/publish`, { body: { isPublished: true } });
    const published = await counts();
    assert(published.languages.image === start.languages.image + 1, `/languages count did not refresh on publish: ${JSON.stringify(published.languages)}`);
    assert(published.home.image === start.home.image + 1, `/home count did not refresh on publish: ${JSON.stringify(published.home)}`);

    await api('PATCH', `/admin/library/${created.body.id}/publish`, { body: { isPublished: false } });
    const unpublished = await counts();
    assert(unpublished.languages.image === start.languages.image, 'the count did not drop back on unpublish');
  } finally {
    await api('DELETE', `/admin/library/${created.body.id}`);
  }
});

test('docs/41 §3: a beneficiary post — drafts are hidden, attachments are gated by the post, and nothing leaks', async () => {
  const img = await uploadAltImage();
  const pdf = await uploadPdf();
  const post = await createBeneficiary({ languageCode: 'ar', rating: 5, countryAr: 'نيجيريا', programmeAr: 'دورة الهوسا' });
  const postId = post.id;
  const att = `/admin/beneficiaries/${postId}/attachments`;

  try {
    assert(post.isPublished === false, 'a new post must start unpublished');
    assert(/^[a-z0-9-]+$/.test(post.slug), `expected a generated ascii slug, got ${post.slug}`);

    // Attach one image and one PDF.
    const a1 = await api('POST', att, { body: { assetId: img.id, captionAr: 'لقطة' } });
    assert(a1.status === 201, `image attach failed: ${a1.status}: ${JSON.stringify(a1.body)}`);
    const a2 = await api('POST', att, { body: { assetId: pdf.id } });
    assert(a2.status === 201, `pdf attach failed: ${a2.status}: ${JSON.stringify(a2.body)}`);
    assert(a2.body.sortOrder === a1.body.sortOrder + 1, 'attachments must append in order');

    const dup = await api('POST', att, { body: { assetId: img.id } });
    assert(dup.status === 409 && dup.body.code === 'ATTACHMENT_EXISTS', `attaching the same file twice must 409 ATTACHMENT_EXISTS, got ${dup.status}: ${JSON.stringify(dup.body)}`);
    const missing = await api('POST', att, { body: { assetId: '999999999' } });
    assert(missing.status === 404, `attaching a file that does not exist must 404 (not 500), got ${missing.status}`);
    const noAlt = await uploadTinyPng();
    const altRejected = await api('POST', att, { body: { assetId: noAlt.id } });
    assert(altRejected.status === 409 && altRejected.body.code === 'ALT_TEXT_REQUIRED', `an image without Arabic alt text must be rejected, got ${altRejected.status}: ${JSON.stringify(altRejected.body)}`);

    // Draft: the public page 404s, the files 404 for anonymous visitors.
    const draftPage = await fetch(`${BASE}/beneficiaries/${post.slug}`);
    assert(draftPage.status === 404, `a draft must 404, got ${draftPage.status}`);
    assert((await fetch(filesUrl(img.publicId))).status === 404, 'an attachment of a draft must 404 for anonymous visitors');
    assert((await fetch(filesUrl(pdf.publicId))).status === 404, 'a pdf attachment of a draft must 404 for anonymous visitors');

    // Preview token: exact-row, uncached.
    const minted = await api('GET', `/admin/preview-token?collection=beneficiary_posts&id=${postId}`);
    assert(minted.status === 200, `preview mint failed: ${minted.status}: ${JSON.stringify(minted.body)}`);
    const previewRes = await fetch(`${BASE}/beneficiaries/${post.slug}?preview=${minted.body.token}`);
    assert(previewRes.status === 200, `a valid token must unlock the draft, got ${previewRes.status}`);
    assert(previewRes.headers.get('cache-control') === 'private, no-store', 'a preview must never be cacheable');
    assert((await fetch(`${BASE}/beneficiaries/${post.slug}`)).status === 404, 'the preview must not have been cached');

    // A media file that is attached to a post cannot be deleted.
    const inUse = await api('DELETE', `/admin/media/${img.id}`);
    assert(inUse.status === 409 && inUse.body.code === 'ASSET_IN_USE', `deleting an attached file must 409 ASSET_IN_USE, got ${inUse.status}`);
    assert(JSON.stringify(inUse.body).includes('beneficiary_post_attachments'), `the usage list must name the post attachment: ${JSON.stringify(inUse.body)}`);

    // Publish: the very next anonymous request sees the files (memo invalidated).
    const published = await api('PATCH', `/admin/beneficiaries/${postId}/publish`, { body: { isPublished: true } });
    assert(published.status === 200, `publish failed: ${published.status}: ${JSON.stringify(published.body)}`);
    assert((await fetch(filesUrl(img.publicId))).status === 200, 'the image must be public once its post is published');

    const pdfDownload = await fetch(filesUrl(pdf.publicId));
    assert(pdfDownload.status === 200, `pdf fetch failed: ${pdfDownload.status}`);
    const dl = pdfDownload.headers.get('content-disposition') ?? '';
    assert(dl.startsWith('attachment') && dl.includes(`${pdf.publicId}.pdf`), `a pdf must download by default, got: ${dl}`);
    const pdfInline = await fetch(filesUrl(pdf.publicId, '?inline=1'));
    assert((pdfInline.headers.get('content-disposition') ?? '').startsWith('inline'), `?inline=1 must show the pdf, got: ${pdfInline.headers.get('content-disposition')}`);
    assert(pdfInline.headers.get('content-security-policy') === null, 'an inline pdf must not carry the API CSP that blocks the browser viewer');
    const imgInline = await fetch(filesUrl(img.publicId, '?inline=1'));
    assert(imgInline.headers.get('content-disposition') === null, 'the inline parameter must be ignored for images');

    // The public page: rendered body, attachments in order, nothing internal.
    const page = await fetch(`${BASE}/beneficiaries/${post.slug}?lang=ar`).then((r) => r.json());
    assert(page.body.includes('<strong>تجريبي</strong>'), `the body must be rendered Markdown, got: ${page.body}`);
    assert(page.attachments.length === 2 && page.attachments[0].asset.kind === 'image' && page.attachments[1].asset.kind === 'pdf', 'attachments must come back in order');
    assert(page.attachmentCounts.image === 1 && page.attachmentCounts.pdf === 1, `unexpected counts: ${JSON.stringify(page.attachmentCounts)}`);
    assert(page.coverAsset?.publicId === img.publicId, 'the card cover must fall back to the first image attachment');
    assert(page.rating === 5 && page.country === 'نيجيريا' && page.programme === 'دورة الهوسا', 'rating/country/programme must be exposed');
    const leaked = JSON.stringify(page);
    for (const banned of ['createdBy', 'author', 'isPublished', 'createdAt', 'updatedAt', 'storageKey', 'originalName', 'checksumSha256']) {
      assert(!leaked.includes(`"${banned}"`), `the public page leaks "${banned}"`);
    }

    // Excerpt is derived at read time, without HTML entities.
    const edited = await api('PATCH', `/admin/beneficiaries/${postId}`, { body: { bodyAr: 'أ & ب **خط عريض**' } });
    assert(edited.status === 200, `edit failed: ${edited.status}`);
    const listed = await fetch(`${BASE}/beneficiaries?limit=48&lang=ar`).then((r) => r.json());
    const card = listed.data.find((c) => c.id === postId);
    assert(card, 'the published post must be in the list');
    assert(card.excerpt === 'أ & ب خط عريض', `expected a plain-text excerpt without entities, got: ${card.excerpt}`);

    // Caption edit, reorder, and the cross-post guard.
    const captioned = await api('PATCH', `${att}/${a2.body.id}`, { body: { captionAr: 'رسالة شكر' } });
    assert(captioned.status === 200 && captioned.body.captionAr === 'رسالة شكر', `caption edit failed: ${captioned.status}`);
    const other = await createBeneficiary();
    try {
      const cross = await api('PATCH', `/admin/beneficiaries/${other.id}/attachments/${a2.body.id}`, { body: { captionAr: 'x' } });
      assert(cross.status === 404, `another post's attachment must 404, got ${cross.status}`);
      const crossDelete = await api('DELETE', `/admin/beneficiaries/${other.id}/attachments/${a2.body.id}`);
      assert(crossDelete.status === 404, `detaching via the wrong post must 404, got ${crossDelete.status}`);
      const crossReorder = await api('POST', `/admin/beneficiaries/${other.id}/attachments/reorder`, { body: [{ id: a2.body.id, sortOrder: 0 }] });
      assert(crossReorder.status === 400, `reordering another post's attachment must 400, got ${crossReorder.status}`);
    } finally {
      await api('DELETE', `/admin/beneficiaries/${other.id}`);
    }
    const reordered = await api('POST', `${att}/reorder`, { body: [{ id: a1.body.id, sortOrder: 5 }, { id: a2.body.id, sortOrder: 1 }] });
    assert(reordered.status === 201 || reordered.status === 200, `reorder failed: ${reordered.status}`);
    const reorderedPage = await fetch(`${BASE}/beneficiaries/${post.slug}`).then((r) => r.json());
    assert(reorderedPage.attachments[0].asset.kind === 'pdf', 'the public page must reflect the new order');

    // Detaching leaves the file in the media library.
    const detached = await api('DELETE', `${att}/${a2.body.id}`);
    assert(detached.status === 200, `detach failed: ${detached.status}`);
    assert((await findMediaById(pdf.id)) !== null, 'detaching must leave the file in the media library');

    // Unpublish: the files are gated again on the very next request.
    await api('PATCH', `/admin/beneficiaries/${postId}/publish`, { body: { isPublished: false } });
    assert((await fetch(filesUrl(img.publicId))).status === 404, 'the image must 404 again once the post is unpublished');
  } finally {
    await api('DELETE', `/admin/beneficiaries/${postId}`);
  }
});

test('docs/41 §3.5: a post needs text or an attachment before publishing; bad references are 4xx, not 500', async () => {
  const empty = await createBeneficiary({ bodyAr: null });
  try {
    let res = await api('PATCH', `/admin/beneficiaries/${empty.id}/publish`, { body: { isPublished: true } });
    assert(res.status === 409 && res.body.code === 'PUBLISH_BLOCKED', `publishing an empty post must be blocked, got ${res.status}: ${JSON.stringify(res.body)}`);
    res = await api('PATCH', `/admin/beneficiaries/${empty.id}`, { body: { isPublished: true } });
    assert(res.status === 409, `publishing through update must be blocked too, got ${res.status}`);

    const img = await uploadAltImage();
    const only = await api('POST', `/admin/beneficiaries/${empty.id}/attachments`, { body: { assetId: img.id } });
    res = await api('PATCH', `/admin/beneficiaries/${empty.id}/publish`, { body: { isPublished: true } });
    assert(res.status === 200, `an attachment alone must be enough to publish, got ${res.status}`);

    // Seen from the other side: detaching that only attachment would leave a
    // live, empty page — refused while published, allowed once unpublished.
    res = await api('DELETE', `/admin/beneficiaries/${empty.id}/attachments/${only.body.id}`);
    assert(res.status === 409 && res.body.code === 'PUBLISH_BLOCKED' && res.body.field === 'attachments',
      `detaching the last attachment of a text-less published post must be blocked, got ${res.status}: ${JSON.stringify(res.body)}`);
    await api('PATCH', `/admin/beneficiaries/${empty.id}/publish`, { body: { isPublished: false } });
    res = await api('DELETE', `/admin/beneficiaries/${empty.id}/attachments/${only.body.id}`);
    assert(res.status === 200, `detaching from an unpublished post must work, got ${res.status}`);
  } finally {
    await api('DELETE', `/admin/beneficiaries/${empty.id}`);
  }

  let res = await api('POST', '/admin/beneficiaries', { body: { titleAr: 'x', personNameAr: 'y', bodyAr: 'z', publishedOn: '2026-05-01', isPublished: true, bodyEn: null } });
  assert(res.status === 201, `a published post with a body is fine: ${res.status}`);
  await api('DELETE', `/admin/beneficiaries/${res.body.id}`);
  res = await api('POST', '/admin/beneficiaries', { body: { titleAr: 'x', personNameAr: 'y', publishedOn: '2026-05-01', isPublished: true } });
  assert(res.status === 409, `creating a published post with no text must be blocked, got ${res.status}`);
  res = await api('POST', '/admin/beneficiaries', { body: { titleAr: 'x', personNameAr: 'y', bodyAr: 'z', publishedOn: '2026-05-01', languageCode: 'zz-nope' } });
  assert(res.status === 400, `an unknown language must be a 400, got ${res.status}`);
  res = await api('POST', '/admin/beneficiaries', { body: { titleAr: 'x', personNameAr: 'y', bodyAr: 'z', publishedOn: '2026-05-01', rating: 9 } });
  assert(res.status === 400, `a rating outside 1..5 must be a 400, got ${res.status}`);
  const pdf = await uploadPdf();
  res = await api('POST', '/admin/beneficiaries', { body: { titleAr: 'x', personNameAr: 'y', bodyAr: 'z', publishedOn: '2026-05-01', coverAssetId: pdf.id } });
  assert(res.status === 400, `a pdf cannot be the cover, got ${res.status}`);
  res = await api('POST', '/admin/beneficiaries', { body: { titleAr: 'x', personNameAr: 'y', bodyAr: 'z', publishedOn: '2026-05-01', coverAssetId: '999999999' } });
  assert(res.status === 404, `a missing cover must be a 404, got ${res.status}`);

  // Admin search covers the body: most posts have no stored excerpt.
  const token = `bodyonly${Date.now()}`;
  const post = await createBeneficiary({ bodyAr: `نص يحتوي ${token} فقط` });
  try {
    const found = await api('GET', `/admin/beneficiaries?q=${token}`);
    assert(found.status === 200 && found.body.data.some((p) => p.id === post.id), `admin search must find a word that is only in the body, got ${JSON.stringify(found.body?.data?.map((p) => p.id))}`);

    for (const bad of ['slugs', 'Has Spaces', 'UPPER']) {
      const r = await api('PATCH', `/admin/beneficiaries/${post.id}`, { body: { slug: bad } });
      assert(r.status === 400, `slug "${bad}" must be rejected, got ${r.status}`);
    }
  } finally {
    await api('DELETE', `/admin/beneficiaries/${post.id}`);
  }
});

test('docs/41 §3.5 (doc 43 T2): concurrent attachment writes on one post are serialised — no race past the last-attachment rule or the limit', async () => {
  // Two editors detaching a text-less published post's last two attachments
  // at the same moment: both used to see "2 left" and both succeed, leaving a
  // live, empty page. The post row is now locked, so exactly one wins.
  const MAX_ATTACHMENTS = 20; // MAX_ATTACHMENTS_PER_POST
  const post = await createBeneficiary({ bodyAr: null });
  try {
    const attached = [];
    for (let i = 0; i < 2; i++) {
      const img = await uploadAltImage();
      const res = await api('POST', `/admin/beneficiaries/${post.id}/attachments`, { body: { assetId: img.id } });
      assert(res.status === 201, `attach failed: ${res.status}`);
      attached.push(res.body.id);
    }
    let res = await api('PATCH', `/admin/beneficiaries/${post.id}/publish`, { body: { isPublished: true } });
    assert(res.status === 200, `publish failed: ${res.status}`);

    const results = await Promise.all(attached.map((id) => api('DELETE', `/admin/beneficiaries/${post.id}/attachments/${id}`)));
    const statuses = results.map((r) => r.status).sort();
    assert(statuses[0] === 200 && statuses[1] === 409, `expected exactly one 200 and one 409, got ${statuses.join(', ')}`);
    const blocked = results.find((r) => r.status === 409);
    assert(blocked.body.code === 'PUBLISH_BLOCKED' && blocked.body.field === 'attachments', `the loser must get PUBLISH_BLOCKED/attachments, got ${JSON.stringify(blocked.body)}`);
    const left = await api('GET', `/admin/beneficiaries/${post.id}/attachments`);
    assert(left.status === 200 && left.body.length === 1, `the post must end with one attachment, got ${left.body?.length}`);

    // Same lock on the attach side: two attaches racing for the 20th slot.
    await api('PATCH', `/admin/beneficiaries/${post.id}/publish`, { body: { isPublished: false } });
    for (let i = 1; i < MAX_ATTACHMENTS - 1; i++) {
      const img = await uploadAltImage();
      res = await api('POST', `/admin/beneficiaries/${post.id}/attachments`, { body: { assetId: img.id } });
      assert(res.status === 201, `attach ${i} failed: ${res.status}`);
    }
    const [a, b] = [await uploadAltImage(), await uploadAltImage()];
    const racing = await Promise.all([a, b].map((img) => api('POST', `/admin/beneficiaries/${post.id}/attachments`, { body: { assetId: img.id } })));
    const attachStatuses = racing.map((r) => r.status).sort();
    assert(attachStatuses[0] === 201 && attachStatuses[1] === 409, `expected one 201 and one 409 at the limit, got ${attachStatuses.join(', ')}`);
    assert(racing.find((r) => r.status === 409).body.code === 'ATTACHMENT_LIMIT', 'the loser must get ATTACHMENT_LIMIT');
    const full = await api('GET', `/admin/beneficiaries/${post.id}/attachments`);
    assert(full.body.length === MAX_ATTACHMENTS, `the post must end with exactly ${MAX_ATTACHMENTS} attachments, got ${full.body.length}`);
    const orders = new Set(full.body.map((x) => x.sortOrder));
    assert(orders.size === MAX_ATTACHMENTS, 'every attachment must have its own sort order');
  } finally {
    await api('PATCH', `/admin/beneficiaries/${post.id}/publish`, { body: { isPublished: false } });
    await api('DELETE', `/admin/beneficiaries/${post.id}`);
  }
});

test('docs/41 §3.5: at most 20 attachments per post', async () => {
  const post = await createBeneficiary();
  try {
    for (let i = 0; i < 20; i++) {
      const asset = await uploadAltImage();
      const res = await api('POST', `/admin/beneficiaries/${post.id}/attachments`, { body: { assetId: asset.id } });
      assert(res.status === 201, `attachment ${i + 1} should be accepted, got ${res.status}: ${JSON.stringify(res.body)}`);
    }
    const extra = await uploadAltImage();
    const over = await api('POST', `/admin/beneficiaries/${post.id}/attachments`, { body: { assetId: extra.id } });
    assert(over.status === 409 && over.body.code === 'ATTACHMENT_LIMIT', `the 21st attachment must 409 ATTACHMENT_LIMIT, got ${over.status}: ${JSON.stringify(over.body)}`);
  } finally {
    await api('DELETE', `/admin/beneficiaries/${post.id}`);
  }
});

test('docs/41 §3.7/§3.8: same-day posts page and link without skips; renaming a published slug redirects; /home follows attachments', async () => {
  const older = await createBeneficiary({ publishedOn: '2026-04-10', isPublished: true });
  const newer = await createBeneficiary({ publishedOn: '2026-04-10', isPublished: true });
  try {
    const list = await fetch(`${BASE}/beneficiaries?limit=48`).then((r) => r.json());
    const ids = list.data.map((c) => c.id);
    assert(ids.indexOf(newer.id) !== -1 && ids.indexOf(newer.id) < ids.indexOf(older.id), 'same-day posts must list newest id first');
    const one = await fetch(`${BASE}/beneficiaries?limit=1&page=${ids.indexOf(newer.id) + 1}`).then((r) => r.json());
    assert(one.data.length === 1 && one.data[0].id === newer.id, 'paging one at a time must land on the same post');

    const newerPage = await fetch(`${BASE}/beneficiaries/${newer.slug}`).then((r) => r.json());
    const olderPage = await fetch(`${BASE}/beneficiaries/${older.slug}`).then((r) => r.json());
    assert(newerPage.next?.slug === older.slug, `newer.next should be the older post, got ${JSON.stringify(newerPage.next)}`);
    assert(olderPage.prev?.slug === newer.slug, `older.prev should be the newer post, got ${JSON.stringify(olderPage.prev)}`);

    const slugs = await fetch(`${BASE}/beneficiaries/slugs`).then((r) => r.json());
    assert(slugs.some((s) => s.slug === newer.slug), '/beneficiaries/slugs must list published slugs');

    // Renaming a published slug writes a redirect (exercises the MariaDB-safe upsert).
    const renamed = `${newer.slug}-renamed`;
    const patch = await api('PATCH', `/admin/beneficiaries/${newer.id}`, { body: { slug: renamed } });
    assert(patch.status === 200, `slug rename failed: ${patch.status}: ${JSON.stringify(patch.body)}`);
    const redirect = await withDb(async (conn) => {
      const [rows] = await conn.query('SELECT to_path FROM redirects WHERE from_path = ?', [`/beneficiaries/${newer.slug}`]);
      return rows[0]?.to_path;
    });
    assert(redirect === `/beneficiaries/${renamed}`, `expected a redirect to the new slug, got ${redirect}`);

    // A second rename repoints the first redirect (A→B becomes A→C). The
    // public resolve route caches A→B; the rename must purge that answer.
    const resolveOld = () => fetch(`${BASE}/redirects/resolve?path=${encodeURIComponent(`/beneficiaries/${newer.slug}`)}`).then((r) => r.json());
    const cached = await resolveOld();
    assert(cached.toPath === `/beneficiaries/${renamed}`, `resolve should answer the first rename, got ${JSON.stringify(cached)}`);
    const renamedAgain = `${renamed}-again`;
    const patch2 = await api('PATCH', `/admin/beneficiaries/${newer.id}`, { body: { slug: renamedAgain } });
    assert(patch2.status === 200, `second slug rename failed: ${patch2.status}`);
    const fresh = await resolveOld();
    assert(fresh.toPath === `/beneficiaries/${renamedAgain}`, `a cached redirect must follow a later rename, got ${JSON.stringify(fresh)}`);
    await withDb((conn) =>
      conn.query('DELETE FROM redirects WHERE from_path IN (?, ?)', [`/beneficiaries/${newer.slug}`, `/beneficiaries/${renamed}`]),
    );

    // /home carries the teaser, and an attachment on a non-featured post changes it.
    const home1 = await fetch(`${BASE}/home`).then((r) => r.json());
    const teaser1 = home1.beneficiaries.latest.find((c) => c.id === older.id) ?? home1.beneficiaries.latest.find((c) => c.id === newer.id);
    assert(home1.beneficiaries.latest.length > 0 && home1.beneficiaries.latest.length <= 3, 'the home teaser holds up to 3 posts');
    if (teaser1) {
      const before = teaser1.coverAsset;
      const img = await uploadAltImage();
      await api('POST', `/admin/beneficiaries/${teaser1.id}/attachments`, { body: { assetId: img.id } });
      const home2 = await fetch(`${BASE}/home`).then((r) => r.json());
      const after = home2.beneficiaries.latest.find((c) => c.id === teaser1.id).coverAsset;
      assert(before === null && after?.publicId === img.publicId, `/home must follow attachment changes on a non-featured post (before=${JSON.stringify(before)}, after=${JSON.stringify(after)})`);
    }
  } finally {
    await api('DELETE', `/admin/beneficiaries/${newer.id}`);
    await api('DELETE', `/admin/beneficiaries/${older.id}`);
  }
});

test('docs/41 §3: uploads drop EXIF (GPS) and bake in orientation', async () => {
  // 200x100 pixels flagged "rotate 90°" — a portrait photo as a phone stores it.
  const raw = await sharp({ create: { width: 200, height: 100, channels: 3, background: { r: 200, g: 40, b: 40 } } })
    .jpeg()
    .withMetadata({ orientation: 6 })
    .withExif({ IFD0: { Make: 'SmokeCam' }, IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '30/1 3/1 0/1' } })
    .toBuffer();
  assert((await sharp(raw).metadata()).exif !== undefined, 'test setup: the fixture must carry EXIF');

  const asset = await uploadBuffer(raw, `exif-${Date.now()}.jpg`, 'image/jpeg');
  assert(asset.widthPx === 100 && asset.heightPx === 200, `expected upright 100x200 after orientation, got ${asset.widthPx}x${asset.heightPx}`);

  const res = await fetch(filesUrl(asset.publicId), { headers: { Cookie: admin.cookie } });
  assert(res.status === 200, `signed-in fetch failed: ${res.status}`);
  const stored = Buffer.from(await res.arrayBuffer());
  const meta = await sharp(stored).metadata();
  assert(meta.exif === undefined, 'the stored original must carry no EXIF');
  assert(!stored.includes(Buffer.from('SmokeCam')), 'the device make must be gone');
  assert(meta.format === 'jpeg' && meta.width === 100 && meta.height === 200, `expected an upright jpeg, got ${meta.format} ${meta.width}x${meta.height}`);
});

// ---------------------------------------------------------------------------
// Doc 45 §B — PDF previews, dead-asset rebuild, the integrity report, cover
// refresh and the migrate guard.

/** Same default as src/config/env.ts; the API and this suite both run from the repo root. */
const STORAGE_ROOT = path.resolve(process.env.STORAGE_ROOT ?? './var/assets');
const storagePath = (key) => path.join(STORAGE_ROOT, key);

async function fileExists(key) {
  try {
    await stat(storagePath(key));
    return true;
  } catch {
    return false;
  }
}

async function assetKeys(assetId) {
  return withDb(async (conn) => {
    const [[asset]] = await conn.query('SELECT storage_key AS storageKey FROM media_assets WHERE id = ?', [assetId]);
    const [variants] = await conn.query('SELECT label, storage_key AS storageKey FROM media_variants WHERE asset_id = ? ORDER BY label', [assetId]);
    return { original: asset?.storageKey, variants };
  });
}

/** A page-1 render the way pdf.js in the admin's browser would upload it. */
function previewPng() {
  const shade = Math.floor(Math.random() * 200);
  return sharp({ create: { width: 1200, height: 1600, channels: 3, background: { r: shade, g: 120, b: 90 } } }).png().toBuffer();
}

async function putPreview(assetId, buffer, mime = 'image/png', session = admin) {
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: mime }), 'page-1.png');
  const res = await fetch(`${BASE}/admin/media/${assetId}/preview`, {
    method: 'PUT',
    headers: { Cookie: session.cookie, 'X-CSRF-Token': session.csrfToken },
    body: form,
  });
  const text = await res.text();
  let body;
  try {
    body = JSON.parse(text);
  } catch {
    body = text;
  }
  return { status: res.status, body };
}

test("doc 45 §B1: a PDF's preview becomes its own thumb/card/full, behind the PDF's publication gate", async () => {
  const pdf = await uploadPdf();
  assert(pdf.previewReady === false, `a new PDF must start with previewReady false, got ${pdf.previewReady}`);
  const img = await uploadAltImage();
  assert(img.previewReady === true, 'an image is always previewReady');

  const editor = await editorSession();
  const first = await putPreview(pdf.id, await previewPng(), 'image/png', editor);
  assert(first.status === 200, `an editor must be able to set a preview, got ${first.status}: ${JSON.stringify(first.body)}`);
  assert(first.body.previewReady === true, 'previewReady must flip to true');
  const keys1 = await assetKeys(pdf.id);
  assert(keys1.variants.length === 3, `expected thumb/card/full, got ${JSON.stringify(keys1.variants)}`);
  for (const v of keys1.variants) assert(await fileExists(v.storageKey), `variant file missing: ${v.storageKey}`);

  // Attached to nothing published: signed-in callers only.
  const signedIn = await fetch(filesUrl(pdf.publicId, '/thumb'), { headers: { Cookie: admin.cookie } });
  assert(signedIn.status === 200 && signedIn.headers.get('content-type') === 'image/webp', `signed-in /thumb must be a webp, got ${signedIn.status} ${signedIn.headers.get('content-type')}`);
  assert((await fetch(filesUrl(pdf.publicId, '/thumb'))).status === 404, 'an unpublished PDF preview must 404 anonymously');

  // Replacing the preview swaps the files; the old ones are deleted.
  const second = await putPreview(pdf.id, await previewPng());
  assert(second.status === 200, `replacing the preview failed: ${second.status}`);
  const keys2 = await assetKeys(pdf.id);
  for (const old of keys1.variants) {
    assert(!keys2.variants.some((v) => v.storageKey === old.storageKey), 'a replaced preview must get new file names');
    assert(!(await fileExists(old.storageKey)), `the old preview file must be deleted: ${old.storageKey}`);
  }

  // Wrong targets and wrong inputs.
  const onImage = await putPreview(img.id, await previewPng());
  assert(onImage.status === 409 && onImage.body.code === 'PREVIEW_NOT_PDF', `a preview on an image must 409 PREVIEW_NOT_PDF, got ${onImage.status}`);
  const pdfAsPreview = await putPreview(pdf.id, uniquePdf(), 'application/pdf');
  assert(pdfAsPreview.status === 400, `a non-image preview must 400, got ${pdfAsPreview.status}`);
  const oversize = Buffer.concat([TINY_PNG.subarray(0, 16), randomBytes(5 * 1024 * 1024 + 1024)]);
  const tooBig = await putPreview(pdf.id, oversize);
  assert(tooBig.status === 413 || tooBig.status === 400, `a >5 MB preview must be refused, got ${tooBig.status}`);

  // Published through a beneficiary post: public, cached for an hour (it can
  // be replaced), and previewReady on the public payload.
  const post = await createBeneficiary();
  try {
    await api('POST', `/admin/beneficiaries/${post.id}/attachments`, { body: { assetId: pdf.id } });
    const published = await api('PATCH', `/admin/beneficiaries/${post.id}/publish`, { body: { isPublished: true } });
    assert(published.status === 200, `publish failed: ${published.status}`);
    const anon = await fetch(filesUrl(pdf.publicId, '/card'));
    assert(anon.status === 200, `a published PDF's preview must be public, got ${anon.status}`);
    assert(anon.headers.get('cache-control') === 'public, max-age=3600', `a PDF preview must not be immutable, got ${anon.headers.get('cache-control')}`);
    const page = await fetch(`${BASE}/beneficiaries/${post.slug}`).then((r) => r.json());
    assert(page.attachments[0].asset.previewReady === true, `the public asset must carry previewReady, got ${JSON.stringify(page.attachments[0].asset)}`);

    await api('PATCH', `/admin/beneficiaries/${post.id}/publish`, { body: { isPublished: false } });
    assert((await fetch(filesUrl(pdf.publicId, '/card'))).status === 404, 'unpublishing the owner must hide the preview again');
  } finally {
    await api('DELETE', `/admin/beneficiaries/${post.id}`);
  }

  // Deleting the PDF removes the original and every preview file.
  const deleted = await api('DELETE', `/admin/media/${pdf.id}`);
  assert(deleted.status === 200, `delete failed: ${deleted.status}: ${JSON.stringify(deleted.body)}`);
  assert(!(await fileExists(keys2.original)), 'the PDF original must be deleted from disk');
  for (const v of keys2.variants) assert(!(await fileExists(v.storageKey)), `preview file left behind: ${v.storageKey}`);
  await api('DELETE', `/admin/media/${img.id}`);
});

test('doc 45 §B1/§B3: the integrity report lists dead files, and re-uploading the same bytes rebuilds them in place', async () => {
  const bytes = await sharp({ create: { width: 640, height: 480, channels: 3, background: { r: 10, g: Math.floor(Math.random() * 255), b: 200 } } })
    .jpeg()
    .toBuffer();
  const img = await uploadBuffer(bytes, `rebuild-${Date.now()}.jpg`, 'image/jpeg');
  await api('PATCH', `/admin/media/${img.id}`, { body: { altAr: 'نص بديل أصلي' } });
  const pdfBytes = uniquePdf();
  const pdf = await uploadBuffer(pdfBytes, `rebuild-${Date.now()}.pdf`, 'application/pdf');
  try {
    const imgKeys = await assetKeys(img.id);
    const pdfKeys = await assetKeys(pdf.id);
    for (const key of [imgKeys.original, ...imgKeys.variants.map((v) => v.storageKey), pdfKeys.original]) await unlink(storagePath(key));

    // A missing file is a 404 that nothing may cache: once it is rebuilt
    // below, a browser or CDN must not keep serving the broken response.
    for (const url of [filesUrl(img.publicId), filesUrl(img.publicId, '/thumb'), filesUrl(pdf.publicId)]) {
      const missing = await fetch(url, { headers: { Cookie: admin.cookie } });
      assert(missing.status === 404, `a missing file must 404, got ${missing.status} for ${url}`);
      assert(missing.headers.get('cache-control') === 'no-store', `a missing file's 404 must be no-store, got ${missing.headers.get('cache-control')} for ${url}`);
      assert(!(missing.headers.get('content-type') ?? '').startsWith('image/'), `a missing file's 404 must not claim an image type, got ${missing.headers.get('content-type')}`);
    }

    // The uploads above purged the report's cache, so this is a fresh check.
    const report = await api('GET', '/admin/media/integrity');
    assert(report.status === 200, `integrity report failed: ${report.status}`);
    const dead = report.body.missingOriginals.map((a) => a.id);
    assert(dead.includes(img.id) && dead.includes(pdf.id), `both dead originals must be listed: ${JSON.stringify(dead)}`);
    assert(report.body.missingVariants.filter((v) => v.assetId === img.id).length === 3, 'the dead image variants must be listed');
    assert(Array.isArray(report.body.missingOriginals[0].usedBy), 'each dead asset must carry usedBy');
    // AFRICA-FIX H3: the summary counts what the lists hold.
    const summary = report.body.summary;
    assert(summary && Number.isInteger(summary.assetsChecked) && summary.assetsChecked >= 2, `summary.assetsChecked must count the assets: ${JSON.stringify(summary)}`);
    assert(summary.missingOriginals === report.body.missingOriginals.length, 'summary.missingOriginals must match the list');
    assert(summary.missingVariants === report.body.missingVariants.length, 'summary.missingVariants must match the list');
    const editor = await editorSession();
    assert((await api('GET', '/admin/media/integrity', { session: editor })).status === 403, 'the integrity report is admin-only');

    const again = await uploadBuffer(bytes, 'cover.jpg', 'image/jpeg');
    assert(again.id === img.id && again.publicId === img.publicId, 'the same bytes must return the same asset');
    assert(again.altAr === 'نص بديل أصلي', `the row's alt text must be kept, got ${again.altAr}`);
    for (const key of [imgKeys.original, ...imgKeys.variants.map((v) => v.storageKey)]) assert(await fileExists(key), `not rebuilt: ${key}`);
    const thumb = await fetch(filesUrl(img.publicId, '/thumb'), { headers: { Cookie: admin.cookie } });
    assert(thumb.status === 200, `the rebuilt thumb must be served, got ${thumb.status}`);

    await uploadBuffer(pdfBytes, 'again.pdf', 'application/pdf');
    assert((await readFile(storagePath(pdfKeys.original))).equals(pdfBytes), 'a PDF original is rebuilt byte for byte');

    const after = await api('GET', '/admin/media/integrity');
    const stillDead = after.body.missingOriginals.map((a) => a.id);
    assert(!stillDead.includes(img.id) && !stillDead.includes(pdf.id), 'rebuilt assets must leave the report');
    assert(!after.body.missingVariants.some((v) => v.assetId === img.id), 'rebuilt variants must leave the report');
  } finally {
    await api('DELETE', `/admin/media/${img.id}`);
    await api('DELETE', `/admin/media/${pdf.id}`);
  }
});

test('doc 45 §B2: refresh-cover refuses items with no provider, and replaces the cover only on success', async () => {
  assert((await api('POST', '/admin/library/999999999/refresh-cover')).status === 404, 'an unknown item must 404');
  const [imageItem, videoItem] = await withDb(async (conn) => {
    const [[image]] = await conn.query("SELECT id FROM library_items WHERE type = 'image' LIMIT 1");
    const [[video]] = await conn.query("SELECT id, cover_asset_id AS coverAssetId FROM library_items WHERE source_type = 'youtube' AND provider_ref IS NOT NULL LIMIT 1");
    return [image, video];
  });
  if (imageItem) {
    const refused = await api('POST', `/admin/library/${imageItem.id}/refresh-cover`);
    assert(refused.status === 409 && refused.body.code === 'COVER_NOT_REFRESHABLE', `an image item must 409 COVER_NOT_REFRESHABLE, got ${refused.status}`);
  }
  if (videoItem) {
    // A plain link has no artwork: 409 like an image item, not a 502 "provider down".
    await withDb((conn) => conn.query("UPDATE library_items SET source_type = 'link' WHERE id = ?", [videoItem.id]));
    try {
      const link = await api('POST', `/admin/library/${videoItem.id}/refresh-cover`);
      assert(link.status === 409 && link.body.code === 'COVER_NOT_REFRESHABLE', `a plain link must 409 COVER_NOT_REFRESHABLE, got ${link.status} ${link.body?.code}`);
    } finally {
      await withDb((conn) => conn.query("UPDATE library_items SET source_type = 'youtube' WHERE id = ?", [videoItem.id]));
    }
  }
  if (!videoItem) {
    console.log('    (network part skipped — no YouTube item in this database)');
    return;
  }
  // Network-dependent, like I-2/I-5: a provider outage is a 502 with nothing changed, not a failure of this case.
  const res = await api('POST', `/admin/library/${videoItem.id}/refresh-cover`);
  if (res.status === 502) {
    assert(res.body.code === 'ARTWORK_UNAVAILABLE', `a failed download must say ARTWORK_UNAVAILABLE, got ${res.body.code}`);
    const [[row]] = await withDb((conn) => conn.query('SELECT cover_asset_id AS c FROM library_items WHERE id = ?', [videoItem.id]));
    assert(String(row.c) === String(videoItem.coverAssetId), 'a failed refresh must leave the cover as it was');
    console.log('    (provider unreachable — failure path checked)');
    return;
  }
  assert(res.status === 200 && res.body.coverAssetId, `refresh failed: ${res.status}: ${JSON.stringify(res.body)}`);
  const cover = await findMediaById(String(res.body.coverAssetId));
  assert(cover && cover.altAr, 'the refreshed cover must have alt text');
  const thumb = await fetch(filesUrl(cover.publicId, '/thumb'), { headers: { Cookie: admin.cookie } });
  assert(thumb.status === 200, `the refreshed cover must be served, got ${thumb.status}`);
});

test('doc 48: only an anonymous PDF read counts as a download; a signed-in (admin) read does not', async () => {
  const pdf = await uploadPdf();
  const [[category]] = await withDb((conn) => conn.query('SELECT id FROM doc_categories ORDER BY id LIMIT 1'));
  assert(category, 'test setup: needs at least one document category');
  const created = await api('POST', '/admin/documents', {
    body: { categoryId: String(category.id), titleAr: uniqueTitle('وثيقة عدّاد التنزيل'), assetId: pdf.id, isPublished: true },
  });
  assert(created.status === 201, `create failed: ${created.status}: ${JSON.stringify(created.body)}`);
  const readCount = async () => {
    const [[row]] = await withDb((conn) => conn.query('SELECT download_count AS n FROM documents WHERE id = ?', [created.body.id]));
    return Number(row.n);
  };
  // The increment is fired without awaiting it (B1-3), so poll briefly
  // instead of reading once straight after the response.
  const settle = async (expected) => {
    let n = await readCount();
    for (let i = 0; i < 20 && n !== expected; i++) {
      await new Promise((r) => setTimeout(r, 100));
      n = await readCount();
    }
    return n;
  };
  try {
    const before = await readCount();

    const anon = await fetch(filesUrl(pdf.publicId));
    assert(anon.status === 200, `anonymous fetch of a published PDF must succeed, got ${anon.status}`);
    await anon.arrayBuffer();
    const afterAnon = await settle(before + 1);
    assert(afterAnon === before + 1, `an anonymous read must count once: ${before} -> ${afterAnon}`);

    const signedIn = await fetch(filesUrl(pdf.publicId), { headers: { Cookie: admin.cookie } });
    assert(signedIn.status === 200, `signed-in fetch failed: ${signedIn.status}`);
    await signedIn.arrayBuffer();
    // Nothing to wait for if the code is right; give a wrong one time to write.
    await new Promise((r) => setTimeout(r, 500));
    const afterAdmin = await readCount();
    assert(afterAdmin === afterAnon, `a signed-in read must not count: ${afterAnon} -> ${afterAdmin}`);
  } finally {
    await api('DELETE', `/admin/documents/${created.body.id}`);
  }
});

test('doc 45 §B4: migrate refuses a remote database host before connecting (no real credentials used)', async () => {
  const { spawnSync } = await import('node:child_process');
  // Every connection value is overridden, and .env is not read at all, so a
  // regression here could never reach a real database with real credentials.
  const env = {
    PATH: process.env.PATH,
    SystemRoot: process.env.SystemRoot,
    DOTENV_CONFIG_PATH: 'does-not-exist.env',
    NODE_ENV: 'development',
    DATABASE_URL: 'mysql://guardcheck:x@srv2081.hstgr.io:1/x',
  };
  const run = spawnSync(process.execPath, ['scripts/migrate.mjs', '--status'], { env, encoding: 'utf8', timeout: 15_000 });
  const output = `${run.stdout}\n${run.stderr}`;
  assert(run.status === 1, `migrate must exit 1 for a remote host, got ${run.status}: ${output}`);
  assert(output.includes('Refusing to migrate a non-local database host'), `the refusal must be explicit, got: ${output}`);
  assert(!/ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|Access denied/.test(output), `migrate must exit before any connection attempt, got: ${output}`);
});

// ---------------------------------------------------------------------------
// Doc 45 §E — licences, the contact page's message type and map, the donate note.

/**
 * A primary licence cannot be deleted through the API (by design), so the
 * licence case snapshots the table and the licence fields of site_settings
 * and puts them back directly.
 */
async function withLicenceSnapshot(fn) {
  const snapshot = await withDb(async (conn) => {
    const [rows] = await conn.query('SELECT id, is_primary AS isPrimary FROM licences');
    const [[settings]] = await conn.query('SELECT licence_no AS licenceNo, authority_ar AS authorityAr, authority_en AS authorityEn FROM site_settings WHERE id = 1');
    return { rows, settings };
  });
  try {
    await fn();
  } finally {
    await withDb(async (conn) => {
      const keep = snapshot.rows.map((r) => r.id);
      await conn.query(keep.length ? 'DELETE FROM licences WHERE id NOT IN (?)' : 'DELETE FROM licences', keep.length ? [keep] : []);
      for (const r of snapshot.rows) await conn.query('UPDATE licences SET is_primary = ? WHERE id = ?', [r.isPrimary, r.id]);
      const s = snapshot.settings;
      await conn.query('UPDATE site_settings SET licence_no = ?, authority_ar = ?, authority_en = ? WHERE id = 1', [s.licenceNo, s.authorityAr, s.authorityEn]);
    });
    // The rows above changed behind the API's back: drop its cached pages.
    await api('DELETE', '/admin/cache');
  }
}

test('doc 45 §E2: licences — publish gate, one primary, write-through to site settings, and the media gate', async () => {
  await withLicenceSnapshot(async () => {
    const pdf = await uploadPdf();
    const img = await uploadAltImage();
    const home = async () => (await fetch(`${BASE}/home?lang=ar`).then((r) => r.json())).settings;

    // 1. Publishing needs the document — on create too.
    const noDoc = await api('POST', '/admin/licences', { body: { titleAr: 'ترخيص بلا مستند', number: 'X-0', isPublished: true } });
    assert(noDoc.status === 409 && noDoc.body.code === 'PUBLISH_BLOCKED' && noDoc.body.field === 'assetId', `publishing without a document must 409 PUBLISH_BLOCKED on assetId, got ${noDoc.status} ${JSON.stringify(noDoc.body)}`);
    const badDoc = await api('POST', '/admin/licences', { body: { titleAr: 'ترخيص', number: 'X-0', assetId: '999999999' } });
    assert(badDoc.status === 404 && badDoc.body.field === 'assetId', `an unknown document must 404 on assetId, got ${badDoc.status}`);

    // 2. A primary licence writes its number and issuer through.
    const a = await api('POST', '/admin/licences', { body: { titleAr: 'ترخيص الجمعية', titleEn: 'Association licence', number: ' A-1 ', issuerAr: 'جهة أ', assetId: pdf.id, isPrimary: true } });
    assert(a.status === 201 && a.body.isPrimary === true && a.body.number === 'A-1', `create A failed: ${a.status} ${JSON.stringify(a.body)}`);
    let s = await home();
    assert(s.licenceNo === 'A-1' && s.authority === 'جهة أ', `/home must show the primary's number and issuer, got ${s.licenceNo} / ${s.authority}`);

    const b = await api('POST', '/admin/licences', { body: { titleAr: 'ترخيص فرعي', number: 'B-2', assetId: img.id } });
    assert(b.status === 201 && b.body.isPrimary === false, `create B failed: ${b.status}`);

    // 3. The primary stays primary until replaced.
    const unmark = await api('PATCH', `/admin/licences/${a.body.id}`, { body: { isPrimary: false } });
    assert(unmark.status === 409 && unmark.body.code === 'PRIMARY_REQUIRED', `un-marking the primary must 409 PRIMARY_REQUIRED, got ${unmark.status}`);
    const del = await api('DELETE', `/admin/licences/${a.body.id}`);
    assert(del.status === 409 && del.body.code === 'PRIMARY_REQUIRED', `deleting the primary must 409 PRIMARY_REQUIRED, got ${del.status}`);

    // 4. Making B primary clears A, and B has no issuer: the authority clears too.
    const makeB = await api('PATCH', `/admin/licences/${b.body.id}/primary`);
    assert(makeB.status === 200 && makeB.body.isPrimary === true, `make primary failed: ${makeB.status}`);
    assert((await api('GET', `/admin/licences/${a.body.id}`)).body.isPrimary === false, 'the old primary must be cleared');
    const primaries = await withDb(async (conn) => (await conn.query('SELECT COUNT(*) AS n FROM licences WHERE is_primary = 1'))[0][0].n);
    assert(Number(primaries) === 1, `exactly one primary, got ${primaries}`);
    s = await home();
    assert(s.licenceNo === 'B-2' && s.authority === null, `write-through must follow the new primary (null issuer → null authority), got ${s.licenceNo} / ${s.authority}`);
    await api('PATCH', `/admin/licences/${b.body.id}`, { body: { number: 'B-3' } });
    assert((await home()).licenceNo === 'B-3', "a change to the primary's number must be written through");

    // 5. Site settings: an unchanged full-form save is fine; a change is refused.
    const current = (await api('GET', '/admin/settings')).body;
    const form = { licenceNo: current.licenceNo, authorityAr: current.authorityAr, authorityEn: current.authorityEn, heroTitleAr: current.heroTitleAr, taglineAr: current.taglineAr };
    const same = await api('PUT', '/admin/settings', { body: form });
    assert(same.status === 200, `a settings save with the licence fields unchanged must pass, got ${same.status} ${JSON.stringify(same.body)}`);
    const changed = await api('PUT', '/admin/settings', { body: { ...form, licenceNo: 'HAND-EDITED' } });
    assert(changed.status === 409 && changed.body.code === 'MANAGED_BY_LICENCE' && changed.body.field === 'licenceNo', `changing the licence number in settings must 409 MANAGED_BY_LICENCE, got ${changed.status}`);

    // 6. The document is gated by the licence's publish state.
    assert((await fetch(filesUrl(pdf.publicId))).status === 404, "an unpublished licence's document must 404 anonymously");
    assert((await fetch(filesUrl(pdf.publicId), { headers: { Cookie: admin.cookie } })).status === 200, 'a signed-in editor must still see it');
    const pub = await api('PATCH', `/admin/licences/${a.body.id}/publish`, { body: { isPublished: true } });
    assert(pub.status === 200, `publish A failed: ${pub.status} ${JSON.stringify(pub.body)}`);
    assert((await fetch(filesUrl(pdf.publicId))).status === 200, "a published licence's document must be public");
    const list = await fetch(`${BASE}/licences?lang=en`).then((r) => r.json());
    const listedA = list.data.find((l) => l.id === a.body.id);
    assert(listedA && listedA.title === 'Association licence' && listedA.asset?.kind === 'pdf' && listedA.asset.previewReady === false, `GET /licences must list A with its asset, got ${JSON.stringify(list)}`);
    assert(!list.data.some((l) => l.id === b.body.id), 'an unpublished licence must not be listed');
    assert((await fetch(`${BASE}/licences/primary`)).status === 404, 'an unpublished primary must not be served');
    await api('PATCH', `/admin/licences/${b.body.id}/publish`, { body: { isPublished: true } });
    const primary = await fetch(`${BASE}/licences/primary`).then((r) => r.json());
    assert(primary.id === b.body.id && primary.number === 'B-3', `GET /licences/primary must return B, got ${JSON.stringify(primary)}`);

    // 7. The media library knows the document is in use.
    const inUse = await api('DELETE', `/admin/media/${pdf.id}`);
    assert(inUse.status === 409 && JSON.stringify(inUse.body).includes('licences'), `deleting a licence document must 409 naming licences, got ${inUse.status} ${JSON.stringify(inUse.body)}`);

    // 8. Downloads carry the licence's name; `download=1` works for an image too.
    const named = await fetch(filesUrl(pdf.publicId, `?name=${encodeURIComponent('Association licence')}`));
    const namedCd = named.headers.get('content-disposition') ?? '';
    assert(namedCd.startsWith('attachment') && namedCd.includes('filename="Association-licence.pdf"'), `?name= must name the download, got ${namedCd}`);
    const arabic = await fetch(filesUrl(img.publicId, `?download=1&name=${encodeURIComponent('ترخيص فرعي ../../etc')}`));
    const arabicCd = arabic.headers.get('content-disposition') ?? '';
    assert(arabicCd.startsWith('attachment') && arabicCd.includes(`filename*=UTF-8''${encodeURIComponent('ترخيص-فرعي-etc')}.png`), `an Arabic name must be sent as filename*, got ${arabicCd}`);
    assert(!arabicCd.includes('..') && !arabicCd.includes('/'), `the name must never carry a path, got ${arabicCd}`);
    const plainImg = await fetch(filesUrl(img.publicId));
    assert(plainImg.headers.get('content-disposition') === null, 'an image without download=1 is still shown inline');

    // 9. The non-primary one can be deleted; then the assets are free again.
    await api('PATCH', `/admin/licences/${a.body.id}/publish`, { body: { isPublished: false } });
    assert((await api('DELETE', `/admin/licences/${a.body.id}`)).status === 200, 'a non-primary licence can be deleted');
    assert((await api('DELETE', `/admin/media/${pdf.id}`)).status === 200, 'its document can then be deleted');
  });
});

test('doc 45 §E4/§E5: the map point is validated, and /home serves it with the rendered donate note', async () => {
  const bad = await api('PUT', '/admin/settings', { body: { location: { lat: 91, lng: 46.7, zoom: 14, labelAr: 'المقر', provider: 'osm' } } });
  assert(bad.status === 400, `a latitude over 90 must 400, got ${bad.status}`);
  const html = await api('PUT', '/admin/settings', { body: { location: { lat: 24.7, lng: 46.7, zoom: 14, labelAr: 'المقر', provider: 'osm', embed: '<iframe>' } } });
  assert(html.status === 400, `unknown location keys (an embed) must 400, got ${html.status}`);
  const zoom = await api('PUT', '/admin/settings', { body: { location: { lat: 24.7, lng: 46.7, zoom: 2, labelAr: 'المقر', provider: 'osm' } } });
  assert(zoom.status === 400, `zoom under 3 must 400, got ${zoom.status}`);
  try {
    const ok = await api('PUT', '/admin/settings', {
      body: {
        location: { lat: 24.713552, lng: 46.675296, zoom: 15, labelAr: 'مقر الجمعية', labelEn: 'Head office', provider: 'google' },
        donateNoteAr: 'حوّل إلى **الحساب** <script>alert(1)</script>',
        donateNoteEn: null,
      },
    });
    assert(ok.status === 200, `a valid location must save, got ${ok.status} ${JSON.stringify(ok.body)}`);
    assert(ok.body.location?.lat === 24.713552 && ok.body.location.provider === 'google' && ok.body.mapLat === undefined, `the admin shape must carry location as one object, got ${JSON.stringify(ok.body.location)}`);
    const en = (await fetch(`${BASE}/home?lang=en`).then((r) => r.json())).settings;
    assert(en.location?.label === 'Head office' && en.location.zoom === 15 && en.location.lng === 46.675296, `/home must expose the location collapsed, got ${JSON.stringify(en.location)}`);
    assert(en.donateNote.includes('<strong>الحساب</strong>') && !en.donateNote.includes('<script'), `the donate note must be rendered and sanitised (falls back to Arabic), got ${en.donateNote}`);
  } finally {
    await api('PUT', '/admin/settings', { body: { location: null, donateNoteAr: null, donateNoteEn: null } });
  }
  const cleared = (await fetch(`${BASE}/home`).then((r) => r.json())).settings;
  assert(cleared.location === null && cleared.donateNote === null, 'clearing must null both');
});

// ---------------------------------------------------------------------------
// Doc 49 — news posts (PR A)

/**
 * Doc 49: a statement copied out of a committed migration file, so a smoke
 * case re-runs exactly the SQL production gets rather than a duplicate of
 * it. `start` matches the statement's opening; it ends at the first `;`
 * after that. Throws when the statement is not found, so a renamed
 * migration fails loudly instead of testing nothing.
 */
async function migrationStatement(file, start) {
  const sql = await readFile(path.join(process.cwd(), 'migrations', file), 'utf8');
  const at = sql.search(start);
  if (at < 0) throw new Error(`migrations/${file}: no statement matching ${start}`);
  const end = sql.indexOf(';', at);
  if (end < 0) throw new Error(`migrations/${file}: statement matching ${start} has no terminating ;`);
  return sql.slice(at, end + 1);
}

async function createNewsPost(overrides = {}) {
  const res = await api('POST', '/admin/news', { body: { titleAr: `خبر ${Date.now()} ${Math.random()}`, publishedOn: '2026-01-01', ...overrides } });
  assert(res.status === 201, `news create failed: ${res.status} ${JSON.stringify(res.body)}`);
  return res.body;
}

async function publishedNewsPost(coverId, overrides = {}) {
  const post = await createNewsPost({ coverAssetId: coverId, ...overrides });
  const pub = await api('PATCH', `/admin/news/${post.id}/publish`, { body: { isPublished: true } });
  assert(pub.status === 200, `news publish failed: ${pub.status} ${JSON.stringify(pub.body)}`);
  return post;
}

test('doc 49 §2: news detail links prev/next in feed order (same-day ties on id), published only, and a preview draft gets live neighbours', async () => {
  const cover = await uploadAltImage();
  const created = [];
  try {
    // Far-future / far-past dates put these posts at the two ends of the
    // feed whatever else the dev database holds.
    const newest = await publishedNewsPost(cover.id, { titleAr: 'الأحدث', titleEn: 'Newest', publishedOn: '2099-12-31' });
    created.push(newest);
    const sameDayA = await publishedNewsPost(cover.id, { titleAr: 'يوم واحد أ', publishedOn: '2099-06-01' });
    created.push(sameDayA);
    const sameDayB = await publishedNewsPost(cover.id, { titleAr: 'يوم واحد ب', publishedOn: '2099-06-01' });
    created.push(sameDayB);
    const draft = await createNewsPost({ titleAr: 'مسودة', publishedOn: '2099-06-01', coverAssetId: cover.id });
    created.push(draft);
    const oldest = await publishedNewsPost(cover.id, { titleAr: 'الأقدم', publishedOn: '1901-01-01' });
    created.push(oldest);

    // Feed: newest, B, A (same day, higher id first), …, oldest. The draft is not in it.
    const list = await fetch(`${BASE}/news?limit=3`).then((r) => r.json());
    assert(
      list.data.map((p) => p.id).join() === [newest.id, sameDayB.id, sameDayA.id].join(),
      `list must be published_on DESC, id DESC, got ${list.data.map((p) => p.id)}`,
    );

    const detail = async (slug, query = '') => {
      const res = await fetch(`${BASE}/news/${slug}${query}`);
      assert(res.status === 200, `GET /news/${slug} failed: ${res.status}`);
      return res.json();
    };
    const n = await detail(newest.slug, '?lang=en');
    assert(n.next === null, `the newest post has no next, got ${JSON.stringify(n.next)}`);
    assert(n.prev?.slug === sameDayB.slug && n.prev.title === 'يوم واحد ب', `newest.prev must be B (title collapsed, en falls back to ar), got ${JSON.stringify(n.prev)}`);
    const b = await detail(sameDayB.slug);
    assert(b.prev?.slug === sameDayA.slug && b.next?.slug === newest.slug, `B must sit between A and newest, got ${JSON.stringify([b.prev, b.next])}`);
    const a = await detail(sameDayA.slug);
    assert(a.next?.slug === sameDayB.slug, `A.next must be B, got ${JSON.stringify(a.next)}`);
    const o = await detail(oldest.slug);
    assert(o.prev === null, `the oldest post has no prev, got ${JSON.stringify(o.prev)}`);

    // The draft (same day, highest id) previews between B and newest, but
    // no published post links to it.
    assert((await fetch(`${BASE}/news/${draft.slug}`)).status === 404, 'a draft without a token must 404');
    const token = (await api('GET', `/admin/preview-token?collection=posts&id=${draft.id}`)).body.token;
    const d = await detail(draft.slug, `?preview=${token}`);
    assert(d.prev?.slug === sameDayB.slug && d.next?.slug === newest.slug, `a preview draft must get published neighbours, got ${JSON.stringify([d.prev, d.next])}`);
    assert(n.prev.slug !== draft.slug && b.next.slug !== draft.slug, 'no published post may link to a draft');

    const capped = await fetch(`${BASE}/news?limit=100`).then((r) => r.json());
    assert(capped.limit === 24, `limit must be capped at 24, got ${capped.limit}`);
  } finally {
    for (const p of created) await api('DELETE', `/admin/news/${p.id}`);
  }
});

test('doc 49 §1.3: a news post needs a cover to go live (on create too); a coverless legacy post can still be unpublished, and the coverage report lists it', async () => {
  const cover = await uploadAltImage();
  const created = [];
  try {
    const direct = await api('POST', '/admin/news', { body: { titleAr: `بلا غلاف ${Date.now()}`, publishedOn: '2026-01-01', isPublished: true } });
    if (direct.status === 201) created.push(direct.body);
    assert(direct.status === 409 && direct.body.code === 'PUBLISH_BLOCKED' && direct.body.field === 'coverAssetId', `creating a published post without a cover must 409 PUBLISH_BLOCKED on coverAssetId, got ${direct.status} ${JSON.stringify(direct.body)}`);

    const draft = await createNewsPost();
    created.push(draft);
    const pub = await api('PATCH', `/admin/news/${draft.id}/publish`, { body: { isPublished: true } });
    assert(pub.status === 409 && pub.body.code === 'PUBLISH_BLOCKED' && pub.body.field === 'coverAssetId', `publishing without a cover must 409, got ${pub.status}`);

    // A post published before the rule, whose cover is gone.
    const legacy = await publishedNewsPost(cover.id);
    created.push(legacy);
    await withDb((conn) => conn.query('UPDATE posts SET cover_asset_id = NULL WHERE id = ?', [legacy.id]));
    const report = (await api('GET', '/admin/media/integrity')).body;
    assert(report.coverage?.newsWithoutCover?.includes(legacy.id), `the coverage report must list the coverless published post, got ${JSON.stringify(report.coverage)}`);
    assert(!report.coverage.newsWithoutCover.includes(draft.id), 'a draft is not a coverage gap');
    assert(Array.isArray(report.coverage.libraryWithoutCover?.audio) && Array.isArray(report.coverage.membersWithoutPhoto), 'coverage must carry the library-by-type and members lists');

    const edit = await api('PATCH', `/admin/news/${legacy.id}`, { body: { titleAr: 'تعديل' } });
    assert(edit.status === 409, `editing a published coverless post must still 409, got ${edit.status}`);
    const takeDown = await api('PATCH', `/admin/news/${legacy.id}`, { body: { isPublished: false } });
    assert(takeDown.status === 200 && takeDown.body.isPublished === false, `an unpublish-only PATCH must never be blocked, got ${takeDown.status} ${JSON.stringify(takeDown.body)}`);
    const after = (await api('GET', '/admin/media/integrity')).body;
    assert(!after.coverage.newsWithoutCover.includes(legacy.id), 'coverage is live — the unpublished post must drop out on the next request');
  } finally {
    for (const p of created) await api('DELETE', `/admin/news/${p.id}`);
  }
});

test('doc 49: a sort-only PATCH on a published row is never blocked by a content rule (library item with a vanished cover)', async () => {
  const cover = await uploadAltImage();
  const created = await api('POST', '/admin/library', { body: { type: 'image', titleAr: `صورة ${Date.now()}`, languageCode: 'ar', coverAssetId: cover.id } });
  assert(created.status === 201, `create failed: ${created.status}`);
  try {
    await api('PATCH', `/admin/library/${created.body.id}/publish`, { body: { isPublished: true } });
    await withDb((conn) => conn.query('UPDATE library_items SET cover_asset_id = NULL WHERE id = ?', [created.body.id]));
    const report = (await api('GET', '/admin/media/integrity')).body;
    assert(report.coverage.libraryWithoutCover.image.includes(created.body.id), 'the coverage report must list the image item by type');
    const sorted = await api('PATCH', `/admin/library/${created.body.id}`, { body: { sortOrder: 7 } });
    assert(sorted.status === 200 && sorted.body.sortOrder === 7, `a sort-only PATCH must pass, got ${sorted.status} ${JSON.stringify(sorted.body)}`);
    const reorder = await api('POST', '/admin/library/reorder', { body: [{ id: created.body.id, sortOrder: 8 }] });
    assert(reorder.status === 201 || reorder.status === 200, `reorder must pass, got ${reorder.status}`);
    const retitle = await api('PATCH', `/admin/library/${created.body.id}`, { body: { titleAr: 'عنوان' } });
    assert(retitle.status === 409, `a content edit must still run the publish rule, got ${retitle.status}`);
  } finally {
    await api('DELETE', `/admin/library/${created.body.id}`);
  }
});

test('doc 49 §2: an empty excerpt falls back to the body as plain text (response only); a set excerpt is untouched', async () => {
  const cover = await uploadAltImage();
  const body = `## عنوان\n\nهذه **فقرة** طويلة [برابط](https://example.org) ${'كلمة '.repeat(60)}`;
  const fallback = await publishedNewsPost(cover.id, { publishedOn: '2099-11-30', bodyAr: body, excerptAr: null });
  const kept = await publishedNewsPost(cover.id, { publishedOn: '2099-11-29', bodyAr: body, excerptAr: 'مقتطف يدوي' });
  try {
    const list = await fetch(`${BASE}/news?limit=24`).then((r) => r.json());
    const item = list.data.find((p) => p.id === fallback.id);
    assert(item, 'the post must be on the first page');
    assert(item.excerpt.length <= 181 && item.excerpt.endsWith('…'), `the fallback must be cut near 180 characters with an ellipsis, got ${item.excerpt.length}: ${item.excerpt}`);
    assert(item.excerpt.startsWith('عنوان هذه فقرة طويلة برابط'), `the fallback must be plain text (no Markdown), got ${item.excerpt}`);
    assert(!/[*#[\]<>]/.test(item.excerpt), `no Markdown or HTML may survive, got ${item.excerpt}`);
    assert(typeof item.body === 'string', 'the list keeps body for one release (deprecated)');
    assert(list.data.find((p) => p.id === kept.id).excerpt === 'مقتطف يدوي', 'a set excerpt must be served as is');
    const detail = await fetch(`${BASE}/news/${fallback.slug}`).then((r) => r.json());
    assert(detail.excerpt === item.excerpt && detail.body.includes('<strong>فقرة</strong>'), 'the detail gets the same fallback and a rendered body');
    const stored = await withDb(async (conn) => (await conn.query('SELECT excerpt_ar AS e FROM posts WHERE id = ?', [fallback.id]))[0][0].e);
    assert(stored === null, 'nothing is stored');
    const home = await fetch(`${BASE}/home`).then((r) => r.json());
    const onHome = home.news.find((p) => p.id === fallback.id);
    assert(!onHome || onHome.excerpt === item.excerpt, 'home news cards get the same fallback');
  } finally {
    await api('DELETE', `/admin/news/${fallback.id}`);
    await api('DELETE', `/admin/news/${kept.id}`);
  }
});

test('doc 49 §2: GET /news/slugs lists published slugs only; "slugs" is a reserved post slug', async () => {
  const cover = await uploadAltImage();
  const live = await publishedNewsPost(cover.id, { publishedOn: '2099-10-10' });
  const draft = await createNewsPost({ titleEn: 'Slugs' });
  try {
    assert(draft.slug !== 'slugs', `a title that slugifies to a reserved slug must get another one, got ${draft.slug}`);
    const rename = await api('PATCH', `/admin/news/${draft.id}`, { body: { slug: 'slugs' } });
    assert(rename.status === 400 && rename.body.code === 'VALIDATION_FAILED', `renaming to "slugs" must 400, got ${rename.status}`);
    const res = await fetch(`${BASE}/news/slugs`);
    assert(res.status === 200, `GET /news/slugs failed: ${res.status}`);
    const slugs = await res.json();
    assert(Array.isArray(slugs), 'GET /news/slugs must return an array, not be read as a post slug');
    const entry = slugs.find((s) => s.slug === live.slug);
    assert(entry && entry.publishedOn === '2099-10-10' && Object.keys(entry).sort().join() === 'publishedOn,slug', `a published post must be listed as {slug, publishedOn}, got ${JSON.stringify(entry)}`);
    assert(!slugs.some((s) => s.slug === draft.slug), 'a draft must not be listed');
  } finally {
    await api('DELETE', `/admin/news/${live.id}`);
    await api('DELETE', `/admin/news/${draft.id}`);
  }
});

test('doc 49 §1.2: an image library item serves its own image as coverAsset', async () => {
  const img = await uploadAltImage();
  const created = await api('POST', '/admin/library', { body: { type: 'image', titleAr: `صورة ${Date.now()}`, languageCode: 'ar', coverAssetId: img.id } });
  assert(created.status === 201, `create failed: ${created.status}`);
  try {
    await api('PATCH', `/admin/library/${created.body.id}/publish`, { body: { isPublished: true } });
    const detail = await fetch(`${BASE}/library/items/${created.body.slug}`).then((r) => r.json());
    assert(detail.coverAsset?.publicId === img.publicId && detail.coverAsset.previewReady === true, `the image item's coverAsset must be its own image, got ${JSON.stringify(detail.coverAsset)}`);
  } finally {
    await api('DELETE', `/admin/library/${created.body.id}`);
  }
});

test('doc 48/49 §6: the primary licence seeded by migration 010 can be given its document, published and served, and stays primary', async () => {
  const seed = await migrationStatement('010_licensing_contact_donate.sql', /INSERT INTO licences\b/);
  await withLicenceSnapshot(async () => {
    // One connection for the whole case: the TEMPORARY copy of the table
    // lives only as long as it does.
    await withDb(async (conn) => {
      await conn.query('CREATE TEMPORARY TABLE smoke_licences AS SELECT * FROM licences');
      try {
        await conn.query('DELETE FROM licences');
        await conn.query("UPDATE site_settings SET licence_no = 'SEED-010', authority_ar = 'جهة الترخيص', authority_en = NULL WHERE id = 1");
        await conn.query(seed);
        const [[row]] = await conn.query('SELECT id, number, issuer_ar AS issuerAr, is_primary AS isPrimary, is_published AS isPublished, asset_id AS assetId FROM licences');
        assert(row && row.number === 'SEED-010' && row.issuerAr === 'جهة الترخيص' && Number(row.isPrimary) === 1 && Number(row.isPublished) === 0 && row.assetId === null, `the 010 seed must copy the settings into one unpublished primary licence, got ${JSON.stringify(row)}`);
        const id = String(row.id);
        await api('DELETE', '/admin/cache');

        assert((await fetch(`${BASE}/licences/primary`)).status === 404, 'the unpublished seeded primary must not be served');
        const noDoc = await api('PATCH', `/admin/licences/${id}/publish`, { body: { isPublished: true } });
        assert(noDoc.status === 409 && noDoc.body.code === 'PUBLISH_BLOCKED' && noDoc.body.field === 'assetId', `the seeded licence has no document, so publishing must 409, got ${noDoc.status} ${JSON.stringify(noDoc.body)}`);

        const pdf = await uploadPdf();
        const attach = await api('PATCH', `/admin/licences/${id}`, { body: { assetId: pdf.id } });
        assert(attach.status === 200, `attaching a document to the seeded licence failed: ${attach.status} ${JSON.stringify(attach.body)}`);
        const pub = await api('PATCH', `/admin/licences/${id}/publish`, { body: { isPublished: true } });
        assert(pub.status === 200, `publishing the seeded licence failed: ${pub.status} ${JSON.stringify(pub.body)}`);
        const primary = await fetch(`${BASE}/licences/primary`).then((r) => r.json());
        assert(primary.id === id && primary.number === 'SEED-010', `GET /licences/primary must serve the seeded licence, got ${JSON.stringify(primary)}`);
        const home = (await fetch(`${BASE}/home`).then((r) => r.json())).settings;
        assert(home.licenceNo === 'SEED-010', `the write-through must still match, got ${home.licenceNo}`);

        const unmark = await api('PATCH', `/admin/licences/${id}`, { body: { isPrimary: false } });
        assert(unmark.status === 409 && unmark.body.code === 'PRIMARY_REQUIRED', `the seeded primary can't be un-marked, got ${unmark.status}`);

        await conn.query('DELETE FROM licences');
        await api('DELETE', `/admin/media/${pdf.id}`);
      } finally {
        await conn.query('DELETE FROM licences');
        await conn.query('INSERT INTO licences SELECT * FROM smoke_licences');
        await conn.query('DROP TEMPORARY TABLE smoke_licences');
      }
    });
  });
});

// ---------------------------------------------------------------------------
// Doc 49 — member profiles (PR B)

async function withGovernanceBody(fn, { isPublished = true } = {}) {
  const slug = `smoke-body-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
  const body = await api('POST', '/admin/bodies', { body: { slug, nameAr: 'هيئة اختبار', nameEn: 'Test body', isPublished } });
  assert(body.status === 201, `body create failed: ${body.status} ${JSON.stringify(body.body)}`);
  try {
    return await fn(body.body);
  } finally {
    // Members cascade with their body (fk_members_body ON DELETE CASCADE).
    await api('DELETE', `/admin/bodies/${body.body.id}`);
  }
}

test('doc 49 §3: a member profile — brief/body/phone/email on create, the list shows the card without the body, the detail renders it', async () => {
  await withGovernanceBody(async (gb) => {
    const photo = await uploadAltImage();
    const created = await api('POST', '/admin/members', {
      body: {
        bodyId: gb.id,
        nameAr: 'سعاد',
        roleAr: 'رئيسة المجلس',
        roleEn: 'Chair',
        photoAssetId: photo.id,
        briefAr: '  نبذة قصيرة  ',
        bodyAr: '## السيرة\n\nخبرة **طويلة** <script>alert(1)</script>',
        phone: ' +966 (11) 555-0100 ',
        email: ' Chair@Example.ORG ',
        isPublished: true,
      },
    });
    assert(created.status === 201, `create failed: ${created.status} ${JSON.stringify(created.body)}`);
    const m = created.body;
    assert(m.briefAr === 'نبذة قصيرة' && m.phone === '+966 (11) 555-0100' && m.email === 'chair@example.org', `brief/phone trimmed and email lowercased, got ${JSON.stringify([m.briefAr, m.phone, m.email])}`);

    const bare = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'عضو', roleAr: 'عضو', phone: '', email: '', briefAr: '', sortOrder: 2 } });
    assert(bare.status === 201 && bare.body.phone === null && bare.body.email === null && bare.body.briefAr === null, `empty phone/email/brief must be stored as null, got ${bare.status} ${JSON.stringify(bare.body)}`);

    const list = await fetch(`${BASE}/governance/bodies/${gb.slug}/members?lang=en`).then((r) => r.json());
    const card = list.members.find((x) => x.id === m.id);
    assert(card && card.brief === 'نبذة قصيرة' && card.hasProfile === true && card.phone === '+966 (11) 555-0100' && card.email === 'chair@example.org', `the card must carry brief (en falls back to ar), contacts and hasProfile, got ${JSON.stringify(card)}`);
    assert(card.role === 'Chair', `role is the job title, collapsed, got ${card.role}`);
    assert(!('body' in card) && !('bodyAr' in card), 'the list must not carry the body');
    // Doc 51 §2: every member has a profile page now — hasProfile is always true (deprecated).
    assert(list.members.find((x) => x.id === bare.body.id)?.hasProfile === true, 'a member with no brief or body still has a profile (doc 51 §2)');

    const res = await fetch(`${BASE}/governance/members/${m.id}?lang=ar`);
    assert(res.status === 200, `detail failed: ${res.status}`);
    const detail = await res.json();
    assert(detail.body.includes('<strong>طويلة</strong>') && !detail.body.includes('<script'), `the body must be rendered and sanitised, got ${detail.body}`);
    assert(detail.governanceBody?.slug === gb.slug && detail.governanceBody.name === 'هيئة اختبار', `the detail names its body, got ${JSON.stringify(detail.governanceBody)}`);
    assert(detail.photoAsset?.publicId === photo.publicId && detail.hasProfile === true, 'the detail carries the card fields');
    assert(res.headers.get('cache-control')?.includes('public'), `the detail is a cached public route, got ${res.headers.get('cache-control')}`);

    // Editing the profile is visible at once (the governance tag is purged).
    await api('PATCH', `/admin/members/${m.id}`, { body: { briefAr: 'نبذة محدثة' } });
    const edited = await fetch(`${BASE}/governance/members/${m.id}`).then((r) => r.json());
    assert(edited.brief === 'نبذة محدثة', `an edit must purge the cached detail, got ${edited.brief}`);

    // A sort-only PATCH on a published member always passes.
    const sorted = await api('PATCH', `/admin/members/${m.id}`, { body: { sortOrder: 9 } });
    assert(sorted.status === 200, `a sort-only PATCH must pass, got ${sorted.status}`);
  });
});

test('doc 49 §3: member detail 404s for a malformed id, an unknown id, an unpublished member and a member of an unpublished body; a preview token unlocks a draft', async () => {
  for (const bad of ['abc', '0', '1.5', '-1', '123456789012345678901', "1'or'1"]) {
    const res = await fetch(`${BASE}/governance/members/${encodeURIComponent(bad)}`);
    assert(res.status === 404, `a malformed id (${bad}) must 404, got ${res.status}`);
    const body = await res.json();
    assert(body.code === 'NOT_FOUND', `a malformed id must be a problem-details 404, got ${JSON.stringify(body)}`);
  }
  assert((await fetch(`${BASE}/governance/members/999999999`)).status === 404, 'an unknown id must 404');

  await withGovernanceBody(async (gb) => {
    const draft = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'مسودة', roleAr: 'عضو', isPublished: false } });
    assert(draft.status === 201, `create failed: ${draft.status}`);
    assert((await fetch(`${BASE}/governance/members/${draft.body.id}`)).status === 404, 'an unpublished member must 404');
    const minted = await api('GET', `/admin/preview-token?collection=body_members&id=${draft.body.id}`);
    assert(minted.status === 200, `minting a body_members preview token failed: ${minted.status} ${JSON.stringify(minted.body)}`);
    const preview = await fetch(`${BASE}/governance/members/${draft.body.id}?preview=${minted.body.token}`);
    assert(preview.status === 200 && preview.headers.get('cache-control') === 'private, no-store', `a preview token must unlock the draft, uncached, got ${preview.status} ${preview.headers.get('cache-control')}`);
    assert((await fetch(`${BASE}/governance/members/${draft.body.id}`)).status === 404, 'the preview must not be cached for anonymous readers');
  });

  await withGovernanceBody(
    async (gb) => {
      const live = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'عضو', roleAr: 'عضو', isPublished: true } });
      assert(live.status === 201, `create failed: ${live.status}`);
      assert((await fetch(`${BASE}/governance/members/${live.body.id}`)).status === 404, 'a published member of an unpublished body must 404');
    },
    { isPublished: false },
  );
});

test('doc 49 §3.2: member contact fields are validated — a bad phone or email is a 400 on that field', async () => {
  await withGovernanceBody(async (gb) => {
    for (const [field, value] of [
      ['phone', '12ab34'],
      ['phone', '123'],
      ['phone', '1'.repeat(31)],
      ['email', 'not-an-email'],
      ['briefAr', 'x'.repeat(601)],
    ]) {
      const res = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'عضو', roleAr: 'عضو', [field]: value } });
      assert(res.status === 400 && res.body.code === 'VALIDATION_FAILED', `${field}=${value.slice(0, 20)} must 400, got ${res.status}`);
      assert(res.body.issues?.some((i) => i.path?.[0] === field), `the issue must name ${field}, got ${JSON.stringify(res.body.issues)}`);
    }
    const blank = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: '   ', roleAr: 'عضو' } });
    assert(blank.status === 400, `a blank name must 400, got ${blank.status}`);
  });
});

// ---------------------------------------------------------------------------
// Doc 49 — channel icons and link rules (PR C)

async function homeChannel(id) {
  const home = await fetch(`${BASE}/home?lang=en`).then((r) => r.json());
  return home.channels.find((c) => c.id === id);
}

async function createChannel(body) {
  return api('POST', '/admin/channels', { body: { labelAr: `قناة ${Date.now()}`, ...body } });
}

test('doc 49 §4: a channel carries an icon key and a server-built href on /home, per type', async () => {
  const created = [];
  const make = async (body) => {
    const res = await createChannel(body);
    assert(res.status === 201, `create ${JSON.stringify(body)} failed: ${res.status} ${JSON.stringify(res.body)}`);
    created.push(res.body.id);
    return res.body;
  };
  try {
    const tiktok = await make({ type: 'social', icon: 'tiktok', value: '@darafrica', url: 'https://www.tiktok.com/@darafrica' });
    const upgraded = await make({ type: 'social', value: 'Site', url: 'http://example.org/page' });
    assert(upgraded.url === 'https://example.org/page', `http:// must be upgraded on save, got ${upgraded.url}`);
    const phone = await make({ type: 'phone', value: '+966 55 123 4567', url: 'https://evil.example/' });
    assert(phone.url === null, `a phone channel's url is ignored (stored null), got ${phone.url}`);
    const local = await make({ type: 'phone', value: '055 123 4567' });
    const wa = await make({ type: 'whatsapp', value: '00966 55 123 4567' });
    const mail = await make({ type: 'email', value: ' Info@Example.ORG ' });
    assert(mail.value === 'info@example.org', `an email is trimmed and lowercased, got ${mail.value}`);
    const address = await make({ type: 'address', value: 'الرياض' });

    const expect = [
      [tiktok, 'tiktok', 'https://www.tiktok.com/@darafrica'],
      [upgraded, 'website', 'https://example.org/page'],
      [phone, 'phone', 'tel:+966551234567'],
      [local, 'phone', 'tel:0551234567'],
      [wa, 'whatsapp', 'https://wa.me/966551234567'],
      [mail, 'email', 'mailto:info@example.org'],
      [address, 'address', null],
    ];
    for (const [row, icon, href] of expect) {
      const pub = await homeChannel(row.id);
      assert(pub, `channel ${row.id} (${row.type}) must be on /home`);
      assert(pub.icon === icon && pub.href === href, `${row.type} ${row.value}: expected icon=${icon} href=${href}, got icon=${pub.icon} href=${pub.href}`);
      assert('iconAssetId' in pub, 'iconAssetId stays on the payload for one release');
    }

    // The icon can be changed and cleared back to the default.
    await api('PATCH', `/admin/channels/${tiktok.id}`, { body: { icon: null } });
    assert((await homeChannel(tiktok.id)).icon === 'website', 'a cleared icon falls back to the type default');
  } finally {
    for (const id of created) await api('DELETE', `/admin/channels/${id}`);
  }
});

test('doc 49 §4.3: channel writes are validated — unknown icon, unsafe or missing social link, a link on address/hours, a local WhatsApp number', async () => {
  const cases = [
    [{ type: 'social', icon: 'myspace', url: 'https://myspace.com/x' }, 'icon'],
    [{ type: 'social', url: 'javascript:alert(1)' }, 'url'],
    [{ type: 'social', url: 'data:text/html,<b>x</b>' }, 'url'],
    [{ type: 'social', url: 'ftp://example.org/x' }, 'url'],
    [{ type: 'social', value: '@handle' }, 'url'],
    [{ type: 'address', value: 'الرياض', url: 'https://maps.example/x' }, 'url'],
    [{ type: 'hours', value: '٨–٤', url: 'https://example.org' }, 'url'],
    [{ type: 'whatsapp', value: '0551234567' }, 'value'],
    [{ type: 'phone', value: 'call me' }, 'value'],
    [{ type: 'email', value: 'not-an-email' }, 'value'],
  ];
  for (const [body, field] of cases) {
    const res = await createChannel(body);
    if (res.status === 201) await api('DELETE', `/admin/channels/${res.body.id}`);
    const named = res.body?.field === field || res.body?.issues?.some((i) => i.path?.[0] === field);
    assert(res.status === 400 && res.body.code === 'VALIDATION_FAILED' && named, `${JSON.stringify(body)} must 400 on ${field}, got ${res.status} ${JSON.stringify(res.body)}`);
  }

  // A PATCH that changes the type is checked against the merged row.
  const ok = await createChannel({ type: 'social', url: 'https://example.org' });
  assert(ok.status === 201, `create failed: ${ok.status}`);
  try {
    const toAddress = await api('PATCH', `/admin/channels/${ok.body.id}`, { body: { type: 'address' } });
    assert(toAddress.status === 400 && toAddress.body.field === 'url', `switching to address while a link is set must 400 on url, got ${toAddress.status}`);
    const both = await api('PATCH', `/admin/channels/${ok.body.id}`, { body: { type: 'address', url: null, value: 'جدة' } });
    assert(both.status === 200 && both.body.type === 'address', `switching with the link cleared must pass, got ${both.status} ${JSON.stringify(both.body)}`);
  } finally {
    await api('DELETE', `/admin/channels/${ok.body.id}`);
  }
});

test('doc 49 §4.3: a channel saved before the rules is still served, never refused on an unrelated edit, listed by the integrity report, and fixed by a save', async () => {
  const id = await withDb(async (conn) => {
    const [r] = await conn.query("INSERT INTO channels (type, label_ar, value, url, is_published, sort_order) VALUES ('phone', 'هاتف قديم', '0551234567', 'tel:+966551234567', 1, 90)");
    return String(r.insertId);
  });
  const draftId = await withDb(async (conn) => {
    const [r] = await conn.query("INSERT INTO channels (type, label_ar, value, url, is_published, sort_order) VALUES ('social', 'بلا رابط', '@x', NULL, 0, 91)");
    return String(r.insertId);
  });
  try {
    await api('DELETE', '/admin/cache');
    const pub = await homeChannel(id);
    assert(pub && pub.icon === 'phone' && pub.href === 'tel:0551234567', `a legacy row is served with a built href, got ${JSON.stringify(pub)}`);
    let report = (await api('GET', '/admin/media/integrity')).body;
    assert(report.coverage.channelsFailingUrlRules.includes(id), `the report must list the legacy row, got ${JSON.stringify(report.coverage.channelsFailingUrlRules)}`);

    const relabel = await api('PATCH', `/admin/channels/${id}`, { body: { labelAr: 'الهاتف' } });
    assert(relabel.status === 200, `a relabel must not run the link rules, got ${relabel.status} ${JSON.stringify(relabel.body)}`);
    const reorder = await api('POST', '/admin/channels/reorder', { body: [{ id, sortOrder: 92 }] });
    assert(reorder.status === 201 || reorder.status === 200, `reorder failed: ${reorder.status}`);

    const fix = await api('PATCH', `/admin/channels/${id}`, { body: { value: '+966 55 123 4567' } });
    assert(fix.status === 200 && fix.body.url === null, `a save of the value applies the rules and drops the stored link, got ${fix.status} ${JSON.stringify(fix.body)}`);
    report = (await api('GET', '/admin/media/integrity')).body;
    assert(!report.coverage.channelsFailingUrlRules.includes(id), 'a fixed row drops out of the report');

    const publish = await api('PATCH', `/admin/channels/${draftId}/publish`, { body: { isPublished: true } });
    assert(publish.status === 400 && publish.body.field === 'url', `publishing a social channel with no link must 400 on url, got ${publish.status} ${JSON.stringify(publish.body)}`);
  } finally {
    await api('DELETE', `/admin/channels/${id}`);
    await api('DELETE', `/admin/channels/${draftId}`);
  }
});

test('doc 49 §4.2: the migration-012 backfill guesses icons from anchored link hosts, then social labels, and never overwrites a chosen icon', async () => {
  const urlBackfill = await migrationStatement('012_channel_icons.sql', /UPDATE channels SET icon = CASE\s+WHEN LOWER\(url\)/);
  const labelBackfill = await migrationStatement('012_channel_icons.sql', /UPDATE channels SET icon = CASE\s+WHEN LOWER\(CONCAT_WS/);
  const rows = [
    // [type, label_ar, label_en, url, icon before, icon expected]
    ['social', 'صفحتنا', null, 'https://www.facebook.com/darafrica', null, 'facebook'],
    ['social', 'حسابنا', null, 'https://x.com/darafrica', null, 'x'],
    ['social', 'موقع', null, 'https://xx.com/a', null, null],
    ['social', 'موقع', null, 'https://box.com/x.com', null, null],
    ['social', 'قناة', null, 'https://t.me/darafrica', null, 'telegram'],
    ['social', 'موقع', null, 'https://notat.me/', null, null],
    ['social', 'مقاطع', null, 'https://youtu.be/abc', null, 'youtube'],
    ['social', 'فيسبوك', null, null, null, 'facebook'],
    ['social', 'X (تويتر)', 'X', null, null, 'x'],
    ['social', 'سناب شات', null, null, null, 'snapchat'],
    ['social', 'روابط', 'Links', null, null, null],
    ['social', 'يوتيوب', null, 'https://www.tiktok.com/@a', null, 'tiktok'],
    ['social', 'فيسبوك', null, null, 'instagram', 'instagram'],
    ['whatsapp', 'واتساب', null, 'https://wa.me/966551234567', null, 'whatsapp'],
    ['phone', 'فيسبوك', null, null, null, null],
  ];
  const ids = [];
  try {
    await withDb(async (conn) => {
      for (const [type, labelAr, labelEn, url, icon] of rows) {
        const [r] = await conn.query('INSERT INTO channels (type, label_ar, label_en, value, url, icon, is_published, sort_order) VALUES (?, ?, ?, NULL, ?, ?, 0, 99)', [type, labelAr, labelEn, url, icon]);
        ids.push(String(r.insertId));
      }
      // Re-run on every row: rows outside this case already have an icon
      // or no match, and the statements only touch `icon IS NULL`.
      await conn.query(urlBackfill);
      await conn.query(labelBackfill);
      const [after] = await conn.query('SELECT id, icon FROM channels WHERE id IN (?)', [ids]);
      const byId = new Map(after.map((r) => [String(r.id), r.icon]));
      rows.forEach(([type, labelAr, , url, , expected], i) => {
        assert(byId.get(ids[i]) === expected, `${type} "${labelAr}" ${url ?? '(no link)'}: expected ${expected}, got ${byId.get(ids[i])}`);
      });
    });
  } finally {
    await withDb((conn) => conn.query('DELETE FROM channels WHERE id IN (?)', [ids]));
  }
});

// ---------------------------------------------------------------------------
// Doc 49 — user creation, admin-set password, forced change (PR D)

/** Every password these cases type — the audit case checks none of them reached audit_log. */
const doc49Secrets = [];
/** audit_log id before the first account case — by id, not created_at, so DB and Node time zones never matter. */
let doc49AuditFloor = null;
async function markDoc49AuditFloor() {
  doc49AuditFloor ??= await withDb(async (conn) => Number((await conn.query('SELECT COALESCE(MAX(id), 0) AS id FROM audit_log'))[0][0].id));
}

function strongPassword() {
  const pw = `Kx7!${randomBytes(6).toString('hex')}#Qw`;
  doc49Secrets.push(pw);
  return pw;
}

/**
 * The login route's own 5/min per-IP throttle is shared by the whole suite
 * (see editorSession's comment); these cases add four sign-ins, so a 429
 * waits out Retry-After once instead of failing the case.
 */
async function loginRetry(email, password) {
  try {
    return await loginAs(email, password);
  } catch (err) {
    if (!String(err).includes('429')) throw err;
    await new Promise((r) => setTimeout(r, 61_000));
    return loginAs(email, password);
  }
}

/**
 * Mail enabled against a closed local port: delivery fails without ever
 * becoming terminal (I-6's comment), so the row keeps its rendered
 * `payload` for the case to read — the email that would have gone out,
 * links included — and nothing leaves the machine.
 */
async function withMailCapture(fn) {
  const before = (await api('GET', '/admin/mail/settings')).body;
  const set = await api('PUT', '/admin/mail/settings', { body: { isEnabled: true, driver: 'smtp', host: '127.0.0.1', port: 1, encryption: 'none', fromEmail: 'noreply@example.com' } });
  assert(set.status === 200, `mail settings update failed: ${set.status} ${JSON.stringify(set.body)}`);
  try {
    return await fn();
  } finally {
    await api('PUT', '/admin/mail/settings', {
      body: { isEnabled: before.isEnabled, driver: before.driver, host: before.host, port: before.port, encryption: before.encryption, fromEmail: before.fromEmail },
    });
  }
}

/** The newest mail_log row for (template, recipient), waiting briefly for the fire-and-forget send. */
async function mailRow(templateKey, toEmail, newerThanId = 0) {
  for (let i = 0; i < 20; i++) {
    const row = await withDb(async (conn) => {
      const [rows] = await conn.query('SELECT id, status, payload FROM mail_log WHERE template_key = ? AND to_email = ? AND id > ? ORDER BY id DESC LIMIT 1', [templateKey, toEmail, newerThanId]);
      return rows[0];
    });
    if (row) return { ...row, payload: typeof row.payload === 'string' ? JSON.parse(row.payload) : row.payload };
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`no ${templateKey} mail_log row for ${toEmail}`);
}

const inviteToken = (payload) => payload?.text?.match(/\/admin\/accept\/([A-Za-z0-9_-]+)/)?.[1];

test('doc 49 §5.4: invite mode — POST /admin/users sends user_invite; resend kills the old link; the new one takes a policy-checked password; the user signs in', async () => {
  await markDoc49AuditFloor();
  const email = `smoke-invite-${Date.now()}@example.com`;
  const withPassword = await api('POST', '/admin/users', { body: { mode: 'invite', name: 'Doc Invitee', email, role: 'editor', password: strongPassword() } });
  assert(withPassword.status === 400, `invite mode must refuse a password, got ${withPassword.status}`);

  await withMailCapture(async () => {
    const created = await api('POST', '/admin/users', { body: { mode: 'invite', name: 'Doc Invitee', email, role: 'editor' } });
    assert(created.status === 201 && created.body.email === email && created.body.mustChangePassword === false, `invite create failed: ${created.status} ${JSON.stringify(created.body)}`);
    const id = created.body.id;
    try {
      const first = await mailRow('user_invite', email);
      assert(first.status === 'queued' || first.status === 'failed', `the invite must be queued for delivery, got ${first.status}`);
      const oldToken = inviteToken(first.payload);
      assert(oldToken, `the invite email must carry an accept link, got ${first.payload?.text}`);
      assert(first.payload.text.includes(`${process.env.PUBLIC_BASE_URL ?? ''}/admin/accept/`), 'the link must be built on PUBLIC_BASE_URL');

      const listed = (await api('GET', '/admin/users')).body.find((u) => u.id === id);
      assert(listed?.invitePending === true && !('passwordHash' in listed), `the list must flag a pending invite without the hash, got ${JSON.stringify(listed)}`);

      const resend = await api('POST', `/admin/users/${id}/resend-invite`);
      assert(resend.status === 200, `resend failed: ${resend.status} ${JSON.stringify(resend.body)}`);
      const second = await mailRow('user_invite', email, first.id);
      const newToken = inviteToken(second.payload);
      assert(newToken && newToken !== oldToken, 'resend must mail a new link');

      const stale = await api('POST', `/admin/auth/accept/${oldToken}`, { body: { password: strongPassword() }, session: { cookie: '', csrfToken: '' } });
      assert(stale.status === 400, `the old link must be dead after a resend, got ${stale.status}`);

      const repeated = await api('POST', `/admin/auth/accept/${newToken}`, { body: { password: 'aaaaaaaaaaaa' }, session: { cookie: '', csrfToken: '' } });
      assert(repeated.status === 400 && repeated.body.code === 'WEAK_PASSWORD' && repeated.body.rule === 'repeated_char', `a repeated-character password must 400 WEAK_PASSWORD/repeated_char, got ${repeated.status} ${JSON.stringify(repeated.body)}`);
      const identity = await api('POST', `/admin/auth/accept/${newToken}`, { body: { password: `${email.split('@')[0]}-X9!` }, session: { cookie: '', csrfToken: '' } });
      assert(identity.status === 400 && identity.body.rule === 'contains_identity', `a password holding the email must 400 contains_identity, got ${JSON.stringify(identity.body)}`);
      const short = await api('POST', `/admin/auth/accept/${newToken}`, { body: { password: 'Short1!' }, session: { cookie: '', csrfToken: '' } });
      assert(short.status === 400 && short.body.code === 'VALIDATION_FAILED', `under 10 characters must 400 VALIDATION_FAILED, got ${short.status}`);

      const password = strongPassword();
      const accepted = await api('POST', `/admin/auth/accept/${newToken}`, { body: { password }, session: { cookie: '', csrfToken: '' } });
      assert(accepted.status === 200 || accepted.status === 201, `a refused password must leave the link usable, got ${accepted.status} ${JSON.stringify(accepted.body)}`);

      const again = await api('POST', `/admin/users/${id}/resend-invite`);
      assert(again.status === 409 && again.body.code === 'ALREADY_ACTIVE', `resend after acceptance must 409 ALREADY_ACTIVE, got ${again.status}`);

      const session = await loginRetry(email, password);
      const me = await api('GET', '/admin/me', { session });
      assert(me.status === 200 && me.body.email === email && me.body.mustChangePassword === false, `the invitee must sign in, got ${me.status} ${JSON.stringify(me.body)}`);
    } finally {
      await api('DELETE', `/admin/users/${id}`);
    }
  });
});

test('doc 49 §5.4: password mode — a working account, user_created mail without the password, and every route but me/logout/change-password is 403 until the password is changed', async () => {
  const email = `smoke-created-${Date.now()}@example.com`;
  const password = strongPassword();
  await withMailCapture(async () => {
    const created = await api('POST', '/admin/users', { body: { mode: 'password', name: 'Doc Created', email: email.toUpperCase(), role: 'editor', password, notify: true } });
    assert(created.status === 201, `create failed: ${created.status} ${JSON.stringify(created.body)}`);
    assert(created.body.email === email && created.body.isLocked === false && created.body.mustChangePassword === true, `stored lowercase, unlocked, must change by default — got ${JSON.stringify(created.body)}`);
    const id = created.body.id;
    try {
      const mail = await mailRow('user_created', email);
      assert(mail.status === 'queued' || mail.status === 'failed', `user_created must be queued, got ${mail.status}`);
      const { subject, text, html } = mail.payload ?? {};
      assert(text?.includes('/admin/login') && html?.includes('/admin/login'), `the email must link to the sign-in page, got ${text}`);
      assert(text.includes('Doc Created') && subject, 'the email is rendered with the name');
      assert(html.includes('<div dir="rtl" lang="ar">') && html.includes('<div dir="ltr" lang="en">'), `the Arabic half must be RTL and the English half LTR, got ${html}`);
      assert(!JSON.stringify(mail.payload).includes(password), 'the email must never contain the password');

      const session = await loginRetry(email, password);
      const me = await api('GET', '/admin/me', { session });
      assert(me.status === 200 && me.body.mustChangePassword === true && me.body.csrfToken, `me must answer, with the flag and a CSRF token, got ${me.status} ${JSON.stringify(me.body)}`);
      const blocked = await api('GET', '/admin/news', { session });
      assert(blocked.status === 403 && blocked.body.code === 'PASSWORD_CHANGE_REQUIRED', `other routes must 403 PASSWORD_CHANGE_REQUIRED, got ${blocked.status} ${JSON.stringify(blocked.body)}`);
      assert((await api('GET', '/admin/auth/sessions', { session })).status === 200, 'the session list stays reachable');

      const weak = await api('PATCH', '/admin/auth/password', { session, body: { currentPassword: password, newPassword: 'Password-2026' } });
      assert(weak.status === 400 && weak.body.code === 'WEAK_PASSWORD' && weak.body.rule === 'common' && weak.body.field === 'newPassword', `a common password must 400 WEAK_PASSWORD/common on newPassword, got ${weak.status} ${JSON.stringify(weak.body)}`);
      const changed = await api('PATCH', '/admin/auth/password', { session, body: { currentPassword: password, newPassword: strongPassword() } });
      assert(changed.status === 200, `change-password failed: ${changed.status} ${JSON.stringify(changed.body)}`);
      const open = await api('GET', '/admin/news', { session });
      assert(open.status === 200, `after the change the same session must reach other routes, got ${open.status}`);
      assert((await api('GET', '/admin/me', { session })).body.mustChangePassword === false, 'the flag is cleared');
    } finally {
      await api('DELETE', `/admin/users/${id}`);
    }
  });
});

test("doc 49 §5.3: an admin sets another user's password — policy-checked, signs them out, kills open links; never their own", async () => {
  const email = `smoke-set-${Date.now()}@example.com`;
  const first = strongPassword();
  const created = await api('POST', '/admin/users', { body: { mode: 'password', name: 'Doc Target', email, role: 'editor', password: first, mustChangePassword: false } });
  assert(created.status === 201 && created.body.mustChangePassword === false, `create failed: ${created.status} ${JSON.stringify(created.body)}`);
  const id = created.body.id;
  try {
    const session = await loginRetry(email, first);
    assert((await api('GET', '/admin/news', { session })).status === 200, 'mustChangePassword:false gives a working account at once');

    const rawReset = randomBytes(32).toString('base64url');
    await withDb((conn) => conn.query("INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (?, 'reset', ?, NOW() + INTERVAL 1 HOUR)", [id, hashToken(rawReset)]));

    const weak = await api('POST', `/admin/users/${id}/password`, { body: { password: 'qwerty-qwerty-123' } });
    assert(weak.status === 400 && weak.body.code === 'WEAK_PASSWORD' && weak.body.rule === 'common', `a weak password must 400 WEAK_PASSWORD with its rule, got ${weak.status} ${JSON.stringify(weak.body)}`);
    const me = (await api('GET', '/admin/me')).body;
    const own = await api('POST', `/admin/users/${me.id}/password`, { body: { password: strongPassword() } });
    assert(own.status === 403, `setting your own password here must 403, got ${own.status}`);

    const next = strongPassword();
    const set = await api('POST', `/admin/users/${id}/password`, { body: { password: next } });
    assert(set.status === 200 && set.body.revokedSessions >= 1 && set.body.mustChangePassword === true, `set failed: ${set.status} ${JSON.stringify(set.body)}`);
    assert((await api('GET', '/admin/me', { session })).status === 401, 'their old session must be signed out');
    const reset = await api('POST', `/admin/auth/reset/${rawReset}`, { body: { password: strongPassword() }, session: { cookie: '', csrfToken: '' } });
    assert(reset.status === 400, `an open reset link must be dead after an admin set, got ${reset.status}`);

    const fresh = await loginRetry(email, next);
    assert((await api('GET', '/admin/me', { session: fresh })).body.mustChangePassword === true, 'the new password must be changed at first sign-in (default)');
  } finally {
    await api('DELETE', `/admin/users/${id}`);
  }
});

test('doc 49 §5.3: account guards — duplicate email (any case) is 409 EMAIL_TAKEN on both routes, an editor cannot create accounts, the last usable admin cannot lock themselves', async () => {
  const email = `smoke-dup-${Date.now()}@example.com`;
  const created = await api('POST', '/admin/users', { body: { mode: 'password', name: 'Doc Dup', email, role: 'editor', password: strongPassword() } });
  assert(created.status === 201, `create failed: ${created.status}`);
  try {
    const dup = await api('POST', '/admin/users', { body: { mode: 'password', name: 'Doc Dup 2', email: email.toUpperCase(), role: 'editor', password: strongPassword() } });
    assert(dup.status === 409 && dup.body.code === 'EMAIL_TAKEN' && dup.body.field === 'email', `a duplicate (other case) must 409 EMAIL_TAKEN, got ${dup.status} ${JSON.stringify(dup.body)}`);
    const legacy = await api('POST', '/admin/auth/invite', { body: { email: email.replace('smoke', 'SMOKE'), name: 'Doc Dup 3', role: 'editor' } });
    assert(legacy.status === 409 && legacy.body.code === 'EMAIL_TAKEN', `the legacy invite route must answer the same, got ${legacy.status} ${JSON.stringify(legacy.body)}`);
  } finally {
    await api('DELETE', `/admin/users/${created.body.id}`);
  }

  const editor = await editorSession().catch(() => null);
  if (editor) {
    const res = await api('POST', '/admin/users', { session: editor, body: { mode: 'invite', name: 'x', email: `smoke-ed-${Date.now()}@example.com`, role: 'editor' } });
    assert(res.status === 403, `an editor must not create accounts, got ${res.status}`);
  }

  // An admin can't change their own role (403), so "demote the last admin"
  // never reaches LAST_ADMIN through the API; locking yourself while you're
  // the only usable admin is the reachable form of the same guard.
  const me = (await api('GET', '/admin/me')).body;
  const others = await withDb(async (conn) => (await conn.query("SELECT id FROM users WHERE role = 'admin' AND is_locked = 0 AND id <> ?", [me.id]))[0].map((r) => r.id));
  try {
    if (others.length) await withDb((conn) => conn.query('UPDATE users SET is_locked = 1 WHERE id IN (?)', [others]));
    const lockSelf = await api('PATCH', `/admin/users/${me.id}`, { body: { isLocked: true } });
    assert(lockSelf.status === 409 && lockSelf.body.code === 'LAST_ADMIN', `locking the last usable admin must 409 LAST_ADMIN, got ${lockSelf.status} ${JSON.stringify(lockSelf.body)}`);
    const demote = await api('PATCH', `/admin/users/${me.id}`, { body: { role: 'editor' } });
    assert(demote.status === 403, `changing your own role must 403, got ${demote.status}`);
  } finally {
    if (others.length) await withDb((conn) => conn.query('UPDATE users SET is_locked = 0 WHERE id IN (?)', [others]));
  }
});

test('doc 49 §5.3: no password, hash or token reaches audit_log from the account routes', async () => {
  const rows = await withDb(async (conn) => (await conn.query("SELECT id, entity_label AS label, diff FROM audit_log WHERE entity_type = 'users' AND id > ?", [doc49AuditFloor ?? 0]))[0]);
  assert(rows.some((r) => r.label === 'Created (password)') && rows.some((r) => r.label === 'Password set by admin') && rows.some((r) => r.label === 'Invite resent'), `the account cases above must have been audited, got labels ${rows.map((r) => r.label)}`);
  const forbiddenKeys = new Set(['password', 'passwordhash', 'newpassword', 'currentpassword', 'token', 'tokenhash']);
  const walk = (value, where) => {
    if (value && typeof value === 'object') {
      for (const [k, v] of Object.entries(value)) {
        assert(!forbiddenKeys.has(k.toLowerCase()), `audit_log ${where} has a "${k}" key`);
        walk(v, where);
      }
    } else if (typeof value === 'string') {
      assert(!value.includes('$argon2'), `audit_log ${where} holds a hash`);
      for (const secret of doc49Secrets) assert(!value.includes(secret), `audit_log ${where} holds a password`);
    }
  };
  for (const r of rows) walk(typeof r.diff === 'string' ? JSON.parse(r.diff) : r.diff, `row ${r.id}`);
});

// ---------------------------------------------------------------------------
// Doc 51 — General Assembly hub + document pages (PR E, migration 014)

const DOC51_PAGE_ORDER = ['plans', 'strategic-plans', 'financial-reports', 'reports', 'policies', 'regulations', 'committees', 'governance'];

test('doc 51 §1.3: GET /governance/bodies/:slug — intro rendered and sanitised, cover, counts, first 8 members, latest 3 meetings', async () => {
  await withGovernanceBody(async (gb) => {
    const bare = await uploadTinyPng();
    const noAlt = await api('PATCH', `/admin/bodies/${gb.id}`, { body: { coverAssetId: bare.id } });
    assert(noAlt.status === 409 && noAlt.body.code === 'ALT_TEXT_REQUIRED', `a cover without alt text must be refused, got ${noAlt.status} ${JSON.stringify(noAlt.body)}`);

    const cover = await uploadAltImage();
    const patched = await api('PATCH', `/admin/bodies/${gb.id}`, {
      body: { coverAssetId: cover.id, introAr: '## عن الجمعية\n\nنص **مهم** <script>alert(1)</script>', introEn: '   ' },
    });
    assert(patched.status === 200 && patched.body.introEn === null, `intro save failed, or a blank intro was not stored as null: ${patched.status} ${JSON.stringify(patched.body)}`);

    for (let i = 1; i <= 9; i++) {
      const m = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: `عضو ${i}`, roleAr: 'عضو', sortOrder: i, isPublished: true } });
      assert(m.status === 201, `member ${i} create failed: ${m.status}`);
    }
    const hidden = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'مسودة', roleAr: 'عضو', sortOrder: 0, isPublished: false } });
    assert(hidden.status === 201, `draft member create failed: ${hidden.status}`);
    // Meetings RESTRICT their body's delete (fk_meetings_body), so they are
    // removed here, before withGovernanceBody deletes the body.
    const meetingIds = [];
    try {
      for (const [no, heldOn, isPublished] of [[1, '2021-01-10', true], [2, '2022-01-10', true], [3, '2023-01-10', true], [4, '2024-01-10', true], [5, '2025-01-10', false]]) {
        const mt = await api('POST', '/admin/meetings', { body: { bodyId: gb.id, meetingNo: no, titleAr: `اجتماع ${no}`, heldOn, isPublished } });
        assert(mt.status === 201, `meeting ${no} create failed: ${mt.status} ${JSON.stringify(mt.body)}`);
        meetingIds.push(mt.body.id);
      }
      await checkHub(gb, cover);
    } finally {
      for (const id of meetingIds) await api('DELETE', `/admin/meetings/${id}`);
    }
  });
});

/** The hub assertions for the case above, run while its meetings exist. */
async function checkHub(gb, cover) {
  const res = await fetch(`${BASE}/governance/bodies/${gb.slug}?lang=ar`);
  assert(res.status === 200, `hub failed: ${res.status}`);
  assert(res.headers.get('cache-control')?.includes('public'), `the hub is a cached public route, got ${res.headers.get('cache-control')}`);
  const hub = await res.json();
  assert(hub.body.slug === gb.slug && hub.body.name === 'هيئة اختبار', `the hub names its body, got ${JSON.stringify(hub.body)}`);
  assert(hub.body.intro.includes('<strong>مهم</strong>') && !hub.body.intro.includes('<script'), `the intro must be rendered and sanitised, got ${hub.body.intro}`);
  assert(hub.body.coverAsset?.publicId === cover.publicId && !('storageKey' in hub.body.coverAsset), `the cover goes through toPublicAsset, got ${JSON.stringify(hub.body.coverAsset)}`);
  assert(hub.counts.members === 9 && hub.counts.meetings === 4, `counts are published rows only, got ${JSON.stringify(hub.counts)}`);
  assert(hub.members.length === 8 && hub.members.map((m) => m.name).join() === [1, 2, 3, 4, 5, 6, 7, 8].map((i) => `عضو ${i}`).join(), `the first 8 published members by sortOrder, got ${hub.members.map((m) => m.name)}`);
  assert(hub.meetings.map((m) => m.heldOn).join() === '2024-01-10,2023-01-10,2022-01-10', `the latest 3 published meetings, got ${hub.meetings.map((m) => m.heldOn)}`);

  const en = await fetch(`${BASE}/governance/bodies/${gb.slug}?lang=en`).then((r) => r.json());
  assert(en.body.intro === hub.body.intro, 'an empty English intro falls back to the Arabic one');

  // An edit purges the cached hub.
  await api('PATCH', `/admin/bodies/${gb.id}`, { body: { introAr: 'نص جديد' } });
  const edited = await fetch(`${BASE}/governance/bodies/${gb.slug}?lang=ar`).then((r) => r.json());
  assert(edited.body.intro.includes('نص جديد'), `an edit must purge the cached hub, got ${edited.body.intro}`);
}

test('doc 51 §1.3: GET /governance/bodies/:slug 404s for an unpublished body, an unknown slug and a malformed slug', async () => {
  await withGovernanceBody(
    async (gb) => {
      const res = await fetch(`${BASE}/governance/bodies/${gb.slug}`);
      assert(res.status === 404, `an unpublished body must 404, got ${res.status}`);
    },
    { isPublished: false },
  );
  assert((await fetch(`${BASE}/governance/bodies/no-such-body-${Date.now()}`)).status === 404, 'an unknown slug must 404');
  for (const bad of ['BAD_slug!', 'a--b', '-a', 'a'.repeat(192), "x'or'1"]) {
    const res = await fetch(`${BASE}/governance/bodies/${encodeURIComponent(bad)}`);
    assert(res.status === 404, `a malformed slug (${bad.slice(0, 20)}) must 404, got ${res.status}`);
    assert((await res.json()).code === 'NOT_FOUND', 'a malformed slug is a problem-details 404');
  }
  const assembly = await fetch(`${BASE}/governance/bodies/assembly`);
  assert(assembly.status === 200, `the seeded assembly hub must be served, got ${assembly.status}`);
});

test('doc 51 §1.1/§1.3: the eight docs pages — /governance/categories in page order with published counts matching /home; each new page is served; policies renamed', async () => {
  const cats = await fetch(`${BASE}/governance/categories?lang=ar`).then((r) => r.json());
  assert(Array.isArray(cats), `categories must be an array, got ${JSON.stringify(cats)}`);
  const ours = cats.filter((c) => DOC51_PAGE_ORDER.includes(c.slug));
  assert(ours.map((c) => c.slug).join() === DOC51_PAGE_ORDER.join(), `page order, got ${ours.map((c) => c.slug)}`);
  assert(ours.every((c) => Object.keys(c).sort().join() === 'count,layout,name,slug'), `each entry is {slug,name,layout,count}, got ${JSON.stringify(ours[0])}`);
  const layout = Object.fromEntries(ours.map((c) => [c.slug, c.layout]));
  assert(layout['strategic-plans'] === 'by_year' && layout['financial-reports'] === 'by_year' && layout.regulations === 'by_order' && layout.committees === 'by_order', `new layouts (D3: strategic plan by year), got ${JSON.stringify(layout)}`);
  assert(ours.find((c) => c.slug === 'policies').name === 'السياسات' && ours.find((c) => c.slug === 'plans').name === 'الخطة التشغيلية', 'policies and plans are renamed');
  const policiesEn = (await fetch(`${BASE}/governance/categories?lang=en`).then((r) => r.json())).find((c) => c.slug === 'policies');
  assert(policiesEn.name === 'Policies', `policies in English, got ${policiesEn.name}`);

  const home = await fetch(`${BASE}/home`).then((r) => r.json());
  for (const c of ours) {
    assert(home.governance.documents.byCategory[c.slug] === c.count, `${c.slug}: /governance/categories says ${c.count}, /home says ${home.governance.documents.byCategory[c.slug]}`);
  }

  for (const slug of ['financial-reports', 'strategic-plans', 'regulations', 'committees']) {
    const res = await fetch(`${BASE}/governance/documents/${slug}`);
    assert(res.status === 200, `GET /governance/documents/${slug} failed: ${res.status}`);
    const page = await res.json();
    assert(page.category.slug === slug && page.category.layout === layout[slug], `${slug} is served with its layout, got ${JSON.stringify(page.category)}`);
  }

  // A published document counts at once (purged); a draft never does.
  const committeesId = (await api('GET', '/admin/doc-categories?limit=100')).body.data.find((c) => c.slug === 'committees').id;
  const before = ours.find((c) => c.slug === 'committees').count;
  const live = await api('POST', '/admin/documents', { body: { categoryId: committeesId, titleAr: uniqueTitle('لجنة'), isPublished: true } });
  const draft = await api('POST', '/admin/documents', { body: { categoryId: committeesId, titleAr: uniqueTitle('مسودة'), isPublished: false } });
  try {
    assert(live.status === 201 && draft.status === 201, `document create failed: ${live.status} ${draft.status}`);
    const after = (await fetch(`${BASE}/governance/categories`).then((r) => r.json())).find((c) => c.slug === 'committees').count;
    assert(after === before + 1, `a new published document must count (and the draft must not), ${before} → ${after}`);
  } finally {
    await api('DELETE', `/admin/documents/${live.body.id}`);
    await api('DELETE', `/admin/documents/${draft.body.id}`);
  }
});

test('doc 51 §1.4: GET /admin/overview lists documentsByCategory for every category, drafts included', async () => {
  const cats = (await api('GET', '/admin/doc-categories?limit=100')).body.data;
  const regulations = cats.find((c) => c.slug === 'regulations');
  const before = (await api('GET', '/admin/overview')).body.documentsByCategory;
  for (const slug of DOC51_PAGE_ORDER) assert(typeof before[slug] === 'number', `documentsByCategory must list ${slug}, got ${JSON.stringify(before)}`);
  const draft = await api('POST', '/admin/documents', { body: { categoryId: regulations.id, titleAr: uniqueTitle('لائحة'), isPublished: false } });
  try {
    assert(draft.status === 201, `document create failed: ${draft.status}`);
    const after = (await api('GET', '/admin/overview')).body.documentsByCategory;
    assert(after.regulations === before.regulations + 1, `a draft counts on the admin screen, ${before.regulations} → ${after.regulations}`);
  } finally {
    await api('DELETE', `/admin/documents/${draft.body.id}`);
  }
});

// ---------------------------------------------------------------------------
// Doc 51 — a profile for every member (PR F)

test('doc 51 §2: a member with no brief or body still has a profile page — 200 and hasProfile: true on the card and the detail', async () => {
  await withGovernanceBody(async (gb) => {
    const bare = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'عضو بلا نبذة', roleAr: 'عضو', isPublished: true } });
    assert(bare.status === 201, `create failed: ${bare.status} ${JSON.stringify(bare.body)}`);
    const card = (await fetch(`${BASE}/governance/bodies/${gb.slug}/members`).then((r) => r.json())).members.find((m) => m.id === bare.body.id);
    assert(card?.hasProfile === true, `the card says hasProfile: true, got ${JSON.stringify(card)}`);
    const res = await fetch(`${BASE}/governance/members/${bare.body.id}?lang=ar`);
    assert(res.status === 200, `a member with no brief or body must still get a profile page, got ${res.status}`);
    const detail = await res.json();
    assert(detail.hasProfile === true && detail.body === null && detail.brief === null && detail.name === 'عضو بلا نبذة', `the detail serves the card fields with an empty body, got ${JSON.stringify(detail)}`);
  });
});

test('doc 51 §2: GET /governance/member-ids lists published members of published bodies only, as {id, bodySlug, updatedAt}', async () => {
  await withGovernanceBody(async (gb) => {
    const live = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'منشور', roleAr: 'عضو', isPublished: true } });
    const draft = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'مسودة', roleAr: 'عضو', isPublished: false } });
    assert(live.status === 201 && draft.status === 201, `create failed: ${live.status} ${draft.status}`);
    const res = await fetch(`${BASE}/governance/member-ids`);
    assert(res.status === 200 && res.headers.get('cache-control')?.includes('public'), `member-ids failed or is not a cached public route: ${res.status} ${res.headers.get('cache-control')}`);
    const ids = await res.json();
    assert(Array.isArray(ids), 'member-ids must be an array');
    const entry = ids.find((e) => e.id === live.body.id);
    assert(entry && entry.bodySlug === gb.slug && !Number.isNaN(Date.parse(entry.updatedAt)) && Object.keys(entry).sort().join() === 'bodySlug,id,updatedAt', `a published member is listed as {id, bodySlug, updatedAt}, got ${JSON.stringify(entry)}`);
    assert(!ids.some((e) => e.id === draft.body.id), 'an unpublished member must not be listed');
  });
  await withGovernanceBody(
    async (gb) => {
      const member = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'عضو', roleAr: 'عضو', isPublished: true } });
      assert(member.status === 201, `create failed: ${member.status}`);
      const ids = await fetch(`${BASE}/governance/member-ids`).then((r) => r.json());
      assert(!ids.some((e) => e.id === member.body.id), 'a published member of an unpublished body must not be listed');
    },
    { isPublished: false },
  );
});

test('doc 51 §2: the integrity report lists published members with no brief in either language', async () => {
  await withGovernanceBody(async (gb) => {
    const bare = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'بلا نبذة', roleAr: 'عضو', isPublished: true } });
    const briefEn = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'نبذة إنجليزية', roleAr: 'عضو', briefEn: 'A short bio', isPublished: true } });
    const draft = await api('POST', '/admin/members', { body: { bodyId: gb.id, nameAr: 'مسودة', roleAr: 'عضو', isPublished: false } });
    assert(bare.status === 201 && briefEn.status === 201 && draft.status === 201, 'member create failed');
    const report = await api('GET', '/admin/media/integrity');
    assert(report.status === 200, `integrity report failed: ${report.status}`);
    const list = report.body.coverage.membersWithoutBrief;
    assert(Array.isArray(list), `coverage must carry membersWithoutBrief, got ${JSON.stringify(report.body.coverage)}`);
    assert(list.includes(bare.body.id), 'a published member with no brief must be listed');
    assert(!list.includes(briefEn.body.id), 'a brief in either language is enough');
    assert(!list.includes(draft.body.id), 'a draft is not listed');
  });
});

// ---------------------------------------------------------------------------
// Doc 51 — partner pages + placement dashboard (PR G, migration 015)

/** Creates partners for one case and deletes them afterwards, whatever happens. */
async function withPartners(fn) {
  const created = [];
  const make = async (overrides = {}) => {
    const res = await api('POST', '/admin/partners', { body: { nameAr: 'شريك اختبار', isPublished: true, ...overrides } });
    if (res.status === 201) created.push(res.body.id);
    return res;
  };
  try {
    return await fn(make);
  } finally {
    for (const id of created) await api('DELETE', `/admin/partners/${id}`);
  }
}

const uniqueName = (label) => `${label} ${Date.now()} ${Math.floor(Math.random() * 1e6)}`;
const partnersList = () => fetch(`${BASE}/partners?limit=48`).then((r) => r.json());
const homePartners = () => fetch(`${BASE}/home`).then((r) => r.json());

test('doc 51 §3.1: the placement matrix — published × show_on_home × show_on_page across /home, /partners and /partners/:slug', async () => {
  await withPartners(async (make) => {
    const logo = await uploadLogoImage();
    const states = [
      { key: 'both', isPublished: true, showOnHome: true, showOnPage: true, home: true, page: true, detail: 200 },
      { key: 'home', isPublished: true, showOnHome: true, showOnPage: false, home: true, page: false, detail: 200 },
      { key: 'page', isPublished: true, showOnHome: false, showOnPage: true, home: false, page: true, detail: 200 },
      { key: 'none', isPublished: true, showOnHome: false, showOnPage: false, home: false, page: false, detail: 200 },
      { key: 'draft', isPublished: false, showOnHome: true, showOnPage: true, home: false, page: false, detail: 404 },
    ];
    for (const s of states) {
      const res = await make({ nameEn: uniqueName(`Matrix ${s.key}`), logoAssetId: logo.id, isPublished: s.isPublished, showOnHome: s.showOnHome, showOnPage: s.showOnPage, homeSortOrder: -100 });
      assert(res.status === 201, `create ${s.key} failed: ${res.status} ${JSON.stringify(res.body)}`);
      s.partner = res.body;
    }
    const home = await homePartners();
    const page = await partnersList();
    for (const s of states) {
      const onHome = home.partners.some((p) => p.id === s.partner.id);
      const onPage = page.data.some((p) => p.id === s.partner.id);
      assert(onHome === s.home, `${s.key}: on /home should be ${s.home}, got ${onHome}`);
      assert(onPage === s.page, `${s.key}: on /partners should be ${s.page}, got ${onPage}`);
      const detail = await fetch(`${BASE}/partners/${s.partner.slug}`);
      assert(detail.status === s.detail, `${s.key}: /partners/${s.partner.slug} should be ${s.detail}, got ${detail.status}`);
    }
    const card = home.partners.find((p) => p.id === states[0].partner.id);
    assert(card.slug === states[0].partner.slug && card.hasBody === false && typeof card.sortOrder === 'number', `the card carries slug, hasBody and (deprecated) sortOrder, got ${JSON.stringify(card)}`);
    for (const hidden of ['showOnHome', 'showOnPage', 'homeSortOrder', 'isPublished']) {
      assert(!(hidden in card) && !(hidden in page.data[0]), `${hidden} must never reach the wire`);
    }
    assert(home.partnersMeta?.total === page.total && ['logos', 'cards', 'spotlight'].includes(home.partnersMeta.style), `partnersMeta {total = the partners page count, style}, got ${JSON.stringify(home.partnersMeta)} vs ${page.total}`);
  });
});

test('doc 51 §3.3: partner slugs — generated from the English name, -2 on a collision, partner-<id> for an Arabic-only name; renames are checked', async () => {
  await withPartners(async (make) => {
    const name = uniqueName('Smoke Partner');
    const first = await make({ nameEn: name, isPublished: false });
    const second = await make({ nameEn: name, isPublished: false });
    assert(first.status === 201 && second.status === 201, `create failed: ${first.status} ${second.status}`);
    assert(/^smoke-partner-\d+-\d+$/.test(first.body.slug) && second.body.slug === `${first.body.slug}-2`, `slugs ${first.body.slug} / ${second.body.slug}`);
    const arabic = await make({ nameAr: 'شريك 3 بلا اسم إنجليزي', isPublished: false });
    assert(arabic.status === 201 && arabic.body.slug === `partner-${arabic.body.id}`, `an Arabic-only name gets partner-<id>, got ${arabic.body.slug}`);
    const reserved = await make({ nameEn: 'Slugs', isPublished: false });
    assert(reserved.body.slug !== 'slugs', `"slugs" is reserved, got ${reserved.body.slug}`);

    const taken = await api('PATCH', `/admin/partners/${second.body.id}`, { body: { slug: first.body.slug } });
    assert(taken.status === 409 && taken.body.code === 'SLUG_TAKEN', `renaming to a taken slug must be 409 SLUG_TAKEN, got ${taken.status} ${JSON.stringify(taken.body)}`);
    for (const bad of ['slugs', 'Bad Slug', 'a--b', '-a', 'a'.repeat(192)]) {
      const res = await api('PATCH', `/admin/partners/${second.body.id}`, { body: { slug: bad } });
      assert(res.status === 400 && res.body.code === 'VALIDATION_FAILED', `slug "${bad.slice(0, 20)}" must be 400, got ${res.status}`);
    }
    const renamed = await api('PATCH', `/admin/partners/${second.body.id}`, { body: { slug: `${first.body.slug}-renamed` } });
    assert(renamed.status === 200 && renamed.body.slug === `${first.body.slug}-renamed`, `a free slug is accepted, got ${renamed.status}`);
    // AFRICA-FIX 1.2a: the admin form sends the slug as typed; surrounding spaces are trimmed, not refused.
    const spaced = await api('PATCH', `/admin/partners/${second.body.id}`, { body: { slug: `  ${first.body.slug}-spaced ` } });
    assert(spaced.status === 200 && spaced.body.slug === `${first.body.slug}-spaced`, `a slug with surrounding spaces is trimmed, got ${spaced.status} ${spaced.body.slug}`);
    // AFRICA-FIX 1.2b: the admin partners and members screens load the whole set with limit=200.
    for (const collection of ['partners', 'members']) {
      const page = await api('GET', `/admin/${collection}?limit=200`);
      assert(page.status === 200 && page.body.limit === 200, `/admin/${collection}?limit=200 must honour 200, got ${page.status} limit=${page.body.limit}`);
    }
    const other = await api('GET', '/admin/stats?limit=200');
    assert(other.status === 200 && other.body.limit === 100, `other collections keep the 100 cap, got limit=${other.body.limit}`);
  });
});

test('doc 51 §3.2: partner url is http(s) only — javascript:, a bare host and ftp: are 400, an empty field is stored as null', async () => {
  await withPartners(async (make) => {
    for (const bad of ['javascript:alert(1)', 'www.example.org', 'ftp://example.org', 'https://']) {
      const res = await make({ nameEn: uniqueName('Url'), url: bad, isPublished: false });
      assert(res.status === 400 && res.body.code === 'VALIDATION_FAILED', `url ${bad} must be 400, got ${res.status}`);
    }
    const empty = await make({ nameEn: uniqueName('Url'), url: '', isPublished: false });
    assert(empty.status === 201 && empty.body.url === null, `an empty url is stored as null, got ${empty.status} ${JSON.stringify(empty.body.url)}`);
    const ok = await api('PATCH', `/admin/partners/${empty.body.id}`, { body: { url: ' https://example.org/about ' } });
    assert(ok.status === 200 && ok.body.url === 'https://example.org/about', `an https url is trimmed and kept, got ${ok.status} ${ok.body.url}`);
    const resent = await api('PATCH', `/admin/partners/${empty.body.id}`, { body: { url: ok.body.url, nameEn: 'Same url re-sent' } });
    assert(resent.status === 200, `re-sending the stored url must pass, got ${resent.status}`);
  });
});

test('doc 51 §3.3 (D5): a logo is required to publish a partner shown on the landing page — and only then', async () => {
  await withPartners(async (make) => {
    const blocked = await make({ nameEn: uniqueName('No logo'), showOnHome: true });
    assert(blocked.status === 409 && blocked.body.code === 'PUBLISH_BLOCKED', `published + showOnHome without a logo must be 409, got ${blocked.status} ${JSON.stringify(blocked.body)}`);
    const pageOnly = await make({ nameEn: uniqueName('No logo page'), showOnHome: false });
    assert(pageOnly.status === 201, `published, page only, no logo is fine, got ${pageOnly.status}`);
    const toHome = await api('PATCH', `/admin/partners/${pageOnly.body.id}`, { body: { showOnHome: true } });
    assert(toHome.status === 409 && toHome.body.code === 'PUBLISH_BLOCKED', `turning showOnHome on without a logo must be 409, got ${toHome.status}`);
    const bare = await uploadBareLogo();
    const noAlt = await api('PATCH', `/admin/partners/${pageOnly.body.id}`, { body: { logoAssetId: bare.id } });
    assert(noAlt.status === 409 && noAlt.body.code === 'ALT_TEXT_REQUIRED', `a logo without alt text must be refused, got ${noAlt.status}`);
    const draft = await make({ nameEn: uniqueName('Draft no logo'), isPublished: false, showOnHome: true });
    assert(draft.status === 201, `a draft needs no logo, got ${draft.status}`);
    const publish = await api('PATCH', `/admin/partners/${draft.body.id}/publish`, { body: {} });
    assert(publish.status === 409, `publishing it on the landing page without a logo must be 409, got ${publish.status}`);
    // AFRICA-FIX 1.2g: the pre-doc-52 admin form never sends showOnHome. Omitted, it follows the logo,
    // so that form can still create and edit a published partner without one.
    const legacy = await make({ nameAr: 'شريك بلا شعار من النموذج القديم', nameEn: uniqueName('Legacy no logo') });
    assert(legacy.status === 201 && legacy.body.showOnHome === false, `omitted showOnHome with no logo must be 201 and off the landing page, got ${legacy.status} ${legacy.body.showOnHome}`);
    const legacyEdit = await api('PATCH', `/admin/partners/${legacy.body.id}`, { body: { nameAr: 'شريك بلا شعار — تعديل', briefAr: 'نبذة' } });
    assert(legacyEdit.status === 200, `editing it without the flag must pass, got ${legacyEdit.status} ${JSON.stringify(legacyEdit.body)}`);
  });
});

// Library & partners redesign: the logo rules (src/media/logo-check.ts).
test('partner logos: logo-check reports the rules, logo-fix trims/removes a background, a failing logo is refused', async () => {
  // A white-background logo with wide margins: allowed, with two warnings and both fixes on offer.
  const white = await sharp({ create: { width: 800, height: 400, channels: 4, background: { r: 255, g: 255, b: 255, alpha: 1 } } })
    .composite([{ input: await sharp({ create: { width: 400, height: 140, channels: 4, background: { r: 48, g: 79, b: 80, alpha: 1 } } }).png().toBuffer(), left: 200, top: 130 }])
    .png()
    .toBuffer();
  const asset = await uploadBuffer(white, `smoke-white-logo-${Date.now()}.png`, 'image/png');
  const check = await api('GET', `/admin/media/${asset.id}/logo-check`);
  assert(check.status === 200 && check.body.canSave === true, `logo-check: ${check.status} ${JSON.stringify(check.body)}`);
  const status = (r, key) => r.checks.find((c) => c.key === key)?.status;
  assert(status(check.body, 'background') === 'warn' && status(check.body, 'margin') === 'warn', `white background and margin must warn: ${JSON.stringify(check.body.checks)}`);
  assert(check.body.fixes.trim && check.body.fixes.removeBackground, 'both fixes must be offered');

  const fixed = await api('POST', `/admin/media/${asset.id}/logo-fix`, { body: { trim: true, removeBackground: true } });
  assert(fixed.status === 201 && fixed.body.asset?.id && fixed.body.asset.id !== asset.id, `logo-fix: ${fixed.status} ${JSON.stringify(fixed.body)}`);
  assert(status(fixed.body.report, 'background') === 'ok' && status(fixed.body.report, 'margin') === 'ok', `the fixed copy must pass: ${JSON.stringify(fixed.body.report.checks)}`);
  const none = await api('POST', `/admin/media/${asset.id}/logo-fix`, { body: {} });
  assert(none.status === 400, `logo-fix with no fix chosen must be 400, got ${none.status}`);

  // A 1x1 image fails the dimensions rule: a partner cannot take it as its logo.
  const tiny = await uploadAltImage();
  const tinyCheck = await api('GET', `/admin/media/${tiny.id}/logo-check`);
  assert(tinyCheck.body.canSave === false && status(tinyCheck.body, 'dimensions') === 'fail', `a 1x1 logo must fail dimensions: ${JSON.stringify(tinyCheck.body)}`);
  await withPartners(async (make) => {
    const refused = await make({ nameEn: uniqueName('Tiny logo'), logoAssetId: tiny.id, showOnHome: false });
    assert(refused.status === 422 && refused.body.field === 'logoAssetId', `a failing logo must be 422 on logoAssetId, got ${refused.status} ${JSON.stringify(refused.body)}`);
    const ok = await make({ nameEn: uniqueName('Grouped'), type: 'award', year: 2024, showOnHome: false });
    assert(ok.status === 201 && ok.body.type === 'award' && ok.body.year === 2024, `type and year must be stored, got ${ok.status} ${JSON.stringify(ok.body)}`);
    const page = await api('GET', '/partners?limit=48');
    const mine = page.body.data.find((p) => p.slug === ok.body.slug);
    assert(mine?.type === 'award' && mine.year === 2024, `GET /partners must carry type and year: ${JSON.stringify(mine)}`);
  });
});

test('doc 51 §3.4: /partners/:slug — body rendered and sanitised, prev/next on the page order, 404 for a malformed slug, a preview token opens a draft', async () => {
  for (const bad of ['BAD_slug!', 'a'.repeat(192), "x'or'1", 'a--b']) {
    const res = await fetch(`${BASE}/partners/${encodeURIComponent(bad)}`);
    assert(res.status === 404 && (await res.json()).code === 'NOT_FOUND', `a malformed slug (${bad.slice(0, 20)}) must 404`);
  }
  assert((await fetch(`${BASE}/partners/no-such-partner-${Date.now()}`)).status === 404, 'an unknown slug must 404');

  await withPartners(async (make) => {
    const a = await make({ nameEn: uniqueName('Order A'), showOnHome: false, sortOrder: 9001 });
    const b = await make({ nameEn: uniqueName('Order B'), showOnHome: false, sortOrder: 9002, bodyAr: '## عن الشريك\n\nنص **مهم** <script>alert(1)</script>', briefAr: '  نبذة  ' });
    const c = await make({ nameEn: uniqueName('Order C'), showOnHome: false, sortOrder: 9003 });
    assert(a.status === 201 && b.status === 201 && c.status === 201, 'create failed');
    assert(b.body.briefAr === 'نبذة', `brief is trimmed, got ${b.body.briefAr}`);
    const res = await fetch(`${BASE}/partners/${b.body.slug}?lang=ar`);
    assert(res.status === 200 && res.headers.get('cache-control')?.includes('public'), `detail failed or not a cached public route: ${res.status}`);
    const detail = await res.json();
    assert(detail.body.includes('<strong>مهم</strong>') && !detail.body.includes('<script'), `the body must be rendered and sanitised, got ${detail.body}`);
    assert(detail.hasBody === true && detail.brief === 'نبذة', 'the detail carries the card fields');
    assert(detail.prev?.slug === a.body.slug && detail.next?.slug === c.body.slug, `prev/next on the page order, got ${JSON.stringify([detail.prev, detail.next])}`);

    const card = (await partnersList()).data.find((p) => p.id === b.body.id);
    assert(card && card.hasBody === true && !('body' in card) && !('bodyAr' in card), 'the list carries hasBody, never the body');

    const draft = await make({ nameEn: uniqueName('Preview'), isPublished: false });
    assert((await fetch(`${BASE}/partners/${draft.body.slug}`)).status === 404, 'a draft must 404');
    const minted = await api('GET', `/admin/preview-token?collection=partners&id=${draft.body.id}`);
    assert(minted.status === 200, `minting a partners preview token failed: ${minted.status} ${JSON.stringify(minted.body)}`);
    const preview = await fetch(`${BASE}/partners/${draft.body.slug}?preview=${minted.body.token}`);
    assert(preview.status === 200 && preview.headers.get('cache-control') === 'private, no-store', `a preview token must unlock the draft, uncached, got ${preview.status} ${preview.headers.get('cache-control')}`);
    assert((await fetch(`${BASE}/partners/${draft.body.slug}`)).status === 404, 'the preview must not be cached for anonymous readers');

    const slugs = await fetch(`${BASE}/partners/slugs`).then((r) => r.json());
    assert(Array.isArray(slugs) && slugs.some((s) => s.slug === a.body.slug) && !slugs.some((s) => s.slug === draft.body.slug), '/partners/slugs lists published partners, never drafts');
    assert(Object.keys(slugs[0]).sort().join() === 'slug,updatedAt', `/partners/slugs entries are {slug, updatedAt}, got ${JSON.stringify(slugs[0])}`);
  });
});

test('doc 51 §3.3/§3.5: POST /admin/partners/home-order reorders /home (purged), the home limit caps it, settings round-trip', async () => {
  const before = (await api('GET', '/admin/settings')).body;
  await withPartners(async (make) => {
    const logo = await uploadLogoImage();
    const a = await make({ nameEn: uniqueName('Home A'), logoAssetId: logo.id, homeSortOrder: -20 });
    const b = await make({ nameEn: uniqueName('Home B'), logoAssetId: logo.id, homeSortOrder: -10 });
    assert(a.status === 201 && b.status === 201, 'create failed');
    const ids = (home) => home.partners.map((p) => p.id);
    const first = ids(await homePartners());
    assert(first.indexOf(a.body.id) === 0 && first.indexOf(b.body.id) === 1, `homeSortOrder orders /home, got ${first}`);

    const reorder = await api('POST', '/admin/partners/home-order', { body: { ids: [b.body.id, a.body.id] } });
    assert(reorder.status === 200 && reorder.body.reordered === 2, `home-order failed: ${reorder.status} ${JSON.stringify(reorder.body)}`);
    const after = ids(await homePartners());
    assert(after.indexOf(b.body.id) < after.indexOf(a.body.id), `home-order must reorder /home at once (purged), got ${after}`);
    const row = (await api('GET', `/admin/partners/${b.body.id}`)).body;
    assert(row.homeSortOrder === 0 && row.sortOrder === b.body.sortOrder, 'home-order writes home_sort_order only, never sort_order');

    for (const body of [{ ids: [] }, { ids: [a.body.id, a.body.id] }, { ids: ['999999999'] }, { ids: ['abc'] }]) {
      const res = await api('POST', '/admin/partners/home-order', { body });
      assert(res.status === 400, `home-order ${JSON.stringify(body)} must be 400, got ${res.status}`);
    }
    const editor = await editorSession();
    const asEditor = await api('POST', '/admin/partners/home-order', { body: { ids: [a.body.id, b.body.id] }, session: editor });
    assert(asEditor.status === 200, `an editor may reorder the landing page, got ${asEditor.status}`);

    try {
      for (const bad of [0, 25]) {
        const res = await api('PUT', '/admin/settings', { body: { partnersHomeLimit: bad } });
        assert(res.status === 400, `partnersHomeLimit ${bad} must be 400, got ${res.status}`);
      }
      const set = await api('PUT', '/admin/settings', { body: { partnersHomeLimit: 1, partnersHomeStyle: 'logos', partnersPageIntroAr: 'شركاؤنا **الكرام** <script>x</script>' } });
      assert(set.status === 200 && set.body.partnersHomeLimit === 1 && set.body.partnersHomeStyle === 'logos', `settings save failed: ${set.status} ${JSON.stringify(set.body)}`);
      const home = await homePartners();
      assert(home.partners.length === 1 && home.partnersMeta.style === 'logos', `the home limit caps /home and the style is served, got ${home.partners.length} ${home.partnersMeta.style}`);
      const page = await fetch(`${BASE}/partners?lang=ar`).then((r) => r.json());
      assert(page.intro?.includes('<strong>الكرام</strong>') && !page.intro.includes('<script'), `the partners page intro is rendered from settings (purged), got ${page.intro}`);
    } finally {
      await api('PUT', '/admin/settings', {
        body: {
          partnersHomeLimit: before.partnersHomeLimit,
          partnersHomeStyle: before.partnersHomeStyle,
          partnersPageIntroAr: before.partnersPageIntroAr,
          partnersPageIntroEn: before.partnersPageIntroEn,
        },
      });
    }
  });
});

test('doc 51 §3: editing a logo\'s alt text in the media library purges /partners', async () => {
  await withPartners(async (make) => {
    const logo = await uploadLogoImage();
    const p = await make({ nameEn: uniqueName('Alt'), logoAssetId: logo.id, showOnHome: false });
    assert(p.status === 201, `create failed: ${p.status}`);
    const first = await fetch(`${BASE}/partners/${p.body.slug}?lang=ar`).then((r) => r.json());
    assert(first.logoAsset?.alt === 'صورة اختبار', `alt before, got ${JSON.stringify(first.logoAsset)}`);
    await fetch(`${BASE}/partners?limit=48`); // warm the list cache too
    const patched = await api('PATCH', `/admin/media/${logo.id}`, { body: { altAr: 'شعار جديد' } });
    assert(patched.status === 200, `alt edit failed: ${patched.status}`);
    const detail = await fetch(`${BASE}/partners/${p.body.slug}?lang=ar`).then((r) => r.json());
    assert(detail.logoAsset.alt === 'شعار جديد', `an alt-text edit must purge /partners/:slug, got ${detail.logoAsset.alt}`);
    const list = await fetch(`${BASE}/partners?limit=48&lang=ar`).then((r) => r.json());
    assert(list.data.find((x) => x.id === p.body.id)?.logoAsset.alt === 'شعار جديد', 'an alt-text edit must purge /partners');
  });
});

test('doc 51 §3: the integrity report lists published partners shown on /home without a logo', async () => {
  const report = await api('GET', '/admin/media/integrity');
  assert(report.status === 200 && Array.isArray(report.body.coverage.partnersOnHomeWithoutLogo), `coverage must carry partnersOnHomeWithoutLogo, got ${JSON.stringify(report.body.coverage)}`);
  // A row saved before migration 015 (no logo, still on /home) — written directly, since the API refuses it now.
  await withDb(async (db) => {
    const [res] = await db.query("INSERT INTO partners (slug, name_ar, is_published, show_on_home) VALUES (?, 'قديم', 1, 1)", [`smoke-legacy-${Date.now()}`]);
    try {
      const listed = (await api('GET', '/admin/media/integrity')).body.coverage.partnersOnHomeWithoutLogo;
      assert(listed.includes(String(res.insertId)), 'a published, logo-less partner on /home must be listed');
      const fix = await api('PATCH', `/admin/partners/${res.insertId}`, { body: { showOnHome: false } });
      assert(fix.status === 200, `turning showOnHome off must always be possible, got ${fix.status} ${JSON.stringify(fix.body)}`);
    } finally {
      await db.query('DELETE FROM partners WHERE id = ?', [res.insertId]);
    }
  });
});

// ---------------------------------------------------------------------------

// Doc 43 T1: withDb() writes and deletes rows directly (auth_tokens,
// redirects, …), so the database behind it must be a local one. The API is
// always localhost, but DATABASE_URL comes from .env — which on 29 Sep 2026 pointed
// at production on a dev machine. Same set as db-reset.mjs.
const LOCAL_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

async function main() {
  const dbHost = dbFromEnv().host;
  if (!LOCAL_HOSTS.has(dbHost)) {
    throw new Error(`Refusing to run against a non-local database host (${dbHost}). The smoke suite writes to the database directly.`);
  }
  if (!EMAIL || !PASSWORD) {
    throw new Error('BOOTSTRAP_ADMIN_EMAIL / BOOTSTRAP_ADMIN_PASSWORD must be set (see .env)');
  }
  admin = await loginAs(EMAIL, PASSWORD);
  // SMOKE_ONLY=<regex> runs just the matching cases — e.g. against a database that
  // lacks the dev fixtures (no seeded editor) or to iterate on one feature.
  const only = process.env.SMOKE_ONLY ? new RegExp(process.env.SMOKE_ONLY) : null;
  const selected = only ? cases.filter((c) => only.test(c.name)) : cases;
  let failed = 0;
  for (const { name, fn } of selected) {
    process.stdout.write(`${name} ... `);
    try {
      await fn();
      console.log('PASS');
    } catch (err) {
      failed++;
      console.log('FAIL');
      console.log(`    ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  console.log(`\n${selected.length - failed}/${selected.length} passed`);
  if (failed > 0) process.exit(1);
}

await main();
