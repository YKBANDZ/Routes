# Routes

**Don't know where to drive? Tell Routes what you're in the mood for.**

Routes is an AI-native navigation app for driving enthusiasts. Instead of rigid filters, you
describe the drive ("a 1-hour coastal loop with lots of corners, no motorways") or tap smart
tags, and the AI curator turns that into a route. Record your drives Strava-style, save them,
and share them with the community.

## Status

| Phase | Scope | State |
|---|---|---|
| **1** | AI parsing layer, DriveQuery schema, PostGIS schema, planner UI | ✅ this branch |
| 2 | Mapbox map + directions, curation engine, DB hookup, navigation | [checklist](docs/PHASE_2.md) |
| 3 | GPS recorder, AI tag suggestions, social feed | planned |

## Stack

- **Frontend:** Next.js 16 (App Router) · React 19 · Tailwind CSS 4 · Framer Motion · Lucide
- **AI:** Anthropic Claude via `@anthropic-ai/sdk` structured outputs + Zod
- **Maps (Phase 2):** Mapbox GL JS, Directions, Geocoding
- **Data:** PostgreSQL + PostGIS

## Quick start

```bash
npm install                                   # installs every workspace
cp apps/web/.env.example apps/web/.env.local  # add ANTHROPIC_API_KEY, or set ROUTES_AI_MOCK=true
npm run dev                                   # web app at http://localhost:3000
```

Database (optional until Phase 2 persistence lands):

```bash
docker compose up -d            # local PostGIS on localhost:5432 (user/pass/db: routes)
npm run db:apply                # applies db/schema.sql; safe to re-run
curl localhost:3000/api/health  # shows ai / db / maps status
```

No Docker? `brew install postgresql@16 postgis`, create a `routes` database and set
`DATABASE_URL` in `apps/web/.env.local`. Later, swap `DATABASE_URL` for Supabase's pooled
connection string; the schema is identical.

Mobile app (Expo, React Native):

```bash
cd apps/mobile
npx expo run:ios --device      # first time: builds a dev client and installs it on your plugged-in iPhone
npx expo start                 # afterwards: JS reloads over Wi-Fi, no rebuild needed
```

The phone talks to the API on your Mac's LAN address automatically while `npm run dev` is running.
For road testing, set `EXPO_PUBLIC_API_URL` in `apps/mobile/.env.local` to a deployed API URL.
Expo Go is not enough: background GPS needs a development build.

Known build quirks on macOS:

- CocoaPods on Homebrew Ruby 4 fails with "Unicode Normalization not appropriate for ASCII-8BIT"
  unless a UTF-8 locale is set: `export LANG=en_US.UTF-8 LC_ALL=en_US.UTF-8` before `pod install`
  or `npx expo run:ios`.
- If `xcode-select -p` points at CommandLineTools, either run
  `sudo xcode-select -s /Applications/Xcode-beta.app/Contents/Developer` once, or prefix commands
  with `DEVELOPER_DIR=/Applications/Xcode-beta.app/Contents/Developer`.
- `apps/mobile/ios` and `android` are generated (Continuous Native Generation) and git-ignored;
  change native settings in `app.json`, then `npx expo prebuild --clean`.

Verify before merging anything:

```bash
npm run verify                  # typecheck + lint + production build
```

## Project layout

This is an npm-workspaces monorepo. The web app and API live in `apps/web`, the React Native app
will live in `apps/mobile`, and everything platform-neutral lives in `packages/shared`.

```
Routes/
├── package.json                   Workspace root: dev / build / lint / typecheck / verify
├── apps/
│   ├── web/                       Next.js 16 app + API route handlers (the backend for mobile too)
│   │   ├── src/app/
│   │   │   ├── layout.tsx         Root layout, fonts, metadata, viewport
│   │   │   ├── page.tsx           Home: renders the AI Drive Planner
│   │   │   ├── globals.css        Dark-first theme tokens
│   │   │   └── api/ai/parse-drive/route.ts   POST: validate → parseDriveRequest → typed envelope
│   │   ├── src/components/planner/
│   │   │   ├── AIDrivePlanner.tsx     Chat-centric input, tags, loading/error/result states
│   │   │   ├── SmartTagBar.tsx        Grouped mix-and-match tag chips
│   │   │   └── DriveIntentSummary.tsx Renders the parsed DriveQuery back to the driver
│   │   ├── src/hooks/useDrivePlanner.ts   Reducer-based state machine + fetch/cancel
│   │   ├── src/lib/ai/
│   │   │   ├── prompts.ts         Cached system prompt + per-request user message builder
│   │   │   ├── parseDriveRequest.ts  Claude structured-output call with typed errors
│   │   │   ├── client.ts          SDK singleton, model + mock-mode config
│   │   │   └── mockParser.ts      Offline keyword stand-in (ROUTES_AI_MOCK=true)
│   │   └── .env.example
│   └── mobile/                    Expo SDK 57 / React Native app (Expo Router, src/app routes)
│       ├── src/app/(tabs)/        Plan · Record · Explore · Status screens
│       ├── src/lib/api.ts         Typed client for the apps/web API (shapes from @routes/shared)
│       └── app.json               Background-location permissions pre-declared for the recorder
├── packages/
│   └── shared/                    @routes/shared — no React, Node or browser imports
│       └── src/
│           ├── drive-query.ts     Zod: DriveQuery (LLM output) + API request/response contracts
│           └── smart-tags.ts      Tag definitions + the English the AI sees for each
├── db/
│   └── schema.sql                 PostGIS schema: routes, recordings, social, curation functions
└── docs/
    ├── ARCHITECTURE.md            AI layer, DriveQuery JSON schema, data model
    ├── PHASE_2.md                 Build checklist
    └── BRANCHING.md               main / develop / feature workflow
```

## Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Dev server with Turbopack |
| `npm run build` | Production build |
| `npm run lint` | ESLint (Next.js + TypeScript rules) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run verify` | typecheck + lint + build (required before merging to `develop`/`main`) |

## Contributing

Read [docs/BRANCHING.md](docs/BRANCHING.md). Short version: branch from `develop`, open a PR into
`develop`, never push to `main`.
