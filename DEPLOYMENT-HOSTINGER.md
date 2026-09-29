# Deploying africa_api to Hostinger

Target as of 21 September 2026:

| | |
|---|---|
| Site | `api.darafrica.org` (Node.js website, `addon` vhost) |
| hPanel user | `u915282432` |
| App root on disk | `/home/u915282432/domains/api.darafrica.org/hbuilds/versions/<build-uuid>/nodejs` |
| Runtime | LiteSpeed `lsnode.js`, Node **v24.6.0** (hPanel calls it "24") |
| Deploy source | Git auto-deploy — `lotfi029/african_api`, branch `main` |
| Database | `u915282432_african_db` on `srv2081.hstgr.io:3306` (**MariaDB**) |
| DB user | `u915282432_african_api` |
| Frontend origin | `darafrica.org` (registered, not yet deployed) |

**Pushing to `main` deploys to production.** Git auto-deployment is already
connected, so a merge is a release. There is no staging site.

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
STORAGE_ROOT=/home/u915282432/domains/api.darafrica.org/storage/assets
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
DB_HOST=srv2081.hstgr.io
DB_PORT=3306
DB_USER=u915282432_african_api
DB_NAME=u915282432_african_db
DB_PASSWORD=<the database user's password>
SESSION_COOKIE_NAME=ha_sid
SESSION_IDLE_HOURS=8
SESSION_ABSOLUTE_DAYS=30
APP_ENCRYPTION_KEY=<32 bytes, base64 — see below>
STORAGE_ROOT=/home/u915282432/domains/api.darafrica.org/storage/assets
BOOTSTRAP_ADMIN_EMAIL=admin@darafrica.org
BOOTSTRAP_ADMIN_PASSWORD=<strong, at least 8 characters>
IP_HASH_SALT=<random, permanent>
CORS_ORIGINS=https://darafrica.org,https://www.darafrica.org
PUBLIC_BASE_URL=https://api.darafrica.org
CACHE_TTL_SECONDS=60
CACHE_MAX_ENTRIES=500
FEATURE_DONATIONS=false
FEATURE_LIBRARY_SEARCH=true
ALLOW_DEV_PASSWORD_FIXUP=false
```

The ones that bite:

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
DB_HOST=srv2081.hstgr.io DB_PORT=3306 \
DB_USER=u915282432_african_api DB_NAME=u915282432_african_db \
DB_PASSWORD='...' npm run db:prod:import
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
DB_HOST=... DB_USER=... DB_NAME=... DB_PASSWORD='...' npm run db:prod:verify
```

Tested end to end against MariaDB 10.11.19 and 11.8.9 (the host's version)
before first use: the import applies cleanly on both and produces 29 tables
(27 plus the two bookkeeping ones). Both versions normalise the
`meetings.meeting_year` expression identically, so the caveat in the SQL
file's header about differing normalisation did not bite.

Credentials go in the shell's environment, never on the command line or in a
committed file. A password typed at a PowerShell prompt is saved to
PSReadLine's history file — if one leaks, rotate it in hPanel and update the
site's `DB_PASSWORD` variable in the same sitting, because remote access to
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
curl -i https://api.darafrica.org/health
curl -i https://api.darafrica.org/health/ready
```

`/health/ready` is the one that matters — it checks the database connection
and that `STORAGE_ROOT` is writable. A 200 from `/health` alone only proves
the process is up.

Then confirm the things that are easy to get wrong and silent when wrong:

```bash
# Swagger must NOT be served in production.
curl -s -o /dev/null -w '%{http_code}\n' https://api.darafrica.org/api/docs

# A public endpoint behind the versioned prefix.
curl -s -o /dev/null -w '%{http_code}\n' https://api.darafrica.org/api/v1/home

# CORS preflight from the real frontend origin.
curl -si -X OPTIONS https://api.darafrica.org/api/v1/home \
  -H 'Origin: https://darafrica.org' \
  -H 'Access-Control-Request-Method: GET' | grep -i access-control-allow
```

`/api/docs` should be 404. Then read the runtime log in hPanel for the window
since `last_deployed_at` — an app that 503s always has the reason there.

Uploading one image through the admin UI and re-checking it after the *next*
deploy is the only real test of §1.2.

---

## 5. Rolling back

hPanel keeps previous builds under `hbuilds/versions/`. Redeploying the last
good commit is the normal route; reverting on `main` and pushing goes through
the same pipeline that broke it, which is usually what you want.

A rollback does **not** undo a database import. The schema import is additive
and one-shot — if a future change needs a migration, add it as a new SQL file,
apply it through phpMyAdmin the same way, and record it in `schema_migrations`
so the local `migrate.mjs` history stays truthful.
