/**
 * AI contract: the strict JSON shape Claude must return when it parses a
 * natural-language drive request.
 *
 * This file is the single source of truth for that contract. The Zod schema
 * below is:
 *   1. converted to JSON Schema and sent to Claude as a structured-output
 *      format (so the model is grammar-constrained to this shape), and
 *   2. used to validate the model's reply on the server before anything
 *      downstream (map routing, DB queries) trusts it.
 *
 * Design rules (they matter for structured outputs):
 *   - Every field is REQUIRED. Use `.nullable()` for "unknown", never
 *     `.optional()`. Optional keys weaken the grammar and make the UI guess.
 *   - Enums are closed vocabularies that the routing engine (Phase 2) maps to
 *     concrete Mapbox / PostGIS parameters. Add values here, not in prompts.
 *   - Numeric ranges (`min`/`max`) are NOT enforced by the API grammar; the SDK
 *     folds them into the field description and Zod enforces them on parse.
 */
import { z } from "zod";

import { DEFAULT_REGION, DEFAULT_UNITS, DISTANCE_UNITS } from "./units";

/* -------------------------------------------------------------------------- */
/*  Closed vocabularies                                                        */
/* -------------------------------------------------------------------------- */

/** Kinds of road the driver wants the route to favour. */
export const ROAD_ARCHETYPES = [
  "winding_country_lanes",
  "scenic_coastal",
  "high_speed_motorway",
  "forest_canopy",
  "mountain_pass",
  "b_road_mix",
  "urban_streets",
] as const;
export type RoadArchetype = (typeof ROAD_ARCHETYPES)[number];

/** The mood / purpose of the drive. */
export const DRIVE_VIBES = [
  "sunrise_cruise",
  "aggressive_twisties",
  "peaceful_low_traffic",
  "sightseeing",
  "night_drive",
  "photo_stops",
  "spirited_but_relaxed",
] as const;
export type DriveVibe = (typeof DRIVE_VIBES)[number];

/** Things the driver explicitly wants to avoid. Maps to Mapbox `exclude=`. */
export const AVOIDANCES = [
  "motorways",
  "toll_roads",
  "ferries",
  "unpaved_roads",
  "city_centres",
  "heavy_traffic",
] as const;
export type Avoidance = (typeof AVOIDANCES)[number];

export const ROUTE_SHAPES = ["loop", "point_to_point", "out_and_back", "any"] as const;
export type RouteShape = (typeof ROUTE_SHAPES)[number];

export const CURVINESS_LEVELS = ["low", "medium", "high", "any"] as const;
export type Curviness = (typeof CURVINESS_LEVELS)[number];

export const TRAFFIC_TOLERANCES = ["low", "medium", "any"] as const;
export type TrafficTolerance = (typeof TRAFFIC_TOLERANCES)[number];

export const TIMES_OF_DAY = [
  "sunrise",
  "morning",
  "midday",
  "afternoon",
  "golden_hour",
  "night",
  "any",
] as const;
export type TimeOfDay = (typeof TIMES_OF_DAY)[number];

/* -------------------------------------------------------------------------- */
/*  DriveQuery: what Claude returns                                            */
/* -------------------------------------------------------------------------- */

const MinutesSchema = z
  .number()
  .int()
  .min(5)
  .max(24 * 60)
  .nullable();

const KilometresSchema = z.number().min(1).max(2000).nullable();

