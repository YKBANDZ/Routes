/**
 * POST /api/ai/parse-drive
 *
 * Body:    ParseDriveRequest   (see lib/ai/schemas.ts)
 * Returns: ParseDriveResponse  with an HTTP status that mirrors error.code
 *
 * This is the only place the browser talks to the AI layer. Validation happens
 * here (Zod), the LLM call happens in lib/ai/parseDriveRequest.ts, and the
 * route stays thin so it is easy to swap for a standalone Express service
 * later if the backend is split out.
 */
import { NextResponse } from "next/server";

import { parseDriveRequest } from "@/lib/ai/parseDriveRequest";
import {
  ParseDriveRequestSchema,
  type ParseDriveErrorCode,
  type ParseDriveResponse,
} from "@/lib/ai/schemas";

// Note: this handler runs on the Node.js runtime (the default). Do not move it
// to the edge runtime; the Anthropic SDK needs Node APIs.

/** HTTP status for each error code. */
const STATUS_BY_CODE: Record<ParseDriveErrorCode, number> = {
  invalid_request: 400,
  empty_request: 400,
  no_credentials: 503,
  rate_limited: 429,
  refusal: 422,
  validation_failed: 502,
  upstream_error: 502,
};

export async function POST(request: Request): Promise<NextResponse<ParseDriveResponse>> {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } },
      { status: 400 },
    );
  }

  const parsed = ParseDriveRequestSchema.safeParse(body);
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

  const result = await parseDriveRequest(parsed.data);
  const status = result.ok ? 200 : STATUS_BY_CODE[result.error.code];
  return NextResponse.json(result, { status });
}
