/**
 * The Supabase project URL as the client libraries expect it
 * (`https://<ref>.supabase.co`). The dashboard also shows per-service URLs
 * ending in `/rest/v1/` or `/auth/v1/`, which have been pasted into
 * `.env.local` before; accept those too.
 */
export function supabaseProjectUrl(raw: string | undefined): string | undefined {
  const trimmed = raw?.trim();
  if (!trimmed) return undefined;
  return trimmed.replace(/\/(rest|auth|storage|realtime|functions)\/v1\/?$/i, "").replace(/\/+$/, "");
}
