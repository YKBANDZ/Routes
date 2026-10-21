/**
 * Account tab (Phase 3): who is signed in, sign in / out, units, and the
 * API status that the old Status tab showed (still useful on a dev build).
 * "My drives" (the saved routes) arrives with the Explore PR.
 */
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { DistanceUnit, MeResponse } from "@routes/shared";

import { Button, Card, Label, Notice } from "@/components/ui";
import { getHealth, request, type HealthResponse } from "@/lib/api";
import { setCurrentUser, signOut, useCurrentUser } from "@/lib/auth/session";
import { API_URL, APP_VERSION } from "@/lib/config";
import { colors, radius, spacing } from "@/lib/theme";

type Health = { kind: "loading" } | { kind: "ok"; health: HealthResponse } | { kind: "error"; message: string };

export default function AccountScreen() {
  const insets = useSafeAreaInsets();
  const me = useCurrentUser();
  const [health, setHealth] = useState<Health>({ kind: "loading" });
  const [notice, setNotice] = useState<string | null>(null);
  // `tick` re-runs the fetch effect; bumping it is the only synchronous state change.
  const [tick, setTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    getHealth()
      .then((h) => {
        if (!cancelled) setHealth({ kind: "ok", health: h });
      })
      .catch((error: unknown) => {
        if (!cancelled) setHealth({ kind: "error", message: error instanceof Error ? error.message : String(error) });
      });
    return () => {
      cancelled = true;
    };
  }, [tick]);

  const refresh = useCallback(() => {
    setHealth({ kind: "loading" });
    setTick((t) => t + 1);
    void me.refresh();
  }, [me]);

  const setUnits = useCallback(async (units: DistanceUnit) => {
    try {
      const payload = await request<MeResponse>("/api/me", { method: "PATCH", body: JSON.stringify({ units }) });
      if (payload.ok && payload.user) setCurrentUser(payload.user);
      else if (!payload.ok) setNotice(payload.error.message);
    } catch {
      setNotice("Couldn't save the units preference. Check the connection.");
    }
  }, []);

  const leave = useCallback(async () => {
    await signOut();
    setNotice("Signed out.");
  }, []);

  return (
    <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg }]}>
      <Text style={styles.title}>Account</Text>

      {me.status === "loading" && <ActivityIndicator color={colors.accent} />}

      {me.status === "anonymous" && (
        <Card>
          <Text style={styles.body}>You&apos;re driving anonymously.</Text>
          <Text style={styles.hint}>Sign in to keep the drives you plan, share them, and publish the good ones. Drives are logged anonymously either way to improve the routing.</Text>
          {me.configured ? (
            <Button label="Sign in" onPress={() => router.push("/sign-in")} icon={<Ionicons name="log-in-outline" size={18} color={colors.accentText} />} />
          ) : (
            <Text style={styles.hint}>Sign-in isn&apos;t configured in this build (EXPO_PUBLIC_SUPABASE_URL / _ANON_KEY).</Text>
          )}
        </Card>
      )}

      {me.status === "signed_in" && (
        <Card>
          <View style={styles.profileRow}>
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{me.user.display_name.slice(0, 1).toUpperCase()}</Text>
            </View>
            <View style={styles.flex}>
              <Text style={styles.body}>{me.user.display_name}</Text>
              <Text style={styles.hint}>@{me.user.handle}</Text>
            </View>
          </View>
          <Label>Units</Label>
          <View style={styles.segment}>
            {(["mi", "km"] as const).map((u) => (
              <Pressable
                key={u}
                accessibilityRole="button"
                accessibilityState={{ selected: me.user.units === u }}
                onPress={() => void setUnits(u)}
                style={[styles.segmentItem, me.user.units === u && styles.segmentSelected]}
              >
                <Text style={[styles.segmentText, me.user.units === u && styles.segmentTextSelected]}>{u === "mi" ? "Miles" : "Kilometres"}</Text>
              </Pressable>
            ))}
          </View>
          <Button label="Sign out" tone="secondary" onPress={() => void leave()} icon={<Ionicons name="log-out-outline" size={18} color={colors.text} />} />
        </Card>
      )}

      {notice && (
        <Pressable onPress={() => setNotice(null)}>
          <Notice tone="info">{notice}</Notice>
        </Pressable>
      )}

      <Label>Status</Label>
      <Card style={styles.statusCard}>
        <Row label="App version" value={APP_VERSION} />
        <Row label="API" value={API_URL} />
        {health.kind === "loading" && <ActivityIndicator color={colors.accent} style={{ marginVertical: spacing.md }} />}
        {health.kind === "error" && (
          <Notice tone="error">
            Can&apos;t reach the API: {health.message}. Is `npm run dev` running on your Mac, and is the phone on the same Wi-Fi? Otherwise set EXPO_PUBLIC_API_URL.
          </Notice>
        )}
        {health.kind === "ok" && (
          <>
            <Row label="AI" value={`${health.health.ai.mode} · ${health.health.ai.model}`} />
            <Row label="Database" value={health.health.db.status === "ok" ? `ok · PostGIS ${health.health.db.postgis ?? "?"}` : health.health.db.status} />
            <Row label="Maps" value={health.health.maps.configured ? "configured" : "unconfigured"} />
            <Row label="Server time" value={new Date(health.health.time).toLocaleTimeString()} />
          </>
        )}
        <Button label="Refresh" tone="secondary" onPress={refresh} style={{ alignSelf: "flex-start", height: 36 }} />
      </Card>
    </ScrollView>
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
  flex: { flex: 1 },
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xxl, gap: spacing.md },
  title: { color: colors.text, fontSize: 26, fontWeight: "600", marginBottom: spacing.xs },
  body: { color: colors.text, fontSize: 16 },
  hint: { color: colors.textMuted, fontSize: 13, lineHeight: 19 },
  profileRow: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  avatar: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center" },
  avatarText: { color: colors.accentText, fontSize: 18, fontWeight: "700" },
  segment: { flexDirection: "row", borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, overflow: "hidden" },
  segmentItem: { flex: 1, paddingVertical: spacing.sm, alignItems: "center" },
  segmentSelected: { backgroundColor: "rgba(251, 191, 36, 0.15)" },
  segmentText: { color: colors.textMuted },
  segmentTextSelected: { color: colors.accent, fontWeight: "600" },
  statusCard: { gap: 0 },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    gap: spacing.md,
    paddingVertical: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  rowLabel: { color: colors.textMuted },
  rowValue: { color: colors.text, flexShrink: 1, textAlign: "right" },
});
