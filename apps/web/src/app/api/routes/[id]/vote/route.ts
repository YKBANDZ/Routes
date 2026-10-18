/**
 * POST /api/routes/[id]/vote (E3): body VoteRequest { value: 1 | 0 | -1 }.
 * 1 upvotes, 0 withdraws. Signed-in only; private routes vote-able by their
 * author alone (they are not in the feed anyway). Returns the new count.
 */
import { NextResponse } from "next/server";

import { VoteRequestSchema, type VoteResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { setVote } from "@/lib/db/votes";
import { isRouteId } from "@/lib/routes/saved";

import { STATUS_BY_CODE } from "../../save/route";

type Params = { params: Promise<{ id: string }> };

export async function POST(request: Request, context: Params): Promise<NextResponse<VoteResponse>> {
  const { id } = await context.params;
  if (!isRouteId(id)) {
    return NextResponse.json({ ok: false, error: { code: "not_found", message: "No such route." } }, { status: 404 });
  }
  const user = await currentUser(request);
  if (!user) return NextResponse.json({ ok: false, error: { code: "unauthenticated", message: "Sign in to upvote routes." } }, { status: 401 });
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } }, { status: 400 });
  }
  const parsed = VoteRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "value must be 1, 0 or -1." } }, { status: 400 });
  }
  const result = await setVote(id, user.id, parsed.data.value);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, route_id: id, my_vote: result.my_vote, upvote_count: result.upvote_count });
}
