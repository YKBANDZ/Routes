/**
 * POST /api/routes/curate
 *
 * Body:    CurateRoutesRequest  (same as /api/routes/plan)
 * Returns: CurateRoutesResponse: the planner's ranked candidates, each with a
 *          one-line blurb from the curator (C3).
 *
 * Third stage of the curation pipeline: parse-drive → plan (community +
 * Mapbox, scored) → curate (blurbs). The planner UI calls this one.
 */
import { NextResponse } from "next/server";

import { CurateRoutesRequestSchema, type CurateRoutesResponse, type PlanRoutesErrorCode } from "@routes/shared";

import { writeBlurbs } from "@/lib/ai/writeBlurbs";
import { planRoutes } from "@/lib/geo/planRoutes";

const STATUS_BY_CODE: Record<PlanRoutesErrorCode, number> = {
  invalid_request: 400,
  origin_required: 400,
  geocode_failed: 404,
  no_route: 404,
  maps_unconfigured: 503,
  upstream_error: 502,
};

export async function POST(request: Request): Promise<NextResponse<CurateRoutesResponse>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } },
      { status: 400 },
    );
  }

  const parsed = CurateRoutesRequestSchema.safeParse(body);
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

  const planned = await planRoutes(parsed.data);
  if (!planned.ok) return NextResponse.json(planned, { status: STATUS_BY_CODE[planned.error.code] });

  const startedAt = Date.now();
  const { candidates, meta: blurbs } = await writeBlurbs(parsed.data.query, planned.candidates);
  return NextResponse.json({
    ok: true,
    candidates,
    meta: { ...planned.meta, latency_ms: planned.meta.latency_ms + (Date.now() - startedAt), blurbs },
  });
}
