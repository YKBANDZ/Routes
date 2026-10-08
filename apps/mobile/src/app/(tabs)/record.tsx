/**
 * Record tab placeholder. Phase 3 replaces this with the background GPS
 * recorder (expo-location + expo-task-manager). The permission strings and
 * background modes are already declared in app.json so a dev build made now
 * will not need rebuilding for the recorder.
 */
import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, spacing } from "@/lib/theme";

export default function RecordScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.container, { paddingTop: insets.top + spacing.xxl }]}>
      <Ionicons name="radio-button-on-outline" size={48} color={colors.textFaint} />
      <Text style={styles.title}>Record a drive</Text>
      <Text style={styles.body}>
        Background GPS recording with live distance, time and speed arrives in Phase 3.
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", paddingHorizontal: spacing.xl, gap: spacing.md },
  title: { color: colors.text, fontSize: 22, fontWeight: "600" },
  body: { color: colors.textMuted, textAlign: "center", lineHeight: 22 },
});
