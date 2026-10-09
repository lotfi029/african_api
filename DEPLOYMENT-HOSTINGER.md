# Deploying africa_api to Hostinger

Target as of 21 September 2026:

| | |
|---|---|
| Site | `api.africadawah.org` (Node.js website, `addon` vhost) |
| hPanel user | `u915282432` |
| App root on disk | `/home/u915282432/domains/api.africadawah.org/hbuilds/versions/<build-uuid>/nodejs` |
| Runtime | LiteSpeed `lsnode.js`, Node **v24.6.0** (hPanel calls it "24") |
| Deploy source | Git auto-deploy — `lotfi029/african_api`, branch `main` |
| Database | `u915282432_african_db` on `srv2081.hstgr.io:3306` (**MariaDB**) |
| DB user | `u915282432_african_api` |
| Frontend origin | `africadawah.org` (registered, not yet deployed) |

**Pushing to `main` deploys to production.** Git auto-deployment is already
connected, so a merge is a release. There is no staging site.

> **Never delete or recreate the `api.africadawah.org` website without first
> backing up `domains/api.africadawah.org/storage/`.** Uploaded files live
> only on this server's disk; the database keeps just the rows that point at
> them. The website was recreated on 1 Oct 2026 and every image uploaded
> before that was lost from disk while its `media_assets` row survived, so
> each one returned 404 (AFRICA-FIX, `KNOWN-ISSUES.md` #7). Before any
> delete, recreate or hosting-plan change: (1) File Manager → compress
> `domains/api.africadawah.org/storage/` and download it; (2) also copy the
> `var/assets` folder out of every `hbuilds/versions/*` folder (§1.2), in case
> `STORAGE_ROOT` was ever relative; (3) export the database (§6); then make
> the change, and restore `storage/` before the first upload.

> **Release order: database bundle → API → web.** A schema bundle
> (`scripts/darafrica-production-NNN.sql`) is imported in phpMyAdmin **before**
> the API that needs it is merged, because the merge is the deploy. Never
> merge to `main` before its bundle is imported: on 9 Oct 2026 doc 51 was
> merged before 014/015 and `/api/v1/home` returned 500 until the API was
> rolled back. A web PR that needs an API PR deploys after it, never in the
> same sitting before it. After an API deploy, `GET /health` shows the
> running `commit` and the database's `lastMigration`, and `/health/ready`
> reports `checks.schema` (`behind` = 503: the code expects a migration the
> database does not have yet; `ahead` = 200: normal after a code rollback).

---

## 1. Things about this host that the code has to accommodate

These are not preferences. Each one has already broken, or will break, a deploy.

### 1.1 No top-level `await` in the entry file

LiteSpeed starts the app by `require()`-ing `dist/main.js` from
`/usr/local/lsws/fcgi-bin/lsnode.js`. Node can `require()` an ESM graph, but
not one containing a top-level `await` — it throws `ERR_REQUIRE_ASYNC_MODULE`
before any application code runs. The only symptom is a 503 plus that error in
the runtime log; the build itself succeeds, so the deployment reports success.

`src/main.ts` therefore ends with `bootstrap().catch(...)`, not
`await bootstrap()`. Do not change it back, and do not introduce a top-level
`await` anywhere in the module graph reachable from `main.ts`.

To check before shipping, simulate exactly what the host does:

```bash
npm run build && node -e "require('./dist/main.js')"
```

Reaching env validation (or a database error) means the graph loaded.
`ERR_REQUIRE_ASYNC_MODULE` means it will 503 on the server.

### 1.2 `STORAGE_ROOT` must be an absolute path outside `hbuilds/`

Every deploy builds into a **new** `hbuilds/versions/<uuid>/` directory. The
default `STORAGE_ROOT=./var/assets` is relative, so it resolves against the
running app's working directory — inside that version folder. Uploaded media
would then be orphaned in the previous version's directory on every deploy,
while the app comes up with an empty store and rows in `media_assets` pointing
at files that are no longer served.

Set it to a path that survives deploys:

```
STORAGE_ROOT=/home/u915282432/domains/api.africadawah.org/storage/assets
```

The directory does not need to be created by hand:
`HealthService.checkStorage()` calls `fs.mkdir(STORAGE_ROOT, { recursive: true })`
and then write-tests it, so the first `GET /health/ready` after a deploy
builds the whole path. What the app cannot do is choose the right location —
that is what setting this variable is for.

Deliberately outside `public_html`. Files are streamed by `FilesController`
through `/files/:publicId`, never served directly by the web server, so
putting the store under the document root would only add a way to fetch
assets while bypassing the application.

**Verify this before any real content is uploaded.** Recovering orphaned
assets afterwards means matching `storage_key` values against old build
directories by hand.

**Before changing `STORAGE_ROOT`** (or if it was ever relative), collect the
files first: in File Manager, open every folder under
`domains/api.africadawah.org/hbuilds/versions/`, find its `var/assets` folder
and copy it to `domains/api.africadawah.org/storage-recovered/<version-uuid>/`,
keeping the `YYYY/MM/<uuid>.<ext>` layout, then merge those trees into the new
root. Copy the running version's `var/assets` into the new root **before** the
restart that switches to it, or files that work today stop being served. The
exact location of `var/assets` inside a version folder was not confirmed when
this was written; record the real path here once seen:
`hbuilds/versions/<uuid>/` + _`(fill in)`_.

Since AFRICA-FIX H2 the app checks this itself: boot logs
`STORAGE_ROOT resolves to <absolute path>` once, and in production logs an
**ERROR** citing this section when the value is relative or the path contains
`/hbuilds/`. `GET /health/ready` adds `storage: {writable, absolute,
outsideBuilds}` (booleans only). `writable` alone only proves the folder
exists: the real test is that an image uploaded before a deploy is still
served after it.

A file that is missing on disk logs one `WARN` line per request with
`reason: "file-missing"` and its `storageKey` (H1); `GET
/api/v1/admin/media/integrity` lists every one, with a `summary` of the counts.

### 1.3 MariaDB, not MySQL 8

`utf8mb4_0900_ai_ci` does not exist on MariaDB. Every table collates
`utf8mb4_unicode_ci`, and `src/database/database.module.ts` sets the same
string as the connection `charset`. The two must match, or
`MediaService.findUsages()` fails with "Illegal mix of collations" and asset
deletion breaks while everything else keeps working. See the header of
`migrations/001_schema.sql`.

### 1.4 `npm run migrate` does not run here

`scripts/migrate.mjs` imports `dotenv`, a devDependency that is not present in
the deployed runtime, and shared hosting gives no reliable npm over SSH. The
schema is applied instead by importing
`scripts/darafrica-production-import.sql` through phpMyAdmin — it is the
migrations plus the `schema_migrations` / `typeorm_metadata` bookkeeping that
`migrate.mjs` would otherwise have written. That file's own header carries the
import and verification steps.

It deliberately omits `migrations/dev/003_dev_sample.sql` (fake content, two
dev accounts). A phpMyAdmin import has no `NODE_ENV` gate, so the file itself
is the gate. Do not add it.

**Migrations after the first import** ship as incremental bundles next to it,
e.g. `scripts/darafrica-production-005-007.sql` (the hero CTA link and the
Beneficiaries tables). Each is the new migration files verbatim plus their
`schema_migrations` rows, and is imported the same way. Import it **before**
deploying the API that needs it: the new API selects the new columns, so
started first it fails every `/home` request with "Unknown column". The
migrations only add things, so the API already running keeps working in the
meantime. A bundle is not re-runnable — its header says how to resume after a
failure part-way. Every future bundle carries the same header block: read-only
queries that show what is already applied, and which section to start from for
each outcome.

`scripts/darafrica-production-008.sql` (the site rename to «جمعية الدعوة
والتعليم باللغات الأفريقية») is the exception: data only, so it is
re-runnable and independent of any API deploy. It updates seeded text — mail
sender names, three mail templates, the library gate title — only where the
row still holds the original seeded wording; anything an admin already edited
in the dashboard stays as it is. Its header lists the verification queries.

`scripts/darafrica-production-009.sql` (doc 45 §B1, PDF previews) adds
`media_assets.preview_ready`. Import it **before** deploying the API that
reads it. After that deploy, the admin's "Create missing previews" action
(doc 46 §C3) fills the previews for existing PDFs, and
`GET /api/v1/admin/media/integrity` (admin only) lists any asset or variant
whose file is missing from `STORAGE_ROOT` — the list to work through before
deleting dead rows (doc 45 §A4).

`scripts/darafrica-production-010.sql` (doc 45 §E: licensing, contact and
donate pages) comes after 009 and before the API that reads it. It turns the
current `site_settings.licence_no` into an **unpublished** primary licence;
from then on the licence number and authority are edited on that licence
(Licences in the admin), and a settings save that tries to change them is
refused with `MANAGED_BY_LICENCE`. After the deploy: attach the licence
document and publish it, then set the map location and the donate note in
Settings.

**Deploy the 010 API together with the frontend's Licences screen (doc 46
§F).** The moment 010 is imported and this API is live, the licence number
can no longer be changed in Settings, and the only place to change it —
Admin → Licences — arrives with that frontend release. Deployed apart, there
is a window where nobody can change the number from the admin (the site
keeps showing the current one; nothing breaks). If a change is needed in
that window, make it in phpMyAdmin on both rows so they stay in step:
`UPDATE licences SET number = '…' WHERE is_primary = 1;` and
`UPDATE site_settings SET licence_no = '…' WHERE id = 1;`, then clear the
API cache (Admin → Cache) or wait for its TTL.

