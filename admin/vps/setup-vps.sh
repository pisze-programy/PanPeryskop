#!/bin/sh
set -eu

DEPLOY_USER="${DEPLOY_USER:-frog}"
REPO_DIR=/opt/panperyskop
STATE_DIR=/var/lib/panperyskop
ENV_FILE="$REPO_DIR/admin/vps/.env"
LOGS_DIR="$REPO_DIR/admin/vps/logs"

stamp() { date '+%F %T'; }
say() { echo "[$(stamp)] $*"; }

[ "$(id -u)" = 0 ] || { echo "Run this script as root or via sudo."; exit 1; }

if command -v apk >/dev/null 2>&1; then
  apk add --no-cache nodejs npm imagemagick ffmpeg curl bash
elif command -v apt-get >/dev/null 2>&1; then
  apt-get update -y && apt-get install -y nodejs npm imagemagick ffmpeg curl
else
  say "WARN: unknown package manager, skipping package install"
fi
say "packages ready (node=$(node -v 2>/dev/null || echo '?'))"

mkdir -p /etc/sudoers.d
if ! grep -qs "$DEPLOY_USER" /etc/sudoers.d/10-panperyskop 2>/dev/null; then
  echo "$DEPLOY_USER ALL=(ALL) NOPASSWD:ALL" > /etc/sudoers.d/10-panperyskop
  chmod 440 /etc/sudoers.d/10-panperyskop
  say "sudoers configured ($DEPLOY_USER)"
else
  say "sudoers already configured"
fi

SRC_TMP="${SRC_TMP:-/tmp}"
mkdir -p "$REPO_DIR/backend/dist" "$REPO_DIR/admin/vps" "$REPO_DIR/admin/seed" "$LOGS_DIR" "$STATE_DIR" /var/lock

install -m 0644 "$SRC_TMP/seed-job.mjs"    "$REPO_DIR/backend/dist/seed-job.mjs"
install -m 0644 "$SRC_TMP/content-job.mjs" "$REPO_DIR/backend/dist/content-job.mjs"
install -m 0644 "$SRC_TMP/viator-job.mjs"  "$REPO_DIR/backend/dist/viator-job.mjs"
install -m 0644 "$SRC_TMP/cleanup-job.mjs" "$REPO_DIR/backend/dist/cleanup-job.mjs"
install -m 0644 "$SRC_TMP/travel.mjs"      "$REPO_DIR/backend/dist/travel.mjs"
install -m 0755 "$SRC_TMP/with-proxy.sh"   "$REPO_DIR/admin/vps/with-proxy.sh"
install -m 0755 "$SRC_TMP/no-proxy.sh"     "$REPO_DIR/admin/vps/no-proxy.sh"
install -m 0755 "$SRC_TMP/route-days.sh"   "$REPO_DIR/admin/vps/route-days.sh"
install -m 0755 "$SRC_TMP/setup-vps.sh"    "$REPO_DIR/admin/vps/setup-vps.sh"
install -m 0644 "$SRC_TMP/ipv4-proxy.mjs"  "$REPO_DIR/admin/vps/ipv4-proxy.mjs"
# Free tmpfs RAM on the 256 MB host right after install.
rm -f \
  "$SRC_TMP/seed-job.mjs" \
  "$SRC_TMP/content-job.mjs" \
  "$SRC_TMP/viator-job.mjs" \
  "$SRC_TMP/cleanup-job.mjs" \
  "$SRC_TMP/travel.mjs" \
  "$SRC_TMP/with-proxy.sh" \
  "$SRC_TMP/no-proxy.sh" \
  "$SRC_TMP/route-days.sh" \
  "$SRC_TMP/setup-vps.sh" \
  "$SRC_TMP/ipv4-proxy.mjs"
say "bundles and scripts installed in $REPO_DIR"

# Stop the retired 24/7 seed consumer daemon so it does not hold RAM on the 256 MB host.
pkill -f 'backend/dist/seed-consumer\.mjs' 2>/dev/null || true

