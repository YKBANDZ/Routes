/**
 * GET /api/explore?sort=top|new (E3): published routes for the explore feed,
 * with the caller's own vote on each when signed in. Open to anonymous
 * callers; the response is private because of `my_vote`.
 */
import { NextResponse } from "next/server";

import { FEED_SORTS, type ExploreResponse, type FeedSort } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { listFeed } from "@/lib/db/feed";

const STATUS_BY_CODE = { invalid_request: 400, db_unconfigured: 503, db_error: 502 } as const;

export async function GET(request: Request): Promise<NextResponse<ExploreResponse>> {
  const requested = new URL(request.url).searchParams.get("sort") ?? "top";
  if (!(FEED_SORTS as readonly string[]).includes(requested)) {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: `sort must be one of ${FEED_SORTS.join(", ")}.` } }, { status: 400 });
  }
  const sort = requested as FeedSort;
  const user = await currentUser(request);
  const result = await listFeed(sort, user?.id ?? null);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, sort, routes: result.routes }, { headers: { "Cache-Control": "private, no-store" } });
}
