# africadawah.org on the Hostinger VPS

The site runs on the same VPS as ta3lom: `srv2112026.hstgr.cloud`, **31.97.76.239** (KVM 2,
Ubuntu 26.04). It sits beside ta3lom and touches nothing of it except one new file in the shared
Caddy's `conf/`.

```
internet ──443──▶ edge Caddy (/srv/edge, the only published ports)
                    │  edge network, alias africa-web
                    ▼
                  web  (african-web SSR, :4000) ── /api /files /health ──┐
                    │  backend network (private)                         ▼
                    └──────────────────────────────────────────▶ api (africa_api, :3000)
                                                                         │
                                                                         ▼
                                                                  db (MySQL 8.4)
```

- **Only `web` is public.** Its SSR server already proxies `/api`, `/files` and `GET /health` to
  `API_ORIGIN` (`src/server.ts`), and the browser only ever calls same-origin `/api/...`. On the
  VPS that origin is the private `http://africa-api:3000`. `api.africadawah.org` is retired.
- **The API and the database are on `backend` only.** No container publishes a host port. From the
  `edge` network, `africa-api` and the database do not even resolve (proved in the dry run below).
- Images are built by GitHub Actions and pulled from GHCR (`ghcr.io/lotfi029/africa-api`,
  `ghcr.io/lotfi029/africa-web`). The VPS holds no source code, only this folder.

This folder, copied to `/srv/africa/africa-deploy`:

| File | What it is |
|---|---|
| `docker-compose.yml` | the stack (`db`, `api`, `web`), project name `africa` |
| `.env.example` → `.env` | database passwords and the deployed image tags (never committed) |
| `api.env.example` → `api.env` | the API's environment (never committed) |
| `deploy.sh` | `init`, `api <tag>`, `web <tag>`, `migrate`, `backup`, `status` |
| `edge/africa.caddy` | the site block for the shared Caddy |

---

## 1. One-time setup

Run these over SSH as the same user that runs ta3lom (it owns `/srv` and is in the `docker`
group). The order matters. **Nothing below touches ta3lom** apart from step 1.6, which adds a file
next to `ta3lom.caddy` and reloads Caddy.

### 1.1 Let the VPS pull the images

The GHCR packages are private. If ta3lom's pulls already work for this user, the same login
covers `africa-*` once the packages exist (step 1.8). Otherwise create a fine-grained token with
**read:packages** only and log in once:

```bash
echo '<token>' | docker login ghcr.io -u lotfi029 --password-stdin
```

Run it **as the deploy user** (the one in `VPS_USER`), not only as root: Docker logins are per
user. A root-only login makes every automatic release fail at `pull` (it rolls back safely, but
nothing ships). Check with `docker pull ghcr.io/lotfi029/africa-api:latest` as that user.

### 1.2 The folder

```bash
sudo mkdir -p /srv/africa && sudo chown "$USER": /srv/africa
# from your machine, in africa_api:
scp -r deploy/vps <user>@31.97.76.239:/srv/africa/africa-deploy
```

### 1.3 Secrets

On the VPS, in `/srv/africa/africa-deploy`:

```bash
cp .env.example .env && cp api.env.example api.env && chmod 600 .env api.env
openssl rand -hex 24      # -> MYSQL_ROOT_PASSWORD in .env
openssl rand -hex 24      # -> MYSQL_PASSWORD in .env, and in api.env's DATABASE_URL
openssl rand -base64 32   # -> APP_ENCRYPTION_KEY in api.env
openssl rand -hex 32      # -> IP_HASH_SALT in api.env
nano .env api.env
```

- `DATABASE_URL=mysql://africa_api:<MYSQL_PASSWORD>@db:3306/africa_db`. Use hex passwords, so
  nothing needs URL-encoding.
- `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` (8+ characters): the dashboard login. The
  API creates this admin on its first start (`src/auth/bootstrap.service.ts`). It never changes
  an existing admin's password; to replace a lost one, see §4.4.
- `APP_ENCRYPTION_KEY` encrypts the stored SMTP password. It is **permanent**: keep it in your
  password manager. Changing it later means re-entering the SMTP password in the dashboard.
