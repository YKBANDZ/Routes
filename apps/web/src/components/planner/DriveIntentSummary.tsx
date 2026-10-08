"use client";

/**
 * DriveIntentSummary — renders a parsed DriveQuery back to the driver.
 *
 * This is the "did I understand you?" confirmation card. In Phase 2 the
 * "Build my route" button hands the DriveQuery to the routing engine and the
 * map replaces the placeholder below it.
 */
import { motion } from "framer-motion";
import { Ban, Clock, CircleHelp, Gauge, Milestone, Route, Sparkles } from "lucide-react";

import {
  DEFAULT_UNITS,
  formatDistance,
  formatMinutes,
  type DistanceUnit,
  type DriveQuery,
  type RouteFeature,
} from "@routes/shared";

import { RouteMap } from "@/components/map/RouteMap";
import { cn } from "@/lib/utils/cn";

export interface DriveIntentSummaryProps {
  query: DriveQuery;
  model: string;
  mock: boolean;
  latencyMs: number;
  /** Display units. Defaults to the launch-region default (miles). */
  units?: DistanceUnit;
  /** The curated route to draw on the map, once the routing engine has produced one. */
  route?: RouteFeature | null;
  /** Phase 2 hook: generate the real route. Omit to render the button disabled. */
  onBuildRoute?: (query: DriveQuery) => void;
}

/** "winding_country_lanes" → "winding country lanes" */
function humanise(value: string): string {
  return value.replace(/_/g, " ");
}

function Stat({ icon: Icon, label, value }: { icon: typeof Clock; label: string; value: string }) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/50 px-3 py-2.5">
      <Icon className="size-4 shrink-0 text-amber-300" aria-hidden="true" />
      <div className="min-w-0">
        <div className="text-[11px] uppercase tracking-wider text-zinc-500">{label}</div>
        <div className="truncate text-sm text-zinc-100">{value}</div>
      </div>
    </div>
  );
}

