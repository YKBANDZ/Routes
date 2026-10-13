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
      const position = pointAlong(track, along);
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
