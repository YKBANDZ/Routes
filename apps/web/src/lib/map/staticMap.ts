/**
 * Static map images for route cards (E3): a Mapbox Static Images URL with the
 * route drawn as an encoded polyline. Pure, so it is unit-tested and usable
 * from server and client alike.
 *
 * The whole route travels in the URL (limit 8 KB), hence `thinLine` and the
 * ~30 m simplification already applied by the `public_route_feed` view.
 */
import type { LngLat } from "@routes/shared";

/** Google's encoded polyline algorithm (precision 5, as Mapbox expects for `path-...(...)`). */
export function encodePolyline(coords: readonly LngLat[], precision = 5): string {
  const factor = 10 ** precision;
  let out = "";
  let prevLat = 0;
  let prevLng = 0;
  for (const [lng, lat] of coords) {
    const latI = Math.round(lat * factor);
    const lngI = Math.round(lng * factor);
    out += encodeValue(latI - prevLat) + encodeValue(lngI - prevLng);
    prevLat = latI;
    prevLng = lngI;
  }
  return out;
}

function encodeValue(value: number): string {
  let v = value < 0 ? ~(value << 1) : value << 1;
  let out = "";
  while (v >= 0x20) {
    out += String.fromCharCode((0x20 | (v & 0x1f)) + 63);
    v >>= 5;
  }
  out += String.fromCharCode(v + 63);
  return out;
}

/** Keep at most `max` points, evenly spaced, always including the first and last. */
export function thinLine(coords: readonly LngLat[], max: number): LngLat[] {
  if (max < 2) throw new RangeError("thinLine needs room for at least two points");
  if (coords.length <= max) return [...coords];
  const last = coords.length - 1;
  const out: LngLat[] = [];
  for (let i = 0; i < max; i++) {
    const index = Math.round((i * last) / (max - 1));
    out.push(coords[index]);
  }
  return out;
}

export interface StaticMapOptions {
  coordinates: readonly LngLat[];
  token: string;
  /** CSS pixels; the image is requested at 2× for sharp lines. Max 1280 each. */
  width?: number;
  height?: number;
  /** Mapbox style id, e.g. "mapbox/dark-v11". */
  style?: string;
  /** Line colour, hex without "#". */
  color?: string;
  strokeWidth?: number;
  /** Pixels around the route when the camera is "auto"-fitted. */
  padding?: number;
  /** A small pin at the first coordinate. */
  startPin?: boolean;
}

/** Mapbox's documented limit on the whole request URL. */
const MAX_URL_LENGTH = 8192;

/**
 * The image URL, or null when the line has fewer than two points. Thins the
 * line until the URL fits, so a long, twisty route still renders (coarser).
 */
export function staticRouteMapUrl(options: StaticMapOptions): string | null {
  const { token, width = 640, height = 320, style = "mapbox/dark-v11", color = "f59e0b", strokeWidth = 4, padding = 28, startPin = true } = options;
  if (options.coordinates.length < 2) return null;
  let max = Math.max(2, options.coordinates.length);
  for (;;) {
    const line = thinLine(options.coordinates, max);
    const overlays = [`path-${strokeWidth}+${color}-0.95(${encodeURIComponent(encodePolyline(line))})`];
    if (startPin) {
      const [lng, lat] = line[0];
      overlays.push(`pin-s+${color}(${lng.toFixed(5)},${lat.toFixed(5)})`);
    }
    const url =
      `https://api.mapbox.com/styles/v1/${style}/static/${overlays.join(",")}/auto/${width}x${height}@2x` +
      `?padding=${padding}&attribution=false&logo=false&access_token=${encodeURIComponent(token)}`;
    if (url.length <= MAX_URL_LENGTH || max <= 2) return url;
    max = Math.max(2, Math.floor(max / 2));
  }
}