- Leave `API_TAG=` and `WEB_TAG=` in `.env` empty. Each is the image tag that is running: the
  12-character commit the image was built from. Empty means `latest` (first boot only). Every
  release (`./deploy.sh api <tag>`, from GitHub Actions or by hand) writes the new tag there, and
  a failed release puts the old one back. That way a reboot keeps the same versions.
- Never commit either file, and never put them in a chat or a ticket.

### 1.4 The edge network must exist

```bash
docker network inspect edge >/dev/null && echo ok
```

It is owned by `/srv/edge` (its `up.sh` creates it). `deploy.sh` refuses to run without it.

### 1.5 First install (empty database)

```bash
cd /srv/africa/africa-deploy
./deploy.sh init
```

`init`:
1. pulls the images;
2. copies `scripts/darafrica-production-fresh.sql` out of the API image into `init/`;
3. starts MySQL, which imports that file on its first boot: schema 015, configuration seed
   rows only, no content;
4. starts the API (which creates the admin), then the web, and waits for each to be healthy.

It refuses to run if the database volume already exists, so it can never wipe a live database.
Expected last line: `health: {"status":"ok","commit":"…","lastMigration":"015_partner_pages.sql"}`.

### 1.6 Caddy: test before DNS moves

Until DNS points here, Let's Encrypt can't issue a certificate. So first test with Caddy's
internal CA, the same idea as ta3lom's `Caddyfile.staging`:

```bash
sed 's/^\(www\.\)\{0,1\}africadawah.org {/&\n\ttls internal/' edge/africa.caddy > /srv/edge/conf/africa.caddy
grep -n import /srv/edge/conf/Caddyfile   # must import the *.caddy files, as it does for ta3lom
docker exec edge-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
docker exec edge-caddy-1 caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile
```

`validate` must say `Valid configuration` before you `reload`. A reload that fails keeps the old
config, so ta3lom keeps serving either way.

From your own machine (`-k` because the certificate is internal):

```bash
curl -k --resolve africadawah.org:443:31.97.76.239 https://africadawah.org/health
curl -k --resolve africadawah.org:443:31.97.76.239 -o /dev/null -w '%{http_code}\n' https://africadawah.org/ar
```

To use the dashboard in a browser before the switch, add `31.97.76.239 africadawah.org` to your
computer's hosts file, accept the certificate warning, and go to `https://africadawah.org/admin/login`.
Remove the hosts line afterwards.

### 1.7 Cut over DNS (hPanel)

Content entered on the old shared-hosting site after this point is **not** copied; the VPS
starts empty. If someone did enter content there, see §4.3 first.

1. hPanel → the `africadawah.org` website → **CDN**: turn it off. Today `www` resolves through
   `*.cdn.hstgr.net`, which would keep serving the old site.
2. hPanel → Domains → `africadawah.org` → **DNS / Nameservers** (DNS zone editor):
   - `@` **A** → `31.97.76.239`. Delete the other `@` A records (today `212.1.212.86` and
     `195.35.60.28`). There must be exactly one.
   - `www`: **A** → `31.97.76.239`, or CNAME → `africadawah.org`. Remove the CDN record.
   - `api`: delete it. The API has no public host any more.
   - Leave MX / TXT (mail, SPF, DKIM) exactly as they are.
3. Wait until `nslookup africadawah.org 8.8.8.8` returns only `31.97.76.239`. The TTL is 60 s
   today, so usually minutes.
4. Switch Caddy to real certificates:
   ```bash
   cp /srv/africa/africa-deploy/edge/africa.caddy /srv/edge/conf/africa.caddy
   docker exec edge-caddy-1 caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
   docker exec edge-caddy-1 caddy reload   --config /etc/caddy/Caddyfile --adapter caddyfile
   docker logs --since 2m edge-caddy-1 | grep -i africadawah   # "certificate obtained successfully"
   ```
5. Check with no `-k`: `https://africadawah.org/health`, `/ar`, `/en`, `/admin/login`, and that
   `https://www.africadawah.org` redirects to `https://africadawah.org`.

### 1.8 Turn on automatic deploys

