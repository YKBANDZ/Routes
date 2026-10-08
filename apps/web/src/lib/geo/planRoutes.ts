/**
 * planRoutes — turns a DriveQuery into concrete candidate routes.
 *
 * Section B of Phase 2: resolve the origin (device location or geocoded
 * place), generate loop or point-to-point candidates, fetch each from Mapbox
 * Directions with the right exclusions, and rank by how well the length fits
 * the request. Section C replaces `fit_score`-only ranking with the full
 * curviness / road-type / scenery scorer and the community-route lookup.
 *
 * Never throws for expected failures; returns the typed PlanRoutesResponse.
 */
import "server-only";

import {
  lineLengthM,
  type DriveQuery,
  type LngLat,
  type PlanRoutesErrorCode,
  type PlanRoutesRequest,
  type PlanRoutesResponse,
  type RouteCandidate,
  type RouteFeature,
} from "@routes/shared";

import { excludesFor, getDirections, type DirectionsRoute } from "./directions";
import { geocodePlace } from "./geocode";
import { candidateHeadings, loopViaPoints, outAndBackPoint, radiusForLoopKm, targetDistanceKm } from "./loops";
import { MapboxError } from "./mapbox";

/** How many loop headings to try before giving up. Each costs one Directions call. */
const MAX_LOOP_ATTEMPTS = 6;

function fail(code: PlanRoutesErrorCode, message: string): PlanRoutesResponse {
  return { ok: false, error: { code, message } };
}

/** 1 when the measured value is on target, falling to 0 at the min/max bounds and beyond. */
function fitScore(value: number, target: number, min: number, max: number): number {
  if (value === target) return 1;
  const bound = value < target ? Math.max(target - min, 1e-6) : Math.max(max - target, 1e-6);
  return Math.max(0, 1 - Math.abs(value - target) / bound);
}

/**
 * What the driver actually asked for. If they spoke in time ("an hour"), judge
 * candidates by Mapbox's duration, which already knows that Brighton's seafront
 * crawls at 25 km/h; if they spoke in distance, judge by length.
 */
interface Goal {
  unit: "minutes" | "km";
  target: number;
  min: number;
  max: number;
  measure: (route: DirectionsRoute) => number;
}

function goalFor(query: DriveQuery): Goal {
  const { duration, distance } = query;
  const spokeInDistance = distance.target_km !== null || distance.min_km !== null || distance.max_km !== null;
  if (spokeInDistance) {
    const { target, min, max } = targetDistanceKm({ ...duration, ...distance });
    return { unit: "km", target, min, max, measure: (r) => r.distance_m / 1000 };
  }
  const target = duration.target_minutes ?? 60;
  return {
    unit: "minutes",
    target,
    min: duration.min_minutes ?? target * 0.75,
    max: duration.max_minutes ?? target * 1.3,
    measure: (r) => r.duration_s / 60,
  };
}

function toFeature(id: string, title: string, route: DirectionsRoute): RouteFeature {
  return {
    type: "Feature",
    geometry: route.geometry,
    properties: { id, title, distance_m: route.distance_m, duration_s: route.duration_s },
  };
}

interface ResolvedOrigin {
  point: LngLat;
  label: string;
}

async function resolveOrigin(query: DriveQuery, origin: LngLat | null): Promise<ResolvedOrigin | PlanRoutesResponse> {
  if (query.start.kind === "named_place" && query.start.place_query) {
    const hit = await geocodePlace(query.start.place_query, { proximity: origin });
    if (!hit) return fail("geocode_failed", `Couldn't find "${query.start.place_query}". Try a town or landmark name.`);
    return { point: hit.center, label: hit.name };
  }
  if (!origin) {
    return fail("origin_required", "Allow location access, or tell the curator where you're starting from.");
  }
  return { point: origin, label: "Your location" };
}