**Never point a dev `.env` at this database.** On 29 Sep 2026 a developer
`.env` held the production database credentials next to `NODE_ENV=development`, and a
plain `npm run migrate` loaded 005–007 **and** `003_dev_sample.sql` — the fake
content and two dev accounts — into the live site (doc 43 Step 0). Since doc 43:

- `migrate.mjs` refuses any non-local `DATABASE_URL` host unless `ALLOW_REMOTE_MIGRATE=yes`,
  and never applies `migrations/dev/` to a non-local host, whatever `NODE_ENV` says.
- `npm run smoke` and `npm run db:reset` refuse a non-local `DATABASE_URL` host outright.
- Production credentials live only in `.env.production.local` (git-ignored). The
  scripts meant for production (`db:prod:verify-041`, `db:prod:audit-content`,
  `smoke:prod:041`, `media:backfill-sanitize`) read that file and **never**
  `.env`; the plain `.env` is for the local database only (copy `.env.example`).

Remote MySQL is enabled on this database, so the import can also be run from a
developer machine — see §3.1. That is the better route: phpMyAdmin reports a
partial import as a success, and the checks that matter here (collation,
seeded row counts, the generated-column expression) are ones you have to run
by hand afterwards either way.

### 1.5 One process, deliberately

The response cache is an in-process LRU (`ecosystem.config.cjs` explains the
reasoning at length). Hostinger's Node hosting runs a single application
process, which matches. If the app ever moves to something that scales out,
the cache moves to Redis first — the `get`/`set`/`purgeTag` interface is the
seam.

