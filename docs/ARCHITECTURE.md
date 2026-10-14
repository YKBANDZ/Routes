# Routes — Phase 1 Architecture

Routes is an AI-native navigation app for driving enthusiasts. Instead of filters, the driver
describes the drive they want; an LLM turns that into a strict, typed query; a routing engine
turns the query into a road route. This document covers the AI parsing layer, the data model,
and how the pieces connect.

## 1. System overview

```
┌──────────────────────────────┐
│  Browser (Next.js, React)     │
│  AIDrivePlanner.tsx           │  free text + smart tags
│  useDrivePlanner (state)      │
└──────────────┬───────────────┘
               │ POST /api/ai/parse-drive   { prompt, tags, context }
               ▼
┌──────────────────────────────┐
│  Route handler (Node runtime) │  Zod-validate request
│  app/api/ai/parse-drive       │
└──────────────┬───────────────┘
               │ parseDriveRequest()
               ▼
┌──────────────────────────────┐     structured output (JSON schema)
│  lib/ai/parseDriveRequest.ts  │ ─────────────────────────────▶  Claude
│  system prompt (cached)       │ ◀─────────────────────────────  DriveQuery JSON
│  zodOutputFormat(DriveQuery)  │     validated by Zod on return
└──────────────┬───────────────┘
               │ DriveQuery (typed)
               ▼
   ┌─── Phase 2 ─────────────────────────────────────────────────┐
   │ Curation engine:                                             │
   │  1. find_candidate_routes() in PostGIS (community history)   │
   │  2. Mapbox Directions / Map Matching for fresh routes        │
   │  3. score candidates vs DriveQuery weights → pick & render   │
   └──────────────────────────────────────────────────────────────┘
```

## 2. The AI parsing layer

### 2.1 Why "parse first, route second"

