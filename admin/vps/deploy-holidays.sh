#!/bin/sh
set -eu

HOST="${HOST:-eve}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "== build holidays bundle =="
node "$ROOT/admin/vps/build.mjs"

echo "== push holidays job and cdn scripts to $HOST =="
scp -q \
  "$ROOT/backend/dist/holidays-job.mjs" \
  "$ROOT/admin/vps/holidays-run.sh" \
  "$ROOT/admin/vps/holidays-cdn-server.mjs" \
  "$ROOT/admin/vps/setup-holidays-cdn.sh" \
  "$HOST:/tmp/"

echo "== install holidays job on $HOST (isolated from frog and ecp services) =="
ssh "$HOST" 'sh -eu' <<'REMOTE'
REPO_DIR=/opt/panperyskop
STATE_DIR=/var/lib/panperyskop
CDN_DIR="$STATE_DIR/holidays-cdn"
LOGS_DIR="$REPO_DIR/admin/vps/logs"

[ "$(id -u)" = 0 ] || { echo "Run as root on eve."; exit 1; }

# Do not run apt-get install nodejs npm on eve; NodeSource nodejs conflicts with npm.
command -v node >/dev/null 2>&1 || { echo "Missing node binary on host."; exit 1; }
command -v flock >/dev/null 2>&1 || { echo "Missing flock binary on host."; exit 1; }
command -v timeout >/dev/null 2>&1 || { echo "Missing timeout binary on host."; exit 1; }

mkdir -p "$REPO_DIR/backend/dist" "$REPO_DIR/admin/vps" "$LOGS_DIR" "$STATE_DIR" "$CDN_DIR" /var/lock
chmod 0755 "$REPO_DIR" "$REPO_DIR/admin" "$REPO_DIR/admin/vps" "$STATE_DIR" "$CDN_DIR"
chmod -R a+rX "$CDN_DIR"

install -m 0644 /tmp/holidays-job.mjs "$REPO_DIR/backend/dist/holidays-job.mjs"
install -m 0755 /tmp/holidays-run.sh "$REPO_DIR/admin/vps/holidays-run.sh"
install -m 0755 /tmp/holidays-cdn-server.mjs "$REPO_DIR/admin/vps/holidays-cdn-server.mjs"
install -m 0755 /tmp/setup-holidays-cdn.sh "$REPO_DIR/admin/vps/setup-holidays-cdn.sh"
rm -f /tmp/holidays-job.mjs /tmp/holidays-run.sh /tmp/holidays-cdn-server.mjs /tmp/setup-holidays-cdn.sh

sh -n "$REPO_DIR/admin/vps/holidays-run.sh"
sh -n "$REPO_DIR/admin/vps/setup-holidays-cdn.sh"
node --check "$REPO_DIR/admin/vps/holidays-cdn-server.mjs"

if command -v systemctl >/dev/null 2>&1 && systemctl is-active --quiet panperyskop-holidays-cdn 2>/dev/null; then
  systemctl restart panperyskop-holidays-cdn
fi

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
crontab -l 2>/dev/null \
  | awk '/^# BEGIN panperyskop-holidays$/{skip=1; next} /^# END panperyskop-holidays$/{skip=0; next} !skip' \
  | grep -v 'holidays-run\.sh' \
  | grep -vE '^[[:space:]]*#?[[:space:]]*CRON_TZ=UTC[[:space:]]*$' \
  > "$TMP_CRON" || true
cat >> "$TMP_CRON" <<CRON
# BEGIN panperyskop-holidays
# Europe/Warsaw (Vixie cron ignores CRON_TZ): 03:00=01:00-02:00Z, 09:00=07:00-08:00Z
0 3 * * * $REPO_DIR/admin/vps/holidays-run.sh >> $LOGS_DIR/holidays.log 2>&1
0 9 * * * $REPO_DIR/admin/vps/holidays-run.sh --if-stale-today >> $LOGS_DIR/holidays.log 2>&1
# END panperyskop-holidays
CRON
crontab "$TMP_CRON"
rm -f "$TMP_CRON"

echo "holidays-job installed on $(hostname) (node=$(node -v))"
if [ ! -f /etc/systemd/system/panperyskop-holidays-cdn.service ]; then
  echo "INFO: run $REPO_DIR/admin/vps/setup-holidays-cdn.sh on $(hostname) to enable the local CDN service"
fi
if [ ! -f "$REPO_DIR/admin/vps/.env.holidays" ]; then
  echo "WARN: create $REPO_DIR/admin/vps/.env.holidays with BASE_URL, HOLIDAYS_VPS_TOKEN, and optional SNITCH_URL/SNITCH_TOKEN"
fi
REMOTE
