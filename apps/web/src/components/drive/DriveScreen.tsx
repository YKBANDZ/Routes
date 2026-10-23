"use client";

/**
 * DriveScreen — the active drive (Phase 2 D1).
 *
 * Full-screen map with the route line, a live GPS arrow, a heading-up camera
 * that follows the driver, and a bottom panel with what is left: distance,
 * time and arrival. The candidate arrives from the planner through
 * sessionStorage (lib/drive/handoff.ts); every fix is snapped to the route
 * by lib/drive/progress.ts, which D2 (turn cues) and D3 (off-route) build on.
 *
 * Dev aid: `?sim=1` (optionally `&speed=<m/s>&from=<metres along>`) plays a
 * fake GPS along the route so the screen can be exercised without a car.
 * Development builds only.
 */
import { useRouter, useSearchParams } from "next/navigation";
import { createElement, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  CornerUpLeft,
  CornerUpRight,
  Crosshair,
  Flag,
  LoaderCircle,
  Navigation,
  RotateCw,
  Satellite,
  Share2,
  Undo2,
  X,
} from "lucide-react";
import type { Map as MapboxMap, Marker } from "mapbox-gl";

import {
  DEFAULT_UNITS,
  formatDistance,
  formatMinutes,
  kmToMiles,
  type DistanceUnit,
  type GetRouteResponse,
  type LineStringGeometry,
  type RejoinGuide,
  type RejoinResponse,
  type RouteStep,
} from "@routes/shared";

import { RouteMap } from "@/components/map/RouteMap";
import { useDrivePosition, type DriveFix, type SimulationOptions } from "@/hooks/useDrivePosition";
import { useCurrentUser } from "@/lib/auth/currentUser";
import { buildCues, formatCueDistance, nextCue, primaryInstruction } from "@/lib/drive/cues";
import { handoffFromSaved, parseStashedHandoff, readStashedCandidate, stashCandidate, type DriveHandoff } from "@/lib/drive/handoff";
import { LATE_SAVE_TIMEOUT_MS, saveCandidate } from "@/lib/routes/saveClient";
import { isRouteId } from "@/lib/routes/saved";
import {
  INITIAL_OFF_ROUTE,
  OFF_ROUTE_M,
  advanceOffRoute,
  canOfferGuide,
  rejoinFor,
  type OffRouteState,
  type Rejoin,
} from "@/lib/drive/offroute";
import { buildTrack, locateOnRoute, pickHeading, type RouteProgress } from "@/lib/drive/progress";
import { summariseCandidate } from "@/lib/telemetry/batcher";
import { DriveLogger, describeDevice, getClientId, newSessionId } from "@/lib/telemetry/driveLogger";
import { cn } from "@/lib/utils/cn";

/** Camera while following: close enough to read the next bend, tilted so the road ahead fills the screen. */
const FOLLOW_ZOOM = 16;
const FOLLOW_PITCH = 55;
/** Share of the viewport kept above the driver so the road ahead gets the space. */
const LOOK_AHEAD_SHARE = 0.45;
/** Within this of the end, with most of the route behind, the drive is done. */
const ARRIVED_WITHIN_M = 60;
/** Default simulated speed: ~45 mph. */
const SIM_SPEED_MPS = 20;

const SIMULATION_ALLOWED = process.env.NODE_ENV !== "production";

export interface DriveScreenProps {
  routeId: string;
  units?: DistanceUnit;
}

type LoadState = { kind: "loading" } | { kind: "missing" } | { kind: "ready"; handoff: DriveHandoff };

type GuideStatus = "idle" | "loading" | "error";

/** The drive screen's own attempt at the save the planner could not finish (D4); null while it is still trying. */
type LateSave = { kind: "saved"; id: string } | { kind: "failed" } | null;

/** sessionStorage never notifies; the snapshot is read once per render. */
const subscribeNever = () => () => {};

