/**
 * POST /api/drives
 *
 * Body:    DriveStartRequest (client-generated session id, candidate, offered candidates, query, device)
 * Returns: DriveTelemetryResponse
 *
 * Opens a drive telemetry session. Idempotent: a repeated id is a no-op.
 * A signed-in driver (E2) is recorded as the session's `user_id`.
 */
import { NextResponse } from "next/server";

import { DriveStartRequestSchema, type DriveTelemetryErrorCode, type DriveTelemetryResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { openDriveSession } from "@/lib/db/drives";

export const STATUS_BY_CODE: Record<DriveTelemetryErrorCode, number> = {
  invalid_request: 400,
  db_unconfigured: 503,
  db_error: 502,
  not_found: 404,
  forbidden: 403,
};

export async function POST(request: Request): Promise<NextResponse<DriveTelemetryResponse>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } }, { status: 400 });
  }
  const parsed = DriveStartRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: `Invalid request${issue ? ` at ${issue.path.join(".") || "body"}: ${issue.message}` : "."}` } },
      { status: 400 },
    );
  }
  const user = await currentUser(request);
  const result = await openDriveSession(parsed.data, user?.id ?? null);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, id: parsed.data.id, inserted: result.inserted }, { status: result.inserted > 0 ? 201 : 200 });
}
