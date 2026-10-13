/**
 * POST /api/routes/rejoin
 *
 * Body:    RejoinRequest  { from: [lng, lat], to: [lng, lat], avoid?: Avoidance[] }
 * Returns: RejoinResponse with a short guide leg back onto the planned route.
 *
 * Phase 2 D3: the drive screen asks for this only when the driver taps
 * "Guide me back"; the planned route itself is never re-routed.
 */
import { NextResponse } from "next/server";

import { RejoinRequestSchema, type RejoinResponse } from "@routes/shared";

import { excludesFor, getDirections } from "@/lib/geo/directions";
import { MapboxError } from "@/lib/geo/mapbox";

export async function POST(request: Request): Promise<NextResponse<RejoinResponse>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } }, { status: 400 });
  }

  const parsed = RejoinRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: `Invalid request${issue ? ` at ${issue.path.join(".") || "body"}: ${issue.message}` : "."}` } },
      { status: 400 },
    );
  }

  const { from, to, avoid } = parsed.data;
  try {
    const route = await getDirections([from, to], { exclude: excludesFor(avoid), annotations: false });
    if (!route) {
      return NextResponse.json({ ok: false, error: { code: "no_route", message: "No drivable way back to the route from here." } }, { status: 404 });
    }
    return NextResponse.json({ ok: true, guide: { geometry: route.geometry, distance_m: route.distance_m, duration_s: route.duration_s } });
  } catch (error) {
    if (error instanceof MapboxError) {
      if (error.status === 503) return NextResponse.json({ ok: false, error: { code: "maps_unconfigured", message: error.message } }, { status: 503 });
      return NextResponse.json({ ok: false, error: { code: "upstream_error", message: `Mapbox error (${error.status}): ${error.message}` } }, { status: 502 });
    }
    throw error;
  }
}
