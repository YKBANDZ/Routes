# Project status — session handoff

Last updated: 2026-10-09. Update this file at the end of every session (see `CLAUDE.md`).

## Where we are

Phase 1 complete. Phase 2 section A (infrastructure), B (Mapbox) and C1 (the curation
scorer) complete, plus the "Build my route" wiring. All merged into `develop` via PRs #1–#11
with green CI. `main` still holds only the initial scaffold; promote `develop` → `main` after
section C is done and a route has been driven for real.

### Working end to end today (web, `npm run dev`, http://localhost:3000)

1. Natural-language prompt + smart tags → `POST /api/ai/parse-drive` → Claude (Opus 5.5,
   structured outputs) → typed `DriveQuery`, rendered as a confirmation card. ~7–14 s.
2. "Build my route" → browser geolocation (or a geocoded named start) →
   `POST /api/routes/plan` → loop candidates from Mapbox Directions, each measured and
   scored by `lib/curation/score.ts` → candidate picker ranked by `score.total`, showing
   match %, fit %, "twisty N% · open road N% · mostly B-roads" → route drawn on the map.
   1–5 s, 4–10 Directions calls (capped at 14).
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
| Supabase | Project in eu-west-1 (Ireland). PostGIS 3.3.7, full schema applied (8 tables). `DATABASE_URL` is the **direct** host (IPv6-only); the **transaction pooler** string (port 6543) is still needed before deploying to Vercel. Publishable key and secret key set. Auth providers (Google, Apple, email) **not configured yet**. |
| Vercel | Not set up yet. |
| Apple Developer / Google Play | Not set up yet. |

## In progress

Nothing mid-flight. `develop` is clean at the merge of PR #11.

## Next, in order (see `docs/PHASE_2.md` for detail)

1. **C2 community lookup**: call `find_candidate_routes()` in Supabase before Mapbox and
   merge both candidate pools; score them with `measureRoute` (needs the stored route's
   geometry; annotations will be absent, the scorer degrades to geometry + steps).
2. **C3 `/api/routes/curate`**: scored top-3 + a one-line AI blurb per route; swap the
   planner from `/api/routes/plan` to it. Consider the `driving-traffic` profile for the
   final candidates so the flow score sees real congestion.
3. **C4 clarifying-question loop** in the UI when confidence < 0.6.
4. **D navigation**: `/drive/[routeId]` full-screen map, live GPS marker, turn cues from
   Directions steps (`road_ref` and `road_class` are now on every step), off-route re-routing.
5. **E persistence + auth**: save routes (`routes` table with `ai_query` and the
   `RouteMetrics`), Supabase sign-in (Google, Apple, email), JWT verification on API
   routes, explore feed v0.
6. Mobile parity: map + routing in the Plan tab (show `score`), then the Phase 3 recorder.

## Known issues

- City-centre origins with a short time budget: "an hour from Brighton" now yields a loop
  that leaves town (28 km / 68 min, heading north-west) instead of 12 mi on the seafront,
  but Mapbox's typical-speed model charges ~17 min each way to clear Brighton, so an hour
  buys little open road; the fit score says so honestly. 50 miles from Brighton gives
  78–82 % open-road loops. Rural origins (Ditchling, Macclesfield) are unaffected and good.
- Mapbox `driving` durations are pessimistic on UK A/B roads (Cat and Fiddle at 37 km/h
  average). `ASSUMED_SPEED_KMH` is 45 for the first loop guess; the correction passes use
  the measured durations.
- Claude parse latency is 7–14 s on Opus 5.5 at low effort. Acceptable for now; consider
  `claude-sonnet-5-5` for this call if it becomes a UX problem (set `ROUTES_AI_MODEL`).
- Geocode and Directions caches are in-memory per server instance; fine locally, needs a DB
  cache before multi-instance deployment.
- No terrain source yet, so the scenery score has no elevation term and coastal / forest /
  mountain archetypes lean on the minor-road mix.
- The Claude Code iOS Simulator panel cannot attach because the Xcode beta bundle has no
  Simulator.app. Headless simctl screenshots work.
- The Claude desktop app's preview tool reads `.claude/launch.json` of the session's primary
  folder; when Routes is opened as an *additional* folder, a `routes-web` entry
  (`npm --prefix /Users/e1/Documents/Routes run dev`, port 3000) must exist in that folder's
  launch.json. The entry in this repo works when Routes is the primary folder.

## Open questions for the user

- Supabase transaction-pooler connection string (needed before Vercel).
- Google OAuth client and Apple Sign in with Apple credentials for Supabase Auth (E2).
- iOS bundle identifier: `com.routes.mobile` is a placeholder; decide before TestFlight.
- Elevation source for scenery: Mapbox Terrain-RGB tiles (decode PNG server-side) or the
  Tilequery API on contours; both cost calls per route.

## How to resume in a fresh session

Open Claude Code in `/Users/e1/Documents/Routes` and say:
"Read CLAUDE.md and docs/STATUS.md, then continue with the next item."