### 1.6 Node v24.6.0 is below what three dependencies ask for

The last build logged `EBADENGINE` for `jsdom@30.0.1` (wants
`^22.22.2 || ^24.15.0 || >=26.0.0`), `typeorm@1.1.1` (wants `>=24.11.0`) and
this package's own `engines`. npm treats these as warnings and installs
anyway. `jsdom` is loaded at module scope by
`src/common/markdown/markdown.service.ts`, so an incompatibility would surface
as an immediate boot crash rather than a subtle bug.

Nothing has actually failed on 24.6.0 yet — the only crash so far was §1.1.
If a jsdom or typeorm error appears in the runtime log after a deploy, switch
the build's Node version to 22 in hPanel and rebuild before investigating
anything else. That is the cheap test, and it is reversible.

This is also why CI pins Node 22 rather than 20: `undici`, pulled in by jsdom,
calls `worker_threads.markAsUncloneable`, which does not exist before v22.10.0.

### 1.7 `NODE_ENV=production` would otherwise break the build

npm's `omit` config defaults to `dev` when `NODE_ENV` is `production`, and
Hostinger passes the application's environment variables into the build. So
setting `NODE_ENV=production` — which the app requires — made the build
install 258 packages instead of 525 and fail with `sh: line 1: nest: command
not found`, because `@nestjs/cli` is a devDependency.

The repo's `.npmrc` sets `include=dev`, which overrides that default (and
beats an explicit `--omit=dev`, since npm resolves `include` over `omit`).
Do not delete it.

hPanel's own build-failure analysis diagnoses this as "`@nestjs/cli` is
missing from the project dependencies" and suggests moving it into
`dependencies`. It is not missing, and moving it would be the wrong fix: the
package is installed or not depending on `NODE_ENV`, and three earlier builds
ran `nest build` from `devDependencies` without trouble. The same analysis
blames Node v24.6.0; the `EBADENGINE` warnings are real (§1.6) but were
present in the successful builds too, and hPanel only offers 18/20/22/24, so
its suggestion of "24.15.0 or 26.0.0" is not a setting that exists.

### 1.8 Never ship `.env`

