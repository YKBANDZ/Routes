/**
 * Contracts for the routing engine (apps/web/src/lib/geo + /api/routes/*).
 * Platform-neutral: used by the web planner and the mobile app.
 */
import { z } from "zod";

import { DriveQuerySchema } from "./drive-query";
import type { LngLat, RouteFeature } from "./geo";

/** [lng, lat] tuple as a Zod schema for request validation. */
export const LngLatSchema = z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)]);

/** Body of POST /api/routes/plan. */
export const PlanRoutesRequestSchema = z.object({
  /** The parsed intent from /api/ai/parse-drive. */
  query: DriveQuerySchema,
  /**
   * Where the drive starts, from the device's geolocation. Required when
   * query.start.kind === "current_location"; ignored when a named place is
   * given (the server geocodes that instead).
   */
  origin: LngLatSchema.nullable().default(null),
  /** How many candidate routes to return (1–3). */
  limit: z.number().int().min(1).max(3).default(3),
});
export type PlanRoutesRequest = z.infer<typeof PlanRoutesRequestSchema>;

/** One scored candidate. Score fields are filled in by the curation engine (section C). */
export interface RouteCandidate {
  feature: RouteFeature;
  /** Where the route begins (geocoded or the device origin). */
  origin: LngLat;
  /** Human label for the origin, e.g. "Brighton Marina" or "Your location". */
  origin_label: string;
  /** 0..1 — how well the length matches the requested duration/distance. */
  fit_score: number;
  /** Which loop heading (degrees) produced it; useful for "try another". */
  heading_deg: number | null;
}

export type PlanRoutesErrorCode =
  | "invalid_request"
  | "origin_required"
  | "geocode_failed"
  | "no_route"
  | "maps_unconfigured"
  | "upstream_error";

export type PlanRoutesResponse =
  | { ok: true; candidates: RouteCandidate[]; meta: { latency_ms: number; directions_calls: number } }
  | { ok: false; error: { code: PlanRoutesErrorCode; message: string } };
