/**
 * Explore tab placeholder. Phase 2 E3 renders the community feed from
 * GET /api/routes (public_route_feed view) here.
 */
import { Ionicons } from "@expo/vector-icons";
import { StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { colors, spacing } from "@/lib/theme";

export default function ExploreScreen() {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.container, { paddingTop: insets.top + spacing.xxl }]}>
      <Ionicons name="compass-outline" size={48} color={colors.textFaint} />
      <Text style={styles.title}>Community routes</Text>
      <Text style={styles.body}>Shared drives, upvotes and “Drive this route” land here once routes can be saved.</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, alignItems: "center", paddingHorizontal: spacing.xl, gap: spacing.md },
  title: { color: colors.text, fontSize: 22, fontWeight: "600" },
  body: { color: colors.textMuted, textAlign: "center", lineHeight: 22 },
});
