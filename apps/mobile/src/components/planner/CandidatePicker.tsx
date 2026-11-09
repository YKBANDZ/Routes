/**
 * CandidatePicker — the scored route options (the web's picker): distance
 * and time, the Community badge with upvotes and start distance for stored
 * routes, match / fit percentages, the curator's blurb and the metrics line
 * ("twisty 76% · open road 74% · mostly B-roads").
 */
import { Ionicons } from "@expo/vector-icons";
import { Pressable, StyleSheet, Text, View } from "react-native";

import { formatDistance, formatMinutes, type DistanceUnit, type RoadClass, type RouteCandidate, type RouteMetrics, type RouteScore } from "@routes/shared";

import { Label } from "@/components/ui";
import { colors, radius, spacing } from "@/lib/theme";

export interface CandidatePickerProps {
  candidates: RouteCandidate[];
  selectedIndex: number;
  onSelect: (index: number) => void;
  units: DistanceUnit;
}

/** 0 → "north", 45 → "north-east", … */
export function compassLabel(deg: number): string {
  const names = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** The road class carrying most of the route, in UK driver's terms. */
function roadMixLabel(metrics: RouteMetrics): string {
  const labels: Record<RoadClass, string> = {
    motorway: "motorway",
    trunk: "A-roads",
    primary: "A-roads",
    secondary: "B-roads",
    tertiary: "lanes",
    street: "streets",
    service: "streets",
    track: "tracks",
    ferry: "ferry",
    unknown: "mixed roads",
  };
  const merged: Partial<Record<string, number>> = {};
  for (const [cls, share] of Object.entries(metrics.road_class_share) as [RoadClass, number][]) {
    merged[labels[cls]] = (merged[labels[cls]] ?? 0) + share;
  }
  const [top] = Object.entries(merged).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0] ?? ["mixed roads"];
  return top;
}

/** "twisty 76% · open road 74% · mostly A-roads" */
export function scoreLine(score: RouteScore): string {
  const m = score.metrics;
  // Stored community routes carry geometry only (ISSUES #13): no road mix or built-up share to report.
  if (!m.annotated) return `twisty ${Math.round(m.curviness * 100)}% · road mix not measured`;
  return `twisty ${Math.round(m.curviness * 100)}% · open road ${Math.round((1 - m.urban_share) * 100)}% · mostly ${roadMixLabel(m)}`;
}

export function CandidatePicker({ candidates, selectedIndex, onSelect, units }: CandidatePickerProps) {
  if (candidates.length === 0) return null;
  return (
    <View style={styles.wrap} accessibilityLabel="Route options">
      <Label>{candidates.length === 1 ? "Your route" : `${candidates.length} options · tap to compare`}</Label>
      {candidates.map((c, i) => {
        const selected = i === selectedIndex;
        return (
          <Pressable
            key={c.feature.properties.id}
            accessibilityRole="button"
            accessibilityState={{ selected }}
            onPress={() => onSelect(i)}
            style={[styles.card, selected && styles.cardSelected]}
          >
            <View style={styles.headline}>
              <Text style={styles.headlineText}>
                {formatDistance(c.feature.properties.distance_m / 1000, units)} · {formatMinutes(Math.round(c.feature.properties.duration_s / 60))}
              </Text>
              {c.community && (
                <View style={styles.badge}>
                  <Ionicons name="people-outline" size={11} color={colors.info} />
                  <Text style={styles.badgeText}>COMMUNITY</Text>
                </View>
              )}
            </View>
            {c.community && (
              <Text style={styles.title} numberOfLines={1}>
                {c.community.title}
              </Text>
            )}
            <Text style={styles.meta}>
              {c.community
                ? `${c.community.upvote_count} upvotes · starts ${formatDistance(c.community.start_distance_m / 1000, units)} away`
                : c.heading_deg !== null
                  ? `Heads ${compassLabel(c.heading_deg)}`
                  : c.feature.properties.title}{" "}
              · match {Math.round(c.score.total * 100)}% · fit {Math.round(c.fit_score * 100)}%
            </Text>
            {c.blurb && <Text style={styles.blurb}>{c.blurb}</Text>}
            <Text style={styles.scoreLine}>{scoreLine(c.score)}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.sm },
  card: {
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.surface,
    padding: spacing.md,
    gap: 3,
  },
  cardSelected: { borderColor: "rgba(251, 191, 36, 0.7)", backgroundColor: "rgba(251, 191, 36, 0.08)" },
  headline: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  headlineText: { color: colors.text, fontSize: 15, fontWeight: "600" },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: "rgba(125, 211, 252, 0.4)",
    backgroundColor: "rgba(125, 211, 252, 0.1)",
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  badgeText: { color: colors.info, fontSize: 9, letterSpacing: 1 },
  title: { color: colors.text, fontSize: 13 },
  meta: { color: colors.textFaint, fontSize: 11 },
  blurb: { color: colors.text, fontSize: 13, lineHeight: 18, marginTop: 2 },
  scoreLine: { color: colors.textMuted, fontSize: 11 },
});
