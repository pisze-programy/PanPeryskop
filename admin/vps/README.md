# PanPeryskop VPS job runner

This host runs all heavy batch jobs for PanPeryskop so the Cloudflare Worker stays inside the Free Tier limits (10 ms CPU and 50 subrequests per request).

The host has 256 MB RAM and runs Alpine Linux with Node 24. No 24/7 daemon runs on this host. Every job runs as a short one-shot cron process.

## Architecture

One local SQLite database at `/var/lib/panperyskop/state.sqlite` holds staging data and caches:

- `local_raw`: staged seed events with `content_hash` and `pushed_hash` diffing.
- `local_venues`: persistent venue geo cache.
- `local_flight_cache`, `local_stay_cache`, `local_image_cache`: caches for content page builds.
- `local_travel_events`, `local_viator_destinations`: local read copies for page builds.
- `local_meta`: cadence and feed version markers.

Only changed final results go to the Worker over thin batch endpoints:

- `POST /admin/seed/posts/upsert` (35 posts per request)
- `POST /admin/seed/report` (batch summary, failures, cadence mark)
- `POST /admin/content/upload` (12 pages per request) and `POST /admin/content/finish`
- `POST /admin/travel/viator/destinations` (500 rows per request)
- `POST /admin/cleanup/drain` (Free-safe daily caps)

## Strict proxy boundary

Node 24 reads `NODE_USE_ENV_PROXY` only at process startup. Two launcher scripts separate proxy traffic from direct traffic at the OS process boundary.

Both scripts acquire the same mutex (`/var/lock/panperyskop.lock` via `flock`) and cap the Node heap at 96 MB. Only one Node job can run at a time.

- `with-proxy.sh`: unsets competing proxy vars and exports `HTTPS_PROXY=$WEBSHARE_URL`, `NO_PROXY=api.panperyskop.app,.algolia.net,.algolianet.com`, and `NODE_USE_ENV_PROXY=1`. Use it only for `multikino` (the only Cloudflare-blocked seed source).
- `no-proxy.sh`: runs `unset HTTPS_PROXY HTTP_PROXY ALL_PROXY https_proxy http_proxy all_proxy NODE_USE_ENV_PROXY`. Use it for the eleven direct seed sources (`kupbilecik`, `eventim`, `ebilet`, `ticketmaster`, `residentadvisor`, `maratonypolskie`, `going`, `helios`, `cinemacity`, `luma`, `meetup`), `reconcile`, `route-days`, `content-job` (Stay22 must never use Webshare), `viator-job`, `cleanup-job`, `espn`, and `worldsmarathons`.

## Schedule

All cron entries use Warsaw time and serialize through `/var/lock/panperyskop.lock`.

| Job | Cron | Launcher | Bundle and flags | Purpose |
| --- | --- | --- | --- | --- |
| Proxy seed | `5 2 * * *` | `with-proxy.sh` | `seed-job.mjs --mode=proxy` | Fetch `multikino` into SQLite on seed days |
| Direct seed | `45 2 * * *` | `no-proxy.sh` | `seed-job.mjs --mode=direct` | Fetch 11 direct sources into SQLite on seed days |
| Reconcile and push | `15 3 * * *` | `no-proxy.sh` | `seed-job.mjs --mode=reconcile` | Dedupe, geocode, diff, and push changed posts |
| Daily cleanup | `30 4 * * *` | `no-proxy.sh` | `cleanup-job.mjs` | Drain D1 retention tasks and prune local SQLite |
| Content build | `10 */2 * * *` | `no-proxy.sh` | `content-job.mjs` | Rebuild one stale origin airport and submit IndexNow |
| Flight schedules | `0 11 * * *` | `no-proxy.sh` | `travel.mjs --provider=route-days` | Refresh `route_days` directly |
| ESPN soccer | `10 0 * * 1` | `no-proxy.sh` | `travel.mjs --provider=espn` | Replenish European soccer events |
| Worldsmarathons | `25 0 * * 1` | `no-proxy.sh` | `travel.mjs --provider=worldsmarathons` | Replenish European running events |
| MaratonyPolskie | `35 0 * * 1` | `no-proxy.sh` | `travel.mjs --provider=maratonypolskie` | Replenish Polish running events |
| Viator catalogue | `40 3 * * 1` | `no-proxy.sh` | `viator-job.mjs` | Sync Viator destinations in 500-row chunks |

## Environment variables

