/**
 * Runtime configuration for the mobile app.
 *
 * The API is the Next.js app in apps/web. On a physical phone "localhost" is
 * the phone, so point EXPO_PUBLIC_API_URL at your Mac's LAN address while
 * developing (e.g. http://192.168.1.20:3000) or at the Vercel preview URL
 * when testing on the road. `EXPO_PUBLIC_*` variables are inlined at bundle
 * time by Expo; put them in apps/mobile/.env.local.
 */
import Constants from "expo-constants";

function inferDevApiUrl(): string {
  // In a dev build Expo knows the host that served the bundle; reuse its IP so
  // the API "just works" on the same Wi-Fi without any configuration.
  const hostUri = Constants.expoConfig?.hostUri;
  const host = hostUri?.split(":")[0];
  return host ? `http://${host}:3000` : "http://localhost:3000";
}

export const API_URL: string = (process.env.EXPO_PUBLIC_API_URL ?? inferDevApiUrl()).replace(/\/$/, "");

export const APP_VERSION: string = Constants.expoConfig?.version ?? "0.0.0";

/**
 * Supabase project URL and publishable key, the same values as the web app's
 * NEXT_PUBLIC_SUPABASE_*. A pasted `/rest/v1/` service URL is trimmed to the
 * project URL. Both empty = sign-in unavailable, the app stays anonymous.
 */
export const SUPABASE_URL: string = (process.env.EXPO_PUBLIC_SUPABASE_URL ?? "")
  .trim()
  .replace(/\/(rest|auth|storage|realtime|functions)\/v1\/?$/i, "")
  .replace(/\/+$/, "");
export const SUPABASE_ANON_KEY: string = (process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY ?? "").trim();

/** Mapbox public token (pk.…), the web app's NEXT_PUBLIC_MAPBOX_TOKEN. Empty = no map. */
export const MAPBOX_TOKEN: string = (process.env.EXPO_PUBLIC_MAPBOX_TOKEN ?? "").trim();
