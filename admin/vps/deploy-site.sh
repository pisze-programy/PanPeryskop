#!/bin/sh
set -eu

ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PAGES_PROJECT="${PAGES_PROJECT:-panperyskop-site}"
PAGES_BRANCH="${PAGES_BRANCH:-main}"
API_BASE="${API_BASE:-https://api.panperyskop.app}"
OUT_DIR="${OUT_DIR:-$ROOT/dist-site}"
MANIFEST_URL="https://panperyskop.app/.seo-manifest.json"
MAX_FILES=19000

OFFLINE=0
DEPLOY=0
INDEXNOW=0
PREV_MANIFEST=""

usage() {
  cat <<'USAGE'
Usage: sh admin/vps/deploy-site.sh [--offline] [--deploy] [--indexnow] [--api URL] [--out DIR]
  Default builds dist-site/ from live API and prints file count and size without deploying.
  --offline   Build without network calls.
  --deploy    Deploy dist-site/ to Cloudflare Pages (panperyskop-site).
  --indexnow  Submit changed URLs to IndexNow after --deploy.
  --api URL   Override public API base URL.
  --out DIR   Override output directory.
USAGE
}

cleanup() {
  if [ -n "$PREV_MANIFEST" ]; then
    rm -f "$PREV_MANIFEST"
  fi
}
trap cleanup EXIT

guard_host() {
  host="$(hostname -s 2>/dev/null || hostname)"
  if [ "$host" = "frog" ]; then
    echo "ERROR: Do not run static site builds on 256 MB host frog." >&2
    exit 1
  fi
}

require_value() {
  if [ "$#" -lt 2 ] || [ -z "$2" ]; then
    echo "ERROR: Missing value for $1" >&2
    exit 1
  fi
}

apply_flag() {
  SHIFT_N=1
  case "$1" in
    --offline) OFFLINE=1 ;;
    --deploy) DEPLOY=1 ;;
    --indexnow) INDEXNOW=1 ;;
    --api) require_value "$@"; API_BASE="$2"; SHIFT_N=2 ;;
    --out) require_value "$@"; OUT_DIR="$2"; SHIFT_N=2 ;;
    -h|--help) usage; exit 0 ;;
    *) echo "ERROR: Unknown option: $1" >&2; usage >&2; exit 1 ;;
  esac
}

resolve_out_dir() {
  case "$OUT_DIR" in
    /*) return 0 ;;
  esac
  OUT_DIR="$(pwd)/$OUT_DIR"
}

validate_args() {
  if [ "$INDEXNOW" -eq 1 ] && [ "$DEPLOY" -eq 0 ]; then
    echo "ERROR: --indexnow requires --deploy" >&2
    exit 1
  fi
}

fetch_prev_manifest() {
  if [ "$OFFLINE" -eq 1 ]; then return 0; fi
  PREV_MANIFEST="$(mktemp /tmp/panperyskop-prev-manifest.XXXXXX)"
  if curl -fsSL --max-time 20 "$MANIFEST_URL" -o "$PREV_MANIFEST" 2>/dev/null \
    && node -e "const m = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8')); if (m.version !== 1 || !m.entries) process.exit(1)" "$PREV_MANIFEST" 2>/dev/null; then
    return 0
  fi
  rm -f "$PREV_MANIFEST"
  PREV_MANIFEST=""
}

build_site() {
  set -- --out "$OUT_DIR" --api "$API_BASE"
  if [ "$OFFLINE" -eq 1 ]; then
    set -- "$@" --offline
  fi
  if [ -n "$PREV_MANIFEST" ]; then
    set -- "$@" --prev-manifest "$PREV_MANIFEST"
  fi
  (cd "$ROOT/backend" && npm run build:site -- "$@")
}

print_summary() {
  file_count="$(find "$OUT_DIR" -type f | wc -l | tr -d ' ')"
  dir_size="$(du -sh "$OUT_DIR" | awk '{print $1}')"
  echo "[deploy-site] out=$OUT_DIR files=$file_count size=$dir_size"
}

check_required_file() {
  if [ ! -s "$OUT_DIR/$1" ]; then
    echo "ERROR: Missing or empty required file: $OUT_DIR/$1" >&2
    exit 1
  fi
}

check_deploy_ready() {
  check_required_file "index.html"
  check_required_file "404.html"
  check_required_file "wakacje.html"
  check_required_file "tanie-loty.html"
  check_required_file "sitemap.xml"
  check_required_file "robots.txt"
  check_required_file "llms.txt"
  file_count="$(find "$OUT_DIR" -type f | wc -l | tr -d ' ')"
  if [ "$file_count" -ge "$MAX_FILES" ]; then
    echo "ERROR: File count $file_count reaches Cloudflare Pages 20,000-file cap" >&2
    exit 1
  fi
}

resolve_account_id() {
  if [ -n "${CLOUDFLARE_ACCOUNT_ID:-}" ]; then return 0; fi
  toml="$ROOT/backend/wrangler.toml"
  if [ ! -f "$toml" ]; then return 0; fi
  acct="$(sed -n 's/^[[:space:]]*account_id[[:space:]]*=[[:space:]]*"\([^"]*\)".*/\1/p' "$toml" | head -n 1)"
  if [ -n "$acct" ]; then
    CLOUDFLARE_ACCOUNT_ID="$acct"
    export CLOUDFLARE_ACCOUNT_ID
  fi
}

run_wrangler() {
  if [ -n "${WRANGLER_BIN:-}" ]; then
    "$WRANGLER_BIN" "$@"
    return 0
  fi
  local_wrangler="$ROOT/backend/node_modules/.bin/wrangler"
  if [ -x "$local_wrangler" ]; then
    "$local_wrangler" "$@"
    return 0
  fi
  npx --yes wrangler@4 "$@"
}

deploy_pages() {
  check_deploy_ready
  resolve_account_id
  run_wrangler pages deploy "$OUT_DIR" \
    --project-name="$PAGES_PROJECT" \
    --branch="$PAGES_BRANCH" \
    --commit-dirty=true
}

submit_indexnow() {
  set -- --manifest "$OUT_DIR/.seo-manifest.json" --submit
  if [ -n "$PREV_MANIFEST" ]; then
    set -- "$@" --prev "$PREV_MANIFEST"
  fi
  (cd "$ROOT/backend" && npm run indexnow:site -- "$@")
}

guard_host
while [ "$#" -gt 0 ]; do
  apply_flag "$@"
  shift "$SHIFT_N"
done
resolve_out_dir
validate_args
fetch_prev_manifest
build_site
print_summary

if [ "$DEPLOY" -eq 0 ]; then
  echo "[deploy-site] dry-run complete (pass --deploy to upload to $PAGES_PROJECT)"
  exit 0
fi

deploy_pages
if [ "$INDEXNOW" -eq 1 ]; then
  submit_indexnow
fi
