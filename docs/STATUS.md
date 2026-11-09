# Project status — session handoff

Last updated: 2026-11-09 (Phase 3 M1–M3 mobile sign-in, Plan tab and drive screen merged into `develop`, PRs #27, #29, #30). Update this file at the end of every session (see `CLAUDE.md`).

## Where we are

Phase 1 complete. Phase 2 sections A (infrastructure), B (Mapbox) and C (curation engine:
scorer, community lookup, curate endpoint with AI blurbs, clarifying-question loop) are
complete, section D (drive screen, turn cues, off-route handling) is built, drive
telemetry (E0) records every drive, routes are saved and shareable (E1), drivers can
sign in and own their routes (E2), and published routes appear on `/explore` with upvotes (E3).
All merged into `develop` via PRs #1–#24 with green CI (E2 and E3 merged on 2026-10-18), and
`develop` was promoted to `main` (PR #25, 2026-10-18) for the Vercel deployment: project
`routes-app`, production branch `main`, root directory `apps/web`, env vars set by the user;
the public URL is in the Vercel dashboard (the bare `routes-app.vercel.app` name belongs to
someone else). D4 and telemetry retention reached `main` on 2026-10-23 (PR #31); Phase 3
M1–M3 merged into `develop` on 2026-11-09 and are not on `main` yet. Two real drives so far: 2026-10-13 (tunnel; map and position only) and
2026-10-19 (Vercel, signed in, iPhone Safari): cues advanced, the off-route banner,
"Guide me back" and arrival all worked (ISSUES.md R4). That drive also found three gaps, fixed
as D4 on `feature/drive-polish`: the route save at "Start drive" failed silently so the drive
never reached My drives, the driven part of the route was not distinguishable, and arrival
had no End drive button.

### Working end to end today (web, `npm run dev`, http://localhost:3000)

1. Natural-language prompt + smart tags → `POST /api/ai/parse-drive` → Claude (Opus 5.5,
   structured outputs) → typed `DriveQuery`, rendered as a confirmation card. ~7–14 s.
   If confidence < 0.6 or the model set a clarifying question, the card asks it with an
   answer box (max two rounds); the answer is re-sent as `clarifications` and re-parsed.
   "surprise me" → "Roughly how long would you like to drive for?" → "about an hour of twisty
   lanes from Macclesfield" → a routable query.
2. "Build my route" → browser geolocation (or a geocoded named start) →
   `POST /api/routes/curate` → community routes from `find_candidate_routes()` (start within
   8 km, length-bounded) scored first; if three fit well Mapbox is skipped, otherwise loop
   candidates from Mapbox Directions join them, each measured and scored by
   `lib/curation/score.ts` → one small Claude call writes a one-line blurb per candidate
   (`lib/ai/writeBlurbs.ts`, ~6 s, soft-fails to no blurb) → candidate picker ranked by
   `score.total`, showing match %, fit %, the blurb, "twisty N% · open road N% · mostly
   B-roads", and a Community badge with upvotes and start distance for stored routes →
   route drawn on the map. 7–12 s total, 0–10 Directions calls (capped at 14).
   `/api/routes/plan` is the same without blurbs (debug).
3. Point-to-point with a named destination and must-include waypoints (also scored).
4. "Start drive" on the selected candidate saves it as an unlisted route (E1,
   `POST /api/routes/save` → `routes` row with query, score, steps, blurb) and opens
   `/drive/<routes.id>`: the candidate is also handed over in sessionStorage
   (`lib/drive/handoff.ts`) for speed, and any tab or device without it loads the route
   from `GET /api/routes/[id]`, so the link is shareable (Share button on the drive
   screen). If the save fails the drive still starts under the planner's own id. The
   page shows a full-screen map
   with the route, a GPS arrow, a pitched heading-up camera that follows the driver (drag to
   look around, Recentre to resume), and remaining distance / time / arrival / speed with a
   progress bar. `lib/drive/progress.ts` snaps each fix to the line (windowed, forward-biased
   search so loops and doubling-back roads stay monotonic) and is what D2 and D3 build on.
   Turn cues (D2): `RouteCandidate.steps` → `lib/drive/cues.ts` → a top banner with the
   maneuver icon, "200 yd" / "0.4 mi" / "now", the instruction and a "then …" line when the
   next turn is within 300 m; via-point arrive/depart pairs are dropped; community routes
   (no steps) say "follow the line".
   Off route (D3): more than 60 m from the line for 10 s → amber "Off route · 350 yd from
   your drive" banner, countdown and cues frozen at the last on-route point, dashed line to
   the nearest point on the route ahead; after 60 s or 1 km, "Guide me back" fetches one
   Directions leg (`/api/routes/rejoin`, honouring `avoid`) as the dashed guide. The planned
   route is never replaced. Back within 30 m of the line clears it all.
   Desk testing: append `?sim=1&speed=25` (m/s, optional `&from=<metres>`,
   `&detour=<start>,<length>,<offset>` in metres, negative offset = west) to the drive URL
   in development to play a fake GPS along, and off, the route.
5. Drive telemetry (E0): every Start drive opens a `drive_sessions` row (anonymous
   `client_id`, candidate, offered candidates, query, device, `simulated`) and streams
   `drive_events` (1 Hz fixes, cues, off-route, guide, end) through `POST /api/drives` and
   `POST /api/drives/[id]/events`. Simulated drives are flagged, so filter
   `simulated = false` for real data. Read it with SQL on Supabase, e.g.
   `SELECT outcome, count(*) FROM drive_sessions WHERE NOT simulated GROUP BY 1`.
   Consent, retention and deletion (decided 2026-10-21, ISSUES R6, PR #28): the notice
   "Routes records your position once a second during the drive to improve routing and turn
   cues. Drives made while signed in are linked to your account and can be deleted from My
   drives." is a short line under Start drive with a "What is recorded?" disclosure (full
   wording + retention rule) and appears in full on `/me`; the wording is
   `DRIVE_TELEMETRY_NOTICE` in `packages/shared` so mobile can reuse it. Retention:
   `retain_drive_telemetry()` (db/schema.sql) keeps full 1 Hz detail for 30 days, then thins
   `fix` events to the first per minute (`drive_sessions.thinned_at` marks done drives), and
   deletes the drive 6 months after `started_at`, simulated drives included; pg_cron runs it
   nightly at 03:17 UTC on Supabase (job `retain-drive-telemetry`, enabled by `db:apply`
   itself). Anonymous drives: `DELETE /api/drives?client_id=<uuid>` and "Delete this device's
   drive history" on `/me` (anonymous view) erase everything the browser's `client_id` made
   without an account; signed-in "Delete my drive history" also passes the `client_id` so the
   device's pre-sign-in drives go too. As of 2026-11-09 the job has run 19 times without a
   failure and nothing has been thinned yet; the oldest drive is from 2026-10-13, so the first
   thinning happens around 2026-11-12.
6. `GET /api/health` reports ai / db / maps status (all green with current `.env.local`).
7. Accounts (E2): "Sign in" in the site header → `/sign-in` → email magic link (Google and
   Apple appear once their providers are enabled in Supabase; the page reads the project's
   public settings). The link lands on `/auth/callback`, which sets the session cookie
   (`@supabase/ssr`) and sends the browser on to `next`. Every API route resolves the caller
   with `lib/auth/user.ts` (cookie or `Authorization: Bearer`, verified via `getClaims`) and
   upserts the `users` row (`users.id` = Supabase auth id, handle from the email). Saving a
   route sets `author_id`, starting a drive sets `drive_sessions.user_id`. `/me` lists the
   driver's saved routes with Drive / Share / Publish (visibility `public`) / Delete, a
   units preference, sign out and "Delete my drive history". Anonymous use still works
   exactly as before. Row-level security is on for every table (public routes and own
   rows readable; all writes go through the API, which connects as the owner).
   Local test without email: a scratch script can call the admin API
   (`auth.admin.createUser` + `generateLink({ type: "magiclink" })`) and open
   `/auth/callback?token_hash=<hashed_token>&type=magiclink&next=/me` (the E3 session did
   exactly this with a scratch script: `createUser({ email_confirm: true })`, then
   `generateLink`; the user `explorer@example.com` now exists in Supabase Auth).
8. Explore feed (E3): "Explore" in the site header → `/explore` →
   `GET /api/explore?sort=top|new` reads the `public_route_feed` view (public routes only, with
   the author's handle, the start waypoint name, the path simplified to ~30 m and the count of
   real drives from telemetry) plus the caller's own `route_votes` row. Each card: a Mapbox
   Static Images map of the route (`lib/map/staticMap.ts` encodes the thinned path as a
   polyline and halves the point count until the URL fits Mapbox's 8 KB limit; an inline SVG
   of the line when there is no token), distance / time / loop / origin, the blurb, up to
   four tags, `@handle`, "driven N times", the upvote count and "Drive this route"
   (`/drive/<id>`, which already loads any public route). Signed in, the upvote button toggles
   `POST /api/routes/[id]/vote` with `{ value: 1 | 0 }` (optimistic; the server's count
   wins); anonymous visitors get a sign-in link instead. Authors publish from `/me`.
   Fetched client-side; 50 routes, no pagination or "near me" yet.

### Curation scorer (C1, `apps/web/src/lib/curation/score.ts`)

- `measureRoute(route)` → `RouteMetrics`: curviness (bearing-change density + windowed
  sinuosity, measured on open-road segments only, junction turns and roundabout/U-turn spins
  dropped), road-class shares (Mapbox Streets v8 classes via step intersections), built-up
  share (posted 20/30 mph limits → class → expected speed), escape/return corridor (km and
  minutes), speed bands, speed-to-limit ratio, scenery proxy (elevation hook ready, no
  terrain source yet).
- `scoreRoute(query, metrics, fit)` → `RouteScore`: weighted mean of fit (×2), curviness,
  roads (archetype affinities), urban, flow (crawl share only: the driving profile's speeds
  reflect geometry, not traffic), scenery (×scenery_priority).
- Calibrated on four recorded Mapbox routes in `__fixtures__/` (Cat and Fiddle 0.76
  curviness, Ditchling Weald loop 0.22, M23 0.03, Brighton city loop 0.37 open-road portion
  but 62 % built-up). 56 tests: `npm test` (node:test via tsx), part of `npm run verify`.

### Mobile (`apps/mobile`, Phase 3 in progress)

Expo SDK 57 + Expo Router with Plan / Record / Explore / Account tabs. Plan calls the parse
API with the shared tags. Phase 3 M1 (sign-in, PR #27): Supabase Auth on the
phone (`lib/supabase.ts`: supabase-js + AsyncStorage, PKCE; `lib/auth/session.ts`:
`useCurrentUser`, Google / Apple through the system auth sheet, email magic link or code,
`routes://auth/callback` deep link), and every API call carries `Authorization: Bearer`
(`lib/api.ts`). The Account tab shows the profile, a units switch, sign out and the API
status rows. M2 (PR #29): the Plan tab is at parity with the
web planner: the shared `plannerReducer`, the clarifying loop, "Build my route" with the
device location or a named start, the candidate picker (score, fit, blurb, Community
badge) and "Start drive" saving the route and opening `/drive/[routeId]`. M3
(PR #30): the drive screen on `@rnmapbox/maps` (Mapbox SDK
v11, no download token needed) with the heading-up camera, arrow, cues, off-route banner and
"Guide me back", the driven part dimmed, arrival with End drive, Share, keep-awake and
telemetry; the pure drive logic (`drive-progress`, `drive-cues`, `drive-offroute`) plus
`clarify`, `saved-routes`, `telemetry-batcher` and `DriveHandoff` (D4 shape, with
`pending_save`) now live in `@routes/shared` and the web app imports them from there.
Still to do on mobile: M4 recorder, M5 Explore + My drives. Env
values live in `apps/mobile/.env.local` (`EXPO_PUBLIC_SUPABASE_URL`,
`EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_MAPBOX_TOKEN`, mirrored from the web's
`.env.local`; see `.env.example`). Dev builds run on the iPhone 17 Pro simulator (headless,
Xcode 27 beta); not yet installed on a physical phone, so M1–M3 are proven on the simulator
only (`docs/PHASE_2.md`, Phase 3 section).

Typed routes: `.expo/types/router.d.ts` is regenerated by `npx expo start` or
`npx expo customize tsconfig.json` (answer the prompt with Enter); a stale copy makes
`tsc` reject new screen paths.

Headless simulator workflow (no Simulator.app, nothing can tap): build with
`DEVELOPER_DIR=… npx expo run:ios --device <udid> --no-bundler` (prebuild + `pod install`
with the UTF-8 locale first when native deps changed), start Metro (`routes-mobile-metro`
in `.claude/launch.json`), then `xcrun simctl launch --terminate-running-process booted
com.routes.mobile`: the dev client reconnects to the last Metro URL on its own. Do not use
`simctl openurl` for navigation: every custom-scheme link raises a system "Open in Routes?"
alert that only a tap clears (reboot the simulator to get rid of it). Instead set
`EXPO_PUBLIC_DEV_START=/sign-in` (any route) in `apps/mobile/.env.local`, restart Metro and
relaunch: `_layout.tsx` opens that screen on launch in development bundles. The Plan tab
takes `/(tabs)?dev_prompt=<url-encoded prompt>&dev_build=1&dev_start=1` to type, parse,
build and start a drive on launch (a named start such as "from Ditchling" avoids the
location prompt; every launch saves a route, so clear the variable afterwards). When
candidates arrive the Plan screen scrolls to them. The drive screen takes
`/drive/<routes.id>?sim=1&speed=25` (`&from=<m>`, `&detour=<start>,<length>,<offset>` as on
the web) and loads the saved route from the API, so the M3 screenshots came from
`EXPO_PUBLIC_DEV_START=/drive/<id>?sim=1&speed=25` with a route id read from Supabase.
Adding a native dependency (`@rnmapbox/maps` did) means `expo prebuild` + `pod install` +
`expo run:ios` again (about 10 minutes with the Mapbox SDK). Screenshot with
`xcrun simctl io booted screenshot <file>`. The bearer transport was proven with a scratch
script: admin `generateLink` → `verifyOtp` → `GET /api/me` with the token returns the user.

### Accounts and environment (values in `apps/web/.env.local` only)

| Service | State |
|---|---|
| Anthropic | Key set, credits added, live parse verified. |
| Mapbox | Public token set and validated (geocoding, directions with annotations, map tiles). |
| Supabase | Project in eu-west-1 (Ireland). PostGIS 3.3.7, full schema applied (10 tables, RLS on since E2). `DATABASE_URL` is the IPv4 **session pooler** (port 5432) since 2026-10-12; health green, `npm run db:seed` run, community lookup verified live (Ditchling loop returned). Use the **transaction pooler** (port 6543) in Vercel's env when deploying. Publishable key and secret key set; `NEXT_PUBLIC_SUPABASE_URL` corrected to the project URL on 2026-10-14 (it held the `/rest/v1/` service URL). Auth: **email magic link, Google and Apple all enabled** (Google/Apple configured by the user, confirmed 2026-10-21; magic links still on the built-in SMTP, 2 emails/hour); JWT signing is the legacy symmetric secret (ISSUES #19). **pg_cron 1.6.4** enabled on 2026-10-21 by `npm run db:apply`; job `retain-drive-telemetry` (03:17 UTC daily) is live, check runs with `SELECT * FROM cron.job_run_details ORDER BY start_time DESC LIMIT 5`. |
| Vercel | Deployed: project `routes-app`, production branch `main`, root directory `apps/web`, env vars set by the user; `develop` builds as a preview. The public URL is in the Vercel dashboard. |
| Apple Developer | In use for Sign in with Apple (configured by the user, confirmed 2026-10-21). No TestFlight build or physical-phone install yet; the bundle id is still a placeholder (ISSUES #11). |
| Google Play | Not set up yet. |

## In progress

Nothing is in flight: no open PRs as of 2026-11-09, and the last code change was on
2026-10-26. `develop` is 15 commits ahead of `main` (M1–M3).

## Recently shipped

**Phase 3 M1–M3** (PRs #27, #29, #30, merged into `develop` on 2026-11-09, not on `main`):
details under "Mobile" above. They also moved the web app's drive logic into
`@routes/shared`, so that refactor reaches production on the next promotion to `main`.

**Telemetry consent, retention and anonymous deletion** (PR #28, merged 2026-10-23, on `main`
via PR #31): the notice wording, `retain_drive_telemetry()` on pg_cron and device-level deletion
(ISSUES #18 → R6; details under "Working end to end", item 5). The schema on Supabase already
includes the D4 `save_failed` kind, the retention function and the cron job.

**D4 drive polish** (PR #26, merged 2026-10-23, on `main` via PR #31), from the
second real drive:

- Save robustness: "Start drive" waits up to 12 s (was 8) via the shared
  `lib/routes/saveClient.ts`; on failure the handoff carries `pending_save` (prompt, model,
  error code) and the drive screen retries once with a 25 s budget, re-stashes the route id
  under the URL's planner id, re-sends the telemetry start so `drive_sessions.route_id` is
  filled (`openDriveSession` now updates a null `route_id` on conflict, same client only) and
  shows the Share button. Either failure is logged as a `save_failed` event (stage planner or
  drive, error code) and a dismissable notice says the drive will not appear in My drives.
- The driven part of the route is drawn grey (`RouteMap` `progress` prop → `line-gradient`
  on a `lineMetrics` source), amber ahead, so a road the loop covers twice reads correctly.
- "You've arrived" has an End drive button; ending lands on `/me` when signed in with a
  saved route, else the planner.

The schema on Supabase matches `db/schema.sql` as of PR #28 (D4's `save_failed` event kind
plus the retention function and cron job).

### State of the data (read from Supabase, 2026-11-09)

- 22 non-simulated sessions and 7 simulated ones. The last substantial drive is 2026-10-19
  (929 fixes); every session after it has 1–16 fixes, so they lasted seconds.
- 3 users, 0 `route_votes`, 0 `drive_recordings`. Routes: 17 unlisted AI routes and the 3
  seeded public ones, so nobody has published a route to `/explore` yet.

## Next, in order (see `docs/PHASE_2.md` for detail)

1. **M1–M3 on a real iPhone.** The user decides the bundle id (ISSUES #11) and adds
   `routes://auth/callback` to Supabase's redirect allow-list (ISSUES #22); then a dev build on
   the phone and a real drive. Afterwards check My drives: that one drive tests the mobile drive
   screen and the save fix together (ISSUES #21). If the save fails, the `save_failed` event in
   `drive_events` names the stage and error code; the Vercel function log for
   `POST /api/routes/save` has the server side.
2. **Promote `develop` to `main`** when the user asks, after checking the web drive screen on
   the preview, because M1–M3 moved its drive logic into `@routes/shared`.
3. **Deploy follow-ups**: Supabase Site URL and redirect list for the Vercel domain, a real
   SMTP provider, asymmetric JWT keys (ISSUES #19), the Functions region in Europe, and the
   DB-backed geocode / Directions cache (ISSUES #5) now that each function instance starts
   cold. These were open on 2026-10-23; dashboard state cannot be read from a session.
4. Mobile parity (Phase 3): M4 background recorder, then M5 Explore + My drives.
5. Feed v1 when there are real routes to show: pagination, "near me" ordering (the view
   already carries `start_point_geojson`), server rendering of `/explore` for sharing, seed
   `route_votes` instead of fake counts (ISSUES #20), downvotes if wanted (the API already
   accepts `-1`).
6. Deferred from C3 (see ISSUES.md #1, #3, #13): `driving-traffic` profile for the final
   candidates so flow sees congestion; map-match stored community routes to recover
   annotations (which would also give them steps for D2).

## Enabling Google and Apple sign-in (done 2026-10-21; kept for a second environment)

Both providers are enabled on the project (ISSUES R5). The steps below are what it took, for
a staging project or a re-key. The code is done; each provider is a dashboard job. Supabase's callback URL for both is
`https://<project-ref>.supabase.co/auth/v1/callback` (shown on each provider's page under
Authentication → Providers in the Supabase dashboard).

**Google** (about 15 minutes, free):
1. https://console.cloud.google.com → create a project "Routes" (or reuse one).
2. APIs & Services → OAuth consent screen → External → app name "Routes", support email,
   developer email → save. Scopes: leave default (email, profile, openid). Add yourself as a
   test user while the app is in "Testing"; publish the app before launch so any Google
   account can sign in.
3. APIs & Services → Credentials → Create credentials → OAuth client ID → Web application.
   Authorised JavaScript origins: `http://localhost:3000` and the production URL.
   Authorised redirect URIs: the Supabase callback URL above. Create → copy the Client ID
   and Client secret.
4. Supabase dashboard → Authentication → Providers → Google → enable, paste Client ID and
   Client secret → Save.
5. Reload `/sign-in`: "Continue with Google" appears on its own.

**Apple** (needs the paid Apple Developer account; about 30 minutes):
1. https://developer.apple.com/account → Certificates, Identifiers & Profiles →
   Identifiers → + → App IDs → App → bundle id (decide ISSUES #11 first, e.g.
   `com.routes.app`) → tick "Sign in with Apple" → register.
2. Identifiers → + → Services IDs → identifier like `com.routes.web`, description
   "Routes web" → register → open it → tick "Sign in with Apple" → Configure → primary App
   ID = the App ID above; Domains: `<project-ref>.supabase.co`; Return URLs: the Supabase
   callback URL → Save.
3. Keys → + → name "Routes Sign in with Apple" → tick "Sign in with Apple" → Configure →
   choose the App ID → Register → download the `.p8` file once (keep it safe) and note the
   Key ID. Note the Team ID from the account's membership page.
4. Supabase dashboard → Authentication → Providers → Apple → enable. Client IDs: the
   Services ID (`com.routes.web`; add the App ID too for the native app later). Secret key:
   Supabase needs a client secret JWT generated from the `.p8`, Team ID, Key ID and the
   Services ID; the provider page links to Supabase's generator instructions (the secret
   expires every 6 months and must be regenerated). Save.
5. Reload `/sign-in`: "Continue with Apple" appears.

**Both**: Authentication → URL Configuration → Site URL = the production URL once deployed,
Redirect URLs = `http://localhost:3000/**` and `https://<production-domain>/**`.

## Known issues

Everything a session could not fix is logged with its reason in `docs/ISSUES.md`. Summary:

- City-centre origins with a short time budget: "an hour from Brighton" now yields a loop
  that leaves town (28 km / 68 min, heading north-west) instead of 12 mi on the seafront,
  but Mapbox's typical-speed model charges ~17 min each way to clear Brighton, so an hour
  buys little open road; the fit score says so honestly. 50 miles from Brighton gives
  78–82 % open-road loops. Rural origins (Ditchling, Macclesfield) are unaffected and good.
- Mapbox `driving` durations are pessimistic on UK A/B roads (Cat and Fiddle at 37 km/h
  average). `ASSUMED_SPEED_KMH` is 45 for the first loop guess; the correction passes use
  the measured durations.
- Claude parse latency is 7–14 s on Opus 5.5 at low effort, and the C3 blurb call adds
  ~6 s to "Build my route". Acceptable for now; consider `claude-sonnet-5-5` for these
  calls if it becomes a UX problem (set `ROUTES_AI_MODEL`; both calls share it).
- Geocode and Directions caches are in-memory per server instance; fine locally, needs a DB
  cache before multi-instance deployment.
- No terrain source yet, so the scenery score has no elevation term and coastal / forest /
  mountain archetypes lean on the minor-road mix.
- Real-phone behaviour confirmed on 2026-10-19 (iPhone, Safari): 1 Hz fixes at ±5 m, cues
  advancing, off-route after 200 m, guide leg fetched, arrival detected. Still untested:
  the wake lock on iOS Safari, long drives, poor signal. The `?sim=1` playback is
  development-only (`NODE_ENV !== "production"`).
- The route save on the 2026-10-19 drive failed on Vercel with no record of why (the planner
  only logged null). D4 adds the retry and the `save_failed` event; the cause is ISSUES #21
  until the next real drive shows either a saved route or an error code. The six short
  sessions since the 2026-10-23 release all kept their route and logged no failure, which is
  encouraging but not proof.
- Turn cues are text and icon only: no voice, and Mapbox's instruction wording is shown as
  is ("Turn left onto High Street/B2112."). Community routes have no steps until they are
  map-matched or saved with them (E1).
- In the desktop app's browser pane, a hidden pane throttles the page's timers, so the
  simulated drive crawls and screenshots go stale; `document.body.textContent` still reads
  the live state.
- Routes saved before E2 (and by anonymous drivers) have no author, so nobody can edit or
  delete them; anyone with the link can drive an unlisted route (by design). Community
  routes are not re-saved; their existing id is used.
- Authenticated API calls verify the session with a round trip to Supabase Auth because the
  project still signs JWTs with the symmetric secret (ISSUES #19). Magic-link emails are
  capped at 2 per hour on Supabase's built-in SMTP.
- Telemetry retention runs only where pg_cron exists (Supabase). CI applies the schema on
  plain PostGIS and calls `retain_drive_telemetry()` by hand in its smoke test; a Vercel cron
  route was not needed. The anonymous delete is keyed on the browser's `client_id` alone:
  clearing site data orphans those drives until the 6-month deletion, by design.
- The seeded community routes carry hand-written `upvote_count`s (Cat and Fiddle 9,
  Ditchling 4) with no `route_votes` rows, so the first real vote on one resets the count to
  the sum of actual votes (the Ditchling loop went 4 → 1 → 0 during E3 testing). Cosmetic
  until the seed writes votes (ISSUES #20).
- `/explore` is fetched client-side, capped at 50 routes, no pagination, no distance
  ordering; the Mapbox static images use the public token like the live map does.
- The Claude Code iOS Simulator panel cannot attach because the Xcode beta bundle has no
  Simulator.app. Headless simctl screenshots work.
- Open Claude Code sessions in `/Users/e1/Documents/Routes` as the primary folder: the desktop
  app's preview server and PR binding only work from the primary folder's `.claude/launch.json`
  and origin remote.

## Open questions for the user

- Supabase dashboard settings for E2: redirect allow-list, asymmetric JWT keys, SMTP
  provider (ISSUES #19).
- iOS bundle identifier: `com.routes.mobile` is a placeholder; decide before TestFlight.
- Elevation source for scenery: Mapbox Terrain-RGB tiles (decode PNG server-side) or the
  Tilequery API on contours; both cost calls per route.

## Testing on the phone

Browsers only allow GPS and the wake lock over HTTPS, and a real drive leaves home Wi-Fi,
so the phone needs a public URL in front of the Mac (`cloudflared` is installed via Homebrew):

```bash
cd /Users/e1/Documents/Routes && npm run build --workspace apps/web
cd /Users/e1/Documents/Routes && caffeinate -i npm run start --workspace apps/web
cloudflared tunnel --url http://localhost:3000          # second terminal; prints the https URL
```

Open the URL on the phone, plan from where you are, Start drive, allow location. Keep the
laptop open and on power. Simulated playback (`?sim=1`) is development-only, so the phone
test is real GPS. Stop both processes afterwards. The session's docs on the first drive
are in ISSUES.md #16.

## How to resume in a fresh session

Open Claude Code in `/Users/e1/Documents/Routes` and say:
"Read CLAUDE.md and docs/STATUS.md, then continue with the next item."
