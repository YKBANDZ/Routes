/**
 * writeBlurbs — the curator's second, small Claude call (C3).
 *
 * Given the scored candidates, asks Claude for one line per route using
 * structured outputs (same pattern as parseDriveRequest). Soft-fails: any
 * error, timeout or refusal yields `blurbs: null` and the candidates go out
 * without blurbs, because a missing sentence must never cost the driver
 * their routes.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

import type { BlurbMeta, DriveQuery, RouteCandidate } from "@routes/shared";

import { BLURB_SYSTEM_PROMPT, BlurbsSchema, applyBlurbs, buildBlurbUserMessage, mockBlurbs } from "./blurbPrompts";
import { AI_MOCK_MODE, DRIVE_PARSER_MODEL, getAnthropicClient } from "./client";

const BLURBS_FORMAT = zodOutputFormat(BlurbsSchema);
/** The planner has already taken a few seconds; do not make the driver wait long for prose. */
const BLURB_TIMEOUT_MS = 15_000;

export interface WriteBlurbsResult {
  candidates: RouteCandidate[];
  meta: BlurbMeta;
}

export async function writeBlurbs(query: DriveQuery, candidates: readonly RouteCandidate[]): Promise<WriteBlurbsResult> {
  const startedAt = Date.now();

  if (AI_MOCK_MODE) {
    return {
      candidates: applyBlurbs(candidates, mockBlurbs(candidates)),
      meta: { model: "mock", mock: true, latency_ms: Date.now() - startedAt, ok: true },
    };
  }

  try {
    const response = await getAnthropicClient().messages.parse(
      {
        model: DRIVE_PARSER_MODEL,
        max_tokens: 1024,
        system: [{ type: "text", text: BLURB_SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: buildBlurbUserMessage(query, candidates) }],
        output_config: { format: BLURBS_FORMAT, effort: "low" },
      },
      { timeout: BLURB_TIMEOUT_MS, maxRetries: 0 },
    );

    const ok = response.stop_reason !== "refusal" && response.parsed_output !== null;
    return {
      candidates: applyBlurbs(candidates, ok ? response.parsed_output : null),
      meta: { model: response.model, mock: false, latency_ms: Date.now() - startedAt, ok },
    };
  } catch (error) {
    if (error instanceof Anthropic.AnthropicError || error instanceof Error) {
      console.warn("[blurbs] skipped:", error.message);
      return {
        candidates: applyBlurbs(candidates, null),
        meta: { model: DRIVE_PARSER_MODEL, mock: false, latency_ms: Date.now() - startedAt, ok: false },
      };
    }
    throw error;
  }
}