The LLM is **not** asked to invent coordinates or roads; it would hallucinate them. Its only job is
intent extraction: converting messy human language ("an hour-ish of twisties, nothing boring,
no motorways") into a `DriveQuery` with closed vocabularies and numeric constraints. Deterministic
code (PostGIS + Mapbox) then does the geography. This keeps the LLM call cheap, fast, cacheable
and testable, and lets us swap the routing engine without touching prompts.

### 2.2 Structured outputs (not free-form JSON)

We call `client.messages.parse()` with `output_config.format = zodOutputFormat(DriveQuerySchema)`.

* The Zod schema in `packages/shared/src/drive-query.ts` is converted to JSON Schema and sent with the request.
  The API grammar-constrains generation to that shape, so we never get prose, markdown fences or
  missing keys.
* On return, the same Zod schema validates the JSON (`parsed_output`). Enum membership and numeric
  ranges are enforced here: the SDK folds `enum`/`min`/`max` into field descriptions for the model,
  and Zod rejects anything off-vocabulary. One retry covers the rare validation miss.
* The driver's text is placed in the **user** message; the system prompt is byte-stable and marked
  `cache_control: ephemeral`, so repeat requests pay roughly a tenth for the instructions.
* Effort is set to `low`: extraction is shallow and latency matters in a UI.
* `stop_reason === "refusal"` is handled explicitly and surfaced as a friendly error.

Why not a forced tool call? Current Opus models reject forced `tool_choice`, and a tool call
implies "do something" rather than "give me this shape". Structured outputs are the supported path
for the latter. A strict tool (`strict: true`) would be the right choice later if Claude needs to
*call* the routing engine directly as an agent.

### 2.3 Request contract (browser → API)

```jsonc
POST /api/ai/parse-drive
{
  "prompt": "Show me a 1-hour coastal loop with lots of twisty corners, avoiding motorways",
  "tags": ["dur-60", "road-coastal", "vibe-twisties"],   // smart-tag IDs
  "context": {
    "local_time_iso": "2026-10-08T06:40:00.000Z",        // resolves "sunrise", "tonight"
    "units": "mi",                                       // UK default; "km" supported
    "approx_location": null                               // { lat, lng } once geolocation is wired
  }
}
```

Smart tags carry a `promptFragment` (see `packages/shared/src/smart-tags.ts`) that is rendered
into the user message as plain English, so the model treats tags and typed text uniformly and
adding a tag is a one-line change.

### 2.4 DriveQuery — the JSON schema the LLM must output

Authoritative definition: `packages/shared/src/drive-query.ts` (`DriveQuerySchema`). Rendered as JSON Schema:

```jsonc
{
  "type": "object",
  "additionalProperties": false,
  "required": ["intent_summary","route_shape","duration","distance","start","end",
               "road_archetypes","avoid","vibes","curviness","scenery_priority",
               "traffic_tolerance","time_of_day","must_include","confidence","clarifying_question"],
  "properties": {
    "intent_summary":   { "type": "string" },                      // ≤140 chars, shown to the driver
    "route_shape":      { "enum": ["loop","point_to_point","out_and_back","any"] },
    "duration": {
      "type": "object", "additionalProperties": false,
      "required": ["target_minutes","min_minutes","max_minutes"],
      "properties": {
        "target_minutes": { "type": ["integer","null"], "minimum": 5, "maximum": 1440 },
        "min_minutes":    { "type": ["integer","null"], "minimum": 5, "maximum": 1440 },
        "max_minutes":    { "type": ["integer","null"], "minimum": 5, "maximum": 1440 }
      }
    },
    "distance": {
      "type": "object", "additionalProperties": false,
      "required": ["target_km","min_km","max_km"],
      "properties": {
        "target_km": { "type": ["number","null"], "minimum": 1, "maximum": 2000 },
        "min_km":    { "type": ["number","null"], "minimum": 1, "maximum": 2000 },
        "max_km":    { "type": ["number","null"], "minimum": 1, "maximum": 2000 }
      }
    },
    "start": {
      "type": "object", "additionalProperties": false, "required": ["kind","place_query"],
      "properties": {
        "kind":        { "enum": ["current_location","named_place"] },
        "place_query": { "type": ["string","null"] }                 // geocodable text
      }
    },
    "end": {
      "type": "object", "additionalProperties": false, "required": ["kind","place_query"],
      "properties": {
        "kind":        { "enum": ["same_as_start","named_place","anywhere"] },
        "place_query": { "type": ["string","null"] }
      }
    },
    "road_archetypes": {
      "type": "array",
      "items": {
        "type": "object", "additionalProperties": false, "required": ["type","weight"],
        "properties": {
          "type":   { "enum": ["winding_country_lanes","scenic_coastal","high_speed_motorway",
                               "forest_canopy","mountain_pass","b_road_mix","urban_streets"] },
          "weight": { "type": "number", "minimum": 0, "maximum": 1 }
        }
      }
    },
    "avoid": { "type": "array", "items": { "enum": ["motorways","toll_roads","ferries",
                                                     "unpaved_roads","city_centres","heavy_traffic"] } },
    "vibes": { "type": "array", "items": { "enum": ["sunrise_cruise","aggressive_twisties",
                                                     "peaceful_low_traffic","sightseeing","night_drive",
                                                     "photo_stops","spirited_but_relaxed"] } },
    "curviness":          { "enum": ["low","medium","high","any"] },
    "scenery_priority":   { "type": "number", "minimum": 0, "maximum": 1 },
    "traffic_tolerance":  { "enum": ["low","medium","any"] },
    "time_of_day":        { "enum": ["sunrise","morning","midday","afternoon","golden_hour","night","any"] },
    "must_include":       { "type": "array", "items": { "type": "string" } },   // free-text waypoints
    "confidence":         { "type": "number", "minimum": 0, "maximum": 1 },
    "clarifying_question":{ "type": ["string","null"] }                        // only when unroutable
  }
}
```

Example output for the request above:

```json
{
  "intent_summary": "A one-hour coastal loop packed with corners and no motorways.",
  "route_shape": "loop",
  "duration": { "target_minutes": 60, "min_minutes": 45, "max_minutes": 80 },
  "distance": { "target_km": null, "min_km": null, "max_km": null },
  "start": { "kind": "current_location", "place_query": null },
  "end":   { "kind": "same_as_start", "place_query": null },
  "road_archetypes": [
    { "type": "scenic_coastal", "weight": 1 },
    { "type": "winding_country_lanes", "weight": 0.8 }
  ],
  "avoid": ["motorways"],
  "vibes": ["aggressive_twisties"],
  "curviness": "high",
  "scenery_priority": 0.7,
  "traffic_tolerance": "any",
  "time_of_day": "any",
  "must_include": [],
  "confidence": 0.92,
  "clarifying_question": null
}
```

### 2.5 How Phase 2 consumes a DriveQuery

| DriveQuery field | Routing engine use |
|---|---|
| `start`, `end`, `route_shape` | Geocode `place_query` (Mapbox Geocoding); loops get generated via 2–3 synthetic via-points at bearing offsets so Directions returns a circuit. |
| `duration` / `distance` | Candidate radius ≈ `target_minutes × 0.6 km` for loops; also passed to `find_candidate_routes(p_min_m, p_max_m)`. |
| `road_archetypes[].weight` | Scoring weights over road-class share of each candidate (from Directions `annotations` + OSM tags). |
| `avoid` | Mapbox `exclude=motorway,toll,ferry,unpaved`. `city_centres`/`heavy_traffic` → penalise urban road-class share and traffic-aware duration ratio. |
| `curviness` | Score by sinuosity: `path length / straight-line length` and bearing-change density per km. |
| `scenery_priority` | Weight of elevation variance + proximity to coast/parks/forest polygons. |
| `vibes`, `time_of_day` | Tag matching against community routes; UI copy. |
| `must_include` | Geocoded and inserted as waypoints. |
| `confidence`, `clarifying_question` | Below 0.6 or non-null question → UI asks before routing. |

### 2.6 Error model

`parseDriveRequest` never throws. Every failure is a typed envelope:

| `error.code` | HTTP | Meaning |
|---|---|---|
| `empty_request` | 400 | No text and no tags. |
| `invalid_request` | 400 | Body failed Zod validation. |
| `no_credentials` | 503 | SDK auth failed; set `ANTHROPIC_API_KEY`. |
| `rate_limited` | 429 | Upstream 429 after SDK retries. |
| `refusal` | 422 | Model declined the content. |
| `validation_failed` | 502 | JSON did not match the schema after 2 attempts. |
| `upstream_error` | 502 | Any other API error. |

### 2.7 Mock mode

`ROUTES_AI_MOCK=true` swaps Claude for `apps/web/src/lib/ai/mockParser.ts`, a keyword heuristic that returns
the same `DriveQuery` shape. It exists so the UI and API contract can be developed and tested
offline. It is deliberately dumb and never used in production.

## 3. Data model (PostgreSQL + PostGIS)

Schema: `db/schema.sql`. Apply with `psql "$DATABASE_URL" -f db/schema.sql`.

```
users ─┬─< routes ─┬─< route_waypoints
       │           ├─< route_votes      (upvote_count via trigger)
       │           ├─< route_reviews    (review_count, avg_rating via trigger)
       │           └─< route_drives     (drive_count via trigger)
       └─< drive_recordings ─< recording_points
                 │  published_route_id ──▶ routes.id
                 └──◀ routes.source_recording_id
```

Key decisions:

* **One `routes` table for every shareable path** (`source` = `ai_generated` | `recorded` |
  `imported`). The feed, voting and "Drive this route" work identically regardless of origin.
* **`routes.path` is `geometry(LineString, 4326)`**; `start_point`, `end_point`, `bbox`,
  `distance_m`, `is_loop` are derived by trigger and GiST-indexed so "routes starting near me" is a
  single index scan via `ST_DWithin`.
* **`routes.ai_query jsonb`** stores the exact `DriveQuery` that produced an AI route. This lets us
  replay, evaluate and later train a ranker on real outcomes.
* **Recordings are two-tier.** `recording_points` takes cheap 1 Hz inserts during a drive (indexed
  by `(recording_id, recorded_at)`). `finalize_drive_recording()` folds them into a single
  `LineStringZM` (Z = altitude, M = epoch seconds) and computes distance / moving time / speeds.
* **`find_candidate_routes()`** is the query the curator runs before calling Mapbox: public routes
  near the origin, within a length window, containing required tags, optionally loops only.
* **Accounts (E2).** `users.id` equals the Supabase Auth user id; the API upserts the profile row on
  the first authenticated request, so the schema never references the `auth` schema and still
  applies to plain PostGIS in CI. The web API connects as the table owner (RLS bypassed) and does
  all writes; row-level security with a JWT-based `current_user_id()` guards what Supabase's
  PostgREST exposes to the publishable key: public routes, and a user's own rows.

## 4. Where things live

See `README.md` for the directory layout and `docs/BRANCHING.md` for the git workflow.
