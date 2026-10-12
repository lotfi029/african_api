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

> **Release order: database bundle → API → web.** A schema change ships as a
> phpMyAdmin bundle (a new `scripts/darafrica-production-NNN.sql`, or a
> regenerated `darafrica-production-fresh.sql` for a reset — §1.4), imported
> **before** the API that needs it is merged, because the merge is the deploy. Never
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
schema is applied instead by importing a SQL file through phpMyAdmin.

**`scripts/darafrica-production-fresh.sql` — fresh install / reset.** Since
9 Oct 2026 this is the one production schema file. It **drops and recreates
every application table** at the current schema (migrations 001–015) with
configuration seed rows only — languages, document categories, the two
governance pages, site settings, mail settings and templates, old-site
redirects, and the `schema_migrations` / `typeorm_metadata` bookkeeping that
`migrate.mjs` would otherwise have written. Every content table is empty, and
there is no user: the app creates `BOOTSTRAP_ADMIN_EMAIL` with
`BOOTSTRAP_ADMIN_PASSWORD` the next time it starts. It is re-runnable, and
**destroys all content** each time — §3.1 has the steps.

It deliberately omits `migrations/dev/` (fake content, dev accounts). A
phpMyAdmin import has no `NODE_ENV` gate, so the file itself is the gate.

The file is generated, not hand-written: migrations 001–015 applied with
production rules (no `migrations/dev/`) to an empty MariaDB 11.8, then
`mariadb-dump` of the schema plus the data of the seed tables above, with the
`/*M!999999\- enable the sandbox mode */` line and the `AUTO_INCREMENT=` table
counters removed. **A future migration** needs, on the database that is live
by then, either its own incremental bundle (the new migration verbatim plus
its `schema_migrations` row, imported **before** the API that needs it), or —
if the content can again be discarded — a regenerated copy of the fresh file.
Never edit the fresh file by hand.

**Never point a dev `.env` at this database.** On 29 Sep 2026 a developer
`.env` held the production database credentials next to `NODE_ENV=development`, and a
plain `npm run migrate` loaded 005–007 **and** `003_dev_sample.sql` — the fake
content and two dev accounts — into the live site (doc 43 Step 0). Since doc 43:

- `migrate.mjs` refuses any non-local `DATABASE_URL` host unless `ALLOW_REMOTE_MIGRATE=yes`,
  and never applies `migrations/dev/` to a non-local host, whatever `NODE_ENV` says.
- `npm run smoke` and `npm run db:reset` refuse a non-local `DATABASE_URL` host outright.
- No script in this repository connects to production any more (the one-off
  production tools were removed on 9 Oct 2026). The plain `.env` is for the
  local database only (copy `.env.example`); production credentials live only
  in hPanel and your password manager.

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

### 1.9 Memory cap

Without a cap, Node sizes its heap from the machine's RAM, not the plan's
limit, and the host can kill the process first (a 503, no log line). Set
`NODE_OPTIONS=--max-old-space-size=<about 60% of the limit>` and confirm
`memory.heapLimitMb` in `GET /health` (AFRICA-PERF-1.3). Production now runs
on the VPS: there the value goes in `api.env`, see `deploy/vps/README.md` §4.5.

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
  resolve to IPv6 `::1` where the database user may have no grant.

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

### 3.1 Fresh install / reset of the database

The database itself already exists (`u915282432_african_db`, created in
hPanel). `npm run migrate` is not an option here (§1.4); import
`scripts/darafrica-production-fresh.sql` instead. **It deletes all content** —
on a database that holds anything you want, take the §6 backup pair first.

1. Optional: hPanel → Databases → phpMyAdmin → `u915282432_african_db` →
   Export → Quick → SQL.
2. In phpMyAdmin, select `u915282432_african_db`, confirm the default
   collation is `utf8mb4_unicode_ci` under Operations, then Import →
   `scripts/darafrica-production-fresh.sql`.
3. Check, in the SQL tab: `SELECT COUNT(*) FROM schema_migrations;` → 14,
   `SELECT COUNT(*) FROM posts;` → 0, `SELECT COUNT(*) FROM users;` → 0.
   phpMyAdmin reports success even on a partial import, so do not skip this.
4. hPanel → the API website → Node.js → **restart** the app. On start it
   creates the admin from `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD`
   and its in-memory cache starts empty. Then purge the site cache.
5. Optional: File Manager → empty the `STORAGE_ROOT` folder (§1.2) — no row
   points at those files any more.
6. `GET /health/ready` → 200 with `"schema":"up"`; sign in to the dashboard as
   the bootstrap admin (`SELECT COUNT(*) FROM users;` → 1).

Tested before first use (9 Oct 2026, MariaDB 11.8): imported twice over a
database holding the full dev sample, the schema came out identical to a clean
`npm run migrate`, every content table empty; the API in production mode then
created the admin, reported `schema: up`, served every public route, and
accepted an upload and a new partner.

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

`GET /health` shows the running `commit` and the database's `lastMigration`;
`GET /health/ready` must report `"schema":"up"` (200). `behind` (503) means
the code expects a migration the database does not have yet: import its
bundle, or roll the API back (§5). `GET /api/v1/admin/media/integrity` (admin
only) lists any asset or variant whose file is missing from `STORAGE_ROOT`.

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
