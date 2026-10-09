/**
 * Typed wrapper around Mapbox Directions v5 (driving profile).
 *
 * Returns full-resolution GeoJSON geometry, turn-by-turn steps and per-segment
 * annotations (distance, duration, expected speed, posted limit, road class)
 * so the same call feeds the preview map, the scorer and (section D)
 * navigation. DriveQuery.avoid is translated into Mapbox `exclude` values
 * here; soft preferences (city centres, heavy traffic) are handled by scoring.
 */
import "server-only";

import { type Avoidance, type LngLat } from "@routes/shared";

import { parseDirections, type DirectionsRoute, type DirectionsV5Response } from "./directions-parse";
import { TtlCache, mapboxGet } from "./mapbox";

export type { DirectionsRoute, DirectionsStep } from "./directions-parse";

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

export interface DirectionsOptions {
  profile?: DirectionsProfile;
  exclude?: readonly DirectionsExclude[];
  /** Include turn-by-turn steps (needed for navigation and road classes). Default true. */
  steps?: boolean;
  /** Include per-segment annotations (used by the scorer). Default true. */
  annotations?: boolean;
  /**
   * Maximum metres a via-point (any coordinate but the first and last) may be
   * snapped to reach a road. Unlimited by default, which drags a via-point in
   * the sea onto the seafront; loop generation sets a limit so those headings
   * fail (NoSegment) and the next heading is tried instead.
   */
  snapRadiusM?: number;
}

/** Annotations the scorer reads. `maxspeed` is the built-up-area signal. */
const ANNOTATIONS = "distance,duration,speed,maxspeed";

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

  const snap = options.snapRadiusM;

  const coordPath = coordinates.map(([lng, lat]) => `${lng.toFixed(5)},${lat.toFixed(5)}`).join(";");
  const key = `${profile}|${exclude.join(",")}|${steps}|${annotations}|${snap ?? ""}|${coordPath}`;
  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const url = new URL(`https://api.mapbox.com/directions/v5/mapbox/${profile}/${coordPath}`);
  url.searchParams.set("geometries", "geojson");
  url.searchParams.set("overview", "full");
  url.searchParams.set("alternatives", "false");
  url.searchParams.set("steps", String(steps));
  url.searchParams.set("language", "en");
  if (annotations) url.searchParams.set("annotations", ANNOTATIONS);
  if (exclude.length > 0) url.searchParams.set("exclude", exclude.join(","));
  if (snap !== undefined) {
    const last = coordinates.length - 1;
    url.searchParams.set("radiuses", coordinates.map((_, i) => (i === 0 || i === last ? "unlimited" : String(Math.round(snap)))).join(";"));
  }

  const data = await mapboxGet<DirectionsV5Response>(url);
  // "NoRoute" / "NoSegment" are legitimate outcomes (e.g. a via-point in the sea).
  const route = parseDirections(data);
  cache.set(key, route);
  return route;
}
