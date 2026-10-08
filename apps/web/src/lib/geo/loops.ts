/**
 * Loop generation: turning "an hour of driving from here" into via-points
 * that make the Directions API return a circuit instead of an out-and-back.
 *
 * Approach (B4): for a chosen heading, place three via-points on an arc at
 * bearing h-40°, h and h+40°, at radii r, 1.3r and r. Routing
 * origin → p1 → p2 → p3 → origin yields a rounded triangle whose road length
 * is roughly 4.6r (3.7r straight-line × ~1.25 road factor). The caller picks
 * r from the target distance and corrects once if the result is far off.
 *
 * Pure functions, no I/O, so the scorer and tests can use them freely.
 */
import { type LngLat } from "@routes/shared";

/** Empirical: road distance ≈ ROAD_FACTOR × straight-line distance on UK B-roads. */
export const ROAD_FACTOR = 1.25;
/** Loop road length ≈ this × radius (see module comment). */
const LOOP_LENGTH_PER_RADIUS = 3.68 * ROAD_FACTOR;
/** Default driving speed on the kind of roads enthusiasts ask for. */
export const ASSUMED_SPEED_KMH = 55;

/** Target distance in km from a DriveQuery's duration/distance fields. */
export function targetDistanceKm(input: {
  target_km: number | null;
  min_km: number | null;
  max_km: number | null;
  target_minutes: number | null;
  min_minutes: number | null;
  max_minutes: number | null;
}): { target: number; min: number; max: number } {
  const fromMinutes = (m: number) => (m / 60) * ASSUMED_SPEED_KMH;

  const target = input.target_km ?? (input.target_minutes !== null ? fromMinutes(input.target_minutes) : null);
  const min = input.min_km ?? (input.min_minutes !== null ? fromMinutes(input.min_minutes) : null);
  const max = input.max_km ?? (input.max_minutes !== null ? fromMinutes(input.max_minutes) : null);

  // Fall back to a one-hour drive when nothing numeric was given.
  const t = target ?? (min !== null && max !== null ? (min + max) / 2 : (min ?? max ?? fromMinutes(60)));
  return { target: t, min: min ?? t * 0.75, max: max ?? t * 1.3 };
}

/** Loop radius (km) that should produce a loop of `distanceKm` road length. */
export function radiusForLoopKm(distanceKm: number): number {
  return distanceKm / LOOP_LENGTH_PER_RADIUS;
}

const EARTH_RADIUS_KM = 6371.0088;

/** Destination point given start, bearing (degrees) and distance (km). */
export function destinationPoint(from: LngLat, bearingDeg: number, distanceKm: number): LngLat {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const toDeg = (r: number) => (r * 180) / Math.PI;
  const lat1 = toRad(from[1]);
  const lng1 = toRad(from[0]);
  const brg = toRad(bearingDeg);
  const ang = distanceKm / EARTH_RADIUS_KM;

  const lat2 = Math.asin(Math.sin(lat1) * Math.cos(ang) + Math.cos(lat1) * Math.sin(ang) * Math.cos(brg));
  const lng2 =
    lng1 + Math.atan2(Math.sin(brg) * Math.sin(ang) * Math.cos(lat1), Math.cos(ang) - Math.sin(lat1) * Math.sin(lat2));
  return [((toDeg(lng2) + 540) % 360) - 180, toDeg(lat2)];
}

/** Via-points for one loop candidate. Route origin → ...points → origin. */
export function loopViaPoints(origin: LngLat, headingDeg: number, radiusKm: number): LngLat[] {
  return [
    destinationPoint(origin, headingDeg - 40, radiusKm),
    destinationPoint(origin, headingDeg, radiusKm * 1.3),
    destinationPoint(origin, headingDeg + 40, radiusKm),
  ];
}

/**
 * Headings to try, spread around the compass and shuffled deterministically
 * by origin so repeated requests from one place explore different directions
 * without being random on every click.
 */
export function candidateHeadings(origin: LngLat, count: number): number[] {
  const base = [0, 45, 90, 135, 180, 225, 270, 315];
  const seed = Math.abs(Math.round((origin[0] * 1000 + origin[1] * 1000) * 7919)) % base.length;
  const rotated = [...base.slice(seed), ...base.slice(0, seed)];
  return rotated.slice(0, Math.min(count, rotated.length));
}

/** Out-and-back alternative when loops fail (e.g. coastal origins): one far point. */
export function outAndBackPoint(origin: LngLat, headingDeg: number, distanceKm: number): LngLat {
  return destinationPoint(origin, headingDeg, distanceKm / (2 * ROAD_FACTOR));
}
