/**
 * Plan tab: the AI drive curator on the phone, at parity with the web
 * planner (Phase 3 M2).
 *
 *   prompt + smart tags → POST /api/ai/parse-drive → IntentCard (with the
 *   clarifying loop) → "Build my route" → device location or a named start →
 *   POST /api/routes/curate → CandidatePicker → "Start drive" → the route is
 *   saved (POST /api/routes/save, author = the signed-in driver) and handed
 *   to /drive/<id>. A failed save still starts the drive; the drive screen
 *   retries it (D4).
 */
import { Ionicons } from "@expo/vector-icons";
import { router, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { DEFAULT_UNITS, clarifyingQuestion, plannerErrorTitle, summariseCandidate, type DriveQuery, type RouteCandidate } from "@routes/shared";

import { CandidatePicker } from "@/components/planner/CandidatePicker";
import { IntentCard } from "@/components/planner/IntentCard";
import { SmartTagChips } from "@/components/SmartTagChips";
import { Button, Card, Notice } from "@/components/ui";
import { useDrivePlanner } from "@/hooks/useDrivePlanner";
import { useRoutePlanner } from "@/hooks/useRoutePlanner";
import { useCurrentUser } from "@/lib/auth/session";
import { newSessionId, stashCandidate } from "@/lib/drive/handoff";
import { saveCandidate } from "@/lib/routes/saveClient";
import { colors, radius, spacing } from "@/lib/theme";

const EXAMPLE_PROMPTS: readonly string[] = [
  "A 1-hour coastal loop with lots of twisty corners, avoiding motorways",
  "Peaceful sunrise cruise through forest roads, back in time for breakfast",
  "Two hours of mountain passes from Macclesfield, want views",
];

export default function PlanScreen() {
  const insets = useSafeAreaInsets();
  const me = useCurrentUser();
  const units = me.status === "signed_in" ? me.user.units : DEFAULT_UNITS;
  const { state, setPrompt, toggleTag, submit, answerClarification, cancel, reset: resetIntent, canSubmit } = useDrivePlanner(units);
  const routing = useRoutePlanner();
  const isLoading = state.status === "loading";
  const isRouting = routing.status === "locating" || routing.status === "routing";

  const reset = useCallback(() => {
    routing.reset();
    resetIntent();
  }, [routing, resetIntent]);
  const submitAll = useCallback(() => {
    routing.reset();
    return submit();
  }, [routing, submit]);
  // An answer re-parses the intent, so routes built from the old one are stale.
  const answer = useCallback(
    (question: string, text: string) => {
      routing.reset();
      void answerClarification(question, text);
    },
    [routing, answerClarification],
  );

  const [startingDrive, setStartingDrive] = useState(false);
  const startDrive = useCallback(
    async (candidate: RouteCandidate, query: DriveQuery) => {
      if (startingDrive) return;
      setStartingDrive(true);
      const prompt = state.prompt;
      const model = state.result?.model ?? "";
      const saved = await saveCandidate(candidate, query, prompt, model);
      const id = stashCandidate(candidate, query.avoid, {
        query,
        offered: routing.candidates.map(summariseCandidate),
        chosen_index: Math.max(0, routing.candidates.indexOf(candidate)),
        session_id: newSessionId(),
        route_id: saved.id,
        pending_save: saved.error !== null && candidate.source === "generated" ? { prompt, model, error: saved.error } : null,
      });
      setStartingDrive(false);
      router.push({ pathname: "/drive/[routeId]", params: { routeId: id } });
    },
    [routing.candidates, startingDrive, state.prompt, state.result],
  );

  // Headless simulator aid (development bundles only): `?dev_prompt=<text>` types
  // and sends the prompt on launch, `&dev_build=1` then builds the route. Combined
  // with EXPO_PUBLIC_DEV_START this exercises the whole flow without a tap.
  // `&dev_start=1` then presses Start drive on the first candidate.
  const dev = useLocalSearchParams<{ dev_prompt?: string; dev_build?: string; dev_start?: string }>();
  const devStage = useRef<"idle" | "typed" | "sent" | "built" | "started">("idle");
  useEffect(() => {
    if (!__DEV__ || !dev.dev_prompt) return;
    if (devStage.current === "idle") {
      devStage.current = "typed";
      setPrompt(dev.dev_prompt);
    } else if (devStage.current === "typed" && state.prompt === dev.dev_prompt && state.status === "idle") {
      devStage.current = "sent";
      void submit();
    } else if (devStage.current === "sent" && state.status === "success" && state.result && dev.dev_build === "1") {
      devStage.current = "built";
      void routing.build(state.result.query);
    } else if (devStage.current === "built" && routing.status === "success" && routing.selected && state.result && dev.dev_start === "1") {
      devStage.current = "started";
      void startDrive(routing.selected, state.result.query);
    }
  }, [dev.dev_prompt, dev.dev_build, dev.dev_start, state.prompt, state.status, state.result, setPrompt, submit, routing, startDrive]);

  // Bring the route options into view once they arrive (they render below the intent card).
  const scrollRef = useRef<ScrollView>(null);
  useEffect(() => {
    if (routing.status === "success") {
      const timer = setTimeout(() => scrollRef.current?.scrollToEnd({ animated: true }), 150);
      return () => clearTimeout(timer);
    }
  }, [routing.status]);

  const result = state.result;
  const showResult = result && (state.status === "success" || (isLoading && state.clarifications.length > 0));
  const question = result ? clarifyingQuestion(result.query, state.clarifications) : null;
  const selected = routing.selected;

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <ScrollView ref={scrollRef} contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.lg }]} keyboardShouldPersistTaps="handled">
        <Text style={styles.eyebrow}>ROUTES</Text>
        <Text style={styles.title}>Don&apos;t know where to drive?</Text>

        <View style={styles.inputCard}>
          <TextInput
            value={state.prompt}
            onChangeText={setPrompt}
            placeholder="Where does the road take you today?"
            placeholderTextColor={colors.textFaint}
            multiline
            maxLength={1000}
            editable={!isLoading}
            style={styles.input}
            accessibilityLabel="Describe your drive"
          />
          <View style={styles.inputActions}>
            <Text style={styles.tagCount}>{state.selectedTagIds.length > 0 ? `${state.selectedTagIds.length} tag${state.selectedTagIds.length === 1 ? "" : "s"} selected` : ""}</Text>
            {isLoading ? (
              <Button label="Cancel" tone="secondary" onPress={cancel} style={styles.smallButton} />
            ) : (
              (result || state.prompt || state.selectedTagIds.length > 0) && (
                <Pressable accessibilityRole="button" accessibilityLabel="Start over" onPress={reset} style={styles.iconButton}>
                  <Ionicons name="refresh" size={18} color={colors.textMuted} />
                </Pressable>
              )
            )}
            <Button
              label={isLoading ? "Curating" : "Plan drive"}
              onPress={() => void submitAll()}
              disabled={!canSubmit}
              busy={isLoading}
              style={styles.smallButton}
              icon={<Ionicons name="send" size={14} color={colors.accentText} />}
            />
          </View>
        </View>

        <SmartTagChips selectedTagIds={state.selectedTagIds} onToggle={toggleTag} disabled={isLoading} />

        {state.status === "idle" && !result && (
          <View style={{ gap: spacing.sm }}>
            <Text style={styles.tryLabel}>TRY ONE OF THESE</Text>
            {EXAMPLE_PROMPTS.map((example) => (
              <Pressable key={example} accessibilityRole="button" onPress={() => setPrompt(example)} style={styles.example}>
                <Text style={styles.exampleText}>“{example}”</Text>
              </Pressable>
            ))}
          </View>
        )}

        {isLoading && !result && (
          <Card style={styles.loadingCard}>
            <ActivityIndicator color={colors.accent} />
            <Text style={styles.loadingText}>Reading the road between the lines…</Text>
          </Card>
        )}

        {state.status === "error" && state.error && (
          <Notice tone="error">
            {plannerErrorTitle(state.error.code)}: {state.error.message}
          </Notice>
        )}

        {showResult && result && (
          <>
            <IntentCard query={result.query} units={units} clarifications={state.clarifications} onAnswer={answer} parsing={isLoading} />

            <CandidatePicker candidates={routing.candidates} selectedIndex={routing.selectedIndex} onSelect={routing.select} units={units} />

            {routing.status === "error" && routing.error && <Notice tone="error">{routing.error.message}</Notice>}

            {selected && !isRouting && (
              <>
                <Button
                  label={startingDrive ? "Saving your route…" : "Start drive"}
                  busy={startingDrive}
                  onPress={() => void startDrive(selected, result.query)}
                  icon={<Ionicons name="navigate" size={16} color={colors.accentText} />}
                />
                <Text style={styles.note}>
                  {me.status === "signed_in"
                    ? "This drive is saved to My drives. Drives are logged to improve the routing."
                    : "Drives are logged anonymously to improve the routing. Sign in (Account tab) to find this drive again later."}
                </Text>
              </>
            )}

            <Button
              label={
                routing.status === "locating"
                  ? "Finding where you are…"
                  : routing.status === "routing"
                    ? "Plotting roads…"
                    : routing.candidates.length > 0
                      ? "Try different roads"
                      : question
                        ? "Build anyway"
                        : "Build my route"
              }
              tone={selected ? "secondary" : "primary"}
              busy={isRouting}
              disabled={isLoading}
              onPress={() => void routing.build(result.query)}
              icon={<Ionicons name="git-branch-outline" size={16} color={selected ? colors.text : colors.accentText} />}
            />

            <Text style={styles.footer}>
              Parsed by {result.model} in {result.latencyMs} ms{result.mock ? " · mock mode" : ""}
            </Text>
          </>
        )}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1, backgroundColor: colors.background },
  content: { padding: spacing.lg, gap: spacing.lg, paddingBottom: spacing.xxl * 2 },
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
  inputActions: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  tagCount: { color: colors.textFaint, fontSize: 11, flex: 1 },
  smallButton: { height: 38, paddingHorizontal: spacing.md },
  iconButton: { width: 38, height: 38, borderRadius: 19, borderWidth: 1, borderColor: colors.border, alignItems: "center", justifyContent: "center" },
  tryLabel: { color: colors.textFaint, fontSize: 11, letterSpacing: 1.2 },
  example: { borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: "rgba(24, 24, 27, 0.5)", padding: spacing.md },
  exampleText: { color: colors.textMuted, fontSize: 14, lineHeight: 20 },
  loadingCard: { flexDirection: "row", alignItems: "center", gap: spacing.md },
  loadingText: { color: colors.textMuted },
  note: { color: colors.textFaint, fontSize: 11, textAlign: "center", marginTop: -spacing.sm, lineHeight: 16 },
  footer: { color: colors.textFaint, fontSize: 11 },
});
