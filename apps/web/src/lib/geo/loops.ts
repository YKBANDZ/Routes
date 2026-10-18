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
 * Built-up origins (C1): the arc can be centred `offsetKm` along the heading
 * instead of on the origin, so the via-points sit beyond the town and the
 * loop spends its time in open country. The out-and-back corridor through
 * town adds about 2 × offset to the perimeter, and the via-points fan out
 * wider as the offset grows so the outbound and return legs diverge sooner.
 *
 * Pure functions, no I/O, so the scorer and tests can use them freely.
 */
import { type LngLat } from "@routes/shared";

/** Empirical: road distance ≈ ROAD_FACTOR × straight-line distance on UK B-roads. */
export const ROAD_FACTOR = 1.25;
/** Straight-line perimeter of the via-point triangle ≈ this × radius (see module comment). */
const PERIMETER_PER_RADIUS = 3.68;
/**
 * Average speed used to turn a time goal into a first-guess loop size.
 * Mapbox's driving profile reports typical speeds, and on UK A/B roads with
 * villages those come out near 40–45 km/h (44.6 km in 62 min for the
 * Ditchling fixture); the measured duration then corrects the size anyway.
 */
export const ASSUMED_SPEED_KMH = 45;
/** Smallest arc worth routing; below this Directions tends to double back. */
export const MIN_RADIUS_KM = 2;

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

/**
 * Loop radius (km) that should produce a loop of `distanceKm` road length
 * when the arc is centred `offsetKm` along the heading (0 = on the origin).
 */
export function radiusForLoopKm(distanceKm: number, offsetKm = 0): number {
  const perimeterKm = distanceKm / ROAD_FACTOR - 2 * offsetKm;
  return Math.max(MIN_RADIUS_KM, perimeterKm / PERIMETER_PER_RADIUS);
}

/** Inverse of radiusForLoopKm: expected road length of a loop. */
export function expectedLoopKm(radiusKm: number, offsetKm = 0): number {
  return (radiusKm * PERIMETER_PER_RADIUS + 2 * offsetKm) * ROAD_FACTOR;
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

/** Half-angle of the via-point fan: 40° on the origin, widening towards 70° as the arc moves out. */
export function fanHalfAngleDeg(radiusKm: number, offsetKm: number): number {
  if (offsetKm <= 0) return 40;
  return 40 + 30 * (offsetKm / (offsetKm + radiusKm));
}

/**
 * Via-points for one loop candidate. Route origin → ...points → origin.
 * With `offsetKm` > 0 the arc is centred that far along the heading.
 */
export function loopViaPoints(origin: LngLat, headingDeg: number, radiusKm: number, offsetKm = 0): LngLat[] {
  const centre = offsetKm > 0 ? destinationPoint(origin, headingDeg, offsetKm) : origin;
  const half = fanHalfAngleDeg(radiusKm, offsetKm);
  return [
    destinationPoint(centre, headingDeg - half, radiusKm),
    destinationPoint(centre, headingDeg, radiusKm * 1.3),
    destinationPoint(centre, headingDeg + half, radiusKm),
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

/**
 * Radius for a second attempt after measuring the first loop.
 *
 * The built-up portion (`fixed`, in the goal's unit: minutes or km) does not
 * shrink when the arc shrinks, so only the open-country remainder is scaled.
 * Scaling the whole loop by target/measured (the B4 behaviour) is what
 * collapsed city-centre loops onto city streets: a slow first attempt shrank
 * the arc into town, which made the next attempt slower still.
 */
export function correctedRadius(radiusKm: number, target: number, measured: number, fixed = 0): number {
  if (measured <= 0) return radiusKm;
  const variable = Math.max(measured - fixed, 0);
  const wanted = target - fixed;
  let scale: number;
  if (variable <= 0 || wanted <= 0.25 * target) {
    // Town eats most of the budget; shrinking the arc barely helps and drags it back into town.
    scale = Math.min(1, Math.max(0.6, target / measured));
  } else {
    scale = Math.min(2.5, Math.max(0.35, wanted / variable));
  }
  return Math.max(MIN_RADIUS_KM, radiusKm * scale);
}
