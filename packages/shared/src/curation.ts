/**
 * Curation contracts: what the scorer measures about a route and how it
 * judges it against a DriveQuery. Platform-neutral so the mobile app and the
 * `routes` table can carry the same numbers.
 *
 * The scorer itself (pure functions) lives in apps/web/src/lib/curation.
 */

/**
 * Coarse road classes, collapsed from Mapbox Streets v8 (`_link` ramps fold
 * into their parent). UK reading: motorway = M, trunk = major A, primary = A,
 * secondary = B, tertiary = C / unclassified lanes, street = urban streets.
 */
export const ROAD_CLASSES = [
  "motorway",
  "trunk",
  "primary",
  "secondary",
  "tertiary",
  "street",
  "service",
  "track",
  "ferry",
  "unknown",
] as const;
export type RoadClass = (typeof ROAD_CLASSES)[number];

/**
 * Per-segment data aligned with a route's geometry: entry i describes the
 * segment from coordinate i to i+1, so every array has `coordinates.length - 1`
 * entries.
 */
export interface RouteSegments {
  distance_m: number[];
  duration_s: number[];
  /** Expected driving speed from the routing engine. */
  speed_kmh: number[];
  /** Posted limit, or null when the map has none. */
  maxspeed_kmh: (number | null)[];
  road_class: RoadClass[];
}

/** Expected-speed bands as shares of distance (sum to 1). */
export interface SpeedBands {
  /** < 25 km/h: queues and city-centre crawl. */
  crawl: number;
  /** 25–50 km/h: towns and villages. */
  town: number;
  /** 50–95 km/h: open single-carriageway roads, the enthusiast's sweet spot. */
  flowing: number;
  /** ≥ 95 km/h: motorways and dual carriageways. */
  fast: number;
}

export interface ElevationStats {
  gain_m: number;
  loss_m: number;
  range_m: number;
}

/** Everything the scorer measures about a route, independent of the request. */
export interface RouteMetrics {
  /**
   * True when per-segment annotations (speed, limit, road class) were available.
   * False for stored community routes: curviness and length are real, but
   * built-up share, speed bands and road mix are unknown and scored neutrally.
   */
  annotated: boolean;
  distance_km: number;
  duration_min: number;
  avg_speed_kmh: number;
  /** Sum of absolute heading changes per km of road. Motorway ≈ 50, twisty B-road ≈ 800+. */
  bearing_change_deg_per_km: number;
  /** Mean (path length / chord) over ~1 km windows. 1 = dead straight. */
  sinuosity: number;
  /** 0..1 normalised curviness from the two measures above. */
  curviness: number;
  /** Share of distance per road class. */
  road_class_share: Record<RoadClass, number>;
  /** Share of distance on built-up-area roads (20/30 mph limits or city streets). */
  urban_share: number;
  /** Road km from the start before the route is clear of built-up areas for good. */
  urban_escape_km: number;
  /** Minutes spent on that escape stretch. */
  urban_escape_min: number;
  /** Road km from the end spent inside built-up areas on the way back. */
  urban_return_km: number;
  /** Minutes spent on that return stretch. */
  urban_return_min: number;
  /** Minutes spent on built-up-area roads anywhere on the route. */
  urban_min: number;
  speed_bands: SpeedBands;
  /** Distance-weighted mean of expected speed / posted limit where a limit is known. Null when none. */
  speed_to_limit_ratio: number | null;
  /** Null until an elevation source is wired in (C3+). */
  elevation: ElevationStats | null;
  /** 0..1 scenery proxy: rural share, minor roads, curves, elevation when known. */
  scenery: number;
}

export const SCORE_COMPONENTS = ["fit", "curviness", "roads", "urban", "flow", "scenery"] as const;
export type ScoreComponent = (typeof SCORE_COMPONENTS)[number];

export interface ScoreTerm {
  /** 0..1, higher is better. */
  score: number;
  /** Relative importance for this request; 0 means ignored. */
  weight: number;
}

/** The scorer's verdict on one candidate for one DriveQuery. */
export interface RouteScore {
  /** 0..1 weighted mean of the components. */
  total: number;
  components: Record<ScoreComponent, ScoreTerm>;
  metrics: RouteMetrics;
}
