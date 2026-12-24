#!/bin/sh
set -eu

REPO_DIR="${REPO_DIR:-/opt/panperyskop}"
CDN_DIR="${HOLIDAYS_CDN_DIR:-/var/lib/panperyskop/holidays-cdn}"
CDN_HOST="${HOLIDAYS_CDN_HOST:-127.0.0.1}"
CDN_PORT="${HOLIDAYS_CDN_PORT:-8788}"
CDN_MAX_GUNZIP="${HOLIDAYS_CDN_MAX_GUNZIP:-8}"
SERVICE_NAME="panperyskop-holidays-cdn"
UNIT_PATH="/etc/systemd/system/${SERVICE_NAME}.service"
SRC_SCRIPT="${SRC_SCRIPT:-$REPO_DIR/admin/vps/holidays-cdn-server.mjs}"
DEST_SCRIPT="$REPO_DIR/admin/vps/holidays-cdn-server.mjs"

[ "$(id -u)" = 0 ] || { echo "Run this script as root on eve." >&2; exit 1; }

command -v node >/dev/null 2>&1 || { echo "Missing node binary." >&2; exit 1; }
command -v systemctl >/dev/null 2>&1 || { echo "Missing systemctl binary." >&2; exit 1; }

mkdir -p "$REPO_DIR/admin/vps" "$CDN_DIR"
chmod 0755 "$REPO_DIR" "$REPO_DIR/admin" "$REPO_DIR/admin/vps" "$(dirname "$CDN_DIR")" "$CDN_DIR"
chmod -R a+rX "$CDN_DIR"

if [ -f /tmp/holidays-cdn-server.mjs ]; then
  install -m 0755 /tmp/holidays-cdn-server.mjs "$DEST_SCRIPT"
  rm -f /tmp/holidays-cdn-server.mjs
elif [ "$SRC_SCRIPT" != "$DEST_SCRIPT" ] && [ -f "$SRC_SCRIPT" ]; then
  install -m 0755 "$SRC_SCRIPT" "$DEST_SCRIPT"
elif [ ! -f "$DEST_SCRIPT" ]; then
  echo "ERROR: missing $DEST_SCRIPT (copy holidays-cdn-server.mjs first)" >&2
  exit 1
else
  chmod 0755 "$DEST_SCRIPT"
fi

node --check "$DEST_SCRIPT"

cat >"$UNIT_PATH" <<EOF
[Unit]
Description=PanPeryskop Holidays Static CDN Server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
DynamicUser=yes
Environment=PORT=${CDN_PORT}
Environment=HOLIDAYS_CDN_HOST=${CDN_HOST}
Environment=HOLIDAYS_CDN_DIR=${CDN_DIR}
Environment=HOLIDAYS_CDN_MAX_GUNZIP=${CDN_MAX_GUNZIP}
ExecStart=/usr/bin/env node --max-old-space-size=48 ${DEST_SCRIPT}
Restart=on-failure
RestartSec=5
MemoryMax=96M
CPUQuota=50%
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
ProtectHome=yes
ReadOnlyPaths=${CDN_DIR}
PrivateDevices=yes
ProtectKernelTunables=yes
ProtectKernelModules=yes
ProtectControlGroups=yes
RestrictAddressFamilies=AF_INET AF_INET6

[Install]
WantedBy=multi-user.target
EOF

chmod 0644 "$UNIT_PATH"
systemctl daemon-reload
systemctl enable "${SERVICE_NAME}.service"
systemctl restart "${SERVICE_NAME}.service"

if command -v curl >/dev/null 2>&1; then
  sleep 1
  curl -fsS "http://${CDN_HOST}:${CDN_PORT}/healthz" >/dev/null \
    && echo "${SERVICE_NAME} healthy on http://${CDN_HOST}:${CDN_PORT}"
fi

cat <<EOF

=== Cloudflared Ingress Rule ===
Add this rule above the catch-all entry in /etc/cloudflared/config.yml:

ingress:
  - hostname: holidays-cdn.panperyskop.app
    service: http://${CDN_HOST}:${CDN_PORT}
  - service: http_status:404

Then create the DNS route and reload cloudflared:
  cloudflared tunnel route dns <tunnel-name> holidays-cdn.panperyskop.app
  systemctl reload cloudflared

=== Cloudflare Cache Rule ===
Configure a Cache Rule for holidays-cdn.panperyskop.app (Cache Everything,
ignore query strings, respect origin Cache-Control).
See admin/vps/holidays-cdn-cache-rule.md for exact rule settings.
EOF
