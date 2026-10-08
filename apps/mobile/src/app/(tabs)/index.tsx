/**
 * Plan tab: the AI drive curator on the phone.
 *
 * Same contract as the web planner (free text + smart tags → DriveQuery),
 * reusing the shared tag definitions and API types. Kept deliberately plain
 * until the map (Phase 2 B/C) arrives; the result card will become the route
 * preview.
 */
import {
  SINGLE_SELECT_GROUPS,
  formatDistance,
  formatMinutes,
  getSmartTag,
  type DriveQuery,
} from "@routes/shared";
import { useCallback, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { SmartTagChips } from "@/components/SmartTagChips";
import { parseDrive } from "@/lib/api";
import { colors, radius, spacing } from "@/lib/theme";

type Status = "idle" | "loading" | "success" | "error";

export default function PlanScreen() {
  const insets = useSafeAreaInsets();
  const [prompt, setPrompt] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [status, setStatus] = useState<Status>("idle");
  const [query, setQuery] = useState<DriveQuery | null>(null);
  const [error, setError] = useState<string | null>(null);

  const toggleTag = useCallback((tagId: string) => {
    const tag = getSmartTag(tagId);
    if (!tag) return;
    setTags((current) => {
      if (current.includes(tagId)) return current.filter((id) => id !== tagId);
      const base = SINGLE_SELECT_GROUPS.has(tag.group)
        ? current.filter((id) => getSmartTag(id)?.group !== tag.group)
        : current;
      return [...base, tagId];
    });
  }, []);

  const canSubmit = status !== "loading" && (prompt.trim().length > 0 || tags.length > 0);

  const submit = useCallback(async () => {
    if (!canSubmit) return;
    setStatus("loading");
    setError(null);
    try {
      const result = await parseDrive(prompt.trim(), tags);
      if (result.ok) {
        setQuery(result.query);
        setStatus("success");
      } else {
        setError(result.error.message);
        setStatus("error");
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't reach the curator.");
      setStatus("error");
    }
  }, [canSubmit, prompt, tags]);

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg }]}
        keyboardShouldPersistTaps="handled"
      >
        <Text style={styles.eyebrow}>ROUTES</Text>
        <Text style={styles.title}>Don&apos;t know where to drive?</Text>

        <View style={styles.inputCard}>
          <TextInput
            value={prompt}
            onChangeText={setPrompt}
            placeholder="Where does the road take you today?"
            placeholderTextColor={colors.textFaint}
            multiline
            maxLength={1000}
            editable={status !== "loading"}
            style={styles.input}
            accessibilityLabel="Describe your drive"
          />
          <Pressable
            accessibilityRole="button"
            disabled={!canSubmit}
            onPress={submit}
            style={[styles.submit, !canSubmit && styles.submitDisabled]}
          >
            {status === "loading" ? (
              <ActivityIndicator color={colors.accentText} />
            ) : (
              <Text style={styles.submitText}>Plan drive</Text>
            )}
          </Pressable>
        </View>

        <SmartTagChips selectedTagIds={tags} onToggle={toggleTag} disabled={status === "loading"} />

        {status === "error" && error && (
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {status === "success" && query && <ResultCard query={query} />}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

function ResultCard({ query }: { query: DriveQuery }) {
  const duration = query.duration.target_minutes !== null ? formatMinutes(query.duration.target_minutes) : "Flexible";
  const distance = query.distance.target_km !== null ? formatDistance(query.distance.target_km) : "Flexible";
  const chips = [
    ...query.road_archetypes.map((r) => r.type),
    ...query.vibes,
    ...query.avoid.map((a) => `avoid ${a}`),
  ].map((c) => c.replace(/_/g, " "));

  return (
    <View style={styles.resultCard}>
      <Text style={styles.resultSummary}>{query.intent_summary}</Text>
      {query.clarifying_question && <Text style={styles.resultQuestion}>{query.clarifying_question}</Text>}
      <View style={styles.statsRow}>
        <Stat label="Duration" value={duration} />
        <Stat label="Distance" value={distance} />
        <Stat label="Shape" value={query.route_shape.replace(/_/g, " ")} />
      </View>
      {chips.length > 0 && (
        <View style={styles.chipWrap}>
          {chips.map((chip) => (
            <Text key={chip} style={styles.resultChip}>
              {chip}
            </Text>
          ))}
        </View>
      )}
      <Text style={styles.resultFooter}>Route preview arrives with the map (Phase 2).</Text>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label.toUpperCase()}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl },
  eyebrow: { color: colors.accent, fontSize: 11, fontWeight: "600", letterSpacing: 3 },
  title: { color: colors.text, fontSize: 30, fontWeight: "600", letterSpacing: -0.5, marginTop: -spacing.sm },
  inputCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.md,
    gap: spacing.md,
  },
  input: { color: colors.text, fontSize: 16, minHeight: 72, textAlignVertical: "top" },
  submit: {
    alignSelf: "flex-end",
    backgroundColor: colors.accent,
    paddingHorizontal: spacing.lg,
    height: 40,
    borderRadius: radius.pill,
    justifyContent: "center",
    minWidth: 120,
    alignItems: "center",
  },
  submitDisabled: { backgroundColor: colors.surfaceRaised },
  submitText: { color: colors.accentText, fontWeight: "600" },
  errorCard: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: "rgba(251, 113, 133, 0.4)",
    backgroundColor: "rgba(251, 113, 133, 0.1)",
    padding: spacing.md,
  },
  errorText: { color: colors.danger },
  resultCard: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  resultSummary: { color: colors.text, fontSize: 18, lineHeight: 24 },
  resultQuestion: { color: colors.info },
  statsRow: { flexDirection: "row", gap: spacing.sm },
  stat: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
  },
  statLabel: { color: colors.textFaint, fontSize: 10, letterSpacing: 1 },
  statValue: { color: colors.text, fontSize: 14, marginTop: 2 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  resultChip: {
    color: colors.accent,
    borderColor: "rgba(251, 191, 36, 0.4)",
    borderWidth: 1,
    borderRadius: radius.pill,
    paddingHorizontal: 10,
    paddingVertical: 4,
    fontSize: 12,
  },
  resultFooter: { color: colors.textFaint, fontSize: 12 },
});
