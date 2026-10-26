/**
 * Accounts (Phase 2 E2): what the API says about the signed-in user and
 * their saved drives. Sign-in itself is Supabase Auth; the web app sends the
 * session cookie, the mobile app will send `Authorization: Bearer <jwt>`.
 */
import { z } from "zod";

import { DISTANCE_UNITS } from "./units";

export const ROUTE_VISIBILITIES = ["private", "unlisted", "public"] as const;
export type RouteVisibility = (typeof ROUTE_VISIBILITIES)[number];

/** The `users` row: the public profile, never the email. */
export interface UserProfile {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  units: "km" | "mi";
  created_at: string;
}

export type AuthErrorCode = "unauthenticated" | "forbidden" | "db_unconfigured" | "db_error";

/** GET /api/me: `user` is null when nobody is signed in (still `ok`). */
export type MeResponse =
  | { ok: true; user: UserProfile | null }
  | { ok: false; error: { code: AuthErrorCode; message: string } };

/** Body of PATCH /api/me. */
export const UpdateProfileRequestSchema = z
  .object({
    display_name: z.string().trim().min(1).max(60),
    units: z.enum(DISTANCE_UNITS),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });
export type UpdateProfileRequest = z.infer<typeof UpdateProfileRequestSchema>;

/** One of the signed-in user's saved routes, as listed on "My drives". */
export interface MyRouteSummary {
  id: string;
  title: string;
  description: string | null;
  origin_label: string | null;
  visibility: RouteVisibility;
  distance_m: number;
  estimated_duration_s: number | null;
  is_loop: boolean;
  tags: string[];
  /** Drives of this route by this user (telemetry sessions, simulated ones excluded). */
  drives: number;
  last_driven_at: string | null;
  created_at: string;
}

export type MyRoutesResponse =
  | { ok: true; routes: MyRouteSummary[] }
  | { ok: false; error: { code: AuthErrorCode; message: string } };

/** Body of PATCH /api/routes/[id] (author only). */
export const UpdateRouteRequestSchema = z
  .object({
    title: z.string().trim().min(1).max(200),
    description: z.string().trim().max(400).nullable(),
    visibility: z.enum(ROUTE_VISIBILITIES),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, { message: "Nothing to update." });
export type UpdateRouteRequest = z.infer<typeof UpdateRouteRequestSchema>;

/**
 * DELETE /api/me/drives[?client_id=<uuid>]: the user's telemetry history is gone
 * (ISSUES.md #18), including the drives this browser made before signing in when
 * its `client_id` is passed.
 */
export type DeleteDrivesResponse =
  | { ok: true; deleted: number }
  | { ok: false; error: { code: AuthErrorCode; message: string } };
