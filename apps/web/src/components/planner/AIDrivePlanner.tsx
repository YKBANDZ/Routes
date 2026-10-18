"use client";

/**
 * AIDrivePlanner — the chat-centric discovery surface.
 *
 * Layout (mobile-first):
 *   1. Headline + the intelligent input ("Where does the road take you today?")
 *   2. Smart tags (duration / road / vibe) that mix and match with typed text
 *   3. Submit → loading shimmer → DriveIntentSummary, or an error card
 *
 * All state lives in useDrivePlanner; this component only renders and wires
 * events. Submitting with ⌘/Ctrl+Enter is supported for desktop users.
 */
import { AnimatePresence, motion } from "framer-motion";
import { CircleAlert, LoaderCircle, RotateCcw, Send, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type KeyboardEvent } from "react";

import type { DriveQuery, RouteCandidate, SaveRouteResponse } from "@routes/shared";

import { useDrivePlanner } from "@/hooks/useDrivePlanner";
import { useRoutePlanner } from "@/hooks/useRoutePlanner";
import { useCurrentUser } from "@/lib/auth/currentUser";
import { stashCandidate } from "@/lib/drive/handoff";
import { saveRequestFor } from "@/lib/routes/saved";
import { summariseCandidate } from "@/lib/telemetry/batcher";
import { newSessionId } from "@/lib/telemetry/driveLogger";
import { cn } from "@/lib/utils/cn";

/** How long "Start drive" waits for the save before driving with an unsaved route. */
const SAVE_TIMEOUT_MS = 8000;

/** Save the candidate as an unlisted route (E1); null when the save failed or timed out. */
async function saveRoute(candidate: RouteCandidate, query: DriveQuery, prompt: string, model: string): Promise<string | null> {
  if (candidate.source !== "generated") return candidate.community?.id ?? null;
  try {
    const response = await fetch("/api/routes/save", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(saveRequestFor(candidate, query, prompt, model)),
      signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
    });
    const payload = (await response.json()) as SaveRouteResponse;
    return payload.ok ? payload.id : null;
  } catch {
    return null;
  }
}
import { DriveIntentSummary } from "./DriveIntentSummary";
import { SmartTagBar } from "./SmartTagBar";

const PLACEHOLDER = "Where does the road take you today?";

/** One-tap examples shown while the planner is idle. */
const EXAMPLE_PROMPTS: ReadonlyArray<string> = [
  "A 1-hour coastal loop with lots of twisty corners, avoiding motorways",
  "Peaceful sunrise cruise through forest roads, back in time for breakfast",
  "Two hours of mountain passes, don't care about traffic, want views",
];

const LOADING_LINES: ReadonlyArray<string> = [
  "Reading the road between the lines…",
  "Weighing corners against cruising…",
  "Checking what you asked to avoid…",
];