export function DriveScreen({ routeId, units = DEFAULT_UNITS }: DriveScreenProps) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const me = useCurrentUser();

  // The candidate lives in sessionStorage, so it can only be read in the
  // browser: the server snapshot is "unknown" and hydration fills it in.
  const stashed = useSyncExternalStore(
    subscribeNever,
    () => readStashedCandidate(routeId),
    () => undefined,
  );
  const stashedHandoff = useMemo(() => (stashed === undefined ? undefined : parseStashedHandoff(stashed)), [stashed]);

  // No stash and a database id (a shared link, a new tab): load the saved
  // route (E1) and stash it so reloads are instant and keep one session.
  const [fetched, setFetched] = useState<{ id: string; handoff: DriveHandoff | null } | null>(null);
  useEffect(() => {
    if (stashedHandoff !== null || !isRouteId(routeId)) return;
    let cancelled = false;
    fetch(`/api/routes/${routeId}`)
      .then((response) => response.json() as Promise<GetRouteResponse>)
      .then((payload) => {
        if (cancelled) return;
        if (!payload.ok) {
          setFetched({ id: routeId, handoff: null });
          return;
        }
        const handoff = handoffFromSaved(payload.route, [summariseCandidate(payload.route.candidate)]);
        stashCandidate(handoff.candidate, handoff.avoid, { ...handoff, session_id: newSessionId() });
        setFetched({ id: routeId, handoff });
      })
      .catch(() => {
        if (!cancelled) setFetched({ id: routeId, handoff: null });
      });
    return () => {
      cancelled = true;
    };
  }, [stashedHandoff, routeId]);

  const load = useMemo<LoadState>(() => {
    if (stashedHandoff === undefined) return { kind: "loading" };
    if (stashedHandoff) return { kind: "ready", handoff: stashedHandoff };
    if (isRouteId(routeId)) {
      if (!fetched || fetched.id !== routeId) return { kind: "loading" };
      return fetched.handoff ? { kind: "ready", handoff: fetched.handoff } : { kind: "missing" };
    }
    return { kind: "missing" };
  }, [stashedHandoff, fetched, routeId]);

  const handoff = load.kind === "ready" ? load.handoff : null;
  const candidate = handoff?.candidate ?? null;
  const track = useMemo(() => (candidate ? buildTrack(candidate.feature) : null), [candidate]);
  // Turn cues (D2): each step's maneuver snapped onto the line once.
  const cues = useMemo(() => (track && candidate ? buildCues(track, candidate.steps) : []), [track, candidate]);

  const simulation = useMemo<SimulationOptions | null>(() => {
    if (!SIMULATION_ALLOWED || !track || searchParams.get("sim") !== "1") return null;
    const speed = Number(searchParams.get("speed"));
    const from = Number(searchParams.get("from"));
    // `detour=<start m>,<length m>,<offset m>` leaves the route for a stretch (D3 testing);
    // a negative offset goes west instead of east.
    const detourParts = (searchParams.get("detour") ?? "").split(",").map(Number);
    const detour =
      detourParts.length === 3 && detourParts.every((n) => Number.isFinite(n)) && detourParts[0] >= 0 && detourParts[1] > 0 && detourParts[2] !== 0
        ? { start_m: detourParts[0], length_m: detourParts[1], offset_m: detourParts[2] }
        : undefined;
    return {
      track,
      speed_mps: Number.isFinite(speed) && speed > 0 ? speed : SIM_SPEED_MPS,
      start_m: Number.isFinite(from) && from > 0 ? from : 0,
      detour,
    };
  }, [track, searchParams]);

  const position = useDrivePosition(simulation);

  // --- Map, marker and camera -------------------------------------------------
  const mapRef = useRef<MapboxMap | null>(null);
  const markerRef = useRef<Marker | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [following, setFollowing] = useState(true);
  const followingRef = useRef(true);
  useEffect(() => {
    followingRef.current = following;
  }, [following]);

  const onMapReady = useCallback((map: MapboxMap) => {
    mapRef.current = map;
    // A drag means the driver (or passenger) wants to look around; stop steering the camera.
    map.on("dragstart", () => setFollowing(false));
    setMapReady(true);
  }, []);

  // Create the arrow marker once the map is up.
  useEffect(() => {
    if (!mapReady) return;
    const map = mapRef.current;
    if (!map) return;
    let cancelled = false;
    void import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled || !mapRef.current) return;
      markerRef.current = new mapboxgl.Marker({
        element: arrowElement(),
        rotationAlignment: "map",
        pitchAlignment: "map",
      });
    });
    return () => {
      cancelled = true;
      markerRef.current?.remove();
      markerRef.current = null;
    };
  }, [mapReady]);

  // --- Progress ---------------------------------------------------------------
  const [progress, setProgress] = useState<RouteProgress | null>(null);
  const progressRef = useRef<RouteProgress | null>(null);
  const lastFixRef = useRef<DriveFix | null>(null);
  const headingRef = useRef(0);
  const [heading, setHeading] = useState(0);

  // --- Off route (D3): say so, point at the way back, never re-route -----------------
  const [offRoute, setOffRoute] = useState<OffRouteState>(INITIAL_OFF_ROUTE);
  const offRouteRef = useRef<OffRouteState>(INITIAL_OFF_ROUTE);
  /** The last fix that was on the line: the countdown and cues freeze here while off route. */
  const lastOnRouteRef = useRef<RouteProgress | null>(null);
  const [rejoin, setRejoin] = useState<Rejoin | null>(null);
  const [guide, setGuide] = useState<RejoinGuide | null>(null);
  const [guideStatus, setGuideStatus] = useState<GuideStatus>("idle");
  const guideRequestRef = useRef(0);

  // Derived before the early returns below so the effects that log them can live here.
  // Before the first fix the driver is at the start, so the depart cue shows.
  const cue = cues.length > 0 ? nextCue(cues, progress?.along_m ?? 0) : null;
  const arrived = progress !== null && progress.remaining_m <= ARRIVED_WITHIN_M && progress.fraction > 0.9;

  // --- Telemetry: one session per drive, events batched to /api/drives ------------
  const loggerRef = useRef<DriveLogger | null>(null);
  const simulated = simulation !== null;
  useEffect(() => {
    if (!handoff || !track) return;
    const candidate = handoff.candidate;
    const logger = new DriveLogger(
      {
        id: handoff.session_id ?? newSessionId(),
        client_id: getClientId(),
        candidate: summariseCandidate(candidate),
        route_id: handoff.route_id,
        offered: handoff.offered,
        chosen_index: handoff.chosen_index,
        query: handoff.query,
        units,
        simulated,
        device: describeDevice(),
        started_at: Date.now(),
      },
      { completedFraction: () => progressRef.current?.fraction ?? null },
    );
    loggerRef.current = logger;
    logger.begin();
    return () => {
      logger.dispose();
      if (loggerRef.current === logger) loggerRef.current = null;
    };
  }, [handoff, track, units, simulated]);

  // --- Late save (D4): the planner gave up waiting; try once more from here -----------
  // Runs after the logger effect above so the planner's failure is logged first.
  const [lateSave, setLateSave] = useState<LateSave>(null);
  const [saveNoticeDismissed, setSaveNoticeDismissed] = useState(false);
  useEffect(() => {
    if (!handoff || !track) return;
    const pending = handoff.pending_save;
    if (!pending || handoff.route_id || !handoff.query || handoff.candidate.source !== "generated") return;
    loggerRef.current?.log({ kind: "save_failed", t: Date.now(), stage: "planner", code: pending.error });
    let cancelled = false;
    void saveCandidate(handoff.candidate, handoff.query, pending.prompt, pending.model, LATE_SAVE_TIMEOUT_MS).then((outcome) => {
      if (cancelled) return;
      if (outcome.id) {
        // Keep the URL's planner id working on reload, with the route attached and nothing left pending.
        stashCandidate(handoff.candidate, handoff.avoid, { ...handoff, route_id: outcome.id, pending_save: null, key: routeId });
        loggerRef.current?.attachRoute(outcome.id);
        setLateSave({ kind: "saved", id: outcome.id });
      } else {
        loggerRef.current?.log({ kind: "save_failed", t: Date.now(), stage: "drive", code: outcome.error ?? "unknown" });
        setLateSave({ kind: "failed" });
      }
    });
    return () => {
      cancelled = true;
    };
  }, [handoff, track, routeId]);

  // Cue changes and arrival are logged from their derived values.
  const cueIndex = cue?.cue.index ?? null;
  const cueType = cue?.cue.step.maneuver_type ?? null;
  const cueDistance = cue?.distance_m ?? null;
  useEffect(() => {
    if (cueIndex === null || cueType === null || cueDistance === null) return;
    loggerRef.current?.log({ kind: "cue", t: Date.now(), index: cueIndex, maneuver_type: cueType, distance_m: Math.round(cueDistance) });
    // Only a change of cue is an event; the distance at that moment is a detail.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cueIndex]);
  useEffect(() => {
    if (arrived) loggerRef.current?.end("arrived", 1);
  }, [arrived]);

  const fix = position.fix;
  useEffect(() => {
    if (!fix || !track) return;
    const snapped = locateOnRoute(track, fix.position, lastOnRouteRef.current ?? progressRef.current);
    const wasOff = offRouteRef.current.status === "off";
    const state = advanceOffRoute(offRouteRef.current, snapped?.off_route_m ?? Infinity, fix.timestamp);
    offRouteRef.current = state;
    setOffRoute(state);

    if (state.status === "off") {
      // Progress stays where the driver left the line; aim at the route ahead.
      setRejoin(rejoinFor(track, fix.position, lastOnRouteRef.current));
    } else if (snapped) {
      progressRef.current = snapped;
      setProgress(snapped);
      if (snapped.off_route_m <= OFF_ROUTE_M) lastOnRouteRef.current = snapped;
      if (wasOff) {
        setRejoin(null);
        setGuide(null);
        setGuideStatus("idle");
        guideRequestRef.current += 1; // drop any guide still in flight
      }
    }

    const logger = loggerRef.current;
    if (logger) {
      if (state.status === "off" && !wasOff) logger.log({ kind: "off_route", t: fix.timestamp, off_m: Math.round(snapped?.off_route_m ?? 0) });
      if (wasOff && state.status !== "off") logger.log({ kind: "on_route", t: fix.timestamp, away_ms: Math.max(0, fix.timestamp - (offRouteRef.current.drifting_since ?? fix.timestamp)) });
      logger.fix({
        kind: "fix",
        t: fix.timestamp,
        lng: fix.position[0],
        lat: fix.position[1],
        acc: fix.accuracy_m,
        hdg: fix.heading,
        spd: fix.speed_mps,
        along: state.status === "off" ? null : (snapped?.along_m ?? null),
        off: snapped?.off_route_m ?? null,
      });
    }

    const h = pickHeading(fix, lastFixRef.current?.position ?? null, headingRef.current);
    headingRef.current = h;
    setHeading(h);
    lastFixRef.current = fix;

    const map = mapRef.current;
    const marker = markerRef.current;
    if (map && marker) {
      marker.setLngLat(fix.position).setRotation(h);
      if (!marker.getElement().isConnected) marker.addTo(map);
      if (followingRef.current) steerCamera(map, fix, h);
    }
  }, [fix, track]);

  const recentre = useCallback(() => {
    setFollowing(true);
    const map = mapRef.current;
    const last = lastFixRef.current;
    if (map && last) steerCamera(map, last, headingRef.current);
  }, []);

  /** "Guide me back": one short Directions leg from here to the rejoin point, drawn as a dashed line. */
  const requestGuide = useCallback(async () => {
    const from = lastFixRef.current?.position;
    const to = rejoin?.target.snapped;
    if (!from || !to || !handoff) return;
    const id = ++guideRequestRef.current;
    setGuideStatus("loading");
    loggerRef.current?.log({ kind: "guide_requested", t: Date.now(), straight_m: Math.round(rejoin.straight_m) });
    try {
      const response = await fetch("/api/routes/rejoin", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from, to, avoid: handoff.avoid }),
      });
      const payload = (await response.json()) as RejoinResponse;
      if (id !== guideRequestRef.current) return;
      if (payload.ok) {
        setGuide(payload.guide);
        setGuideStatus("idle");
        loggerRef.current?.log({ kind: "guide_received", t: Date.now(), distance_m: Math.round(payload.guide.distance_m), duration_s: Math.round(payload.guide.duration_s) });
      } else {
        setGuideStatus("error");
        loggerRef.current?.log({ kind: "guide_failed", t: Date.now(), code: payload.error.code });
      }
    } catch {
      if (id === guideRequestRef.current) {
        setGuideStatus("error");
        loggerRef.current?.log({ kind: "guide_failed", t: Date.now(), code: "network" });
      }
    }
  }, [rejoin, handoff]);

  // --- Keep the screen awake while driving ---------------------------------------
  useWakeLock(load.kind === "ready");

  // --- Share (E1): the saved route's link ------------------------------------------
  const routeId_saved = handoff?.route_id ?? (lateSave?.kind === "saved" ? lateSave.id : null);

  /** Leave the drive: a signed-in driver with a saved route lands on My drives, anyone else on the planner. */
  const endDrive = useCallback(() => {
    loggerRef.current?.end("ended", progressRef.current?.fraction ?? null);
    router.push(me.status === "signed_in" && routeId_saved ? "/me" : "/");
  }, [router, me.status, routeId_saved]);
  const [shared, setShared] = useState<"idle" | "copied" | "failed">("idle");
  const share = useCallback(async () => {
    if (!routeId_saved) return;
    const url = `${window.location.origin}/drive/${routeId_saved}`;
    const title = candidate?.feature.properties.title ?? "A drive on Routes";
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setShared("copied");
      window.setTimeout(() => setShared("idle"), 2000);
    } catch {
      // No share sheet and no clipboard access: show the link to copy by hand.
      setShared("failed");
      window.setTimeout(() => setShared("idle"), 8000);
    }
  }, [routeId_saved, candidate]);

  // --- Render -------------------------------------------------------------------
  if (load.kind === "loading") {
    return (
      <Shell>
        <div className="flex h-full items-center justify-center gap-2 text-sm text-zinc-400">
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
          Loading your route…
        </div>
      </Shell>
    );
  }
  if (load.kind === "missing" || !candidate || !track) {
    return (
      <Shell>
        <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
          <p className="text-base text-zinc-200">This route isn&apos;t available.</p>
          <p className="text-sm text-zinc-500">
            {isRouteId(routeId)
              ? "The link may be wrong, or the route was never saved. Plan a new drive to get going."
              : "Routes you build without saving stay in this tab until you close it. Plan a new drive to get going."}
          </p>
          <button type="button" onClick={endDrive} className="rounded-full bg-amber-400 px-5 py-2.5 text-sm font-semibold text-zinc-950 hover:bg-amber-300">
            Plan a drive
          </button>
        </div>
      </Shell>
    );
  }

  const title = candidate.community?.title ?? candidate.feature.properties.title;
  const isOff = offRoute.status === "off" && rejoin !== null && fix !== null;
  // Straight dashed line to the rejoin point until a guide leg has been fetched.
  const guideLine: LineStringGeometry | null = isOff
    ? (guide?.geometry ?? { type: "LineString", coordinates: [fix.position, rejoin.target.snapped] })
    : null;
  const offerGuide = isOff && canOfferGuide(offRoute, rejoin.straight_m, fix.timestamp);
  const remainingKm = (progress?.remaining_m ?? candidate.feature.properties.distance_m) / 1000;
  const remainingS = progress?.remaining_s ?? candidate.feature.properties.duration_s;
  const speedText = speedLabel(fix?.speed_mps ?? null, units);

  return (
    <Shell>
      <RouteMap route={candidate.feature} guide={guideLine} progress={progress?.fraction ?? 0} locate={false} variant="fullscreen" onReady={onMapReady} />

      {/* Top bar: the next turn (D2), or the route title for routes without steps */}
      <div className="pointer-events-none absolute inset-x-0 top-0 flex items-start justify-between gap-3 p-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        {isOff ? (
          <OffRouteBanner rejoin={rejoin} guide={guide} guideStatus={guideStatus} offer={offerGuide} onGuide={requestGuide} units={units} />
        ) : cue && !arrived ? (
          <CueBanner cue={cue} units={units} />
        ) : (
          <div className="pointer-events-auto min-w-0 rounded-2xl border border-zinc-800 bg-zinc-950/85 px-3 py-2 shadow-lg shadow-black/40 backdrop-blur">
            <div className="truncate text-sm font-medium text-zinc-100">{title}</div>
            {cues.length === 0 && <div className="text-[11px] text-zinc-400">No turn-by-turn for this route · follow the line</div>}
          </div>
        )}
        <div className="flex shrink-0 items-center gap-2">
          {routeId_saved && (
            <button
              type="button"
              onClick={share}
              aria-label={shared === "copied" ? "Link copied" : "Share this drive"}
              title={shared === "copied" ? "Link copied" : shared === "failed" ? "Couldn't copy the link" : "Share this drive"}
              className={cn(
                "pointer-events-auto flex size-11 items-center justify-center rounded-full border bg-zinc-950/85 shadow-lg shadow-black/40 backdrop-blur",
                shared === "copied" ? "border-emerald-400/70 text-emerald-300" : "border-zinc-700 text-zinc-200 hover:border-zinc-500",
              )}
            >
              <Share2 className="size-5" aria-hidden="true" />
            </button>
          )}
          <button
            type="button"
            onClick={endDrive}
            aria-label="End drive"
            className="pointer-events-auto flex size-11 items-center justify-center rounded-full border border-zinc-700 bg-zinc-950/85 text-zinc-200 shadow-lg shadow-black/40 backdrop-blur hover:border-zinc-500"
          >
            <X className="size-5" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Alerts ------------------------------------------------------------- */}
      {shared === "failed" && routeId_saved && (
        <div role="status" className="absolute inset-x-3 top-20 rounded-xl border border-zinc-700 bg-zinc-950/90 px-3 py-2 text-center text-xs text-zinc-200 backdrop-blur">
          Copy this link to share the drive:
          <div className="mt-1 select-all break-all font-mono text-[11px] text-amber-200">{`${window.location.origin}/drive/${routeId_saved}`}</div>
        </div>
      )}
      {position.error && (
        <div role="status" className="absolute inset-x-3 top-20 rounded-xl border border-amber-400/40 bg-amber-400/15 px-3 py-2 text-center text-sm text-amber-100 backdrop-blur">
          {position.error}
        </div>
      )}
      {lateSave?.kind === "failed" && !saveNoticeDismissed && (
        <div role="status" className="absolute inset-x-3 top-20 flex items-start gap-2 rounded-xl border border-zinc-700 bg-zinc-950/90 px-3 py-2 text-xs text-zinc-200 backdrop-blur">
          <span className="flex-1">This drive couldn&apos;t be saved, so it won&apos;t appear in My drives and has no link to share. The drive itself carries on.</span>
          <button type="button" onClick={() => setSaveNoticeDismissed(true)} className="shrink-0 text-zinc-500 hover:text-zinc-300">
            Dismiss
          </button>
        </div>
      )}

      {/* Recentre ----------------------------------------------------------- */}
      {!following && (
        <button
          type="button"
          onClick={recentre}
          className="absolute bottom-36 right-3 flex h-11 items-center gap-2 rounded-full border border-zinc-700 bg-zinc-950/85 px-4 text-sm text-zinc-100 shadow-lg shadow-black/40 backdrop-blur hover:border-zinc-500"
        >
          <Crosshair className="size-4" aria-hidden="true" />
          Recentre
        </button>
      )}

      {/* Bottom panel ------------------------------------------------------- */}
      <div className="absolute inset-x-0 bottom-0 p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div
          aria-live="polite"
          className={cn(
            "rounded-2xl border bg-zinc-950/85 px-4 py-3 shadow-xl shadow-black/50 backdrop-blur",
            isOff ? "border-amber-400/60" : "border-zinc-800",
          )}
        >
          <div className="mb-2 flex items-center justify-between gap-3 text-[11px] text-zinc-400">
            <span className="truncate">{title}</span>
            <span className="flex shrink-0 items-center gap-1.5">
              <Satellite className={cn("size-3", gpsTone(position.status))} aria-hidden="true" />
              {gpsLabel(position.status, fix)}
              {position.status === "simulating" && <span className="rounded-full bg-sky-400/20 px-1.5 text-sky-200">simulated</span>}
            </span>
          </div>
          {arrived ? (
            <div className="flex items-center gap-3">
              <Flag className="size-6 shrink-0 text-amber-300" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <div className="text-lg font-semibold text-zinc-50">You&apos;ve arrived</div>
                <div className="text-xs text-zinc-400">{formatDistance(candidate.feature.properties.distance_m / 1000, units)} driven</div>
              </div>
              <button
                type="button"
                onClick={endDrive}
                className="flex h-11 shrink-0 items-center gap-2 rounded-full bg-amber-400 px-4 text-sm font-semibold text-zinc-950 hover:bg-amber-300"
              >
                End drive
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-3 items-end gap-3">
              <div>
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">Remaining</div>
                <div className="text-2xl font-semibold tabular-nums text-zinc-50">{formatDistance(remainingKm, units)}</div>
              </div>
              <div>
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">Time</div>
                <div className="text-2xl font-semibold tabular-nums text-zinc-50">{formatMinutes(Math.max(1, Math.ceil(remainingS / 60)))}</div>
                <div className="text-[11px] text-zinc-400">arrive {etaLabel(remainingS)}</div>
              </div>
              <div className="text-right">
                <div className="text-[11px] uppercase tracking-wider text-zinc-500">Speed</div>
                <div className="text-2xl font-semibold tabular-nums text-zinc-50">{speedText}</div>
                {isOff && <div className="text-[11px] text-amber-200">off route · {formatCueDistance(rejoin.straight_m, units)}</div>}
              </div>
            </div>
          )}
          {/* Progress bar */}
          <div className="mt-3 h-1 overflow-hidden rounded-full bg-zinc-800">
            <div className="h-full rounded-full bg-amber-400 transition-[width] duration-700" style={{ width: `${Math.round((progress?.fraction ?? 0) * 100)}%` }} />
          </div>
        </div>
      </div>

      {/* Heading readout for screen readers / debugging */}
      <span className="sr-only">Heading {Math.round(heading)} degrees</span>
    </Shell>
  );
}

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                    */
/* -------------------------------------------------------------------------- */

