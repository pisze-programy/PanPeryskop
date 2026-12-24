#!/bin/sh
set -eu
umask 022
export PATH="$PATH:/usr/local/bin:/usr/bin:/bin"

REPO_DIR="${REPO_DIR:-/opt/panperyskop}"
ENV_FILE="${ENV_FILE:-$REPO_DIR/admin/vps/.env.holidays}"
LOCK_FILE="${LOCK_FILE:-/var/lock/panperyskop-holidays.lock}"
STATE_DIR="${VPS_STATE_DIR:-/var/lib/panperyskop}"
MAX_OLD_SPACE_MB="${MAX_OLD_SPACE_MB:-192}"
MIN_MEM_MB="${MIN_MEM_MB:-320}"
TIMEOUT_SEC="${TIMEOUT_SEC:-14400}"

CLI_SKIP_IF_TODAY=0
consume_wrapper_arg() {
  if [ "$1" = "--if-stale-today" ]; then
    CLI_SKIP_IF_TODAY=1
    return 0
  fi
  return 1
}

arg_count=$#
arg_idx=0
while [ "$arg_idx" -lt "$arg_count" ]; do
  arg="$1"
  shift
  arg_idx=$((arg_idx + 1))
  consume_wrapper_arg "$arg" || set -- "$@" "$arg"
done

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

HOLIDAYS_CDN_MODE="${HOLIDAYS_CDN_MODE:-local}"
HOLIDAYS_CDN_DIR="${HOLIDAYS_CDN_DIR:-${HOLIDAYS_CDN_LOCAL_DIR:-/var/lib/panperyskop/holidays-cdn}}"
HOLIDAYS_SKIP_IMAGE_HEAD="${HOLIDAYS_SKIP_IMAGE_HEAD:-0}"
HOLIDAYS_IMAGE_HEAD_BUDGET="${HOLIDAYS_IMAGE_HEAD_BUDGET:-1000}"
HOLIDAYS_SKIP_IF_TODAY="${HOLIDAYS_SKIP_IF_TODAY:-0}"
if [ "$CLI_SKIP_IF_TODAY" = "1" ]; then
  HOLIDAYS_SKIP_IF_TODAY=1
fi
export HOLIDAYS_CDN_MODE HOLIDAYS_CDN_DIR HOLIDAYS_IMAGE_HEAD_BUDGET

fix_cdn_permissions() {
  if [ "${HOLIDAYS_CDN_MODE:-}" = "local" ] && [ -n "${HOLIDAYS_CDN_DIR:-}" ] && [ -d "$HOLIDAYS_CDN_DIR" ]; then
    chmod -R a+rX "$HOLIDAYS_CDN_DIR" 2>/dev/null || true
  fi
}
trap fix_cdn_permissions EXIT

read_local_manifest_json() {
  if [ -r "$HOLIDAYS_CDN_DIR/manifest.json" ]; then
    cat "$HOLIDAYS_CDN_DIR/manifest.json"
    return 0
  fi
  if [ -r "$HOLIDAYS_CDN_DIR/manifest.json.gz" ]; then
    gzip -dc "$HOLIDAYS_CDN_DIR/manifest.json.gz" 2>/dev/null || true
    return 0
  fi
  return 1
}

read_degraded_marker_gen() {
  marker_file="$HOLIDAYS_CDN_DIR/.v2-degraded-gen"
  if [ ! -r "$marker_file" ]; then return 0; fi
  tr -d '[:space:]' < "$marker_file" 2>/dev/null || true
}

epoch_to_warsaw_date() {
  epoch_sec="$1"
  TZ=Europe/Warsaw date -d "@$epoch_sec" +%Y-%m-%d 2>/dev/null \
    || TZ=Europe/Warsaw date -r "$epoch_sec" +%Y-%m-%d 2>/dev/null \
    || true
}

