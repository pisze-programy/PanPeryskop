#!/bin/sh
set -eu
exec /opt/panperyskop/admin/vps/with-proxy.sh /opt/panperyskop/backend/dist/travel.mjs --provider=route-days "$@"
