/**
 * POST /api/routes/plan
 *
 * Body:    PlanRoutesRequest  { query: DriveQuery, origin?: [lng, lat], limit? }
 * Returns: PlanRoutesResponse with candidate routes as GeoJSON features.
 *
 * Second stage of the curation pipeline (after /api/ai/parse-drive).
 */
import { NextResponse } from "next/server";

import { PlanRoutesRequestSchema, type PlanRoutesErrorCode, type PlanRoutesResponse } from "@routes/shared";

import { planRoutes } from "@/lib/geo/planRoutes";

const STATUS_BY_CODE: Record<PlanRoutesErrorCode, number> = {
  invalid_request: 400,
  origin_required: 400,
  geocode_failed: 404,
  no_route: 404,
  maps_unconfigured: 503,
  upstream_error: 502,
};

export async function POST(request: Request): Promise<NextResponse<PlanRoutesResponse>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } },
      { status: 400 },
    );
  }

  const parsed = PlanRoutesRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "invalid_request",
          message: `Invalid request${issue ? ` at ${issue.path.join(".") || "body"}: ${issue.message}` : "."}`,
        },
      },
      { status: 400 },
    );
  }

  const result = await planRoutes(parsed.data);
  return NextResponse.json(result, { status: result.ok ? 200 : STATUS_BY_CODE[result.error.code] });
}