`@nestjs/config`'s `forRoot()` reads a `.env` from the working directory at
import time and fills in any variable **not** already set in the environment.
Panel variables win over it, but a stale `.env` that reached the server would
silently supply anything the panel is missing — including
`ALLOW_DEV_PASSWORD_FIXUP=true`. It is gitignored; keep it out of any archive
upload too.

---

## 2. Environment variables

Set in hPanel → Website → Node.js → Environment variables. The panel replaces
the whole set, and the API masks values on read, so keep the authoritative
copy somewhere else (a password manager) — it cannot be read back.

`src/config/env.ts` validates all of it at boot and calls `process.exit(1)` on
anything missing or malformed, listing each offending key. A boot failure in
the runtime log that is just a list of variable names is this, not a host
problem.

```
NODE_ENV=production
PORT=3000
DATABASE_URL=mysql://u915282432_african_api:<password, percent-encoded>@srv2081.hstgr.io:3306/u915282432_african_db
SESSION_COOKIE_NAME=ha_sid
SESSION_IDLE_HOURS=8
SESSION_ABSOLUTE_DAYS=30
APP_ENCRYPTION_KEY=<32 bytes, base64 — see below>
STORAGE_ROOT=/home/u915282432/domains/api.africadawah.org/storage/assets
BOOTSTRAP_ADMIN_EMAIL=admin@africadawah.org
BOOTSTRAP_ADMIN_PASSWORD=<strong, at least 8 characters>
IP_HASH_SALT=<random, permanent>
CORS_ORIGINS=https://africadawah.org,https://www.africadawah.org
PUBLIC_BASE_URL=https://api.africadawah.org
CACHE_TTL_SECONDS=60
CACHE_MAX_ENTRIES=500
FEATURE_DONATIONS=false
FEATURE_LIBRARY_SEARCH=true
ALLOW_DEV_PASSWORD_FIXUP=false
```

The ones that bite:

- **`DATABASE_URL`** replaces the old five `DB_HOST` / `DB_PORT` / `DB_USER` /
  `DB_PASSWORD` / `DB_NAME` variables: `mysql://user:password@host:port/database`
  (`mariadb://` also works; the port defaults to 3306). Any character in the
  password that means something in a URL — `@ : / ? # % &` and so on — must be
  percent-encoded, or the boot check rejects it / the login fails. Get the
  encoded form with `node -e "console.log(encodeURIComponent(process.argv[1]))" 'the-password'`.

  *Optional (recommended):* the app runs on the same server as the database,
  so from inside Hostinger the host can be `127.0.0.1:3306` instead of
  `srv2081.hstgr.io:3306`. `srv2081.hstgr.io` is the address for connections
  from **outside** Hostinger (Remote MySQL, your own machine); using the
  loopback address from the app avoids the network hop and any dependence on
  the Remote MySQL allowlist. Use `127.0.0.1`, not `localhost`, which can
  resolve to IPv6 `::1` where the database user may have no grant. Scripts
  run from your own machine (`backfill-partner-slugs.mjs`, verify-041) keep
  using `srv2081.hstgr.io` through `.env.production.local`.

