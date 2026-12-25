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

HOST_TZ=""
if [ -r /etc/timezone ]; then
  HOST_TZ=$(tr -d '[:space:]' < /etc/timezone)
fi
if [ -z "$HOST_TZ" ] && command -v timedatectl >/dev/null 2>&1; then
  HOST_TZ=$(timedatectl show -p Timezone --value 2>/dev/null | tr -d '[:space:]' || true)
fi
if [ -z "$HOST_TZ" ] && [ -L /etc/localtime ]; then
  HOST_TZ=$(readlink /etc/localtime | sed -n 's|.*/zoneinfo/||p')
fi
if [ "$HOST_TZ" != "Europe/Warsaw" ]; then
  echo "ERROR: host timezone must be Europe/Warsaw (found: ${HOST_TZ:-unknown})." >&2
  exit 1
fi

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
TMP_CRON_RAW=$(mktemp)
TMP_CRON_ERR=$(mktemp)
cleanup_cron_tmp() {
  rm -f "$TMP_CRON" "$TMP_CRON_RAW" "$TMP_CRON_ERR"
}
trap cleanup_cron_tmp EXIT

read_existing_crontab() {
  set +e
  crontab -l > "$TMP_CRON_RAW" 2> "$TMP_CRON_ERR"
  cron_status=$?
  set -e
  if [ "$cron_status" -eq 0 ]; then
    return 0
  fi
  if grep -qi "no crontab" "$TMP_CRON_ERR"; then
    : > "$TMP_CRON_RAW"
    return 0
  fi
  echo "ERROR: crontab -l failed (exit $cron_status); refusing to modify crontab:" >&2
  cat "$TMP_CRON_ERR" >&2
  exit 1
}

read_existing_crontab
awk '
  /^# BEGIN (panperyskop-holidays|PANPERYSKOP HOLIDAYS CRON)$/ && skip {
    print "ERROR: nested holidays cron BEGIN marker" > "/dev/stderr"
    failed = 1
    exit 2
  }
  /^# BEGIN (panperyskop-holidays|PANPERYSKOP HOLIDAYS CRON)$/ { skip = 1; next }
  /^# END (panperyskop-holidays|PANPERYSKOP HOLIDAYS CRON)$/ && !skip {
    print "ERROR: unexpected holidays cron END marker" > "/dev/stderr"
    failed = 1
    exit 2
  }
  /^# END (panperyskop-holidays|PANPERYSKOP HOLIDAYS CRON)$/ { skip = 0; next }
  !skip && $0 !~ /holidays-run\.sh/
  END {
    if (!failed && skip) {
      print "ERROR: unterminated holidays cron BEGIN marker" > "/dev/stderr"
      exit 2
    }
  }
' "$TMP_CRON_RAW" > "$TMP_CRON"
cat >> "$TMP_CRON" <<CRON
# BEGIN PANPERYSKOP HOLIDAYS CRON
# Host timezone verified as Europe/Warsaw: 03:00 primary, 09:00 retry
0 3 * * * $REPO_DIR/admin/vps/holidays-run.sh >> $LOGS_DIR/holidays.log 2>&1
0 9 * * * $REPO_DIR/admin/vps/holidays-run.sh --if-stale-today >> $LOGS_DIR/holidays.log 2>&1
# END PANPERYSKOP HOLIDAYS CRON
CRON
crontab "$TMP_CRON"

echo "holidays-job installed on $(hostname) (node=$(node -v))"
if [ ! -f /etc/systemd/system/panperyskop-holidays-cdn.service ]; then
  echo "INFO: run $REPO_DIR/admin/vps/setup-holidays-cdn.sh on $(hostname) to enable the local CDN service"
fi
if [ ! -f "$REPO_DIR/admin/vps/.env.holidays" ]; then
  echo "WARN: create $REPO_DIR/admin/vps/.env.holidays with BASE_URL, HOLIDAYS_VPS_TOKEN, and optional SNITCH_URL/SNITCH_TOKEN"
fi
REMOTE