rm -f \
  "$REPO_DIR/backend/dist/seed-consumer.mjs" \
  "$REPO_DIR/backend/dist/kup-warm.mjs" \
  "$REPO_DIR/backend/dist/awin-warm.mjs" \
  "$REPO_DIR/backend/dist/vps-seed.mjs" \
  "$REPO_DIR/admin/vps/consumer.sh" \
  "$REPO_DIR/admin/vps/consumer-ensure.sh" \
  "$REPO_DIR/admin/vps/orchestrator.sh" \
  "$REPO_DIR/admin/vps/watchdog.sh" \
  "$REPO_DIR/admin/vps/watchdog.s" \
  "$REPO_DIR/admin/vps/select-exit-node.sh" \
  "$REPO_DIR/admin/vps/fetch-cinemas.mts" \
  "$REPO_DIR/admin/src/seed-ingest.mjs"
rm -rf "$REPO_DIR/admin/src/seed"
say "legacy daemon and warm files removed"

TMP_CRON=$(mktemp)
crontab -l 2>/dev/null | grep -vE 'panperyskop|vps-seed\.mjs|seed-consumer\.mjs|(kup-warm|awin-warm|travel|consumer-ensure|route-days|seed-job|content-job|viator-job|cleanup-job|with-proxy|no-proxy)\.(mjs|sh)' > "$TMP_CRON" || true

printf '%s\n' "0 2 * * * $REPO_DIR/admin/vps/with-proxy.sh $REPO_DIR/backend/dist/seed-job.mjs --mode=proxy >> $LOGS_DIR/seed-proxy.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "45 2 * * * $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/seed-job.mjs --mode=direct >> $LOGS_DIR/seed-direct.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "15 3 * * * $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/seed-job.mjs --mode=reconcile >> $LOGS_DIR/seed-reconcile.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "30 4 * * * $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/cleanup-job.mjs >> $LOGS_DIR/cleanup.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "10 */2 * * * $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/content-job.mjs >> $LOGS_DIR/content.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "0 11 * * * $REPO_DIR/admin/vps/with-proxy.sh $REPO_DIR/backend/dist/travel.mjs --provider=route-days >> $LOGS_DIR/travel-route-days.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "10 0 * * 1 $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/travel.mjs --provider=espn >> $LOGS_DIR/travel-espn.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "25 0 * * 1 $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/travel.mjs --provider=worldsmarathons >> $LOGS_DIR/travel-wm.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "35 0 * * 1 $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/travel.mjs --provider=maratonypolskie >> $LOGS_DIR/travel-mp.log 2>&1" >> "$TMP_CRON"
printf '%s\n' "40 3 * * 1 $REPO_DIR/admin/vps/no-proxy.sh $REPO_DIR/backend/dist/viator-job.mjs >> $LOGS_DIR/viator.log 2>&1" >> "$TMP_CRON"

crontab "$TMP_CRON"
rm -f "$TMP_CRON"
say "crontab installed (serialized one-shot jobs, no daemon)"

if [ -f "$ENV_FILE" ]; then
  say "env file found ($ENV_FILE)"
else
  say "WARN: $ENV_FILE is missing; upload BASE_URL, ADMIN_SECRET, SEED_VPS_TOKEN, WEBSHARE_URL, and optional keys (REDIRECT_SIGNING_SECRET, STAY22_AID, VIATOR_API_KEY, provider tokens)"
fi

sh -n "$REPO_DIR/admin/vps/with-proxy.sh" \
  && sh -n "$REPO_DIR/admin/vps/no-proxy.sh" \
  && sh -n "$REPO_DIR/admin/vps/route-days.sh" \
  && say "shell scripts valid"

cat <<'SUMMARY'

=== PanPeryskop VPS ready ===
All heavy jobs run as serialized one-shot cron tasks through /var/lock/panperyskop.lock.
No 24/7 daemon runs on this host.
Local staging state lives in /var/lib/panperyskop/state.sqlite.
Logs live in /opt/panperyskop/admin/vps/logs/.
SUMMARY
