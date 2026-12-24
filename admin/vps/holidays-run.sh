#!/bin/sh
set -eu
export PATH="$PATH:/usr/local/bin:/usr/bin:/bin"

REPO_DIR="${REPO_DIR:-/opt/panperyskop}"
ENV_FILE="${ENV_FILE:-$REPO_DIR/admin/vps/.env.holidays}"
LOCK_FILE="${LOCK_FILE:-/var/lock/panperyskop-holidays.lock}"
STATE_DIR="${VPS_STATE_DIR:-/var/lib/panperyskop}"
MAX_OLD_SPACE_MB="${MAX_OLD_SPACE_MB:-192}"
MIN_MEM_MB="${MIN_MEM_MB:-320}"
TIMEOUT_SEC="${TIMEOUT_SEC:-10800}"

if [ ! -r "$ENV_FILE" ]; then
  echo "ERROR: $ENV_FILE is missing or not readable" >&2
  exit 1
fi

set -a
case "$ENV_FILE" in
  */*) . "$ENV_FILE" ;;
  *) . "./$ENV_FILE" ;;
esac
set +a

unset HTTPS_PROXY HTTP_PROXY ALL_PROXY https_proxy http_proxy all_proxy NODE_USE_ENV_PROXY

send_failure_alert() {
  code="$1"
  reason="${2:-job_exit}"
  if [ -z "${SNITCH_URL:-}" ] || [ -z "${SNITCH_TOKEN:-}" ]; then return 0; fi
  curl -fsS -m 10 -X POST "${SNITCH_URL%/}/v1/report" \
    -H "Authorization: Bearer $SNITCH_TOKEN" \
    -H "Content-Type: application/json" \
    -d "{\"source\":\"panperyskop/holidays/cron\",\"status\":\"failed\",\"notify\":\"always\",\"data\":{\"exitCode\":$code,\"reason\":\"$reason\"}}" \
    >/dev/null 2>&1 || true
}

check_mem_headroom() {
  if [ "${IGNORE_MEM_CHECK:-0}" = "1" ]; then return 0; fi
  if [ ! -r /proc/meminfo ]; then return 0; fi
  avail_kb=$(awk '/^MemAvailable:/ { print $2; exit }' /proc/meminfo)
  if [ -z "$avail_kb" ]; then return 0; fi
  if [ "$avail_kb" -ge $((MIN_MEM_MB * 1024)) ]; then return 0; fi
  avail_mb=$((avail_kb / 1024))
  echo "ERROR: MemAvailable ${avail_mb} MB < ${MIN_MEM_MB} MB; aborting holidays-job" >&2
  send_failure_alert 75 "low_memory_${avail_mb}MB"
  exit 75
}

check_mem_headroom
HOLIDAYS_CDN_MODE="${HOLIDAYS_CDN_MODE:-local}"
HOLIDAYS_CDN_DIR="${HOLIDAYS_CDN_DIR:-/var/lib/panperyskop/holidays-cdn}"
HOLIDAYS_SKIP_IMAGE_HEAD="${HOLIDAYS_SKIP_IMAGE_HEAD:-0}"
HOLIDAYS_IMAGE_HEAD_BUDGET="${HOLIDAYS_IMAGE_HEAD_BUDGET:-1000}"
export HOLIDAYS_CDN_MODE HOLIDAYS_CDN_DIR HOLIDAYS_IMAGE_HEAD_BUDGET
mkdir -p "$(dirname "$LOCK_FILE")" "$STATE_DIR"
if [ "$HOLIDAYS_CDN_MODE" = "local" ]; then
  mkdir -p "$HOLIDAYS_CDN_DIR"
  chmod 0755 "$STATE_DIR" "$HOLIDAYS_CDN_DIR"
fi
export VPS_STATE_DIR="$STATE_DIR"

RUN_CMD="nice -n 19 ionice -c 3"
if command -v choom >/dev/null 2>&1; then
  RUN_CMD="choom -n +500 -- $RUN_CMD"
fi

EXTRA_ARGS=""
if [ "$HOLIDAYS_SKIP_IMAGE_HEAD" = "1" ]; then
  EXTRA_ARGS="--skip-image-head"
fi

set +e
flock -n "$LOCK_FILE" timeout "$TIMEOUT_SEC" $RUN_CMD \
  node --max-old-space-size="$MAX_OLD_SPACE_MB" \
  "$REPO_DIR/backend/dist/holidays-job.mjs" $EXTRA_ARGS "$@"
status=$?
set -e

if [ "$status" -ne 0 ]; then
  echo "ERROR: holidays-job exited with status $status" >&2
  send_failure_alert "$status"
  exit "$status"
fi

if [ "$HOLIDAYS_CDN_MODE" = "local" ] && [ -d "$HOLIDAYS_CDN_DIR" ]; then
  chmod -R a+rX "$HOLIDAYS_CDN_DIR"
fi
