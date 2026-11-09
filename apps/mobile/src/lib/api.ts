/**
 * Typed client for the Routes API (apps/web route handlers).
 *
 * Shapes come from @routes/shared so the phone and the web app can never
 * disagree about what the server returns. Every request carries the
 * signed-in driver's access token as `Authorization: Bearer` (Phase 3); the
 * API accepts it in place of the web app's cookie.
 */
import {
  DEFAULT_DRIVE_CONTEXT,
  type CurateRoutesRequest,
  type CurateRoutesResponse,
  type DriveContext,
  type GetRouteResponse,
  type MeResponse,
  type ParseDriveRequest,
  type ParseDriveResponse,
  type SaveRouteRequest,
  type SaveRouteResponse,
} from "@routes/shared";

import { getAccessToken } from "./auth/session";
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

/** Headers for a JSON request, with the bearer token when signed in. */
export async function authHeaders(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const token = await getAccessToken();
  return {
    "Content-Type": "application/json",
    Accept: "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...extra,
  };
}

/** Fetch a JSON envelope from the API. Throws `ApiError` only when the body is not JSON. */
export async function request<T>(path: string, init?: RequestInit & { headers?: Record<string, string> }): Promise<T> {
  const response = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: await authHeaders(init?.headers),
  });
  const body = (await response.json().catch(() => null)) as T | null;
  if (body === null) throw new ApiError(response.status, `Empty or non-JSON response from ${path}`);
  return body;
}

export function getHealth(): Promise<HealthResponse> {
  return request<HealthResponse>("/api/health");
}

export function getMe(): Promise<MeResponse> {
  return request<MeResponse>("/api/me");
}

/**
 * Parse a drive request. Returns the full envelope (ok | error) rather than
 * throwing, mirroring the web hook, so screens can render typed error copy.
 */
export function parseDrive(
  prompt: string,
  tags: string[],
  context: Partial<DriveContext> = {},
  clarifications: ParseDriveRequest["clarifications"] = [],
  signal?: AbortSignal,
): Promise<ParseDriveResponse> {
  const body: ParseDriveRequest = {
    prompt,
    tags,
    clarifications,
    context: { ...DEFAULT_DRIVE_CONTEXT, local_time_iso: new Date().toISOString(), ...context },
  };
  return request<ParseDriveResponse>("/api/ai/parse-drive", { method: "POST", body: JSON.stringify(body), signal });
}

/** DriveQuery → scored candidates with blurbs (C3). Same body as the web planner's. */
export function curateRoutes(body: CurateRoutesRequest, signal?: AbortSignal): Promise<CurateRoutesResponse> {
  return request<CurateRoutesResponse>("/api/routes/curate", { method: "POST", body: JSON.stringify(body), signal });
}

/** Save the chosen candidate as an unlisted route (E1); the signed-in driver becomes its author (E2). */
export function saveRoute(body: SaveRouteRequest, signal?: AbortSignal): Promise<SaveRouteResponse> {
  return request<SaveRouteResponse>("/api/routes/save", { method: "POST", body: JSON.stringify(body), signal });
}

/** A saved route rebuilt as a candidate (for "Drive this route" and shared links). */
export function getRoute(id: string): Promise<GetRouteResponse> {
  return request<GetRouteResponse>(`/api/routes/${encodeURIComponent(id)}`);
}
