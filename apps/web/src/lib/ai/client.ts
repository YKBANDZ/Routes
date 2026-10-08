/**
 * Anthropic client singleton + runtime configuration for the AI layer.
 *
 * Server-only: never import this from a client component. The API key is read
 * by the SDK from `ANTHROPIC_API_KEY` (or an `ant auth login` profile); we never
 * pass it explicitly so it cannot leak into bundles.
 */
import "server-only";
import Anthropic from "@anthropic-ai/sdk";

/** Model used for intent parsing. Override with ROUTES_AI_MODEL. */
export const DRIVE_PARSER_MODEL = process.env.ROUTES_AI_MODEL ?? "claude-opus-5-5";

/**
 * When true, the parser returns a deterministic keyword-based result instead of
 * calling Claude. Lets the UI be developed and tested without an API key.
 */
export const AI_MOCK_MODE = process.env.ROUTES_AI_MOCK === "true";

let client: Anthropic | null = null;

/** Lazily constructs the SDK client so a missing key fails per-request, not at import. */
export function getAnthropicClient(): Anthropic {
  if (client === null) {
    client = new Anthropic({
      // Intent parsing is a short request; fail fast rather than hang the UI.
      timeout: 30_000,
      maxRetries: 2,
    });
  }
  return client;
}
