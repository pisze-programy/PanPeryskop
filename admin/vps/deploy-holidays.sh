#!/bin/sh
set -eu

HOST="${HOST:-eve}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "== build holidays bundle =="
node "$ROOT/admin/vps/build.mjs"

echo "== push holidays job to $HOST =="
scp -q \
  "$ROOT/backend/dist/holidays-job.mjs" \
  "$ROOT/admin/vps/holidays-run.sh" \
  "$HOST:/tmp/"

echo "== install holidays job on $HOST (isolated from frog and ecp services) =="
ssh "$HOST" 'sh -eu' <<'REMOTE'
REPO_DIR=/opt/panperyskop
STATE_DIR=/var/lib/panperyskop
LOGS_DIR="$REPO_DIR/admin/vps/logs"

[ "$(id -u)" = 0 ] || { echo "Run as root on eve."; exit 1; }

# Do not run apt-get install nodejs npm on eve; NodeSource nodejs conflicts with npm.
command -v node >/dev/null 2>&1 || { echo "Missing node binary on host."; exit 1; }
command -v flock >/dev/null 2>&1 || { echo "Missing flock binary on host."; exit 1; }
command -v timeout >/dev/null 2>&1 || { echo "Missing timeout binary on host."; exit 1; }

mkdir -p "$REPO_DIR/backend/dist" "$REPO_DIR/admin/vps" "$LOGS_DIR" "$STATE_DIR" /var/lock

install -m 0644 /tmp/holidays-job.mjs "$REPO_DIR/backend/dist/holidays-job.mjs"
install -m 0755 /tmp/holidays-run.sh "$REPO_DIR/admin/vps/holidays-run.sh"
rm -f /tmp/holidays-job.mjs /tmp/holidays-run.sh

sh -n "$REPO_DIR/admin/vps/holidays-run.sh"

cat >/etc/logrotate.d/panperyskop-holidays <<'LOGROTATE'
/opt/panperyskop/admin/vps/logs/holidays.log {
  daily
  rotate 7
  maxsize 10M
  compress
  delaycompress
  missingok
  notifempty
  copytruncate
}
LOGROTATE
chmod 0644 /etc/logrotate.d/panperyskop-holidays

TMP_CRON=$(mktemp)
crontab -l 2>/dev/null | grep -v 'holidays-run\.sh' > "$TMP_CRON" || true
printf '%s\n' "20 4 * * * $REPO_DIR/admin/vps/holidays-run.sh >> $LOGS_DIR/holidays.log 2>&1" >> "$TMP_CRON"
crontab "$TMP_CRON"
rm -f "$TMP_CRON"

echo "holidays-job installed on $(hostname) (node=$(node -v))"
if [ ! -f "$REPO_DIR/admin/vps/.env.holidays" ]; then
  echo "WARN: create $REPO_DIR/admin/vps/.env.holidays with BASE_URL, HOLIDAYS_VPS_TOKEN, and optional SNITCH_URL/SNITCH_TOKEN"
fi
REMOTE
