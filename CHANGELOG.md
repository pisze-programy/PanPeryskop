# Changelog

All notable changes to PanPeryskop. Format based on
[Keep a Changelog](https://keepachangelog.com/en/1.0.0/); versions follow
[SemVer](https://semver.org/).

## [2.1.0] — build 133, 2026-12-25

### Added

- Added `HolidayTravelersSheet` and `HolidayStore` persistence for adults and
  children, forwarding occupancy parameters across `dreamtours.pl`, `r.pl`,
  `fly.pl`, and `wakacje.pl` deep links.
- Added shimmer skeletons for Search Hub and Search Results, 2-row pagination
  skeleton footer, and typed `InAppBrowserView` error states (`404`, `403`/`429`,
  `5xx`, offline, timeout) with retry.
- Added CoreGraphics flags for USA, Sweden, Caribbean, Bahrain, and Brazil.

### Changed

- Rebuilt `HolidayFilterBar` into two sticky rows: Search, icon-only Filters
  with active blue border highlight, and Departure Airport on row 1; sticky
  Sort plus Destination, Dates, and Travelers on row 2 without duplicate chips.
- Removed preset airport clutter (`PL15`, `Cała Polska`, `Przygraniczne`) and
  formatted `WMI` as `Warszawa-Modlin`.
- Replaced price labels in `CalendarMonthGrid` with per-month Ryanair/Wizzair
  color tiers and V2 `minAiPrice` calendar support without false zero counts.
- Migrated Holidays feed and Search Results to plain `List` with `@Observable`
  `HolidayLoadMoreState`, paginated search results (`30` per page), parallel
  `DiskImageCache` reads, and linear `HolidayCoverRanker` cover selection.
- Switched `r.pl` deep links to clean non-expiring SSR query parameters and
  switched multi-select trip types to OR matching.

### Fixed

- Fixed Dreamtours `404` links (`/<slug>,<giata|merlinx-m>` with deep-link
  query parameters and legacy Gen-1 migration) and `.equatable()` stale
  `offerURL` retention across daily refreshes.
- Fixed feed top-edge overlap under filters, scroll-to-top resets on filter and
  sort changes, search autofocus on open, false empty-state flash on hub taps,
  and `"Last Minute"` 15–30 day search indexing.
- Fixed `BER` and `PRG` per-selection V2 resilience with `ALL`-shard fallback,
  past-departure filtering across midnight rollovers, `fly.pl` ratings/UAI/trip
  signals, and daily VPS `eve` refresh guards and retry cron.

## [2.1.0] — build 132, 2026-12-24

### Added

- Connected iOS Holidays to the static V2 CDN (`holidays-cdn.panperyskop.app`)
  with full-year coverage across 15 Polish airports plus Berlin (`BER`) and
  Prague (`PRG`).
- Added lazy `HolidayHotelTermsSheet` support and hotel capability masks in V2
  Browse mode, with direct 30-day `v2/terms` routing for `Last Minute`.
- Added LZFSE disk cache compression and manifest/catalog pinning in
  `HolidayDiskCache`.

### Changed

- Enforced return-date window filtering (`departure >= from` and
  `departure + nights <= to`) for multi-day ranges while keeping single-day
  departure filtering exact.
- Moved `HolidayFilterSheet` result counting off `@MainActor` and pre-filtered
  columnar V2 shards before allocating offer models.
- Moved shared `CalendarMonthGrid` and `DayListSheet` views to `DesignSystem`
  and centralized provider host registries in `HolidayProviderRegistry`.

### Fixed

- Aligned Swift V2 wire decoding with backend `sc` score, `mp` cross-operator
  price ceiling, `PROG` board group, `firstMinute` signal bit, and
  `operatorCount` (`nil` for single operator).
- Hard-blocked forbidden hosts (`fbsmaster.fly.pl`) and percent-encoded
  `/tester/` URLs in `InAppBrowserView` and `HolidayURLValidator`, and enabled
  whitelisted `r.pl` and `dreamtours.pl` trip deep links.
- Fixed pagination race on `loadNextPage`, inter-batch shard cancellation,
  partial-shard failure handling, expired multi-day date clamping, `PL15`
  origin selection, V2-to-V1 fallback state, duplicate `ProductAnalytics`
  outbound events, and `exoticCountries` parity.

## [2.0.0] — build 130, 2026-12-11

### Changed

- Rebuilt `Najwyżej oceniane` with shared Bayesian confidence scoring
  (`mu0 = 3.8`, `m = 50`) across backend and iOS so hotels with one review no
  longer outrank well-reviewed hotels.
- Rebuilt `Polecane` backend scoring (`v2`) with quality-gated peer value,
  overprice penalties, verified 30-day Omnibus discount priority over operator
  strikethroughs, confidence-weighted trust signals, and lower urgency bias.
- Applied Bayesian confidence rating to `HolidayRatingTier` filters,
  `HolidayRowPresentation` score labels, and quality discovery modules.
- Rebuilt Holidays Search empty state to show live destination tiles and
  real offer shelves only, with an updated search placeholder.

### Removed

- Removed `Inspiracje` pill, modal sheet, pushed `HolidayCollectionScreen`,
  artificial style/season collections (`Podróżuj tak, jak lubisz`,
  `Inspiracje na Lato 2027`, `Wakacje na już`, `Zima 2026/2027`, `Lato 2027`),
  and all 6 bundled `holiday_insp_*.imageset` artwork assets.

### Fixed

- Preserved two-decimal hotel ratings (`round2`) in Wakacje.pl and TUI
  providers and atomic `(rating5, reviewsCount)` fallback during cross-source
  deduplication.
- Added one-tap `Wyczyść filtry` recovery and origin-specific empty-state copy
  in `HolidayEmptyStateView`.
- Enabled filter-clearing actions in `HolidayFilterSheet` and
  `HolidayDestinationPickerSheet` even when zero offers match, and pruned stale
  unavailable countries on destination toggle.
- Aligned Holidays Search result counts and conflict banner totals with grouped
  hotel cards, and hid redundant inline feed shelves for active sorts and
  filters.

## [2.0.0] — build 129, 2026-12-10

### Added

- Bundled 30 AI-generated editorial travel cover assets (`6` Inspiracje themes
  and `24` top countries, `2.35 MB` in `Assets.car`) for instant `0 ms` local
  rendering with stronger multi-stop caption scrims.
- Added native per-swipe snapping
  (`.scrollTargetBehavior(.viewAligned(limitBehavior: .always))`) and
  edge-to-edge margins to `HolidayTermPillsStrip`.

### Changed

- Omitted `"Własne"` (room-only) from offer cards and term pills, and removed
  redundant `"X terminów"` counts.
- Updated holiday dates to short Polish month names (`"9 sty"`, `"16 gru"`) for
  the current and next year, keeping `"dd.MM.yy"` (`"09.01.28"`) for
  `>= referenceYear + 2`.

### Fixed

- Scoped `HolidayFilterSheet` available trip types and boards to active
  countries and the date window, and hid the `Inspiracje` pill when empty.

## [2.0.0] — build 128, 2026-12-10

### Added

- Added the dedicated push `HolidayCollectionScreen` (`‹ Wróć · <Collection> · Filtry`)
  and single-select `HolidayInspirationsSheet` for browsing curated collections.
- Added zero-dead-end dynamic quick chips, filter sheet pruning, and
  `HolidayBoardFilter.program` (`Wg programu`) support.
- Added native `Wycieczki objazdowe` support (`TG_ROUND_TRIP = 1024`) with
  1-segment `wakacje.pl` URLs, `sort: 13`, and `0` extra D1 chunks.
- Added aggregated hotel cards with horizontal date-price pills
  (`1 noc / 2–4 noce / 5+ nocy`), cutting POZ duplicate rows by `51.4%`.
- Added circular vector country flags and inline `14×10` flags on hotel cards.

### Changed

- Redesigned `Kierunki` as a 2-column photo grid with luxury 5-star top-rated
  `coverCandidates[0..4]` auto-fallback.
- Built exact client-side `wakacje.pl` deep links
  (`?od-YYYY-MM-DD,N-dni,<board>,<airport>`) across all 17 airports and 6 board
  types with `0 B` D1 overhead.

### Fixed

- Fixed wrong departure city and unavailable configuration pages when opening
  `wakacje.pl` offer links.
- Fixed loading skeletons across Frame-1 cold and warm launches, origin switches
  without empty-state flashes, inner-only pulse animation, and progressive image
  shimmer.

## [2.0.0] — build 127, 2026-12-09

### Added

- Added the Wycieczki Search Discovery Hub (`HolidaySearchDiscoveryHubView`) and
  Polish fuzzy matcher (`HolidayFuzzyMatcher`) for instant hotel, country, and
  region lookup.
- Added multiselect departure airport filtering with `City (IATA)` labels and
  default airport sync with the selected Local city.
- Added Local-parity interleaved discovery shelves and per-bucket dark highlight
  cards in the Wycieczki offer feed.

### Changed

- Set `.cheapest` as the default Wycieczki sort order.
- Pinned the `[Search] [Filtry]` action bar and standardized sheet toolbars on
  `Anuluj` and `Gotowe` buttons.
- Updated `InAppBrowserView` sheet detents to expand smoothly from `.medium` to
  `.large` on scroll.
- Removed the redundant wineglass board badge from holiday offer cards.
- Optimized Wycieczki scrolling for 120 Hz with isolated `HolidayLoadMoreState`
  and precomputed card presentations.
- Raised the backend `ALL` snapshot cap to `1,200` stratified offers across
  origins.

### Fixed

- Fixed sort chip layout overflow in the Wycieczki filter bar.
- Fixed TUI SSR parser handling and Wakacje.pl offer identifier normalization.

## [2.0.0] — build 126, 2026-12-09

### Added

- Added the Wycieczki (`holidays`) module to iOS with a dedicated tab, origin
  airport picker, filter controls, offer feed, offer detail sheet, and
  `APIClient+Holidays` client.
- Added the D1 holiday snapshot pipeline (`0088_holiday_snapshots.sql`),
  `/holidays/manifest` and `/holidays/snapshot` read endpoints, and
  token-protected `/admin/holidays/*` ingest and state endpoints.
- Added the VPS `eve` holiday snapshot job (`holidaysJob.ts`, `holidays-run.sh`,
  and `deploy-holidays.sh`) with Wakacje.pl and TUI SSR providers, local SQLite
  price history, multi-stage deduplication, and offer scoring.
- Added the `HOLIDAYS_ENABLED` remote kill-switch in `backend/wrangler.toml`,
  set to `"false"` by default.

### Changed

- Updated `InAppBrowserView` to allow `wakacje.pl` and `tui.pl` hosts, add an
  optional share toolbar button, validate external open URLs, and improve
  accessibility labels.
- Updated `DayListSheet` with optional subtitle, clear button, and cross-year
  date display support.
- Updated `RemoteImage` with an `onFailure` callback when image decoding fails.
- Updated `Region` with `localPrice(_:)` PLN formatting and `hotelScoreLabel(_:)`
  5-point rating labels.

## [1.5.0] — build 125, 2026-12-07

### Changed

- Downsampled remote event thumbnails and avatars with ImageIO into `256`,
  `450`, and `1200 px` cache buckets. Full-screen stories keep full resolution.
  Added an 8-slot concurrent decode limiter and off-main pre-blurred banner
  backdrops (`~80 px`) (`6dcda7c`).
- Added ASCII and Polish UTF-8 fast paths in `PolishFuzzyMatcher`, lazy
  deduplication and byte-level image checks in `DiscoveryFeedPlanner`, and
  hoisted city stems in `DiscoveryHubBuilder`. Performance increased 14–27× on
  live city indexes. Raised `eventInfoCache` to `4,096` (`0d55978`).
- Moved discovery shelf planning, lazy Search Discovery Hub generation, and
  fuzzy search matching off `@MainActor`. Added an `isoDay` header cache,
  precomputed `O(1)` prefetch IDs, frozen highlight states across pagination
  appends, isolated load-more footer state, and flat section items (`c79eb3b`).
- Reduced scroll GPU passes with single-pass `StoryBadgesView`, `LazyHStack` in
  `CompactShowtimesPager`, opaque list filter controls without `.mask`, explicit
  shape shadows, lightweight gradient bottom fade on non-map tabs, and
  `Equatable` row, shelf, and banner cards (`2b36265`, `c79eb3b`).

### Removed

- Removed `FPSOverlay` and `AppConstants.showsFPS` debug HUD (`2b36265`).

## [1.5.0] — build 124, 2026-12-07

### Changed

- Locked `/stories/highlights` cache parameters to fixed defaults. Increased
  `/stories/search-index` edge TTL to 2 hours. Cached `/stories/by-ids` for IDs
  up to 64 characters (`b2d4e19`).
- Enforced a unified 60,000-unit daily weighted D1 write budget. Added
  per-chunk reject cleanup to VPS reconcile (`7e3b2a1`).

### Fixed

- Restored the missing `generatedAt` field in bundled `catalogue.json`. Its
  absence caused an instant launch crash on fresh installs in builds 121–123.
  Made `TravelCatalogue.generatedAt` optional and logged explicit decode errors
  (`64a1fdb`).

### Security

- Restricted external URL opening in `InAppBrowserView`. Allowed `http` and
  `https` URLs with a host. Allowed `mailto` and `tel` only on user link taps
  (`64a1fdb`).
- Blocked `panperyskop-seed` and system or OAuth account takeover across
  `/auth/device`, `/auth/apple`, `/auth/google`, and `/users/me*`. Removed the
  `device_id` fallback from public `author_name`. Added rate limiting to
  `POST /auth/device`. Hardened the `/media/*` prefix allowlist and enforced a
  5 MB avatar cap (`b2d4e19`).

## [1.5.0] — build 123, 2026-12-06

### Added

- Recurring 12-card horizontal discovery shelves in the Local events list,
  sorted in chronological order after row 10 with global deduplication and
  stable pagination anchors.
- Full-width 188 pt editorial banners with smart aspect-ratio framing and
  high-resolution `/stories/by-ids` hydration.
- Per-city Search Discovery Hub (`Kategorie`, `Polecane`, `Artyści`,
  `Popularne miejsca`, `Nowe`, and category shelves) replacing the empty
  `< 2` character state.

### Changed

- Moved unified warm-gold signal badges inline to the tag line as the first
  tag, matched trailing chevron tint, and added top and bottom highlight card
  spacing.

### Fixed

- Hardened `InAppBrowserView`: adaptive dark/light loading overlay, progress
  bar, TradeDoubler `url(...)` and Awin `?ued=` host unwrapping, `didCommit`
  paint reveal, Cloudflare challenge allowance, bounded WebContent crash
  reload, 9s Safari fallback, protocol-relative URL rejection, and trimmed
  same-day showtimes on direct taps.
- Added cross-provider Polish stem deduplication (`stemContainment` and filler
  strip) with winner tag merging and chronological sorting on
  `GET /stories/highlights`.

## [1.5.0] — build 122, 2026-12-06

### Added

- Inline Polish fuzzy search in the Local events list. Matching handles Polish
  diacritics, prefixes, typos, and tokens, with a conflict banner escape hatch
  when active category or date filters hide results.
- Horizontal discovery shelves in the Local events list: `Polecane` near the top
  and `Nowe` mid-feed.
- Adaptive highlighted event rows with signal badges and an inverted dark card
  surface in Light mode.
- Provider promotion, popularity, and newness signal extraction across eBilet,
  Eventim, Going, KupBilecik, Meetup, and Resident Advisor (`0087_post_signals.sql`).
- Backend discovery endpoints: `GET /stories/highlights`,
  `GET /stories/search-index`, and `GET /stories/by-ids`.
- Canonical `Biegi` tag. Moved MaratonyPolskie running events from `Inne` to
  `Biegi`.
- Kołobrzeg in the city catalog, bundled `catalogue.json`, and travel origins.
- Bundled default `Maratony` and `Club` poster assets in the iOS app and static
  Worker fallback assets.

### Changed

- Prioritized non-cinema `+365d` events during VPS calendar reconciliation so
  cinema volume does not starve long-horizon updates. Streamed ESPN backfill
  processing to bound VPS memory use.

### Fixed

- Trimmed expired same-day showtimes from Local search result previews.
- Improved cross-provider venue, title, and showtime deduplication in the seed
  matcher and reconciler.
- Fixed MaratonyPolskie detail link parsing.

## [1.4.0] — build 120, 2026-12-01

### Added

- Continuous vertical scrolling 7-column calendar picker with daily and monthly
  event counts. On the map, users pick a single day. On the Local and Europa
  lists, users tap once for a single day, tap a second day for a connected
  range, or tap the selected day again to reset to today.
- Automatic expiry reset for saved Local and Europa date ranges. Expired ranges
  reset to today on the next month.
- 365-day date filters in the local and Europa event lists. Users can browse
  events up to one year ahead.
- Cursor-paginated lazy loading in the local and Europa event lists. Each scroll
  fetches the next page instead of loading the full year at once.
- 365-day sports and running event coverage into 2027 across World's Marathons,
  MaratonyPolskie, and ESPN.
- 1,170 local sports team crests bundled in the iOS app. Team badges load from
  the app bundle without network calls.
- Bundled Michelin restaurant photo and thumbnail in the iOS app. Restaurant
  cards and story views load the image from the app bundle without R2 calls.

### Changed

- Compact year-free date labels across pills, list headers, and calendar views.
  Removed extra filter bars from the date picker.
- Moved Cloudflare Worker configuration to the Free Tier and offloaded scheduled
  seeding, content refresh, travel sync, and cleanup jobs to the VPS runner.
- Replaced R2 media storage in the Worker with external hotlinks and bundled iOS
  assets.
- Added bounded geo-tile D1 queries, HMAC travel redirects, and daily D1 read
  and write ceilings.

### Fixed

- Night-window map visibility (`00:00–06:00` Warsaw time) and late-evening story
  filtering so same-day events stay visible until their last showtime ends.
- Deep link handling, conditional `ETag` caching, and lazy list pagination edge
  cases on iOS.
- Admin blacklist queries, session token validation, and VPS seed deduplication.

## [1.3.5] — build 118, 2026-11-26

### Added

- A luggage storage banner, last in the partner section of the event sheet and
  the city page. The link opens Radical Storage in Polish and carries the city
  and the two travel days. 234 of 322 cities have storage there; a city without
  it falls back to the city that owns the airport we fly into, and then to the
  home page with the same dates. The price is "od 20 zł/dzień", with a data file
  that overrides it per city, as the car banner does.
- Onboarding and sign-in analytics in Google Analytics for Firebase. The app now
  records the onboarding screen, sign-in start, cancel, error, and returning
  sign-in.
- Apple Smart App Banner and App Store campaign link parameters on
  `panperyskop.app`. The language switch keeps `utm_*` and `fbclid` query
  parameters.

### Changed

- The Facebook SDK for iOS is now 19.0.1. Screen layout sampling and automatic
  metadata collection are off.
- The Worker accepts `city` and `story` as event kinds. The app already sent
  both, and the whitelist had drifted. A test now compares the two lists.
- The Conversions API payload sends `madid` when tracking is allowed, sends
  `application_tracking_enabled`, and passes the token in the `Authorization`
  header. Conversion API errors go to Sentry.

### Fixed

- Meta Ads SDK setup and attribution. Updated `FacebookClientToken`, aligned
  standard event and parameter names with SKAdNetwork rules, moved auto-log
  configuration after SDK init, deferred `CompleteRegistration` until after the
  tracking prompt, guarded and retried the ATT prompt until the app is active,
  and forwarded deep links and universal links to the SDK.
- Outbound booking conversion delivery. The app now flushes Meta SDK checkout
  events immediately and holds a background task for the `/meta/checkout`
  request. Removed disk-space API reads from `extinfo` and aligned `extinfo`
  fields with the SDK.
- Affiliate and partner classification. Classified `kupbilecik.pl`,
  `tradedoubler.com`, `awin1.com`, cinema hosts, and luggage hosts as commerce;
  excluded Google Search, photo credits, restaurant sites, and social links;
  kept Awin attribution on Eventim showtime links.
- Google Analytics screen and content coverage. Fixed duplicate sheet screen
  views, added missing sheet and swipe tracking, split local and European views,
  and stopped automatic Firebase screen reports.
- Permanent `/r/*` banner links now survive token pruning, and `panperyskop.app`
  routes accept query strings cleanly.

## [1.3.2] — build 109, 2026-09-29

### Added

- Product analytics (Google Analytics for Firebase). The app records which screens
  are open, how long they stay open, which places and map pins are used, and which
  booking links are tapped. No advertising identifier, no account id, no free
  text. These events are never joined to your account.
- The build fails when `GoogleService-Info.plist` is missing, or when its
  `IS_ANALYTICS_ENABLED` is not `true`. The Firebase console writes `false` in a
  fresh download, and `false` stops collection without an error.

### Fixed

- A returning user reported a registration. The app now reports one only when the
  server says the account is new.
- The Debug build could not sign in. A test path replaced the real Sign in with
  Apple flow; it now needs the `-FakeAppleSignIn` launch argument.

### Changed

- The privacy policy and the in-app policy page describe the analytics.

## [1.3.1] — build 108, 2026-09-29

### Fixed

- The nearby-city card photo is 2:1. Before, it was a 1:1 square. It zoomed into
  the buildings and cut off the rest of the city. The card frame is 2:1 now. The
  load is silent.
- Meta events reach the SDK now. The SDK drops an event when a parameter value is
  not a string or a number. `content_ids` was an array, so `ViewContent` and the
  booking click were lost.
- The app sends `CompleteRegistration` only on a sign-in change. Before, every
  existing user sent one after the update.
- A banner tap sends `PartnerReferral`. Only a booking tap sends
  `InitiateCheckout`.
- `POST /meta/checkout` needs the client header.

## [1.3.1] — build 107, 2026-09-29

### Fixed

- App events now reach Meta. The SDK's automatic event logging was off from
  launch and switched on only after the map appeared, so the install event fired
  into a disabled queue and was lost. The switch now follows the tracking status
  at launch. A returning user starts the SDK normally, and a fresh install still
  waits for the prompt.
- A restored session reported no registration, because the change handler does
  not run for the initial value. The map view reports it now, once per install.

## [1.3.1] — build 106, 2026-09-29

### Changed

- The bundled city thumbnails are 240×120 (were 400×200). About 2.4 MB lighter in
  the app, and the pin, the card and the hero now share one 2:1 crop, so the
  blur-up no longer shifts the frame.
- The nearby-city card and the hero load the sharper network photo over the
  placeholder, instead of upscaling the light bundle image.

### Fixed

- Four city photos: Bari, Modena, Rimini and Sliema.

## [1.3.1] — build 105, 2026-09-29

### Added

- Meta Ads measurement. After you answer the system tracking prompt, the app
  reports the install, the registration, opened content and outbound booking
  clicks to Meta, so we can measure which ads bring people in. The prompt
  appears on the map screen after sign-in. Until you answer it, no advertising
  identifier leaves the device.
- The privacy policy and the terms name Meta Platforms Ireland Ltd. as a
  recipient for advertising measurement, and describe the data and the legal
  basis.

### Changed

- The App Store privacy labels gain the "Data Used to Track You" declaration for
  the device advertising identifier, the install identifier and product
  interaction.

## [1.3.1] — build 104, 2026-09-28

### Changed

- The stay map shows 10 pins in the mini view and 20 in the full sheet (was 5
  and 10).
- The map zoom now follows the city size (population): the full sheet covers
  the whole city, the mini view about half. It no longer shows one fixed
  window centred on the middle.

## [1.3.1] — build 103, 2026-09-28

### Changed

- The Premium map filter now uses a price floor that scales with the city's
  cost of living (about cost/10: ~410 zł in Poznań, ~3200 zł in Monaco) instead
  of one fixed value.
- The Ekonomiczne map filter now caps the nightly price with a value that
  scales with the city (about cost/15), instead of a fixed 150 €.

## [1.3.1] — build 102, 2026-09-28

### Changed

- The Ekonomiczne / Polecane / Premium chips now set the Stay22 map filters
  directly: Ekonomiczne keeps hostels and hotels with a nightly cap of about
  150 €, Polecane needs 3 stars and a 6.0 score, Premium needs 4 stars and an
  8.0 score.
- The seasonality chart draws the monthly temperature as a smooth line.

### Removed

- The "Pogoda" section (temperature, humidity, air quality) from the city page.

## [1.3.1] — build 101, 2026-09-28

### Added

- City seasonality: a 12-month chart of tourist demand with the average
  temperature and a weather icon (sun, cloud, rain, snow) for each month, fed
  by Eurostat nights and NASA POWER climate. The element hides itself when a
  city has no data.
- A car rental banner under the partner cards, right below Revolut: QEEQ for the
  airport you picked, with the trip dates when the flight dates are chosen. It
  opens an external browser with travelpayouts tracking.
- The partner cards now show the brand logos and a hairlines border. The logo
  loads from the media store, with a bundled copy as the instant fallback.

### Changed

- The partner cards keep the text on white and carry the brand colour as a soft
  diagonal gradient on the right, so the eye stays on the copy.
- The partner links carry Polish where the partner has it: QEEQ opens qeeq.pl
  (Polish, no commission), Airhelp opens airhelp.pl, and the eSIM card is Saily
  (saily.com/pl).
- A match or a run with no purchase link opens a Google AI Mode search. A match
  keeps two buttons: "Bilety" (the AI search) and "Szczegóły meczu" (the ESPN
  page).
- The hotel segment chips now filter the Stay22 map by stars and guest score
  only. The measured price band and the "ok. X zł" label are gone.

### Fixed

- The travel replenish skipped every day that the checkpoint already held, so
  the near week was never refreshed. It now always refetches the near window.
- The running events keep the races without a start point: the city geocode
  stands in, so races like Maratona di Pisa are no longer dropped.
- The football days whose rows lost their league are refetched, so no match
  shows without its league.

### Removed

- The Live/UGC feature: camera capture, photo/video posting, the pending-post
  uploader, the moderation report flow and the "Moje treści" screen. The map now
  shows aggregated events only. The camera, microphone, photo-library and
  location usage keys are gone, and the unused YPImagePicker and
  FYVideoCompressor packages are dropped.

### Added

- The running events source (maratonypolskie) runs on the Worker, so it costs no
  proxy data. Every running post carries one shared poster, and the run story
  draws its own mask over it: the event name, the city and the distance.
- A club night draws its own story mask over the shared club photo: the event
  name, the lineup and the club.
- A restaurant draws its own story mask: the distinction in gold, the name in a
  serif face and the cuisine, anchored at the top over the shared photo. The
  story card of a restaurant, a club night and a run is always dark, so the text
  never sits on a pale band.
- A city photo loads in the scaling flow: the bundled thumb first (instant,
  offline), then the served thumb, then the served large. The pin, the "W
  okolicy" cards and the city hero all use it.
- The flight calendar opens on the current month (a departure inside the last
  three days of a month moves to the next one), and the return calendar follows
  the departure month. A city break can last up to two months, not a week.
- City breaks. The Europa map shows European cities with a photo, beside the
  running events and the football matches. A city opens a sheet with the
  airports that serve it, the flights, the stays, what to see, the cities near
  it, the events within 50 km and the country facts.
- The city list is rebuilt from one source: 327 European cities with a Polish
  name, a position, the airports, the cost, the scores, the weather, the
  neighbours and a photo credit. The list ships to the app as a seed.
- The city page runs on the same parts as an event page: one sheet with one
  horizontal pager, and a page is an event or a city.
- Tapping a city flies the camera above the sheet and opens the flight layer
  with the city's airports and their arcs, exactly like tapping an event.
- A global region: region, country, language and currency in one place, read
  from the environment, changeable in onboarding and the profile. Country names
  come from Foundation, and a provider word with a fixed language goes through
  one map per language with a fallback to the original.
- The city events row: running events and matches within 50 km, from today for
  90 days, with the category, the day, the hour when the source has one and the
  distance from the city. A match card carries the two club crests in their own
  colours, a run card carries the run colour and its distance tags.
- The city events row groups by kind: a football card and a running card end on
  the same line, and a run shows two distances with the rest behind "+N".
- The event sheet has the same airport row as the city sheet: the airport name,
  its distance from the centre and a "Jak dojechać?" button that opens Google
  Maps in transit mode.
- The event sheet lists the cities near the venue, between the flights and the
  stays, with the distance to each.
- A frames-per-second readout for the test builds, and a release flag that turns
  it off.
- A Ticketmaster seed source for Poland, on the open Discovery API. It runs as
  one window unit, paced at 600 ms a page, and ranks below every other source so
  it only fills the gaps.
- A Resident Advisor seed source for the Polish clubs: Warsaw, Krakow, Wroclaw,
  Gdansk and Poznan. It ranks below every other source and carries its own
  lineup, genres, club, age and price.
- A club night card, composed from a shared photo layer: a dark backdrop, a
  band with the club and the lineup, and the same info box as the restaurant
  card. The source sends no flyer.
- A source can declare that its card draws its own background, so an empty image
  does not hold its posts back.
- A blacklist rule is scoped by source and can match an exact title. A rule that
  names its providers cannot touch the others.
- Every city photo comes from Unsplash, with the author and the photo page in the
  credit. No photo links the Nomads file any more.

### Changed

- One cluster for the whole map. Cities and events cluster together, with one
  radius, one look and one tap, so one filter set gives one cluster of
  everything on the map. The zoom span decides the radius: a country shows
  single pins, a continent shows clusters.
- The cluster behaviour is a parameter of the map: the continent keeps its old
  values and the local map gets its own cell size, longitude correction and
  anchor, because one rule cannot serve both a continent and a city street.
- The map no longer draws 3D terrain. The realistic elevation was the largest
  single cost of a camera move at the 60 degree pitch.
- The city tiles read as a label and a value. Air quality reads in words only.
  A positive score is green and nothing else, and a missing value is "---".
- The flight picker keeps its two calendars and stops choosing for the user: no
  dates are written until a day is tapped, the two months are independent, and
  the buy bar enables on an outbound alone so a one-way ticket works.
- The calendar header reads in two lines: the month in a small bold face with
  its arrows centred, the leg below in grey as "Wylot: POZ → BGY". The night
  count sits on the buy button, next to the price.
- Every flight month opens with the skeleton for at least a second, even from
  the cache, so a month change reads the same every time.
- The week starts on Monday, whatever the device region says.
- The city thumbnails in the app bundle are lighter: they are always drawn
  smaller than the file, so the extra quality was dead weight.
- A Revolut card leads the partner banners: a dark-to-blue gradient in the
  brand colours and the copy "Darmowa karta walutowa" / "Revolut — Kurs przed
  płatnością, bez opłat!".
- Every partner banner opens a fixed server shortlink (`/r/revolut`,
  `/r/airhelp`, `/r/airalo`). The app holds one stable URL per partner, the
  target lives in the database, and every tap counts in the click analytics.

### Fixed

- The Lokalne map opens the story preview again when a cluster is tapped.
- A city is reachable through the airports around it, so Poznan reaches Milan
  through Bergamo, and the bus appears only when no airport of the city flies.
- City pins stop jumping: a regroup needs a real change of the radius, not the
  span drift a tilted camera produces while panning.
- The flight requests are paced. One provider call at a time, 600 ms apart, and
  two callers for the same month share one request.
- A venue name with its hall in brackets no longer splits one event into several
  posts: "Sinfonia Varsovia (Namiot)" and "(Aula)" fold onto the building.
- A seed description keeps a title that holds the separator whole, so
  "Koncert przy świecach – La Notte Italiana: włoska noc przy świecach" matches
  its blacklist rule.
- A provider link with a doubled scheme ("http://Http://…") is repaired on the
  way in and on the way out, and the books of the run guide open again.
- The Polish night count inflects: 1 noc, 2 noce, 5 nocy.
- A Ticketmaster or Resident Advisor link opens in the app, not in Safari. Both
  hosts were missing from the in-app browser list.
- A club title stops repeating the lineup. The band already shows it, so the
  title keeps the night's name: "SZEPTY: SALVYAN, ANOLUXX, MONYAL" reads
  "SZEPTY", while a title that opens with the club keeps whole.
- The club card shows its photo. The photo sat in a bundle folder, and the old
  load looked for it at the bundle root, so the card drew a black frame. It now
  loads by its path, and the pin and the card read one shared club photo.
- Resident Advisor posts carry their club data to the app, so the club card
  renders instead of an empty frame, and the map pin has a photo.
- Two sources of one concert fold into one post, even when one source already
  produced the post in an earlier run. The club is matched by its name, not only
  by its internal id, so "Hydrozagadka" and "Klub Hydrozagadka" are one club.
- An event image that is absent is stored as absent, so a missing photo never
  becomes a broken URL.
- The bundled city thumbnails are rebuilt from the served photos, so a city
  whose photo changed (Oslo) no longer shows the old shot. The thumb cache now
  remembers its source URL, so a later change re-downloads it.
- The country on a run or a match card is shown in the reader's language,
  through the same helper the city card uses.
- The story mask no longer drifts to the right: the backdrop is pinned to the
  screen, so the club, run and restaurant bands stay centred. The restaurant mask
  sits below the top bar.
- The story mask is truly centred now: the backdrop is an overlay on a flexible
  base, so its `.fill` overflow can no longer widen the layout and push the band
  to the right. The restaurant band pads inside its frame.
- A story shows the cached photo on the first render, so switching between club
  nights (one shared photo) is instant — no black frame, no flicker. The mask
  band no longer animates in.
- A club price with several tiers shows the first price: "30,40,50" reads 30 zł,
  not 30405030 zł.
- A race link opens in the in-app browser, not Safari — a race site has any host.
- The story card never shows the data source. The SPONSOROWANE badge opens the
  price and external-link disclosure. A run story shows its distance instead of
  the city, and the day reads "27 września, Niedziela" like the day picker.
- The Lokalne map keeps its pins on a full zoom-out. The square cache never
  evicts a square that is on screen, and a region change is never dropped while
  a fetch is in flight.
- A story image loads in order: the thumb first, then the large — never both at
  once. A post without a thumbnail fetches its one image once. The next and
  previous story thumbs are prefetched, so a swipe is instant.
- The story and the map pins load again. A failed image was blocked for a minute
  and never retried; the block is gone, so a retry always follows a miss. A story
  also reads the cache on the first frame, so a cached photo shows at once.
- The city hero keeps its frame on every screen. The photo no longer widens the
  layout, so the name and the country are never cut on a narrower phone.
- A race link is the organiser's own site, read with a session cookie, or a web
  search when there is none. A real link opens in the in-app browser; a search
  opens in Safari. A race shows its real distance; a race without one shows none.


### Removed

- The city dots, the city count badges and the band table, which mixed three
  shapes on one map.
- The Stay22 scraping pipeline: the worker path, the cron, the VPS runner, the
  measurement scripts and the `city_hotel_stats` table. Seasonality now comes
  from one Eurostat fetch per city, run by hand.

## [1.3.0] — build 60, 2026-09-21

### Fixed
- Wizzair sells by metro area, so it answers a Warsaw Chopin request with a
  Modlin flight and reports the real airport in the response. The app now reads
  that airport: the calendar header, the booking link and the airport map use the
  airport that really flies. Warsaw → Basel opens WMI → BSL, Kraków → Bergamo
  opens KRK → Malpensa, Warsaw → Ciampino opens FCO.
- Fares no longer mix airports of one metro area. Milan Bergamo and Malpensa are
  priced separately instead of taking one arbitrary flight of the two.

## [1.3.0] — build 59, 2026-09-21

### Changed
- A city-break sheet has no photo section: only the Wikipedia lead image is kept,
  as the sticky header background. When a city has no photo, the header shows the
  country gradient alone.
- The city sticky header fills its leading edge with the city photo, faded into
  the country → tier gradient.
- The flight calendar opens on the month picked on the map, and always marks the
  best fare of the month on screen.
- "Sprawdź dostępne terminy" is a single centred line again.

### Removed
- The city photo gallery and its R2 objects. The nearby-Commons source was not
  good enough; only the lead image and the pin thumbnail remain.

## [1.3.0] — build 58, 2026-09-21

### Added
- A city pin shows the city photo, and tapping it zooms the map, like an event pin.

### Changed
- A city hero is a gallery: up to five Wikimedia photos per city, laid out as a
  bento block for one to three and as a horizontal strip at 70 % of the width
  for more.
- The city header is the same gamestrip as an event header — one component, one
  height. The separate city header and its close button are gone.
- The flight sheet uses the standard sheet header ("Anuluj"), not a gradient bar.
- The return calendar opens the next month when the outbound is near the end of
  its month, so a 30.11 outbound offers December returns.

### Removed
- The "Połączenia" block on the city sheet.

## [1.3.0] — build 57, 2026-09-21

### Added
- Every city-break destination has a lead photo: a compressed Wikimedia
  thumbnail in R2, shown as the sheet hero. The source file page is stored per
  city, and the app policy screen carries the Wikimedia Commons CC attribution.
- City-break attractions use the same section as the event sheet, with the full
  list one tap away.

### Changed
- The city-break sheet opens at the medium detent, like the event sheet.
- The city header runs a gradient from the country colour into its lighter tier
  shade, so a city reads as "country → city (tier)".
- The two flight calendars keep independent months, so an October outbound with
  a November return is possible.
- The buy action uses the native bottom-bar shape (rounded rectangle) instead of
  a capsule.
- The event gamestrip and both city headers share one sticky bar component
  (glows, material, divider, drag-indicator padding).

### Fixed
- "Ceny i linki zewnętrzne" uses the shared sheet shell and a full-width close
  button, like the rest of the app.

## [1.3.0] — build 56, 2026-09-21

### Added
- City-break sheet with a month flight calendar. "Sprawdź dostępne terminy" opens
  a dedicated sheet: the airport minimap on top, then a month calendar for each
  leg (origin → destination, destination → origin), and a sticky buy button that
  opens the airline in the default browser. Fares are colour-coded against the
  month (green cheapest, amber average, red dearest), days without a fare are
  greyed out, and the best trip around the day picked on the map is marked.
- City-break attractions as a two-column photo grid.
- `GET /travel/flights/{carrier}?month=YYYY-MM-01` returns a whole month for the
  calendar, reusing the per-month cache of the ±7 day event window.

### Changed
- The city sheet no longer shows the bus option. A bus calendar follows later.
- Destination airports show only after an event is tapped, as before. The
  carrier-coloured dots from build 55 are gone.

### Fixed
- EuroAirport Basel Mulhouse Freiburg is one airport with three IATA codes, but
  Ryanair lists BSL and Wizzair lists BSL and MLH. The destination list showed
  the same airport twice, at the same price. The two codes are merged into BSL.

## [1.3.0] — build 55, 2026-09-21

### Changed
- Travel tag chips sort by count, like the Lokalne filter.
- Map markers scale with the zoom and with the number of pins, so a continent
  view stays readable. City pins use the same circular shape as the event pins.
- Destination airports draw as carrier-coloured dots at low zoom (blue Ryanair,
  purple Wizzair) and open into the IATA badge on zoom-in.

### Fixed
- Restaurant pins no longer draw the 24 h time ring and no longer pulse.
  Restaurants are evergreen and have no expiry.

## [1.3.0] — build 54, 2026-09-21

### Added
- A "City break" filter on the Europa map. City pins show the destinations that
  are reachable from the selected departure city on the selected day, together
  with their connections. Cities are their own map layer: they never group with
  the event pins. The detail follows the zoom — large cities appear first, and
  the next tier stays as a dot until the map zooms in.
- `GET /travel/cities` — city-break destinations with the day's connections,
  computed from the materialized flight schedule (no provider call).

## [1.3.0] — build 53, 2026-09-20

### Added
- An "i" next to the price note opens a modal with the price and external-link
  disclaimer: prices are indicative, outbound links may be affiliate links, and
  the buyer is never charged more.

### Fixed
- Story card height is constant across events: the single-showtime column matched
  the showtime pager (60 pt) instead of being 7 pt taller, and the title always
  reserves two lines. Swiping between stories no longer makes the card jump.
- Restaurant card keeps only the name centred; the distinction, cuisine, address
  and website link stay left-aligned.
- The Michelin star is neutral grey, matching the Bib Gourmand label, instead of
  yellow — on the card and on the map pin badge.

## [1.3.0] — build 52, 2026-09-20

### Fixed
- Restaurant story card: the name is centred like an event, the cuisine sits on
  the distinction line, and the location line shows the street address.
- Restaurants no longer offer "Zgłoś" — the report menu is for live user content
  only, not for seeded events or curated restaurants.
- Multikino Poznań Stary Browar stands at the right place again: 143 pins carried
  pre-fix coordinates because the VPS runs a pre-built bundle that a source fix
  never reached. The bundle is redeployed and the affected pins are corrected and
  geo-locked.

### Changed
- Flight lookups survive a transient Wizzair/Ryanair failure: a cached failure
  marker no longer returns 502 for its whole five-minute TTL, and one delayed
  retry covers network errors, timeouts, 429 and 5xx. Live flight failures now
  reach Sentry.

## [1.3.0] — build 51, 2026-09-20

### Fixed
- Restaurant pins keep the red gradient with the fork and knife glyph and the
  star badge — the shared photo is only the story background, never the pin.
- Restaurant pages open in the in-app browser. Their domains are outside the
  fixed allow-list, so the first navigation was handed to Safari.
- Restaurant cards show the street address, not just the cuisine and city.
- The story badge strip no longer shows a meaningless "RESTAURANT" source badge
  next to the "Restauracje" tag.

## [1.3.0] — build 50, 2026-09-20

### Added
- "Restauracje" tag: 49 curated Michelin Guide places (11 stars and 38 Bib
  Gourmand) across Polish cities. Stars show a corner badge on the pin; the card
  names the distinction and links to the restaurant's own website. Places are
  evergreen — they appear on every day, not tied to an event date.
- Every restaurant shares one placeholder photo, served from the backend like any
  other event image.

### Changed
- Changing the airport on the trips minimap no longer makes the "Samolot" filter
  jump: the minimap sync no longer echoes a programmatic position back as a user
  selection.

## [1.3.0] — build 49, 2026-09-20

### Changed
- Wycieczki map pins carry identity: a match draws a gradient of the two team
  colours with the stadium glyph, a run draws its distance-palette gradient with
  the runner. Group pins stay the same but get a faint blue sheen so they are not
  fully static.
- Partner banner chevron was drawn in the gradient's own end colour and was
  therefore invisible; it now uses the banner foreground. The eSIM banner reads
  "Karta eSIM — bez limitu w Europie!" / "Poczuj wolność na wyjeździe, od 16 zł".
- Choosing a bus day no longer pins that day to the screen edge; the strip keeps
  its position, like the flight timeline.

## [1.3.0] — build 48, 2026-09-20

### Added
- Return bus section in Wycieczki: a second, independent direction (event city →
  origin) with departures from the event day forward a week. Both directions
  share one component.

### Changed
- Bus offers are listed by departure time; the fastest is badged "Najszybszy,
  <czas>" in green and the cheapest price is green, with a "Najtańszy, <czas>"
  note. The route header sits above the day tabs, and the event day is marked
  with a border and the event icon.
- Bus loading, empty and error states share the offers-card shape, so switching
  days no longer makes the sheet jump.
- Partner banners use a horizontal gradient (blue left, red right for Airhelp;
  a warm cream-to-orange for the eSIM card), and the chevron carries the
  gradient's end colour.

## [1.3.0] — build 47, 2026-09-20

### Added
- Bus day tabs in Wycieczki: a week of departures ending on the event day, opened
  on the event day and scrollable back, so a morning departure can still make an
  evening event. Picking a day reloads the offers.

### Changed
- Bus card now leads with the route ("Poznań → Berlin") and lists up to three
  departures, the cheapest first and then the earliest. The whole card opens the
  booking page; the chevron only marks it as tappable.
- Flights with no fare left for the day now read "Bilety wyprzedane".
- Partner banners are compact: the call-to-action pill is gone and the chevron
  sits on the right, so the two banners take a fraction of their old height and
  no longer outweigh the core sections.

## [1.3.0] — build 46, 2026-09-20

### Added
- Partner banners under the attractions in a Wycieczki event sheet: an Airhelp
  flight-compensation card and an Airalo eSIM card. Full-width cards with the
  partners' own colours, rounded corners, a clear call to action and a chevron;
  the whole card opens the partner page in the in-app browser. A revenue
  add-on, kept separate from the core sections.

## [1.3.0] — build 45, 2026-09-20

### Added
- Anonymous usage analytics on the backend: which features are used (events,
  flights, buses, attractions, stays, outbound link clicks) as daily totals,
  with no user, device or IP. A `/r/:token` shortlink counts booking clicks and
  redirects. Error monitoring (Sentry, EU) reports failures without any
  identifier. The privacy policy names the processors and the legitimate
  interest.

## [1.3.0] — build 44, 2026-09-19

### Added
- Bus option in Wycieczki next to the flights: a "Samolot | Transport publiczny"
  dropdown (default Samolot) switches the section between the flight board and
  live FlixBus offers from the origin city to the event city, showing the
  cheapest ride ("od XX zł"), its hour and duration, and a "Sprawdź na FlixBus"
  button that opens the prefilled booking page. No route shows an honest "Brak
  połączeń busem", a failure shows retry — never a made-up fare.

### Changed
- Onboarding screen rebuilt around a looping background video: the full 15-second
  clip plays behind a bottom-anchored dark gradient, with a small logo and app name,
  the headline "Jedna mapa", a subheadline, and the white Sign in with Apple button.
  The clip is muted, paused in the background, and replaced by a plain background
  when Reduce Motion is on.

### Changed
- Wycieczki explorer: entering Europe or changing the city now frames the whole
  continent at the maximum manual zoom-out, so every arc and event is visible.
- Hotel map: the "Zobacz więcej" list opens at the large detent instead of medium.
- Trips sheet: a flight change no longer re-renders the hotel map for anchors that
  are tied to the event location ("Przy wydarzeniu", "Centrum").
- Toasts (day change, loading, empty) sit directly above the Lokalne | Europa
  switch instead of a fixed offset.
- Category switch: the loader shows next to the Lokalne | Europa labels, not on the
  Home icon.
- Distance chips in a run hero scroll only when they do not fit.
- In-app browser loads cleartext provider links (ATS) and shows a visible failure
  state instead of a blank page.
- Europe event map flags: an empty-image pin uses the same glyph as the story
  preview placeholder; no airplane leaks into local events.

## [1.3.0] — 2026-09-11

### Added
- Wizzair flights in Wycieczki next to Ryanair: every destination served by both
  carriers gets its own flight board (prices, hours, best pair) sorted cheapest
  first, with its own brand-coloured "Kup w Wizzair" / "Kup w Ryanair" button and
  its own booking link. The route rail names every carrier that flies it.
- Wycieczki has no invented fares left: a failed or empty live lookup shows "Nie
  udało się pobrać lotów" with a "Spróbuj ponownie" retry.
- Wycieczki (Trips) category on the map: pick a Polish origin airport, browse
  European soccer + running events per day (0–89 day slider), native bottom
  sheet with a Ryanair-style flight calendar (outbound before / return after the
  event), multi-airport rail with best-pair pre-selection and "Lecimy ✈" booking.
- Live Ryanair flight prices: backend fetches the open farefinder endpoints
  (`availabilities` + `cheapestPerDay`, no bot-wall), cached in D1
  (`flight_cache`); events are filtered to only those reachable by air from the
  chosen origin (geo ≤200 km + strict before/after flight window), each tagged
  with its `reachableAirports`.
- In-app browser now blocks geolocation / push-notification prompts from
  providers (JS stubs + camera/mic capture denied).
- Biegi (runs) in Wycieczki: worldsmarathons.com as a second event provider
  (90-day backfill + weekly VPS replenish, Europe-filtered, `meta` carries
  distance/surface/start time/price), and a run-specific sheet hero (distance,
  details, venue map) sharing the flight timeline with a "BIEG" marker.
- Wycieczki tag bar: a default "Wszystkie" pill and a per-tag event count badge
  (`GET /travel/tag-counts`, Europe-wide for the selected day).

### Changed
- Wycieczki events are fetched Europe-wide: the artificial airport-centred bbox
  is gone, so reachable Portugal/Iceland/Ireland events are no longer clipped.
  The per-tag badge is derived from the same response as the pins, so badge and
  pins always agree, and toggling a tag makes no request. `GET /travel/tag-counts`
  is removed.
- Ryanair and Wizzair route snapshots re-pulled from the carriers.
- Wycieczki events show up immediately and refine themselves: the map pins come
  from D1 at once, the flight-reachability filter lands a moment later (the
  response says `enriched: false` and the app asks again). Reachability now walks
  the routes with a two-at-a-time pool, retries each route twice, caches Wizzair
  timetables per route and month for 24 h and failed routes for 5 minutes, and
  never invents a result: a route that fails simply does not count, and when every
  route fails the app shows the retry toast. Cold month: 2.2 s for the pins,
  filtered answer right after (0.2 s), cached after that (0.08 s).
- Wycieczki match header shows the league (ESPN league id → name, stored at
  ingest), the "vs" label is gone, and the bar has room above the sheet handle.
  The hero leads with the stadium name (bold) and the city, left-aligned above
  the map.
- Wycieczki run hero drops the provider surface/difficulty tags; the distances
  read inline ("Dystans: 5 km, 10 km") and the sticky header keeps the run title
  with the distance under it and the date on the right.
- A match whose location is only the city airport (10% of matches, no venue
  geocode) hides the map and says so instead of pinning the wrong place; a real
  stadium coordinate zooms in to the 3D stadium.
- Best-flight pick now trades the fare against the hotel nights a trip forces
  (350 zł per night, 500 zł on a Saturday): a cheap fare a week before the event
  loses to a dearer one the day before, because the extra nights cost more than
  the fare saves.
- Story card badges (SPONSOROWANE / tags / source) moved to the bottom so they
  no longer crowd the title.
- Event tag chips always show their count (zero included); chips sort by count
  (desc, then alphabet), with "Inne" pushed last when empty.
- Sport + Sztuka tags retired — their events are reassigned to "Inne".
- MTP (Targi Poznańskie) events are now all-day (start 00:00 instead of 10:00).
- Wycieczki flight calendar now spans ±7 days around the event and marks "dziś";
  the sheet hero shows the event hour, and the match sheet zooms to the stadium
  (3D).
- Wycieczki booking CTA appears with a single selected flight (one-way link) or
  two (round trip); "Wszystkie" is the default tag; the chosen airport is
  remembered; the map defaults/max zoom out covers the whole of Europe.
- A small loader on the category switcher (Wydarzenia left, Wycieczki right)
  shows during day/place fetches, kept for at least 250 ms.
- Wycieczki sheet sections: Noclegi (Ekonomiczne / Polecane / Premium filter),
  Atrakcje, Transport (mini-map + Google Maps), Wynajem samochodu and
  Ubezpieczenie. A "Zobacz więcej" tile opens a full vertical list, and every
  section shares one planner state (chosen flight + hotel).
- New `GET /travel/places` supplies the section items (deterministic catalogue
  until a real provider exists).
- Flights draw as curved arcs; the flight loader is a day-cell skeleton, so the
  section no longer jumps while prices load.

### Fixed
- Wizzair flights self-heal when Wizzair retires an API version: the backend
  now refreshes the cached version on HTTP 503 (was 404 only) and the fallback
  is 29.17.0, so the 29.16.1 retirement no longer blanks the flight boards.
- Wycieczki tag badges match the map pins: the count is the reachable events per
  tag for the selected day, not the whole of Europe.
- Wycieczki: changing the airport no longer wipes the map. The previous pins stay
  until the new ones arrive, a new choice always cancels the request in flight,
  and a failed or too-slow load (10 s) shows a short "Coś poszło nie tak, spróbuj
  ponownie" toast instead of a dead spinner.
- Wycieczki reachability now looks up fares only for the airports near the day's
  events (2-8 instead of 89-208 routes): the first load on a new airport drops
  from 10-27 s to 1-3 s. The event list is unchanged.
- Run events use the provider's local date and time (was UTC): the date no
  longer shifts by a day and an unknown start time is hidden instead of shown as
  a wrong hour (e.g. 22:00).
- Wycieczki sheet: changing the destination airport no longer resizes the sheet
  (the flight card keeps its height while prices load).
- Wycieczki hero CTA: soccer shows "Zobacz więcej" (was "Kup bilet"), and a run
  without a price shows "Zobacz więcej" too.
- Hotel and attraction cards open the in-app browser instead of the system
  browser (booking.com / getyourguide.com / espn.com added to the allow-list).
- Wycieczki sheet keeps a consistent gap to the handle for grouped and single
  events.
- The in-app browser is a separate sheet now: closing it keeps the event sheet
  open underneath.
- Soccer matches show the venue's local time and date (were shown in the app's
  timezone, so UK/Portugal were off by an hour). Existing matches were updated.
- Soccer crests use the club's real colour from the provider (was a generated
  colour); existing matches were updated.
