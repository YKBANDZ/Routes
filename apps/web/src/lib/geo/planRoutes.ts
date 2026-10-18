/**
 * planRoutes — turns a DriveQuery into concrete candidate routes.
 *
 * Resolve the origin (device location or geocoded place), generate loop or
 * point-to-point candidates, fetch each from Mapbox Directions with the
 * right exclusions, measure and score each one (C1) and rank by the score.
 *
 * Built-up origins: the first loop from a town centre tells us how far the
 * route has to drive before it is clear of 20/30 mph streets. Later loops
 * push their via-points that far out, and the size correction only scales
 * the open-country part, so a city-centre start no longer collapses into a
 * short, slow tour of the suburbs. C2 adds the community-route pool.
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
  type RouteMetrics,
} from "@routes/shared";

import { featureFromRow, scorableFromRow, type CommunityRouteRow } from "@/lib/curation/community";
import { measureRoute, scoreRoute } from "@/lib/curation/score";
import { findCommunityRoutes } from "@/lib/db/routes";

import { excludesFor, getDirections, type DirectionsRoute } from "./directions";
import { geocodePlace } from "./geocode";
import {
  candidateHeadings,
  correctedRadius,
  loopViaPoints,
  outAndBackPoint,
  radiusForLoopKm,
  targetDistanceKm,
} from "./loops";
import { MapboxError } from "./mapbox";

/** Loop headings to try (all eight compass points: coastal origins lose up to half of them to the sea). */
const MAX_LOOP_ATTEMPTS = 8;
/** Hard cap on Directions calls per request, whatever the headings do. */
const MAX_DIRECTIONS_CALLS = 14;
/** Size-correction retries per heading. */
const MAX_CORRECTION_PASSES = 2;
/** Community routes must start within this distance of the driver. */
const COMMUNITY_RADIUS_M = 8_000;
/** How many community routes to pull from the database per request. */
const COMMUNITY_LIMIT = 10;
/**
 * Community-first: when this many stored routes fit the request well
 * (length fit and overall score), skip generating new ones and save the
 * Directions calls. Otherwise both pools compete on score.
 */
const COMMUNITY_STRONG_FIT = 0.5;
const COMMUNITY_STRONG_TOTAL = 0.55;
/** A built-up stretch shorter than this at the origin is not worth routing around. */
const MIN_ESCAPE_KM = 1.5;
/**
 * How far a loop via-point may be snapped to a road. On UK land there is
 * nearly always a road within this; a via-point further out is in the sea
 * (or a reservoir, or a firing range) and that heading should fail rather
 * than be dragged onto the coast road.
 */
const VIA_SNAP_M = 2500;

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
  measure: (route: { distance_m: number; duration_s: number }) => number;
  /**
   * The part of a route that does not shrink with the loop, in the goal's
   * unit: the drive out of town and back in. Villages on the open-road part
   * scale with the arc, so they are not counted here.
   */
  fixedPart: (metrics: RouteMetrics) => number;
}

