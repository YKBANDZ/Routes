/**
 * /drive/[routeId] — the active drive on the phone (Phase 3 M3), the web
 * DriveScreen on React Native: full-screen Mapbox map with the route, the
 * driver's arrow and a heading-up camera; turn cues (D2); off-route handling
 * with "Guide me back" (D3), never re-routing; the driven part dimmed and
 * "You've arrived" with End drive (D4); drive telemetry (E0) and the late
 * save retry (D4). The pure logic (progress, cues, off-route, batching) is
 * @routes/shared, the same code the web app runs.
 *
 * Dev aid: `?sim=1` (optionally `&speed=<m/s>&from=<m>&detour=<start>,<length>,<offset>`)
 * plays a fake GPS along the route. Development bundles only.
 */
import { Ionicons } from "@expo/vector-icons";
import { useKeepAwake } from "expo-keep-awake";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Pressable, Share, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  DEFAULT_UNITS,
  INITIAL_OFF_ROUTE,
  OFF_ROUTE_M,
  advanceOffRoute,
  buildCues,
  buildTrack,
  canOfferGuide,
  formatCueDistance,
  formatDistance,
  formatMinutes,
  handoffFromSaved,
  isRouteId,
  kmToMiles,
  locateOnRoute,
  nextCue,
  pickHeading,
  primaryInstruction,
  rejoinFor,
  summariseCandidate,
  type DistanceUnit,
  type DriveHandoff,
  type LineStringGeometry,
  type NextCue,
  type OffRouteState,
  type Rejoin,
  type RejoinGuide,
  type RejoinResponse,
  type RouteProgress,
  type RouteStep,
} from "@routes/shared";

import { DriveMap } from "@/components/drive/DriveMap";
import { Button, Card, Notice } from "@/components/ui";
import { useDrivePosition, type DriveFix, type SimulationOptions } from "@/hooks/useDrivePosition";
import { getRoute, request } from "@/lib/api";
import { useCurrentUser } from "@/lib/auth/session";
import { API_URL } from "@/lib/config";
import { loadHandoff, newSessionId, stashHandoff } from "@/lib/drive/handoff";
import { LATE_SAVE_TIMEOUT_MS, saveCandidate } from "@/lib/routes/saveClient";
import { DriveLogger, describeDevice, loadClientId } from "@/lib/telemetry/driveLogger";
import { colors, radius, spacing } from "@/lib/theme";

/** Within this of the end, with most of the route behind, the drive is done. */
const ARRIVED_WITHIN_M = 60;
/** Default simulated speed: ~45 mph. */
const SIM_SPEED_MPS = 20;

type LoadState = { kind: "loading" } | { kind: "missing" } | { kind: "ready"; handoff: DriveHandoff };
type GuideStatus = "idle" | "loading" | "error";
type LateSave = { kind: "saved"; id: string } | { kind: "failed" } | null;

