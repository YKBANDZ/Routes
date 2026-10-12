# Issues log — faults Claude Code could not fix

Append here whenever a session hits something it cannot resolve on its own: a limitation of a
third-party service, a decision only the user can make, a tool that does not work on this Mac,
or a bug that needs more than the session had. Newest at the bottom. Move an entry to
**Resolved** (with the PR or decision) rather than deleting it.

Columns: **Status** open / blocked-on-user / resolved · **Area** · **Issue** · **Why it is not fixed**
· **Workaround / what would fix it**.

## Open

| # | Date | Status | Area | Issue | Why it is not fixed | Workaround / what would fix it |
|---|---|---|---|---|---|---|
| 1 | 2026-10-09 | open | Routing | "An hour from Brighton centre" yields ~68 min loops with little open road (28 km, heading NW). | Mapbox `driving` durations use typical (traffic-informed) speeds: ~17 min each way to clear Brighton and ~40 km/h on Sussex A/B roads, so a 60-min budget cannot buy much open road. The planner is honest about it (fit score low) rather than returning the old 21 km seafront crawl. | Try the `driving-traffic` profile for the final candidates (C3), or let the UI suggest "90 minutes gets you onto the Downs" when `urban_escape_min + urban_return_min` eats > 40 % of the budget. |
| 2 | 2026-10-09 | open | Scoring | Scenery score has no elevation term; coastal / forest / mountain archetypes lean on the minor-road mix only. | No terrain source is wired in. Mapbox Terrain-RGB needs PNG decoding server-side; Tilequery on contours is one call per sample point. | Decide on an elevation source (see open questions in STATUS.md); `measureRoute` already accepts `elevations_m` per coordinate. |
| 3 | 2026-10-09 | open | Scoring | Flow / traffic score only penalises the crawl band (< 25 km/h). | The `driving` profile's `speed` annotation reflects road geometry, not live congestion; `congestion` annotations need `driving-traffic`. Mapbox also did not return `is_urban` on any intersection, so built-up detection relies on posted 20/30 mph limits. | `driving-traffic` for the top candidates in C3; keep `maxspeed` as the built-up signal. |
| 4 | 2026-10-09 | open | AI | Claude parse latency 7–14 s on Opus 5.5 at low effort. | Model latency. | Set `ROUTES_AI_MODEL=claude-sonnet-5-5` for this call if it becomes a UX problem; C4 adds the clarifying loop which will add a second call. |
| 5 | 2026-10-09 | open | Infra | Geocode and Directions caches are in-memory per server instance. | Deferred to E1 (DB cache) by design; fine locally. | Needed before multi-instance deployment on Vercel. |
| 6 | 2026-10-09 | open | Infra | CI `verify` and `schema` jobs are not yet marked as required checks on `develop` and `main`. | GitHub branch-protection settings; needs the repo owner in the GitHub UI (Settings → Branches). | User action; see docs/BRANCHING.md. |
| 7 | 2026-10-09 | open | Tooling | The Claude Code iOS Simulator panel cannot attach. | The Xcode 27 beta bundle has no Simulator.app; simulators run headless. | `xcrun simctl io booted screenshot <file>` works; a full Xcode install would fix the panel. |
| 8 | 2026-10-09 | open | Tooling | Preview server and PR binding in the Claude desktop app fail when Routes is only an *additional* folder of a session opened elsewhere (the 2026-10-09 session was opened in equitiestradingbot). | The app reads `.claude/launch.json` and binds PRs from the session's primary folder only. | Open sessions in `/Users/e1/Documents/Routes` (the session was moved there on 2026-10-09). |
| 9 | 2026-10-09 | blocked-on-user | Accounts | Supabase transaction-pooler connection string (port 6543) missing. | Only the user can read it from the Supabase dashboard. | Needed before deploying to Vercel. |
| 10 | 2026-10-09 | blocked-on-user | Accounts | Google OAuth client and Sign in with Apple credentials for Supabase Auth. | User-owned accounts. | Needed for E2. |
| 11 | 2026-10-09 | blocked-on-user | Mobile | iOS bundle identifier `com.routes.mobile` is a placeholder. | Product decision. | Decide before the first TestFlight build. |
| 12 | 2026-10-09 | blocked-on-user | Database | Supabase is unreachable from the dev Mac on the current network (`connect EHOSTUNREACH 2a05:…:5432`): `DATABASE_URL` is the direct host, which is IPv6-only, and this network has no IPv6 route. `/api/health` reports `db.status = error`; `npm run db:seed` and the C2 community lookup cannot be exercised locally. The planner carries on without community routes (60 s backoff after a failure). | Needs an IPv4 connection string: the Supabase **session pooler** (`aws-0-eu-west-1.pooler.supabase.com:5432`, user `postgres.<project-ref>`) or the transaction pooler (port 6543). Same item as #9. | Paste the pooler URL into `apps/web/.env.local` as `DATABASE_URL`, then run `npm run db:seed` and re-plan from Ditchling to see the Community badge. CI's `schema` job seeds and runs the lookup SQL against PostGIS meanwhile. |
| 13 | 2026-10-09 | open | Scoring | Community routes are scored from geometry only: no road mix, built-up share or traffic, so those terms sit at 0.5 and a stored seafront loop is not penalised for being urban. | Stored paths carry no Mapbox annotations. | Store `RouteMetrics` when a route is saved (E1) and read it back here; or map-match the top stored candidates through Directions in C3 to recover annotations (costs calls). |
| 15 | 2026-10-12 | open | Tooling | The desktop app cannot bind pull requests for this repo ("could not read it as an open pull request"), so CI results never reach the session and it cannot watch a PR. | The app's PR tracking shells out to the `gh` CLI, which is not installed on this Mac. | CI is read once via the REST API with the keychain token (`git credential-osxkeychain get`) and merged by hand when green; installing `gh` (`brew install gh` + `gh auth login`) would enable the app's tracking. |

## Resolved

| # | Date | Area | Issue | Resolution |
|---|---|---|---|---|
| R1 | 2026-10-09 | Routing | Loops from urban origins were short and slow (12 mi in 1 h on Brighton seafront). | PR #11: via-points snap within 2.5 km so sea headings fail instead of landing on the coast road; arcs pushed beyond the town corridor; correction scales only the open-road part; every routed loop scored, best per heading offered. Residual budget problem logged as #1. |
| R2 (was #14) | 2026-10-12 | Tooling | The desktop app's preview tool kept reading the trading bot's `.claude/launch.json` after the session was moved to the Routes folder. | Resolved by opening a fresh session in `/Users/e1/Documents/Routes`: `preview_start routes-web` then uses this repo's launch config. Always open Routes sessions in the Routes folder. |
