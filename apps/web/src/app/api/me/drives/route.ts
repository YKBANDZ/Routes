/**
 * DELETE /api/me/drives[?client_id=<uuid>] (E2): erase the signed-in user's
 * drive telemetry (`drive_sessions` and their events). With the browser's
 * `client_id`, the anonymous drives made from this device before signing in go
 * too (ISSUES.md #18, decided 2026-10-21). Saved routes are untouched.
 */
import { NextResponse } from "next/server";

import { DeleteDeviceDrivesRequestSchema, type DeleteDrivesResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { deleteMyDrives } from "@/lib/db/users";

import { STATUS_BY_CODE } from "../route";

export async function DELETE(request: Request): Promise<NextResponse<DeleteDrivesResponse>> {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ ok: false, error: { code: "unauthenticated", message: "Sign in first." } }, { status: 401 });
  // Optional: a malformed id is ignored rather than refused, so the account's drives still go.
  const device = DeleteDeviceDrivesRequestSchema.safeParse({ client_id: new URL(request.url).searchParams.get("client_id") });
  const result = await deleteMyDrives(user.id, device.success ? device.data.client_id : null);
  if (!result.ok) {
    const code = result.code === "not_found" ? "db_error" : result.code;
    return NextResponse.json({ ok: false, error: { code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  }
  return NextResponse.json({ ok: true, deleted: result.deleted });
}