parse_manifest_status() {
  awk '
    function utc_to_epoch(y, m, d, hh, mm, ss,    era, yoe, doy, doe, days) {
      if (m <= 2) y--
      era = int((y >= 0 ? y : y - 399) / 400)
      yoe = y - era * 400
      doy = int((153 * (m + (m > 2 ? -3 : 9)) + 2) / 5) + d - 1
      doe = yoe * 365 + int(yoe / 4) - int(yoe / 100) + doy
      days = era * 146097 + doe - 719468
      return days * 86400 + hh * 3600 + mm * 60 + ss
    }
    function epoch_from_gen(val) {
      if (!match(val, /^[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]T[0-9][0-9][0-9][0-9][0-9][0-9]Z/)) {
        return ""
      }
      return sprintf("%.0f", utc_to_epoch(substr(val, 1, 4) + 0, substr(val, 5, 2) + 0, substr(val, 7, 2) + 0, substr(val, 10, 2) + 0, substr(val, 12, 2) + 0, substr(val, 14, 2) + 0))
    }
    function epoch_from_updated_at(val,    num) {
      if (match(val, /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T[0-9][0-9]:[0-9][0-9]:[0-9][0-9](\.[0-9]+)?Z$/)) {
        return sprintf("%.0f", utc_to_epoch(substr(val, 1, 4) + 0, substr(val, 6, 2) + 0, substr(val, 9, 2) + 0, substr(val, 12, 2) + 0, substr(val, 15, 2) + 0, substr(val, 18, 2) + 0))
      }
      if (val !~ /^[0-9]+$/) return ""
      num = val + 0
      if (num >= 100000000000) return sprintf("%.0f", int(num / 1000))
      if (num >= 100000000) return sprintf("%.0f", num)
      return ""
    }
    function date_from_gen(val) {
      if (match(val, /^[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]$/) || match(val, /^[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][^0-9]/)) {
        return substr(val, 1, 4) "-" substr(val, 5, 2) "-" substr(val, 7, 2)
      }
      if (match(val, /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/)) {
        return substr(val, 1, 10)
      }
      return ""
    }
    function date_from_updated_at(val) {
      if (match(val, /^[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]/)) {
        return substr(val, 1, 10)
      }
      return ""
    }
    function extract_json_field(text, pattern, prefix_re,    val) {
      if (!match(text, pattern)) return ""
      val = substr(text, RSTART, RLENGTH)
      sub(prefix_re, "", val)
      return val
    }
    { buf = buf $0 " " }
    END {
      if (buf !~ /^[ \t\r\n]*\{.*\}[ \t\r\n]*$/) {
        printf "unknown - - -\n"
        exit
      }
      enabled = extract_json_field(buf, "\"enabled\"[ \t\r\n]*:[ \t\r\n]*(true|false)", "^\"enabled\"[ \t\r\n]*:[ \t\r\n]*")
      if (enabled == "") enabled = "unknown"
      gen = extract_json_field(buf, "\"gen\"[ \t\r\n]*:[ \t\r\n]*\"[^\"]*\"", "^\"gen\"[ \t\r\n]*:[ \t\r\n]*\"")
      sub(/"$/, "", gen)
      if (gen !~ /^[A-Za-z0-9._-]+$/) gen = "-"
      updated = extract_json_field(buf, "\"updatedAt\"[ \t\r\n]*:[ \t\r\n]*(\"[^\"]*\"|[0-9]+)", "^\"updatedAt\"[ \t\r\n]*:[ \t\r\n]*")
      gsub(/"/, "", updated)
      pub_epoch = epoch_from_gen(gen)
      pub_date = (pub_epoch == "") ? date_from_gen(gen) : ""
      if (pub_epoch == "" && pub_date == "") pub_epoch = epoch_from_updated_at(updated)
      if (pub_epoch == "" && pub_date == "") pub_date = date_from_updated_at(updated)
      if (pub_epoch == "") pub_epoch = "-"
      if (pub_date == "") pub_date = "-"
      printf "%s %s %s %s\n", enabled, pub_epoch, pub_date, gen
    }
  '
}

skip_if_published_today() {
  if [ "$HOLIDAYS_SKIP_IF_TODAY" != "1" ]; then return 0; fi
  manifest_json=$(read_local_manifest_json) || return 0
  if [ -z "$manifest_json" ]; then return 0; fi
  manifest_meta=$(printf '%s\n' "$manifest_json" | parse_manifest_status)
  manifest_enabled="unknown"
  manifest_epoch="-"
  manifest_date="-"
  manifest_gen="-"
  IFS=' ' read -r manifest_enabled manifest_epoch manifest_date manifest_gen <<EOF || true
$manifest_meta
EOF
  if [ "$manifest_enabled" != "true" ] || [ "$manifest_gen" = "-" ]; then return 0; fi
  if [ "$manifest_epoch" != "-" ]; then
    manifest_date=$(epoch_to_warsaw_date "$manifest_epoch")
  fi
  today_warsaw=$(TZ=Europe/Warsaw date +%Y-%m-%d)
  if [ "$manifest_date" != "$today_warsaw" ]; then return 0; fi
  degraded_gen=$(read_degraded_marker_gen)
  if [ -n "$degraded_gen" ] && [ "$degraded_gen" = "$manifest_gen" ]; then
    echo "[holidays-run] $(date -u +%Y-%m-%dT%H:%M:%SZ) retry: today's manifest is degraded (date=$manifest_date gen=$manifest_gen)"
    return 0
  fi
  echo "[holidays-run] $(date -u +%Y-%m-%dT%H:%M:%SZ) skip: manifest already published today Europe/Warsaw (date=$manifest_date gen=$manifest_gen)"
  exit 0
}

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

skip_if_published_today
check_mem_headroom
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
