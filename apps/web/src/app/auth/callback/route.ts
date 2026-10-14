/**
 * GET /auth/callback (E2): where Supabase sends the browser after a magic
 * link or an OAuth sign-in.
 *
 *   ?code=…                    PKCE code (magic link, Google, Apple) → session
 *   ?token_hash=…&type=…       email template with {{ .TokenHash }}, or an
 *                              admin-generated link → session
 *   &next=/path                where to go afterwards (same-origin paths only)
 *
 * The session is written to cookies by @supabase/ssr; the `users` row is
 * created on the next API call (lib/auth/user.ts). Failures land on
 * /sign-in with a short reason.
 */
import { NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";

import { safeNext } from "@/lib/auth/redirect";
import { createSupabaseServer } from "@/lib/supabase/server";

const OTP_TYPES: ReadonlySet<string> = new Set<EmailOtpType>(["magiclink", "email", "signup", "recovery", "invite", "email_change"]);

export async function GET(request: Request): Promise<NextResponse> {
  const url = new URL(request.url);
  const next = safeNext(url.searchParams.get("next"));
  const code = url.searchParams.get("code");
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  const failed = (reason: string) => NextResponse.redirect(new URL(`/sign-in?error=${encodeURIComponent(reason)}&next=${encodeURIComponent(next)}`, url.origin));

  const supabase = await createSupabaseServer();
  if (!supabase) return failed("Sign-in is not configured on this server.");

  if (code) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (error) return failed(error.message);
    return NextResponse.redirect(new URL(next, url.origin));
  }
  if (tokenHash && type && OTP_TYPES.has(type)) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: type as EmailOtpType });
    if (error) return failed(error.message);
    return NextResponse.redirect(new URL(next, url.origin));
  }
  const described = url.searchParams.get("error_description") ?? url.searchParams.get("error");
  return failed(described ?? "The sign-in link is missing its code. Request a new one.");
}