Both repositories (`african_api` and `african_web`) have `.github/workflows/vps-deploy.yml`.

1. **A deploy key, its own, never ta3lom's.** On your machine:
   `ssh-keygen -t ed25519 -f africa-deploy -N ''`. On the VPS, append one line to the deploy
   user's `~/.ssh/authorized_keys`:
   ```
   command="/srv/africa/africa-deploy/deploy.sh",no-port-forwarding,no-X11-forwarding,no-agent-forwarding,no-pty ssh-ed25519 AAAA… africa-deploy
   ```
   With that key, SSH can only run `deploy.sh api <tag>` or `deploy.sh web <tag>`. Anything else
   is refused. Check that `authorized_keys` ends with a newline before appending (`tail -c1`);
   otherwise the new line joins the previous key and both stop working. Test from your machine:
   `ssh -i africa-deploy <user>@<host> status` must print `refused: only 'api <tag>' …`.
2. **Secrets, in both repositories** (Settings → Secrets and variables → Actions):
   - `VPS_HOST` = `31.97.76.239`;
   - `VPS_USER` = the deploy user;
   - `VPS_SSH_KEY` = the private key file's content;
   - `VPS_KNOWN_HOSTS` = the output of `ssh-keyscan 31.97.76.239`.
3. **Build the first images.** Actions → **VPS deploy** → Run workflow, on `main`, in each
   repository. This only builds and pushes; it doesn't deploy until step 4. The first run creates
   the GHCR packages; give the VPS's token access to them if it can't pull.
4. **Variable `VPS_ENABLED` = `true`** in each repository. From then on, every push to `main`
   builds and releases automatically.

### 1.9 Retire the shared-hosting sites

Once 1.7 checks out and a day has passed:
- **Stop the auto-deploys first.** In hPanel, disconnect GitHub auto-deploy on both Node.js
  websites (`africadawah.org`, `api.africadawah.org`). Otherwise every push to `main` still
  builds there.
- Keep the old database for a week, then delete the websites and the database.

---

## 2. Every release

Automatic once `VPS_ENABLED` is on: a push to `main` in either repository builds its image and
runs `deploy.sh api|web <sha>`.

`deploy.sh` releases a new image in four steps:
1. pull the image;
2. swap the container;
3. wait for the image's healthcheck (`/health/ready` for the API, `/health` for the web);
4. if it isn't healthy within 3 minutes, **roll back** to the previous tag and fail the workflow.

By hand on the VPS: `./deploy.sh api <sha12>` / `./deploy.sh web <sha12>`. The tags in `.env` are
what's running.

## 3. Schema changes

A new file in `migrations/` ships inside the API image that needs it. That image refuses to go
healthy until the database has the migration (`/health/ready` → 503 `schema: behind`), so an
automatic release of it **rolls back by itself**: nothing breaks, the old API keeps serving. Then,
on the VPS:

```bash
./deploy.sh backup
./deploy.sh migrate <sha12>   # runs THAT image's scripts/migrate.mjs (never migrations/dev/)
./deploy.sh api <sha12>       # now it goes healthy
```

Migrations here are additive (old code keeps working on the new schema), so running them before
the release is safe.

## 4. Operations

### 4.1 Status and logs
```bash
./deploy.sh status
docker compose logs --tail 100 api      # or web, db
```

### 4.2 Backups

```bash
./deploy.sh backup
```

This writes `backups/db-<time>.sql.gz` and `backups/assets-<time>.tar.gz`. Uploaded files are only
in the `africa_assets` volume, so a backup is always both halves, taken together. Copy them off
the server (`scp`). A database without its files restores to broken images.

Restore the database:
`gunzip -c db-….sql.gz | docker compose exec -T db sh -c 'mysql -uroot -p"$MYSQL_ROOT_PASSWORD" "$MYSQL_DATABASE"'`

Restore the files:
`docker compose run --rm --no-deps -T --entrypoint tar api xzf - -C /data < assets-….tar.gz`

### 4.3 Bring content over from the old shared hosting (only if needed)

