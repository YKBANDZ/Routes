/**
 * Explore feed (Phase 2 E3): published routes for everyone, upvotes for the
 * signed-in. Backed by the `public_route_feed` view and `route_votes`.
 */
import { z } from "zod";

import type { AuthErrorCode } from "./accounts";
import type { LineStringGeometry } from "./geo";

export const FEED_SORTS = ["top", "new"] as const;
export type FeedSort = (typeof FEED_SORTS)[number];

/** One published route as a card on `/explore`. */
export interface FeedRoute {
  id: string;
  title: string;
  /** The curator's blurb (or the author's description). */
  description: string | null;
  origin_label: string | null;
  distance_m: number;
  estimated_duration_s: number | null;
  is_loop: boolean;
  tags: string[];
  upvote_count: number;
  /** Real (non-simulated) drives of this route, from telemetry. */
  drive_count: number;
  author: { handle: string; display_name: string; avatar_url: string | null } | null;
  /** The path thinned for a static map image; never the full geometry. */
  preview: LineStringGeometry;
  /** The viewer's own vote: 1, -1 or 0 (none / anonymous). */
  my_vote: -1 | 0 | 1;
  created_at: string;
}

export type FeedErrorCode = "invalid_request" | "db_unconfigured" | "db_error";

/** GET /api/explore?sort=top|new */
export type ExploreResponse =
  | { ok: true; sort: FeedSort; routes: FeedRoute[] }
  | { ok: false; error: { code: FeedErrorCode; message: string } };

/** Body of POST /api/routes/[id]/vote: 1 upvotes, 0 withdraws the vote. (-1 is accepted for later.) */
export const VoteRequestSchema = z.object({
  value: z.union([z.literal(1), z.literal(0), z.literal(-1)]),
});
export type VoteRequest = z.infer<typeof VoteRequestSchema>;

export type VoteErrorCode = AuthErrorCode | "invalid_request" | "not_found";

export type VoteResponse =
  | { ok: true; route_id: string; my_vote: -1 | 0 | 1; upvote_count: number }
  | { ok: false; error: { code: VoteErrorCode; message: string } };
