"use client";

/**
 * useDrivePlanner — the AI Drive Planner's hook.
 *
 * The state machine itself (prompt, tags, clarifying exchanges, request
 * lifecycle) is the shared `plannerReducer` in @routes/shared, used by the
 * mobile app too; this hook adds the fetch, cancellation and React wiring.
 */
import { useCallback, useEffect, useReducer, useRef } from "react";

import {
  DEFAULT_REGION,
  DEFAULT_UNITS,
  INITIAL_PLANNER_STATE,
  canSubmitPlanner,
  plannerReducer,
  type Clarification,
  type ParseDriveResponse,
  type PlannerError,
  type PlannerState,
  type PlannerStatus,
} from "@routes/shared";

export type { PlannerError, PlannerState, PlannerStatus };

export interface UseDrivePlanner {
  state: PlannerState;
  setPrompt: (prompt: string) => void;
  toggleTag: (tagId: string) => void;
  clearTags: () => void;
  /** Sends the current prompt + tags to the parser. No-op if nothing to send. */
  submit: () => Promise<void>;
  /** Records the answer to the curator's clarifying question and re-parses with it (C4). */
  answerClarification: (question: string, answer: string) => Promise<void>;
  /** Cancels an in-flight request and returns to idle (keeps the typed prompt). */
  cancel: () => void;
  reset: () => void;
  canSubmit: boolean;
}

export function useDrivePlanner(): UseDrivePlanner {
  const [state, dispatch] = useReducer(plannerReducer, INITIAL_PLANNER_STATE);
  const abortRef = useRef<AbortController | null>(null);

  // Abort any in-flight request if the component unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  const setPrompt = useCallback((prompt: string) => dispatch({ type: "set_prompt", prompt }), []);
  const toggleTag = useCallback((tagId: string) => dispatch({ type: "toggle_tag", tagId }), []);
  const clearTags = useCallback(() => dispatch({ type: "clear_tags" }), []);
  const reset = useCallback(() => {
    abortRef.current?.abort();
    dispatch({ type: "reset" });
  }, []);

  const canSubmit = canSubmitPlanner(state);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: "cancel" });
  }, []);

  /** The parse request itself; `clarifications` is passed explicitly because an answer is dispatched and sent in the same tick. */
  const run = useCallback(async (clarifications: Clarification[]) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    const requestId = state.requestId + 1;
    dispatch({ type: "submit", requestId });

    try {
      const response = await fetch("/api/ai/parse-drive", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          prompt: state.prompt.trim(),
          tags: state.selectedTagIds,
          clarifications,
          context: {
            local_time_iso: new Date().toISOString(),
            units: DEFAULT_UNITS, // Phase 2: read from the signed-in user's profile.
            region: DEFAULT_REGION,
            approx_location: null, // Phase 2: wire in geolocation with consent.
          },
        }),
      });

      const payload = (await response.json()) as ParseDriveResponse;

      if (payload.ok) {
        dispatch({
          type: "succeed",
          requestId,
          result: {
            query: payload.query,
            model: payload.meta.model,
            mock: payload.meta.mock,
            latencyMs: payload.meta.latency_ms,
          },
        });
      } else {
        dispatch({ type: "fail", requestId, error: payload.error });
      }
    } catch (error) {
      if (controller.signal.aborted) return; // user cancelled; state already handled
      dispatch({
        type: "fail",
        requestId,
        error: {
          code: "network",
          message: error instanceof Error ? error.message : "Couldn't reach the curator. Check your connection.",
        },
      });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [state.prompt, state.selectedTagIds, state.requestId]);

  const submit = useCallback(async () => {
    if (!canSubmit) return;
    await run(state.clarifications);
  }, [canSubmit, run, state.clarifications]);

  const answerClarification = useCallback(
    async (question: string, answer: string) => {
      const trimmed = answer.trim();
      if (trimmed.length === 0 || state.status === "loading") return;
      const clarification = { question: question.trim(), answer: trimmed };
      dispatch({ type: "answer", clarification });
      await run([...state.clarifications, clarification]);
    },
    [run, state.clarifications, state.status],
  );

  return { state, setPrompt, toggleTag, clearTags, submit, answerClarification, cancel, reset, canSubmit };
}
