/**
 * DriveMap — the Mapbox map of the active drive (the web RouteMap's
 * fullscreen variant on @rnmapbox/maps): the route as casing + line with the
 * driven part dimmed through a `line-gradient` (D4), the dashed guide back
 * onto the route (D3), the driver's arrow, and a heading-up camera that
 * follows the driver until a gesture takes over (Recentre resumes).
 */
import { Camera, LineLayer, MapView, MarkerView, ShapeSource } from "@rnmapbox/maps";
import { useEffect, useRef, useState, type ComponentRef } from "react";
import { StyleSheet, Text, View } from "react-native";

import { UK_CENTER, UK_DEFAULT_ZOOM, type LineStringGeometry, type RouteFeature } from "@routes/shared";

import type { DriveFix } from "@/hooks/useDrivePosition";
import { MAPBOX_CONFIGURED, Mapbox } from "@/lib/map/mapbox";
import { colors } from "@/lib/theme";

const ROUTE_COLOR = "#fbbf24";
/** The part of the route already driven: still visibly the route, clearly behind the driver. */
const DRIVEN_COLOR = "#6b7280";
/** Camera while following: close enough to read the next bend, tilted so the road ahead fills the screen. */
const FOLLOW_ZOOM = 16;
const FOLLOW_PITCH = 55;
/** Share of the viewport kept above the driver so the road ahead gets the space. */
const LOOK_AHEAD_SHARE = 0.45;

export interface DriveMapProps {
  route: RouteFeature;
  /** The dashed line back onto the route, or null. */
  guide: LineStringGeometry | null;
  /** Share of the route already driven, 0..1. */
  progress: number;
  fix: DriveFix | null;
  /** Camera and arrow bearing, degrees. */
  heading: number;
  following: boolean;
  /** A drag or pinch: the driver wants to look around. */
  onGesture: () => void;
  /** Viewport height, to keep the driver in the lower part of the screen. */
  height: number;
}

export function DriveMap({ route, guide, progress, fix, heading, following, onGesture, height }: DriveMapProps) {
  const cameraRef = useRef<ComponentRef<typeof Camera>>(null);
  const [ready, setReady] = useState(false);
  const [mapBearing, setMapBearing] = useState(0);
  const fitted = useRef(false);

  // Fit the whole route once the style has loaded, until the first fix arrives.
  useEffect(() => {
    if (!ready || fitted.current || fix) return;
    fitted.current = true;
    const coords = route.geometry.coordinates;
    let west = Infinity, south = Infinity, east = -Infinity, north = -Infinity;
    for (const [lng, lat] of coords) {
      west = Math.min(west, lng);
      east = Math.max(east, lng);
      south = Math.min(south, lat);
      north = Math.max(north, lat);
    }
    cameraRef.current?.fitBounds([east, north], [west, south], 48, 0);
  }, [ready, route, fix]);

  // Heading-up camera: driver in the lower part of the screen, road ahead above.
  useEffect(() => {
    if (!ready || !fix || !following) return;
    cameraRef.current?.setCamera({
      centerCoordinate: fix.position,
      heading,
      pitch: FOLLOW_PITCH,
      zoomLevel: FOLLOW_ZOOM,
      padding: { paddingTop: Math.round(height * LOOK_AHEAD_SHARE), paddingBottom: 0, paddingLeft: 0, paddingRight: 0 },
      animationDuration: 900,
      animationMode: "easeTo",
    });
  }, [ready, fix, heading, following, height]);

  if (!MAPBOX_CONFIGURED) {
    return (
      <View style={styles.missing}>
        <Text style={styles.missingText}>Set EXPO_PUBLIC_MAPBOX_TOKEN in apps/mobile/.env.local to show the map.</Text>
      </View>
    );
  }

  // A step at exactly 0 would be rejected (stops must be ascending from the first output), so start a hair above it.
  const stop = Math.min(1, Math.max(1e-4, progress));

  return (
    <MapView
      style={StyleSheet.absoluteFill}
      styleURL={Mapbox.StyleURL.Dark}
      logoEnabled={false}
      attributionEnabled
      attributionPosition={{ bottom: 150, right: 8 }}
      scaleBarEnabled={false}
      compassEnabled={false}
      onDidFinishLoadingMap={() => setReady(true)}
      onCameraChanged={(state) => {
        setMapBearing(state.properties.heading);
        if (state.gestures.isGestureActive) onGesture();
      }}
    >
      <Camera ref={cameraRef} defaultSettings={{ centerCoordinate: UK_CENTER, zoomLevel: UK_DEFAULT_ZOOM }} />

      <ShapeSource id="route" shape={route} lineMetrics>
        <LineLayer id="route-casing" style={{ lineColor: "#0b0d10", lineWidth: 9, lineOpacity: 0.9, lineCap: "round", lineJoin: "round" }} />
        <LineLayer
          id="route-line"
          style={{ lineWidth: 5, lineCap: "round", lineJoin: "round", lineGradient: ["step", ["line-progress"], DRIVEN_COLOR, stop, ROUTE_COLOR] }}
        />
      </ShapeSource>

      <ShapeSource id="guide" shape={guide ? { type: "Feature", geometry: guide, properties: {} } : { type: "FeatureCollection", features: [] }}>
        <LineLayer id="guide-line" style={{ lineColor: "#fde68a", lineWidth: 4, lineDasharray: [1.5, 2], lineCap: "round", lineJoin: "round" }} />
      </ShapeSource>

      {fix && (
        <MarkerView coordinate={fix.position} allowOverlap>
          <View style={[styles.arrow, { transform: [{ rotate: `${heading - mapBearing}deg` }] }]}>
            <View style={styles.arrowHead} />
          </View>
        </MarkerView>
      )}
    </MapView>
  );
}

const styles = StyleSheet.create({
  missing: { position: "absolute", top: 0, left: 0, right: 0, bottom: 0, alignItems: "center", justifyContent: "center", padding: 32, backgroundColor: colors.background },
  missingText: { color: colors.textFaint, textAlign: "center", fontSize: 12 },
  arrow: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: "rgba(11, 13, 16, 0.85)",
    borderWidth: 2,
    borderColor: ROUTE_COLOR,
    alignItems: "center",
    justifyContent: "center",
  },
  arrowHead: {
    width: 0,
    height: 0,
    borderLeftWidth: 8,
    borderRightWidth: 8,
    borderBottomWidth: 16,
    borderLeftColor: "transparent",
    borderRightColor: "transparent",
    borderBottomColor: ROUTE_COLOR,
    marginTop: -4,
  },
});
