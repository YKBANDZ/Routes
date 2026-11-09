/**
 * Planner → drive page handoff.
 *
 * Until E1 saves routes to the database, the selected candidate travels in
 * sessionStorage keyed by its feature id, so `/drive/[routeId]` can be opened
 * (and reloaded) in the same tab without re-planning. Everything here is
 * browser-only and soft-fails: a blocked storage just means the drive page
 * reports the route as unavailable.
 */
import {
  DriveQuerySchema,
  driveIdFor,
  handoffFromSaved,
  type Avoidance,
  type DriveCandidateSummary,
  type DriveHandoff,
  type DriveQuery,
  type PendingSave,
  type RouteCandidate,
} from "@routes/shared";

/** The handoff shape and its helpers are shared with the mobile app (@routes/shared drive-handoff.ts); re-exported for existing callers. */
export { driveIdFor, handoffFromSaved };
export type { DriveHandoff, PendingSave };

const PREFIX = "routes:drive:";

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

/** Store the candidate for the drive page; returns the id to navigate to, or null when storage is unavailable. */
export function stashCandidate(candidate: RouteCandidate, avoid: readonly Avoidance[] = [], options: StashOptions = {}): string | null {
  const id = options.key ?? driveIdFor(candidate, options.route_id ?? null);
  try {
    const handoff: DriveHandoff = {
      candidate,
      avoid: [...avoid],
      session_id: options.session_id ?? null,
      query: options.query ?? null,
      offered: options.offered ?? [],
      chosen_index: options.chosen_index ?? 0,
      route_id: options.route_id ?? null,
      pending_save: options.pending_save ?? null,
    };
    window.sessionStorage.setItem(PREFIX + id, JSON.stringify(handoff));
    return id;
  } catch {
    return null;
  }
}

/**
 * The stored JSON for an id, or null when missing or storage is blocked.
 * Returns the same string on every call, so it is safe as a
 * `useSyncExternalStore` snapshot.
 */
export function readStashedCandidate(id: string): string | null {
  try {
    return window.sessionStorage.getItem(PREFIX + id);
  } catch {
    return null;
  }
}

/** Parse a stored handoff, or null when it is unreadable. Accepts the pre-D3 shape (a bare candidate). */
export function parseStashedHandoff(raw: string | null): DriveHandoff | null {
  if (!raw) return null;
  try {
    const parsed: unknown = JSON.parse(raw);
    const wrapped = typeof parsed === "object" && parsed !== null && "candidate" in parsed;
    const candidate: unknown = wrapped ? (parsed as { candidate: unknown }).candidate : parsed;
    if (!isCandidate(candidate)) return null;
    const extra = wrapped ? (parsed as Partial<Record<keyof DriveHandoff, unknown>>) : {};
    const query = DriveQuerySchema.safeParse(extra.query);
    return {
      // Candidates stashed before D2 carry no steps; treat them as community-style routes.
      candidate: { ...candidate, steps: Array.isArray(candidate.steps) ? candidate.steps : [] },
      avoid: Array.isArray(extra.avoid) ? (extra.avoid.filter((a) => typeof a === "string") as Avoidance[]) : [],
      session_id: typeof extra.session_id === "string" ? extra.session_id : null,
      query: query.success ? query.data : null,
      offered: Array.isArray(extra.offered) ? (extra.offered as DriveCandidateSummary[]) : [],
      chosen_index: typeof extra.chosen_index === "number" ? extra.chosen_index : 0,
      route_id: typeof extra.route_id === "string" ? extra.route_id : null,
      pending_save: isPendingSave(extra.pending_save) ? extra.pending_save : null,
    };
  } catch {
    return null;
  }
}

function isPendingSave(value: unknown): value is PendingSave {
  const p = value as Partial<PendingSave> | null;
  return typeof p === "object" && p !== null && typeof p.prompt === "string" && typeof p.model === "string" && typeof p.error === "string";
}

/** Load a stashed handoff, or null when it is missing or unreadable. */
export function loadHandoff(id: string): DriveHandoff | null {
  return parseStashedHandoff(readStashedCandidate(id));
}

function isCandidate(value: unknown): value is RouteCandidate {
  if (typeof value !== "object" || value === null) return false;
  const c = value as Partial<RouteCandidate>;
  return (
    c.feature?.type === "Feature" &&
    c.feature.geometry?.type === "LineString" &&
    Array.isArray(c.feature.geometry.coordinates) &&
    typeof c.feature.properties?.distance_m === "number" &&
    typeof c.feature.properties?.duration_s === "number"
  );
}
