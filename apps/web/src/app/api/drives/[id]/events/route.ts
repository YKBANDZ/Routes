/**
 * POST /api/drives/[id]/events
 *
 * Body:    DriveEventsRequest { client_id, events[1..500] }
 * Returns: DriveTelemetryResponse
 *
 * Appends telemetry events to a drive session. An "end" event also closes it.
 * Accepts `text/plain` bodies too, because `navigator.sendBeacon` on page
 * hide cannot always set a JSON content type.
 */
import { NextResponse } from "next/server";

import { DriveEventsRequestSchema, type DriveTelemetryResponse } from "@routes/shared";

import { currentUser } from "@/lib/auth/user";
import { appendDriveEvents, openDriveSession } from "@/lib/db/drives";

import { STATUS_BY_CODE } from "../../route";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function POST(request: Request, context: { params: Promise<{ id: string }> }): Promise<NextResponse<DriveTelemetryResponse>> {
  const { id } = await context.params;
  if (!UUID.test(id)) {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Drive id must be a UUID." } }, { status: 400 });
  }
  let body: unknown;
  try {
    body = JSON.parse(await request.text());
  } catch {
    return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "Request body must be JSON." } }, { status: 400 });
  }
  const parsed = DriveEventsRequestSchema.safeParse(body);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return NextResponse.json(
      { ok: false, error: { code: "invalid_request", message: `Invalid request${issue ? ` at ${issue.path.join(".") || "body"}: ${issue.message}` : "."}` } },
      { status: 400 },
    );
  }
  const { start } = parsed.data;
  if (start) {
    if (start.id !== id || start.client_id !== parsed.data.client_id) {
      return NextResponse.json({ ok: false, error: { code: "invalid_request", message: "start.id / start.client_id must match the request." } }, { status: 400 });
    }
    const user = await currentUser(request);
    const opened = await openDriveSession(start, user?.id ?? null);
    if (!opened.ok) return NextResponse.json({ ok: false, error: { code: opened.code, message: opened.message } }, { status: STATUS_BY_CODE[opened.code] });
  }
  const result = await appendDriveEvents(id, parsed.data.client_id, parsed.data.events);
  if (!result.ok) return NextResponse.json({ ok: false, error: { code: result.code, message: result.message } }, { status: STATUS_BY_CODE[result.code] });
  return NextResponse.json({ ok: true, id, inserted: result.inserted });
}
