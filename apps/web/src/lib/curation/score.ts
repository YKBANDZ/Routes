/**
 * Curation scorer (Phase 2, C1).
 *
 * Two pure stages:
 *   1. `measureRoute` turns a Directions route into request-independent
 *      RouteMetrics: curviness, road-class mix, built-up share, speed bands,
 *      scenery proxy.
 *   2. `scoreRoute` judges those metrics against a DriveQuery and returns a
 *      weighted 0..1 RouteScore with the per-component breakdown.
 *
 * No I/O, no `server-only`, no Mapbox types: everything here runs in unit
 * tests against recorded fixtures and could run on the phone.
 *
 * Calibration (real Mapbox routes, see __fixtures__):
 *   bearing change °/km   sinuosity   route
 *   ~ 50                  1.03        M23 motorway
 *   ~ 150                 1.10        mixed A/B rural loop
 *   ~ 300+                1.20+       Cat and Fiddle (A537)
 */
import {
  haversineM,
  type DriveQuery,
  type ElevationStats,
  type LngLat,
  type RoadArchetype,
  type RoadClass,
  type RouteMetrics,
  type RouteScore,
  type RouteSegments,
  type ScoreComponent,
  type ScoreTerm,
  type SpeedBands,
  ROAD_CLASSES,
} from "@routes/shared";

/** What the scorer needs from a route. `DirectionsRoute` satisfies this structurally. */
export interface ScorableRoute {
  geometry: { coordinates: LngLat[] };
  distance_m: number;
  duration_s: number;
  steps: ReadonlyArray<{ distance_m: number; road_class: RoadClass }>;
  segments: RouteSegments | null;
  /** Optional elevation (m) per coordinate, when a terrain source is available. */
  elevations_m?: readonly number[] | null;
}

/* -------------------------------------------------------------------------- */
/*  Geometry                                                                   */
/* -------------------------------------------------------------------------- */

/** Initial bearing in degrees (0..360) from a to b. */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const dLng = toRad(b[0] - a[0]);
  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