function goalFor(query: DriveQuery): Goal {
  const { duration, distance } = query;
  const spokeInDistance = distance.target_km !== null || distance.min_km !== null || distance.max_km !== null;
  if (spokeInDistance) {
    const { target, min, max } = targetDistanceKm({ ...duration, ...distance });
    return {
      unit: "km",
      target,
      min,
      max,
      measure: (r) => r.distance_m / 1000,
      fixedPart: (m) => m.urban_escape_km + m.urban_return_km,
    };
  }
  const target = duration.target_minutes ?? 60;
  return {
    unit: "minutes",
    target,
    min: duration.min_minutes ?? target * 0.75,
    max: duration.max_minutes ?? target * 1.3,
    measure: (r) => r.duration_s / 60,
    fixedPart: (m) => m.urban_escape_min + m.urban_return_min,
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

interface Measured {
  route: DirectionsRoute;
  metrics: RouteMetrics;
}

function measured(route: DirectionsRoute): Measured {
  return { route, metrics: measureRoute(route) };
}

export async function planRoutes(req: PlanRoutesRequest): Promise<PlanRoutesResponse> {
  const startedAt = Date.now();
  let directionsCalls = 0;
  let communityRoutes = 0;
  const { query } = req;
  const meta = () => ({ latency_ms: Date.now() - startedAt, directions_calls: directionsCalls, community_routes: communityRoutes });

  try {
    const resolved = await resolveOrigin(query, req.origin);
    if ("ok" in resolved) return resolved;
    const origin = resolved.point;

    const exclude = excludesFor(query.avoid);
    const goal = goalFor(query);
    // Loop geometry is still sized by distance; convert a time goal via the assumed speed.
    const { target: targetKm } = targetDistanceKm({ ...query.duration, ...query.distance });

    const candidate = (id: string, title: string, m: Measured, heading: number | null): RouteCandidate => {
      const fit = fitScore(goal.measure(m.route), goal.target, goal.min, goal.max);
      return {
        feature: toFeature(id, title, m.route),
        origin,
        origin_label: resolved.label,
        fit_score: fit,
        heading_deg: heading,
        score: scoreRoute(query, m.metrics, fit),
        source: "generated",
        community: null,
        blurb: null,
        steps: m.route.steps,
      };
    };

    const communityCandidate = (row: CommunityRouteRow): RouteCandidate => {
      const scorable = scorableFromRow(row);
      const fit = fitScore(goal.measure(scorable), goal.target, goal.min, goal.max);
      return {
        feature: featureFromRow(row),
        origin,
        origin_label: resolved.label,
        fit_score: fit,
        heading_deg: null,
        score: scoreRoute(query, measureRoute(scorable), fit),
        source: "community",
        community: {
          id: row.id,
          title: row.title,
          description: row.description,
          tags: row.tags,
          upvote_count: row.upvote_count,
          start_distance_m: row.start_distance_m,
        },
        blurb: null,
        steps: [],
      };
    };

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
        candidates: [candidate("p2p-0", `${resolved.label} → ${dest.name}`, measured(route), null)],
        meta: meta(),
      };
    }

    // --- Community routes first -------------------------------------------------
    // Stored public routes starting near the driver, loosely bounded by the
    // requested length (a time goal is converted at the assumed speed).
    const { min: minKm, max: maxKm } = targetDistanceKm({ ...query.duration, ...query.distance });
    const communityRows = await findCommunityRoutes({
      origin,
      radius_m: COMMUNITY_RADIUS_M,
      min_m: minKm * 0.8 * 1000,
      max_m: maxKm * 1.2 * 1000,
      loop_only: query.route_shape === "loop",
      limit: COMMUNITY_LIMIT,
    });
    communityRoutes = communityRows.length;
    const communityCandidates = communityRows.map(communityCandidate).sort((a, b) => b.score.total - a.score.total);
    const strong = communityCandidates.filter((c) => c.fit_score >= COMMUNITY_STRONG_FIT && c.score.total >= COMMUNITY_STRONG_TOTAL);
    if (strong.length >= req.limit) {
      return { ok: true, candidates: strong.slice(0, req.limit), meta: meta() };
    }

    // --- Loops / out-and-back from the origin ---------------------------------
    const wantsOutAndBack = query.route_shape === "out_and_back";
    /** Every loop Mapbox returned, whatever its size: the score picks among them. */
    const pool: Array<{ heading: number; m: Measured }> = [];
    const headingsRouted = new Set<number>();
    let offsetKm = 0;
    let radiusKm = radiusForLoopKm(targetKm, offsetKm);
    let escapeChecked = wantsOutAndBack;
    const loopOptions = { exclude, snapRadiusM: VIA_SNAP_M };

    const loopCoords = (heading: number, r: number, o: number): LngLat[] =>
      wantsOutAndBack ? [origin, outAndBackPoint(origin, heading, targetKm), origin] : [origin, ...loopViaPoints(origin, heading, r, o), origin];

    /** Keep a routed loop unless it is degenerate (Directions occasionally doubles back on itself). */
    const keep = (heading: number, m: Measured) => {
      if (lineLengthM(m.route.geometry.coordinates) < 1000) return;
      pool.push({ heading, m });
      headingsRouted.add(heading);
    };

    for (const heading of candidateHeadings(origin, MAX_LOOP_ATTEMPTS)) {
      if (headingsRouted.size >= req.limit || directionsCalls >= MAX_DIRECTIONS_CALLS) break;

      directionsCalls += 1;
      const first = await getDirections(loopCoords(heading, radiusKm, offsetKm), loopOptions);
      if (!first) continue; // via-point in the sea or an excluded-only area; try another heading
      let best = measured(first);
      keep(heading, best);

      // Built-up origin: once, from the first loop that routes, learn how far
      // town extends and push every arc beyond it. The shorter of the two
      // corridors is the real depth of town: a leg that runs along a coastal
      // conurbation says nothing about the way out inland.
      if (!escapeChecked) {
        escapeChecked = true;
        const escape = Math.min(Math.min(best.metrics.urban_escape_km, best.metrics.urban_return_km), targetKm / 4);
        if (escape >= MIN_ESCAPE_KM) {
          offsetKm = escape;
          radiusKm = radiusForLoopKm(targetKm, offsetKm);
          directionsCalls += 1;
          const pushed = await getDirections(loopCoords(heading, radiusKm, offsetKm), loopOptions);
          if (pushed) {
            best = measured(pushed);
            keep(heading, best);
          }
        }
      }

      // Correction passes: while the loop is outside the goal bounds (in the
      // driver's own unit), rescale the open-country part of the arc and retry.
      // Mapbox durations are not linear in the radius, so allow a second pass
      // when the first one lands outside the bounds too.
      for (let pass = 0; pass < MAX_CORRECTION_PASSES && !wantsOutAndBack; pass += 1) {
        const value = goal.measure(best.route);
        if (value >= goal.min && value <= goal.max) break;
        if (directionsCalls >= MAX_DIRECTIONS_CALLS) break;
        const corrected = correctedRadius(radiusKm, goal.target, value, goal.fixedPart(best.metrics));
        if (Math.abs(corrected - radiusKm) / radiusKm <= 0.05) break;
        directionsCalls += 1;
        const retry = await getDirections(loopCoords(heading, corrected, offsetKm), loopOptions);
        if (!retry) break;
        const attempt = measured(retry);
        keep(heading, attempt);
        if (Math.abs(goal.measure(retry) - goal.target) >= Math.abs(value - goal.target)) break;
        best = attempt;
        radiusKm = corrected; // later headings start from the better guess
      }
    }

    if (pool.length === 0 && communityCandidates.length === 0) {
      return fail("no_route", "Couldn't build a loop from here with those constraints. Try a longer drive or fewer exclusions.");
    }

    // Score every loop we paid for; offer the best one per heading so the
    // options differ in direction, not just in size. Community routes compete
    // on the same score.
    const bestByHeading = new Map<number, RouteCandidate>();
    for (const { heading, m } of pool) {
      const c = candidate(`loop-${heading}`, `${Math.round(m.route.distance_m / 1000)} km loop from ${resolved.label}`, m, heading);
      const current = bestByHeading.get(heading);
      if (!current || c.score.total > current.score.total) bestByHeading.set(heading, c);
    }
    const candidates = [...bestByHeading.values(), ...communityCandidates].sort((a, b) => b.score.total - a.score.total);
    return { ok: true, candidates: candidates.slice(0, req.limit), meta: meta() };
  } catch (error) {
    if (error instanceof MapboxError) {
      if (error.status === 503) return fail("maps_unconfigured", error.message);
      return fail("upstream_error", `Mapbox error (${error.status}): ${error.message}`);
    }
    throw error;
  }
}
