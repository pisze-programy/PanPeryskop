#!/bin/sh
set -eu
export PATH="/usr/bin:/bin:/usr/local/bin:$PATH"

REPO_DIR="${REPO_DIR:-/opt/panperyskop}"
ENV_FILE="${ENV_FILE:-$REPO_DIR/admin/vps/.env}"
LOCK_FILE="${LOCK_FILE:-/var/lock/panperyskop.lock}"

set -a
[ -f "$ENV_FILE" ] && . "$ENV_FILE" 2>/dev/null || true
set +a

# Node reads proxy vars at process start, so clear them after sourcing .env.
unset HTTPS_PROXY HTTP_PROXY ALL_PROXY https_proxy http_proxy all_proxy NODE_USE_ENV_PROXY

if [ "$#" -lt 1 ]; then
  echo "usage: no-proxy.sh <script.mjs|command> [args...]" >&2
  exit 1
fi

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
