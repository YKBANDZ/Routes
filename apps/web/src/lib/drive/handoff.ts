/**
 * Planner → drive page handoff.
 *
 * Until E1 saves routes to the database, the selected candidate travels in
 * sessionStorage keyed by its feature id, so `/drive/[routeId]` can be opened
 * (and reloaded) in the same tab without re-planning. Everything here is
 * browser-only and soft-fails: a blocked storage just means the drive page
 * reports the route as unavailable.
 */
import type { Avoidance, RouteCandidate } from "@routes/shared";

const PREFIX = "routes:drive:";

/** What the drive page needs: the candidate, plus the exclusions for a guide back onto it (D3). */
export interface DriveHandoff {
  candidate: RouteCandidate;
  avoid: Avoidance[];
}

/** The id used in the URL. Stable per planning session (e.g. "loop-45"). */
export function driveIdFor(candidate: RouteCandidate): string {
  return candidate.feature.properties.id;
}

/** Store the candidate for the drive page; returns the id to navigate to, or null when storage is unavailable. */
export function stashCandidate(candidate: RouteCandidate, avoid: readonly Avoidance[] = []): string | null {
  const id = driveIdFor(candidate);
  try {
    const handoff: DriveHandoff = { candidate, avoid: [...avoid] };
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
    const avoid = wrapped ? (parsed as { avoid?: unknown }).avoid : [];
    return {
      // Candidates stashed before D2 carry no steps; treat them as community-style routes.
      candidate: { ...candidate, steps: Array.isArray(candidate.steps) ? candidate.steps : [] },
      avoid: Array.isArray(avoid) ? (avoid.filter((a) => typeof a === "string") as Avoidance[]) : [],
    };
  } catch {
    return null;
  }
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
