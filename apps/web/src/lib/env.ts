/**
 * Validated server-side environment.
 *
 * Import `env` instead of touching `process.env` directly. Missing or
 * malformed values fail at first use with a readable message rather than
 * surfacing as a confusing runtime error deep in a request.
 *
 * Everything here is optional on purpose: the app must boot with no
 * accounts configured (mock AI, no DB) so the UI can be developed first.
 * Features check for what they need and return a typed "unconfigured" state.
 */
import "server-only";
import { z } from "zod";

import { normalizeDatabaseUrl } from "@/lib/db/normalize-url";
import { supabaseProjectUrl } from "@/lib/supabase/url";

const booleanFromEnv = z
  .union([z.literal("true"), z.literal("false"), z.literal("1"), z.literal("0"), z.literal("")])
  .optional()
  .transform((v) => v === "true" || v === "1");

/**
 * `.env` files routinely contain `KEY=` with nothing after it. Treat that the
 * same as the key being absent, so an optional setting can be left blank
 * without failing validation.
 */
const optionalString = z.preprocess(
  (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
  z.string().min(1).optional(),
);

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),

  // --- AI ---------------------------------------------------------------
  /** Read by the Anthropic SDK itself; validated here only so we can report "unconfigured" cleanly. */
  ANTHROPIC_API_KEY: optionalString,
  ROUTES_AI_MODEL: z.string().min(1).default("claude-opus-5-5"),
  ROUTES_AI_MOCK: booleanFromEnv,

  // --- Database ---------------------------------------------------------
  /** postgres://user:pass@host:5432/db — local Docker or Supabase. Password is percent-encoded if needed. */
  DATABASE_URL: z.preprocess(
    (v) => (typeof v === "string" && v.trim() !== "" ? normalizeDatabaseUrl(v.trim()) : undefined),
    z.string().url().optional(),
  ),

  // --- Supabase (auth + storage; the DB itself is reached via DATABASE_URL) ---
  /** Project URL (https://<ref>.supabase.co); a pasted `/rest/v1/` service URL is normalised. */
  NEXT_PUBLIC_SUPABASE_URL: z.preprocess((v) => supabaseProjectUrl(typeof v === "string" ? v : undefined), z.string().url().optional()),
  /** Publishable (anon) key: safe in browsers and the mobile app. */
  NEXT_PUBLIC_SUPABASE_ANON_KEY: optionalString,
  /** Secret key: server only (admin operations, webhooks). Never expose with NEXT_PUBLIC_. */
  SUPABASE_SECRET_KEY: optionalString,

  // --- Maps (Phase 2) ---------------------------------------------------
  NEXT_PUBLIC_MAPBOX_TOKEN: optionalString,
});

export type Env = z.infer<typeof EnvSchema>;

let cached: Env | null = null;

/** Parse once, lazily, so importing this module never throws at build time. */
export function getEnv(): Env {
  if (cached) return cached;
  const result = EnvSchema.safeParse(process.env);
  if (!result.success) {
    const problems = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`).join("\n");
    throw new Error(`Invalid environment configuration:\n${problems}`);
  }
  cached = result.data;
  return cached;
}

/** True when the AI layer will call Claude for real (key present, mock off). */
export function isAiConfigured(): boolean {
  const env = getEnv();
  return !env.ROUTES_AI_MOCK && env.ANTHROPIC_API_KEY !== undefined;
}

export function isDatabaseConfigured(): boolean {
  return getEnv().DATABASE_URL !== undefined;
}
