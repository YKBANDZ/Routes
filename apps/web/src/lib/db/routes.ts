/**
 * Route queries against Postgres/PostGIS (C2: community lookup).
 *
 * Wraps the `find_candidate_routes()` function from db/schema.sql: public
 * routes whose start is within a radius of the driver, optionally bounded by
 * length and restricted to loops, ranked by upvotes then proximity. Returns
 * the path as GeoJSON so the planner can score it like a generated route.
 *
 * Never throws: an unconfigured or unreachable database yields no community
 * routes and the planner falls back to generating its own.
 */
import "server-only";

import type { LngLat } from "@routes/shared";

import type { CommunityRouteRow } from "@/lib/curation/community";

import { getDb } from "./client";

export interface CommunityLookup {
  origin: LngLat;
  /** Only routes starting within this many metres of the origin. */
  radius_m: number;
  min_m?: number | null;
  max_m?: number | null;
  loop_only?: boolean;
  limit?: number;
}

/** After a failed lookup, skip the database for this long so a dead connection cannot slow every plan request. */
const FAILURE_BACKOFF_MS = 60_000;
let unavailableUntil = 0;

export async function findCommunityRoutes(lookup: CommunityLookup): Promise<CommunityRouteRow[]> {
  const db = getDb();
  if (!db || Date.now() < unavailableUntil) return [];
  const [lng, lat] = lookup.origin;
  try {
    const rows = await db<
      Array<{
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
        path: { type: "LineString"; coordinates: LngLat[] };
        start_distance_m: number;
      }>
    >`
      SELECT r.id::text,
             r.title,
             r.description,
             r.tags,
             r.distance_m,
             r.estimated_duration_s,
             r.is_loop,
             r.upvote_count,
             r.curviness_score,
             r.scenery_score,
             ST_AsGeoJSON(r.path)::jsonb AS path,
             ST_Distance(r.start_point::geography, ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326)::geography) AS start_distance_m
        FROM find_candidate_routes(
               ST_SetSRID(ST_MakePoint(${lng}, ${lat}), 4326),
               ${lookup.radius_m},
               ${lookup.min_m ?? null},
               ${lookup.max_m ?? null},
               NULL,
               ${lookup.loop_only ?? false},
               ${lookup.limit ?? 10}
             ) r
    `;
    return rows.filter((r) => r.path?.type === "LineString" && r.path.coordinates.length >= 2);
  } catch (error) {
    unavailableUntil = Date.now() + FAILURE_BACKOFF_MS;
    console.warn("[community] lookup failed; continuing without community routes:", error instanceof Error ? error.message : error);
    return [];
  }
}
