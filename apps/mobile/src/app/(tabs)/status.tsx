/**
 * Status tab: proves the phone can reach the API and shows what is configured
 * server-side. Becomes the Profile tab after sign-in lands (Phase 2 E2).
 */
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { getHealth, type HealthResponse } from "@/lib/api";
import { API_URL, APP_VERSION } from "@/lib/config";
import { colors, radius, spacing } from "@/lib/theme";

type State = { kind: "loading" } | { kind: "ok"; health: HealthResponse } | { kind: "error"; message: string };

export default function StatusScreen() {
  const insets = useSafeAreaInsets();
  const [state, setState] = useState<State>({ kind: "loading" });

  // `tick` re-runs the fetch effect; bumping it is the only synchronous state
  // change, so the effect itself only sets state once the network replies.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getHealth()
      .then((health) => {
        if (!cancelled) setState({ kind: "ok", health });
      })
      .catch((error: unknown) => {
        if (!cancelled) setState({ kind: "error", message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const refresh = useCallback(() => {
    setState({ kind: "loading" });
    setTick((t) => t + 1);
  }, []);

  return (
    <View style={[styles.container, { paddingTop: insets.top + spacing.lg }]}>
      <Text style={styles.title}>Status</Text>

      <Row label="App version" value={APP_VERSION} />
      <Row label="API" value={API_URL} />

      {state.kind === "loading" && <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.lg }} />}

      {state.kind === "error" && (
        <View style={styles.errorCard}>
          <Text style={styles.errorTitle}>Can&apos;t reach the API</Text>
          <Text style={styles.errorBody}>{state.message}</Text>
          <Text style={styles.errorBody}>
            Is `npm run dev` running on your Mac, and is the phone on the same Wi-Fi? Otherwise set
            EXPO_PUBLIC_API_URL.
          </Text>
        </View>
      )}

      {state.kind === "ok" && (
        <>
          <Row label="AI" value={`${state.health.ai.mode} · ${state.health.ai.model}`} />
          <Row
            label="Database"
            value={state.health.db.status === "ok" ? `ok · PostGIS ${state.health.db.postgis ?? "?"}` : state.health.db.status}
          />
          <Row label="Maps" value={state.health.maps.configured ? "configured" : "unconfigured"} />
          <Row label="Server time" value={new Date(state.health.time).toLocaleTimeString()} />
        </>
      )}

      <Pressable accessibilityRole="button" onPress={refresh} style={styles.button}>
        <Text style={styles.buttonText}>Refresh</Text>
      </Pressable>
    </View>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.rowLabel}>{label}</Text>
      <Text style={styles.rowValue} numberOfLines={2}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: spacing.lg, gap: spacing.sm },
  title: { color: colors.text, fontSize: 26, fontWeight: "600", marginBottom: spacing.sm },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.md,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowLabel: { color: colors.textMuted },
  rowValue: { color: colors.text, flexShrink: 1, textAlign: "right" },
  errorCard: {
    marginTop: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "rgba(251, 113, 133, 0.4)",
    backgroundColor: "rgba(251, 113, 133, 0.1)",
    padding: spacing.md,
    gap: spacing.sm,
  },
  errorTitle: { color: colors.danger, fontWeight: "600" },
  errorBody: { color: colors.textMuted, lineHeight: 20 },
  button: {
    marginTop: spacing.xl,
    alignSelf: "flex-start",
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.sm,
  },
  buttonText: { color: colors.text },
});
