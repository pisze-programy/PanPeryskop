#!/bin/sh
set -eu

HOST="${HOST:-frog}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"

echo "== build bundles =="
node "$ROOT/admin/vps/build.mjs"

echo "== push to $HOST =="
scp -q \
  "$ROOT/backend/dist/seed-job.mjs" \
  "$ROOT/backend/dist/content-job.mjs" \
  "$ROOT/backend/dist/viator-job.mjs" \
  "$ROOT/backend/dist/cleanup-job.mjs" \
  "$ROOT/backend/dist/travel.mjs" \
  "$ROOT/admin/vps/with-proxy.sh" \
  "$ROOT/admin/vps/no-proxy.sh" \
  "$ROOT/admin/vps/route-days.sh" \
  "$ROOT/admin/vps/setup-vps.sh" \
  "$ROOT/admin/vps/ipv4-proxy.mjs" \
  "$HOST:/tmp/"
echo "pushed"

echo "== run bootstrap on $HOST (root) =="
ssh "$HOST" "sudo -n sh /tmp/setup-vps.sh"
