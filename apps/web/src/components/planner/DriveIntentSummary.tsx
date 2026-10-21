"use client";

/**
 * DriveIntentSummary — renders a parsed DriveQuery back to the driver.
 *
 * This is the "did I understand you?" confirmation card. In Phase 2 the
 * "Build my route" button hands the DriveQuery to the routing engine and the
 * map replaces the placeholder below it.
 */
import { motion } from "framer-motion";
import { Ban, Clock, CircleHelp, Gauge, LoaderCircle, MessageCircleReply, Milestone, Navigation, Route, Sparkles, Users } from "lucide-react";
import Link from "next/link";
import { useState, type FormEvent } from "react";

import {
  DEFAULT_UNITS,
  formatDistance,
  formatMinutes,
  type Clarification,
  type DistanceUnit,
  type DriveQuery,
  type RoadClass,
  type RouteCandidate,
  type RouteMetrics,
  type RouteScore,
} from "@routes/shared";

import { RouteMap } from "@/components/map/RouteMap";
import { TelemetryDisclosure } from "@/components/telemetry/DriveTelemetryNotice";
import type { RoutePlannerError, RoutePlannerStatus } from "@/hooks/useRoutePlanner";
import { clarifyingQuestion } from "@/lib/ai/clarify";
import { cn } from "@/lib/utils/cn";

export interface DriveIntentSummaryProps {
  query: DriveQuery;
  model: string;
  mock: boolean;
  latencyMs: number;
  /** Display units. Defaults to the launch-region default (miles). */
  units?: DistanceUnit;
  /** Clarifying questions already answered (C4). */
  clarifications?: Clarification[];
  /** Answer the current clarifying question and re-parse. Omit to render the question read-only. */
  onAnswerClarification?: (question: string, answer: string) => void;
  /** True while a re-parse is in flight. */
  parsing?: boolean;
  /** Routing-stage state from useRoutePlanner. */
  routeStatus?: RoutePlannerStatus;
  routeError?: RoutePlannerError | null;
  candidates?: RouteCandidate[];
  selectedIndex?: number;
  onSelectCandidate?: (index: number) => void;
  /** Kicks off geolocation + /api/routes/plan. Omit to render the button disabled. */
  onBuildRoute?: (query: DriveQuery) => void;
  /** Opens the active drive screen for the selected candidate (D1), with the query's exclusions for the guide back (D3). Omit to hide the button. */
  onStartDrive?: (candidate: RouteCandidate, query: DriveQuery) => void;
  /** True while the route is being saved before the drive screen opens (E1). */
  startingDrive?: boolean;
  /** Whether the driver is signed in (E2): decides the note under Start drive. Null while unknown. */
  signedIn?: boolean | null;
}

/** "winding_country_lanes" → "winding country lanes" */
function humanise(value: string): string {
  return value.replace(/_/g, " ");
}

/** 0 → "north", 45 → "north-east", … */
function compassLabel(deg: number): string {
  const names = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

/** The road class carrying most of the route, in UK driver's terms. */
function roadMixLabel(metrics: RouteMetrics): string {
  const labels: Record<RoadClass, string> = {
    motorway: "motorway",
    trunk: "A-roads",
    primary: "A-roads",
    secondary: "B-roads",
    tertiary: "lanes",
    street: "streets",
    service: "streets",
    track: "tracks",
    ferry: "ferry",
    unknown: "mixed roads",
  };
  const merged: Partial<Record<string, number>> = {};
  for (const [cls, share] of Object.entries(metrics.road_class_share) as Array<[RoadClass, number]>) {
    merged[labels[cls]] = (merged[labels[cls]] ?? 0) + share;
  }
  const [top] = Object.entries(merged).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0))[0] ?? ["mixed roads"];
  return top;
}

