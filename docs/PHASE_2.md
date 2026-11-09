# Phase 2 — Build Checklist

Phase 1 delivered the AI parsing layer, the planner UI and the data model. Phase 2 makes the
`DriveQuery` drive a real map. Each item is sized to be one feature branch → PR into `develop`.

## A. Infrastructure

- [x] **A0. Monorepo.** `apps/web`, `packages/shared`, room for `apps/mobile`. (PR #2)
- [x] **A1. Postgres + PostGIS locally.** `docker-compose.yml` with `postgis/postgis:16-3.4`,
      `npm run db:apply` applies `db/schema.sql`, `DATABASE_URL` documented in `.env.example`.
- [x] **A2. DB client.** `postgres` (postgres.js) lazy singleton in `apps/web/src/lib/db/client.ts`,
      Supabase-pooler safe; `/api/health` reports DB + PostGIS status. GeoJSON helpers and typed
      row models arrive with E1 (first persistence feature).
- [x] **A3. Env validation.** `apps/web/src/lib/env.ts`, Zod-validated, everything optional so
      the app boots with no accounts; features report "unconfigured" instead of crashing.
- [x] **A4. CI.** `.github/workflows/ci.yml`: verify (typecheck, lint, build) + a PostGIS service
      job that applies the schema and smoke-tests inserts and `find_candidate_routes()`.
      Still to do by hand: mark both jobs as required checks on `develop` and `main`.
- [x] **A5. Mobile app scaffold.** `apps/mobile`: Expo SDK 57 + Expo Router, tabs (Plan / Record /
      Explore / Status), Plan screen calling `/api/ai/parse-drive` with the shared tag definitions,
      Status screen hitting `/api/health`, background-location permissions pre-declared so the first
      dev build already supports the Phase 3 recorder. Verified by `expo export` (Metro resolves the
      monorepo), `tsc`, `expo lint`, `expo-doctor`. Not yet run on a device: needs a dev build
      (`npx expo run:ios --device`) once Xcode signing is set up.

## B. Mapbox integration

- [x] **B1. Map shell.** `apps/web/src/components/map/RouteMap.tsx` wrapping Mapbox GL JS v3
      (lazy import inside an effect, so it is SSR-safe), dark style, locate control, GeoJSON
      source + casing/line layers that fit the viewport to a `RouteFeature`. Shared geo types and
      helpers (`LngLat`, `RouteFeature`, `bboxOf`, `haversineM`, `lineLengthM`) in
      `packages/shared/src/geo.ts`. Rendered in the result card in place of the placeholder.
- [x] **B2. Geocoding.** `apps/web/src/lib/geo/geocode.ts`: Mapbox Geocoding v6, `country=GB`
      bias, `proximity` from the driver, 1-hour in-memory cache. (DB cache deferred to E1.)
- [x] **B3. Directions wrapper.** `apps/web/src/lib/geo/directions.ts`: typed Directions v5
      (driving profile), `exclude=` from `DriveQuery.avoid`, GeoJSON geometry, steps, speed
      annotation, 15-minute cache.
- [x] **B4. Loop generation.** `apps/web/src/lib/geo/loops.ts`: three via-points on an arc at
      bearing h±40°, radius from the distance/time goal, deterministic heading spread per origin,
      one proportional correction pass; out-and-back variant. `planRoutes.ts` orchestrates:
      origin resolution (device or geocoded), point-to-point with must-include waypoints, loop
      candidates ranked by fit to the driver's own unit (minutes or km). Exposed as
      `POST /api/routes/plan`; wired into the planner via `useRoutePlanner` with a candidate
      picker and the route drawn on the map.

## C. Curation engine (turning DriveQuery into a route)

- [x] **C1. Candidate scoring.** `src/lib/curation/score.ts`: `measureRoute` (bearing-change
      density + windowed sinuosity → curviness, measured on open road only with junctions and
      roundabouts dropped; road-class share from Mapbox Streets classes; built-up share from
      20/30 mph limits; speed bands; scenery proxy with an elevation hook) and `scoreRoute`
      (fit / curviness / roads / urban / flow / scenery, weights from the DriveQuery). Directions
      now requests `distance,duration,speed,maxspeed` annotations and road classes, parsed by the
      pure `directions-parse.ts`. 56 `node:test` tests on recorded Mapbox fixtures (`npm test`).
      Loops from built-up origins: via-points limited to 2.5 km snapping (sea headings fail
      instead of landing on the seafront), the arc is pushed beyond the town corridor, size
      correction scales only the open-road part, every routed loop is scored and the best per
      heading is offered. (PR #11)
- [x] **C2. Community-first lookup.** `lib/db/routes.ts` wraps `find_candidate_routes()` (public
      routes starting within 8 km, loosely bounded by the requested length, loops only when asked)
      and `lib/curation/community.ts` reshapes rows for the scorer (geometry-only: road mix,
      built-up share and flow are scored neutrally, `RouteMetrics.annotated = false`). The planner
      queries it before Mapbox; three strong matches (fit ≥ 0.5, total ≥ 0.55) skip generation,
      otherwise both pools compete on score. `RouteCandidate.source` / `community` drive a
      Community badge in the picker. `npm run db:seed` inserts three fixture routes; CI seeds and
      runs the planner's query against PostGIS. Verified live against Supabase on 2026-10-12
      (ISSUES.md R3). (PR #13)
- [x] **C3. `/api/routes/curate`.** Same body as `/plan`; runs `planRoutes` then `lib/ai/writeBlurbs.ts`:
      one structured-output Claude call (`BlurbsSchema`, cached system prompt in
      `lib/ai/blurbPrompts.ts`, low effort, 15 s timeout, no retries) writes one line per
      candidate from its metrics; any failure soft-fails to `blurb: null`. Mock mode writes
      deterministic blurbs. `RouteCandidate.blurb`, `CurateRoutesResponse.meta.blurbs`. The
      planner hook now calls `/curate`; the picker shows the blurb. ~6 s extra on Opus 5.5.
      Still on `/plan`: nothing; it stays as the blurb-free debug endpoint. (PR #14)
- [x] **C4. Clarifying-question loop.** `ParseDriveRequest.clarifications` (question/answer pairs,
      max 5) is rendered as a "Follow-up answers" section in the parser's user message (system
      prompt tells the model to honour them and not re-ask); the mock parser folds answers in.
      `lib/ai/clarify.ts` decides when to ask (`confidence < 0.6` or a question set, at most 2
      rounds, never the same question twice, a fallback question when the model gave none).
      `useDrivePlanner` keeps the exchanges and re-parses with them; `DriveIntentSummary` shows
      the answered exchanges, the question with an answer box, and "Build anyway". Editing the
      prompt clears the exchanges; the mobile app sends `clarifications: []`. (PR #15)
- [x] **C5. Wire `onBuildRoute`.** Done early with B4: `DriveIntentSummary` → `/api/routes/plan`
      → candidate picker → `RouteMap`. C3 swapped the endpoint for `/api/routes/curate`.

## D. Navigation & Active Drive Mode

- [x] **D1. `/drive/[routeId]` page.** `components/drive/DriveScreen.tsx`: full-screen `RouteMap`
      (new `fullscreen` variant), route line, arrow marker rotated to the heading, pitched heading-up
      camera that follows the driver (drag pauses, Recentre resumes), bottom panel with remaining
      distance / time / arrival / speed and a progress bar, wake lock, "You've arrived". The planner's
      selected candidate is handed over through sessionStorage (`lib/drive/handoff.ts`, keyed by the
      feature id) from a "Start drive" button. `lib/drive/progress.ts` (pure, 14 tests) snaps fixes to
      the line with a windowed, forward-biased search (loops and doubling-back roads stay monotonic)
      and reports off-route distance, remaining distance/time and heading. `useDrivePosition` wraps
      `watchPosition`; `?sim=1&speed=<m/s>` plays a fake GPS along the route in development. (PR #16)
      Driven with real GPS on 2026-10-19 (ISSUES.md R4).
- [x] **D2. Turn cues.** `RouteStep` (shared) is on `RouteCandidate.steps` (Directions steps incl.
      roundabout `exit`; community routes carry `[]`). `lib/drive/cues.ts` (pure, 12 tests) snaps each
      maneuver onto the line once, guided by the expected distance along so a road the loop runs twice
      resolves to the right pass, drops the arrive/depart pairs at via-points, and `nextCue` picks the
      first maneuver not yet passed (15 m past = done) with a "then …" cue when the next one is within
      300 m. `DriveScreen` shows it as a top banner: maneuver icon, sat-nav distance ("200 yd", "0.4 mi",
      "now"), instruction, "then" line; routes without steps say "follow the line". (PR #17)
- [x] **D3. Off-route: back on track, not re-routing.** Product decision (2026-10-13, after the first
      real drive): leaving the curated drive never replaces it. `lib/drive/offroute.ts` (pure, 8 tests):
      > 60 m from the line for 10 s → "off" (hysteresis: back on at ≤ 30 m); the rejoin target is the
      nearest point on the route *ahead* of the last on-route position (`locateAhead`), never a part
      already driven. `DriveScreen`: amber "Off route · 350 yd from your drive" banner replaces the cue,
      the countdown and cues freeze at the last on-route position, a dashed line is drawn from the car
      to the rejoin point, and after 60 s off or ≥ 1 km away a "Guide me back" button fetches one short
      Directions leg (`POST /api/routes/rejoin`, honouring the drive's `avoid`) drawn as the dashed
      guide. Everything clears when the driver is back on the line. The handoff now carries `avoid`.
      Simulator: `&detour=<start m>,<length m>,<offset m>` (negative = west). (PR #18)

- [x] **D4. Drive polish from the second real drive (2026-10-19).** The save at "Start drive" is
      shared (`lib/routes/saveClient.ts`, 12 s), and when it fails the handoff carries
      `pending_save`; the drive screen retries once (25 s), stashes the route id under the URL's
      planner id, re-sends the telemetry start (`openDriveSession` fills a null `route_id` on
      conflict, same client only), shows Share, and logs `save_failed` (stage, code) on either
      failure with a dismissable notice. `RouteMap` takes `progress` and draws the driven part
      grey with a `line-gradient` (source `lineMetrics`). "You've arrived" gets an End drive
      button (→ `/me` when signed in with a saved route). Schema: `save_failed` event kind; CI
      smoke-tests the re-open and the event. 3 handoff tests. (PR #26)

## E. Persistence & social (foundations)

- [x] **E0. Drive telemetry.** (Added 2026-10-13 at the user's request: nothing was collected before.)
      `drive_sessions` (one per Start drive: candidate, the candidates offered and which was chosen,
      the `DriveQuery`, units, device, simulated flag, outcome and completed fraction) and
      `drive_events` (1 Hz fixes with accuracy / heading / speed / distance along / off-route
      distance, cue changes, off-route enter / leave, guide requested / received / failed, end).
      Anonymous `client_id` in localStorage; `user_id` attaches after E2. `POST /api/drives` opens a
      session (idempotent on the client-generated id, so a reload keeps logging into the same one);
      `POST /api/drives/[id]/events` appends batches of ≤ 500 and closes the session on an `end` event.
      Browser side: `lib/telemetry/driveLogger.ts` over the pure `batcher.ts` (flush every 15 s or 60
      events, `sendBeacon` on page hide, "abandoned" on pagehide without an explicit end). CI's schema
      job smoke-tests the tables. (PR #19) RLS came with E2 (PR #22). Consent, retention and deletion
      decided by the user on 2026-10-21 (ISSUES #18 → R6): the notice "Routes records your position
      once a second during the drive to improve routing and turn cues. Drives made while signed in are
      linked to your account and can be deleted from My drives." sits under Start drive (short line +
      "What is recorded?" disclosure) and on `/me`; `retain_drive_telemetry()` keeps full 1 Hz detail
      for 30 days, thins `fix` events to the first per minute, deletes the drive 6 months after
      `started_at` (simulated drives included), nightly via pg_cron on Supabase (enabled from the
      schema; CI only gets a NOTICE); anonymous drives are deletable by the device that made them
      (`DELETE /api/drives?client_id=`, "Delete this device's drive history" on `/me`) and "Delete my
      drive history" also covers the device's pre-sign-in drives. CI smoke-tests both. (PR #28)
- [x] **E1. Save AI routes.** "Start drive" first `POST /api/routes/save`s the chosen candidate as an
      unlisted `routes` row (`source = ai_generated`, `ai_query` / `ai_model` / `ai_prompt`, plus new
      `ai_score` and `steps` jsonb columns, blurb as description, tags from the query, start / end
      waypoints; no author until E2) and navigates to `/drive/<uuid>`. The drive page loads a saved
      route from `GET /api/routes/[id]` when the tab has no stash (`lib/routes/saved.ts` rebuilds the
      `RouteCandidate`, cues included; 6 tests), so the link works in any tab or on another device,
      and a Share button copies it. A failed or slow save (8 s) still starts the drive with the
      planner's own id. Telemetry sessions carry `route_id`. CI smoke-tests the row. (PR #20)
- [x] **E2. Auth.** Supabase Auth (email magic link live; Google and Apple wired, waiting on provider
      credentials). `users.id` is the Supabase auth id; the row is upserted on the first
      authenticated API call (`lib/db/users.ts`, handle from the email, de-duplicated). Sessions are
      cookies via `@supabase/ssr`; API routes resolve the caller from the cookie or an
      `Authorization: Bearer` token (mobile-ready) through `lib/auth/user.ts`. `POST /api/routes/save`
      sets `author_id`, `POST /api/drives` sets `user_id`; `GET /api/routes/[id]` adds `mine` and
      serves private routes to their author only; `PATCH` / `DELETE /api/routes/[id]` (title,
      description, visibility; author only); `GET` / `PATCH /api/me`, `GET /api/me/routes`,
      `DELETE /api/me/drives` (ISSUES #18's delete path). `/auth/callback` takes PKCE `code` or
      `token_hash`; `src/proxy.ts` refreshes cookies on page loads and catches a `?code=` /
      OAuth error that lands on the site root. UI: site header, `/sign-in`, `/me` (My drives: Drive /
      Share / Publish / Delete, units, sign out, delete history), nudge under Start drive. Row-level
      security on every table with a JWT-based `current_user_id()` (no `auth` schema dependency);
      CI probes it as a non-owner role. (PR #22)
- [x] **E3. Feed v0.** `/explore` (header link): `GET /api/explore?sort=top|new` reads the
      `public_route_feed` view, redefined after the telemetry tables with `author_id`,
      `origin_label`, `path_preview_geojson` (`ST_Simplify(path, 0.0003)`) and `real_drive_count`
      (non-simulated `drive_sessions`), joined with the caller's `route_votes` row. Cards: Mapbox
      Static Images map (`lib/map/staticMap.ts`: polyline encoder, thinning until the URL fits the
      8 KB limit, inline SVG without a token; 8 tests), distance / time / loop / origin, blurb,
      tags, author, drives, upvote, "Drive this route" → `/drive/<id>`.
      `POST /api/routes/[id]/vote` `{ value: 1 | 0 | -1 }` upserts / deletes the signed-in user's
      vote on any non-private route; the trigger keeps `upvote_count`. Anonymous visitors see a
      sign-in link. CI smoke-tests publish → vote → feed → withdraw. (PR #23, stacked on #22)

## F. Deferred

- AI tag suggestion for recorded paths (geometry stats → Claude → `ai_suggested_tags`).
- Reviews, comments, following, notifications.
- PWA install + offline tiles for the active route.

# Phase 3 — Mobile parity (`apps/mobile`)

The Expo app against the same API (`apps/web`, local dev server first, Vercel on the road).
One PR per item into `develop`; each is proven by `npm run verify`, `npx expo export --platform ios`
and a headless simulator screenshot. Background GPS can only be proven on a real phone.
M1–M3 merged into `develop` on 2026-11-09 and have not yet run on a physical phone.

- [x] **M1. Sign-in on the phone.** `lib/supabase.ts` (supabase-js with AsyncStorage, PKCE,
      token refresh paused in the background), `lib/auth/session.ts` (`useCurrentUser` store mirroring
      the web's `currentUser.ts`; Google / Apple through `expo-web-browser`'s auth sheet, email magic
      link or 6-digit code, `completeSignIn` for `?code=`, `token_hash` and implicit tokens),
      `routes://auth/callback` screen, `/sign-in` modal, Account tab (profile, units, sign out, the
      old Status rows). `lib/api.ts` sends `Authorization: Bearer <access token>` on every call.
      Env: `EXPO_PUBLIC_SUPABASE_URL` / `_ANON_KEY` / `EXPO_PUBLIC_MAPBOX_TOKEN` in
      `apps/mobile/.env.local` (mirrored from the web's). Needs `routes://auth/callback` in the
      Supabase redirect allow-list (ISSUES #22). (PR #27)
- [x] **M2. Plan tab parity.** The planner's state machine is now `plannerReducer` in
      `@routes/shared` (`planner.ts`), used by both `useDrivePlanner` hooks; `clarify.ts`,
      `saved-routes.ts` (save request / row mapping / `isRouteId`), `telemetry-batcher.ts` and the
      `DriveHandoff` type (`drive-handoff.ts`) moved there too, tests kept in `apps/web` against the
      shared exports. Mobile: `hooks/useRoutePlanner` (expo-location foreground permission +
      `POST /api/routes/curate`), `components/planner/IntentCard` (echo, clarifying loop with the
      answered exchanges, stats, chips, confidence), `CandidatePicker` (distance / time, Community
      badge with upvotes and start distance, match / fit, blurb, metrics line), Plan screen with
      "Build my route" / "Build anyway" / "Try different roads", "Start drive" →
      `lib/routes/saveClient.ts` (`POST /api/routes/save`, 12 s) → in-memory handoff
      (`lib/drive/handoff.ts`) → `/drive/[routeId]` (a placeholder until M3; loads a saved route by id
      for shared links). Dev aid: `?dev_prompt=…&dev_build=1&dev_start=1` on the Plan tab runs the
      flow without taps. (PR #29)
- [x] **M3. Drive screen.** `lib/drive/{progress,cues,offroute}.ts` moved to `@routes/shared`
      (`drive-progress.ts`, `drive-cues.ts`, `drive-offroute.ts`; `bearingDeg` / `bearingDelta` now in
      shared `geo.ts`, re-exported by the scorer), tests kept in `apps/web` against the shared exports.
      Mobile: `@rnmapbox/maps` 10.3 on Mapbox SDK v11 (no download token needed; `lib/map/mapbox.ts`
      sets the public token), `components/drive/DriveMap` (dark style, route casing + line with the
      driven part dimmed through `line-gradient`, dashed guide line, arrow MarkerView rotated against
      the map bearing, heading-up pitched camera via `Camera.setCamera`, a gesture pauses following),
      `hooks/useDrivePosition` (expo-location `watchPositionAsync` at navigation accuracy, or the
      simulated playback with `sim` / `speed` / `from` / `detour` params), `lib/telemetry/driveLogger`
      (shared `EventBatcher`, flush on background, `client_id` in AsyncStorage), `/drive/[routeId]`
      (cue banner, off-route banner with "Guide me back" → `POST /api/routes/rejoin`, remaining /
      time / arrival / speed, progress bar, "You've arrived" + End drive, Share sheet, keep-awake,
      late-save retry logging D4's `save_failed` event). (PR #30)
- [ ] **M4. Background GPS recorder.** `expo-location` background task → `drive_recordings` /
      `recording_points` through new API routes, pause / resume, stop → `finalize_drive_recording`.
- [ ] **M5. Explore and My drives.** `GET /api/explore` with "Drive this route", `GET /api/me/routes`.