/** Smallest absolute difference between two bearings, 0..180. */
export function bearingDelta(a: number, b: number): number {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/** Signed turn from bearing a to b, -180..180 (positive = clockwise). */
export function signedBearingDelta(a: number, b: number): number {
  let d = (b - a) % 360;
  if (d > 180) d -= 360;
  if (d < -180) d += 360;
  return d;
}

/** Segments shorter than this are GPS/geometry noise and are merged into their neighbour. */
const MIN_SEGMENT_M = 8;
/**
 * A heading change above this between adjacent segments is a junction turn
 * (or a U-turn), not a bend. Real hairpins are drawn with several points, so
 * their per-segment deltas stay below it.
 */
const JUNCTION_DELTA_DEG = 75;
/**
 * Turning more than this within SPIN_WINDOW_M of road is a roundabout or a
 * U-turn at a via-point, not a bend; those turns are dropped. A hairpin on a
 * pass is lost too, but passes are scored by the bends between hairpins.
 */
const SPIN_DEG = 150;
const SPIN_WINDOW_M = 150;
/** Open-road fragments shorter than this (between junctions, in villages) are ignored. */
const MIN_RUN_M = 500;

/**
 * Split a line into maximal runs of coordinates whose segments are included.
 * `include[i]` describes the segment from coords[i] to coords[i + 1]. Without
 * a mask the whole line is one run.
 */
export function includedRuns(coords: readonly LngLat[], include?: readonly boolean[]): LngLat[][] {
  if (!include) return coords.length >= 2 ? [[...coords]] : [];
  const runs: LngLat[][] = [];
  let current: LngLat[] = [];
  for (let i = 0; i < coords.length - 1; i += 1) {
    if (include[i]) {
      if (current.length === 0) current.push(coords[i]);
      current.push(coords[i + 1]);
    } else if (current.length >= 2) {
      runs.push(current);
      current = [];
    }
  }
  if (current.length >= 2) runs.push(current);
  return runs;
}

/**
 * Sum of absolute heading changes along the line, per km of road. The
 * classic curviness measure: a straight road scores ~0, a sweeping S-bend
 * adds its full angle, a junction turn adds nothing (see JUNCTION_DELTA_DEG).
 * With `include`, only the masked segments are measured (open road only).
 */
export function bearingChangePerKm(coords: readonly LngLat[], include?: readonly boolean[]): number {
  let total = 0;
  let length = 0;

  for (const run of includedRuns(coords, include)) {
    // Pass 1: simplified vertices → signed turn at each, with its distance along the run.
    const turns: number[] = [];
    const at: number[] = [];
    let prevBearing: number | null = null;
    let anchor: LngLat = run[0];
    let runLength = 0;
    for (let i = 1; i < run.length; i += 1) {
      const p = run[i];
      const d = haversineM(anchor, p);
      if (d < MIN_SEGMENT_M && i < run.length - 1) continue;
      const b = bearingDeg(anchor, p);
      if (prevBearing !== null) {
        turns.push(signedBearingDelta(prevBearing, b));
        at.push(runLength);
      }
      prevBearing = b;
      runLength += d;
      anchor = p;
    }
    if (runLength < MIN_RUN_M && include) continue;
    length += runLength;

    // Pass 2: drop spins (roundabouts, U-turns) and junction-sized single turns.
    const dropped = new Array<boolean>(turns.length).fill(false);
    let j = 0;
    let windowSum = 0;
    for (let i = 0; i < turns.length; i += 1) {
      windowSum += turns[i];
      while (at[i] - at[j] > SPIN_WINDOW_M) {
        windowSum -= turns[j];
        j += 1;
      }
      if (Math.abs(windowSum) >= SPIN_DEG) for (let k = j; k <= i; k += 1) dropped[k] = true;
    }
    for (let i = 0; i < turns.length; i += 1) {
      const delta = Math.abs(turns[i]);
      if (!dropped[i] && delta <= JUNCTION_DELTA_DEG) total += delta;
    }
  }
  return length > 0 ? total / (length / 1000) : 0;
}

/**
 * Length-weighted median of (path length / straight-line chord) over
 * consecutive windows of about `windowM` metres. 1 means dead straight; UK
 * B-roads run 1.1–1.3. Windowing keeps the measure meaningful for loops,
 * whose overall chord is zero, and the median shrugs off the few windows
 * that contain a via-point U-turn. With `include`, only masked segments count.
 */
export function windowedSinuosity(coords: readonly LngLat[], windowM = 1000, include?: readonly boolean[]): number {
  const windows: Array<{ ratio: number; len: number }> = [];
  for (const run of includedRuns(coords, include)) {
    let start = 0;
    let acc = 0;
    const runWindows: Array<{ ratio: number; len: number }> = [];
    for (let i = 1; i < run.length; i += 1) {
      acc += haversineM(run[i - 1], run[i]);
      const last = i === run.length - 1;
      if (acc >= windowM || last) {
        const chord = haversineM(run[start], run[i]);
        // Very short tail windows are noise; fold them in at ratio 1.
        const ratio = acc < windowM / 4 ? 1 : Math.min(2, acc / Math.max(chord, 1));
        runWindows.push({ ratio, len: acc });
        start = i;
        acc = 0;
      }
    }
    const runLength = runWindows.reduce((sum, w) => sum + w.len, 0);
    if (runLength < MIN_RUN_M && include) continue;
    windows.push(...runWindows);
  }
  if (windows.length === 0) return 1;
  windows.sort((a, b) => a.ratio - b.ratio);
  const half = windows.reduce((sum, w) => sum + w.len, 0) / 2;
  let acc = 0;
  for (const w of windows) {
    acc += w.len;
    if (acc >= half) return w.ratio;
  }
  return windows[windows.length - 1].ratio;
}

/** Clamp to 0..1. */
const unit = (x: number) => Math.min(1, Math.max(0, x));

/**
 * 0..1 curviness. Bearing-change density does most of the work; sinuosity
 * confirms that the changes are sustained bends rather than wobble.
 */
export function curvinessIndex(bearingChangeDegPerKm: number, sinuosity: number): number {
  const fromBearing = unit((bearingChangeDegPerKm - 30) / 270);
  const fromSinuosity = unit((sinuosity - 1.02) / 0.25);
  return unit(0.7 * fromBearing + 0.3 * fromSinuosity);
}

/* -------------------------------------------------------------------------- */
/*  Built-up areas, speed, road mix                                            */
/* -------------------------------------------------------------------------- */

/** UK built-up-area limits are 20 or 30 mph (32 / 48 km/h). */
const URBAN_LIMIT_KMH = 50;
/** Expected speed below which an unposted road is treated as built-up. */
const URBAN_SPEED_KMH = 30;
/** A run of open road at least this long means the route has left the built-up area. */
const ESCAPE_RUN_M = 1500;

/** Is segment i of `s` in a built-up area? Posted limit first, then road class, then expected speed. */
export function isUrbanSegment(s: RouteSegments, i: number): boolean {
  const limit = s.maxspeed_kmh[i];
  if (limit !== null) return limit <= URBAN_LIMIT_KMH;
  const cls = s.road_class[i];
  if (cls === "street" || cls === "service") return true;
  if (cls === "motorway" || cls === "trunk") return false;
  return s.speed_kmh[i] < URBAN_SPEED_KMH;
}

/** Distance and time of a stretch of segments. */
export interface Stretch {
  distance_m: number;
  duration_s: number;
}

/**
 * Index of the first segment of the first open-road run at least
 * ESCAPE_RUN_M long, walking `distance_m` in the given order. Returns the
 * segment count when the route never gets out of town.
 */
function escapeIndex(distance_m: readonly number[], flags: readonly boolean[]): number {
  let runStart = 0;
  let run = 0;
  for (let i = 0; i < distance_m.length; i += 1) {
    if (flags[i]) {
      run = 0;
    } else {
      if (run === 0) runStart = i;
      run += distance_m[i];
      if (run >= ESCAPE_RUN_M) return runStart;
    }
  }
  return distance_m.length;
}

const defaultFlags = (s: RouteSegments) => s.distance_m.map((_, i) => isUrbanSegment(s, i));

/**
 * The stretch from the start until the route is clear of built-up areas for
 * at least ESCAPE_RUN_M. Zero when it starts in open country; the whole
 * route when it never gets out.
 */
export function urbanEscape(s: RouteSegments, flags: readonly boolean[] = defaultFlags(s)): Stretch {
  const end = escapeIndex(s.distance_m, flags);
  const out: Stretch = { distance_m: 0, duration_s: 0 };
  for (let i = 0; i < end; i += 1) {
    out.distance_m += s.distance_m[i];
    out.duration_s += s.duration_s[i];
  }
  return out;
}

/** Same as urbanEscape but walking back from the end: the drive back into town. */
export function urbanReturn(s: RouteSegments, flags: readonly boolean[] = defaultFlags(s)): Stretch {
  const n = s.distance_m.length;
  const reversedDistance = [...s.distance_m].reverse();
  const reversedFlags = [...flags].reverse();
  const count = escapeIndex(reversedDistance, reversedFlags);
  const out: Stretch = { distance_m: 0, duration_s: 0 };
  for (let i = n - count; i < n; i += 1) {
    out.distance_m += s.distance_m[i];
    out.duration_s += s.duration_s[i];
  }
  return out;
}

/** Road metres from the start until the route is clear of built-up areas. */
export function urbanEscapeM(s: RouteSegments, flags?: readonly boolean[]): number {
  return urbanEscape(s, flags).distance_m;
}

/** Road metres from the end spent inside built-up areas. */
export function urbanReturnM(s: RouteSegments, flags?: readonly boolean[]): number {
  return urbanReturn(s, flags).distance_m;
}

export function speedBands(s: RouteSegments): SpeedBands {
  const bands: SpeedBands = { crawl: 0, town: 0, flowing: 0, fast: 0 };
  let total = 0;
  for (let i = 0; i < s.distance_m.length; i += 1) {
    const d = s.distance_m[i];
    const v = s.speed_kmh[i];
    total += d;
    if (v < 25) bands.crawl += d;
    else if (v < 50) bands.town += d;
    else if (v < 95) bands.flowing += d;
    else bands.fast += d;
  }
  if (total === 0) return bands;
  return { crawl: bands.crawl / total, town: bands.town / total, flowing: bands.flowing / total, fast: bands.fast / total };
}

function emptyShares(): Record<RoadClass, number> {
  return Object.fromEntries(ROAD_CLASSES.map((c) => [c, 0])) as Record<RoadClass, number>;
}

/** Distance share per road class from segments, falling back to steps. */
export function roadClassShare(route: ScorableRoute): Record<RoadClass, number> {
  const shares = emptyShares();
  let total = 0;
  if (route.segments) {
    for (let i = 0; i < route.segments.distance_m.length; i += 1) {
      const d = route.segments.distance_m[i];
      shares[route.segments.road_class[i]] += d;
      total += d;
    }
  } else {
    for (const step of route.steps) {
      shares[step.road_class] += step.distance_m;
      total += step.distance_m;
    }
  }
  if (total === 0) return shares;
  for (const c of ROAD_CLASSES) shares[c] /= total;
  return shares;
}

export function elevationStats(elevations: readonly number[]): ElevationStats | null {
  if (elevations.length < 2) return null;
  let gain = 0;
  let loss = 0;
  let min = Infinity;
  let max = -Infinity;
  for (let i = 0; i < elevations.length; i += 1) {
    const e = elevations[i];
    if (e < min) min = e;
    if (e > max) max = e;
    if (i > 0) {
      const d = e - elevations[i - 1];
      if (d > 0) gain += d;
      else loss -= d;
    }
  }
  return { gain_m: gain, loss_m: loss, range_m: max - min };
}

/* -------------------------------------------------------------------------- */
/*  Stage 1: measure                                                           */
/* -------------------------------------------------------------------------- */

export function measureRoute(route: ScorableRoute): RouteMetrics {
  const coords = route.geometry.coordinates;
  const distance_km = route.distance_m / 1000;
  const duration_min = route.duration_s / 60;
  const avg_speed_kmh = route.duration_s > 0 ? (route.distance_m / route.duration_s) * 3.6 : 0;

  const road_class_share = roadClassShare(route);

  let urban_share = 0;
  let urban_escape_km = 0;
  let urban_escape_min = 0;
  let urban_return_km = 0;
  let urban_return_min = 0;
  let urban_min = 0;
  let bands: SpeedBands = { crawl: 0, town: 0, flowing: 0, fast: 0 };
  let speed_to_limit_ratio: number | null = null;
  /** Segments to measure bends on: open road only, unless there is hardly any. */
  let openMask: boolean[] | undefined;

  const s = route.segments;
  if (s && s.distance_m.length > 0) {
    const flags = s.distance_m.map((_, i) => isUrbanSegment(s, i));
    let urbanM = 0;
    let urbanS = 0;
    let totalM = 0;
    let ratioWeighted = 0;
    let ratioM = 0;
    for (let i = 0; i < s.distance_m.length; i += 1) {
      const d = s.distance_m[i];
      totalM += d;
      if (flags[i]) {
        urbanM += d;
        urbanS += s.duration_s[i];
      }
      const limit = s.maxspeed_kmh[i];
      if (limit !== null && limit > 0) {
        ratioWeighted += Math.min(1, s.speed_kmh[i] / limit) * d;
        ratioM += d;
      }
    }
    urban_share = totalM > 0 ? urbanM / totalM : 0;
    urban_min = urbanS / 60;
    const escape = urbanEscape(s, flags);
    const back = urbanReturn(s, flags);
    urban_escape_km = escape.distance_m / 1000;
    urban_escape_min = escape.duration_s / 60;
    urban_return_km = back.distance_m / 1000;
    urban_return_min = back.duration_s / 60;
    bands = speedBands(s);
    speed_to_limit_ratio = ratioM > 0 ? ratioWeighted / ratioM : null;
    // Bends through town are junctions, not driving; measure the open road.
    if (urban_share < 0.9 && flags.length === coords.length - 1) openMask = flags.map((urban) => !urban);
  } else {
    // No annotations: infer from average speed and road classes only.
    const streets = road_class_share.street + road_class_share.service;
    urban_share = unit(streets + (avg_speed_kmh < URBAN_SPEED_KMH ? 0.5 : 0));
    bands = avg_speed_kmh < 25 ? { crawl: 1, town: 0, flowing: 0, fast: 0 } : avg_speed_kmh < 50 ? { crawl: 0, town: 1, flowing: 0, fast: 0 } : avg_speed_kmh < 95 ? { crawl: 0, town: 0, flowing: 1, fast: 0 } : { crawl: 0, town: 0, flowing: 0, fast: 1 };
  }

  const bearing_change_deg_per_km = bearingChangePerKm(coords, openMask);
  const sinuosity = windowedSinuosity(coords, 1000, openMask);
  const curviness = curvinessIndex(bearing_change_deg_per_km, sinuosity);

  const elevation = route.elevations_m && route.elevations_m.length > 1 ? elevationStats(route.elevations_m) : null;

  // Scenery proxy: open country on minor roads with some bends. Elevation
  // relief joins in when a terrain source provides it.
  const minorShare = road_class_share.secondary + road_class_share.tertiary + road_class_share.track;
  let scenery = unit(0.5 * (1 - urban_share) + 0.3 * minorShare + 0.2 * curviness);
  if (elevation) {
    const relief = unit(elevation.range_m / 250);
    scenery = unit(0.6 * scenery + 0.4 * relief);
  }

  return {
    annotated: s !== null && s.distance_m.length > 0,
    distance_km,
    duration_min,
    avg_speed_kmh,
    bearing_change_deg_per_km,
    sinuosity,
    curviness,
    road_class_share,
    urban_share,
    urban_escape_km,
    urban_escape_min,
    urban_return_km,
    urban_return_min,
    urban_min,
    speed_bands: bands,
    speed_to_limit_ratio,
    elevation,
    scenery,
  };
}

/* -------------------------------------------------------------------------- */
/*  Stage 2: score against the request                                         */
/* -------------------------------------------------------------------------- */

type Affinity = Partial<Record<RoadClass, number>>;

/**
 * How well each road class serves each archetype, 0..1. Mapbox tags many
 * single-carriageway A-roads as `trunk` (the Cat and Fiddle included), so
 * trunk is only shunned by the lanes archetypes. Coastal, forest and
 * mountain have no map signal yet, so they lean on the same minor-road mix
 * and let the scenery term carry the rest.
 */
export const ARCHETYPE_AFFINITY: Record<RoadArchetype, Affinity> = {
  winding_country_lanes: { tertiary: 1, secondary: 0.85, primary: 0.4, trunk: 0.2, track: 0.4, street: 0.1 },
  scenic_coastal: { secondary: 0.9, tertiary: 0.8, primary: 0.7, trunk: 0.45 },
  high_speed_motorway: { motorway: 1, trunk: 0.8, primary: 0.3 },
  forest_canopy: { tertiary: 1, secondary: 0.8, primary: 0.4, trunk: 0.2, track: 0.5 },
  mountain_pass: { secondary: 1, primary: 0.8, tertiary: 0.8, trunk: 0.6 },
  b_road_mix: { secondary: 1, tertiary: 0.75, primary: 0.65, trunk: 0.35 },
  urban_streets: { street: 1, tertiary: 0.5, secondary: 0.4, primary: 0.3 },
};

/** What an enthusiast wants when they did not say: B-roads, lanes and open A-roads. */
const DEFAULT_AFFINITY: Affinity = { secondary: 1, tertiary: 0.9, primary: 0.7, trunk: 0.45, motorway: 0.05, street: 0.05 };

function affinityScore(shares: Record<RoadClass, number>, affinity: Affinity): number {
  let score = 0;
  for (const c of ROAD_CLASSES) score += shares[c] * (affinity[c] ?? 0);
  return unit(score);
}

/** True when the route carried no road-class information at all (community routes, bare geometry). */
export function roadMixUnknown(shares: Record<RoadClass, number>): boolean {
  return ROAD_CLASSES.every((c) => c === "unknown" || shares[c] === 0);
}

export function roadFit(query: DriveQuery, shares: Record<RoadClass, number>): number {
  if (roadMixUnknown(shares)) return 0.5; // nothing to judge: neutral rather than zero
  const prefs = query.road_archetypes.filter((p) => p.weight > 0);
  if (prefs.length === 0) return affinityScore(shares, DEFAULT_AFFINITY);
  let weighted = 0;
  let weights = 0;
  for (const p of prefs) {
    weighted += p.weight * affinityScore(shares, ARCHETYPE_AFFINITY[p.type]);
    weights += p.weight;
  }
  return weights > 0 ? weighted / weights : 0.5;
}

const CURVINESS_TARGET = { low: 0.15, medium: 0.5, high: 0.85 } as const;

export function curvinessFit(query: DriveQuery, curviness: number): number {
  const wantsTwisties = query.vibes.includes("aggressive_twisties");
  const level = wantsTwisties && query.curviness !== "low" ? "high" : query.curviness;
  if (level === "any") return 0.4 + 0.6 * curviness; // enthusiasts: more bends is mildly better
  return unit(1 - Math.abs(curviness - CURVINESS_TARGET[level]) / 0.6);
}

/**
 * Freedom from crawling. The driving profile's expected speeds reflect road
 * geometry, not live traffic (a twisty A-road "expects" 45 km/h), so only the
 * crawl band (< 25 km/h: queues, city-centre streets) is penalised. Real
 * congestion needs the driving-traffic profile (C3+).
 */
export function flowFit(bands: SpeedBands): number {
  return unit(1 - 2 * bands.crawl);
}

/** Component weights for this request. Fit always matters most. */
export function weightsFor(query: DriveQuery): Record<ScoreComponent, number> {
  const peaceful = query.vibes.includes("peaceful_low_traffic");
  return {
    fit: 2,
    curviness: (query.curviness === "any" ? 0.6 : 1.5) + (query.vibes.includes("aggressive_twisties") ? 0.5 : 0),
    roads: query.road_archetypes.length > 0 ? 1.5 : 0.8,
    urban: 1 + (query.avoid.includes("city_centres") ? 1.5 : 0) + (peaceful ? 0.5 : 0) + (query.traffic_tolerance === "low" ? 0.5 : 0),
    flow: (query.traffic_tolerance === "low" || query.avoid.includes("heavy_traffic") ? 1 : 0.5) + (peaceful ? 0.25 : 0),
    scenery: 1.5 * query.scenery_priority,
  };
}

/**
 * Score a measured route against the request. `fitScore` is the planner's
 * length/time fit (0..1), computed where the goal unit is known.
 */
export function scoreRoute(query: DriveQuery, metrics: RouteMetrics, fitScore: number): RouteScore {
  const wantsUrban = query.road_archetypes.some((p) => p.type === "urban_streets" && p.weight >= 0.5);
  const weights = weightsFor(query);
  // Without annotations the built-up share and speed bands are guesses from
  // average speed alone; score them neutrally so a stored route is judged on
  // its geometry and length, not on what we could not measure.
  const blind = !metrics.annotated;
  const scores: Record<ScoreComponent, number> = {
    fit: unit(fitScore),
    curviness: curvinessFit(query, metrics.curviness),
    roads: roadFit(query, metrics.road_class_share),
    urban: blind ? 0.5 : wantsUrban ? metrics.urban_share : 1 - metrics.urban_share,
    flow: blind ? 0.5 : flowFit(metrics.speed_bands),
    scenery: metrics.scenery,
  };

  const components = {} as Record<ScoreComponent, ScoreTerm>;
  let weighted = 0;
  let weightSum = 0;
  for (const key of Object.keys(scores) as ScoreComponent[]) {
    components[key] = { score: scores[key], weight: weights[key] };
    weighted += scores[key] * weights[key];
    weightSum += weights[key];
  }
  return { total: weightSum > 0 ? unit(weighted / weightSum) : 0, components, metrics };
}
