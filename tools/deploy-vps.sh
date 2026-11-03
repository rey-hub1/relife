#!/bin/bash
# Updates LifeOS on the VPS from this Mac, in one command:
#   1. checks that the PHP files parse,
#   2. shows what will be sent and asks before sending,
#   3. copies the files (rsync; secrets and the server's .env are never touched),
#   4. saves a database backup on the server, rebuilds the app image and restarts only the app,
#   5. waits until it is healthy, and puts the previous version back if it never is.
# The database container is not restarted, and nothing outside ~/lifeos on the server is touched.
#
#   tools/deploy-vps.sh              interactive: shows the file list, asks before sending
#   tools/deploy-vps.sh --yes        no question asked
#   tools/deploy-vps.sh --dry-run    only show what would be sent
#   tools/deploy-vps.sh --no-sync    rebuild and restart what is already on the server
#
# Everything in the working folder is sent, finished or not. Commit or stash unfinished work you do
# not want online. Host and folder can be changed with LIFEOS_VPS_HOST (default vps-aws) and
# LIFEOS_VPS_DIR (default lifeos, relative to the server's home).
set -euo pipefail

HOST="${LIFEOS_VPS_HOST:-vps-aws}"
DIR="${LIFEOS_VPS_DIR:-lifeos}"
DRY_RUN=0; ASSUME_YES=0; SYNC=1
for arg in "$@"; do
  case "$arg" in
    -n|--dry-run) DRY_RUN=1 ;;
    -y|--yes) ASSUME_YES=1 ;;
    --no-sync) SYNC=0 ;;
    -h|--help) sed -n '2,17p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "Unknown option: $arg (try --help)" >&2; exit 2 ;;
  esac
done

cd "$(dirname "$0")/.."
[ -f docker-compose.vps.yml ] && [ -f server.php ] || { echo "Run this from the LifeOS repository." >&2; exit 1; }
SSH=(ssh -o BatchMode=yes -o ConnectTimeout=15 "$HOST")

# The same allow-list the Docker image uses (.dockerignore), so only application files travel.
RSYNC=(rsync -az --prune-empty-dirs --delete
  --exclude='.DS_Store' --exclude='/config.php' --exclude='/config.test.php' --exclude='public_html/habittify/storage/*.db*'
  --include='/*.php' --include='/Dockerfile.vps' --include='/docker-compose.vps.yml' --include='/.dockerignore' --include='/.env.vps.example'
  --include='/docker/***' --include='/lib/***' --include='/public_html/***' --include='/tools/' --include='/tools/*.php'
  --exclude='*')

if [ "$SYNC" = 1 ]; then
  echo "1/5 Checking PHP syntax..."
  bad=0
  while IFS= read -r file; do
    php -l "$file" >/dev/null 2>&1 || { echo "  syntax error in $file" >&2; php -l "$file" 2>&1 | head -2 >&2; bad=1; }
  done < <(find . -name '*.php' -not -path './node_modules/*' -not -path './tests/*' -not -path './graphify-out/*' -not -path './mcp/*')
  [ "$bad" = 0 ] || { echo "Nothing was sent. Fix the errors above first." >&2; exit 1; }

  echo "2/5 What would change on $HOST:~/$DIR"
  changes="$("${RSYNC[@]}" -n -i . "$HOST:$DIR/" | grep -E '^(<f|\*deleting)' || true)"
  count=$(printf '%s' "$changes" | grep -c . || true)
  if [ "$count" = 0 ]; then echo "  no file differs from the server."; else
    printf '%s\n' "$changes" | head -25 | sed 's/^/  /'
    [ "$count" -le 25 ] || echo "  ... and $((count - 25)) more"
    echo "  $count file(s) in total."
  fi
  [ "$DRY_RUN" = 0 ] || { echo "Dry run: nothing was sent."; exit 0; }
  if [ "$ASSUME_YES" = 0 ] && [ -t 0 ]; then
    read -r -p "Send these and restart LifeOS on $HOST? [y/N] " answer
    [[ "$answer" =~ ^[Yy]$ ]] || { echo "Cancelled."; exit 1; }
  fi
  echo "3/5 Sending files..."
  "${RSYNC[@]}" . "$HOST:$DIR/"
else
  [ "$DRY_RUN" = 0 ] || { echo "Dry run: --no-sync sends nothing; it would only rebuild on the server."; exit 0; }
  echo "1-3/5 Skipping the file copy (--no-sync)."
fi

echo "4/5 Backing up the database, rebuilding and restarting the app..."
"${SSH[@]}" "DIR='$DIR' bash -s" <<'REMOTE'
set -euo pipefail
cd "$HOME/$DIR"
COMPOSE="docker compose -f docker-compose.vps.yml"

# Database backup first: a failed backup stops the update.
umask 077
mkdir -p "$HOME/backups/lifeos"
OUT="$HOME/backups/lifeos/lifeos-$(date +%Y%m%d-%H%M%S).sql.gz"
docker exec lifeos-db pg_dump -U lifeos -d lifeos --no-owner --no-privileges | gzip -6 > "$OUT"
gzip -t "$OUT"
[ "$(stat -c %s "$OUT")" -gt 2000 ] || { echo "  backup looks empty, stopping" >&2; exit 1; }
echo "  backup: $OUT ($(du -h "$OUT" | cut -f1))"
ls -1t "$HOME"/backups/lifeos/lifeos-*.sql.gz | tail -n +15 | xargs -r rm -f   # keep the newest 14

# Keep the running image so a bad build can be undone.
docker tag lifeos-pg:latest lifeos-pg:previous 2>/dev/null || true
$COMPOSE build --quiet app
$COMPOSE up -d app >/dev/null

wait_healthy() {
  for _ in $(seq 1 45); do
    [ "$(docker inspect -f '{{.State.Health.Status}}' lifeos-app 2>/dev/null)" = healthy ] && return 0
    sleep 2
  done
  return 1
}
if wait_healthy; then
  echo "  lifeos-app is healthy: $(curl -s -o /dev/null -m 10 -w 'login page HTTP %{http_code}' http://127.0.0.1:8081/login.php)"
else
  echo "  lifeos-app did not become healthy. Last log lines:" >&2
  docker logs --tail 25 lifeos-app >&2 || true
  echo "  Putting the previous version back..." >&2
  docker tag lifeos-pg:previous lifeos-pg:latest
  $COMPOSE up -d --no-build app >/dev/null
  if wait_healthy; then echo "  Previous version is running again. The new one was NOT deployed." >&2
  else echo "  Still unhealthy. The database backup above can be restored; ask for help." >&2; fi
  exit 1
fi
REMOTE

echo "5/5 Done. Habit sync schedule and the other containers were not touched."
"${SSH[@]}" 'docker ps --format "  {{.Names}}: {{.Status}}" | sort'
