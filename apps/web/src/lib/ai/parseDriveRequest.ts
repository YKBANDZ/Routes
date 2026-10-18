/**
 * parseDriveRequest — the AI curation engine's first stage.
 *
 * Takes the driver's free text + smart tags and asks Claude to produce a
 * `DriveQuery` using structured outputs. Structured outputs grammar-constrain
 * the model to our JSON schema, and the SDK's `.parse()` helper validates the
 * reply against the Zod schema, so by the time this function returns a
 * `DriveQuery` it is guaranteed to be well-formed and typed.
 *
 * Why structured outputs rather than a forced tool call: the current Opus
 * models reject forced `tool_choice`, and we want JSON back, not a tool
 * invocation. Structured outputs are the supported path for "give me this
 * exact shape".
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { zodOutputFormat } from "@anthropic-ai/sdk/helpers/zod";

import { AI_MOCK_MODE, DRIVE_PARSER_MODEL, getAnthropicClient } from "./client";
import { mockParseDriveRequest } from "./mockParser";
import { DRIVE_PARSER_SYSTEM_PROMPT, buildDriveParserUserMessage } from "./prompts";
import {
  DriveQuerySchema,
  type ParseDriveErrorCode,
  type ParseDriveRequest,
  type ParseDriveResponse,
} from "@routes/shared";

/** Structured-output format derived once from the Zod schema. */
const DRIVE_QUERY_FORMAT = zodOutputFormat(DriveQuerySchema);

/** Convenience for building the error envelope. */
function fail(code: ParseDriveErrorCode, message: string): ParseDriveResponse {
  return { ok: false, error: { code, message } };
}

/**
 * Parse a drive request into a DriveQuery.
 *
 * Never throws: every failure mode is mapped to a typed error envelope so the
 * route handler can pick an HTTP status and the UI can pick copy.
 */
export async function parseDriveRequest(req: ParseDriveRequest): Promise<ParseDriveResponse> {
  if (req.prompt.length === 0 && req.tags.length === 0) {
    return fail("empty_request", "Type where you'd like to go or tap a few tags first.");
  }

  const startedAt = Date.now();

  if (AI_MOCK_MODE) {
    return {
      ok: true,
      query: mockParseDriveRequest(req),
      meta: { model: "mock", mock: true, latency_ms: Date.now() - startedAt },
    };
  }

  const client = getAnthropicClient();
  const userMessage = buildDriveParserUserMessage(req);

  // One retry covers the rare case where the model emits JSON that passes the
  // grammar but fails a Zod refinement (e.g. a number outside min/max).
  const MAX_ATTEMPTS = 2;
  let lastValidationError: string | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const response = await client.messages.parse({
        model: DRIVE_PARSER_MODEL,
        max_tokens: 4096,
        system: [
          {
            type: "text",
            text: DRIVE_PARSER_SYSTEM_PROMPT,
            // Stable prefix: cache it so repeat requests pay ~10% for the prompt.
            cache_control: { type: "ephemeral" },
          },
        ],
        messages: [{ role: "user", content: userMessage }],
        output_config: {
          format: DRIVE_QUERY_FORMAT,
          // Intent extraction is a shallow task; low effort keeps the UI snappy.
          effort: "low",
        },
      });

      if (response.stop_reason === "refusal") {
        return fail("refusal", "That request couldn't be processed. Try describing the drive differently.");
      }

      if (response.stop_reason === "max_tokens" || response.parsed_output === null) {
        lastValidationError = "The model returned an incomplete drive query.";
        continue;
      }

      return {
        ok: true,
        query: response.parsed_output,
        meta: { model: response.model, mock: false, latency_ms: Date.now() - startedAt },
      };
    } catch (error) {
      // Most specific first. Typed SDK errors are never retried here because
      // the SDK already retried transient ones (429/5xx) internally.
      if (error instanceof Anthropic.AuthenticationError) {
        return fail(
          "no_credentials",
          "The AI service isn't configured. Set ANTHROPIC_API_KEY (or ROUTES_AI_MOCK=true for local dev).",
        );
      }
      if (error instanceof Anthropic.RateLimitError) {
        return fail("rate_limited", "The curator is busy right now. Give it a moment and try again.");
      }
      if (error instanceof Anthropic.APIError) {
        return fail("upstream_error", `AI service error (${error.status ?? "network"}): ${error.message}`);
      }
      if (error instanceof Anthropic.AnthropicError) {
        // Thrown by the zodOutputFormat parser when the JSON fails validation.
        lastValidationError = error.message;
        continue;
      }
      throw error; // Programming error: surface it.
    }
  }

  return fail(
    "validation_failed",
    `The AI reply didn't match the expected drive query after ${MAX_ATTEMPTS} attempts. ${lastValidationError ?? ""}`.trim(),
  );
}
