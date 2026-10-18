/**
 * DELETE /api/me/drives (E2): erase the signed-in user's drive telemetry
 * (`drive_sessions` and their events). Saved routes are untouched. This is
 * the "delete my drives" action from ISSUES.md #18.
 */
import { NextResponse } from "next/server";

import type { DeleteDrivesResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { deleteMyDrives } from "@/lib/db/users";

import { STATUS_BY_CODE } from "../route";

export async function DELETE(request: Request): Promise<NextResponse<DeleteDrivesResponse>> {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ ok: false, error: { code: "unauthenticated", message: "Sign in first." } }, { status: 401 });
  const result = await deleteMyDrives(user.id);
  if (!result.ok) {
    const code = result.code === "not_found" ? "db_error" : result.code;
    return NextResponse.json({ ok: false, error: { code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  }
  return NextResponse.json({ ok: true, deleted: result.deleted });
}
