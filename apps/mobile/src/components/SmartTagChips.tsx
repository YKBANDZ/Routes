/**
 * Mobile counterpart of the web SmartTagBar. Same tag definitions from
 * @routes/shared, rendered as horizontally scrolling chip rows per group.
 */
import { SMART_TAGS, SMART_TAG_GROUPS } from "@routes/shared";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { colors, radius, spacing } from "@/lib/theme";

interface Props {
  selectedTagIds: readonly string[];
  onToggle: (tagId: string) => void;
  disabled?: boolean;
}

export function SmartTagChips({ selectedTagIds, onToggle, disabled = false }: Props) {
  return (
    <View style={styles.groups}>
      {SMART_TAG_GROUPS.map((group) => (
        <View key={group.id}>
          <View style={styles.groupHeader}>
            <Text style={styles.groupTitle}>{group.title.toUpperCase()}</Text>
            <Text style={styles.groupHint}>{group.hint}</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.row}>
            {SMART_TAGS.filter((t) => t.group === group.id).map((tag) => {
              const selected = selectedTagIds.includes(tag.id);
              return (
                <Pressable
                  key={tag.id}
                  accessibilityRole="button"
                  accessibilityState={{ selected, disabled }}
                  disabled={disabled}
                  onPress={() => onToggle(tag.id)}
                  style={({ pressed }) => [
                    styles.chip,
                    selected && styles.chipSelected,
                    pressed && styles.chipPressed,
                    disabled && styles.chipDisabled,
                  ]}
                >
                  <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{tag.label}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  groups: { gap: spacing.lg },
  groupHeader: { flexDirection: "row", alignItems: "baseline", gap: spacing.sm, marginBottom: spacing.sm },
  groupTitle: { color: colors.textMuted, fontSize: 11, fontWeight: "600", letterSpacing: 1.2 },
  groupHint: { color: colors.textFaint, fontSize: 11 },
  row: { gap: spacing.sm, paddingRight: spacing.lg },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  chipSelected: { borderColor: colors.accent, backgroundColor: "rgba(251, 191, 36, 0.15)" },
  chipPressed: { opacity: 0.8 },
  chipDisabled: { opacity: 0.5 },
  chipText: { color: colors.text, fontSize: 14 },
  chipTextSelected: { color: colors.accent },
});
