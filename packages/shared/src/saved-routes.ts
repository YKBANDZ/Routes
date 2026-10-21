/**
 * Saved routes (E1): pure mapping between the planner's candidate and the
 * `routes` row, kept free of database imports so it can be unit-tested.
 *
 * Saving keeps the geometry, Mapbox's distance / duration, the scorer's
 * verdict, the Directions steps, the blurb and the query. Loading rebuilds a
 * RouteCandidate from those so the drive screen (progress, cues, telemetry)
 * needs no second code path for saved routes.
 */
import type { RouteScore } from "./curation";
import type { DriveQuery } from "./drive-query";
import type { LngLat } from "./geo";
import type { RouteCandidate, RouteStep, SaveRouteRequest, SavedRoute } from "./routes";

/** Up to this many tags are derived from the query for the feed. */
const MAX_TAGS = 10;

/** Feed tags from what the driver asked for: road archetypes and vibes. */
export function tagsFor(query: DriveQuery): string[] {
  const tags = new Set<string>();
  for (const r of query.road_archetypes) tags.add(r.type);
  for (const v of query.vibes) tags.add(v);
  return [...tags].slice(0, MAX_TAGS);
}

/** What the planner sends to save a candidate. */
export function saveRequestFor(candidate: RouteCandidate, query: DriveQuery, prompt: string, model: string): SaveRouteRequest {
  return {
    feature: candidate.feature,
    steps: candidate.steps,
    blurb: candidate.blurb,
    score: candidate.score,
    fit_score: candidate.fit_score,
    heading_deg: candidate.heading_deg,
    origin_label: candidate.origin_label,
    query,
    prompt,
    model,
  };
}

/** The columns `getSavedRoute` reads. */
export interface SavedRouteRow {
  id: string;
  title: string;
  description: string | null;
  path: { type: "LineString"; coordinates: LngLat[] };
  distance_m: number;
  estimated_duration_s: number | null;
  ai_query: unknown;
  ai_score: unknown;
  steps: unknown;
  visibility: SavedRoute["visibility"];
  author_id: string | null;
  created_at: string;
}

const NEUTRAL_SCORE: RouteScore = {
  total: 0.5,
  components: {
    fit: { score: 0.5, weight: 2 },
    curviness: { score: 0.5, weight: 1 },
    roads: { score: 0.5, weight: 1 },
    urban: { score: 0.5, weight: 1 },
    flow: { score: 0.5, weight: 1 },
    scenery: { score: 0.5, weight: 1 },
  },
  metrics: {
    annotated: false,
    distance_km: 0,
    duration_min: 0,
    avg_speed_kmh: 0,
    bearing_change_deg_per_km: 0,
    sinuosity: 1,
    curviness: 0,
    road_class_share: { motorway: 0, trunk: 0, primary: 0, secondary: 0, tertiary: 0, street: 0, service: 0, track: 0, ferry: 0, unknown: 0 },
    urban_share: 0,
    urban_escape_km: 0,
    urban_escape_min: 0,
    urban_return_km: 0,
    urban_return_min: 0,
    urban_min: 0,
    speed_bands: { crawl: 0, town: 0, flowing: 0, fast: 0 },
    speed_to_limit_ratio: null,
    elevation: null,
    scenery: 0,
  },
};

function isScore(value: unknown): value is RouteScore {
  return typeof value === "object" && value !== null && typeof (value as RouteScore).total === "number" && typeof (value as RouteScore).metrics === "object";
}

function isStep(value: unknown): value is RouteStep {
  const s = value as Partial<RouteStep>;
  return typeof s === "object" && s !== null && typeof s.instruction === "string" && Array.isArray(s.location) && typeof s.distance_m === "number";
}

/** Rebuild the candidate the drive screen expects from a `routes` row. */
export function savedRouteFromRow(row: SavedRouteRow, query: DriveQuery | null): SavedRoute {
  const score = isScore(row.ai_score) ? row.ai_score : NEUTRAL_SCORE;
  const steps = Array.isArray(row.steps) ? row.steps.filter(isStep) : [];
  const duration_s = row.estimated_duration_s ?? Math.round((row.distance_m / 1000 / 45) * 3600);
  const start = row.path.coordinates[0];
  return {
    id: row.id,
    created_at: row.created_at,
    visibility: row.visibility,
    author_id: row.author_id,
    query,
    candidate: {
      feature: {
        type: "Feature",
        geometry: { type: "LineString", coordinates: row.path.coordinates },
        properties: { id: row.id, title: row.title, distance_m: row.distance_m, duration_s },
      },
      origin: start,
      origin_label: "Saved route",
      fit_score: score.components.fit?.score ?? 0.5,
      heading_deg: null,
      score,
      source: "generated",
      community: null,
      blurb: row.description,
      steps,
    },
  };
}

/** A `routes.id` looks like this; the planner's own ids ("loop-45") do not. */
export const ROUTE_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isRouteId(id: string): boolean {
  return ROUTE_ID_PATTERN.test(id);
}
