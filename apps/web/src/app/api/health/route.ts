/**
 * GET /api/health
 *
 * Reports which backing services are configured and reachable. Used by the
 * mobile app's settings screen, by CI smoke tests and by you when something
 * looks off. Never includes secrets.
 */
import { NextResponse } from "next/server";

import { pingDb } from "@/lib/db/client";
import { getEnv, isAiConfigured } from "@/lib/env";

export async function GET() {
  const env = getEnv();
  const db = await pingDb();

  return NextResponse.json(
    {
      ok: db.status !== "error",
      ai: {
        mode: env.ROUTES_AI_MOCK ? "mock" : isAiConfigured() ? "claude" : "unconfigured",
        model: env.ROUTES_AI_MODEL,
      },
      db,
      maps: { configured: env.NEXT_PUBLIC_MAPBOX_TOKEN !== undefined },
      time: new Date().toISOString(),
    },
    { status: db.status === "error" ? 503 : 200 },
  );
}
