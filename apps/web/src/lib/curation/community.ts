/**
 * Community routes as scorer input (C2). Pure: the database query lives in
 * lib/db/routes.ts; this module only reshapes a stored route so
 * `measureRoute` / `scoreRoute` can judge it next to freshly generated ones.
 *
 * A stored route has geometry, length and (usually) an estimated duration but
 * no per-segment annotations and no steps, so the scorer sees curviness and
 * sinuosity from the geometry only; road mix and built-up share are unknown
 * and must be scored neutrally (see `scoreRoute`'s handling of empty shares).
 */
import { lineLengthM, type LngLat, type RouteFeature } from "@routes/shared";

import { ASSUMED_SPEED_KMH } from "@/lib/geo/loops";

import type { ScorableRoute } from "./score";

/** What lib/db/routes.ts returns per row; also the shape the seed script writes. */
export interface CommunityRouteRow {
  id: string;
  title: string;
  description: string | null;
  tags: string[];
  distance_m: number;
  estimated_duration_s: number | null;
  is_loop: boolean;
  upvote_count: number;
  curviness_score: number | null;
  scenery_score: number | null;
  /** GeoJSON LineString coordinates, [lng, lat]. */
  path: { type: "LineString"; coordinates: LngLat[] };
  /** Metres from the driver's origin to the route's start. */
  start_distance_m: number;
}

/** Fill in the duration when the row has none: length at the assumed enthusiast speed. */
export function estimatedDurationS(row: Pick<CommunityRouteRow, "distance_m" | "estimated_duration_s">): number {
  if (row.estimated_duration_s !== null && row.estimated_duration_s > 0) return row.estimated_duration_s;
  return (row.distance_m / 1000 / ASSUMED_SPEED_KMH) * 3600;
}

/** A stored route as the scorer sees it. */
export function scorableFromRow(row: CommunityRouteRow): ScorableRoute & { distance_m: number; duration_s: number } {
  const distance_m = row.distance_m > 0 ? row.distance_m : lineLengthM(row.path.coordinates);
  return {
    geometry: { coordinates: row.path.coordinates },
    distance_m,
    duration_s: estimatedDurationS({ distance_m, estimated_duration_s: row.estimated_duration_s }),
    steps: [],
    segments: null,
  };
}

/** GeoJSON feature for the map, with the stable id the UI and (E1) the DB use. */
export function featureFromRow(row: CommunityRouteRow): RouteFeature {
  const scorable = scorableFromRow(row);
  return {
    type: "Feature",
    geometry: { type: "LineString", coordinates: row.path.coordinates },
    properties: {
      id: `community-${row.id}`,
      title: row.title,
      distance_m: scorable.distance_m,
      duration_s: scorable.duration_s,
    },
  };
}
