/**
 * useRoutePlanner (mobile) — DriveQuery → candidate routes, mirroring the
 * web hook: asks for the device location only when the query starts from
 * "current location" (expo-location, foreground permission), calls
 * POST /api/routes/curate and exposes the candidates plus the selection.
 */
import * as Location from "expo-location";
import { useCallback, useRef, useState } from "react";

import type { DriveQuery, LngLat, PlanRoutesErrorCode, RouteCandidate } from "@routes/shared";

import { curateRoutes } from "@/lib/api";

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

/** The phone's position, or a friendly error. */
export async function getCurrentPosition(): Promise<LngLat> {
  const permission = await Location.requestForegroundPermissionsAsync();
  if (permission.status !== "granted") {
    throw new Error("Location access was denied. Allow it in Settings, or say where you're starting from.");
  }
  try {
    const position = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced });
    return [position.coords.longitude, position.coords.latitude];
  } catch {
    throw new Error("Couldn't get your location. Try again or name a starting place.");
  }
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
      const payload = await curateRoutes({ query, origin, limit: 3 });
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

  return { status, candidates, selectedIndex, selected: candidates[selectedIndex] ?? null, error, build, select, reset };
}
