"use client";

/**
 * Explore (E3): published routes as cards with a static map, distance and
 * time, the blurb, the author, upvotes and "Drive this route". Anyone can
 * browse and drive; upvoting needs a sign-in (the button says so).
 */
import { ArrowBigUp, CircleAlert, LoaderCircle, Navigation } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import {
  DEFAULT_UNITS,
  FEED_SORTS,
  bboxOf,
  formatDistance,
  formatMinutes,
  type DistanceUnit,
  type ExploreResponse,
  type FeedRoute,
  type FeedSort,
  type VoteResponse,
} from "@routes/shared";

import { Avatar } from "@/components/site/SiteHeader";
import { useCurrentUser } from "@/lib/auth/currentUser";
import { staticRouteMapUrl } from "@/lib/map/staticMap";
import { cn } from "@/lib/utils/cn";

const MAPBOX_TOKEN = process.env.NEXT_PUBLIC_MAPBOX_TOKEN;

const SORT_LABELS: Record<FeedSort, string> = { top: "Top", new: "New" };

type FeedState = { kind: "loading" } | { kind: "ready"; routes: FeedRoute[] } | { kind: "error"; message: string };

export function ExploreFeed() {
  const me = useCurrentUser();
  const [sort, setSort] = useState<FeedSort>("top");
  const [feed, setFeed] = useState<FeedState>({ kind: "loading" });
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`/api/explore?sort=${sort}`, { cache: "no-store" })
      .then((response) => response.json() as Promise<ExploreResponse>)
      .then((payload) => {
        if (cancelled) return;
        setFeed(payload.ok ? { kind: "ready", routes: payload.routes } : { kind: "error", message: payload.error.message });
      })
      .catch(() => {
        if (!cancelled) setFeed({ kind: "error", message: "Couldn't load the feed. Check the connection and try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [sort]);

  const patch = useCallback((id: string, change: Partial<FeedRoute>) => {
    setFeed((s) => (s.kind === "ready" ? { kind: "ready", routes: s.routes.map((r) => (r.id === id ? { ...r, ...change } : r)) } : s));
  }, []);

  /** Toggle the viewer's upvote, optimistically; the server's count wins when it answers. */
  const vote = useCallback(
    async (route: FeedRoute) => {
      const next = route.my_vote === 1 ? 0 : 1;
      patch(route.id, { my_vote: next, upvote_count: route.upvote_count + (next - route.my_vote) });
      try {
        const response = await fetch(`/api/routes/${route.id}/vote`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ value: next }),
        });
        const payload = (await response.json()) as VoteResponse;
        if (!payload.ok) throw new Error(payload.error.message);
        patch(route.id, { my_vote: payload.my_vote, upvote_count: payload.upvote_count });
      } catch (error) {
        patch(route.id, { my_vote: route.my_vote, upvote_count: route.upvote_count });
        setNotice(error instanceof Error ? error.message : "Couldn't save your vote.");
      }
    },
    [patch],
  );

  const units: DistanceUnit = me.status === "signed_in" ? me.user.units : DEFAULT_UNITS;
  const canVote = me.status === "signed_in";

  return (
    <>
      <div className="flex items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">Explore</h1>
          <p className="mt-1 text-sm text-zinc-400">Drives other people planned, drove and published. Pick one and go.</p>
        </div>
        <div role="radiogroup" aria-label="Sort" className="flex shrink-0 rounded-full border border-zinc-800 p-0.5">
          {FEED_SORTS.map((s) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={sort === s}
              onClick={() => sort !== s && setSort(s)}
              className={cn("h-8 rounded-full px-3 text-xs font-medium transition-colors", sort === s ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-zinc-100")}
            >
              {SORT_LABELS[s]}
            </button>
          ))}
        </div>
      </div>

      {notice && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-zinc-700 bg-zinc-900/70 px-3 py-2.5 text-sm text-zinc-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs text-zinc-500 hover:text-zinc-300">
            Dismiss
          </button>
        </div>
      )}

      {feed.kind === "loading" && (
        <div className="flex flex-col gap-4" aria-busy="true">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-72 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/40" />
          ))}
        </div>
      )}
      {feed.kind === "error" && (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-sm text-rose-100">
          {feed.message}
        </div>
      )}
      {feed.kind === "ready" && feed.routes.length === 0 && (
        <div className="flex flex-col gap-3 rounded-2xl border border-dashed border-zinc-800 p-5 text-sm text-zinc-400">
          <p>Nothing published yet. Plan a drive, save it, then publish it from My drives and it shows up here.</p>
          <Link href="/" className="text-amber-300 hover:text-amber-200">
            Plan a drive →
          </Link>
        </div>
      )}
      {feed.kind === "ready" && (
        <div className="flex flex-col gap-4">
          {feed.routes.map((route) => (
            <FeedCard key={route.id} route={route} units={units} canVote={canVote} onVote={vote} />
          ))}
        </div>
      )}
    </>
  );
}

