"use client";

/**
 * useRoutePlanner — second stage of the planner: DriveQuery → candidate routes.
 *
 * Handles the browser geolocation prompt (only when the query starts from the
 * current location), calls /api/routes/curate (plan + blurbs), and exposes the
 * candidates plus which one is selected for the map.
 */
import { useCallback, useRef, useState } from "react";

import type { CurateRoutesResponse, DriveQuery, LngLat, PlanRoutesErrorCode, RouteCandidate } from "@routes/shared";

export type RoutePlannerStatus = "idle" | "locating" | "routing" | "success" | "error";

export interface RoutePlannerError {
  code: PlanRoutesErrorCode | "geolocation_denied" | "network";
  message: string;
}

export interface UseRoutePlanner {
  status: RoutePlannerStatus;
  candidates: RouteCandidate[];
  selectedIndex: number;
  selected: RouteCandidate | null;
  error: RoutePlannerError | null;
  build: (query: DriveQuery) => Promise<void>;
  select: (index: number) => void;
  reset: () => void;
}

/** Wraps the callback-style geolocation API; rejects with a friendly message. */
function getCurrentPosition(): Promise<LngLat> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) {
      reject(new Error("This browser doesn't support location."));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => resolve([pos.coords.longitude, pos.coords.latitude]),
      (err) =>
        reject(
          new Error(
            err.code === err.PERMISSION_DENIED
              ? "Location access was denied. Allow it, or say where you're starting from."
              : "Couldn't get your location. Try again or name a starting place.",
          ),
        ),
      { enableHighAccuracy: false, timeout: 10_000, maximumAge: 60_000 },
    );
  });
}

export function useRoutePlanner(): UseRoutePlanner {
  const [status, setStatus] = useState<RoutePlannerStatus>("idle");
  const [candidates, setCandidates] = useState<RouteCandidate[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [error, setError] = useState<RoutePlannerError | null>(null);
  const requestIdRef = useRef(0);

  const reset = useCallback(() => {
    requestIdRef.current += 1;
    setStatus("idle");
    setCandidates([]);
    setSelectedIndex(0);
    setError(null);
  }, []);

  const build = useCallback(async (query: DriveQuery) => {
    const requestId = ++requestIdRef.current;
    setError(null);
    setCandidates([]);

    let origin: LngLat | null = null;
    if (query.start.kind === "current_location") {
      setStatus("locating");
      try {
        origin = await getCurrentPosition();
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        setError({ code: "geolocation_denied", message: err instanceof Error ? err.message : String(err) });
        setStatus("error");
        return;
      }
    }
    if (requestId !== requestIdRef.current) return;

    setStatus("routing");
    try {
      const response = await fetch("/api/routes/curate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query, origin, limit: 3 }),
      });
      const payload = (await response.json()) as CurateRoutesResponse;
      if (requestId !== requestIdRef.current) return;

      if (payload.ok) {
        setCandidates(payload.candidates);
        setSelectedIndex(0);
        setStatus("success");
      } else {
        setError(payload.error);
        setStatus("error");
      }
    } catch (err) {
      if (requestId !== requestIdRef.current) return;
      setError({ code: "network", message: err instanceof Error ? err.message : "Couldn't reach the routing engine." });
      setStatus("error");
    }
  }, []);

  const select = useCallback((index: number) => setSelectedIndex(index), []);

  return {
    status,
    candidates,
    selectedIndex,
    selected: candidates[selectedIndex] ?? null,
    error,
    build,
    select,
    reset,
  };
}
