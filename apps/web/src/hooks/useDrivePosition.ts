"use client";

/**
 * useDrivePosition — a stream of GPS fixes for the active drive screen.
 *
 * Wraps `navigator.geolocation.watchPosition` (high accuracy, no caching)
 * and normalises each fix into `DriveFix`. In development the caller can pass
 * a route to simulate instead: fixes then play along the line at a steady
 * speed, which is how the drive screen is exercised on a desk. The real
 * watcher is never started while simulating.
 */
import { useEffect, useState, useSyncExternalStore } from "react";

import type { LngLat } from "@routes/shared";

import { bearingAlong, pointAlong, type RouteTrack } from "@/lib/drive/progress";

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
  /**
   * Leave the route between `start_m` and `start_m + length_m` along the
   * line, shifted east by `offset_m` (ramped in and out), to test off-route
   * handling (D3).
   */
  detour?: { start_m: number; length_m: number; offset_m: number };
}

const WATCH_OPTIONS: PositionOptions = { enableHighAccuracy: true, maximumAge: 0, timeout: 20_000 };

const subscribeNever = () => () => {};
const geolocationSupported = () => typeof navigator !== "undefined" && !!navigator.geolocation;

export function useDrivePosition(simulation: SimulationOptions | null = null): DrivePosition {
  // Assume support on the server so the markup matches until hydration.
  const supported = useSyncExternalStore(subscribeNever, geolocationSupported, () => true);
  const [state, setState] = useState<DrivePosition>({ status: "idle", fix: null, error: null });

  // Real GPS.
  useEffect(() => {
    if (simulation || !supported) return;
    const id = navigator.geolocation.watchPosition(
      (pos) => {
        setState({
          status: "watching",
          fix: {
            position: [pos.coords.longitude, pos.coords.latitude],
            heading: pos.coords.heading !== null && Number.isFinite(pos.coords.heading) ? pos.coords.heading : null,
            speed_mps: pos.coords.speed !== null && Number.isFinite(pos.coords.speed) ? pos.coords.speed : null,
            accuracy_m: pos.coords.accuracy,
            timestamp: pos.timestamp,
          },
          error: null,
        });
      },
      (err) => {
        if (err.code === err.PERMISSION_DENIED) {
          setState({ status: "denied", fix: null, error: "Location access was denied. Allow it in the browser to navigate." });
        } else {
          // Keep the last fix; a timeout mid-drive is normal in a tunnel.
          setState((s) => ({ status: s.fix ? s.status : "error", fix: s.fix, error: "Waiting for a GPS signal…" }));
        }
      },
      WATCH_OPTIONS,
    );
    return () => navigator.geolocation.clearWatch(id);
  }, [simulation, supported]);

  // Simulated playback along the route: the first fix lands after one interval.
  useEffect(() => {
    if (!simulation) return;
    const { track, speed_mps } = simulation;
    const interval = simulation.interval_ms ?? 1000;
    let along = Math.min(track.length_m, Math.max(0, simulation.start_m ?? 0));
    const timer = window.setInterval(() => {
      const position = detoured(pointAlong(track, along), along, simulation.detour);
      setState({
        status: "simulating",
        fix: { position, heading: bearingAlong(track, along), speed_mps, accuracy_m: 5, timestamp: Date.now() },
        error: null,
      });
      if (along >= track.length_m) window.clearInterval(timer);
      along = Math.min(track.length_m, along + (speed_mps * interval) / 1000);
    }, interval);
    return () => window.clearInterval(timer);
  }, [simulation]);

  if (!supported) return { status: "unavailable", fix: null, error: "This browser doesn't support location." };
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