export function AIDrivePlanner() {
  const { state, setPrompt, toggleTag, submit, answerClarification, cancel, reset: resetIntent, canSubmit } = useDrivePlanner();
  const routing = useRoutePlanner();
  const router = useRouter();
  const me = useCurrentUser();
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const isLoading = state.status === "loading";

  // Save the chosen candidate (E1) so the drive has a shareable id, then hand
  // it to the drive screen (D1) via sessionStorage with what the telemetry
  // session records about this choice. A failed save still starts the drive.
  const [startingDrive, setStartingDrive] = useState(false);
  const startDrive = useCallback(
    async (candidate: RouteCandidate, query: DriveQuery) => {
      if (startingDrive) return;
      setStartingDrive(true);
      const route_id = await saveRoute(candidate, query, state.prompt, state.result?.model ?? "");
      const offered = routing.candidates.map(summariseCandidate);
      const chosen = Math.max(0, routing.candidates.indexOf(candidate));
      const id = stashCandidate(candidate, query.avoid, { query, offered, chosen_index: chosen, session_id: newSessionId(), route_id });
      setStartingDrive(false);
      if (id) router.push(`/drive/${encodeURIComponent(id)}`);
    },
    [router, routing.candidates, startingDrive, state.prompt, state.result],
  );

  // Starting over clears both stages; a new parse also drops stale routes.
  const reset = useCallback(() => {
    routing.reset();
    resetIntent();
  }, [routing, resetIntent]);
  const submitAll = useCallback(() => {
    routing.reset();
    return submit();
  }, [routing, submit]);
  // An answer re-parses the intent, so any routes built from the old one are stale.
  const answer = useCallback(
    (question: string, text: string) => {
      routing.reset();
      void answerClarification(question, text);
    },
    [routing, answerClarification],
  );

  // Auto-grow the textarea with content (capped by CSS max-height).
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${el.scrollHeight}px`;
  }, [state.prompt]);

  const onKeyDown = useCallback(
    (event: KeyboardEvent<HTMLTextAreaElement>) => {
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        event.preventDefault();
        void submitAll();
      }
    },
    [submitAll],
  );

  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pb-16 pt-8 sm:pt-14">
      {/* Headline (the wordmark is in the site header) ----------------------- */}
      <header className="flex flex-col gap-2">
        <h1 className="text-3xl font-semibold tracking-tight text-zinc-50 sm:text-4xl">
          Don&apos;t know where to drive?
        </h1>
        <p className="text-sm text-zinc-400 sm:text-base">
          Describe the drive you&apos;re in the mood for, or tap a few tags. The curator turns it into a route.
        </p>
      </header>

      {/* Input -------------------------------------------------------------- */}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void submitAll();
        }}
        className="flex flex-col gap-4"
      >
        <div
          className={cn(
            "relative rounded-2xl border bg-zinc-900/70 shadow-lg shadow-black/30 transition-colors",
            "focus-within:border-amber-400/70",
            isLoading ? "border-amber-400/40" : "border-zinc-800",
          )}
        >
          <label htmlFor="drive-prompt" className="sr-only">
            {PLACEHOLDER}
          </label>
          <textarea
            id="drive-prompt"
            ref={textareaRef}
            value={state.prompt}
            onChange={(event) => setPrompt(event.target.value)}
            onKeyDown={onKeyDown}
            placeholder={PLACEHOLDER}
            rows={1}
            maxLength={1000}
            disabled={isLoading}
            autoComplete="off"
            enterKeyHint="send"
            className="block max-h-48 w-full resize-none bg-transparent px-4 pb-14 pt-4 text-base leading-relaxed text-zinc-50 placeholder:text-zinc-500 focus:outline-none disabled:opacity-70"
          />

          <div className="absolute inset-x-3 bottom-3 flex items-center justify-between gap-2">
            <span className="text-[11px] text-zinc-600">
              {state.selectedTagIds.length > 0
                ? `${state.selectedTagIds.length} tag${state.selectedTagIds.length === 1 ? "" : "s"} selected`
                : "⌘↵ to send"}
            </span>

            <div className="flex items-center gap-2">
              {isLoading ? (
                <button
                  type="button"
                  onClick={cancel}
                  className="flex h-9 items-center gap-1.5 rounded-full border border-zinc-700 px-3 text-xs text-zinc-300 hover:border-zinc-500"
                >
                  <X className="size-3.5" aria-hidden="true" />
                  Cancel
                </button>
              ) : (
                (state.result || state.prompt || state.selectedTagIds.length > 0) && (
                  <button
                    type="button"
                    onClick={reset}
                    aria-label="Start over"
                    className="flex size-9 items-center justify-center rounded-full border border-zinc-700 text-zinc-400 hover:border-zinc-500 hover:text-zinc-200"
                  >
                    <RotateCcw className="size-4" aria-hidden="true" />
                  </button>
                )
              )}

              <motion.button
                type="submit"
                disabled={!canSubmit}
                whileTap={{ scale: 0.95 }}
                aria-label="Plan my drive"
                className={cn(
                  "flex h-9 items-center gap-2 rounded-full px-4 text-sm font-semibold transition-colors",
                  canSubmit
                    ? "bg-amber-400 text-zinc-950 hover:bg-amber-300"
                    : "cursor-not-allowed bg-zinc-800 text-zinc-500",
                )}
              >
                {isLoading ? (
                  <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
                ) : (
                  <Send className="size-4" aria-hidden="true" />
                )}
                <span className="hidden sm:inline">{isLoading ? "Curating" : "Plan drive"}</span>
              </motion.button>
            </div>
          </div>
        </div>

        <SmartTagBar selectedTagIds={state.selectedTagIds} onToggle={toggleTag} disabled={isLoading} />
      </form>

      {/* Results / states ---------------------------------------------------- */}
      <AnimatePresence mode="wait">
        {state.status === "idle" && !state.result && (
          <motion.div
            key="examples"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="flex flex-col gap-2"
          >
            <span className="text-[11px] uppercase tracking-wider text-zinc-500">Try one of these</span>
            {EXAMPLE_PROMPTS.map((example) => (
              <button
                key={example}
                type="button"
                onClick={() => {
                  setPrompt(example);
                  textareaRef.current?.focus();
                }}
                className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-3 text-left text-sm text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
              >
                “{example}”
              </button>
            ))}
          </motion.div>
        )}

        {isLoading && !state.result && (
          <motion.div
            key="loading"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="status"
            className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-950/60 p-5"
          >
            <div className="flex items-center gap-3 text-sm text-zinc-300">
              <LoaderCircle className="size-4 animate-spin text-amber-300" aria-hidden="true" />
              <RotatingText lines={LOADING_LINES} />
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {Array.from({ length: 4 }).map((_, i) => (
                <div key={i} className="h-14 animate-pulse rounded-xl bg-zinc-800/60" />
              ))}
            </div>
          </motion.div>
        )}

        {state.status === "error" && state.error && (
          <motion.div
            key="error"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0 }}
            role="alert"
            className="flex items-start gap-3 rounded-2xl border border-rose-500/40 bg-rose-500/10 p-4 text-sm text-rose-100"
          >
            <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
            <div className="flex flex-col gap-1">
              <span className="font-medium">{errorTitle(state.error.code)}</span>
              <span className="text-rose-200/80">{state.error.message}</span>
            </div>
          </motion.div>
        )}

        {(state.status === "success" || (isLoading && state.clarifications.length > 0)) && state.result && (
          <DriveIntentSummary
            key="result"
            query={state.result.query}
            model={state.result.model}
            mock={state.result.mock}
            latencyMs={state.result.latencyMs}
            clarifications={state.clarifications}
            onAnswerClarification={answer}
            parsing={isLoading}
            routeStatus={routing.status}
            routeError={routing.error}
            candidates={routing.candidates}
            selectedIndex={routing.selectedIndex}
            onSelectCandidate={routing.select}
            onBuildRoute={routing.build}
            onStartDrive={startDrive}
            startingDrive={startingDrive}
            signedIn={me.status === "loading" ? null : me.status === "signed_in"}
            units={me.status === "signed_in" ? me.user.units : undefined}
          />
        )}
      </AnimatePresence>
    </div>
  );
}

/** Human-friendly title per error code. */
function errorTitle(code: string): string {
  switch (code) {
    case "empty_request":
      return "Nothing to plan yet";
    case "no_credentials":
      return "AI not configured";
    case "rate_limited":
      return "Curator is busy";
    case "refusal":
      return "Couldn't process that";
    case "network":
      return "Connection problem";
    default:
      return "Something went wrong";
  }
}

/** Cycles through loading copy every ~1.6s so long waits feel alive. */
function RotatingText({ lines }: { lines: ReadonlyArray<string> }) {
  const indexRef = useRef(0);
  const spanRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      indexRef.current = (indexRef.current + 1) % lines.length;
      if (spanRef.current) spanRef.current.textContent = lines[indexRef.current];
    }, 1600);
    return () => window.clearInterval(id);
  }, [lines]);

  return <span ref={spanRef}>{lines[0]}</span>;
}
