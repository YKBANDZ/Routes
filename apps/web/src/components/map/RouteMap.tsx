"use client";

/**
 * RouteMap — the Mapbox GL map used for route previews and (Phase 2 D) the
 * active drive screen.
 *
 * - Loads mapbox-gl lazily inside an effect so the component is safe to
 *   render on the server (Next prerenders the page shell; the map mounts
 *   only in the browser).
 * - Draws the given route as a casing + line pair and fits the viewport to
 *   it. With no route it centres on the driver (GeolocateControl) or the UK.
 * - The public token comes from NEXT_PUBLIC_MAPBOX_TOKEN, inlined at build.
 */
import { UK_CENTER, UK_DEFAULT_ZOOM, bboxOf, type LineStringGeometry, type RouteFeature } from "@routes/shared";
import type { FeatureCollection } from "geojson";
import type { Map as MapboxMap } from "mapbox-gl";
import { useEffect, useRef, useState } from "react";

import { cn } from "@/lib/utils/cn";

import "mapbox-gl/dist/mapbox-gl.css";

const ROUTE_SOURCE = "route";
const ROUTE_CASING_LAYER = "route-casing";
const ROUTE_LINE_LAYER = "route-line";
const GUIDE_SOURCE = "guide";
const GUIDE_LINE_LAYER = "guide-line";
const ROUTE_COLOR = "#fbbf24";
/** The part of the route already driven: still visibly the route, clearly behind the driver. */
const DRIVEN_COLOR = "#6b7280";

export interface RouteMapProps {
  /** Route to draw, or null for an empty map. */
  route?: RouteFeature | null;
  /** A secondary dashed line (D3: the way back onto the route), or null for none. Never fits the view. */
  guide?: LineStringGeometry | null;
  /**
   * Share of the route already driven, 0..1 (D4): that part of the line is
   * drawn dimmed so a road the drive covers twice reads correctly. Leave
   * undefined for previews.
   */
  progress?: number;
  /** Show the "locate me" control and centre on the driver when no route is given. */
  locate?: boolean;
  /**
   * "card" (default): rounded, bordered, zoom buttons. "fullscreen": edge to
   * edge with no chrome but the attribution, for the active drive screen,
   * which drives the camera itself.
   */
  variant?: "card" | "fullscreen";
  /** Tailwind classes for the container (give it a height). */
  className?: string;
  /** Called once the style has loaded and the map is interactive. */
  onReady?: (map: MapboxMap) => void;
}

type MapState = "loading" | "ready" | "missing-token" | "error";

/** Inlined at build time by Next; undefined means the map cannot load. */
const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

