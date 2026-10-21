/**
 * The AI drive planner's state machine (Phase 1, shared in Phase 3): the
 * typed prompt, the selected smart tags, the clarifying exchanges (C4) and the
 * parse request lifecycle. Pure reducer, no React: the web app's
 * `useDrivePlanner` and the mobile app's hook of the same name both wrap it,
 * so the two planners cannot drift.
 */
import { SINGLE_SELECT_GROUPS, getSmartTag } from "./smart-tags";
import type { Clarification, DriveQuery, ParseDriveErrorCode } from "./drive-query";

export type PlannerStatus = "idle" | "loading" | "success" | "error";

export interface PlannerError {
  code: ParseDriveErrorCode | "network";
  message: string;
}

export interface PlannerResult {
  query: DriveQuery;
  model: string;
  mock: boolean;
  latencyMs: number;
}

export interface PlannerState {
  status: PlannerStatus;
  prompt: string;
  selectedTagIds: string[];
  /** Clarifying questions answered so far (C4); re-sent with every parse. */
  clarifications: Clarification[];
  /** Present after a successful parse. Kept while a new request is loading so the UI can show stale-while-revalidate. */
  result: PlannerResult | null;
  error: PlannerError | null;
  /** Monotonic counter so late responses from cancelled requests are ignored. */
  requestId: number;
}

export type PlannerAction =
  | { type: "set_prompt"; prompt: string }
  | { type: "toggle_tag"; tagId: string }
  | { type: "clear_tags" }
  | { type: "answer"; clarification: Clarification }
  | { type: "submit"; requestId: number }
  | { type: "succeed"; requestId: number; result: PlannerResult }
  | { type: "fail"; requestId: number; error: PlannerError }
  | { type: "cancel" }
  | { type: "reset" };

export const INITIAL_PLANNER_STATE: PlannerState = {
  status: "idle",
  prompt: "",
  selectedTagIds: [],
  clarifications: [],
  result: null,
  error: null,
  requestId: 0,
};

export function plannerReducer(state: PlannerState, action: PlannerAction): PlannerState {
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
      return { ...INITIAL_PLANNER_STATE, requestId: state.requestId + 1 };

    default:
      return state;
  }
}

/** Whether there is anything to send: a prompt or at least one tag, and no request in flight. */
export function canSubmitPlanner(state: PlannerState): boolean {
  return state.status !== "loading" && (state.prompt.trim().length > 0 || state.selectedTagIds.length > 0);
}

/** Human-friendly title per parse error code (shared copy). */
export function plannerErrorTitle(code: string): string {
  switch (code) {
    case "empty_request":
      return "Nothing to plan yet";
    case "no_credentials":
      return "AI not configured";
    case "rate_limited":
      return "Curator is busy";
    case "refusal":
      return "Couldn't process that";
    case "network":
      return "Connection problem";
    default:
      return "Something went wrong";
  }
}
