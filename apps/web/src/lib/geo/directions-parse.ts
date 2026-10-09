/**
 * Pure parsing of a Mapbox Directions v5 response into the typed route the
 * planner, scorer and (section D) navigation consume. No I/O and no
 * `server-only` import, so unit tests can feed it recorded fixtures.
 */
import { type LineStringGeometry, type LngLat, type RoadClass, type RouteSegments } from "@routes/shared";

export interface DirectionsStep {
  instruction: string;
  maneuver_type: string;
  modifier: string | null;
  location: LngLat;
  distance_m: number;
  duration_s: number;
  road_name: string;
  /** Road number, e.g. "A537" or "M23"; empty when the road has none. */
  road_ref: string;
  road_class: RoadClass;
}

export interface DirectionsRoute {
  geometry: LineStringGeometry;
  distance_m: number;
  duration_s: number;
  steps: DirectionsStep[];
  /** Per-segment annotations aligned with `geometry.coordinates`. Null when not requested. */
  segments: RouteSegments | null;
}

/** The subset of the Directions v5 JSON this module reads. */
export interface DirectionsV5Response {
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
        ref?: string;
        maneuver: { type: string; modifier?: string; instruction: string; location: [number, number] };
        intersections?: Array<{
          location: [number, number];
          /** Index into THIS leg's geometry (legs share the via-point coordinate). */
          geometry_index?: number;
          mapbox_streets_v8?: { class?: string };
        }>;
      }>;
      annotation?: {
        distance?: number[];
        duration?: number[];
        /** m/s */
        speed?: number[];
        maxspeed?: Array<{ speed?: number; unit?: "km/h" | "mph"; unknown?: boolean; none?: boolean }>;
      };
    }>;
  }>;
}

const MPH_TO_KMH = 1.609344;

/** Collapse a Mapbox Streets v8 class into our coarse vocabulary. */
export function normaliseRoadClass(raw: string | undefined): RoadClass {
  if (!raw) return "unknown";
  const base = raw.endsWith("_link") ? raw.slice(0, -"_link".length) : raw;
  switch (base) {
    case "motorway":
    case "trunk":
    case "primary":
    case "secondary":
    case "tertiary":
    case "service":
    case "track":
    case "ferry":
      return base;
    case "street":
    case "street_limited":
    case "living_street":
    case "pedestrian":
    case "construction":
    case "path":
      return "street";
    default:
      return "unknown";
  }
}

/** Posted limit in km/h, or null for unknown / no limit. */
export function maxspeedKmh(entry: { speed?: number; unit?: string; unknown?: boolean; none?: boolean } | undefined): number | null {
  if (!entry || entry.unknown || entry.none || typeof entry.speed !== "number") return null;
  return entry.unit === "mph" ? entry.speed * MPH_TO_KMH : entry.speed;
}

/**
 * Build per-segment arrays for the whole route. Legs are concatenated: leg k's
 * segment j is route segment offset_k + j, where offset_k is the number of
 * segments in the legs before it. Road class comes from the intersections'
 * `mapbox_streets_v8.class`, filled forward along the geometry.
 */
export function buildSegments(route: DirectionsV5Response["routes"][number]): RouteSegments | null {
  const segmentCount = route.geometry.coordinates.length - 1;
  if (segmentCount <= 0) return null;
  if (!route.legs.every((leg) => leg.annotation?.distance && leg.annotation.duration && leg.annotation.speed)) return null;

  const distance_m: number[] = [];
  const duration_s: number[] = [];
  const speed_kmh: number[] = [];
  const maxspeed_kmh: (number | null)[] = [];
  const classAt = new Array<RoadClass | undefined>(segmentCount);

  let offset = 0;
  for (const leg of route.legs) {
    const ann = leg.annotation!;
    const n = ann.distance!.length;
    for (let j = 0; j < n; j += 1) {
      distance_m.push(ann.distance![j]);
      duration_s.push(ann.duration![j]);
      speed_kmh.push(ann.speed![j] * 3.6);
      maxspeed_kmh.push(maxspeedKmh(ann.maxspeed?.[j]));
    }
    for (const step of leg.steps ?? []) {
      for (const x of step.intersections ?? []) {
        const cls = normaliseRoadClass(x.mapbox_streets_v8?.class);
        if (cls === "unknown" || x.geometry_index === undefined) continue;
        const idx = offset + x.geometry_index;
        if (idx >= 0 && idx < segmentCount) classAt[idx] = cls;
      }
    }
    offset += n;
  }
  // Annotation length must match the geometry or indexes are meaningless.
  if (distance_m.length !== segmentCount) return null;

  const road_class: RoadClass[] = new Array(segmentCount);
  let current: RoadClass = classAt.find((c): c is RoadClass => c !== undefined) ?? "unknown";
  for (let i = 0; i < segmentCount; i += 1) {
    const c = classAt[i];
    if (c !== undefined) current = c;
    road_class[i] = current;
  }

  return { distance_m, duration_s, speed_kmh, maxspeed_kmh, road_class };
}

/** First route of a successful response, or null for NoRoute / NoSegment. */
export function parseDirections(data: DirectionsV5Response): DirectionsRoute | null {
  if (data.code !== "Ok" || data.routes.length === 0) return null;
  const r = data.routes[0];
  return {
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
        road_ref: s.ref ?? "",
        road_class: normaliseRoadClass(
          s.intersections?.find((x) => normaliseRoadClass(x.mapbox_streets_v8?.class) !== "unknown")?.mapbox_streets_v8?.class,
        ),
      })),
    ),
    segments: buildSegments(r),
  };
}
