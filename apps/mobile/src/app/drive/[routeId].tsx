/**
 * /drive/[routeId] (Phase 3 M2 placeholder): the chosen route as the planner
 * handed it over, or loaded from the API by id. M3 replaces this with the
 * map, the heading-up camera, cues, off-route handling and telemetry.
 */
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, ScrollView, StyleSheet, Text } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DEFAULT_UNITS, formatDistance, formatMinutes, handoffFromSaved, isRouteId, summariseCandidate, type DriveHandoff } from "@routes/shared";

import { Button, Card, Notice } from "@/components/ui";
import { getRoute } from "@/lib/api";
import { useCurrentUser } from "@/lib/auth/session";
import { loadHandoff, newSessionId, stashHandoff } from "@/lib/drive/handoff";
import { colors, spacing } from "@/lib/theme";

type LoadState = { kind: "loading" } | { kind: "missing" } | { kind: "ready"; handoff: DriveHandoff };

export default function DriveScreen() {
  const insets = useSafeAreaInsets();
  const { routeId } = useLocalSearchParams<{ routeId: string }>();
  const me = useCurrentUser();
  const units = me.status === "signed_in" ? me.user.units : DEFAULT_UNITS;
  const stashed = useMemo(() => (routeId ? loadHandoff(routeId) : null), [routeId]);
  const [fetched, setFetched] = useState<LoadState | null>(null);

  // No handoff and a database id (a shared link, "Drive this route"): load the saved route.
  useEffect(() => {
    if (stashed || !routeId || !isRouteId(routeId)) return;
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

  const load: LoadState = stashed ? { kind: "ready", handoff: stashed } : routeId && isRouteId(routeId) ? (fetched ?? { kind: "loading" }) : { kind: "missing" };
  const leave = () => (router.canGoBack() ? router.back() : router.replace("/(tabs)"));

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.xl }]}>
      {load.kind === "loading" && <ActivityIndicator color={colors.accent} />}
      {load.kind === "missing" && (
        <Card>
          <Text style={styles.title}>This route isn&apos;t available.</Text>
          <Text style={styles.body}>The link may be wrong, or the route was never saved. Plan a new drive to get going.</Text>
          <Button label="Plan a drive" onPress={leave} />
        </Card>
      )}
      {load.kind === "ready" && (
        <Card>
          <Text style={styles.title}>{load.handoff.candidate.community?.title ?? load.handoff.candidate.feature.properties.title}</Text>
          <Text style={styles.body}>
            {formatDistance(load.handoff.candidate.feature.properties.distance_m / 1000, units)} ·{" "}
            {formatMinutes(Math.round(load.handoff.candidate.feature.properties.duration_s / 60))} · {load.handoff.candidate.steps.length} turns
          </Text>
          {load.handoff.candidate.blurb && <Text style={styles.body}>{load.handoff.candidate.blurb}</Text>}
          {load.handoff.route_id ? (
            <Text style={styles.hint}>Saved as route {load.handoff.route_id.slice(0, 8)}…</Text>
          ) : load.handoff.pending_save ? (
            <Notice tone="warning">This drive couldn&apos;t be saved ({load.handoff.pending_save.error}); the drive screen will retry.</Notice>
          ) : null}
          <Notice tone="info">The map, turn cues and off-route handling arrive with the drive screen (Phase 3 M3).</Notice>
          <Button label="Back to the planner" tone="secondary" onPress={leave} />
        </Card>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { padding: spacing.lg, gap: spacing.md, backgroundColor: colors.background, flexGrow: 1 },
  title: { color: colors.text, fontSize: 22, fontWeight: "600" },
  body: { color: colors.textMuted, fontSize: 15, lineHeight: 21 },
  hint: { color: colors.textFaint, fontSize: 12 },
});
