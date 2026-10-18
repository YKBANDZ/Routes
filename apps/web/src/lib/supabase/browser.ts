/**
 * Supabase client for the browser (E2): sign-in, sign-out and session
 * changes. The session lives in cookies (via @supabase/ssr) so the API route
 * handlers see the same session. Null when Supabase is not configured, in
 * which case the app runs anonymously as before.
 */
import { createBrowserClient } from "@supabase/ssr";
import type { SupabaseClient } from "@supabase/supabase-js";

import { supabaseProjectUrl } from "./url";

let client: SupabaseClient | null | undefined;

export type OAuthProvider = "google" | "apple";

/**
 * Which OAuth providers the Supabase project has switched on, from its public
 * settings endpoint. A provider that is off answers the authorize call with a
 * bare JSON error page, so the sign-in screen only offers the enabled ones.
 * Null when the settings cannot be read (the buttons are then shown anyway).
 */
export async function enabledOAuthProviders(): Promise<OAuthProvider[] | null> {
  const url = supabaseProjectUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key) return null;
  try {
    const response = await fetch(`${url}/auth/v1/settings`, { headers: { apikey: key } });
    if (!response.ok) return null;
    const settings = (await response.json()) as { external?: Record<string, boolean> };
    const external = settings.external ?? {};
    return (["google", "apple"] as const).filter((p) => external[p] === true);
  } catch {
    return null;
  }
}

export function getSupabaseBrowser(): SupabaseClient | null {
  if (client !== undefined) return client;
  const url = supabaseProjectUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  client = url && key ? createBrowserClient(url, key) : null;
  return client;
}