- **`APP_ENCRYPTION_KEY`** encrypts the stored SMTP password with AES-256-GCM.
  It is **permanent**: rotating it makes the saved password unreadable and mail
  silently stops sending. Generate once, then keep it:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`
- **`IP_HASH_SALT`** is equally permanent in practice — changing it makes new
  `ip_hash` values incomparable with every row already stored.
- **`ALLOW_DEV_PASSWORD_FIXUP`** must be `false`. The app refuses to boot with
  it `true` while `NODE_ENV=production`, by design: the failure mode of getting
  it wrong is a known password on a real admin account.
- **`CORS_ORIGINS`** is a comma-separated list and the scheme matters. The
  session cookie is sent with `credentials: true`, so an origin missing here
  means the admin UI signs in and then fails every subsequent call.
- **`PORT`** is largely notional — LiteSpeed hands the app its own socket — but
  `env.ts` still requires it to parse as a positive integer.
- No `SMTP_*` and no `JWT_SECRET`: mail is configured in the dashboard and
  sessions are server-side.

---

## 3. First deploy, in order

1. **Database** — see §3.1.
2. **Storage directory** — create the `STORAGE_ROOT` path from §1.2.
3. **Environment variables** — the full set from §2.
4. **Build settings** — app type `nest`, build script `build`, output directory
   `dist`, entry file `main.js`, package manager `npm`, Node 24 (or 22, per
   §1.6).
5. **Deploy** — push to `main`, or start a build from the current head.
6. **Verify** — §4. Do not skip it; a successful build tells you almost
   nothing, which is what §1.1 cost.

### 3.1 Importing the schema

**Status: done.** The schema was imported on 21 September 2026 against the
host's MariaDB 11.8.9 — 29 tables, all checks passing. What follows is the
procedure, kept for a rebuild or a second environment.

The database itself already exists (`u915282432_african_db`, created in
hPanel). What follows applies the schema and reference content to it.

`npm run migrate` is not an option here (§1.4). Use one of these two.

**Preferred — from your machine, over the remote connection.** Remote MySQL
is already enabled for this database. Set the credentials in your shell (not
on the command line, where they reach your shell history) and run:

```bash
DATABASE_URL='mysql://u915282432_african_api:...@srv2081.hstgr.io:3306/u915282432_african_db' \
npm run db:prod:import
```

`scripts/import-production-db.mjs` refuses to run over a database that already
holds tables (the SQL is one-shot `CREATE TABLE`, not an idempotent
migration), applies the file, and then checks everything the SQL file's header
says to check: table count, that every table collates `utf8mb4_unicode_ci`,
that the content tables are empty, that `doc_categories` has 4 rows and
`languages` is seeded, and that `typeorm_metadata` matches the server's own
normalisation of the `meetings.meeting_year` expression.

Re-run the read-only half at any time:

```bash
DATABASE_URL='mysql://...' npm run db:prod:verify
```

Tested end to end against MariaDB 10.11.19 and 11.8.9 (the host's version)
before first use: the import applies cleanly on both and produces 29 tables
(27 plus the two bookkeeping ones). Both versions normalise the
`meetings.meeting_year` expression identically, so the caveat in the SQL
file's header about differing normalisation did not bite.

Credentials go in the shell's environment, never on the command line or in a
committed file. A password typed at a PowerShell prompt is saved to
PSReadLine's history file — if one leaks, rotate it in hPanel and update the
password inside the site's `DATABASE_URL` variable in the same sitting, because remote access to
this database is open to `%`.

**Alternative — phpMyAdmin.** Open it from hPanel → Databases → phpMyAdmin,
select `u915282432_african_db`, confirm the default collation is
`utf8mb4_unicode_ci` under Operations, then Import →
`scripts/darafrica-production-import.sql` (61 KB, well under the upload
limit). phpMyAdmin will report success even on a partial import, so run the
row counts and the `information_schema` collation query from the file's own
header afterwards — or just run `npm run db:prod:verify`, which is the same
checks without the clicking.

---

## 4. Verifying a deploy

```bash
curl -i https://api.africadawah.org/health
curl -i https://api.africadawah.org/health/ready
```

`/health/ready` is the one that matters — it checks the database connection
and that `STORAGE_ROOT` is writable. A 200 from `/health` alone only proves
the process is up.

Then confirm the things that are easy to get wrong and silent when wrong:

```bash
# Swagger must NOT be served in production.
curl -s -o /dev/null -w '%{http_code}\n' https://api.africadawah.org/api/docs

# A public endpoint behind the versioned prefix.
curl -s -o /dev/null -w '%{http_code}\n' https://api.africadawah.org/api/v1/home

# CORS preflight from the real frontend origin.
curl -si -X OPTIONS https://api.africadawah.org/api/v1/home \
  -H 'Origin: https://africadawah.org' \
  -H 'Access-Control-Request-Method: GET' | grep -i access-control-allow
