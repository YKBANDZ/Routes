/**
 * useDrivePosition (mobile) — a stream of GPS fixes for the active drive
 * screen, the phone counterpart of the web hook: expo-location's
 * `watchPositionAsync` at navigation accuracy, normalised into `DriveFix`.
 * In development the caller can pass a route to simulate instead: fixes then
 * play along the line at a steady speed (same `sim`, `speed`, `from` and
 * `detour` options as the web drive screen). The real watcher is never
 * started while simulating.
 */
import * as Location from "expo-location";
import { useEffect, useState } from "react";

import { bearingAlong, pointAlong, type LngLat, type RouteTrack } from "@routes/shared";

export interface DriveFix {
  position: LngLat;
  /** Degrees clockwise from north, or null when the device cannot tell. */
  heading: number | null;
  /** Metres per second, or null when unknown. */
  speed_mps: number | null;
  /** 68 % confidence radius in metres. */
  accuracy_m: number;
  /** Epoch milliseconds. */
  timestamp: number;
}

export type DrivePositionStatus = "idle" | "watching" | "simulating" | "denied" | "unavailable" | "error";

export interface DrivePosition {
  status: DrivePositionStatus;
  fix: DriveFix | null;
  error: string | null;
}

export interface SimulationOptions {
  track: RouteTrack;
  /** Playback speed along the line, metres per second. */
  speed_mps: number;
  /** Interval between fixes, milliseconds. */
  interval_ms?: number;
  /** Start this far along the route, metres (to test the end of a drive). */
  start_m?: number;
  /** Leave the route between `start_m` and `start_m + length_m`, shifted east by `offset_m` (ramped in and out). */
  detour?: { start_m: number; length_m: number; offset_m: number };
}

export function useDrivePosition(simulation: SimulationOptions | null = null, active = true): DrivePosition {
  const [state, setState] = useState<DrivePosition>({ status: "idle", fix: null, error: null });

  // Real GPS.
  useEffect(() => {
    if (simulation || !active) return;
    let cancelled = false;
    let subscription: Location.LocationSubscription | null = null;
    void (async () => {
      const permission = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (permission.status !== "granted") {
        setState({ status: "denied", fix: null, error: "Location access was denied. Allow it in Settings to navigate." });
        return;
      }
      try {
        subscription = await Location.watchPositionAsync(
          { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
          (pos) => {
            if (cancelled) return;
            const { coords } = pos;
            setState({
              status: "watching",
              fix: {
                position: [coords.longitude, coords.latitude],
                heading: coords.heading !== null && Number.isFinite(coords.heading) && coords.heading >= 0 ? coords.heading : null,
                speed_mps: coords.speed !== null && Number.isFinite(coords.speed) && coords.speed >= 0 ? coords.speed : null,
                accuracy_m: coords.accuracy ?? 50,
                timestamp: pos.timestamp,
              },
              error: null,
            });
          },
          () => {
            if (cancelled) return;
            // Keep the last fix; a gap mid-drive is normal in a tunnel.
            setState((s) => ({ status: s.fix ? s.status : "error", fix: s.fix, error: "Waiting for a GPS signal…" }));
          },
        );
        if (cancelled) subscription.remove();
      } catch (error) {
        if (!cancelled) setState({ status: "unavailable", fix: null, error: error instanceof Error ? error.message : "Location is unavailable." });
      }
    })();
    return () => {
      cancelled = true;
      subscription?.remove();
    };
  }, [simulation, active]);

  // Simulated playback along the route: the first fix lands after one interval.
  useEffect(() => {
    if (!simulation || !active) return;
    const { track, speed_mps } = simulation;
    const interval = simulation.interval_ms ?? 1000;
    let along = Math.min(track.length_m, Math.max(0, simulation.start_m ?? 0));
    const timer = setInterval(() => {
      const position = detoured(pointAlong(track, along), along, simulation.detour);
      setState({
        status: "simulating",
        fix: { position, heading: bearingAlong(track, along), speed_mps, accuracy_m: 5, timestamp: Date.now() },
        error: null,
      });
      if (along >= track.length_m) clearInterval(timer);
      along = Math.min(track.length_m, along + (speed_mps * interval) / 1000);
    }, interval);
    return () => clearInterval(timer);
  }, [simulation, active]);

  if (state.status === "idle") return { ...state, status: simulation ? "simulating" : "watching" };
  return state;
}

/** Shift a simulated fix east during the detour window, easing in and out over its first and last fifth. */
function detoured(position: LngLat, alongM: number, detour: SimulationOptions["detour"]): LngLat {
  if (!detour) return position;
  const t = (alongM - detour.start_m) / detour.length_m;
  if (t <= 0 || t >= 1) return position;
  const ramp = Math.min(1, t / 0.2, (1 - t) / 0.2);
  const metresPerDegLng = 111_320 * Math.cos((position[1] * Math.PI) / 180);
  return [position[0] + (detour.offset_m * ramp) / metresPerDegLng, position[1]];
}
