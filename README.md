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
npm install
cp .env.example .env.local      # add ANTHROPIC_API_KEY, or set ROUTES_AI_MOCK=true
npm run dev                     # http://localhost:3000
```

Verify before merging anything:

```bash
npm run verify                  # typecheck + lint + production build
```

## Project layout

```
Routes/
├── db/
│   └── schema.sql                 PostGIS schema: routes, recordings, social, curation functions
├── docs/
│   ├── ARCHITECTURE.md            AI layer, DriveQuery JSON schema, data model
│   ├── PHASE_2.md                 Next build checklist
│   └── BRANCHING.md               main / develop / feature workflow
├── src/
│   ├── app/
│   │   ├── layout.tsx             Root layout, fonts, metadata, viewport
│   │   ├── page.tsx               Home: renders the AI Drive Planner
│   │   ├── globals.css            Dark-first theme tokens
│   │   └── api/ai/parse-drive/
│   │       └── route.ts           POST: validate → parseDriveRequest → typed envelope
│   ├── components/planner/
│   │   ├── AIDrivePlanner.tsx     Chat-centric input, tags, loading/error/result states
│   │   ├── SmartTagBar.tsx        Grouped mix-and-match tag chips
│   │   ├── DriveIntentSummary.tsx Renders the parsed DriveQuery back to the driver
│   │   └── smartTags.ts           Tag definitions + the English the AI sees for each
│   ├── hooks/
│   │   └── useDrivePlanner.ts     Reducer-based state machine + fetch/cancel
│   └── lib/
│       ├── ai/
│       │   ├── schemas.ts         Zod: DriveQuery (LLM output) + API request/response
│       │   ├── prompts.ts         Cached system prompt + per-request user message builder
│       │   ├── parseDriveRequest.ts  Claude structured-output call with typed errors
│       │   ├── client.ts          SDK singleton, model + mock-mode config
│       │   └── mockParser.ts      Offline keyword stand-in (ROUTES_AI_MOCK=true)
│       └── utils/cn.ts
└── .env.example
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
