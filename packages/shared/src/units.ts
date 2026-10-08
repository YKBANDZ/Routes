/**
 * Units and regional defaults.
 *
 * Internally every distance is kilometres and every duration is minutes
 * (that is what DriveQuery stores and what Mapbox/PostGIS return). Units only
 * matter at the edges: what the driver types and what we show back.
 *
 * Launch region is the UK, where drivers think in miles, so miles are the
 * display default and km is a supported preference.
 */

export const DISTANCE_UNITS = ["mi", "km"] as const;
export type DistanceUnit = (typeof DISTANCE_UNITS)[number];

/** Display default until the user sets a preference (Phase 2, auth + profile). */
export const DEFAULT_UNITS: DistanceUnit = "mi";

/** ISO 3166-1 alpha-2 country used to bias geocoding and routing defaults. */
export const DEFAULT_REGION = "GB";

export const KM_PER_MILE = 1.609344;

export function kmToMiles(km: number): number {
  return km / KM_PER_MILE;
}

export function milesToKm(miles: number): number {
  return miles * KM_PER_MILE;
}

/**
 * Format a kilometre value for display in the driver's units.
 *   formatDistance(80.5, "mi") → "50 mi"
 *   formatDistance(80.5, "km") → "81 km"
 */
export function formatDistance(km: number, units: DistanceUnit = DEFAULT_UNITS): string {
  const value = units === "mi" ? kmToMiles(km) : km;
  const rounded = value < 10 ? Math.round(value * 10) / 10 : Math.round(value);
  return `${rounded} ${units}`;
}

/** "1 h 30 min", "45 min" */
export function formatMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes} min`;
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m === 0 ? `${h} h` : `${h} h ${m} min`;
}
