type SeedQueueMessage = import('./seed').SeedQueueMessage;

interface Env {
  DB: D1Database;
  MEDIA?: R2Bucket;
  SEED_FETCH_QUEUE?: Queue<SeedQueueMessage>;
  // Admin (Bearer for CLI/seed + password hash + cookie signing for dashboard).
  ADMIN_SECRET?: string;
  // Scoped Bearer for the VPS seed consumer: ONLY the /seed/units/* endpoints.
  // Rotating it never touches the full admin secret.
  SEED_VPS_TOKEN?: string;
  HOLIDAYS_VPS_TOKEN?: string;
  HOLIDAYS_ENABLED?: string;
  ADMIN_PASSWORD_HASH?: string;   // PBKDF2-SHA256 "salt:iterations:hex"
  ADMIN_COOKIE_SECRET?: string;   // HMAC key for admin session cookies
  // goingapp scraping (no hardcoded keys — see wrangler secrets/vars).
  ALGOLIA_APP_ID?: string;
  ALGOLIA_API_KEY?: string;
  CLOUDINARY_SIG?: string;
  // VPS-built TradeDoubler slug→click map handed to the going provider at run time.
  GOING_TD_MAP?: Record<string, string>;
  GOING_PLACE_STORE?: import('./seed/providers/going').GoingPlaceStore;
  // getyourguide Partner API access token (X-ACCESS-TOKEN header).
  GETYOURGUIDE_TOKEN?: string;
  // ebilet TradeDoubler feed token (productsUnlimited.json?token=...).
  EBILET_TD_TOKEN?: string;
  // maratonypolskie.pl session cookie ("MaratonyPolskie=<hex>"). The detail page
  // hides the distance and the official link behind a login; this cookie unlocks
  // them. It expires — the seed alerts when it does.
  MARATONYPOLSKIE_COOKIE?: string;
  // kupbilecik official partner API token (api/?token=...).
  KUPBILECIK_API_TOKEN?: string;
  // Ticketmaster Discovery API key (the `apikey` query param). The consumer
  // SECRET is NOT used — the Discovery API is key-only.
  TICKETMASTER_CONSUMER_KEY?: string;
  // Stay22 affiliate id (aid) — hotel map widget + Allez deeplinks. Public value
  // (it appears in the map URL); the map needs nothing else.
  STAY22_AID?: string;
  // Stay22 Hub "HUB DATA REPORTING API" token (X-API-KEY) — transactions only,
  // separate from the map. NOT the same value as STAY22_AID.
  STAY22_REPORTING_KEY?: string;
  // Viator affiliate API (tours & activities). Keys are secrets
  // (wrangler secret put VIATOR_API_KEY / VIATOR_API_KEY_SANDBOX); VIATOR_ENV
  // picks the host: 'sandbox' | 'production' (default).
  VIATOR_API_KEY?: string;
  VIATOR_API_KEY_SANDBOX?: string;
  VIATOR_ENV?: string;
  // cf-snitch email service (seed digest) — see docs/seed-digest.md.
  SNITCH_URL?: string;
  SNITCH_TOKEN?: string;
  ENVIRONMENT?: string;  CORS_ORIGIN?: string;
  MEDIA_R2_DEV?: string;
  APPLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_ID?: string;
  // Cron schedule (mirrors wrangler.toml [triggers]) for the dashboard display.
  CRON_SCHEDULE?: string;
  // Product analytics (server-side GA4 Measurement Protocol). The secret is a
  // wrangler secret; the salt makes the anonymous client id non-reversible.
  GA4_API_SECRET?: string;
  ANALYTICS_SALT?: string;
  // Base URL for minted shortlinks (defaults to the production API host).
  REDIRECT_BASE?: string;
  REDIRECT_SIGNING_SECRET?: string;
  // Meta Conversions API (app events). The dataset id is a var; the access token
  // is a secret (wrangler secret put META_CAPI_TOKEN). Without both, the Worker
  // skips the send.
  META_DATASET_ID?: string;
  META_CAPI_TOKEN?: string;
  // Shared header the app sends on POST /meta/checkout. Public (it ships in the
  // app binary as FacebookClientToken); it only closes the open-internet case.
  META_CLIENT_TOKEN?: string;
  // Sentry DSN (EU region). Error monitoring only; no user data is sent.
  SENTRY_DSN?: string;
}