export const DriveQuerySchema = z.object({
  intent_summary: z
    .string()
    .describe(
      "One friendly sentence (max 140 chars) restating what the driver asked for, written back to them. Example: 'A relaxed one-hour coastal loop with plenty of corners and no motorways.'",
    ),

  route_shape: z
    .enum(ROUTE_SHAPES)
    .describe(
      "loop = return to the start by a different road; out_and_back = same road both ways; point_to_point = ends elsewhere; any = driver did not say.",
    ),

  duration: z
    .object({
      target_minutes: MinutesSchema.describe("Ideal total driving time. Null if not stated and not inferable."),
      min_minutes: MinutesSchema.describe("Lower bound if the driver gave a range or said 'at least'."),
      max_minutes: MinutesSchema.describe("Upper bound if the driver gave a range or said 'no more than'."),
    })
    .describe("Time constraints. Convert phrases: 'quick loop' ≈ 30, 'an hour' = 60, 'half a day' ≈ 240, 'long haul' ≈ 300+."),

  distance: z
    .object({
      target_km: KilometresSchema.describe("Ideal distance in km. UK drivers speak in miles: convert miles to km (×1.609)."),
      min_km: KilometresSchema,
      max_km: KilometresSchema,
    })
    .describe("Distance constraints. Leave all null when the driver spoke only in time."),

  start: z
    .object({
      kind: z
        .enum(["current_location", "named_place"])
        .describe("current_location unless the driver names where they will start."),
      place_query: z
        .string()
        .nullable()
        .describe("Geocodable place name when kind=named_place, e.g. 'Brighton Marina'. Null otherwise."),
    })
    .describe("Where the drive begins."),

  end: z
    .object({
      kind: z
        .enum(["same_as_start", "named_place", "anywhere"])
        .describe("same_as_start for loops; named_place if a destination is given; anywhere for open-ended point-to-point."),
      place_query: z.string().nullable().describe("Geocodable destination when kind=named_place. Null otherwise."),
    })
    .describe("Where the drive ends."),

  road_archetypes: z
    .array(
      z.object({
        type: z.enum(ROAD_ARCHETYPES),
        weight: z
          .number()
          .min(0)
          .max(1)
          .describe("How strongly the driver wants this. 1 = the whole point of the drive, 0.3 = nice to have."),
      }),
    )
    .describe("Preferred road types, strongest first. Empty array if the driver gave no road preference."),

  avoid: z
    .array(z.enum(AVOIDANCES))
    .describe("Hard exclusions the driver asked for. Only include what was said or clearly implied (e.g. 'peaceful' implies heavy_traffic)."),

  vibes: z.array(z.enum(DRIVE_VIBES)).describe("Mood / purpose tags. Empty if none expressed."),

  curviness: z
    .enum(CURVINESS_LEVELS)
    .describe("high for 'twisty', 'corners', 'hairpins'; low for 'relaxed cruise', 'straight'; any if unspecified."),

  scenery_priority: z
    .number()
    .min(0)
    .max(1)
    .describe("0 = driver only cares about the road, 1 = views are the whole point. Default 0.5."),

  traffic_tolerance: z
    .enum(TRAFFIC_TOLERANCES)
    .describe("low if the driver wants empty roads; any if they did not mention traffic."),

  time_of_day: z.enum(TIMES_OF_DAY).describe("When they intend to drive, if stated. 'any' otherwise."),

  must_include: z
    .array(z.string())
    .describe("Free-text waypoints or features that must appear on the route: place names, 'a petrol station halfway', 'a cafe with a view'. Empty if none."),

  confidence: z
    .number()
    .min(0)
    .max(1)
    .describe("How confident you are that this structured query captures the driver's intent. Below 0.6 means you should ask a clarifying question."),

  clarifying_question: z
    .string()
    .nullable()
    .describe("ONE short question to ask the driver if the request is too vague to route (e.g. no duration AND no distance AND no destination). Null when the request is clear enough to proceed with sensible defaults."),
});

/** The validated, typed result of parsing a drive request. */
export type DriveQuery = z.infer<typeof DriveQuerySchema>;

/* -------------------------------------------------------------------------- */
/*  API request / response envelopes (client <-> /api/ai/parse-drive)         */
/* -------------------------------------------------------------------------- */

/** Optional situational context the browser can attach to a request. */
export const DriveContextSchema = z.object({
  /** ISO-8601 local time, used to resolve "sunrise", "tonight", etc. */
  local_time_iso: z.string().nullable().default(null),
  /** Driver's preferred units. Affects how numbers are read and echoed back. UK default: miles. */
  units: z.enum(DISTANCE_UNITS).default(DEFAULT_UNITS),
  /** ISO 3166-1 alpha-2 country for geocoding bias and road vocabulary. */
  region: z.string().length(2).toUpperCase().default(DEFAULT_REGION),
  /** Coarse location so "the coast" resolves sensibly. Never required. */
  approx_location: z
    .object({ lat: z.number().min(-90).max(90), lng: z.number().min(-180).max(180) })
    .nullable()
    .default(null),
});
export type DriveContext = z.infer<typeof DriveContextSchema>;

/** Context used when the client sends none. */
export const DEFAULT_DRIVE_CONTEXT: DriveContext = {
  local_time_iso: null,
  units: DEFAULT_UNITS,
  region: DEFAULT_REGION,
  approx_location: null,
};

/** One clarifying exchange: the question the curator asked and what the driver answered. */
export const ClarificationSchema = z.object({
  question: z.string().trim().min(1).max(300),
  answer: z.string().trim().min(1).max(500),
});
export type Clarification = z.infer<typeof ClarificationSchema>;

/** Below this the planner asks before routing (C4). */
export const CLARIFY_BELOW_CONFIDENCE = 0.6;

/** Body of POST /api/ai/parse-drive. */
export const ParseDriveRequestSchema = z.object({
  /** Free-text from the input box. May be empty if tags alone were tapped. */
  prompt: z.string().trim().max(1000).default(""),
  /** Smart-tag IDs the user toggled on (see components/planner/smartTags.ts). */
  tags: z.array(z.string().max(64)).max(16).default([]),
  /**
   * Answers to earlier clarifying questions, oldest first (C4). The parser
   * stays single-shot: the whole exchange is re-sent and re-parsed each time.
   */
  clarifications: z.array(ClarificationSchema).max(5).default([]),
  context: DriveContextSchema.default(DEFAULT_DRIVE_CONTEXT),
});
export type ParseDriveRequest = z.infer<typeof ParseDriveRequestSchema>;

/** Error codes the API can return. The UI maps these to copy. */
export type ParseDriveErrorCode =
  | "invalid_request"
  | "empty_request"
  | "no_credentials"
  | "rate_limited"
  | "refusal"
  | "validation_failed"
  | "upstream_error";

export type ParseDriveResponse =
  | {
      ok: true;
      query: DriveQuery;
      meta: { model: string; mock: boolean; latency_ms: number };
    }
  | {
      ok: false;
      error: { code: ParseDriveErrorCode; message: string };
    };