- The flight CTA is a full-width button like the hero: it reads "Wybierz lot aby
  kupić bilet" until a leg is picked, then "Kup bilet" / "Kup bilety" with the
  price.
- Hotel and attraction previews load the full list, so "Zobacz więcej" stays
  after switching the hotel filter.
- The "Open in" map picker no longer closes the event sheet; groups no longer
  jump horizontally on first load; the event pager is off for a single event and
  the airport rail is off for a single airport.
- Soccer matches show the provider's team codes (BEL, FRA, …) on the crest
  instead of generated initials; existing matches were re-fetched.
- Wycieczki sheet no longer flashes full width before settling to its padding.
- The flight CTA is always visible: it enables once at least one leg is picked
  and disables when both are cleared. It buys a one-way outbound, a one-way
  return, or both, and reads "Kup bilet" / "Kup bilety".
- The destination-airport picker is a swipeable map rail (arc + route label +
  dots) instead of the blue pills; swiping changes the airport.
- Tapping the selected flight day again deselects it.

### Changed
- Bottom navigation is now the category switch: Mapa (Wydarzenia), Samolot
  (Wycieczki), Profil. The floating category pill and the "+" UGC button are
  gone; adding content is temporarily disabled (screen kept, no entry point).
- "Wyloguj się" moved to the Profile screen; Settings keeps only account
  deletion. The events icon in the bottom bar is a home icon.
