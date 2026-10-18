/**
 * /api/routes/[id]
 *
 * GET     → GetRouteResponse: the saved route rebuilt as a RouteCandidate
 *           (geometry, steps, score, blurb) plus its query, and whether the
 *           caller is its author. Unlisted and public routes are open to
 *           anyone with the link; private ones only to their author.
 * PATCH   → UpdateRouteResponse: retitle / describe / change visibility
 *           (body: UpdateRouteRequest). Author only.
 * DELETE  → DeleteRouteResponse. Author only.
 *
 * E1 made drive links shareable; E2 adds ownership.
 */
import { NextResponse } from "next/server";

import { UpdateRouteRequestSchema, type DeleteRouteResponse, type GetRouteResponse, type UpdateRouteResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { deleteSavedRoute, getSavedRoute, updateSavedRoute } from "@/lib/db/savedRoutes";
import { isRouteId } from "@/lib/routes/saved";

import { STATUS_BY_CODE } from "../save/route";

type Params = { params: Promise<{ id: string }> };

export async function GET(request: Request, context: Params): Promise<NextResponse<GetRouteResponse>> {
  const { id } = await context.params;
  if (!isRouteId(id)) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "No such route." } }, { status: 404 });
  }
  const user = await currentUser(request);
  const result = await getSavedRoute(id, user?.id ?? null);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  const mine = user !== null && result.route.author_id === user.id;
  return NextResponse.json({ ok: true, route: result.route, mine }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function PATCH(request: Request, context: Params): Promise<NextResponse<UpdateRouteResponse>> {
  const { id } = await context.params;
  if (!isRouteId(id)) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "No such route." } }, { status: 404 });
  }
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ ok: false, error: { code: "unauthenticated", message: "Sign in to edit your routes." } }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } }, { status: 400 });
  }
  const parsed = UpdateRouteRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: `Invalid request${issue ? ` at ${issue.path.join(".") || "body"}: ${issue.message}` : "."}` } },
      { status: 400 },
    );
  }
  const result = await updateSavedRoute(id, user.id, parsed.data);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, route: result.value });
}

export async function DELETE(request: Request, context: Params): Promise<NextResponse<DeleteRouteResponse>> {
  const { id } = await context.params;
  if (!isRouteId(id)) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "No such route." } }, { status: 404 });
  }
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ ok: false, error: { code: "unauthenticated", message: "Sign in to delete your routes." } }, { status: 401 });
  const result = await deleteSavedRoute(id, user.id);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true });
}
