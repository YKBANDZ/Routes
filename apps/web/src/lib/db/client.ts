/**
 * PostgreSQL client (postgres.js) for route handlers and server components.
 *
 * - Lazy singleton: nothing connects until the first query.
 * - Works against local Docker PostGIS and Supabase alike; for Supabase use
 *   the pooled (port 6543, transaction mode) URL in serverless and pass
 *   `prepare: false`, which we do unconditionally since it is harmless locally.
 * - GeoJSON in/out: query PostGIS with ST_AsGeoJSON(...)::jsonb and insert
 *   with ST_GeomFromGeoJSON($1). Helpers for that arrive with the first
 *   route-persistence feature.
 */
import "server-only";
import postgres, { type Sql } from "postgres";

import { getEnv } from "@/lib/env";

let sql: Sql | null = null;

/** Returns the shared client, or null when DATABASE_URL is not set. */
export function getDb(): Sql | null {
  const { DATABASE_URL, NODE_ENV } = getEnv();
  if (!DATABASE_URL) return null;
  if (!sql) {
    sql = postgres(DATABASE_URL, {
      prepare: false, // required for Supabase transaction pooling; harmless elsewhere
      max: NODE_ENV === "production" ? 10 : 3,
      idle_timeout: 20,
      connect_timeout: 10,
    });
  }
  return sql;
}

export type DbStatus = "unconfigured" | "ok" | "error";

/** Cheap connectivity + PostGIS presence check used by /api/health. */
export async function pingDb(): Promise<{ status: DbStatus; postgis: string | null; detail?: string }> {
  const db = getDb();
  if (!db) return { status: "unconfigured", postgis: null };
  try {
    const rows = await db<{ version: string | null }[]>`
      SELECT (SELECT extversion FROM pg_extension WHERE extname = 'postgis') AS version
    `;
    return { status: "ok", postgis: rows[0]?.version ?? null };
  } catch (error) {
    // postgres.js connection errors sometimes carry an empty message; fall back
    // to the error code/name (e.g. ECONNREFUSED) so /api/health stays useful.
    const detail =
      error instanceof Error
        ? error.message || (error as NodeJS.ErrnoException).code || error.name
        : String(error);
    return { status: "error", postgis: null, detail };
  }
}
