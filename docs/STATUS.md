# Project status — session handoff

Last updated: 2026-10-12. Update this file at the end of every session (see `CLAUDE.md`).

## Where we are

Phase 1 complete. Phase 2 sections A (infrastructure), B (Mapbox) and C (curation engine:
scorer, community lookup, curate endpoint with AI blurbs, clarifying-question loop) are
complete. All merged into `develop` via PRs #1–#15 with green CI. `main` still holds only
the initial scaffold: STATUS has said "promote `develop` → `main` after section C is done
and a route has been driven for real"; section C is done, the real drive has not happened. `main` still holds only the initial scaffold; promote `develop` → `main` after
section C is done and a route has been driven for real.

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
4. `GET /api/health` reports ai / db / maps status (all green with current `.env.local`).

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

### Mobile (`apps/mobile`)

Expo SDK 57 + Expo Router scaffold with Plan / Record / Explore / Status tabs. Plan calls
the parse API with the shared tags; Status calls `/api/health`. First native dev build
succeeded with the Xcode 27 beta and ran on the iPhone 17 Pro simulator. Not yet installed
on a physical phone. Map, routing and the recorder are not in the mobile app yet.
`RouteCandidate` now carries `score`; the mobile Plan screen does not display it yet.

### Accounts and environment (values in `apps/web/.env.local` only)

| Service | State |
|---|---|
| Anthropic | Key set, credits added, live parse verified. |
| Mapbox | Public token set and validated (geocoding, directions with annotations, map tiles). |
| Supabase | Project in eu-west-1 (Ireland). PostGIS 3.3.7, full schema applied (8 tables). `DATABASE_URL` is the **direct** host (IPv6-only) and was **unreachable from the dev Mac on 2026-10-09** (no IPv6 route on that network): health reports `db: error`, seed and community lookup untested against Supabase. An IPv4 **pooler** string (session pooler port 5432 or transaction pooler 6543) fixes both this and the Vercel deployment. Publishable key and secret key set. Auth providers (Google, Apple, email) **not configured yet**. |
| Vercel | Not set up yet. |
| Apple Developer / Google Play | Not set up yet. |

## In progress

Nothing mid-flight. `develop` is clean at the merge of PR #15. One loose end: once an IPv4
`DATABASE_URL` is in `.env.local`, run `npm run db:seed` and plan "an hour from Ditchling"
to see the first Community candidate for real (CI already proves the SQL on PostGIS).

## Next, in order (see `docs/PHASE_2.md` for detail)

1. **D1 `/drive/[routeId]` page**: full-screen map, route line, live GPS marker
   (watchPosition), heading-up camera, remaining distance/time. Needs a way to hand a
   candidate from the planner to the page: until E1 saves routes, keep the selected
   candidate in memory / sessionStorage keyed by `feature.properties.id`.
2. **D2 turn cues** from Directions steps (`road_ref`, `road_class`, maneuver type and
   modifier are on every step) as a top banner, advanced by proximity to the next maneuver.
3. **D3 off-route detection**: > 60 m from the line for 10 s → re-request Directions from the
   current position to the next waypoint.
4. **E persistence + auth**: save routes (`routes` table with `ai_query`, the
   `RouteMetrics` and the blurb), Supabase sign-in (Google, Apple, email), JWT verification
   on API routes, explore feed v0.
5. Mobile parity: map + routing + clarifying loop in the Plan tab (show `score`, blurb and
   the Community badge), then the Phase 3 recorder.
6. Deferred from C3 (see ISSUES.md #1, #3, #13): `driving-traffic` profile for the final
   candidates so flow sees congestion; map-match stored community routes to recover
   annotations.
7. Promote `develop` → `main` once a route has been driven for real with D1–D3.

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
- The Claude Code iOS Simulator panel cannot attach because the Xcode beta bundle has no
  Simulator.app. Headless simctl screenshots work.
- Open Claude Code sessions in `/Users/e1/Documents/Routes` as the primary folder: the desktop
  app's preview server and PR binding only work from the primary folder's `.claude/launch.json`
  and origin remote.

## Open questions for the user

- Supabase transaction-pooler connection string (needed before Vercel).
- Google OAuth client and Apple Sign in with Apple credentials for Supabase Auth (E2).
- iOS bundle identifier: `com.routes.mobile` is a placeholder; decide before TestFlight.
- Elevation source for scenery: Mapbox Terrain-RGB tiles (decode PNG server-side) or the
  Tilequery API on contours; both cost calls per route.

## How to resume in a fresh session

Open Claude Code in `/Users/e1/Documents/Routes` and say:
"Read CLAUDE.md and docs/STATUS.md, then continue with the next item."
