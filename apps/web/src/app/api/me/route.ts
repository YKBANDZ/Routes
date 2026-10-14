/**
 * /api/me (E2)
 *
 * GET   → MeResponse: the signed-in user's profile, or `user: null` when
 *         anonymous. Creates the `users` row on first sight.
 * PATCH → MeResponse after applying UpdateProfileRequest (display name, units).
 */
import { NextResponse } from "next/server";

import { UpdateProfileRequestSchema, type AuthErrorCode, type MeResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { updateProfile } from "@/lib/db/users";
import { isAuthConfigured } from "@/lib/supabase/server";

export const STATUS_BY_CODE: Record<AuthErrorCode | "invalid_request" | "not_found", number> = {
  invalid_request: 400,
  unauthenticated: 401,
  forbidden: 403,
  not_found: 404,
  db_error: 502,
  db_unconfigured: 503,
};

const NO_STORE = { "Cache-Control": "private, no-store" };

export async function GET(request: Request): Promise<NextResponse<MeResponse & { auth_configured?: boolean }>> {
  const user = await currentUser(request);
  return NextResponse.json({ ok: true, user, auth_configured: isAuthConfigured() }, { headers: NO_STORE });
}

export async function PATCH(request: Request): Promise<NextResponse<MeResponse | { ok: false; error: { code: "invalid_request"; message: string } }>> {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ ok: false, error: { code: "unauthenticated", message: "Sign in first." } }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } }, { status: 400 });
  }
  const parsed = UpdateProfileRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: `Invalid request${issue ? ` at ${issue.path.join(".") || "body"}: ${issue.message}` : "."}` } },
      { status: 400 },
    );
  }
  const result = await updateProfile(user.id, parsed.data);
  if (!result.ok) {
    const code = result.code === "not_found" ? "db_error" : result.code;
    return NextResponse.json({ ok: false, error: { code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  }
  return NextResponse.json({ ok: true, user: result.user }, { headers: NO_STORE });
}