- Events and Trips: tags are multi-select (all by default, the last one stays
  on, the choice is remembered) and the "Wszystkie" chip is gone. A Data chip
  opens a day sheet (0–5 days for events, 0–89 for trips) synced with the day
  rail; a past day falls back to today on launch.
- Onboarding lists the real benefits: European trips (event, flights, stay,
  attractions), local events, and what is happening nearby.
- The trips sheet shows a compact sticky header once the hero scrolls away —
  team crests (soccer) or the race distance (runs) plus the event time — and
  tapping it scrolls back to the top.
- Soccer sheet shows the stadium name (from the provider) and a soft team-colour
  gradient across the full sheet width; the destination map marks the arrival
  airport with a landing-plane icon; the section heading reads "Wybierz lot".
- Trips sheet: the gamestrip is a fixed top inset of the page (`safeAreaInset`),
  so it stays glued to the top while the page scrolls under it and never leaves a
  gap when the page overscrolls. One constant look, on an opaque background with
  two soft radial team-colour glows and a soft bottom shadow.
  Soccer puts the crests and names on the sides with "vs" and the date · time in
  the centre; runs show the race name in the bar. The group dots sit at the bottom
  of the bar. Below it both kinds use one shared detail layout: headline, optional
  tags, city, map and ticket button, all left aligned. The run distance and tags
  show here; soccer shows the stadium name.
