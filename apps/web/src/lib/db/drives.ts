/**
 * Drive telemetry persistence (`drive_sessions`, `drive_events`).
 *
 * Opening a session is idempotent on the client-generated id, so a reload of
 * the drive page simply keeps appending to the same session. Events are
 * inserted in one bulk statement; an "end" event also closes the session.
 * The anonymous `client_id` must match the session's: a cheap guard against
 * one browser writing into another's drive until sign-in (E2) replaces it.
 */
import "server-only";

import type { Sql } from "postgres";

import type { DriveEvent, DriveStartRequest } from "@routes/shared";

import { getDb } from "./client";

export type DriveDbFailure = { ok: false; code: "db_unconfigured" | "db_error" | "not_found" | "forbidden"; message: string };
export type DriveDbResult = { ok: true; inserted: number } | DriveDbFailure;

function failure(code: DriveDbFailure["code"], message: string): DriveDbFailure {
  return { ok: false, code, message };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

/**
 * Open a session; `userId` is the signed-in driver (E2) or null for anonymous
 * drives. Re-opening an existing session only fills in a missing `route_id`
 * (D4: a save that completed after the drive started), and only from the same
 * client; nothing else about the session changes.
 */
export async function openDriveSession(req: DriveStartRequest, userId: string | null = null): Promise<DriveDbResult> {
  const db = getDb();
  if (!db) return failure("db_unconfigured", "DATABASE_URL is not set.");
  try {
    const rows = await db<{ inserted: boolean }[]>`
      INSERT INTO drive_sessions (id, client_id, user_id, route_id, candidate_id, source, distance_m, duration_s,
                                  drive_query, offered, chosen_index, units, simulated, device, started_at)
      VALUES (${req.id}, ${req.client_id}, ${userId},
              ${req.route_id ?? (req.candidate.source === "community" ? req.candidate.community_id : null)},
              ${req.candidate.id}, ${req.candidate.source}, ${req.candidate.distance_m}, ${req.candidate.duration_s},
              ${req.query ? db.json(req.query) : null}, ${db.json(req.offered)}, ${req.chosen_index},
              ${req.units}, ${req.simulated}, ${db.json(req.device)}, ${new Date(req.started_at)})
      ON CONFLICT (id) DO UPDATE
        SET route_id = COALESCE(drive_sessions.route_id, EXCLUDED.route_id)
        WHERE drive_sessions.client_id = EXCLUDED.client_id
      RETURNING (xmax = 0) AS inserted
    `;
    return { ok: true, inserted: rows[0]?.inserted ? 1 : 0 };
  } catch (error) {
    console.warn("[telemetry] could not open drive session:", errorMessage(error));
    return failure("db_error", errorMessage(error));
  }
}

interface EventRow {
  session_id: string;
  recorded_at: Date;
  kind: DriveEvent["kind"];
  lng: number | null;
  lat: number | null;
  accuracy_m: number | null;
  heading_deg: number | null;
  speed_mps: number | null;
  along_m: number | null;
  off_route_m: number | null;
  /** Kind-specific details as a postgres.js JSON parameter (never a pre-stringified value, which would double-encode). */
  data: ReturnType<Sql["json"]> | null;
}

/** Flatten an event into a row; fix fields go to columns, the rest to `data`. */
function toRow(db: Sql, sessionId: string, event: DriveEvent): EventRow {
  const base: EventRow = {
    session_id: sessionId,
    recorded_at: new Date(event.t),
    kind: event.kind,
    lng: null,
    lat: null,
    accuracy_m: null,
    heading_deg: null,
    speed_mps: null,
    along_m: null,
    off_route_m: null,
    data: null,
  };
  if (event.kind === "fix") {
    return {
      ...base,
      lng: event.lng,
      lat: event.lat,
      accuracy_m: event.acc,
      heading_deg: event.hdg !== null && event.hdg >= 0 && event.hdg < 360 ? event.hdg : null,
      speed_mps: event.spd,
      along_m: event.along,
      off_route_m: event.off,
    };
  }
  const { kind: _kind, t: _t, ...rest } = event;
  void _kind;
  void _t;
  return { ...base, data: db.json(rest) };
}

/**
 * Erase every drive this browser made without signing in (ISSUES.md #18, decided
 * 2026-10-21). Sessions with a `user_id` are left alone: those belong to the
 * account and go through DELETE /api/me/drives. Events cascade.
 */
export async function deleteDeviceDrives(clientId: string): Promise<{ ok: true; deleted: number } | DriveDbFailure> {
  const db = getDb();
  if (!db) return failure("db_unconfigured", "DATABASE_URL is not set.");
  try {
    const rows = await db`DELETE FROM drive_sessions WHERE client_id = ${clientId} AND user_id IS NULL RETURNING id`;
    return { ok: true, deleted: rows.length };
  } catch (error) {
    console.warn("[telemetry] could not delete device drives:", errorMessage(error));
    return failure("db_error", errorMessage(error));
  }
}

export async function appendDriveEvents(sessionId: string, clientId: string, events: readonly DriveEvent[]): Promise<DriveDbResult> {
  const db = getDb();
  if (!db) return failure("db_unconfigured", "DATABASE_URL is not set.");
  try {
    const owners = await db<{ client_id: string }[]>`SELECT client_id::text FROM drive_sessions WHERE id = ${sessionId}`;
    if (owners.length === 0) return failure("not_found", "Unknown drive session.");
    if (owners[0].client_id !== clientId) return failure("forbidden", "This drive belongs to another device.");

    const rows = events.map((e) => toRow(db, sessionId, e));
    const inserted = await db`
      INSERT INTO drive_events ${db(rows, "session_id", "recorded_at", "kind", "lng", "lat", "accuracy_m", "heading_deg", "speed_mps", "along_m", "off_route_m", "data")}
      RETURNING id
    `;

    // The last "end" event closes the session (a later one wins, e.g. "abandoned" after "arrived" is ignored by the CHECK on ended_at order).
    const end = [...events].reverse().find((e): e is Extract<DriveEvent, { kind: "end" }> => e.kind === "end");
    if (end) {
      await db`
        UPDATE drive_sessions
           SET ended_at = ${new Date(end.t)},
               outcome = ${end.outcome},
               completed_fraction = ${end.completed_fraction}
         WHERE id = ${sessionId}
           AND (ended_at IS NULL OR outcome <> 'arrived')
      `;
    }
    return { ok: true, inserted: inserted.length };
  } catch (error) {
    console.warn("[telemetry] could not append drive events:", errorMessage(error));
    return failure("db_error", errorMessage(error));
  }
}
