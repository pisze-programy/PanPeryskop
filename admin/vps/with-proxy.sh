#!/bin/sh
set -eu
export PATH="$PATH:/usr/local/bin:/usr/bin:/bin"

REPO_DIR="${REPO_DIR:-/opt/panperyskop}"
ENV_FILE="${ENV_FILE:-$REPO_DIR/admin/vps/.env}"
LOCK_FILE="${LOCK_FILE:-/var/lock/panperyskop.lock}"

if [ -f "$ENV_FILE" ] && [ ! -r "$ENV_FILE" ]; then
  echo "WARN: $ENV_FILE exists but is not readable by $(id -un); run with sudo" >&2
fi
set -a
if [ -r "$ENV_FILE" ]; then
  case "$ENV_FILE" in
    */*) . "$ENV_FILE" ;;
    *) . "./$ENV_FILE" ;;
  esac
fi
set +a

if [ -z "${WEBSHARE_URL:-}" ]; then
  echo "WEBSHARE_URL is not set in $ENV_FILE" >&2
  exit 1
fi
if [ "$#" -lt 1 ]; then
  echo "usage: with-proxy.sh <script.mjs|command> [args...]" >&2
  exit 1
fi

MIN_MEM_MB="${MIN_MEM_MB:-64}"

check_mem_headroom() {
  if [ "${IGNORE_MEM_CHECK:-0}" = "1" ]; then return 0; fi
  if [ ! -r /proc/meminfo ]; then return 0; fi
  avail_kb=$(awk '/^MemAvailable:/ { print $2; exit }' /proc/meminfo)
  if [ -z "$avail_kb" ]; then return 0; fi
  if [ "$avail_kb" -ge $((MIN_MEM_MB * 1024)) ]; then return 0; fi
  echo "WARN: MemAvailable $((avail_kb / 1024)) MB < ${MIN_MEM_MB} MB; skipping $1" >&2
  exit 0
}

check_mem_headroom "$1"

# Undici gives lowercase proxy vars precedence over uppercase ones.
unset https_proxy http_proxy HTTP_PROXY ALL_PROXY all_proxy no_proxy
export HTTPS_PROXY="$WEBSHARE_URL"
export NO_PROXY="api.panperyskop.app,.algolia.net,.algolianet.com"
export NODE_USE_ENV_PROXY="1"
export VPS_STATE_DIR="${VPS_STATE_DIR:-/var/lib/panperyskop}"

mkdir -p "$(dirname "$LOCK_FILE")" "$VPS_STATE_DIR"

MAX_OLD_SPACE_MB="${MAX_OLD_SPACE_MB:-96}"

case "$1" in
  *.mjs)
    exec flock "$LOCK_FILE" node --max-old-space-size="$MAX_OLD_SPACE_MB" "$@"
    ;;
  *)
    export NODE_OPTIONS="--max-old-space-size=$MAX_OLD_SPACE_MB"
    exec flock "$LOCK_FILE" "$@"
    ;;
esac
