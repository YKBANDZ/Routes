/**
 * Typed wrapper around Mapbox Directions v5 (driving profile).
 *
 * Returns full-resolution GeoJSON geometry plus turn-by-turn steps so the
 * same call feeds the preview map, the scorer and (section D) navigation.
 * DriveQuery.avoid is translated into Mapbox `exclude` values here; soft
 * preferences (city centres, heavy traffic) are handled by scoring instead.
 */
import "server-only";

import { type Avoidance, type LineStringGeometry, type LngLat } from "@routes/shared";

import { TtlCache, mapboxGet } from "./mapbox";

export type DirectionsProfile = "driving" | "driving-traffic";

/** Mapbox `exclude` values the Directions API enforces. */
export type DirectionsExclude = "motorway" | "toll" | "ferry" | "unpaved";

/** Hard exclusions Mapbox can honour; the rest become scoring penalties. */
const EXCLUDE_BY_AVOIDANCE: Partial<Record<Avoidance, DirectionsExclude>> = {
  motorways: "motorway",
  toll_roads: "toll",
  ferries: "ferry",
  unpaved_roads: "unpaved",
};

export function excludesFor(avoid: readonly Avoidance[]): DirectionsExclude[] {
  const out = new Set<DirectionsExclude>();
  for (const a of avoid) {
    const ex = EXCLUDE_BY_AVOIDANCE[a];
    if (ex) out.add(ex);
  }
  return [...out];
}

export interface DirectionsStep {
  instruction: string;
  maneuver_type: string;
  modifier: string | null;
  location: LngLat;
  distance_m: number;
  duration_s: number;
  road_name: string;
}

export interface DirectionsRoute {
  geometry: LineStringGeometry;
  distance_m: number;
  duration_s: number;
  steps: DirectionsStep[];
  /** Per-segment speeds in m/s when annotations were requested. */
  segment_speeds_mps: number[] | null;
}

interface DirectionsV5Response {
  code: string;
  message?: string;
  routes: Array<{
    distance: number;
    duration: number;
    geometry: { type: "LineString"; coordinates: [number, number][] };
    legs: Array<{
      steps?: Array<{
        distance: number;
        duration: number;
        name: string;
        maneuver: { type: string; modifier?: string; instruction: string; location: [number, number] };
      }>;
      annotation?: { speed?: number[] };
    }>;
  }>;
}

export interface DirectionsOptions {
  profile?: DirectionsProfile;
  exclude?: readonly DirectionsExclude[];
  /** Include turn-by-turn steps (needed for navigation; adds payload). Default true. */
  steps?: boolean;
  /** Include per-segment speed annotation (used by the scorer). Default true. */
  annotations?: boolean;
}

const cache = new TtlCache<DirectionsRoute | null>(15 * 60 * 1000);

/**
 * Route through `coordinates` in order (2–25 points). Returns null when
 * Mapbox reports NoRoute; throws MapboxError on transport/auth failures.
 */
export async function getDirections(coordinates: readonly LngLat[], options: DirectionsOptions = {}): Promise<DirectionsRoute | null> {
  if (coordinates.length < 2 || coordinates.length > 25) {
    throw new Error(`Directions needs 2–25 coordinates, got ${coordinates.length}`);
  }
  const profile = options.profile ?? "driving";
  const exclude = [...(options.exclude ?? [])].sort();
  const steps = options.steps ?? true;
  const annotations = options.annotations ?? true;

  const coordPath = coordinates.map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(";");
  const key = `${profile}|${exclude.join(",")}|${steps}|${annotations}|${coordPath}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const url = new URL(`https://api.mapbox.com/directions/v5/mapbox/${profile}/${coordPath}`);
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("overview", "full");
  url.searchParams.set("alternatives", "false");
  url.searchParams.set("steps", String(steps));
  url.searchParams.set("language", "en");
  if (annotations) url.searchParams.set("annotations", "speed");
  if (exclude.length > 0) url.searchParams.set("exclude", exclude.join(","));

  const data = await mapboxGet<DirectionsV5Response>(url);
  if (data.code !== "Ok" || data.routes.length === 0) {
    // "NoRoute" / "NoSegment" are legitimate outcomes (e.g. a via-point in the sea).
    cache.set(key, null);
    return null;
  }

  const r = data.routes[0];
  const route: DirectionsRoute = {
    geometry: { type: "LineString", coordinates: r.geometry.coordinates },
    distance_m: r.distance,
    duration_s: r.duration,
    steps: r.legs.flatMap((leg) =>
      (leg.steps ?? []).map((s) => ({
        instruction: s.maneuver.instruction,
        maneuver_type: s.maneuver.type,
        modifier: s.maneuver.modifier ?? null,
        location: s.maneuver.location,
        distance_m: s.distance,
        duration_s: s.duration,
        road_name: s.name,
      })),
    ),
    segment_speeds_mps: annotations ? r.legs.flatMap((leg) => leg.annotation?.speed ?? []) : null,
  };

  cache.set(key, route);
  return route;
}