function FeedCard({ route, units, canVote, onVote }: { route: FeedRoute; units: DistanceUnit; canVote: boolean; onVote: (route: FeedRoute) => Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const minutes = route.estimated_duration_s !== null ? Math.round(route.estimated_duration_s / 60) : null;
  const upvoted = route.my_vote === 1;

  const toggle = useCallback(async () => {
    setBusy(true);
    try {
      await onVote(route);
    } finally {
      setBusy(false);
    }
  }, [onVote, route]);

  const voteClass = cn(
    "flex h-9 items-center gap-1 rounded-full border px-3 text-xs font-medium transition-colors",
    upvoted ? "border-amber-400/60 bg-amber-400/10 text-amber-200" : "border-zinc-700 text-zinc-200 hover:border-zinc-500",
  );

  return (
    <article className="overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900/50">
      <Link href={`/drive/${route.id}`} aria-label={`Drive ${route.title}`} className="block bg-zinc-950">
        <RoutePreview route={route} />
      </Link>
      <div className="flex flex-col gap-3 p-4">
        <div className="min-w-0">
          <h2 className="truncate text-base font-medium text-zinc-100">{route.title}</h2>
          <p className="text-xs text-zinc-500">
            {formatDistance(route.distance_m / 1000, units)}
            {minutes !== null && ` · ${formatMinutes(minutes)}`}
            {route.is_loop && " · loop"}
            {route.origin_label && ` · from ${route.origin_label}`}
          </p>
          {route.description && <p className="mt-1.5 line-clamp-3 text-sm text-zinc-300">{route.description}</p>}
        </div>

        {route.tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label="Tags">
            {route.tags.slice(0, 4).map((tag) => (
              <li key={tag} className="rounded-full border border-zinc-800 px-2 py-0.5 text-[11px] text-zinc-400">
                {tag.replace(/_/g, " ")}
              </li>
            ))}
          </ul>
        )}

        <div className="flex items-center gap-2 text-xs text-zinc-500">
          {route.author ? (
            <>
              <Avatar name={route.author.display_name} className="size-6 text-[10px]" />
              <span className="truncate">@{route.author.handle}</span>
            </>
          ) : (
            <span>Anonymous driver</span>
          )}
          {route.drive_count > 0 && (
            <span className="truncate">
              · driven {route.drive_count} time{route.drive_count === 1 ? "" : "s"}
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canVote ? (
            <button type="button" disabled={busy} onClick={toggle} aria-pressed={upvoted} className={cn(voteClass, "disabled:opacity-60")}>
              {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <ArrowBigUp className={cn("size-4", upvoted && "fill-current")} aria-hidden="true" />}
              {route.upvote_count}
              <span className="sr-only">{upvoted ? "upvoted, press to withdraw" : "upvotes, press to upvote"}</span>
            </button>
          ) : (
            <Link href="/sign-in?next=%2Fexplore" title="Sign in to upvote" className={voteClass}>
              <ArrowBigUp className="size-4" aria-hidden="true" />
              {route.upvote_count}
              <span className="sr-only">upvotes, sign in to upvote</span>
            </Link>
          )}
          <Link href={`/drive/${route.id}`} className="ml-auto flex h-9 items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-xs font-semibold text-zinc-950 hover:bg-amber-300">
            <Navigation className="size-3.5" aria-hidden="true" />
            Drive this route
          </Link>
        </div>
      </div>
    </article>
  );
}

/** Mapbox static image when a token is set; otherwise the line drawn inline as SVG. */
function RoutePreview({ route }: { route: FeedRoute }) {
  const coords = route.preview.coordinates;
  const url = MAPBOX_TOKEN ? staticRouteMapUrl({ coordinates: coords, token: MAPBOX_TOKEN }) : null;
  if (url) {
    // Mapbox already serves a sized, cached PNG; routing it through next/image would only add a hop.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={url} alt={`Map of ${route.title}`} width={640} height={320} loading="lazy" decoding="async" className="aspect-[2/1] w-full object-cover" />;
  }
  const bbox = bboxOf(coords);
  if (!bbox) return <div className="aspect-[2/1] w-full" />;
  const [west, south, east, north] = bbox;
  const pad = 24;
  const w = 640 - pad * 2;
  const h = 320 - pad * 2;
  const spanX = Math.max(east - west, 1e-6);
  const spanY = Math.max(north - south, 1e-6);
  const scale = Math.min(w / spanX, h / spanY);
  const offsetX = pad + (w - spanX * scale) / 2;
  const offsetY = pad + (h - spanY * scale) / 2;
  const points = coords.map(([lng, lat]) => `${(offsetX + (lng - west) * scale).toFixed(1)},${(offsetY + (north - lat) * scale).toFixed(1)}`).join(" ");
  return (
    <svg viewBox="0 0 640 320" role="img" aria-label={`Shape of ${route.title}`} className="aspect-[2/1] w-full">
      <polyline points={points} fill="none" stroke="#f59e0b" strokeWidth={4} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}
