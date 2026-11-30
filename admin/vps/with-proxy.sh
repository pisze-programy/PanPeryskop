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
  . "$ENV_FILE"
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

export HTTPS_PROXY="$WEBSHARE_URL"
export NO_PROXY="api.panperyskop.app"
export NODE_USE_ENV_PROXY="1"
export VPS_STATE_DIR="${VPS_STATE_DIR:-/var/lib/panperyskop}"

mkdir -p "$(dirname "$LOCK_FILE")" "$VPS_STATE_DIR"

case "$1" in
  *.mjs)
    exec flock "$LOCK_FILE" node --max-old-space-size=160 "$@"
    ;;
  *)
    export NODE_OPTIONS="--max-old-space-size=160"
    exec flock "$LOCK_FILE" "$@"
    ;;
esac
