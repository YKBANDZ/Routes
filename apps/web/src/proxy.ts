/**
 * Request proxy (Next 16's middleware) for sign-in (E2).
 *
 * 1. A magic link or OAuth return lands with `?code=` on whatever URL Supabase
 *    was allowed to redirect to (the site URL when `/auth/callback` is not in
 *    its allow-list). Send it to the callback, keeping the path as `next`.
 * 2. Refresh the session cookies on page loads so a tab that was closed for a
 *    while comes back signed in. API routes verify the session themselves and
 *    are excluded, as are static assets.
 */
import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";

import { supabaseProjectUrl } from "@/lib/supabase/url";

export async function proxy(request: NextRequest): Promise<NextResponse> {
  const { nextUrl } = request;
  const code = nextUrl.searchParams.get("code");
  const authError = nextUrl.searchParams.get("error_description") ?? (nextUrl.searchParams.has("error_code") ? nextUrl.searchParams.get("error") : null);
  if ((code || authError) && !nextUrl.pathname.startsWith("/auth/") && nextUrl.pathname !== "/sign-in") {
    const target = nextUrl.clone();
    target.search = "";
    if (code) {
      target.pathname = "/auth/callback";
      target.searchParams.set("code", code);
      target.searchParams.set("next", nextUrl.pathname);
    } else {
      // A provider refused (e.g. not enabled yet) and Supabase fell back to the site URL.
      target.pathname = "/sign-in";
      target.searchParams.set("error", authError ?? "Sign-in failed.");
      target.searchParams.set("next", nextUrl.pathname);
    }
    return NextResponse.redirect(target);
  }

  let response = NextResponse.next({ request });
  const url = supabaseProjectUrl(process.env.NEXT_PUBLIC_SUPABASE_URL);
  const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!url || !key || request.cookies.getAll().length === 0) return response;

  const supabase = createServerClient(url, key, {
    cookies: {
      getAll: () => request.cookies.getAll(),
      setAll: (toSet) => {
        for (const { name, value } of toSet) request.cookies.set(name, value);
        response = NextResponse.next({ request });
        for (const { name, value, options } of toSet) response.cookies.set(name, value, options);
      },
    },
  });
  try {
    // Reads the session and refreshes it when the access token has expired; the
    // refreshed cookies go out with the response through setAll above.
    await supabase.auth.getClaims();
  } catch {
    // An unreachable Auth server must not break page loads.
  }
  return response;
}

export const config = {
  matcher: ["/((?!api/|_next/static|_next/image|favicon\\.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico|txt|xml|json)$).*)"],
};