```

`/api/docs` should be 404. Then read the runtime log in hPanel for the window
since `last_deployed_at` — an app that 503s always has the reason there.

Uploading one image through the admin UI and re-checking it after the *next*
deploy is the only real test of §1.2.

### 4.1 After every deploy that touches the schema

```bash
npm run build
npm run db:prod:verify-041
```

Read-only: `SELECT`/`information_schema` queries and HTTP `GET`s, nothing else.
It checks the `schema_migrations` rows, the docs/41 columns, tables, indexes,
foreign keys and `CHECK`s (read from the migration files themselves),
collations, the `typeorm_metadata` expression, the public routes the frontend
relies on, and a real PDF's `Content-Disposition` both ways. It also fails if
the dev fixture or its accounts are present. Where the fix is a statement, it
prints the statement for phpMyAdmin — it never runs one. Exits non-zero on any
FAIL.

Credentials come from `.env.production.local` (`DATABASE_URL`, optionally
`API_ORIGIN`); your IP must be allowed
under hPanel → Databases → Remote MySQL.

### 4.2 After a deploy that changes a write path — optional

```bash
CONFIRM_PROD_WRITE=yes npm run smoke:prod:041
```

This one **writes**: it runs the whole Beneficiaries flow once as an admin —
upload an image and a PDF, draft, preview, publish, rename, unpublish — checking
the public side anonymously at each step, then deletes everything it created
(post, both files, the redirect) even when a step fails, and lists anything it
could not remove. Everything it creates is marked `[smoke-041 <timestamp>]`;
audit-log rows stay, by design. It needs `API_ORIGIN`, `ADMIN_EMAIL` and
`ADMIN_PASSWORD` (an admin account) in `.env.production.local`, prints the
target and waits 5 seconds before starting (Ctrl-C to abort; a Ctrl-C after
that still cleans up), and signs in once.

Run it at a quiet time: while published, the test post shows in `/home`'s
`beneficiaries.latest` for a few seconds.

### 4.3 Content audit — report only

```bash
npm run db:prod:audit-content
```

Writes `docs/43a-production-content-audit.md` (in the parent docs folder, not
this repo): every published row that looks like test or fixture content, the
orphaned-media count, and unavailable library items. It changes nothing and
generates no SQL — unpublish what should go through the dashboard, so each
change is audit-logged and reversible.

---

## 5. Rolling back

hPanel keeps previous builds under `hbuilds/versions/`. Redeploying the last
good commit is the normal route; reverting on `main` and pushing goes through
the same pipeline that broke it, which is usually what you want.

A rollback does **not** undo a database import. The schema import is additive
and one-shot — if a future change needs a migration, add it as a new SQL file,
apply it through phpMyAdmin the same way, and record it in `schema_migrations`
so the local `migrate.mjs` history stays truthful.

---

## 6. Backups — before real content goes in

A backup is **two halves taken together**: the database and `STORAGE_ROOT`.
`media_assets.storage_key` is the only index into the storage folder, so a
database without its files (or files without the rows that name them) restores
to broken images and orphaned uploads. Take both in the same sitting, with no
admin editing in between:

1. **Database** — hPanel → Databases → phpMyAdmin → `u915282432_african_db` →
   Export → Quick, SQL. Keep the `.sql` file.
2. **Files** — hPanel → Files → File Manager → the `STORAGE_ROOT` folder
   (§1.2) → Compress → download the archive.
3. Name both with the same date and keep them together, off the server.

Also check what hPanel already does automatically: hPanel → the website →
Files → Backups lists the automatic backups and their schedule, which depends
on the hosting plan. Confirm there that it covers both the files and this
database, and how far back it goes — then decide whether the manual pair above
is needed before every risky change or only occasionally.

---

## 7. Backfilling image originals (EXIF) — optional, one-off

Images uploaded before the EXIF fix still hold their EXIF in the stored
original — possibly GPS coordinates — and a portrait photo's WebP variants may
be sideways (the old pipeline ignored the orientation flag).
`npm run media:backfill-sanitize` fixes both. Node cannot run on the host, so
it runs locally against a copy of the files plus the remote database:

1. Take the backup pair from §6 first.
2. Download the files: File Manager → compress `STORAGE_ROOT` → download →
   unzip to, say, `D:\backfill\assets-root` (the folder whose `assets/YYYY/MM/…`
   paths match `media_assets.storage_key`).
3. `npm run build`, then a dry run — it lists what it would change and writes
   nothing:
   ```bash
   npm run media:backfill-sanitize -- --root D:/backfill/assets-root
   ```
4. Apply. Files are rewritten first, then the database rows (sizes and
   dimensions; `checksum_sha256` is kept on purpose, so re-uploading the same
   original still deduplicates):
   ```bash
   CONFIRM_PROD_WRITE=yes npm run media:backfill-sanitize -- --root D:/backfill/assets-root --apply
   ```
5. **Upload the folder back straight away** (compress, upload, extract over
   `STORAGE_ROOT`) — until you do, the database describes bytes the server does
   not have yet.
6. Spot-check a few `/files/<publicId>` URLs of affected images, and run the dry
   run once more: it should report nothing to do.

The public URLs do not change. A browser or CDN that cached one of these files
under its one-year `immutable` header may keep showing the old bytes until that
cache clears — acceptable for this fix, and nothing on the server can force it.