function ChipRow({ title, items, tone }: { title: string; items: string[]; tone: "amber" | "zinc" | "red" }) {
  if (items.length === 0) return null;
  return (
    <div>
      <div className="mb-1.5 text-[11px] uppercase tracking-wider text-zinc-500">{title}</div>
      <ul className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li
            key={item}
            className={cn(
              "rounded-full border px-2.5 py-1 text-xs",
              tone === "amber" && "border-amber-400/40 bg-amber-400/10 text-amber-200",
              tone === "zinc" && "border-zinc-700 bg-zinc-900 text-zinc-300",
              tone === "red" && "border-rose-500/40 bg-rose-500/10 text-rose-200",
            )}
          >
            {humanise(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function DriveIntentSummary({
  query,
  model,
  mock,
  latencyMs,
  units = DEFAULT_UNITS,
  route = null,
  onBuildRoute,
}: DriveIntentSummaryProps) {
  const { duration, distance } = query;

  const durationText =
    duration.target_minutes !== null
      ? formatMinutes(duration.target_minutes)
      : duration.min_minutes !== null || duration.max_minutes !== null
        ? `${duration.min_minutes !== null ? formatMinutes(duration.min_minutes) : "?"} – ${duration.max_minutes !== null ? formatMinutes(duration.max_minutes) : "?"}`
        : "Flexible";

  // DriveQuery stores km; show the driver's units.
  const distanceText =
    distance.target_km !== null
      ? formatDistance(distance.target_km, units)
      : distance.min_km !== null || distance.max_km !== null
        ? `${distance.min_km !== null ? formatDistance(distance.min_km, units) : "?"} – ${distance.max_km !== null ? formatDistance(distance.max_km, units) : "?"}`
        : "Flexible";

  const startText = query.start.kind === "named_place" && query.start.place_query ? query.start.place_query : "Where you are";
  const endText =
    query.end.kind === "named_place" && query.end.place_query
      ? query.end.place_query
      : query.end.kind === "same_as_start"
        ? "Back to start"
        : "Anywhere";

  const confidencePct = Math.round(query.confidence * 100);

  return (
    <motion.section
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      transition={{ duration: 0.25 }}
      aria-live="polite"
      className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-950/80 p-4 shadow-xl shadow-black/40 sm:p-5"
    >
      {/* Intent echo ------------------------------------------------------ */}
      <div className="flex items-start gap-3">
        <Sparkles className="mt-0.5 size-5 shrink-0 text-amber-300" aria-hidden="true" />
        <p className="text-base leading-snug text-zinc-100 sm:text-lg">{query.intent_summary}</p>
      </div>

      {/* Clarifying question ---------------------------------------------- */}
      {query.clarifying_question && (
        <div className="flex items-start gap-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2.5 text-sm text-sky-100">
          <CircleHelp className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{query.clarifying_question}</span>
        </div>
      )}

      {/* Key stats ------------------------------------------------------- */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Stat icon={Clock} label="Duration" value={durationText} />
        <Stat icon={Milestone} label="Distance" value={distanceText} />
        <Stat icon={Route} label="Shape" value={humanise(query.route_shape)} />
        <Stat icon={Gauge} label="Curviness" value={query.curviness} />
      </div>

      <div className="grid grid-cols-2 gap-2 text-sm">
        <div className="rounded-xl border border-zinc-800 px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">From</div>
          <div className="truncate text-zinc-100">{startText}</div>
        </div>
        <div className="rounded-xl border border-zinc-800 px-3 py-2">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">To</div>
          <div className="truncate text-zinc-100">{endText}</div>
        </div>
      </div>

      {/* Tag rows --------------------------------------------------------- */}
      <div className="flex flex-col gap-3">
        <ChipRow title="Roads" items={query.road_archetypes.map((r) => r.type)} tone="amber" />
        <ChipRow title="Vibe" items={query.vibes} tone="zinc" />
        <ChipRow title="Avoid" items={query.avoid} tone="red" />
        <ChipRow title="Must include" items={query.must_include} tone="zinc" />
      </div>

      {/* Confidence ------------------------------------------------------- */}
      <div>
        <div className="mb-1 flex justify-between text-[11px] uppercase tracking-wider text-zinc-500">
          <span>Confidence</span>
          <span>{confidencePct}%</span>
        </div>
        <div className="h-1.5 overflow-hidden rounded-full bg-zinc-800">
          <motion.div
            initial={{ width: 0 }}
            animate={{ width: `${confidencePct}%` }}
            transition={{ duration: 0.5, ease: "easeOut" }}
            className={cn("h-full rounded-full", confidencePct >= 60 ? "bg-amber-400" : "bg-sky-400")}
          />
        </div>
      </div>

      {/* Map: shows the driver's area now, the curated route once built ---- */}
      <RouteMap route={route} className="h-56 sm:h-72" />
      {!route && (
        <p className="-mt-2 text-xs text-zinc-500">
          Your route will appear here once the curation engine lands (Phase 2, section C).
        </p>
      )}

      <button
        type="button"
        disabled={!onBuildRoute}
        onClick={() => onBuildRoute?.(query)}
        className={cn(
          "flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors",
          onBuildRoute
            ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
            : "cursor-not-allowed bg-zinc-800 text-zinc-500",
        )}
      >
        <Route className="size-4" aria-hidden="true" />
        {onBuildRoute ? "Build my route" : "Build my route (coming in Phase 2)"}
      </button>

      {/* Debug footer ----------------------------------------------------- */}
      <details className="text-xs text-zinc-500">
        <summary className="cursor-pointer select-none">
          Parsed by <code className="text-zinc-400">{model}</code> in {latencyMs} ms{mock ? " · mock mode" : ""}
        </summary>
        <pre className="mt-2 max-h-72 overflow-auto rounded-lg bg-black/60 p-3 text-[11px] leading-relaxed text-zinc-300">
          {JSON.stringify(query, null, 2)}
        </pre>
      </details>

      {query.avoid.length === 0 && query.road_archetypes.length === 0 && (
        <p className="flex items-center gap-1.5 text-xs text-zinc-500">
          <Ban className="size-3.5" aria-hidden="true" />
          No road preferences detected. Tap a few tags to steer the curator.
        </p>
      )}
    </motion.section>
  );
}
