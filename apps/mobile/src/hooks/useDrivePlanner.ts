/**
 * useDrivePlanner (mobile) — the same state machine as the web planner
 * (`plannerReducer` in @routes/shared) over the phone's API client. Owns the
 * prompt, the smart tags, the clarifying exchanges (C4) and request
 * cancellation; the Plan screen only renders.
 */
import { useCallback, useEffect, useReducer, useRef } from "react";

import {
  DEFAULT_REGION,
  DEFAULT_UNITS,
  INITIAL_PLANNER_STATE,
  canSubmitPlanner,
  plannerReducer,
  type Clarification,
  type DistanceUnit,
  type PlannerState,
} from "@routes/shared";

import { parseDrive } from "@/lib/api";

export interface UseDrivePlanner {
  state: PlannerState;
  setPrompt: (prompt: string) => void;
  toggleTag: (tagId: string) => void;
  submit: () => Promise<void>;
  answerClarification: (question: string, answer: string) => Promise<void>;
  cancel: () => void;
  reset: () => void;
  canSubmit: boolean;
}

export function useDrivePlanner(units: DistanceUnit = DEFAULT_UNITS): UseDrivePlanner {
  const [state, dispatch] = useReducer(plannerReducer, INITIAL_PLANNER_STATE);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => () => abortRef.current?.abort(), []);

  const setPrompt = useCallback((prompt: string) => dispatch({ type: "set_prompt", prompt }), []);
  const toggleTag = useCallback((tagId: string) => dispatch({ type: "toggle_tag", tagId }), []);
  const reset = useCallback(() => {
    abortRef.current?.abort();
    dispatch({ type: "reset" });
  }, []);
  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    dispatch({ type: "cancel" });
  }, []);

  const canSubmit = canSubmitPlanner(state);

  const run = useCallback(
    async (clarifications: Clarification[]) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      const requestId = state.requestId + 1;
      dispatch({ type: "submit", requestId });
      try {
        const payload = await parseDrive(state.prompt.trim(), state.selectedTagIds, { units, region: DEFAULT_REGION }, clarifications, controller.signal);
        if (payload.ok) {
          dispatch({
            type: "succeed",
            requestId,
            result: { query: payload.query, model: payload.meta.model, mock: payload.meta.mock, latencyMs: payload.meta.latency_ms },
          });
        } else {
          dispatch({ type: "fail", requestId, error: payload.error });
        }
      } catch (error) {
        if (controller.signal.aborted) return;
        dispatch({
          type: "fail",
          requestId,
          error: { code: "network", message: error instanceof Error ? error.message : "Couldn't reach the curator. Check your connection." },
        });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [state.prompt, state.selectedTagIds, state.requestId, units],
  );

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

  return { state, setPrompt, toggleTag, submit, answerClarification, cancel, reset, canSubmit };
}
