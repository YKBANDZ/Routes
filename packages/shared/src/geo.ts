/**
 * Geospatial primitives shared by web, API and mobile.
 *
 * Everything is GeoJSON (RFC 7946) in [longitude, latitude] order, which is
 * what Mapbox, PostGIS (ST_AsGeoJSON) and GPS libraries all produce. Keep
 * these plain data types; no map SDK imports here.
 */

/** [lng, lat] — note the order. */
export type LngLat = [number, number];

/** [west, south, east, north] */
export type BBox = [number, number, number, number];

export interface LineStringGeometry {
  type: "LineString";
  coordinates: LngLat[];
}

export interface PointGeometry {
  type: "Point";
  coordinates: LngLat;
}

export interface RouteFeatureProperties {
  /** Stable ID for map layers and DB rows. */
  id: string;
  title: string;
  distance_m: number;
  duration_s: number;
}

export interface RouteFeature {
  type: "Feature";
  geometry: LineStringGeometry;
  properties: RouteFeatureProperties;
}

/** Launch-region fallback when geolocation is unavailable: central UK. */
export const UK_CENTER: LngLat = [-1.5, 52.8];
export const UK_DEFAULT_ZOOM = 5.5;

/** Bounding box of a coordinate list, or null when empty. */
export function bboxOf(coords: readonly LngLat[]): BBox | null {
  if (coords.length === 0) return null;
  let west = Infinity;
  let south = Infinity;
  let east = -Infinity;
  let north = -Infinity;
  for (const [lng, lat] of coords) {
    if (lng < west) west = lng;
    if (lng > east) east = lng;
    if (lat < south) south = lat;
    if (lat > north) north = lat;
  }
  return [west, south, east, north];
}

const EARTH_RADIUS_M = 6_371_008.8;

/** Great-circle distance in metres between two points (haversine). */
export function haversineM(a: LngLat, b: LngLat): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const lat1 = toRad(a[1]);
  const lat2 = toRad(b[1]);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.sqrt(h));
}

/** Total length of a LineString in metres. */
export function lineLengthM(coords: readonly LngLat[]): number {
  let total = 0;
  for (let i = 1; i < coords.length; i += 1) total += haversineM(coords[i - 1], coords[i]);
  return total;
}

/** Initial bearing from a to b, degrees clockwise from north (0..360). */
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