- Loading never resizes the sheet: the ticket strip, the buy button, the
  destination rail and the place cards all keep a fixed height between their
  skeleton and their loaded state.
- Wycieczki sheet scrolls smoothly: event cards are built only as they come on
  screen, the map behind stops refreshing while trips is open, the sheet is
  opaque, hotels and attractions load once instead of every time the section
  scrolls in, and the ticket strip no longer uses a mask.
- The full hotel or attraction list opens as a sheet over the event card, so the
  card underneath is not rebuilt and the chosen flights stay.
- "Noclegi" shows live hotel prices on a Stay22 map widget instead of invented
  cards: Booking.com hotels only, pick the area (Przy wydarzeniu / Centrum /
  Przy lotnisku), the dates follow the chosen flights, and a tap opens a
  full-height sheet with the chosen date range under the title and one
  "Dostosuj" list (Lokalizacja, Cena — "Za noc" by default or "Za całość (3 noce,
  11-14 listopada)", Standard, Ocena gości). Hotel cards open Booking in the
  system browser. Before a flight pair is chosen the dates default to the night
  before the event. The map loads only when the section scrolls into view, and
  WebKit is warmed up in the background. The fake hotel, car and insurance
  catalogues are gone.
- The "Atrakcje" section shows real tours and activities from Viator for the
  event's city: photo, title, rating, duration, free cancellation and a
  "Sprawdź dostępność" link that opens the Viator page in the in-app browser.
  Hotels and other local rows stay as they were. The Viator destination
  catalogue is refreshed weekly and products are cached per city for a week.
