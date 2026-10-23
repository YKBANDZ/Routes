/**
 * Drive telemetry contracts (Phase 2): what the drive screen reports about a
 * drive so routing, cues and off-route handling can be improved from real
 * outcomes. Anonymous (a random per-browser `client_id`) until sign-in.
 *
 * Shapes are kept compact because a drive sends thousands of fix events:
 * short keys, epoch-millisecond timestamps, nulls for unknowns.
 */
import { z } from "zod";

import { DriveQuerySchema } from "./drive-query";
import { DISTANCE_UNITS } from "./units";

export const DRIVE_OUTCOMES = ["arrived", "ended", "abandoned"] as const;
export type DriveOutcome = (typeof DRIVE_OUTCOMES)[number];

/** What the picker showed for one candidate, enough to compare chosen vs. offered later. */
export const DriveCandidateSummarySchema = z.object({
  id: z.string().min(1).max(80),
  source: z.enum(["generated", "community"]),
  community_id: z.string().max(80).nullable(),
  distance_m: z.number().nonnegative(),
  duration_s: z.number().nonnegative(),
  score_total: z.number().min(0).max(1),
  fit_score: z.number().min(0).max(1),
  heading_deg: z.number().nullable(),
});
export type DriveCandidateSummary = z.infer<typeof DriveCandidateSummarySchema>;

/** Body of POST /api/drives: opens a drive session. Idempotent on `id`. */
export const DriveStartRequestSchema = z.object({
  id: z.uuid(),
  client_id: z.uuid(),
  candidate: DriveCandidateSummarySchema,
  /** `routes.id` of the saved route being driven (E1), or null when the save failed. */
  route_id: z.uuid().nullable().default(null),
  offered: z.array(DriveCandidateSummarySchema).max(5).default([]),
  chosen_index: z.number().int().min(0).default(0),
  query: DriveQuerySchema.nullable().default(null),
  units: z.enum(DISTANCE_UNITS).default("mi"),
  simulated: z.boolean().default(false),
  device: z
    .object({
      user_agent: z.string().max(400),
      platform: z.string().max(80),
      screen_w: z.number().int().nonnegative(),
      screen_h: z.number().int().nonnegative(),
    })
    .partial()
    .default({}),
  /** Epoch milliseconds. */
  started_at: z.number().int().positive(),
});
export type DriveStartRequest = z.infer<typeof DriveStartRequestSchema>;

const t = z.number().int().positive();
const nullableNumber = z.number().nullable();

/** One telemetry event. `t` is epoch milliseconds from the device clock. */
export const DriveEventSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("fix"),
    t,
    lng: z.number().min(-180).max(180),
    lat: z.number().min(-90).max(90),
    /** Accuracy radius, metres. */
    acc: nullableNumber,
    /** Heading, degrees clockwise from north. */
    hdg: nullableNumber,
    /** Speed, m/s. */
    spd: nullableNumber,
    /** Distance along the planned route, metres (null while off route). */
    along: nullableNumber,
    /** Distance from the planned line, metres. */
    off: nullableNumber,
  }),
  z.object({ kind: z.literal("cue"), t, index: z.number().int().min(0), maneuver_type: z.string().max(40), distance_m: z.number() }),
  z.object({ kind: z.literal("off_route"), t, off_m: z.number() }),
  z.object({ kind: z.literal("on_route"), t, away_ms: z.number().int().nonnegative() }),
  z.object({ kind: z.literal("guide_requested"), t, straight_m: z.number() }),
  z.object({ kind: z.literal("guide_received"), t, distance_m: z.number(), duration_s: z.number() }),
  z.object({ kind: z.literal("guide_failed"), t, code: z.string().max(40) }),
  /** "Start drive" could not save the route (D4): in the planner, or on the drive screen's retry. */
  z.object({ kind: z.literal("save_failed"), t, stage: z.enum(["planner", "drive"]), code: z.string().max(80) }),
  z.object({ kind: z.literal("end"), t, outcome: z.enum(DRIVE_OUTCOMES), completed_fraction: z.number().min(0).max(1).nullable() }),
]);
export type DriveEvent = z.infer<typeof DriveEventSchema>;

/**
 * Body of POST /api/drives/[id]/events. `start` may be included when the
 * client cannot be sure the session was opened (a page-hide beacon can
 * overtake the open request); the server then opens it first, idempotently.
 */
export const DriveEventsRequestSchema = z.object({
  client_id: z.uuid(),
  events: z.array(DriveEventSchema).min(1).max(500),
  start: DriveStartRequestSchema.optional(),
});
export type DriveEventsRequest = z.infer<typeof DriveEventsRequestSchema>;

export type DriveTelemetryErrorCode = "invalid_request" | "db_unconfigured" | "db_error" | "not_found" | "forbidden";

export type DriveTelemetryResponse =
  | { ok: true; id: string; inserted: number }
  | { ok: false; error: { code: DriveTelemetryErrorCode; message: string } };

// -----------------------------------------------------------------------------
//  Consent, retention and deletion (decided 2026-10-21, ISSUES.md #18)
// -----------------------------------------------------------------------------

/** The notice shown under "Start drive" and on My drives. One sentence pair; do not paraphrase per screen. */
export const DRIVE_TELEMETRY_NOTICE =
  "Routes records your position once a second during the drive to improve routing and turn cues. " +
  "Drives made while signed in are linked to your account and can be deleted from My drives.";

/**
 * What `retain_drive_telemetry()` in db/schema.sql enforces: full 1 Hz detail
 * for 30 days, then one fix per minute, then the whole drive is deleted six
 * months after it started. Simulated drives follow the same rules.
 */
export const DRIVE_TELEMETRY_RETENTION = {
  full_detail_days: 30,
  thinned_fix_interval_s: 60,
  delete_after_months: 6,
} as const;

/** Human version of the retention rule, for the "What is recorded?" disclosure. */
export const DRIVE_TELEMETRY_RETENTION_NOTICE =
  "Full detail is kept for 30 days, then thinned to one position a minute. Every drive is deleted six months after it started.";

/**
 * Body (or `?client_id=` query) of DELETE /api/drives: erase every drive this
 * browser made without signing in. `client_id` is the random id the browser
 * keeps in localStorage, so only the device that made the drives can delete them.
 */
export const DeleteDeviceDrivesRequestSchema = z.object({ client_id: z.uuid() });
export type DeleteDeviceDrivesRequest = z.infer<typeof DeleteDeviceDrivesRequestSchema>;

export type DeleteDeviceDrivesResponse =
  | { ok: true; deleted: number }
  | { ok: false; error: { code: DriveTelemetryErrorCode; message: string } };
