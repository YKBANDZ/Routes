/**
 * Turn cues (Phase 2 D2): which maneuver comes next and how far away it is.
 *
 * Each route step's maneuver point is snapped onto the route line once, giving
 * its distance along the route; from then on the current cue is a comparison
 * of the driver's `along_m` (lib/drive/progress.ts) with those distances, so
 * GPS noise cannot skip a turn and a loop's end never shadows its start.
 * Pure: no browser or map imports.
 */
import type { RouteStep } from "./routes";
import type { DistanceUnit } from "./units";

import { locateOnRoute, type RouteProgress, type RouteTrack } from "./drive-progress";

export interface RouteCue {
  /** Index into the candidate's `steps`. */
  index: number;
  step: RouteStep;
  /** Distance along the route of the maneuver point, metres (non-decreasing across cues). */
  along_m: number;
}

export interface NextCue {
  cue: RouteCue;
  /** Road distance from the driver to the maneuver, metres (0 once reached). */
  distance_m: number;
  /** The cue after this one when it follows closely, for a "then …" line. */
  then: RouteCue | null;
}

/** A maneuver counts as done once the driver is this far past its point. */
export const CUE_PASSED_M = 15;
/** Show the following cue as "then …" when it is within this of the current one. */
export const THEN_WITHIN_M = 300;

/**
 * Snap every step onto the line. A multi-leg route (a loop's via-points, a
 * point-to-point with must-include stops) carries an "arrive" / "depart" pair
 * at each stop; only the real start and finish are kept. Steps with no usable
 * location are skipped.
 */
export function buildCues(track: RouteTrack, steps: readonly RouteStep[]): RouteCue[] {
  const cues: RouteCue[] = [];
  let previous: RouteProgress | null = null;
  let lastAlong = 0;
  /** Where the next maneuver should be: the last one plus the road since. */
  let expectedAlong = 0;
  steps.forEach((step, index) => {
    const keep = !((step.maneuver_type === "arrive" && index !== steps.length - 1) || (step.maneuver_type === "depart" && index !== 0));
    if (keep) {
      // A loop can run the same road twice, so a maneuver point may sit on
      // two passes of the line. Searching from just before the expected
      // distance (with the snapper's backward penalty) picks the right pass.
      const hint = previous ? { ...previous, along_m: Math.max(previous.along_m, expectedAlong - EXPECTED_SLACK_M) } : null;
      const progress = locateOnRoute(track, step.location, hint);
      if (progress) {
        previous = progress;
        // Steps are in route order; never let a snap land behind the last one.
        lastAlong = Math.max(lastAlong, progress.along_m);
        cues.push({ index, step, along_m: lastAlong });
        expectedAlong = lastAlong;
      }
    }
    expectedAlong += step.distance_m;
  });
  return cues;
}

/** How far before the expected maneuver distance the snap search starts. */
const EXPECTED_SLACK_M = 100;

/** The first cue not yet passed, or null when the route has none left. */
export function nextCue(cues: readonly RouteCue[], alongM: number): NextCue | null {
  const i = cues.findIndex((c) => c.along_m >= alongM - CUE_PASSED_M);
  if (i < 0) return null;
  const cue = cues[i];
  const following = cues[i + 1] ?? null;
  return {
    cue,
    distance_m: Math.max(0, cue.along_m - alongM),
    then: following && following.along_m - cue.along_m <= THEN_WITHIN_M ? following : null,
  };
}

/** Yards per metre. */
const YD_PER_M = 1 / 0.9144;
/** Closer than this the banner says "now". */
export const CUE_NOW_M = 15;

/**
 * Distance to a maneuver in sat-nav style: "now", "200 yd", "0.4 mi", "3 mi"
 * for miles; "now", "200 m", "1.2 km" for kilometres.
 */
export function formatCueDistance(metres: number, units: DistanceUnit): string {
  if (metres < CUE_NOW_M) return "now";
  if (units === "mi") {
    const yards = metres * YD_PER_M;
    if (yards < 400) return `${Math.max(10, Math.round(yards / 10) * 10)} yd`;
    const miles = metres / 1609.344;
    return miles < 10 ? `${(Math.round(miles * 10) / 10).toFixed(1)} mi` : `${Math.round(miles)} mi`;
  }
  if (metres < 1000) return `${Math.max(10, Math.round(metres / 10) * 10)} m`;
  const km = metres / 1000;
  return km < 10 ? `${(Math.round(km * 10) / 10).toFixed(1)} km` : `${Math.round(km)} km`;
}

/** The instruction's first sentence: "Turn left onto High Street/B2112." without the "Continue on …" tail. */
export function primaryInstruction(step: RouteStep): string {
  const text = step.instruction.trim();
  const end = text.indexOf(". ");
  return end > 0 ? text.slice(0, end + 1) : text;
}
