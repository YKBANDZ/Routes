/**
 * Saving a generated candidate from the browser (E1, hardened in D4): one
 * call shared by the planner's "Start drive" and the drive screen's retry.
 * Never throws; a failure comes back with a short code for telemetry.
 */
import type { DriveQuery, RouteCandidate, SaveRouteResponse } from "@routes/shared";

import { saveRequestFor } from "./saved";

export type SaveOutcome = { id: string; error: null } | { id: null; error: string };

/** The planner waits this long before driving with an unsaved route; the drive screen then retries with `LATE_SAVE_TIMEOUT_MS`. */
export const SAVE_TIMEOUT_MS = 12_000;
export const LATE_SAVE_TIMEOUT_MS = 25_000;

export async function saveCandidate(candidate: RouteCandidate, query: DriveQuery, prompt: string, model: string, timeoutMs = SAVE_TIMEOUT_MS): Promise<SaveOutcome> {
  // Community routes already have an id; nothing to save.
  if (candidate.source !== "generated") return candidate.community ? { id: candidate.community.id, error: null } : { id: null, error: "no_community_id" };
  try {
    const response = await fetch("/api/routes/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(saveRequestFor(candidate, query, prompt, model)),
      signal: AbortSignal.timeout(timeoutMs),
    });
    let payload: SaveRouteResponse | null = null;
    try {
      payload = (await response.json()) as SaveRouteResponse;
    } catch {
      payload = null;
    }
    if (payload?.ok) return { id: payload.id, error: null };
    return { id: null, error: payload && !payload.ok ? payload.error.code : `http_${response.status}` };
  } catch (error) {
    const name = error instanceof Error ? error.name : "";
    return { id: null, error: name === "TimeoutError" || name === "AbortError" ? "timeout" : "network" };
  }
}
