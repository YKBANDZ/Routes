/**
 * Drive progress: where a GPS fix sits on the route line and what is left.
 *
 * Pure geometry, no browser or map imports, so the active-drive screen (D1),
 * turn cues (D2) and off-route detection (D3) share one tested model.
 *
 * Positions are snapped with a local equirectangular projection around the
 * fix; at the scale of one route segment (tens of metres) the error is far
 * below GPS accuracy.
 */
import { haversineM, type LngLat, type RouteFeature } from "@routes/shared";

import { bearingDeg } from "@/lib/curation/score";

/** Everything the UI needs about a route, computed once. */
export interface RouteTrack {
  coords: LngLat[];
  /** Distance from the start to coordinate i, metres. `cumulative_m[n-1]` is the line length. */
  cumulative_m: number[];
  /** Total length of the line, metres. */
  length_m: number;
  /** Mapbox's distance and duration for the whole route. */
  distance_m: number;
  duration_s: number;
}

/** A GPS fix snapped onto the route. */
export interface RouteProgress {
  /** Index of the segment (coords[i] → coords[i+1]) the fix was snapped to. */
  segment: number;
  /** The snapped point on the line. */
  snapped: LngLat;
  /** Straight-line distance from the fix to the snapped point, metres. */
  off_route_m: number;
  /** Distance along the route from the start to the snapped point, metres. */
  along_m: number;
  /** Route distance still to drive, metres. */
  remaining_m: number;
  /** Estimated time still to drive, seconds, pro rata from Mapbox's duration. */
  remaining_s: number;
  /** 0..1 share of the route completed. */
  fraction: number;
}

/**
 * Once snapped, later fixes are searched only this far ahead along the line
 * (and a little behind) so a loop's end never captures a driver who is still
 * near its start. A fix further than `OFF_ROUTE_RESEARCH_M` from the windowed
 * best falls back to a whole-route search.
 */
export const SEARCH_AHEAD_M = 3_000;
export const SEARCH_BEHIND_M = 300;
export const OFF_ROUTE_RESEARCH_M = 150;

export function buildTrack(route: RouteFeature): RouteTrack {
  const coords = route.geometry.coordinates;
  const cumulative_m = new Array<number>(coords.length);
  let total = 0;
  for (let i = 0; i < coords.length; i += 1) {
    if (i > 0) total += haversineM(coords[i - 1], coords[i]);
    cumulative_m[i] = total;
  }
  return {
    coords,
    cumulative_m,
    length_m: total,
    distance_m: route.properties.distance_m,
    duration_s: route.properties.duration_s,
  };
}

/** Metres per degree of longitude and latitude around a latitude. */
function metresPerDegree(latDeg: number): { x: number; y: number } {
  const y = 111_320;
  return { x: y * Math.cos((latDeg * Math.PI) / 180), y };
}

/**
 * Nearest point on segment a→b to p, in a local metric frame centred on p.
 * Returns the parameter t (0..1 along the segment) and the squared distance in m².
 */
function projectOnSegment(p: LngLat, a: LngLat, b: LngLat, scale: { x: number; y: number }): { t: number; d2: number } {
  const ax = (a[0] - p[0]) * scale.x;
  const ay = (a[1] - p[1]) * scale.y;
  const bx = (b[0] - p[0]) * scale.x;
  const by = (b[1] - p[1]) * scale.y;
  const dx = bx - ax;
  const dy = by - ay;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len2));
  const qx = ax + t * dx;
  const qy = ay + t * dy;
  return { t, d2: qx * qx + qy * qy };
}

function interpolate(a: LngLat, b: LngLat, t: number): LngLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** First segment index whose start is at least `alongM` metres from the start (clamped). */
function segmentAt(track: RouteTrack, alongM: number): number {
  const n = track.coords.length - 1;
  if (n <= 0) return 0;
  // Binary search on the prefix sums.
  let lo = 0;
  let hi = n;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (track.cumulative_m[mid] < alongM) lo = mid + 1;
    else hi = mid;
  }
  return Math.min(Math.max(lo - 1, 0), n - 1);
}

interface Best {
  segment: number;
  t: number;
  /** Squared distance from the fix to the snapped point, m². */
  d2: number;
  /** Distance along the route of the snapped point, metres. */
  along_m: number;
}

/**
 * Nearest segment to the fix in [from, to). With `prevAlongM`, candidates
 * behind the previous position are penalised by how far back they are, so
 * where a road doubles back on itself (a hairpin, an out-and-back spur) GPS
 * noise cannot flip the driver onto the carriageway they already drove.
 */
