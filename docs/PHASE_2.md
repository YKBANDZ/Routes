# Phase 2 — Build Checklist

Phase 1 delivered the AI parsing layer, the planner UI and the data model. Phase 2 makes the
`DriveQuery` drive a real map. Each item is sized to be one feature branch → PR into `develop`.

## A. Infrastructure

- [ ] **A1. Postgres + PostGIS locally.** `docker-compose.yml` with `postgis/postgis:16-3.4`,
      apply `db/schema.sql` on boot, document `DATABASE_URL` in `.env.example`.
- [ ] **A2. DB client.** Add `postgres` (porsager) or Drizzle with a PostGIS-aware helper
      (`ST_AsGeoJSON` in, `ST_GeomFromGeoJSON` out). Typed row models in `src/lib/db/`.
- [ ] **A3. Secrets + env validation.** `src/lib/env.ts` with Zod-validated `process.env`
      (Anthropic key, Mapbox token, `DATABASE_URL`). Fail fast at boot.
- [ ] **A4. CI.** GitHub Actions: `tsc --noEmit`, `eslint`, `next build` on every PR; required
      checks for `develop` and `main` (see `docs/BRANCHING.md`).

## B. Mapbox integration

- [ ] **B1. Map shell.** `src/components/map/RouteMap.tsx` wrapping Mapbox GL JS (dynamic import,
      `ssr: false`), dark style, user-location control, GeoJSON source + line layer for a route.
- [ ] **B2. Geocoding.** `src/lib/geo/geocode.ts` for `start.place_query` / `end.place_query` /
      `must_include` using Mapbox Geocoding v6 with `country=GB` bias and `proximity` from the driver; cache results in memory + DB.
- [ ] **B3. Directions wrapper.** `src/lib/geo/directions.ts`: typed call to Mapbox Directions
      (driving-traffic profile), `exclude=` built from `DriveQuery.avoid`, `annotations=` for
      distance/duration/speed, `geometries=geojson`.
- [ ] **B4. Loop generation.** For `route_shape = loop`, generate 2–3 via-points at bearing
      offsets and a radius derived from `duration.target_minutes`; request several candidate
      loops in parallel.

## C. Curation engine (turning DriveQuery into a route)

- [ ] **C1. Candidate scoring.** `src/lib/curation/score.ts`: sinuosity (curviness), road-class
      share (archetype weights), urban share (avoid city centres), traffic ratio, elevation
      variance (scenery). Pure functions + unit tests with fixture GeoJSON.
- [ ] **C2. Community-first lookup.** Call `find_candidate_routes()` before Mapbox; merge both
      candidate pools and rank with C1.
- [ ] **C3. `/api/routes/curate`.** Takes a `DriveQuery`, returns top-3 routes as GeoJSON +
      scores + a one-line AI blurb per route (second, tiny Claude call with cached prompt).
- [ ] **C4. Clarifying-question loop.** When `confidence < 0.6` or `clarifying_question` is set,
      the planner asks, appends the answer to the prompt and re-parses (multi-turn in UI only;
      the parser stays single-shot).
- [ ] **C5. Wire `onBuildRoute`.** `DriveIntentSummary` → curate → render in `RouteMap`.

## D. Navigation & Active Drive Mode

- [ ] **D1. `/drive/[routeId]` page.** Full-screen map, route line, live GPS marker (watchPosition),
      heading-up camera, remaining distance/time.
- [ ] **D2. Turn cues.** Render Directions `steps` as a top banner with maneuver icons; advance
      by proximity to the next maneuver point.
- [ ] **D3. Off-route detection.** Distance from snapped position to route line > 60 m for 10 s →
      re-request Directions from current position to next waypoint.

## E. Persistence & social (foundations)

- [ ] **E1. Save AI routes.** Insert into `routes` with `source = ai_generated`, `ai_query`,
      `ai_model`, `ai_prompt`, waypoints. Return the ID; "Build my route" becomes shareable.
- [ ] **E2. Auth.** Minimal provider (Auth.js with GitHub/Google or Clerk); `users` row on first
      sign-in.
- [ ] **E3. Feed v0.** `/explore`: `public_route_feed` view → cards with mini static map,
      upvote, "Drive this route".

## F. Deferred to Phase 3

- Background-capable GPS recorder (`recording_points` streaming, pause/resume, `finalize_drive_recording`).
- AI tag suggestion for recorded paths (geometry stats → Claude → `ai_suggested_tags`).
- Reviews, comments, following, notifications.
- PWA install + offline tiles for the active route.
