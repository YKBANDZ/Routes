/**
 * Small shared controls so every screen's buttons, cards and notices match
 * the web app's look (zinc surfaces, amber primary) without repeating styles.
 */
import { type ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { colors, radius, spacing } from "@/lib/theme";

type Tone = "primary" | "secondary" | "ghost" | "danger";

export function Button({
  label,
  onPress,
  tone = "primary",
  busy = false,
  disabled = false,
  icon,
  style,
}: {
  label: string;
  onPress: () => void;
  tone?: Tone;
  busy?: boolean;
  disabled?: boolean;
  icon?: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const off = disabled || busy;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ disabled: off, busy }}
      disabled={off}
      onPress={onPress}
      style={({ pressed }) => [styles.button, toneStyles[tone], off && styles.buttonDisabled, pressed && styles.pressed, style]}
    >
      {busy ? <ActivityIndicator color={tone === "primary" ? colors.accentText : colors.text} /> : icon}
      <Text style={[styles.buttonText, tone === "primary" ? styles.buttonTextPrimary : null, tone === "danger" ? styles.buttonTextDanger : null]}>{label}</Text>
    </Pressable>
  );
}

export function Card({ children, style, tone = "default" }: { children: ReactNode; style?: StyleProp<ViewStyle>; tone?: "default" | "error" | "info" | "success" | "warning" }) {
  return <View style={[styles.card, cardTones[tone], style]}>{children}</View>;
}

export function Notice({ children, tone = "info" }: { children: ReactNode; tone?: "error" | "info" | "success" | "warning" }) {
  return (
    <Card tone={tone} style={styles.notice}>
      <Text style={[styles.noticeText, tone === "error" && { color: colors.danger }, tone === "success" && { color: colors.success }]}>{children}</Text>
    </Card>
  );
}

export function Label({ children }: { children: ReactNode }) {
  return <Text style={styles.label}>{children}</Text>;
}

const styles = StyleSheet.create({
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    height: 44,
    paddingHorizontal: spacing.lg,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  buttonDisabled: { opacity: 0.6 },
  pressed: { opacity: 0.85 },
  buttonText: { color: colors.text, fontWeight: "600", fontSize: 15 },
  buttonTextPrimary: { color: colors.accentText },
  buttonTextDanger: { color: colors.danger },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.lg,
    gap: spacing.md,
  },
  notice: { padding: spacing.md, borderRadius: radius.md },
  noticeText: { color: colors.text, lineHeight: 20, fontSize: 14 },
  label: { color: colors.textFaint, fontSize: 11, letterSpacing: 1.2, textTransform: "uppercase" },
});

const toneStyles: Record<Tone, ViewStyle> = {
  primary: { backgroundColor: colors.accent, borderColor: colors.accent },
  secondary: { backgroundColor: colors.surface, borderColor: colors.border },
  ghost: { backgroundColor: "transparent", borderColor: "transparent" },
  danger: { backgroundColor: "transparent", borderColor: "rgba(251, 113, 133, 0.4)" },
};

const cardTones: Record<NonNullable<Parameters<typeof Card>[0]["tone"]>, ViewStyle> = {
  default: {},
  error: { borderColor: "rgba(251, 113, 133, 0.4)", backgroundColor: "rgba(251, 113, 133, 0.1)" },
  info: { borderColor: "rgba(125, 211, 252, 0.3)", backgroundColor: "rgba(125, 211, 252, 0.08)" },
  success: { borderColor: "rgba(52, 211, 153, 0.4)", backgroundColor: "rgba(52, 211, 153, 0.1)" },
  warning: { borderColor: "rgba(251, 191, 36, 0.5)", backgroundColor: "rgba(251, 191, 36, 0.1)" },
};