export function RouteMap({ route = null, guide = null, progress, locate = true, variant = "card", className, onReady }: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapboxMap | null>(null);
  const [state, setState] = useState<MapState>(() => (MAPBOX_TOKEN ? "loading" : "missing-token"));

  // Keep the latest onReady without re-creating the map when it changes.
  const onReadyRef = useRef(onReady);
  useEffect(() => {
    onReadyRef.current = onReady;
  }, [onReady]);

  // Create the map once.
  useEffect(() => {
    const token = MAPBOX_TOKEN;
    const container = containerRef.current;
    if (!token || !container) return;

    let cancelled = false;
    let map: MapboxMap | null = null;

    void import("mapbox-gl").then(({ default: mapboxgl }) => {
      if (cancelled) return;
      mapboxgl.accessToken = token;
      map = new mapboxgl.Map({
        container,
        style: "mapbox://styles/mapbox/dark-v11",
        center: UK_CENTER,
        zoom: UK_DEFAULT_ZOOM,
        attributionControl: false,
        cooperativeGestures: false,
      });
      mapRef.current = map;

      map.addControl(new mapboxgl.AttributionControl({ compact: true }), "bottom-right");
      if (variant === "card") map.addControl(new mapboxgl.NavigationControl({ showCompass: false }), "top-right");

      if (locate) {
        const geolocate = new mapboxgl.GeolocateControl({
          positionOptions: { enableHighAccuracy: true },
          trackUserLocation: false,
          showUserHeading: true,
        });
        map.addControl(geolocate, "top-right");
        // Centre on the driver once, only when there is nothing else to show.
        map.once("load", () => {
          if (!route) geolocate.trigger();
        });
      }

      map.on("load", () => {
        if (cancelled || !map) return;
        // lineMetrics gives the line layer a `line-progress` (distance along the line) for the driven-part gradient.
        map.addSource(ROUTE_SOURCE, { type: "geojson", data: emptyCollection(), lineMetrics: true });
        map.addLayer({
          id: ROUTE_CASING_LAYER,
          type: "line",
          source: ROUTE_SOURCE,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#0b0d10", "line-width": 9, "line-opacity": 0.9 },
        });
        map.addLayer({
          id: ROUTE_LINE_LAYER,
          type: "line",
          source: ROUTE_SOURCE,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": ROUTE_COLOR, "line-width": 5 },
        });
        map.addSource(GUIDE_SOURCE, { type: "geojson", data: emptyCollection() });
        map.addLayer({
          id: GUIDE_LINE_LAYER,
          type: "line",
          source: GUIDE_SOURCE,
          layout: { "line-cap": "round", "line-join": "round" },
          paint: { "line-color": "#fde68a", "line-width": 4, "line-dasharray": [1.5, 2] },
        });
        setState("ready");
        onReadyRef.current?.(map);
      });

      map.on("error", (event) => {
        // Style/token failures surface here rather than throwing.
        console.error("Mapbox error", event.error);
        setState((s) => (s === "ready" ? s : "error"));
      });
    });

    return () => {
      cancelled = true;
      map?.remove();
      mapRef.current = null;
    };
    // The map is created once; `route`, `locate` and `variant` are read at
    // mount only for the initial set-up, and route updates are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Push route changes into the source and fit the view.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || state !== "ready") return;
    const source = map.getSource(ROUTE_SOURCE);
    if (!source || source.type !== "geojson") return;

    if (!route) {
      source.setData(emptyCollection());
      return;
    }
    source.setData({ type: "FeatureCollection", features: [route] });
    const bbox = bboxOf(route.geometry.coordinates);
    if (bbox) {
      map.fitBounds(
        [
          [bbox[0], bbox[1]],
          [bbox[2], bbox[3]],
        ],
        { padding: 48, duration: 800, maxZoom: 14 },
      );
    }
  }, [route, state]);

  // Dim the driven part of the line (D4). `line-progress` runs 0..1 by distance, as `progress` does.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || state !== "ready" || progress === undefined || !map.getLayer(ROUTE_LINE_LAYER)) return;
    // A step at exactly 0 would be rejected (stops must be ascending from the first output), so start a hair above it.
    const stop = Math.min(1, Math.max(1e-4, progress));
    map.setPaintProperty(ROUTE_LINE_LAYER, "line-gradient", ["step", ["line-progress"], DRIVEN_COLOR, stop, ROUTE_COLOR]);
  }, [progress, state]);

  // The guide line is drawn where it is; the camera is the caller's business.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || state !== "ready") return;
    const source = map.getSource(GUIDE_SOURCE);
    if (!source || source.type !== "geojson") return;
    source.setData(
      guide ? { type: "FeatureCollection", features: [{ type: "Feature", geometry: guide, properties: {} }] } : emptyCollection(),
    );
  }, [guide, state]);

  return (
    <div
      className={cn(
        "overflow-hidden bg-zinc-900",
        // Fullscreen fills its positioned parent; the card sizes itself from className.
        variant === "card" ? "relative rounded-xl border border-zinc-800" : "absolute inset-0",
        className,
      )}
    >
      {/* Inline style: mapbox-gl.css sets `.mapboxgl-map { position: relative }`,
          which would beat a Tailwind `absolute` utility and collapse the height. */}
      <div ref={containerRef} style={{ position: "absolute", inset: 0 }} />

      {state === "loading" && (
        <div className="absolute inset-0 flex items-center justify-center text-xs text-zinc-500">Loading map…</div>
      )}
      {state === "missing-token" && (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-zinc-500">
          Set NEXT_PUBLIC_MAPBOX_TOKEN in apps/web/.env.local to show the map.
        </div>
      )}
      {state === "error" && (
        <div className="absolute inset-0 flex items-center justify-center px-6 text-center text-xs text-rose-300">
          The map couldn&apos;t load. Check the Mapbox token and your connection.
        </div>
      )}
    </div>
  );
}

function emptyCollection(): FeatureCollection {
  return { type: "FeatureCollection", features: [] };
}
