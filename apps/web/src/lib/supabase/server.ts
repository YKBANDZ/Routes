/**
 * Supabase on the server (E2): who is making this request?
 *
 * Two transports, one answer:
 *   - the web app sends the session cookies (@supabase/ssr), refreshed here
 *     when the access token has expired;
 *   - the mobile app will send `Authorization: Bearer <access token>`.
 * Either way the JWT is verified (`getClaims`: locally against the project's
 * JWKS, or via the Auth server for symmetric keys) before anything trusts it.
 */
import "server-only";

import { createServerClient } from "@supabase/ssr";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { cookies } from "next/headers";

import { identityHints, type IdentityHints } from "@/lib/auth/handle";
import { getEnv } from "@/lib/env";

/** The verified identity behind a request. `id` is the Supabase auth user id (= `users.id`). */
export interface AuthUser extends IdentityHints {
  id: string;
}

function config(): { url: string; key: string } | null {
  const env = getEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.NEXT_PUBLIC_SUPABASE_ANON_KEY) return null;
  return { url: env.NEXT_PUBLIC_SUPABASE_URL, key: env.NEXT_PUBLIC_SUPABASE_ANON_KEY };
}

export function isAuthConfigured(): boolean {
  return config() !== null;
}

/** A cookie-backed client for route handlers (writes refreshed tokens back when it can). */
export async function createSupabaseServer(): Promise<SupabaseClient | null> {
  const cfg = config();
  if (!cfg) return null;
  const store = await cookies();
  return createServerClient(cfg.url, cfg.key, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (toSet) => {
        try {
          for (const { name, value, options } of toSet) store.set(name, value, options);
        } catch {
          // Server components cannot set cookies; the browser client refreshes on its own.
        }
      },
    },
  });
}

/** An admin client (service key). Server only; used for account deletion and tests. */
export function createSupabaseAdmin(): SupabaseClient | null {
  const env = getEnv();
  if (!env.NEXT_PUBLIC_SUPABASE_URL || !env.SUPABASE_SECRET_KEY) return null;
  return createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SECRET_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

type Claims = { sub?: string; email?: string; user_metadata?: Record<string, unknown> } | null | undefined;

function userFromClaims(claims: Claims): AuthUser | null {
  if (!claims?.sub) return null;
  return { id: claims.sub, ...identityHints(claims.email, claims.user_metadata) };
}

/**
 * The signed-in user for a request, or null for anonymous (or unconfigured
 * auth). Never throws: an invalid or expired token is just "anonymous".
 */
export async function getAuthUser(request: Request): Promise<AuthUser | null> {
  const cfg = config();
  if (!cfg) return null;
  try {
    const authorization = request.headers.get("authorization");
    const bearer = authorization?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    if (bearer) {
      const client = createClient(cfg.url, cfg.key, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
      });
      const { data, error } = await client.auth.getClaims(bearer);
      if (error) return null;
      return userFromClaims(data?.claims as Claims);
    }
    const supabase = await createSupabaseServer();
    if (!supabase) return null;
    const { data, error } = await supabase.auth.getClaims();
    if (error) return null;
    return userFromClaims(data?.claims as Claims);
  } catch (error) {
    console.warn("[auth] could not verify the session:", error instanceof Error ? error.message : String(error));
    return null;
  }
}
