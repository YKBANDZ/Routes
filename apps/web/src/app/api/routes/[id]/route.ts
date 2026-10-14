/**
 * GET /api/routes/[id]
 *
 * Returns: GetRouteResponse with the saved route rebuilt as a RouteCandidate
 * (geometry, steps, score, blurb) plus the query it came from.
 *
 * E1: the drive page loads a saved route by id when nothing is in the tab's
 * sessionStorage, which is what makes a drive link shareable.
 */
import { NextResponse } from "next/server";

import type { GetRouteResponse } from "@routes/shared";

import { getSavedRoute } from "@/lib/db/savedRoutes";
import { isRouteId } from "@/lib/routes/saved";

import { STATUS_BY_CODE } from "../save/route";

export async function GET(_request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse<GetRouteResponse>> {
  const { id } = await context.params;
  if (!isRouteId(id)) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "No such route." } }, { status: 404 });
  }
  const result = await getSavedRoute(id);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, route: result.route }, { headers: { "Cache-Control": "private, max-age=60" } });
}
