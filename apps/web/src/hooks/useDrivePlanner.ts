"use client";

/**
 * useDrivePlanner — state machine for the AI Drive Planner.
 *
 * Owns: the typed prompt, the selected smart tags, the request lifecycle
 * (idle → loading → success | error) and cancellation of in-flight requests.
 * The component stays presentational; all transitions live here so they can be
 * unit-tested without rendering.
 */
import { useCallback, useEffect, useReducer, useRef } from "react";

import {
  DEFAULT_REGION,
  DEFAULT_UNITS,
  SINGLE_SELECT_GROUPS,
  getSmartTag,
  type Clarification,
  type DriveQuery,
  type ParseDriveErrorCode,
  type ParseDriveResponse,
} from "@routes/shared";

/* -------------------------------------------------------------------------- */
/*  State                                                                      */
/* -------------------------------------------------------------------------- */

export type PlannerStatus = "idle" | "loading" | "success" | "error";

export interface PlannerError {
  code: ParseDriveErrorCode | "network";
  message: string;
}

export interface PlannerState {
  status: PlannerStatus;
  prompt: string;
  selectedTagIds: string[];
  /** Clarifying questions answered so far (C4); re-sent with every parse. */
  clarifications: Clarification[];
  /** Present after a successful parse. Kept while a new request is loading so the UI can show stale-while-revalidate. */
  result: { query: DriveQuery; model: string; mock: boolean; latencyMs: number } | null;
  error: PlannerError | null;
  /** Monotonic counter so late responses from cancelled requests are ignored. */
  requestId: number;
}

type PlannerAction =
  | { type: "set_prompt"; prompt: string }
  | { type: "toggle_tag"; tagId: string }
  | { type: "clear_tags" }
  | { type: "answer"; clarification: Clarification }
  | { type: "submit"; requestId: number }
  | { type: "succeed"; requestId: number; result: NonNullable<PlannerState["result"]> }
  | { type: "fail"; requestId: number; error: PlannerError }
  | { type: "cancel" }
  | { type: "reset" };

const initialState: PlannerState = {
  status: "idle",
  prompt: "",
  selectedTagIds: [],
  clarifications: [],
  result: null,
  error: null,
  requestId: 0,
};

function reducer(state: PlannerState, action: PlannerAction): PlannerState {
  switch (action.type) {
    case "set_prompt":
      // Editing the request makes earlier answers stale.
      return { ...state, prompt: action.prompt, clarifications: action.prompt === state.prompt ? state.clarifications : [] };

    case "answer":
      return { ...state, clarifications: [...state.clarifications, action.clarification] };

    case "toggle_tag": {
      const tag = getSmartTag(action.tagId);
      if (!tag) return state;
      const isSelected = state.selectedTagIds.includes(tag.id);
      if (isSelected) {
        return { ...state, selectedTagIds: state.selectedTagIds.filter((id) => id !== tag.id) };
      }
      // Single-select groups (e.g. duration) replace any sibling already chosen.
      const withoutSiblings = SINGLE_SELECT_GROUPS.has(tag.group)
        ? state.selectedTagIds.filter((id) => getSmartTag(id)?.group !== tag.group)
        : state.selectedTagIds;
      return { ...state, selectedTagIds: [...withoutSiblings, tag.id] };
    }

    case "clear_tags":
      return { ...state, selectedTagIds: [] };

    case "submit":
      return { ...state, status: "loading", error: null, requestId: action.requestId };

    case "succeed":
      if (action.requestId !== state.requestId) return state; // stale response
      return { ...state, status: "success", result: action.result, error: null };

    case "fail":
      if (action.requestId !== state.requestId) return state; // stale response
      return { ...state, status: "error", error: action.error };

    case "cancel":
      // Bumping requestId guarantees the aborted request's late result is dropped.
      return {
        ...state,
        status: state.result ? "success" : "idle",
        error: null,
        requestId: state.requestId + 1,
      };

    case "reset":
      return { ...initialState, requestId: state.requestId + 1 };

    default:
      return state;
  }
}

/* -------------------------------------------------------------------------- */
/*  Hook                                                                       */
/* -------------------------------------------------------------------------- */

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
  const [state, dispatch] = useReducer(reducer, initialState);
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

  const canSubmit = state.status !== "loading" && (state.prompt.trim().length > 0 || state.selectedTagIds.length > 0);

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