- Run events show the distance range in the bar ("10 km – 21.1 km") and every
  offered distance as "Dystans:" tags above the map, smallest first.
- Run colour scales from light (short, asphalt) to dark (long, trail, ultra) from
  the provider's real distance, surface and difficulty.
- Run surface and difficulty show Polish labels (Asfalt, pagórkowaty, …).
- Race links stay in the in-app browser with a wider policy (they redirect to
  external hosts); other links still use the fixed list.
- The tapped map pin sits lower (0.40) so it is not hidden under the filters.
- Swiping between events in a group no longer jumps, and returning from
  "Zobacz więcej" keeps the sheet at full height.
- Events download by 50 km squares: moving the map inside a downloaded square
  makes no request; leaving it downloads only the new squares (max 5 kept). The
  20s refresh downloads only the squares on screen.
- Wycieczki sheet loads lazily: flights only for the active page, and place
  sections only when they scroll into view. The flight loader re-runs when the
  page comes back from the hotel list, so it never spins forever. The buy button
  reserves its exact height while loading, so the content does not jump when the
  prices arrive. The full list loads on "Zobacz więcej" and fetches more as you
  scroll.
- "Zobacz więcej" expands the same sheet to large and shows the list inline, with
  a native back button and a loading skeleton.
- The expanded list shows the details first and a full-width image below, with a
  right chevron per row.
