/**
 * Saving a generated candidate from the phone (E1 / D4 semantics): one call
 * shared by the planner's "Start drive" and the drive screen's retry. Never
 * throws; a failure comes back with a short code for telemetry.
 */
import { saveRequestFor, type DriveQuery, type RouteCandidate, type SaveRouteResponse } from "@routes/shared";

import { saveRoute } from "@/lib/api";

export type SaveOutcome = { id: string; error: null } | { id: null; error: string };

/** The planner waits this long before driving with an unsaved route; the drive screen then retries with `LATE_SAVE_TIMEOUT_MS`. */
export const SAVE_TIMEOUT_MS = 12_000;
export const LATE_SAVE_TIMEOUT_MS = 25_000;

export async function saveCandidate(candidate: RouteCandidate, query: DriveQuery, prompt: string, model: string, timeoutMs = SAVE_TIMEOUT_MS): Promise<SaveOutcome> {
  // Community routes already have an id; nothing to save.
  if (candidate.source !== "generated") return candidate.community ? { id: candidate.community.id, error: null } : { id: null, error: "no_community_id" };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    let payload: SaveRouteResponse | null = null;
    try {
      payload = await saveRoute(saveRequestFor(candidate, query, prompt, model), controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return { id: null, error: "timeout" };
      const status = (error as { status?: number }).status;
      return { id: null, error: typeof status === "number" ? `http_${status}` : "network" };
    }
    if (payload?.ok) return { id: payload.id, error: null };
    return { id: null, error: payload && !payload.ok ? payload.error.code : "unknown" };
  } finally {
    clearTimeout(timer);
  }
}