function nearestInRange(track: RouteTrack, p: LngLat, from: number, to: number, prevAlongM: number | null): Best | null {
  const scale = metresPerDegree(p[1]);
  let best: Best | null = null;
  let bestCost = Infinity;
  for (let i = from; i < to; i += 1) {
    const { t, d2 } = projectOnSegment(p, track.coords[i], track.coords[i + 1], scale);
    const along_m = track.cumulative_m[i] + t * (track.cumulative_m[i + 1] - track.cumulative_m[i]);
    const backward = prevAlongM === null ? 0 : Math.max(0, prevAlongM - along_m);
    const cost = d2 + backward * backward;
    // Strict `<` keeps the earliest segment on ties, so a loop's shared
    // start/end point resolves to the start.
    if (cost < bestCost) {
      bestCost = cost;
      best = { segment: i, t, d2, along_m };
    }
  }
  return best;
}

/**
 * Snap a fix to the route. Pass the previous progress to search locally
 * (monotonic along the line) instead of the whole route.
 */
export function locateOnRoute(track: RouteTrack, fix: LngLat, previous: RouteProgress | null = null): RouteProgress | null {
  const n = track.coords.length - 1;
  if (n <= 0) return null;

  let best: Best | null = null;
  if (previous) {
    const from = segmentAt(track, previous.along_m - SEARCH_BEHIND_M);
    const to = Math.min(n, segmentAt(track, previous.along_m + SEARCH_AHEAD_M) + 1);
    best = nearestInRange(track, fix, from, to, previous.along_m);
    if (best && Math.sqrt(best.d2) > OFF_ROUTE_RESEARCH_M) best = null;
  }
  if (!best) best = nearestInRange(track, fix, 0, n, null);
  if (!best) return null;

  const snapped = interpolate(track.coords[best.segment], track.coords[best.segment + 1], best.t);
  return finish(track, best.segment, snapped, Math.sqrt(best.d2), best.along_m);
}

/**
 * Nearest point on the route at or after `fromAlongM`: the re-join target for
 * a driver who has left the line (D3). Unlike `locateOnRoute` it never looks
 * at the part already driven, so a loop's start cannot capture someone who is
 * most of the way round.
 */
export function locateAhead(track: RouteTrack, fix: LngLat, fromAlongM: number): RouteProgress | null {
  const n = track.coords.length - 1;
  if (n <= 0) return null;
  const best = nearestInRange(track, fix, segmentAt(track, Math.max(0, fromAlongM)), n, null);
  if (!best) return null;
  const snapped = interpolate(track.coords[best.segment], track.coords[best.segment + 1], best.t);
  return finish(track, best.segment, snapped, Math.sqrt(best.d2), Math.max(best.along_m, fromAlongM));
}

function finish(track: RouteTrack, segment: number, snapped: LngLat, offRouteM: number, alongM: number): RouteProgress {
  const fraction = track.length_m > 0 ? Math.min(1, Math.max(0, alongM / track.length_m)) : 1;
  // Mapbox's distance can differ slightly from the haversine line length;
  // scale the remainder so the countdown ends at zero with the route.
  const remaining_m = Math.max(0, (1 - fraction) * track.distance_m);
  const remaining_s = Math.max(0, (1 - fraction) * track.duration_s);
  return { segment, snapped, off_route_m: offRouteM, along_m: alongM, remaining_m, remaining_s, fraction };
}

/** The point `alongM` metres from the start of the line (clamped to the ends). */
export function pointAlong(track: RouteTrack, alongM: number): LngLat {
  const n = track.coords.length - 1;
  if (n <= 0) return track.coords[0];
  if (alongM <= 0) return track.coords[0];
  if (alongM >= track.length_m) return track.coords[n];
  const i = segmentAt(track, alongM);
  const segLen = track.cumulative_m[i + 1] - track.cumulative_m[i];
  const t = segLen > 0 ? (alongM - track.cumulative_m[i]) / segLen : 0;
  return interpolate(track.coords[i], track.coords[i + 1], t);
}

/** Direction of travel of the route at `alongM`, degrees clockwise from north. */
export function bearingAlong(track: RouteTrack, alongM: number): number {
  const n = track.coords.length - 1;
  if (n <= 0) return 0;
  const i = segmentAt(track, Math.min(alongM, track.length_m - 1));
  return bearingDeg(track.coords[i], track.coords[i + 1]);
}

/** GPS headings are only trustworthy when moving; below this speed they wander. */
export const MIN_HEADING_SPEED_MPS = 1.5;
/** Two fixes closer than this give a noisy bearing; keep the previous one. */
export const MIN_BEARING_MOVE_M = 5;

/**
 * The camera bearing for heading-up navigation: the device heading when it is
 * moving, else the bearing between the last two fixes, else the previous value.
 */
export function pickHeading(
  current: { position: LngLat; heading: number | null; speed_mps: number | null },
  previousPosition: LngLat | null,
  previousHeading: number,
): number {
  if (current.heading !== null && Number.isFinite(current.heading) && (current.speed_mps ?? 0) >= MIN_HEADING_SPEED_MPS) {
    return current.heading;
  }
  if (previousPosition && haversineM(previousPosition, current.position) >= MIN_BEARING_MOVE_M) {
    return bearingDeg(previousPosition, current.position);
  }
  return previousHeading;
}
