/**
 * Supabase on the phone (Phase 3, sign-in): the same project the web app
 * uses, with the session kept in AsyncStorage so it survives relaunches.
 *
 * The access token is sent to the Routes API as `Authorization: Bearer`
 * (lib/api.ts); the API verifies it and upserts the `users` row, exactly as
 * it does for the web app's cookie. Null when the project is not configured,
 * in which case the app runs anonymously.
 */
import "react-native-url-polyfill/auto";

import AsyncStorage from "@react-native-async-storage/async-storage";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { AppState } from "react-native";

import { SUPABASE_ANON_KEY, SUPABASE_URL } from "./config";

let client: SupabaseClient | null | undefined;

export function getSupabase(): SupabaseClient | null {
  if (client !== undefined) return client;
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    client = null;
    return client;
  }
  client = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    auth: {
      storage: AsyncStorage,
      autoRefreshToken: true,
      persistSession: true,
      // Links are handled by the auth/callback screen, never by the client itself.
      detectSessionInUrl: false,
      flowType: "pkce",
    },
  });
  // Refresh the token only while the app is in front; a backgrounded app wakes up with a fresh one.
  AppState.addEventListener("change", (state) => {
    if (!client) return;
    if (state === "active") client.auth.startAutoRefresh();
    else client.auth.stopAutoRefresh();
  });
  return client;
}

export type OAuthProvider = "google" | "apple";

/**
 * Which OAuth providers the project has switched on, from its public
 * settings endpoint (same as the web sign-in page). Null when unknown.
 */
export async function enabledOAuthProviders(): Promise<OAuthProvider[] | null> {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return null;
  try {
    const response = await fetch(`${SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: SUPABASE_ANON_KEY } });
    if (!response.ok) return null;
    const settings = (await response.json()) as { external?: Record<string, boolean> };
    const external = settings.external ?? {};
    return (["google", "apple"] as const).filter((p) => external[p] === true);
  } catch {
    return null;
  }
}
