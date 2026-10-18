/**
 * Typed client for the Routes API (apps/web route handlers).
 *
 * Shapes come from @routes/shared so the phone and the web app can never
 * disagree about what the server returns. Auth headers are added in Phase 2
 * (E2) once Supabase sign-in lands.
 */
import {
  DEFAULT_DRIVE_CONTEXT,
  type DriveContext,
  type ParseDriveRequest,
  type ParseDriveResponse,
} from "@routes/shared";

import { API_URL } from "./config";

export interface HealthResponse {
  ok: boolean;
  ai: { mode: "mock" | "claude" | "unconfigured"; model: string };
  db: { status: "unconfigured" | "ok" | "error"; postgis: string | null; detail?: string };
  maps: { configured: boolean };
  time: string;
}

export class ApiError extends Error {
  constructor(
    public readonly status: number,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: { "Content-Type": "application/json", Accept: "application/json", ...init?.headers },
  });
  const body = (await response.json().catch(() => null)) as T | null;
  if (body === null) throw new ApiError(response.status, `Empty or non-JSON response from ${path}`);
  return body;
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/api/health");
}

/**
 * Parse a drive request. Returns the full envelope (ok | error) rather than
 * throwing, mirroring the web hook, so screens can render typed error copy.
 */
export function parseDrive(
  prompt: string,
  tags: string[],
  context: Partial<DriveContext> = {},
): Promise<ParseDriveResponse> {
  const body: ParseDriveRequest = {
    prompt,
    tags,
    clarifications: [], // C4's clarifying loop is web-only for now; mobile parity is on the list.
    context: { ...DEFAULT_DRIVE_CONTEXT, local_time_iso: new Date().toISOString(), ...context },
  };
  return request<ParseDriveResponse>("/api/ai/parse-drive", { method: "POST", body: JSON.stringify(body) });
}
