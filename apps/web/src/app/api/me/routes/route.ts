/**
 * GET /api/me/routes (E2): the signed-in user's saved routes, newest first,
 * with how often each was driven. 401 when anonymous.
 */
import { NextResponse } from "next/server";

import type { MyRoutesResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { listMyRoutes } from "@/lib/db/users";

import { STATUS_BY_CODE } from "../route";

export async function GET(request: Request): Promise<NextResponse<MyRoutesResponse>> {
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ ok: false, error: { code: "unauthenticated", message: "Sign in to see your drives." } }, { status: 401 });
  const result = await listMyRoutes(user.id);
  if (!result.ok) {
    const code = result.code === "not_found" ? "db_error" : result.code;
    return NextResponse.json({ ok: false, error: { code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  }
  return NextResponse.json({ ok: true, routes: result.routes }, { headers: { "Cache-Control": "private, no-store" } });
}