- Changing the destination airport swaps the flight prices in place; the sheet
  no longer jumps or blanks.
- Tapping the venue map opens a picker for Google Maps or Apple Maps.
- Hotels: the filter is a bottom sheet (default Ekonomiczne) and the price shows
  "X zł za noc" with the total for the chosen number of nights.
- One accent colour for all CTAs; clearer section headers and spacing.
- Transport, car rental and insurance sections are hidden until their data
  exists.

## [1.2.1] — 2026-09-08

### Added
- Map tag filter badges: each tag chip (and "Wszystkie") shows the number of
  approved events for the selected day in the selected city. City-scoped (not the
  map viewport) via the new `GET /stories/tag-counts?city=&day=` endpoint; hidden
  when zero. Counts refresh on app start and on city/day/category/tag change —
  never polled (seeds change ~every 3 days).

## [1.2.0] — 2026-09-07

### Added
- Seed cadence: full-window refill every 3 days (was daily far-edge rolling).
  The refill covers `[today..today+SEED_DAYS_AHEAD+2]` so the app window
  `[today..+5]` is never left with unseeded days between refills. Nightly
  warm jobs (kupbilecik / Awin) run only on seed days (~1/3 the kupbilecik API
  requests). Cadence marker lives in D1 (`seed_cadence`), read by the VPS
  orchestrator and the warms via `GET /admin/seed/cadence`.
- Digest: day-done email now fires only for the current far edge; the watchdog
  scopes missing-provider checks to the last refill window.

### Changed
- App browse window: 5 days forward (was 3) — `DaySliderView` maxDay 3→5.
- `SEED_DAYS_AHEAD` 6→5.

### Fixed
- MTP (Targi Poznańskie) posts had no thumbnail — the map pin resolved a
  non-existent `posts/{id}/thumb.jpg`. Seed posts now carry `thumb_key = media_key`
  (poster reused as thumbnail); 290 existing MTP posts backfilled.

### Changed
- Notifications: Wydarzenia never push. The "new media nearby" notifier now
  delivers Live only; the Wydarzenia toggle was removed from Settings.
- Event tag + source badges on the story card are now dark gray (adaptive to the
  color scheme); SPONSOROWANE / WYPRZEDANE keep their orange / red colors.

## [1.1.0] — 2026-09-05

### Added
- Eventim (Awin affiliate datafeed), MTP annual backfill, going TradeDoubler
  affiliate links, streaming kupbilecik warm, manual Facebook ingest.