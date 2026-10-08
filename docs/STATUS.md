# Project status — session handoff

Last updated: 2026-10-08. Update this file at the end of every session (see `CLAUDE.md`).

## Where we are

Phase 1 complete. Phase 2 section A (infrastructure) and B (Mapbox) complete, plus the
"Build my route" wiring. All merged into `develop` via PRs #1–#9 with green CI.
`main` still holds only the initial scaffold; promote `develop` → `main` after section C
is done and a route has been driven for real.

### Working end to end today (web, `npm run dev`, http://localhost:3000)

1. Natural-language prompt + smart tags → `POST /api/ai/parse-drive` → Claude (Opus 5.5,
   structured outputs) → typed `DriveQuery`, rendered as a confirmation card. ~7–14 s.
2. "Build my route" → browser geolocation (or a geocoded named start) →
   `POST /api/routes/plan` → up to 3 loop candidates from Mapbox Directions → candidate
   picker → route drawn on the Mapbox map. ~1 s, 4–6 Directions calls.
3. Point-to-point with a named destination and must-include waypoints.
4. `GET /api/health` reports ai / db / maps status (all green with current `.env.local`).

### Mobile (`apps/mobile`)

Expo SDK 57 + Expo Router scaffold with Plan / Record / Explore / Status tabs. Plan calls
the parse API with the shared tags; Status calls `/api/health`. First native dev build
succeeded with the Xcode 27 beta and ran on the iPhone 17 Pro simulator. Not yet installed
on a physical phone. Map, routing and the recorder are not in the mobile app yet.

### Accounts and environment (values in `apps/web/.env.local` only)

| Service | State |
|---|---|
| Anthropic | Key set, credits added, live parse verified. |
| Mapbox | Public token set and validated (geocoding, directions, map tiles). |
| Supabase | Project in eu-west-1 (Ireland). PostGIS 3.3.7, full schema applied (8 tables). `DATABASE_URL` is the **direct** host (IPv6-only); the **transaction pooler** string (port 6543) is still needed before deploying to Vercel. Publishable key and secret key set. Auth providers (Google, Apple, email) **not configured yet**. |
| Vercel | Not set up yet. |
| Apple Developer / Google Play | Not set up yet. |

## In progress

Nothing mid-flight. `develop` is clean at the merge of PR #9.

## Next, in order (see `docs/PHASE_2.md` for detail)

1. **C1 scorer** (`apps/web/src/lib/curation/score.ts`): curviness from bearing-change
   density and sinuosity, road-class share, urban share, speed profile, scenery proxy.
   Also move loop via-points away from built-up areas so city-centre origins stop producing
   short, slow loops (known issue below). Pure functions + unit tests with fixture GeoJSON.
2. **C2 community lookup**: call `find_candidate_routes()` in Supabase before Mapbox and
   merge both candidate pools.
3. **C3 `/api/routes/curate`**: scored top-3 + a one-line AI blurb per route; swap the
   planner from `/api/routes/plan` to it.
4. **C4 clarifying-question loop** in the UI when confidence < 0.6.
5. **D navigation**: `/drive/[routeId]` full-screen map, live GPS marker, turn cues from
   Directions steps, off-route re-routing.
6. **E persistence + auth**: save routes (`routes` table with `ai_query`), Supabase sign-in
   (Google, Apple, email), JWT verification on API routes, explore feed v0.
7. Mobile parity: map + routing in the Plan tab, then the Phase 3 recorder.

## Known issues

- Loops generated from an urban origin (e.g. Brighton centre) are short and slow
  (12 mi in 1 h) because via-points land on city roads. Fix in C1.
- Claude parse latency is 7–14 s on Opus 5.5 at low effort. Acceptable for now; consider
  `claude-sonnet-5-5` for this call if it becomes a UX problem (set `ROUTES_AI_MODEL`).
- Geocode and Directions caches are in-memory per server instance; fine locally, needs a DB
  cache before multi-instance deployment.
- The Claude Code iOS Simulator panel cannot attach because the Xcode beta bundle has no
  Simulator.app. Headless simctl screenshots work.

## Open questions for the user

- Supabase transaction-pooler connection string (needed before Vercel).
- Google OAuth client and Apple Sign in with Apple credentials for Supabase Auth (E2).
- iOS bundle identifier: `com.routes.mobile` is a placeholder; decide before TestFlight.

## How to resume in a fresh session

Open Claude Code in `/Users/e1/Documents/Routes` and say:
"Read CLAUDE.md and docs/STATUS.md, then continue with the next item."