/** "twisty 76% · open road 74% · mostly A-roads" */
function scoreLine(score: RouteScore): string {
  const m = score.metrics;
  return `twisty ${Math.round(m.curviness * 100)}% · open road ${Math.round((1 - m.urban_share) * 100)}% · mostly ${roadMixLabel(m)}`;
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

/** The curator's clarifying question with an answer box (C4). */
function ClarifyCard({
  question,
  onAnswer,
  busy,
}: {
  question: string;
  onAnswer?: (question: string, answer: string) => void;
  busy: boolean;
}) {
  const [answer, setAnswer] = useState("");
  const canSend = answer.trim().length > 0 && !busy && onAnswer !== undefined;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!canSend) return;
    onAnswer?.(question, answer);
    setAnswer("");
  };
  return (
    <form onSubmit={submit} className="flex flex-col gap-2.5 rounded-xl border border-sky-500/30 bg-sky-500/10 px-3 py-2.5 text-sm text-sky-100">
      <div className="flex items-start gap-2.5">
        <CircleHelp className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
        <span>{question}</span>
      </div>
      {onAnswer && (
        <div className="flex items-center gap-2">
          <label htmlFor="clarify-answer" className="sr-only">
            Your answer
          </label>
          <input
            id="clarify-answer"
            value={answer}
            onChange={(event) => setAnswer(event.target.value)}
            disabled={busy}
            maxLength={500}
            placeholder="Type your answer…"
            autoComplete="off"
            className="h-9 min-w-0 flex-1 rounded-lg border border-sky-400/30 bg-zinc-950/60 px-3 text-sm text-zinc-50 placeholder:text-zinc-500 focus:border-sky-300 focus:outline-none disabled:opacity-60"
          />
          <button
            type="submit"
            disabled={!canSend}
            className={cn(
              "flex h-9 items-center gap-1.5 rounded-lg px-3 text-xs font-semibold transition-colors",
              canSend ? "bg-sky-400 text-zinc-950 hover:bg-sky-300" : "cursor-not-allowed bg-zinc-800 text-zinc-500",
            )}
          >
            {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <MessageCircleReply className="size-3.5" aria-hidden="true" />}
            Answer
          </button>
        </div>
      )}
    </form>
  );
}

