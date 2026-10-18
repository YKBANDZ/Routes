/**
 * Off-route detection (Phase 2 D3): "back on track", not re-routing.
 *
 * A curated drive is the product, so leaving it never replaces the route.
 * Instead the screen says so, points at the nearest place to rejoin ahead,
 * and only on request fetches a short guide leg back. This module is the
 * pure part: a small state machine with hysteresis and the rejoin target.
 */
import { haversineM, type LngLat } from "@routes/shared";

import { locateAhead, type RouteProgress, type RouteTrack } from "./progress";

/** Further than this from the line starts the off-route clock. */
export const OFF_ROUTE_M = 60;
/** Back within this of the line counts as on route again (hysteresis against GPS noise). */
export const BACK_ON_ROUTE_M = 30;
/** How long the driver must stay beyond OFF_ROUTE_M before the screen reacts. */
export const OFF_ROUTE_CONFIRM_MS = 10_000;
/** Offer the fetched guide once off route this long… */
export const GUIDE_AFTER_MS = 60_000;
/** …or this far (straight line) from the rejoin point, whichever comes first. */
export const GUIDE_AFTER_M = 1_000;
/** Look for the rejoin point from a little behind the last on-route position. */
const REJOIN_LOOKBACK_M = 100;

export type OffRouteStatus = "on" | "drifting" | "off";

export interface OffRouteState {
  status: OffRouteStatus;
  /** When the distance first exceeded OFF_ROUTE_M (status drifting / off), epoch ms. */
  drifting_since: number | null;
  /** When the off-route state was confirmed, epoch ms. */
  off_since: number | null;
}

export const INITIAL_OFF_ROUTE: OffRouteState = { status: "on", drifting_since: null, off_since: null };

/** Feed each fix's distance from the line (metres) and timestamp (epoch ms). */
export function advanceOffRoute(state: OffRouteState, offRouteM: number, now: number): OffRouteState {
  if (offRouteM > OFF_ROUTE_M) {
    if (state.status === "off") return state;
    const since = state.drifting_since ?? now;
    if (now - since >= OFF_ROUTE_CONFIRM_MS) return { status: "off", drifting_since: since, off_since: now };
    return { status: "drifting", drifting_since: since, off_since: null };
  }
  if (offRouteM <= BACK_ON_ROUTE_M) return INITIAL_OFF_ROUTE;
  // Between the two thresholds: a drift that eased off is forgiven; a confirmed
  // off-route holds until the driver is properly back on the line.
  return state.status === "off" ? state : INITIAL_OFF_ROUTE;
}

/** Whether the "Guide me back" offer should be shown. */
export function canOfferGuide(state: OffRouteState, straightToRejoinM: number, now: number): boolean {
  if (state.status !== "off" || state.off_since === null) return false;
  return now - state.off_since >= GUIDE_AFTER_MS || straightToRejoinM >= GUIDE_AFTER_M;
}

export interface Rejoin {
  /** The point on the route to aim for. */
  target: RouteProgress;
  /** Straight-line distance from the driver to it, metres. */
  straight_m: number;
}

/**
 * Where to rejoin: the nearest point on the route from just behind the last
 * on-route position onwards, never a part already driven.
 */
export function rejoinFor(track: RouteTrack, fix: LngLat, lastOnRoute: RouteProgress | null): Rejoin | null {
  const target = locateAhead(track, fix, (lastOnRoute?.along_m ?? 0) - REJOIN_LOOKBACK_M);
  if (!target) return null;
  return { target, straight_m: haversineM(fix, target.snapped) };
}
