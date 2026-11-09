/**
 * routes://auth/callback (Phase 3): where a magic link, or the OAuth sheet
 * when it could not be intercepted, lands. The URL's `code` (PKCE),
 * `token_hash` or implicit tokens become a session; then on to Account.
 */
import { useLocalSearchParams, router } from "expo-router";
import { useEffect, useState } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";

import { Button, Notice } from "@/components/ui";
import { completeSignIn } from "@/lib/auth/session";
import { colors, spacing } from "@/lib/theme";

export default function AuthCallbackScreen() {
  const params = useLocalSearchParams<Record<string, string | string[]>>();
  const [error, setError] = useState<string | null>(null);

  // Rebuild the query the link carried; a fragment (implicit flow) survives as plain params too.
  const query = Object.entries(params)
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(Array.isArray(v) ? v[0] : (v ?? ""))}`)
    .join("&");

  useEffect(() => {
    let cancelled = false;
    void completeSignIn(`routes://auth/callback?${query}`).then((result) => {
      if (cancelled) return;
      if (result.ok) router.replace("/(tabs)/account");
      else setError(result.message);
    });
    return () => {
      cancelled = true;
    };
  }, [query]);

  return (
    <View style={styles.container}>
      {error ? (
        <>
          <Notice tone="error">{error}</Notice>
          <Button label="Back to sign in" onPress={() => router.replace("/sign-in")} />
        </>
      ) : (
        <>
          <ActivityIndicator color={colors.accent} />
          <Text style={styles.text}>Signing you in…</Text>
        </>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.background, alignItems: "center", justifyContent: "center", padding: spacing.xl, gap: spacing.lg },
  text: { color: colors.textMuted },
});
