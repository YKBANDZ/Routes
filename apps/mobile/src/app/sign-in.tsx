/**
 * Sign in (Phase 3): Google, Apple, or an email magic link, all through
 * Supabase Auth, same project as the web app. Presented as a modal from
 * the Account tab or from any screen that needs an account.
 */
import { Ionicons } from "@expo/vector-icons";
import { router } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button, Card, Notice } from "@/components/ui";
import { sendMagicLink, signInWithProvider, verifyEmailCode } from "@/lib/auth/session";
import { enabledOAuthProviders, getSupabase, type OAuthProvider } from "@/lib/supabase";
import { colors, radius, spacing } from "@/lib/theme";

type Status = { kind: "idle" } | { kind: "busy"; what: OAuthProvider | "email" | "code" } | { kind: "sent" } | { kind: "error"; message: string };

export default function SignInScreen() {
  const insets = useSafeAreaInsets();
  const configured = getSupabase() !== null;
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [providers, setProviders] = useState<OAuthProvider[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    void enabledOAuthProviders().then((list) => {
      if (!cancelled && list) setProviders(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const done = useCallback(() => {
    if (router.canGoBack()) router.back();
    else router.replace("/(tabs)/account");
  }, []);

  const withProvider = useCallback(
    async (provider: OAuthProvider) => {
      setStatus({ kind: "busy", what: provider });
      const result = await signInWithProvider(provider);
      if (result.ok) done();
      else setStatus({ kind: "error", message: result.message });
    },
    [done],
  );

  const sendLink = useCallback(async () => {
    setStatus({ kind: "busy", what: "email" });
    const result = await sendMagicLink(email);
    setStatus(result.ok ? { kind: "sent" } : { kind: "error", message: result.message });
  }, [email]);

  const submitCode = useCallback(async () => {
    setStatus({ kind: "busy", what: "code" });
    const result = await verifyEmailCode(email, code);
    if (result.ok) done();
    else setStatus({ kind: "error", message: result.message });
  }, [email, code, done]);

  const busy = status.kind === "busy";
  const awaitingEmail = status.kind === "sent" || (status.kind === "busy" && status.what === "code");

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg, paddingBottom: insets.bottom + spacing.xl }]} keyboardShouldPersistTaps="handled">
        <View style={styles.header}>
          <Text style={styles.title}>Sign in</Text>
          <Button label="Close" tone="ghost" onPress={done} icon={<Ionicons name="close" size={18} color={colors.textMuted} />} />
        </View>
        <Text style={styles.subtitle}>Keep your drives, share them, and publish the good ones.</Text>

        {!configured ? (
          <Card>
            <Text style={styles.body}>Sign-in isn&apos;t configured in this build.</Text>
            <Text style={styles.hint}>Set EXPO_PUBLIC_SUPABASE_URL and EXPO_PUBLIC_SUPABASE_ANON_KEY in apps/mobile/.env.local and rebuild.</Text>
          </Card>
        ) : (
          <Card>
            {(providers === null || providers.length > 0) && (
              <>
                {(providers ?? ["google", "apple"]).map((provider) => (
                  <Button
                    key={provider}
                    label={provider === "google" ? "Continue with Google" : "Continue with Apple"}
                    tone="secondary"
                    busy={busy && status.what === provider}
                    disabled={busy}
                    onPress={() => void withProvider(provider)}
                    icon={<Ionicons name={provider === "google" ? "logo-google" : "logo-apple"} size={18} color={colors.text} />}
                  />
                ))}
                <View style={styles.divider}>
                  <View style={styles.dividerLine} />
                  <Text style={styles.dividerText}>OR EMAIL</Text>
                  <View style={styles.dividerLine} />
                </View>
              </>
            )}

            {awaitingEmail ? (
              <>
                <Notice tone="success">Check your email. Open the link we sent to {email.trim()} on this phone to sign in.</Notice>
                <Text style={styles.hint}>If the email shows a code instead, enter it here</Text>
                <TextInput
                  value={code}
                  onChangeText={setCode}
                  placeholder="123456"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="number-pad"
                  textContentType="oneTimeCode"
                  autoComplete="one-time-code"
                  maxLength={8}
                  style={styles.input}
                  accessibilityLabel="Sign-in code"
                />
                <Button label="Use code" busy={busy} disabled={code.replace(/\D/g, "").length < 6} onPress={() => void submitCode()} />
                <Button label="Use a different email" tone="ghost" disabled={busy} onPress={() => setStatus({ kind: "idle" })} />
              </>
            ) : (
              <>
                <TextInput
                  value={email}
                  onChangeText={setEmail}
                  placeholder="you@example.com"
                  placeholderTextColor={colors.textFaint}
                  keyboardType="email-address"
                  textContentType="emailAddress"
                  autoComplete="email"
                  autoCapitalize="none"
                  autoCorrect={false}
                  editable={!busy}
                  style={styles.input}
                  accessibilityLabel="Email address"
                />
                <Button
                  label="Email me a sign-in link"
                  busy={busy && status.what === "email"}
                  disabled={busy || !email.trim()}
                  onPress={() => void sendLink()}
                  icon={<Ionicons name="mail-outline" size={18} color={colors.accentText} />}
                />
              </>
            )}

            {status.kind === "error" && <Notice tone="error">{status.message}</Notice>}

            <Text style={styles.hint}>
              No password. Signing in links the drives you save and the drives you log to your account; you can delete them any time from My drives.
              {providers !== null && providers.length === 0 && " Google and Apple sign-in are coming soon."}
            </Text>
          </Card>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.md },
  header: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  title: { color: colors.text, fontSize: 28, fontWeight: "600", letterSpacing: -0.5 },
  subtitle: { color: colors.textMuted, fontSize: 15, lineHeight: 21, marginBottom: spacing.sm },
  body: { color: colors.text, fontSize: 15 },
  hint: { color: colors.textFaint, fontSize: 12, lineHeight: 18 },
  divider: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  dividerLine: { flex: 1, height: StyleSheet.hairlineWidth, backgroundColor: colors.border },
  dividerText: { color: colors.textFaint, fontSize: 10, letterSpacing: 1.5 },
  input: {
    height: 46,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.background,
    paddingHorizontal: spacing.md,
    color: colors.text,
    fontSize: 16,
  },
});
