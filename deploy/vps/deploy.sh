#!/usr/bin/env bash
# deploy.sh - the one entry point for the africadawah.org stack on the VPS (README.md).
#
#   ./deploy.sh init              first install: empty database from the fresh-install SQL
#   ./deploy.sh api <tag>         release an API image   (pull, swap, wait healthy, else roll back)
#   ./deploy.sh web <tag>         release a web image    (same)
#   ./deploy.sh migrate [tag]     apply pending migrations/ (production rules; a tag = that image's)
#   ./deploy.sh backup            database dump + uploads archive into ./backups
#   ./deploy.sh status            containers and /health
#
# GitHub Actions calls it over SSH with a key whose authorized_keys line forces
#   command="/srv/africa/africa-deploy/deploy.sh"
# so the requested "api <tag>" / "web <tag>" arrives in SSH_ORIGINAL_COMMAND, and only those two
# are accepted from that path.
set -euo pipefail

cd "$(dirname "$(readlink -f "$0")")"

if [[ $# -eq 0 && -n "${SSH_ORIGINAL_COMMAND:-}" ]]; then
  read -r -a args <<<"$SSH_ORIGINAL_COMMAND"
  case "${args[0]:-}" in
    api | web) set -- "${args[@]}" ;;
    *) echo "refused: only 'api <tag>' or 'web <tag>' over SSH" >&2; exit 2 ;;
  esac
fi

dc() { docker compose "$@"; }
log() { printf '[deploy %s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die() { log "ERROR: $*" >&2; exit 1; }

require_env_files() {
  [[ -f .env ]] || die ".env missing (copy .env.example, chmod 600)"
  [[ -f api.env ]] || die "api.env missing (copy api.env.example, chmod 600)"
  docker network inspect edge >/dev/null 2>&1 || die "the shared 'edge' network is missing (/srv/edge)"
}

get_var() { grep -E "^$1=" .env | head -1 | cut -d= -f2- || true; }
set_var() {
  if grep -qE "^$1=" .env; then sed -i -E "s|^$1=.*|$1=$2|" .env; else printf '%s=%s\n' "$1" "$2" >>.env; fi
}

# Waits for a service's container to report healthy (its image HEALTHCHECK).
wait_healthy() {
  local svc=$1 deadline=$((SECONDS + ${2:-180})) id state
  while ((SECONDS < deadline)); do
    id=$(dc ps -q "$svc")
    if [[ -n "$id" ]]; then
      state=$(docker inspect -f '{{if .State.Health}}{{.State.Health.Status}}{{else}}{{.State.Status}}{{end}}' "$id")
      [[ "$state" == healthy ]] && return 0
      [[ "$state" == unhealthy || "$state" == exited ]] && return 1
    fi
    sleep 3
  done
  return 1
}

release() {
  local svc=$1 tag=${2:-}
  [[ "$tag" =~ ^[0-9a-f]{7,40}(-[0-9]+)?$ ]] || die "bad tag '$tag'"
  local var
  var=$([[ $svc == api ]] && echo API_TAG || echo WEB_TAG)
  local prev
  prev=$(get_var "$var")
  log "$svc: ${prev:-latest} -> $tag"
  set_var "$var" "$tag"
  if ! dc pull "$svc"; then
    set_var "$var" "$prev"
    die "pull failed; still on ${prev:-latest}"
  fi
  dc up -d --no-deps "$svc"
  if wait_healthy "$svc"; then
    log "$svc $tag is healthy"
    docker image prune -f >/dev/null
    return 0
  fi
  log "$svc $tag did not become healthy - last log lines:"
  dc logs --tail 40 "$svc" || true
  set_var "$var" "$prev"
  dc up -d --no-deps "$svc"
  wait_healthy "$svc" || log "rollback to ${prev:-latest} is not healthy either - check by hand"
  die "$svc rolled back to ${prev:-latest}"
}

cmd_init() {
  require_env_files
  if docker volume inspect africa_db_data >/dev/null 2>&1; then
    die "volume africa_db_data already exists - init only builds an EMPTY database. Nothing changed."
  fi
  log "pulling images"
  dc pull
  mkdir -p init
  log "copying the fresh-install SQL out of the API image"
  dc run --rm --no-deps --entrypoint cat api scripts/darafrica-production-fresh.sql >init/01-fresh.sql
  [[ -s init/01-fresh.sql ]] || die "init/01-fresh.sql is empty"
  log "starting the database (first boot imports init/01-fresh.sql)"
  dc up -d db
  wait_healthy db 300 || die "database did not become healthy"
  dc up -d api
  wait_healthy api || { dc logs --tail 60 api; die "api did not become healthy"; }
  dc up -d web
  wait_healthy web || { dc logs --tail 60 web; die "web did not become healthy"; }
  log "done - the admin is BOOTSTRAP_ADMIN_EMAIL from api.env"
  cmd_status
}

# migrate [tag]: with a tag, runs THAT image's migrations (the release that needs them), without
# touching the running API - then release it with `api <tag>`. Without one, the running image's.
cmd_migrate() {
  require_env_files
  local tag=${1:-}
  if [[ -n "$tag" ]]; then
    [[ "$tag" =~ ^[0-9a-f]{7,40}(-[0-9]+)?$ ]] || die "bad tag '$tag'"
    export API_TAG=$tag
    dc pull api
  fi
  log "applying pending migrations from api:${API_TAG:-$(get_var API_TAG)} (never migrations/dev/)"
  dc run --rm --no-deps -e ALLOW_REMOTE_MIGRATE=yes api node scripts/migrate.mjs
  if [[ -z "$tag" ]]; then
    dc restart api
    wait_healthy api || die "api not healthy after migrate"
  fi
  log "migrations applied"
}

cmd_backup() {
  require_env_files
  mkdir -p backups
  local stamp
  stamp=$(date -u +%Y%m%d-%H%M%S)
  log "dumping the database"
  dc exec -T db sh -c 'exec mysqldump -uroot -p"$MYSQL_ROOT_PASSWORD" --single-transaction --routines --triggers --no-tablespaces "$MYSQL_DATABASE"' \
    | gzip >"backups/db-$stamp.sql.gz"
  log "archiving uploads"
  dc run --rm --no-deps --entrypoint tar api czf - -C /data assets >"backups/assets-$stamp.tar.gz"
  chmod 600 backups/*-"$stamp".*
  ls -lh backups/*-"$stamp".*
}

cmd_status() {
  dc ps
  local id
  id=$(dc ps -q web)
  [[ -n "$id" ]] && docker exec "$id" node -e \
    "fetch('http://127.0.0.1:4000/health').then(r=>r.text()).then(t=>console.log('health:',t)).catch(e=>console.log('health: unreachable',e.message))" || true
}

case "${1:-}" in
  init) cmd_init ;;
  api | web) require_env_files; release "$1" "${2:-}" ;;
  migrate) cmd_migrate "${2:-}" ;;
  backup) cmd_backup ;;
  status) cmd_status ;;
  *) sed -n '2,15p' "$0"; exit 2 ;;
esac
