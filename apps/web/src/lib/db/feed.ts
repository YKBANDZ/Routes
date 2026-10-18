/**
 * The explore feed (E3): published routes from the `public_route_feed` view,
 * ranked by upvotes or recency, with the viewer's own vote when signed in.
 */
import "server-only";

import type { FeedRoute, FeedSort, LngLat } from "@routes/shared";

import { thinLine } from "@/lib/map/staticMap";

import { getDb } from "./client";

export type FeedDbResult = { ok: true; routes: FeedRoute[] } | { ok: false; code: "db_unconfigured" | "db_error"; message: string };

/** Cards per page for v0; no pagination yet. */
const FEED_LIMIT = 50;

/** Points kept per preview line: enough for the card's static map, small enough for its URL. */
const PREVIEW_MAX_POINTS = 200;

interface FeedRow {
  id: string;
  title: string;
  description: string | null;
  origin_label: string | null;
  distance_m: number;
  estimated_duration_s: number | null;
  is_loop: boolean | null;
  tags: string[] | null;
  upvote_count: number;
  real_drive_count: number;
  author_handle: string | null;
  author_name: string | null;
  author_avatar: string | null;
  preview: { type: "LineString"; coordinates: LngLat[] } | null;
  my_vote: number | null;
  created_at: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message || error.name : String(error);
}

export async function listFeed(sort: FeedSort, viewerId: string | null): Promise<FeedDbResult> {
  const db = getDb();
  if (!db) return { ok: false, code: "db_unconfigured", message: "DATABASE_URL is not set." };
  try {
    const order = sort === "new" ? db`f.created_at DESC` : db`f.upvote_count DESC, f.real_drive_count DESC, f.created_at DESC`;
    const rows = await db<FeedRow[]>`
      SELECT f.id::text, f.title, f.description, f.origin_label,
             f.distance_m, f.estimated_duration_s, f.is_loop, f.tags,
             f.upvote_count, f.real_drive_count,
             f.author_handle::text AS author_handle, f.author_name, f.author_avatar,
             f.path_preview_geojson AS preview,
             (SELECT v.value FROM route_votes v WHERE v.route_id = f.id AND v.user_id = ${viewerId}::uuid) AS my_vote,
             f.created_at::text
        FROM public_route_feed f
       ORDER BY ${order}
       LIMIT ${FEED_LIMIT}
    `;
    return {
      ok: true,
      routes: rows
        .filter((r) => r.preview?.type === "LineString" && r.preview.coordinates.length >= 2)
        .map((r) => ({
          id: r.id,
          title: r.title,
          description: r.description,
          origin_label: r.origin_label,
          distance_m: r.distance_m,
          estimated_duration_s: r.estimated_duration_s,
          is_loop: r.is_loop ?? false,
          tags: r.tags ?? [],
          upvote_count: r.upvote_count,
          drive_count: r.real_drive_count,
          author: r.author_handle ? { handle: r.author_handle, display_name: r.author_name ?? r.author_handle, avatar_url: r.author_avatar } : null,
          preview: { type: "LineString", coordinates: thinLine(r.preview!.coordinates, PREVIEW_MAX_POINTS) },
          my_vote: r.my_vote === 1 || r.my_vote === -1 ? r.my_vote : 0,
          created_at: r.created_at,
        })),
    };
  } catch (error) {
    console.warn("[feed] list failed:", errorMessage(error));
    return { ok: false, code: "db_error", message: errorMessage(error) };
  }
}
