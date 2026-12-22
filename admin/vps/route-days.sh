#!/bin/sh
set -eu
exec /opt/panperyskop/admin/vps/no-proxy.sh /opt/panperyskop/backend/dist/travel.mjs --provider=route-days "$@"
