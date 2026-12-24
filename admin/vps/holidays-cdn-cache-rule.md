# Cloudflare Cache Rule for Holidays Static CDN

Status: `NOT DEPLOYED YET`. Apply this rule in the Cloudflare Dashboard before live traffic cutover.

## Why this rule is required

Cloudflare does not cache `.json` files by default. Without a Cache Rule, every request for `/manifest.json` and `/v2/*.json` goes through the tunnel to `holidays-cdn-server.mjs` on `eve`.

Origin hardening (`400 Bad Request` on query strings and capped gunzip streams) protects `eve`, but edge caching removes the load from `eve` completely.

## Rule configuration

Open **Cloudflare Dashboard -> panperyskop.app -> Caching -> Cache Rules -> Create rule**.

| Setting | Value |
| --- | --- |
| Rule name | `Holidays CDN Cache Everything` |
| Incoming request match | Custom filter expression: `(http.host eq "holidays-cdn.panperyskop.app")` |
| Cache eligibility | **Eligible for cache** (Cache Everything) |
| Edge TTL | **Use cache-control header if present, bypass cache if not** |
| Browser TTL | **Respect origin** |
| Cache key -> Query string | **Ignore query string** |
| Serve stale content while revalidating | **Enabled** |

## Origin cache headers

`holidays-cdn-server.mjs` sends these `Cache-Control` headers so Cloudflare enforces the right TTL per path:

| Path or response | `Cache-Control` header |
| --- | --- |
| `/manifest.json` | `public, max-age=60, s-maxage=300, stale-while-revalidate=3600` |
| `/v2/**/*.json` | `public, max-age=31536000, immutable` |
| `/healthz`, `400`, `404`, `405`, `503` | `no-store` |

## Verification after deployment

Run these checks after you save the rule:

1. Request `/manifest.json` twice and check that the second response returns `cf-cache-status: HIT`.
2. Request `/manifest.json?cachebust=1` and check that the server rejects it with `400 Bad Request` (or serves the cached key without bypassing edge cache).
3. Request `/healthz` and check that `cache-control` is `no-store` and `cf-cache-status` is `DYNAMIC` or `BYPASS`.
