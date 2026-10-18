/**
 * Route votes (E3): one `route_votes` row per (route, user); the database
 * trigger keeps `routes.upvote_count` in step. Signed-in users only (the
 * route handler checks), on any route that is not private.
 */
import "server-only";

import { getDb } from "./client";

export type VoteDbResult =
  | { ok: true; my_vote: -1 | 0 | 1; upvote_count: number }
  | { ok: false; code: "db_unconfigured" | "db_error" | "not_found"; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

export async function setVote(routeId: string, userId: string, value: -1 | 0 | 1): Promise<VoteDbResult> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const target = await db<{ visibility: string; author_id: string | null }[]>`
      SELECT visibility::text AS visibility, author_id::text AS author_id FROM routes WHERE id = ${routeId}
    `;
    const route = target[0];
    if (!route || (route.visibility === "private" && route.author_id !== userId)) {
      return { ok: false, code: "not_found", message: "No such route." };
    }
    if (value === 0) {
      await db`DELETE FROM route_votes WHERE route_id = ${routeId} AND user_id = ${userId}`;
    } else {
      await db`
        INSERT INTO route_votes (route_id, user_id, value) VALUES (${routeId}, ${userId}, ${value})
        ON CONFLICT (route_id, user_id) DO UPDATE SET value = EXCLUDED.value
      `;
    }
    const counts = await db<{ upvote_count: number }[]>`SELECT upvote_count FROM routes WHERE id = ${routeId}`;
    return { ok: true, my_vote: value, upvote_count: counts[0]?.upvote_count ?? 0 };
  } catch (error) {
    console.warn("[votes] set failed:", errorMessage(error));
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}
