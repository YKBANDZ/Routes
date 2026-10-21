/**
 * POST /api/drives
 *
 * Body:    DriveStartRequest (client-generated session id, candidate, offered candidates, query, device)
 * Returns: DriveTelemetryResponse
 *
 * Opens a drive telemetry session. Idempotent: a repeated id is a no-op.
 * A signed-in driver (E2) is recorded as the session's `user_id`.
 *
 * DELETE /api/drives?client_id=<uuid>   (or JSON body { client_id })
 *
 * Returns: DeleteDeviceDrivesResponse
 *
 * Erases every drive made from that browser without signing in (ISSUES.md #18,
 * decided 2026-10-21). The `client_id` is the random id the browser keeps in
 * localStorage, which is the only credential an anonymous driver has; drives
 * with a `user_id` are untouched and belong to DELETE /api/me/drives.
 */
import { NextResponse } from "next/server";

import {
  DeleteDeviceDrivesRequestSchema,
  DriveStartRequestSchema,
  type DeleteDeviceDrivesResponse,
  type DriveTelemetryErrorCode,
  type DriveTelemetryResponse,
} from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { deleteDeviceDrives, openDriveSession } from "@/lib/db/drives";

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

/** The client id from `?client_id=`, else from a JSON body; null when neither is present. */
async function readClientId(request: Request): Promise<unknown> {
  const fromQuery = new URL(request.url).searchParams.get("client_id");
  if (fromQuery !== null) return { client_id: fromQuery };
  try {
    const text = await request.text();
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

export async function DELETE(request: Request): Promise<NextResponse<DeleteDeviceDrivesResponse>> {
  const parsed = DeleteDeviceDrivesRequestSchema.safeParse(await readClientId(request));
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Pass the device's client_id (a UUID) as ?client_id= or in the body." } }, { status: 400 });
  }
  const result = await deleteDeviceDrives(parsed.data.client_id);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, deleted: result.deleted });
}