export function DriveIntentSummary({
  query,
  model,
  mock,
  latencyMs,
  units = DEFAULT_UNITS,
  clarifications = [],
  onAnswerClarification,
  parsing = false,
  routeStatus = "idle",
  routeError = null,
  candidates = [],
  selectedIndex = 0,
  onSelectCandidate,
  onBuildRoute,
  onStartDrive,
  startingDrive = false,
  signedIn = null,
}: DriveIntentSummaryProps) {
  const { duration, distance } = query;
  const selected = candidates[selectedIndex] ?? null;
  const route = selected?.feature ?? null;
  const isRouting = routeStatus === "locating" || routeStatus === "routing";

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
  const question = clarifyingQuestion(query, clarifications);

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

      {/* Clarifying loop (C4) --------------------------------------------- */}
      {clarifications.length > 0 && (
        <ul className="flex flex-col gap-1 text-xs text-zinc-400">
          {clarifications.map((c) => (
            <li key={c.question} className="truncate">
              <span className="text-zinc-500">{c.question}</span> <span className="text-zinc-200">{c.answer}</span>
            </li>
          ))}
        </ul>
      )}
      {question && <ClarifyCard key={question} question={question} onAnswer={onAnswerClarification} busy={parsing} />}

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

      {/* Map: the driver's area until a route is built, then the selected candidate */}
      <RouteMap route={route} className="h-56 sm:h-72" />

      {/* Candidate picker ------------------------------------------------- */}
      {candidates.length > 0 && (
        <div className="flex flex-col gap-2" aria-label="Route options">
          <div className="text-[11px] uppercase tracking-wider text-zinc-500">
            {candidates.length === 1 ? "Your route" : `${candidates.length} options · tap to compare`}
          </div>
          <div className="grid gap-2 sm:grid-cols-3">
            {candidates.map((c, i) => (
              <button
                key={c.feature.properties.id}
                type="button"
                aria-pressed={i === selectedIndex}
                onClick={() => onSelectCandidate?.(i)}
                className={cn(
                  "rounded-xl border px-3 py-2 text-left transition-colors",
                  i === selectedIndex
                    ? "border-amber-400/70 bg-amber-400/10"
                    : "border-zinc-800 bg-zinc-900/50 hover:border-zinc-600",
                )}
              >
                <div className="flex items-center gap-2 text-sm text-zinc-100">
                  <span>
                    {formatDistance(c.feature.properties.distance_m / 1000, units)} ·{" "}
                    {formatMinutes(Math.round(c.feature.properties.duration_s / 60))}
                  </span>
                  {c.community && (
                    <span className="inline-flex items-center gap-1 rounded-full border border-sky-400/40 bg-sky-400/10 px-1.5 py-0.5 text-[10px] uppercase tracking-wider text-sky-200">
                      <Users className="size-3" aria-hidden="true" />
                      Community
                    </span>
                  )}
                </div>
                {c.community && <div className="truncate text-xs text-zinc-200">{c.community.title}</div>}
                <div className="text-[11px] text-zinc-500">
                  {c.community
                    ? `${c.community.upvote_count} upvotes · starts ${formatDistance(c.community.start_distance_m / 1000, units)} away`
                    : c.heading_deg !== null
                      ? `Heads ${compassLabel(c.heading_deg)}`
                      : c.feature.properties.title}{" "}
                  · match {Math.round(c.score.total * 100)}% · fit {Math.round(c.fit_score * 100)}%
                </div>
                {c.blurb && <div className="mt-1 text-xs leading-snug text-zinc-200">{c.blurb}</div>}
                <div className="mt-0.5 text-[11px] text-zinc-400">{scoreLine(c.score)}</div>
              </button>
            ))}
          </div>
        </div>
      )}

      {routeStatus === "error" && routeError && (
        <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-sm text-rose-100">
          {routeError.message}
        </div>
      )}

      {/* Start the drive (D1): primary once a candidate is selected */}
      {selected && onStartDrive && !isRouting && (
        <button
          type="button"
          disabled={startingDrive}
          onClick={() => onStartDrive(selected, query)}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-semibold text-zinc-950 transition-colors hover:bg-amber-300 disabled:opacity-70"
        >
          {startingDrive ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Navigation className="size-4" aria-hidden="true" />}
          {startingDrive ? "Saving your route…" : "Start drive"}
        </button>
      )}
      {/* Telemetry notice (ISSUES.md #18): one short line, the full wording one tap away. */}
      {selected && onStartDrive && !isRouting && (
        <div className="-mt-2 flex flex-col gap-1">
          <p className="text-center text-[11px] text-zinc-500">
            {signedIn ? (
              "Saved to My drives. Your position is recorded during the drive."
            ) : (
              <>
                Your position is recorded during the drive.
                {signedIn === false && (
                  <>
                    {" "}
                    <Link href="/sign-in?next=%2F" className="text-amber-300/90 underline-offset-2 hover:underline">
                      Sign in
                    </Link>{" "}
                    to find this drive again later.
                  </>
                )}
              </>
            )}
          </p>
          <TelemetryDisclosure />
        </div>
      )}

      <button
        type="button"
        disabled={!onBuildRoute || isRouting}
        onClick={() => onBuildRoute?.(query)}
        className={cn(
          "flex h-12 w-full items-center justify-center gap-2 rounded-xl text-sm font-semibold transition-colors",
          !onBuildRoute || isRouting
            ? "cursor-not-allowed bg-zinc-800 text-zinc-500"
            : selected && onStartDrive
              ? "border border-zinc-700 text-zinc-200 hover:border-zinc-500"
              : "bg-amber-400 text-zinc-950 hover:bg-amber-300",
        )}
      >
        {isRouting ? (
          <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        ) : (
          <Route className="size-4" aria-hidden="true" />
        )}
        {routeStatus === "locating"
          ? "Finding where you are…"
          : routeStatus === "routing"
            ? "Plotting roads…"
            : candidates.length > 0
              ? "Try different roads"
              : question
                ? "Build anyway"
                : "Build my route"}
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