Export the old database in phpMyAdmin (Export → Quick → SQL), copy the file to the VPS, then
import it with the restore command above. Files under the old `STORAGE_ROOT` go into the
`africa_assets` volume, keeping the `assets/YYYY/MM/…` layout. Then restart the API.

### 4.4 Lost the admin password

The admin is created only when no user has `BOOTSTRAP_ADMIN_EMAIL`. Either sign in as another
admin and reset it from Admin → Users, or:
1. set a new `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` in `api.env`;
2. run `docker compose up -d api`. The new admin is created on start.

### 4.5 Memory cap

The `api` container has `mem_limit: 512m`. If the Node heap is allowed to grow toward that, the
kernel kills the process before garbage collection catches up, with no log line. Cap the heap well
below the container limit (about 60%):
1. add `NODE_OPTIONS=--max-old-space-size=320` to `api.env`;
2. run `docker compose up -d api`;
3. check `GET /health`: `memory.heapLimitMb` is about 320 (it reports `rssMb`, `heapUsedMb` and
   `heapLimitMb` in MB, AFRICA-PERF-1.3).

Rollback: remove the line and run `docker compose up -d api` again. Raise the value only if
`heapUsedMb` stays close to `heapLimitMb` in normal use, and keep it under the container limit.

### 4.6 Background jobs and uptime checks

- The nightly maintenance (3 AM: expired sessions, spent tokens, old mail log and messages, the
  library link check) logs `maintenance run started` / `maintenance run finished in N s`. If the
  API was down at 3 AM, it catches up 2 minutes after the next start; the last run is recorded in
  `.maintenance-last-run` inside the assets volume (AFRICA-PERF-3.2).
- The mail retry sweep (every 30 s) logs `mail sweep processed N` only when it had work.
- `/health/ready` answers 503 within 2 s when the database does not respond, instead of hanging.
- Uptime: point a free monitor (UptimeRobot, Better Stack) at `https://africadawah.org/health`
  (the API, through the web proxy) and `https://africadawah.org/ar` (the SSR server), every 5 minutes,
  alerting by email. The containers do not idle-stop on the VPS, so this is for outages, not warm-up.

## 5. Known limits

- **Client IPs:** requests reach the API through two proxies (Caddy, then the web server), and
  the API trusts one hop. So per-IP rate limits (login, contact form) see the web container's
  address, not the visitor's. The old shared hosting had the same shape (web → LiteSpeed →
  API). Fixing it means forwarding `X-Forwarded-For` from `src/server.ts` and trusting two hops
  in the API: a follow-up, not part of this move.
- **One VPS, two sites:** a VPS reboot or Caddy outage takes down ta3lom and Africa together.
- **Memory:** the Africa stack is capped at about 1.9 GB (MySQL 1 GB, API 512 MB, web 384 MB)
  on an 8 GB machine that also runs ta3lom.

## 6. Dry run (9 Oct 2026, in a sandbox, not on the VPS)

The real images were built from these Dockerfiles. The stack ran through `deploy.sh` behind a
Caddy on a local `edge` network.

| Check | Result |
|---|---|
| `deploy.sh init` | db, api, web healthy; `/health` → `commit abc1234`, `lastMigration 015_partner_pages.sql` |
| `edge/africa.caddy` | `caddy validate` → Valid configuration |
| through Caddy, `Host: africadawah.org` | `/ar` `/en` `/health` `/api/v1/home` `/api/v1/partners` → 200 |
| `www.africadawah.org` | 301 → `https://africadawah.org/ar` |
| privacy | from the `edge` network: `africa-api` and the db don't resolve; no host ports published |
| admin over HTTPS (internal CA) | login 201, upload 201, alt text 200, partner 201 (Arabic intact), `/files/<id>/card` 200 webp, `/admin/login` 200 |
| release a good web tag | healthy, `WEB_TAG` recorded |
| release an API image that exits | detected, rolled back to the previous tag, healthy again, exit 1 |
| SSH forced command | `init`, and a tag with shell characters, refused |
| `init` on an existing database | refused, nothing changed |
| `migrate` | `All migrations applied.`; 14 rows, no dev fixtures |
| `backup` | db dump (32 tables) + uploads archive |
