/**
 * IntentCard — the parsed DriveQuery read back to the driver (the web's
 * DriveIntentSummary, top half): the one-line echo, the clarifying loop (C4),
 * key stats, where from / to, tag rows and the confidence bar.
 */
import { Ionicons } from "@expo/vector-icons";
import { useState } from "react";
import { StyleSheet, Text, TextInput, View } from "react-native";

import { clarifyingQuestion, formatDistance, formatMinutes, type Clarification, type DistanceUnit, type DriveQuery } from "@routes/shared";

import { Button, Card, Label } from "@/components/ui";
import { colors, radius, spacing } from "@/lib/theme";

export interface IntentCardProps {
  query: DriveQuery;
  units: DistanceUnit;
  clarifications: Clarification[];
  /** Answer the current clarifying question and re-parse. */
  onAnswer: (question: string, answer: string) => void;
  /** True while a re-parse is in flight. */
  parsing: boolean;
}

/** "winding_country_lanes" → "winding country lanes" */
export function humanise(value: string): string {
  return value.replace(/_/g, " ");
}

export function IntentCard({ query, units, clarifications, onAnswer, parsing }: IntentCardProps) {
  const { duration, distance } = query;
  const durationText =
    duration.target_minutes !== null
      ? formatMinutes(duration.target_minutes)
      : duration.min_minutes !== null || duration.max_minutes !== null
        ? `${duration.min_minutes !== null ? formatMinutes(duration.min_minutes) : "?"} – ${duration.max_minutes !== null ? formatMinutes(duration.max_minutes) : "?"}`
        : "Flexible";
  const distanceText =
    distance.target_km !== null
      ? formatDistance(distance.target_km, units)
      : distance.min_km !== null || distance.max_km !== null
        ? `${distance.min_km !== null ? formatDistance(distance.min_km, units) : "?"} – ${distance.max_km !== null ? formatDistance(distance.max_km, units) : "?"}`
        : "Flexible";
  const startText = query.start.kind === "named_place" && query.start.place_query ? query.start.place_query : "Where you are";
  const endText =
    query.end.kind === "named_place" && query.end.place_query ? query.end.place_query : query.end.kind === "same_as_start" ? "Back to start" : "Anywhere";
  const confidencePct = Math.round(query.confidence * 100);
  const question = clarifyingQuestion(query, clarifications);

  return (
    <Card>
      <View style={styles.echoRow}>
        <Ionicons name="sparkles" size={18} color={colors.accent} style={{ marginTop: 3 }} />
        <Text style={styles.echo}>{query.intent_summary}</Text>
      </View>

      {clarifications.length > 0 && (
        <View style={styles.exchanges}>
          {clarifications.map((c) => (
            <Text key={c.question} style={styles.exchange} numberOfLines={2}>
              <Text style={styles.exchangeQuestion}>{c.question} </Text>
              {c.answer}
            </Text>
          ))}
        </View>
      )}
      {question && <ClarifyBox key={question} question={question} onAnswer={onAnswer} busy={parsing} />}

      <View style={styles.statsRow}>
        <Stat label="Duration" value={durationText} />
        <Stat label="Distance" value={distanceText} />
      </View>
      <View style={styles.statsRow}>
        <Stat label="Shape" value={humanise(query.route_shape)} />
        <Stat label="Curviness" value={query.curviness} />
      </View>
      <View style={styles.statsRow}>
        <Stat label="From" value={startText} />
        <Stat label="To" value={endText} />
      </View>

      <ChipRow title="Roads" items={query.road_archetypes.map((r) => r.type)} tone="amber" />
      <ChipRow title="Vibe" items={query.vibes} tone="zinc" />
      <ChipRow title="Avoid" items={query.avoid} tone="red" />
      <ChipRow title="Must include" items={query.must_include} tone="zinc" />

      <View>
        <View style={styles.confidenceHeader}>
          <Label>Confidence</Label>
          <Text style={styles.confidenceValue}>{confidencePct}%</Text>
        </View>
        <View style={styles.bar}>
          <View style={[styles.barFill, { width: `${confidencePct}%`, backgroundColor: confidencePct >= 60 ? colors.accent : colors.info }]} />
        </View>
      </View>
    </Card>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Label>{label}</Label>
      <Text style={styles.statValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function ChipRow({ title, items, tone }: { title: string; items: string[]; tone: "amber" | "zinc" | "red" }) {
  if (items.length === 0) return null;
  return (
    <View style={{ gap: spacing.xs }}>
      <Label>{title}</Label>
      <View style={styles.chipWrap}>
        {items.map((item) => (
          <Text key={item} style={[styles.chip, chipTones[tone]]}>
            {humanise(item)}
          </Text>
        ))}
      </View>
    </View>
  );
}

/** The curator's clarifying question with an answer box (C4). */
function ClarifyBox({ question, onAnswer, busy }: { question: string; onAnswer: (question: string, answer: string) => void; busy: boolean }) {
  const [answer, setAnswer] = useState("");
  const canSend = answer.trim().length > 0 && !busy;
  const send = () => {
    if (!canSend) return;
    onAnswer(question, answer);
    setAnswer("");
  };
  return (
    <Card tone="info" style={styles.clarify}>
      <View style={styles.echoRow}>
        <Ionicons name="help-circle-outline" size={18} color={colors.info} style={{ marginTop: 1 }} />
        <Text style={styles.clarifyQuestion}>{question}</Text>
      </View>
      <View style={styles.clarifyRow}>
        <TextInput
          value={answer}
          onChangeText={setAnswer}
          editable={!busy}
          maxLength={500}
          placeholder="Type your answer…"
          placeholderTextColor={colors.textFaint}
          returnKeyType="send"
          onSubmitEditing={send}
          style={styles.clarifyInput}
          accessibilityLabel="Your answer"
        />
        <Button label="Answer" onPress={send} disabled={!canSend} busy={busy} style={styles.clarifyButton} />
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  echoRow: { flexDirection: "row", gap: spacing.sm, alignItems: "flex-start" },
  echo: { color: colors.text, fontSize: 17, lineHeight: 23, flex: 1 },
  exchanges: { gap: 2 },
  exchange: { color: colors.text, fontSize: 12 },
  exchangeQuestion: { color: colors.textFaint },
  statsRow: { flexDirection: "row", gap: spacing.sm },
  stat: {
    flex: 1,
    backgroundColor: colors.background,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.sm,
    gap: 2,
  },
  statValue: { color: colors.text, fontSize: 14 },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: spacing.xs },
  chip: { borderWidth: 1, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, fontSize: 12 },
  confidenceHeader: { flexDirection: "row", justifyContent: "space-between", marginBottom: spacing.xs },
  confidenceValue: { color: colors.textFaint, fontSize: 11 },
  bar: { height: 6, borderRadius: 3, backgroundColor: colors.surfaceRaised, overflow: "hidden" },
  barFill: { height: "100%", borderRadius: 3 },
  clarify: { padding: spacing.md, gap: spacing.sm },
  clarifyQuestion: { color: colors.info, fontSize: 14, lineHeight: 20, flex: 1 },
  clarifyRow: { flexDirection: "row", gap: spacing.sm, alignItems: "center" },
  clarifyInput: {
    flex: 1,
    height: 40,
    borderRadius: radius.sm,
    borderWidth: 1,
    borderColor: "rgba(125, 211, 252, 0.3)",
    backgroundColor: colors.background,
    paddingHorizontal: spacing.md,
    color: colors.text,
    fontSize: 14,
  },
  clarifyButton: { height: 40, paddingHorizontal: spacing.md },
});

const chipTones = {
  amber: { color: colors.accent, borderColor: "rgba(251, 191, 36, 0.4)", backgroundColor: "rgba(251, 191, 36, 0.1)" },
  zinc: { color: colors.textMuted, borderColor: colors.border, backgroundColor: colors.surface },
  red: { color: colors.danger, borderColor: "rgba(251, 113, 133, 0.4)", backgroundColor: "rgba(251, 113, 133, 0.1)" },
} as const;
