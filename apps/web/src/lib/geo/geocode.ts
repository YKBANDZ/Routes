/**
 * Forward geocoding via Mapbox Geocoding v6, biased to the launch region.
 *
 * Used for DriveQuery.start/end place_query and must_include entries. Results
 * are cached in memory for an hour; the same place names recur constantly
 * ("Peak District", "Brighton").
 */
import "server-only";

import { DEFAULT_REGION, type BBox, type LngLat } from "@routes/shared";

import { TtlCache, mapboxGet } from "./mapbox";

export interface GeocodeResult {
  /** Short name, e.g. "Brighton Marina Village". */
  name: string;
  /** Full address line for display. */
  full_address: string;
  center: LngLat;
  bbox: BBox | null;
  /** Mapbox feature type: place, locality, address, poi, region, ... */
  feature_type: string;
}

interface GeocodeV6Response {
  features: Array<{
    geometry: { coordinates: [number, number] };
    properties: {
      name: string;
      full_address?: string;
      place_formatted?: string;
      feature_type: string;
      bbox?: [number, number, number, number];
    };
  }>;
}

const cache = new TtlCache<GeocodeResult | null>(60 * 60 * 1000);

export interface GeocodeOptions {
  /** ISO 3166-1 alpha-2; defaults to the launch region (GB). */
  country?: string;
  /** Bias results toward this point (the driver's location). */
  proximity?: LngLat | null;
}

/**
 * Geocode a free-text place. Returns null when nothing matches; throws
 * MapboxError on transport or auth problems.
 */
export async function geocodePlace(query: string, options: GeocodeOptions = {}): Promise<GeocodeResult | null> {
  const q = query.trim();
  if (q.length === 0) return null;
  const country = (options.country ?? DEFAULT_REGION).toLowerCase();
  const proximity = options.proximity ? options.proximity.map((n) => n.toFixed(3)).join(",") : "";
  const key = `${country}|${proximity}|${q.toLowerCase()}`;

  const cached = cache.get(key);
  if (cached !== undefined) return cached;

  const url = new URL("https://api.mapbox.com/search/geocode/v6/forward");
  url.searchParams.set("q", q);
  url.searchParams.set("country", country);
  url.searchParams.set("limit", "1");
  url.searchParams.set("language", "en");
  if (proximity) url.searchParams.set("proximity", proximity);

  const data = await mapboxGet<GeocodeV6Response>(url);
  const feature = data.features[0];
  const result: GeocodeResult | null = feature
    ? {
        name: feature.properties.name,
        full_address: feature.properties.full_address ?? feature.properties.place_formatted ?? feature.properties.name,
        center: feature.geometry.coordinates,
        bbox: feature.properties.bbox ?? null,
        feature_type: feature.properties.feature_type,
      }
    : null;

  cache.set(key, result);
  return result;
}
