/**
 * Root layout: wraps every screen in the dark theme and a safe-area provider.
 * The tabs are the home; sign-in is a modal; auth/callback is where the
 * sign-in deep link (routes://auth/callback) lands.
 */
import { Stack, router, type Href } from "expo-router";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { useEffect } from "react";
import { SafeAreaProvider } from "react-native-safe-area-context";

import { colors } from "@/lib/theme";

// Closes the OAuth sheet cleanly when the app is brought back by the redirect.
WebBrowser.maybeCompleteAuthSession();

/**
 * Development aid for the headless simulator (no Simulator.app on the dev
 * Mac, so nothing can tap the "Open in Routes?" prompt a deep link raises):
 * `EXPO_PUBLIC_DEV_START=/sign-in` in apps/mobile/.env.local opens that
 * screen on launch. Inlined by Metro, so restart it after changing the value.
 * Development bundles only.
 */
const DEV_START = __DEV__ ? process.env.EXPO_PUBLIC_DEV_START?.trim() : undefined;

export default function RootLayout() {
  useEffect(() => {
    if (!DEV_START || !DEV_START.startsWith("/")) return;
    const timer = setTimeout(() => router.push(DEV_START as Href), 300);
    return () => clearTimeout(timer);
  }, []);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.background },
        }}
      >
        <Stack.Screen name="(tabs)" />
        <Stack.Screen name="sign-in" options={{ presentation: "modal" }} />
        <Stack.Screen name="auth/callback" />
        <Stack.Screen name="drive/[routeId]" options={{ presentation: "fullScreenModal", animation: "fade" }} />
      </Stack>
    </SafeAreaProvider>
  );
}