export default function DriveScreen() {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const params = useLocalSearchParams<{ routeId: string; sim?: string; speed?: string; from?: string; detour?: string }>();
  const routeId = params.routeId ?? "";
  const me = useCurrentUser();
  const units: DistanceUnit = me.status === "signed_in" ? me.user.units : DEFAULT_UNITS;

  // --- The route: from the planner's handoff, or loaded by id (a shared link, "Drive this route") ---
  const stashed = useMemo(() => (routeId ? loadHandoff(routeId) : null), [routeId]);
  const [fetched, setFetched] = useState<LoadState | null>(null);
  useEffect(() => {
    if (stashed || !isRouteId(routeId)) return;
    let cancelled = false;
    getRoute(routeId)
      .then((payload) => {
        if (cancelled) return;
        if (!payload.ok) {
          setFetched({ kind: "missing" });
          return;
        }
        const handoff = { ...handoffFromSaved(payload.route, [summariseCandidate(payload.route.candidate)]), session_id: newSessionId() };
        stashHandoff(routeId, handoff);
        setFetched({ kind: "ready", handoff });
      })
      .catch(() => {
        if (!cancelled) setFetched({ kind: "missing" });
      });
    return () => {
      cancelled = true;
    };
  }, [stashed, routeId]);
  const load: LoadState = stashed ? { kind: "ready", handoff: stashed } : isRouteId(routeId) ? (fetched ?? { kind: "loading" }) : { kind: "missing" };
  const handoff = load.kind === "ready" ? load.handoff : null;
  const candidate = handoff?.candidate ?? null;
  const track = useMemo(() => (candidate ? buildTrack(candidate.feature) : null), [candidate]);
  const cues = useMemo(() => (track && candidate ? buildCues(track, candidate.steps) : []), [track, candidate]);

  // --- Simulation (development only) ---
  const simulation = useMemo<SimulationOptions | null>(() => {
    if (!__DEV__ || !track || params.sim !== "1") return null;
    const speed = Number(params.speed);
    const from = Number(params.from);
    const detourParts = (params.detour ?? "").split(",").map(Number);
    const detour =
      detourParts.length === 3 && detourParts.every((n) => Number.isFinite(n)) && detourParts[0] >= 0 && detourParts[1] > 0 && detourParts[2] !== 0
        ? { start_m: detourParts[0], length_m: detourParts[1], offset_m: detourParts[2] }
        : undefined;
    return { track, speed_mps: Number.isFinite(speed) && speed > 0 ? speed : SIM_SPEED_MPS, start_m: Number.isFinite(from) && from > 0 ? from : 0, detour };
  }, [track, params.sim, params.speed, params.from, params.detour]);
  const position = useDrivePosition(simulation, track !== null);
  const fix = position.fix;

  // --- Progress, heading, camera following ---
  const [progress, setProgress] = useState<RouteProgress | null>(null);
  const progressRef = useRef<RouteProgress | null>(null);
  const lastFixRef = useRef<DriveFix | null>(null);
  const headingRef = useRef(0);
  const [heading, setHeading] = useState(0);
  const [following, setFollowing] = useState(true);
  const onGesture = useCallback(() => setFollowing(false), []);
  const recentre = useCallback(() => setFollowing(true), []);

  // --- Off route (D3): say so, point at the way back, never re-route ---
  const [offRoute, setOffRoute] = useState<OffRouteState>(INITIAL_OFF_ROUTE);
  const offRouteRef = useRef<OffRouteState>(INITIAL_OFF_ROUTE);
  const lastOnRouteRef = useRef<RouteProgress | null>(null);
  const [rejoin, setRejoin] = useState<Rejoin | null>(null);
  const [guide, setGuide] = useState<RejoinGuide | null>(null);
  const [guideStatus, setGuideStatus] = useState<GuideStatus>("idle");
  const guideRequestRef = useRef(0);

  // Before the first fix the driver is at the start, so the depart cue shows.
  const cue = cues.length > 0 ? nextCue(cues, progress?.along_m ?? 0) : null;
  const arrived = progress !== null && progress.remaining_m <= ARRIVED_WITHIN_M && progress.fraction > 0.9;

  // --- Telemetry: one session per drive ---
  const loggerRef = useRef<DriveLogger | null>(null);
  const simulated = simulation !== null;
  useEffect(() => {
    if (!handoff || !track) return;
    let cancelled = false;
    let logger: DriveLogger | null = null;
    void loadClientId().then((clientId) => {
      if (cancelled) return;
      logger = new DriveLogger(
        {
          id: handoff.session_id ?? newSessionId(),
          client_id: clientId,
          candidate: summariseCandidate(handoff.candidate),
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
    });
    return () => {
      cancelled = true;
      logger?.dispose();
      if (loggerRef.current === logger) loggerRef.current = null;
    };
  }, [handoff, track, units, simulated]);

  // --- Late save (D4): the planner gave up waiting; try once more from here ---
  const [lateSave, setLateSave] = useState<LateSave>(null);
  const [saveNoticeDismissed, setSaveNoticeDismissed] = useState(false);
  useEffect(() => {
    if (!handoff || !track) return;
    const pending = handoff.pending_save;
    if (!pending || handoff.route_id || !handoff.query || handoff.candidate.source !== "generated") return;
    // TODO(D4, PR #26): log a `save_failed` event (stage "planner", code pending.error) once the event kind is in the shared schema.
    let cancelled = false;
    void saveCandidate(handoff.candidate, handoff.query, pending.prompt, pending.model, LATE_SAVE_TIMEOUT_MS).then((outcome) => {
      if (cancelled) return;
      if (outcome.id) {
        stashHandoff(routeId, { ...handoff, route_id: outcome.id, pending_save: null });
        loggerRef.current?.attachRoute(outcome.id);
        setLateSave({ kind: "saved", id: outcome.id });
      } else {
        // TODO(D4, PR #26): log a `save_failed` event (stage "drive", code outcome.error) once the event kind is in the shared schema.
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

  // --- Every fix: snap, off-route state machine, telemetry, heading ---
  useEffect(() => {
    if (!fix || !track) return;
    const snapped = locateOnRoute(track, fix.position, lastOnRouteRef.current ?? progressRef.current);
    const wasOff = offRouteRef.current.status === "off";
    const state = advanceOffRoute(offRouteRef.current, snapped?.off_route_m ?? Infinity, fix.timestamp);
    offRouteRef.current = state;
    setOffRoute(state);

    if (state.status === "off") {
      setRejoin(rejoinFor(track, fix.position, lastOnRouteRef.current));
    } else if (snapped) {
      progressRef.current = snapped;
      setProgress(snapped);
      if (snapped.off_route_m <= OFF_ROUTE_M) lastOnRouteRef.current = snapped;
      if (wasOff) {
        setRejoin(null);
        setGuide(null);
        setGuideStatus("idle");
        guideRequestRef.current += 1;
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
  }, [fix, track]);

  /** "Guide me back": one short Directions leg from here to the rejoin point, drawn as the dashed line. */
  const requestGuide = useCallback(async () => {
    const from = lastFixRef.current?.position;
    const to = rejoin?.target.snapped;
    if (!from || !to || !handoff) return;
    const id = ++guideRequestRef.current;
    setGuideStatus("loading");
    loggerRef.current?.log({ kind: "guide_requested", t: Date.now(), straight_m: Math.round(rejoin.straight_m) });
    try {
      const payload = await request<RejoinResponse>("/api/routes/rejoin", { method: "POST", body: JSON.stringify({ from, to, avoid: handoff.avoid }) });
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

  // --- Keep the screen awake while driving ---
  useKeepAwake();

  // --- Share and End drive ---
  const savedRouteId = handoff?.route_id ?? (lateSave?.kind === "saved" ? lateSave.id : null);
  const endDrive = useCallback(() => {
    loggerRef.current?.end("ended", progressRef.current?.fraction ?? null);
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)");
  }, []);
  const share = useCallback(async () => {
    if (!savedRouteId) return;
    const url = `${API_URL}/drive/${savedRouteId}`;
    try {
      await Share.share({ title: candidate?.feature.properties.title ?? "A drive on Routes", url, message: url });
    } catch {
      // The share sheet was dismissed or is unavailable; nothing to do.
    }
  }, [savedRouteId, candidate]);

  // --- Render ---
  if (load.kind === "loading") {
    return (
      <View style={styles.centered}>
        <ActivityIndicator color={colors.accent} />
        <Text style={styles.muted}>Loading your route…</Text>
      </View>
    );
  }
  if (load.kind === "missing" || !candidate || !track) {
    return (
      <View style={styles.centered}>
        <Card>
          <Text style={styles.heading}>This route isn&apos;t available.</Text>
          <Text style={styles.muted}>The link may be wrong, or the route was never saved. Plan a new drive to get going.</Text>
          <Button label="Plan a drive" onPress={endDrive} />
        </Card>
      </View>
    );
  }

  const title = candidate.community?.title ?? candidate.feature.properties.title;
  const isOff = offRoute.status === "off" && rejoin !== null && fix !== null;
  const guideLine: LineStringGeometry | null = isOff ? (guide?.geometry ?? { type: "LineString", coordinates: [fix.position, rejoin.target.snapped] }) : null;
  const offerGuide = isOff && canOfferGuide(offRoute, rejoin.straight_m, fix.timestamp);
  const remainingKm = (progress?.remaining_m ?? candidate.feature.properties.distance_m) / 1000;
  const remainingS = progress?.remaining_s ?? candidate.feature.properties.duration_s;

  return (
    <View style={styles.shell}>
      <DriveMap route={candidate.feature} guide={guideLine} progress={progress?.fraction ?? 0} fix={fix} heading={heading} following={following} onGesture={onGesture} height={height} />

      {/* Top bar: the next turn (D2), the off-route banner (D3), or the title */}
      <View style={[styles.top, { paddingTop: insets.top + spacing.sm }]} pointerEvents="box-none">
        <View style={styles.flex}>
          {isOff ? (
            <OffRouteBanner rejoin={rejoin} guide={guide} guideStatus={guideStatus} offer={offerGuide} onGuide={() => void requestGuide()} units={units} />
          ) : cue && !arrived ? (
            <CueBanner cue={cue} units={units} />
          ) : (
            <View style={styles.panel}>
              <Text style={styles.titleText} numberOfLines={1}>
                {title}
              </Text>
              {cues.length === 0 && <Text style={styles.hint}>No turn-by-turn for this route · follow the line</Text>}
            </View>
          )}
        </View>
        <View style={styles.topButtons}>
          {savedRouteId && <RoundButton icon="share-outline" label="Share this drive" onPress={() => void share()} />}
          <RoundButton icon="close" label="End drive" onPress={endDrive} />
        </View>
      </View>

      {/* Alerts */}
      <View style={[styles.alerts, { top: insets.top + 96 }]} pointerEvents="box-none">
        {position.error && <Notice tone="warning">{position.error}</Notice>}
        {lateSave?.kind === "failed" && !saveNoticeDismissed && (
          <Pressable onPress={() => setSaveNoticeDismissed(true)}>
            <Notice tone="info">This drive couldn&apos;t be saved, so it won&apos;t appear in My drives and has no link to share. The drive itself carries on. Tap to dismiss.</Notice>
          </Pressable>
        )}
      </View>

      {/* Recentre */}
      {!following && (
        <Pressable accessibilityRole="button" onPress={recentre} style={[styles.recentre, { bottom: insets.bottom + 150 }]}>
          <Ionicons name="locate-outline" size={16} color={colors.text} />
          <Text style={styles.recentreText}>Recentre</Text>
        </Pressable>
      )}

      {/* Bottom panel */}
      <View style={[styles.bottom, { paddingBottom: insets.bottom + spacing.sm }]} pointerEvents="box-none">
        <View style={[styles.panel, isOff && styles.panelOff]}>
          <View style={styles.panelHeader}>
            <Text style={styles.hint} numberOfLines={1}>
              {title}
            </Text>
            <View style={styles.gps}>
              <Ionicons name="radio-outline" size={11} color={gpsTone(position.status)} />
              <Text style={styles.hint}>{gpsLabel(position.status, fix)}</Text>
              {position.status === "simulating" && <Text style={styles.simBadge}>simulated</Text>}
            </View>
          </View>
          {arrived ? (
            <View style={styles.arrivedRow}>
              <Ionicons name="flag" size={24} color={colors.accent} />
              <View style={styles.flex}>
                <Text style={styles.arrivedTitle}>You&apos;ve arrived</Text>
                <Text style={styles.hint}>{formatDistance(candidate.feature.properties.distance_m / 1000, units)} driven</Text>
              </View>
              <Button label="End drive" onPress={endDrive} style={styles.endButton} />
            </View>
          ) : (
            <View style={styles.stats}>
              <View style={styles.flex}>
                <Text style={styles.statLabel}>REMAINING</Text>
                <Text style={styles.statValue}>{formatDistance(remainingKm, units)}</Text>
              </View>
              <View style={styles.flex}>
                <Text style={styles.statLabel}>TIME</Text>
                <Text style={styles.statValue}>{formatMinutes(Math.max(1, Math.ceil(remainingS / 60)))}</Text>
                <Text style={styles.hint}>arrive {etaLabel(remainingS)}</Text>
              </View>
              <View style={[styles.flex, { alignItems: "flex-end" }]}>
                <Text style={styles.statLabel}>SPEED</Text>
                <Text style={styles.statValue}>{speedLabel(fix?.speed_mps ?? null, units)}</Text>
                {isOff && <Text style={styles.offText}>off route · {formatCueDistance(rejoin.straight_m, units)}</Text>}
              </View>
            </View>
          )}
          <View style={styles.bar}>
            <View style={[styles.barFill, { width: `${Math.round((progress?.fraction ?? 0) * 100)}%` }]} />
          </View>
        </View>
      </View>
    </View>
  );
}

/* -------------------------------------------------------------------------- */
/*  Pieces                                                                     */
/* -------------------------------------------------------------------------- */

function RoundButton({ icon, label, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={styles.round}>
      <Ionicons name={icon} size={22} color={colors.text} />
    </Pressable>
  );
}

/** The next maneuver: icon, distance in sat-nav style, instruction, and the one after when it follows closely. */
function CueBanner({ cue, units }: { cue: NextCue; units: DistanceUnit }) {
  return (
    <View style={[styles.panel, styles.bannerRow]} accessibilityLiveRegion="polite">
      <ManeuverIcon step={cue.cue.step} size={40} />
      <View style={styles.flex}>
        <Text style={styles.bannerDistance}>{formatCueDistance(cue.distance_m, units)}</Text>
        <Text style={styles.bannerText} numberOfLines={1}>
          {primaryInstruction(cue.cue.step)}
        </Text>
        {cue.then && (
          <View style={styles.thenRow}>
            <Text style={styles.hint}>then </Text>
            <ManeuverIcon step={cue.then.step} size={12} muted />
            <Text style={[styles.hint, styles.flex]} numberOfLines={1}>
              {" "}
              {primaryInstruction(cue.then.step)}
            </Text>
          </View>
        )}
      </View>
    </View>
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
    <View style={[styles.panel, styles.panelOff, styles.bannerRow]} accessibilityRole="alert">
      <Ionicons name="return-down-back" size={40} color={colors.accent} />
      <View style={styles.flex}>
        <Text style={[styles.bannerDistance, { color: "#fde68a" }]}>Off route</Text>
        <Text style={styles.bannerText} numberOfLines={2}>
          {guide ? `Follow the dashed line · ${formatCueDistance(guide.distance_m, units)} back to your drive` : `${formatCueDistance(rejoin.straight_m, units)} from your drive · head back to the line`}
        </Text>
        {offer && !guide && (
          <Button
            label={guideStatus === "loading" ? "Finding a way back…" : guideStatus === "error" ? "Couldn't find a way back · try again" : "Guide me back"}
            busy={guideStatus === "loading"}
            onPress={onGuide}
            style={styles.guideButton}
            icon={<Ionicons name="navigate" size={14} color={colors.accentText} />}
          />
        )}
      </View>
    </View>
  );
}

/** Collapse a Mapbox maneuver type + modifier into an icon and rotation. */
function ManeuverIcon({ step, size, muted = false }: { step: RouteStep; size: number; muted?: boolean }) {
  const color = muted ? colors.textMuted : colors.accent;
  const type = step.maneuver_type;
  const modifier = step.modifier ?? "";
  let name: keyof typeof Ionicons.glyphMap = "arrow-up";
  let rotate = 0;
  if (type === "arrive") name = "flag";
  else if (type === "depart") name = "navigate";
  else if (type.includes("roundabout") || type.includes("rotary")) name = "refresh";
  else if (modifier === "uturn") name = "return-down-back";
  else if (modifier.includes("slight")) rotate = modifier.includes("left") ? -35 : 35;
  else if (modifier.includes("left")) name = "arrow-back";
  else if (modifier.includes("right")) name = "arrow-forward";
  return <Ionicons name={name} size={size} color={color} style={rotate ? { transform: [{ rotate: `${rotate}deg` }] } : undefined} />;
}

function gpsTone(status: string): string {
  if (status === "watching" || status === "simulating") return colors.success;
  if (status === "denied" || status === "unavailable") return colors.danger;
  return colors.textFaint;
}

function gpsLabel(status: string, fix: DriveFix | null): string {
  if (status === "denied") return "Location blocked";
  if (status === "unavailable") return "No location";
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
  return `${String(eta.getHours()).padStart(2, "0")}:${String(eta.getMinutes()).padStart(2, "0")}`;
}

const styles = StyleSheet.create({
  shell: { flex: 1, backgroundColor: colors.background },
  flex: { flex: 1, minWidth: 0 },
  centered: { flex: 1, backgroundColor: colors.background, alignItems: "center", justifyContent: "center", padding: spacing.xl, gap: spacing.md },
  muted: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  heading: { color: colors.text, fontSize: 18, fontWeight: "600" },
  top: { position: "absolute", left: 0, right: 0, top: 0, flexDirection: "row", alignItems: "flex-start", gap: spacing.sm, padding: spacing.md },
  topButtons: { flexDirection: "row", gap: spacing.sm },
  round: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "rgba(11, 13, 16, 0.85)",
    alignItems: "center",
    justifyContent: "center",
  },
  panel: {
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "rgba(11, 13, 16, 0.88)",
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm + 2,
    gap: 2,
  },
  panelOff: { borderColor: "rgba(251, 191, 36, 0.6)" },
  bannerRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  bannerDistance: { color: colors.text, fontSize: 26, fontWeight: "600", lineHeight: 30, fontVariant: ["tabular-nums"] },
  bannerText: { color: colors.text, fontSize: 14 },
  thenRow: { flexDirection: "row", alignItems: "center" },
  titleText: { color: colors.text, fontSize: 14, fontWeight: "500" },
  hint: { color: colors.textMuted, fontSize: 11 },
  alerts: { position: "absolute", left: spacing.md, right: spacing.md, gap: spacing.sm },
  recentre: {
    position: "absolute",
    right: spacing.md,
    height: 44,
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    paddingHorizontal: spacing.lg,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: "rgba(11, 13, 16, 0.85)",
  },
  recentreText: { color: colors.text, fontSize: 14 },
  bottom: { position: "absolute", left: 0, right: 0, bottom: 0, padding: spacing.md },
  panelHeader: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: spacing.md, marginBottom: spacing.sm },
  gps: { flexDirection: "row", alignItems: "center", gap: 4 },
  simBadge: { color: colors.info, fontSize: 10, backgroundColor: "rgba(125, 211, 252, 0.2)", borderRadius: radius.pill, paddingHorizontal: 6 },
  stats: { flexDirection: "row", alignItems: "flex-end", gap: spacing.md },
  statLabel: { color: colors.textFaint, fontSize: 10, letterSpacing: 1.2 },
  statValue: { color: colors.text, fontSize: 24, fontWeight: "600", fontVariant: ["tabular-nums"] },
  offText: { color: "#fde68a", fontSize: 11 },
  arrivedRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  arrivedTitle: { color: colors.text, fontSize: 18, fontWeight: "600" },
  endButton: { height: 40, paddingHorizontal: spacing.md },
  guideButton: { height: 36, alignSelf: "flex-start", marginTop: spacing.xs, paddingHorizontal: spacing.md },
  bar: { height: 4, borderRadius: 2, backgroundColor: colors.surfaceRaised, overflow: "hidden", marginTop: spacing.sm },
  barFill: { height: "100%", backgroundColor: colors.accent, borderRadius: 2 },
});
