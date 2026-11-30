#!/bin/sh
set -eu
export PATH="/usr/bin:/bin:/usr/local/bin:$PATH"

REPO_DIR="${REPO_DIR:-/opt/panperyskop}"
ENV_FILE="${ENV_FILE:-$REPO_DIR/admin/vps/.env}"
LOCK_FILE="${LOCK_FILE:-/var/lock/panperyskop.lock}"

set -a
[ -f "$ENV_FILE" ] && . "$ENV_FILE" 2>/dev/null || true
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
