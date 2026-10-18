# Routes — instructions for Claude Code sessions

Routes is an AI-native drive curator (web + React Native) for UK driving enthusiasts.
This file is loaded automatically in every session opened in this folder. Keep it short;
the living state of the project is in `docs/STATUS.md`.

## Start of every session

1. Read `docs/STATUS.md` (where we are, what's next, known issues) before touching code.
2. Run `git status` and `git log --oneline -5` to see the branch and the last merges.
3. Confirm the next item from `docs/STATUS.md` with the user in one line, then start.

## End of every session (or when the user says "update the handoff")

1. Update `docs/STATUS.md`: done / in progress / next / known issues / open questions.
2. Tick items in `docs/PHASE_2.md` (or the current phase file).
3. Append anything you could not fix (service limits, decisions only the user can make, tools
   that fail on this Mac) to `docs/ISSUES.md`; move entries to Resolved when they are.
4. Docs that describe a feature ride on that feature's PR (PRs #16–#20 did this). The
   session handoff itself goes on a `docs/*` branch, PR into `develop`, merge when CI is green.
5. The user says "merge N" when a PR should be merged; check both checks are green first,
   merge via the REST API, delete the branch, pull `develop`.

## Git workflow (non-negotiable)

- `main` holds only complete, verified code. Never commit or push to it directly.
- Work on `feature/<name>`, `fix/<name>` or `docs/<name>` branched from `develop`.
- Open a PR into `develop`, wait for both CI checks (`verify`, `schema`), then merge.
- Commit messages end with a "Verified:" paragraph stating exactly what was tested and how.
- The GitHub `gh` CLI is not installed; PRs are created and merged via the REST API using the
  token in the macOS keychain (`git credential-osxkeychain get`).

## Verification before any PR

```bash
npm run verify      # typecheck + lint + unit tests + build across all workspaces
npm test            # just the unit tests (node:test via tsx, apps/web/src/**/*.test.ts)
```

Unit tests cover pure modules only (scorer, loop geometry, Directions parsing) and run
against recorded Mapbox responses in `apps/web/src/lib/curation/__fixtures__/`.

For UI changes, also drive the dev server in the browser (`npm run dev`, port 3000) and
exercise the real flow. Named-start prompts ("…from Ditchling") avoid the geolocation
prompt, which the in-app browser blocks. The drive screen takes `?sim=1&speed=<m/s>`
(`&from=<m>`, `&detour=<start>,<length>,<offset>`) to play a fake GPS in development.
Shared drive links are tested in a fresh tab (its own empty sessionStorage). Phone tests
need a production build behind a Cloudflare tunnel (see `docs/STATUS.md`). For mobile,
`npx expo export --platform ios` proves the bundle; a simulator build proves native config
(see Tooling quirks).

Database changes: edit `db/schema.sql` idempotently, `npm run db:apply` (Supabase), and add
a smoke test to the CI `schema` job. There is no `psql`; read rows back with a Node script
that imports `node_modules/postgres` and reuses the `.env.local` loader from
`apps/web/scripts/db-apply.mjs`.

## Repo layout

- `apps/web` — Next.js 16 app + API route handlers (the backend for mobile too).
- `apps/mobile` — Expo SDK 57 / Expo Router app. Routes live in `src/app/`.
- `packages/shared` — `@routes/shared`: Zod contracts, smart tags, geo helpers, units.
  No React / Node / browser imports.
- `db/schema.sql` — PostGIS schema, idempotent. Apply with `npm run db:apply`.
- `docs/` — ARCHITECTURE, PHASE_2 checklist, BRANCHING, STATUS (handoff).

## Secrets

- Real values live only in `apps/web/.env.local` (git-ignored). `.env.example` holds placeholders.
- The user has pasted secrets into `.env.example` before. After any "I added the keys"
  message, check both files with values redacted, move values with a small Node script
  (never `sed`; passwords contain `%` and `#`), and restore the example only after the
  destination is verified.
- Never print secret values. Show prefixes and lengths.

## Tooling quirks on the dev Mac

- Xcode 27 beta at `/Applications/Xcode-beta.app`; `xcode-select` still points at
  CommandLineTools. Prefix native commands with
  `DEVELOPER_DIR=/Applications/Xcode-beta.app/Contents/Developer`.
  The bundle has no Simulator.app, so simulators run headless: screenshot with
  `xcrun simctl io booted screenshot <file>`.
- CocoaPods on Homebrew Ruby 4 needs `LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8`.
- No Docker and no local PostGIS; the schema is verified by the CI `schema` job and applied
  to Supabase directly.
- `apps/mobile/ios` and `android` are generated and git-ignored; edit `app.json` instead.
- The desktop app's browser pane is often hidden while Claude works: timers throttle, screenshots
  go stale and `innerText` is empty, but `document.body.textContent` reads the live DOM.
  Re-navigating a tab to a URL it already rendered can leave a blank document; use a new tab.
- postgres.js serialises objects for `jsonb` parameters itself: pass `sql.json(obj)` (or the
  object in the insert helper). A pre-stringified value is stored as a JSON string scalar.
- React Compiler lint: no synchronous `setState` in effects (use `useSyncExternalStore` for
  browser-only reads), no ref writes during render, no `const Icon = fn()` components (use
  `createElement` from a module-level lookup).

## Product decisions already made (do not re-ask)

- UK launch; miles displayed by default, km supported; DriveQuery stores km and minutes.
- Claude API (`claude-opus-5-5`) for intent parsing via structured outputs; mock mode
  (`ROUTES_AI_MOCK=true`) only for offline UI work.
- Mapbox for maps/geocoding/directions. Supabase (eu-west-1) for Postgres+PostGIS and auth
  with Google, Apple and email. Vercel for the web app and API. React Native (Expo dev
  builds) for the phone app, because background GPS must be tested on a real device.
- Leaving the route never re-routes (user decision after the first real drive, 2026-10-13):
  the drive screen says "Off route", points back at the curated line, and only fetches a
  guide leg on request. A "re-plan from here" button can come later for closed roads.
- Every drive is logged anonymously (E0, `drive_sessions` / `drive_events`) with a one-line
  notice under Start drive; consent wording, retention and RLS are open (ISSUES.md #18).
- Saved AI routes are `unlisted` until the author publishes them (after E2); anyone with the
  link can drive one.