function Shell({ children }: { children: React.ReactNode }) {
  return <div className="fixed inset-0 overflow-hidden bg-zinc-950 text-zinc-50">{children}</div>;
}

/** The next maneuver: icon, distance in sat-nav style, instruction, and the one after when it follows closely. */
function CueBanner({ cue, units }: { cue: NonNullable<ReturnType<typeof nextCue>>; units: DistanceUnit }) {
  return (
    <div
      aria-live="polite"
      className="pointer-events-auto flex min-w-0 flex-1 items-center gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/85 px-3 py-2.5 shadow-lg shadow-black/40 backdrop-blur"
    >
      {createElement(MANEUVER_ICONS[maneuverKind(cue.cue.step)], {
        className: "size-10 shrink-0 text-amber-300",
        strokeWidth: 2.5,
        "aria-hidden": true,
      })}
      <div className="min-w-0 flex-1">
        <div className="text-2xl font-semibold leading-tight tabular-nums text-zinc-50">{formatCueDistance(cue.distance_m, units)}</div>
        <div className="truncate text-sm text-zinc-100">{primaryInstruction(cue.cue.step)}</div>
        {cue.then && (
          <div className="flex items-center gap-1 truncate text-[11px] text-zinc-400">
            then {createElement(MANEUVER_ICONS[maneuverKind(cue.then.step)], { className: "size-3 shrink-0", "aria-hidden": true })}
            <span className="truncate">{primaryInstruction(cue.then.step)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Off route: where the drive is, how far, and (after a while) an offer of a guide leg back. */
function OffRouteBanner({
  rejoin,
  guide,
  guideStatus,
  offer,
  onGuide,
  units,
}: {
  rejoin: Rejoin;
  guide: RejoinGuide | null;
  guideStatus: GuideStatus;
  offer: boolean;
  onGuide: () => void;
  units: DistanceUnit;
}) {
  return (
    <div
      role="alert"
      className="pointer-events-auto flex min-w-0 flex-1 items-center gap-3 rounded-2xl border border-amber-400/60 bg-zinc-950/85 px-3 py-2.5 shadow-lg shadow-black/40 backdrop-blur"
    >
      <Undo2 className="size-10 shrink-0 text-amber-300" strokeWidth={2.5} aria-hidden="true" />
      <div className="min-w-0 flex-1">
        <div className="text-2xl font-semibold leading-tight text-amber-200">Off route</div>
        <div className="truncate text-sm text-zinc-100">
          {guide
            ? `Follow the dashed line · ${formatCueDistance(guide.distance_m, units)} back to your drive`
            : `${formatCueDistance(rejoin.straight_m, units)} from your drive · head back to the line`}
        </div>
        {offer && !guide && (
          <button
            type="button"
            onClick={onGuide}
            disabled={guideStatus === "loading"}
            className="mt-1.5 flex h-9 items-center gap-2 rounded-full bg-amber-400 px-3 text-xs font-semibold text-zinc-950 hover:bg-amber-300 disabled:opacity-70"
          >
            {guideStatus === "loading" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <Navigation className="size-3.5" aria-hidden="true" />}
            {guideStatus === "loading" ? "Finding a way back…" : guideStatus === "error" ? "Couldn't find a way back · try again" : "Guide me back"}
          </button>
        )}
      </div>
    </div>
  );
}

const MANEUVER_ICONS = {
  arrive: Flag,
  depart: Navigation,
  /** UK roundabouts run clockwise. */
  roundabout: RotateCw,
  uturn: Undo2,
  "slight-left": ArrowUpLeft,
  "slight-right": ArrowUpRight,
  left: CornerUpLeft,
  right: CornerUpRight,
  straight: ArrowUp,
} as const;

/** Collapse a Mapbox maneuver type + modifier into one of the icons above. */
function maneuverKind(step: RouteStep): keyof typeof MANEUVER_ICONS {
  const type = step.maneuver_type;
  const modifier = step.modifier ?? "";
  if (type === "arrive") return "arrive";
  if (type === "depart") return "depart";
  if (type.includes("roundabout") || type.includes("rotary")) return "roundabout";
  if (modifier === "uturn") return "uturn";
  if (modifier.includes("slight")) return modifier.includes("left") ? "slight-left" : "slight-right";
  if (modifier.includes("left")) return "left";
  if (modifier.includes("right")) return "right";
  return "straight";
}

/** Heading-up camera: driver in the lower part of the screen, road ahead above. */
function steerCamera(map: MapboxMap, fix: DriveFix, heading: number) {
  const height = map.getContainer().clientHeight;
  map.easeTo({
    center: fix.position,
    bearing: heading,
    zoom: FOLLOW_ZOOM,
    pitch: FOLLOW_PITCH,
    padding: { top: Math.round(height * LOOK_AHEAD_SHARE), bottom: 0, left: 0, right: 0 },
    duration: 900,
    easing: (t) => t,
    essential: true,
  });
}

/** The driver's arrow: a filled chevron pointing up (north) before rotation. */
function arrowElement(): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("aria-hidden", "true");
  el.style.width = "36px";
  el.style.height = "36px";
  el.innerHTML =
    '<svg viewBox="0 0 36 36" width="36" height="36"><circle cx="18" cy="18" r="16" fill="rgba(11,13,16,0.85)" stroke="#fbbf24" stroke-width="2"/><path d="M18 7 L26 25 L18 21 L10 25 Z" fill="#fbbf24"/></svg>';
  return el;
}

function gpsTone(status: string): string {
  switch (status) {
    case "watching":
    case "simulating":
      return "text-emerald-400";
    case "denied":
    case "unavailable":
      return "text-rose-400";
    default:
      return "text-zinc-500";
  }
}

function gpsLabel(status: string, fix: DriveFix | null): string {
  if (status === "denied") return "Location blocked";
  if (status === "unavailable") return "No location support";
  if (!fix) return "Waiting for GPS…";
  return `GPS ±${Math.round(fix.accuracy_m)} m`;
}

function speedLabel(speedMps: number | null, units: DistanceUnit): string {
  if (speedMps === null) return "—";
  const kmh = speedMps * 3.6;
  const value = units === "mi" ? kmToMiles(kmh) : kmh;
  return `${Math.round(value)} ${units === "mi" ? "mph" : "km/h"}`;
}

function etaLabel(remainingS: number): string {
  const eta = new Date(Date.now() + remainingS * 1000);
  return eta.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

/** Hold a screen wake lock while active; re-acquire when the tab comes back. */
function useWakeLock(active: boolean) {
  useEffect(() => {
    if (!active || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let sentinel: WakeLockSentinel | null = null;
    let released = false;
    const acquire = async () => {
      try {
        if (document.visibilityState !== "visible") return;
        sentinel = await navigator.wakeLock.request("screen");
        if (released) await sentinel.release();
      } catch {
        // Low battery or an unsupported platform: the drive still works, the screen may dim.
      }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => {
      released = true;
      document.removeEventListener("visibilitychange", acquire);
      void sentinel?.release();
    };
  }, [active]);
}
