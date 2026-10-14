/**
 * POST /api/routes/save
 *
 * Body:    SaveRouteRequest  (the chosen candidate, its query, prompt and model)
 * Returns: SaveRouteResponse { ok, id }
 *
 * E1: "Start drive" saves the route as an unlisted `routes` row so the drive
 * page has a shareable id. E2: the signed-in user becomes its author; an
 * anonymous save still works and has no author.
 */
import { NextResponse } from "next/server";

import { SaveRouteRequestSchema, type SaveRouteErrorCode, type SaveRouteResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { saveAiRoute } from "@/lib/db/savedRoutes";

export const STATUS_BY_CODE: Record<SaveRouteErrorCode, number> = {
  invalid_request: 400,
  db_unconfigured: 503,
  db_error: 502,
  not_found: 404,
  unauthenticated: 401,
  forbidden: 403,
};

export async function POST(request: Request): Promise<NextResponse<SaveRouteResponse>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } }, { status: 400 });
  }
  const parsed = SaveRouteRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: `Invalid request${issue ? ` at ${issue.path.join(".") || "body"}: ${issue.message}` : "."}` } },
      { status: 400 },
    );
  }
  const user = await currentUser(request);
  const result = await saveAiRoute(parsed.data, user?.id ?? null);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, id: result.id }, { status: 201 });
}