Store secrets in `/opt/panperyskop/admin/vps/.env` (one `KEY=VALUE` per line). Copy this file back after a host wipe.

| Variable | Required | Purpose |
| --- | --- | --- |
| `BASE_URL` | yes | API base URL (default `https://api.panperyskop.app`) |
| `ADMIN_SECRET` | yes | Bearer token for admin endpoints |
| `SEED_VPS_TOKEN` | yes | Scoped Bearer token for `/admin/seed/*` endpoints |
| `WEBSHARE_URL` | yes | Rotating residential proxy URL for `with-proxy.sh` |
| `REDIRECT_SIGNING_SECRET` | yes | HMAC secret for signing redirect URLs in `content-job` |
| `STAY22_AID` | yes | Stay22 affiliate id for hotel links and prices |
| `VIATOR_API_KEY` | yes | Viator Partner API key |
| `KUPBILECIK_API_TOKEN` | yes | KupBilecik catalog API token |
| `AWIN_FEED_KEY` | yes | Awin product feed key for Eventim |
| `EBILET_TD_TOKEN` | yes | TradeDoubler token for eBilet and Going |
| `TICKETMASTER_CONSUMER_KEY` | yes | Ticketmaster Discovery API key |
| `MARATONYPOLSKIE_COOKIE` | optional | Session cookie for MaratonyPolskie detail pages |
| `ALGOLIA_APP_ID`, `ALGOLIA_API_KEY`, `CLOUDINARY_SIG` | yes | GoingApp Algolia and poster keys |
| `SNITCH_URL`, `SNITCH_TOKEN` | yes | Failure alert endpoint |
| `VPS_STATE_DIR` | optional | SQLite state directory (default `/var/lib/panperyskop`) |

## Build and deploy

Run one command from the repository root on Mac:

```sh
sh admin/vps/deploy.sh
```

`deploy.sh` performs three steps:

1. Runs `node admin/vps/build.mjs` to bundle `seed-job.mjs`, `content-job.mjs`, `viator-job.mjs`, `cleanup-job.mjs`, and `travel.mjs` into `backend/dist/`.
2. Copies the bundles and shell scripts to `/tmp/` on `HOST` (default `frog`, SSH `HostName frog01.frogvps.dev`).
3. Runs `sudo -n sh /tmp/setup-vps.sh` on the VPS to install files, stop any old daemon, remove legacy scripts, and refresh crontab.

Do not commit `backend/dist/`. The directory is gitignored and rebuilt on every deploy.

## Manual checks

Run manual launcher commands with `sudo` so files in `/var/lib/panperyskop` and `/var/lock` keep `root:root` ownership.

```sh
# Rebuild one origin page without proxy
ssh frog 'sudo /opt/panperyskop/admin/vps/no-proxy.sh /opt/panperyskop/backend/dist/content-job.mjs --origin=poznan'

# Run daily cleanup and local SQLite prune
ssh frog 'sudo /opt/panperyskop/admin/vps/no-proxy.sh /opt/panperyskop/backend/dist/cleanup-job.mjs'

# Refresh Viator destinations
ssh frog 'sudo /opt/panperyskop/admin/vps/no-proxy.sh /opt/panperyskop/backend/dist/viator-job.mjs'

# Run a small route-days batch directly
ssh frog 'sudo /opt/panperyskop/admin/vps/no-proxy.sh /opt/panperyskop/backend/dist/travel.mjs --provider=route-days --limit=10 --batches=1'

# Inspect logs
ssh frog 'tail -n 50 /opt/panperyskop/admin/vps/logs/seed-reconcile.log'
```

## Troubleshooting

| Symptom | Cause | Action |
| --- | --- | --- |
| `403` from a proxy source | Job ran without `with-proxy.sh` | Launch through `with-proxy.sh` and check `WEBSHARE_URL` in `.env` |
| `proxy env must not be set` | Direct job ran with `HTTPS_PROXY` set | Launch through `no-proxy.sh` |
| High Webshare bandwidth | Direct job or Stay22 used proxy | Confirm `crontab -l` uses `no-proxy.sh` for direct, reconcile, content, viator, and cleanup |
| Job waits before starting | Another job holds `/var/lock/panperyskop.lock` | Wait for the running job to exit |
| Links on generated pages are unsigned | Missing signing secret | Set `REDIRECT_SIGNING_SECRET` in `/opt/panperyskop/admin/vps/.env` |
