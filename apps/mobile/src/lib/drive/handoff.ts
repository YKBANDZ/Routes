/**
 * Planner → drive screen handoff on the phone. Same shape as the web app's
 * (`DriveHandoff` in @routes/shared) but kept in memory: a route candidate
 * is a few hundred KB and only needs to outlive one navigation. A drive
 * opened by id without a handoff (a shared link, "Drive this route") loads
 * the saved route from the API instead.
 */
import { driveIdFor, type Avoidance, type DriveCandidateSummary, type DriveHandoff, type DriveQuery, type PendingSave, type RouteCandidate } from "@routes/shared";

const stash = new Map<string, DriveHandoff>();

export interface StashOptions {
  query?: DriveQuery | null;
  offered?: DriveCandidateSummary[];
  chosen_index?: number;
  session_id?: string | null;
  route_id?: string | null;
  pending_save?: PendingSave | null;
  /** Store under this id instead of the derived one (a late save keeps the URL's planner id). */
  key?: string;
}

/** Store the candidate for the drive screen and return the id to navigate to. */
export function stashCandidate(candidate: RouteCandidate, avoid: readonly Avoidance[] = [], options: StashOptions = {}): string {
  const id = options.key ?? driveIdFor(candidate, options.route_id ?? null);
  stash.set(id, {
    candidate,
    avoid: [...avoid],
    session_id: options.session_id ?? null,
    query: options.query ?? null,
    offered: options.offered ?? [],
    chosen_index: options.chosen_index ?? 0,
    route_id: options.route_id ?? null,
    pending_save: options.pending_save ?? null,
  });
  return id;
}

export function stashHandoff(id: string, handoff: DriveHandoff): void {
  stash.set(id, handoff);
}

export function loadHandoff(id: string): DriveHandoff | null {
  return stash.get(id) ?? null;
}

/** A random v4 UUID for telemetry session ids (Hermes has `crypto.randomUUID`; fall back to Math.random). */
export function newSessionId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  return "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, (ch) => {
    const r = (Math.random() * 16) | 0;
    return (ch === "x" ? r : (r & 0x3) | 0x8).toString(16);
  });
}
