/**
 * Saved AI routes in Postgres (E1): insert the chosen candidate as an
 * unlisted `routes` row, owned by the signed-in user when there is one (E2),
 * and read it back for the drive page. Authors can retitle, publish and
 * delete their routes. The pure mapping lives in @routes/shared (saved-routes.ts).
 */
import "server-only";

import { DriveQuerySchema, type SaveRouteRequest, type SavedRoute, type UpdateRouteRequest } from "@routes/shared";

import { savedRouteFromRow, tagsFor, type SavedRouteRow } from "@routes/shared";

import { getDb } from "./client";

export type SaveRouteDbResult = { ok: true; id: string } | { ok: false; code: "db_unconfigured" | "db_error"; message: string };
export type GetRouteDbResult = { ok: true; route: SavedRoute } | { ok: false; code: "db_unconfigured" | "db_error" | "not_found"; message: string };
export type MutateRouteDbResult<T> = { ok: true; value: T } | { ok: false; code: "db_unconfigured" | "db_error" | "not_found" | "forbidden"; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}

export async function saveAiRoute(req: SaveRouteRequest, authorId: string | null = null): Promise<SaveRouteDbResult> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const metrics = req.score.metrics;
    // postgres.js's JSONValue type has no room for our typed interfaces; the data is plain JSON.
    const json = (value: unknown) => db.json(value as Parameters<typeof db.json>[0]);
    const rows = await db<{ id: string }[]>`
      INSERT INTO routes (author_id, source, visibility, title, description, path, estimated_duration_s, tags,
                          curviness_score, scenery_score, ai_query, ai_model, ai_prompt, ai_score, steps)
      VALUES (${authorId}, 'ai_generated', 'unlisted', ${req.feature.properties.title}, ${req.blurb},
              ST_SetSRID(ST_GeomFromGeoJSON(${JSON.stringify(req.feature.geometry)}), 4326),
              ${Math.round(req.feature.properties.duration_s)}, ${tagsFor(req.query)},
              ${numberOrNull(metrics.curviness)}, ${numberOrNull(metrics.scenery)},
              ${json(req.query)}, ${req.model || null}, ${req.prompt || null},
              ${json(req.score)}, ${json(req.steps)})
      RETURNING id::text
    `;
    const id = rows[0]?.id;
    if (!id) return { ok: false, code: "db_error", message: "Insert returned no id." };

    // Start and end waypoints; via-points are not known to the candidate yet.
    const coords = req.feature.geometry.coordinates;
    const [sx, sy] = coords[0];
    const [ex, ey] = coords[coords.length - 1];
    await db`
      INSERT INTO route_waypoints (route_id, seq, kind, name, point) VALUES
        (${id}, 0, 'start', ${req.origin_label}, ST_SetSRID(ST_MakePoint(${sx}, ${sy}), 4326)),
        (${id}, 1, 'end',   ${req.query.end.kind === "same_as_start" ? req.origin_label : null}, ST_SetSRID(ST_MakePoint(${ex}, ${ey}), 4326))
    `;
    return { ok: true, id };
  } catch (error) {
    console.warn("[routes] save failed:", errorMessage(error));
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}

/** Unlisted and public routes for anyone with the link; private ones only for their author. */
export async function getSavedRoute(id: string, viewerId: string | null = null): Promise<GetRouteDbResult> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const rows = await db<SavedRouteRow[]>`
      SELECT id::text, title, description,
             ST_AsGeoJSON(path)::jsonb AS path,
             distance_m, estimated_duration_s, ai_query, ai_score, steps,
             visibility::text AS visibility, author_id::text AS author_id,
             created_at::text
        FROM routes
       WHERE id = ${id}
         AND (visibility <> 'private' OR (author_id IS NOT NULL AND author_id = ${viewerId}))
    `;
    const row = rows[0];
    if (!row || row.path?.type !== "LineString" || row.path.coordinates.length < 2) {
      return { ok: false, code: "not_found", message: "No such route." };
    }
    const query = DriveQuerySchema.safeParse(row.ai_query);
    return { ok: true, route: savedRouteFromRow(row, query.success ? query.data : null) };
  } catch (error) {
    console.warn("[routes] load failed:", errorMessage(error));
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}

type RouteHead = { id: string; title: string; description: string | null; visibility: SavedRoute["visibility"] };

/** Retitle / describe / publish a route. Only the author may; anonymous routes have no author and cannot be edited. */
export async function updateSavedRoute(id: string, userId: string, patch: UpdateRouteRequest): Promise<MutateRouteDbResult<RouteHead>> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const owner = await db<{ author_id: string | null }[]>`SELECT author_id::text FROM routes WHERE id = ${id}`;
    if (!owner[0]) return { ok: false, code: "not_found", message: "No such route." };
    if (owner[0].author_id !== userId) return { ok: false, code: "forbidden", message: "Only the author can change this route." };
    const rows = await db<RouteHead[]>`
      UPDATE routes
         SET title = COALESCE(${patch.title ?? null}, title),
             description = CASE WHEN ${patch.description !== undefined} THEN ${patch.description ?? null} ELSE description END,
             visibility = COALESCE(${patch.visibility ?? null}::route_visibility, visibility)
       WHERE id = ${id} AND author_id = ${userId}
      RETURNING id::text, title, description, visibility::text AS visibility
    `;
    if (!rows[0]) return { ok: false, code: "not_found", message: "No such route." };
    return { ok: true, value: rows[0] };
  } catch (error) {
    console.warn("[routes] update failed:", errorMessage(error));
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}

/** Delete a route (waypoints cascade; telemetry sessions keep a null route_id). Author only. */
export async function deleteSavedRoute(id: string, userId: string): Promise<MutateRouteDbResult<null>> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const owner = await db<{ author_id: string | null }[]>`SELECT author_id::text FROM routes WHERE id = ${id}`;
    if (!owner[0]) return { ok: false, code: "not_found", message: "No such route." };
    if (owner[0].author_id !== userId) return { ok: false, code: "forbidden", message: "Only the author can delete this route." };
    await db`DELETE FROM routes WHERE id = ${id} AND author_id = ${userId}`;
    return { ok: true, value: null };
  } catch (error) {
    console.warn("[routes] delete failed:", errorMessage(error));
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}