export async function planRoutes(req: PlanRoutesRequest): Promise<PlanRoutesResponse> {
  const startedAt = Date.now();
  let directionsCalls = 0;
  const { query } = req;

  try {
    const resolved = await resolveOrigin(query, req.origin);
    if ("ok" in resolved) return resolved;
    const origin = resolved.point;

    const exclude = excludesFor(query.avoid);
    const goal = goalFor(query);
    // Loop geometry is still sized by distance; convert a time goal via the assumed speed.
    const { target: targetKm } = targetDistanceKm({ ...query.duration, ...query.distance });

    // --- Point-to-point: a named destination ---------------------------------
    if (query.end.kind === "named_place" && query.end.place_query) {
      const dest = await geocodePlace(query.end.place_query, { proximity: origin });
      if (!dest) return fail("geocode_failed", `Couldn't find "${query.end.place_query}".`);

      // Must-include places become ordered waypoints between start and end.
      const vias: LngLat[] = [];
      for (const place of query.must_include.slice(0, 5)) {
        const hit = await geocodePlace(place, { proximity: origin });
        if (hit) vias.push(hit.center);
      }

      directionsCalls += 1;
      const route = await getDirections([origin, ...vias, dest.center], { exclude });
      if (!route) return fail("no_route", `No drivable route from ${resolved.label} to ${dest.name} with those exclusions.`);

      return {
        ok: true,
        candidates: [
          {
            feature: toFeature("p2p-0", `${resolved.label} → ${dest.name}`, route),
            origin,
            origin_label: resolved.label,
            fit_score: fitScore(goal.measure(route), goal.target, goal.min, goal.max),
            heading_deg: null,
          },
        ],
        meta: { latency_ms: Date.now() - startedAt, directions_calls: directionsCalls },
      };
    }

    // --- Loops / out-and-back from the origin ---------------------------------
    const wantsOutAndBack = query.route_shape === "out_and_back";
    const candidates: RouteCandidate[] = [];
    let radiusKm = radiusForLoopKm(targetKm);

    for (const heading of candidateHeadings(origin, MAX_LOOP_ATTEMPTS)) {
      if (candidates.length >= req.limit) break;

      const coords: LngLat[] = wantsOutAndBack
        ? [origin, outAndBackPoint(origin, heading, targetKm), origin]
        : [origin, ...loopViaPoints(origin, heading, radiusKm), origin];

      directionsCalls += 1;
      let route = await getDirections(coords, { exclude });
      if (!route) continue; // via-point in the sea or an excluded-only area; try another heading

      // One correction pass: if the loop came out far off the goal (in the
      // driver's own unit), rescale the radius proportionally and retry once.
      const measured = goal.measure(route);
      if (!wantsOutAndBack && (measured < goal.min || measured > goal.max)) {
        const corrected = radiusKm * (goal.target / measured);
        directionsCalls += 1;
        const retry = await getDirections([origin, ...loopViaPoints(origin, heading, corrected), origin], { exclude });
        if (retry && Math.abs(goal.measure(retry) - goal.target) < Math.abs(measured - goal.target)) {
          route = retry;
          radiusKm = corrected; // later headings start from the better guess
        }
      }

      // Sanity: Directions occasionally returns a degenerate loop that doubles back; skip very short ones.
      if (lineLengthM(route.geometry.coordinates) < 1000) continue;

      const finalKm = route.distance_m / 1000;
      candidates.push({
        feature: toFeature(`loop-${heading}`, `${Math.round(finalKm)} km loop from ${resolved.label}`, route),
        origin,
        origin_label: resolved.label,
        fit_score: fitScore(goal.measure(route), goal.target, goal.min, goal.max),
        heading_deg: heading,
      });
    }

    if (candidates.length === 0) {
      return fail("no_route", "Couldn't build a loop from here with those constraints. Try a longer drive or fewer exclusions.");
    }

    candidates.sort((a, b) => b.fit_score - a.fit_score);
    return {
      ok: true,
      candidates: candidates.slice(0, req.limit),
      meta: { latency_ms: Date.now() - startedAt, directions_calls: directionsCalls },
    };
  } catch (error) {
    if (error instanceof MapboxError) {
      if (error.status === 503) return fail("maps_unconfigured", error.message);
      return fail("upstream_error", `Mapbox error (${error.status}): ${error.message}`);
    }
    throw error;
  }
}
