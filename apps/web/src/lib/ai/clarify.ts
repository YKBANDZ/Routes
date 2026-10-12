/**
 * Clarifying-question loop (C4), the pure part.
 *
 * The parser is single-shot: every answer is appended to the request's
 * `clarifications` and the whole thing is parsed again. This module decides
 * when to ask and what to ask when the model lowered its confidence without
 * offering a question of its own.
 */
import { CLARIFY_BELOW_CONFIDENCE, type Clarification, type DriveQuery } from "@routes/shared";

/** After this many answers the planner stops asking and routes with defaults. */
export const MAX_CLARIFICATIONS = 2;

/** Asked when confidence is low but the model gave no question. */
export const FALLBACK_QUESTION = "What matters most for this drive: how long you have, where you're starting, or the kind of roads?";

/** Should the UI ask before routing? */
export function needsClarification(query: DriveQuery, clarifications: readonly Clarification[]): boolean {
  if (clarifications.length >= MAX_CLARIFICATIONS) return false;
  return query.clarifying_question !== null || query.confidence < CLARIFY_BELOW_CONFIDENCE;
}

/** The question to show, if any. Never repeats one the driver already answered. */
export function clarifyingQuestion(query: DriveQuery, clarifications: readonly Clarification[]): string | null {
  if (!needsClarification(query, clarifications)) return null;
  const fromModel = query.clarifying_question?.trim();
  const asked = new Set(clarifications.map((c) => c.question.trim().toLowerCase()));
  if (fromModel && !asked.has(fromModel.toLowerCase())) return fromModel;
  return asked.has(FALLBACK_QUESTION.toLowerCase()) ? null : FALLBACK_QUESTION;
}
