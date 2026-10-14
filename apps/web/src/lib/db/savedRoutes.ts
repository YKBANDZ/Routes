/**
 * Saved AI routes in Postgres (E1): insert the chosen candidate as an
 * unlisted `routes` row (author attaches after sign-in, E2) and read it back
 * for the drive page. The pure mapping lives in lib/routes/saved.ts.
 */
import "server-only";

import { DriveQuerySchema, type SaveRouteRequest, type SavedRoute } from "@routes/shared";

import { savedRouteFromRow, tagsFor, type SavedRouteRow } from "@/lib/routes/saved";

import { getDb } from "./client";

export type SaveRouteDbResult = { ok: true; id: string } | { ok: false; code: "db_unconfigured" | "db_error"; message: string };
export type GetRouteDbResult = { ok: true; route: SavedRoute } | { ok: false; code: "db_unconfigured" | "db_error" | "not_found"; message: string };

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

function numberOrNull(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}

export async function saveAiRoute(req: SaveRouteRequest): Promise<SaveRouteDbResult> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const metrics = req.score.metrics;
    // postgres.js's JSONValue type has no room for our typed interfaces; the data is plain JSON.
    const json = (value: unknown) => db.json(value as Parameters<typeof db.json>[0]);
    const rows = await db<{ id: string }[]>`
      INSERT INTO routes (source, visibility, title, description, path, estimated_duration_s, tags,
                          curviness_score, scenery_score, ai_query, ai_model, ai_prompt, ai_score, steps)
      VALUES ('ai_generated', 'unlisted', ${req.feature.properties.title}, ${req.blurb},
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

/** Unlisted and public routes only; private ones (none yet) are not served. */
export async function getSavedRoute(id: string): Promise<GetRouteDbResult> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const rows = await db<SavedRouteRow[]>`
      SELECT id::text, title, description,
             ST_AsGeoJSON(path)::jsonb AS path,
             distance_m, estimated_duration_s, ai_query, ai_score, steps,
             created_at::text
        FROM routes
       WHERE id = ${id}
         AND visibility <> 'private'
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
