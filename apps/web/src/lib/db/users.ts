/**
 * Profiles (`users`) and "my drives" (E2).
 *
 * `users.id` is the Supabase auth user id. The row is created on the first
 * authenticated request (`ensureUser`), with a handle derived from the email
 * and de-duplicated on collision, so nothing in the schema depends on the
 * `auth` schema (CI applies it to plain PostGIS).
 */
import "server-only";

import type { MyRouteSummary, UpdateProfileRequest, UserProfile } from "@routes/shared";

import { displayNameFrom, handleFrom, handleVariant } from "@/lib/auth/handle";
import type { AuthUser } from "@/lib/supabase/server";

import { getDb } from "./client";

export type UsersDbError = { ok: false; code: "db_unconfigured" | "db_error" | "not_found"; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

/** Ids whose row this process has already seen: skips a query on the hot paths. */
const KNOWN = new Set<string>();
const KNOWN_MAX = 5000;

interface ProfileRow {
  id: string;
  handle: string;
  display_name: string;
  avatar_url: string | null;
  units: "km" | "mi";
  created_at: string;
}

/**
 * The `users` row for a verified identity, created on first sight. Returns
 * null when the database is unavailable, so callers can carry on anonymously.
 */
export async function ensureUser(auth: AuthUser): Promise<UserProfile | null> {
  const db = getDb();
  if (!db) return null;
  try {
    const existing = await db<ProfileRow[]>`
      SELECT id::text, handle::text, display_name, avatar_url, units, created_at::text FROM users WHERE id = ${auth.id}
    `;
    if (existing[0]) {
      if (!KNOWN.has(auth.id)) {
        remember(auth.id);
        // Keep the avatar fresh and note the visit; cheap and only once per process per user.
        await db`UPDATE users SET avatar_url = COALESCE(${auth.avatar_url}, avatar_url), last_seen_at = now() WHERE id = ${auth.id}`;
      }
      return existing[0];
    }
    const base = handleFrom(auth);
    const display = displayNameFrom(auth);
    for (let attempt = 0; attempt < 8; attempt++) {
      const handle = handleVariant(base, attempt);
      try {
        const rows = await db<ProfileRow[]>`
          INSERT INTO users (id, handle, display_name, avatar_url, units, last_seen_at)
          VALUES (${auth.id}, ${handle}, ${display}, ${auth.avatar_url}, 'mi', now())
          ON CONFLICT (id) DO UPDATE SET last_seen_at = now()
          RETURNING id::text, handle::text, display_name, avatar_url, units, created_at::text
        `;
        if (rows[0]) {
          remember(auth.id);
          return rows[0];
        }
      } catch (error) {
        // 23505 = unique_violation: the handle is taken (the id conflict is handled by ON CONFLICT).
        if ((error as { code?: string }).code !== "23505") throw error;
      }
    }
    console.warn("[users] could not find a free handle for", auth.id);
    return null;
  } catch (error) {
    console.warn("[users] ensure failed:", errorMessage(error));
    return null;
  }
}

function remember(id: string): void {
  if (KNOWN.size >= KNOWN_MAX) KNOWN.clear();
  KNOWN.add(id);
}

export async function updateProfile(userId: string, patch: UpdateProfileRequest): Promise<{ ok: true; user: UserProfile } | UsersDbError> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const rows = await db<ProfileRow[]>`
      UPDATE users
         SET display_name = COALESCE(${patch.display_name ?? null}, display_name),
             units = COALESCE(${patch.units ?? null}, units)
       WHERE id = ${userId}
      RETURNING id::text, handle::text, display_name, avatar_url, units, created_at::text
    `;
    if (!rows[0]) return { ok: false, code: "not_found", message: "No such user." };
    return { ok: true, user: rows[0] };
  } catch (error) {
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}

interface MyRouteRow {
  id: string;
  title: string;
  description: string | null;
  origin_label: string | null;
  visibility: MyRouteSummary["visibility"];
  distance_m: number;
  estimated_duration_s: number | null;
  is_loop: boolean | null;
  tags: string[];
  drives: number;
  last_driven_at: string | null;
  created_at: string;
}

/** The user's saved routes, newest first, with how often they drove each (real drives only). */
export async function listMyRoutes(userId: string): Promise<{ ok: true; routes: MyRouteSummary[] } | UsersDbError> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const rows = await db<MyRouteRow[]>`
      SELECT r.id::text, r.title, r.description, r.visibility::text AS visibility,
             r.distance_m, r.estimated_duration_s, r.is_loop, r.tags,
             (SELECT w.name FROM route_waypoints w WHERE w.route_id = r.id AND w.kind = 'start' ORDER BY w.seq LIMIT 1) AS origin_label,
             (SELECT count(*)::int FROM drive_sessions s WHERE s.route_id = r.id AND s.user_id = ${userId} AND NOT s.simulated) AS drives,
             (SELECT max(s.started_at)::text FROM drive_sessions s WHERE s.route_id = r.id AND s.user_id = ${userId} AND NOT s.simulated) AS last_driven_at,
             r.created_at::text
        FROM routes r
       WHERE r.author_id = ${userId}
       ORDER BY r.created_at DESC
       LIMIT 200
    `;
    return {
      ok: true,
      routes: rows.map((r) => ({
        id: r.id,
        title: r.title,
        description: r.description,
        origin_label: r.origin_label,
        visibility: r.visibility,
        distance_m: r.distance_m,
        estimated_duration_s: r.estimated_duration_s,
        is_loop: r.is_loop ?? false,
        tags: r.tags ?? [],
        drives: r.drives,
        last_driven_at: r.last_driven_at,
        created_at: r.created_at,
      })),
    };
  } catch (error) {
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}

/** Delete the user's telemetry (sessions cascade to events). ISSUES.md #18. */
export async function deleteMyDrives(userId: string, clientId: string | null = null): Promise<{ ok: true; deleted: number } | UsersDbError> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    // The account's drives, plus the ones this browser made before signing in (ISSUES.md #18).
    const rows = await db`
      DELETE FROM drive_sessions
       WHERE user_id = ${userId}
          OR (${clientId}::uuid IS NOT NULL AND user_id IS NULL AND client_id = ${clientId}::uuid)
       RETURNING id
    `;
    return { ok: true, deleted: rows.length };
  } catch (error) {
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}
