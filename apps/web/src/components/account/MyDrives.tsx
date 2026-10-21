"use client";

/**
 * My drives (E2): the signed-in driver's saved routes with Drive / Share /
 * Publish / Delete, a small profile card (name, units, sign out) and the
 * "delete my drive history" action from ISSUES.md #18.
 */
import { CircleAlert, Globe, Link2, LoaderCircle, LogOut, Navigation, Repeat, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
  DRIVE_TELEMETRY_NOTICE,
  DRIVE_TELEMETRY_RETENTION_NOTICE,
  formatDistance,
  formatMinutes,
  type DeleteDrivesResponse,
  type DeleteRouteResponse,
  type DistanceUnit,
  type MeResponse,
  type MyRouteSummary,
  type MyRoutesResponse,
  type UpdateRouteResponse,
} from "@routes/shared";

import { Avatar } from "@/components/site/SiteHeader";
import { DeleteDeviceHistoryButton } from "@/components/telemetry/DriveTelemetryNotice";
import { setCurrentUser, signOut, useCurrentUser } from "@/lib/auth/currentUser";
import { peekClientId } from "@/lib/telemetry/driveLogger";
import { cn } from "@/lib/utils/cn";

type RoutesState = { kind: "loading" } | { kind: "ready"; routes: MyRouteSummary[] } | { kind: "error"; message: string };

export function MyDrives() {
  const me = useCurrentUser();
  const router = useRouter();
  const [routes, setRoutes] = useState<RoutesState>({ kind: "loading" });
  const [notice, setNotice] = useState<string | null>(null);
  // Bumped to refetch the list (after the drive history is deleted).
  const [reloadKey, setReloadKey] = useState(0);
  const load = useCallback(() => setReloadKey((k) => k + 1), []);

  useEffect(() => {
    if (me.status !== "signed_in") return;
    let cancelled = false;
    fetch("/api/me/routes", { cache: "no-store" })
      .then((response) => response.json() as Promise<MyRoutesResponse>)
      .then((payload) => {
        if (cancelled) return;
        setRoutes(payload.ok ? { kind: "ready", routes: payload.routes } : { kind: "error", message: payload.error.message });
      })
      .catch(() => {
        if (!cancelled) setRoutes({ kind: "error", message: "Couldn't load your drives. Check the connection and try again." });
      });
    return () => {
      cancelled = true;
    };
  }, [me.status, reloadKey]);

  const patchRoute = useCallback(async (id: string, body: Record<string, unknown>) => {
    const response = await fetch(`/api/routes/${id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const payload = (await response.json()) as UpdateRouteResponse;
    if (!payload.ok) throw new Error(payload.error.message);
    setRoutes((s) => (s.kind === "ready" ? { kind: "ready", routes: s.routes.map((r) => (r.id === id ? { ...r, ...payload.route } : r)) } : s));
  }, []);

  const deleteRoute = useCallback(async (route: MyRouteSummary) => {
    if (!window.confirm(`Delete "${route.title}"? Anyone with its link will lose it too.`)) return;
    const response = await fetch(`/api/routes/${route.id}`, { method: "DELETE" });
    const payload = (await response.json()) as DeleteRouteResponse;
    if (!payload.ok) {
      setNotice(payload.error.message);
      return;
    }
    setRoutes((s) => (s.kind === "ready" ? { kind: "ready", routes: s.routes.filter((r) => r.id !== route.id) } : s));
  }, []);

  const deleteHistory = useCallback(async () => {
    if (!window.confirm("Delete your drive history? The GPS logs of every drive you made while signed in, and of this device's drives before you signed in, will be erased. Saved routes stay.")) return;
    // The browser's anonymous id goes along so the drives made here before signing in are covered too (ISSUES.md #18).
    const clientId = peekClientId();
    const response = await fetch(`/api/me/drives${clientId ? `?client_id=${encodeURIComponent(clientId)}` : ""}`, { method: "DELETE" });
    const payload = (await response.json()) as DeleteDrivesResponse;
    setNotice(payload.ok ? `Deleted ${payload.deleted} drive${payload.deleted === 1 ? "" : "s"} of history.` : payload.error.message);
    if (payload.ok) load();
  }, [load]);

  const setUnits = useCallback(
    async (units: DistanceUnit) => {
      const response = await fetch("/api/me", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ units }) });
      const payload = (await response.json()) as MeResponse;
      if (payload.ok && payload.user) setCurrentUser(payload.user);
      else if (!payload.ok) setNotice(payload.error.message);
    },
    [],
  );

  const leave = useCallback(async () => {
    await signOut();
    router.push("/");
  }, [router]);

  if (me.status === "loading") {
    return (
      <div className="flex items-center gap-2 text-sm text-zinc-400">
        <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
        Loading…
      </div>
    );
  }

  if (me.status === "anonymous") {
    return (
      <>
        <div className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
          <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">My drives</h1>
          <p className="text-sm text-zinc-400">
            {me.configured ? "Sign in to find the drives you save, share them and publish the good ones." : "Sign-in isn't configured on this server yet."}
          </p>
          {me.configured && (
            <Link href="/sign-in?next=%2Fme" className="flex h-11 items-center justify-center rounded-xl bg-amber-400 text-sm font-semibold text-zinc-950 hover:bg-amber-300">
              Sign in
            </Link>
          )}
        </div>

        {/* Anonymous drive history (ISSUES.md #18): the device can delete what it recorded. */}
        <section className="flex flex-col gap-2 rounded-2xl border border-zinc-800 p-5">
          <h2 className="text-sm font-semibold text-zinc-200">Your drive history on this device</h2>
          <p className="text-xs leading-relaxed text-zinc-500">{DRIVE_TELEMETRY_NOTICE}</p>
          <p className="text-xs leading-relaxed text-zinc-500">
            {DRIVE_TELEMETRY_RETENTION_NOTICE} Drives made from this browser without signing in can be deleted here.
          </p>
          <DeleteDeviceHistoryButton className="mt-1" />
        </section>
      </>
    );
  }

  const units = me.user.units;

  return (
    <>
      {/* Profile ------------------------------------------------------------- */}
      <section className="flex flex-col gap-4 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
        <div className="flex items-center gap-3">
          <Avatar name={me.user.display_name} className="size-11 text-base" />
          <div className="min-w-0 flex-1">
            <h1 className="truncate text-xl font-semibold tracking-tight text-zinc-50">{me.user.display_name}</h1>
            <p className="truncate text-sm text-zinc-500">@{me.user.handle}</p>
          </div>
          <button
            type="button"
            onClick={leave}
            className="flex h-9 items-center gap-1.5 rounded-full border border-zinc-700 px-3 text-xs text-zinc-300 hover:border-zinc-500 hover:text-zinc-100"
          >
            <LogOut className="size-3.5" aria-hidden="true" />
            Sign out
          </button>
        </div>
        <div className="flex items-center justify-between gap-3 text-sm">
          <span className="text-zinc-400">Distances in</span>
          <div role="radiogroup" aria-label="Units" className="flex rounded-full border border-zinc-800 p-0.5">
            {(["mi", "km"] as const).map((u) => (
              <button
                key={u}
                type="button"
                role="radio"
                aria-checked={units === u}
                onClick={() => units !== u && setUnits(u)}
                className={cn("h-8 rounded-full px-3 text-xs font-medium transition-colors", units === u ? "bg-amber-400 text-zinc-950" : "text-zinc-400 hover:text-zinc-100")}
              >
                {u === "mi" ? "miles" : "km"}
              </button>
            ))}
          </div>
        </div>
      </section>

      {notice && (
        <div role="status" className="flex items-start gap-2 rounded-xl border border-zinc-700 bg-zinc-900/70 px-3 py-2.5 text-sm text-zinc-200">
          <CircleAlert className="mt-0.5 size-4 shrink-0 text-amber-300" aria-hidden="true" />
          <span className="flex-1">{notice}</span>
          <button type="button" onClick={() => setNotice(null)} className="text-xs text-zinc-500 hover:text-zinc-300">
            Dismiss
          </button>
        </div>
      )}

      {/* Saved routes ------------------------------------------------------ */}
      <section className="flex flex-col gap-3">
        <div className="flex items-baseline justify-between">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-zinc-400">Saved drives</h2>
          {routes.kind === "ready" && <span className="text-xs text-zinc-600">{routes.routes.length}</span>}
        </div>

        {routes.kind === "loading" && (
          <div className="flex flex-col gap-2">
            {Array.from({ length: 3 }).map((_, i) => (
              <div key={i} className="h-24 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/40" />
            ))}
          </div>
        )}
        {routes.kind === "error" && (
          <div role="alert" className="rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-sm text-rose-100">
            {routes.message}
          </div>
        )}
        {routes.kind === "ready" && routes.routes.length === 0 && (
          <div className="flex flex-col gap-3 rounded-2xl border border-dashed border-zinc-800 p-5 text-sm text-zinc-400">
            <p>Nothing saved yet. Every drive you start while signed in lands here.</p>
            <Link href="/" className="text-amber-300 hover:text-amber-200">
              Plan a drive →
            </Link>
          </div>
        )}
        {routes.kind === "ready" &&
          routes.routes.map((route) => <RouteCard key={route.id} route={route} units={units} onPatch={patchRoute} onDelete={deleteRoute} onNotice={setNotice} />)}
      </section>

      {/* Privacy ------------------------------------------------------------- */}
      <section className="flex flex-col gap-2 rounded-2xl border border-zinc-800 p-5">
        <h2 className="text-sm font-semibold text-zinc-200">Your drive history</h2>
        <p className="text-xs leading-relaxed text-zinc-500">{DRIVE_TELEMETRY_NOTICE}</p>
        <p className="text-xs leading-relaxed text-zinc-500">
          {DRIVE_TELEMETRY_RETENTION_NOTICE} Deleting here also removes the drives this browser made before you signed in. Saved routes are kept.
        </p>
        <button type="button" onClick={deleteHistory} className="mt-1 flex h-9 w-fit items-center gap-1.5 rounded-full border border-rose-500/40 px-3 text-xs text-rose-200 hover:bg-rose-500/10">
          <Trash2 className="size-3.5" aria-hidden="true" />
          Delete my drive history
        </button>
      </section>
    </>
  );
}

function RouteCard({
  route,
  units,
  onPatch,
  onDelete,
  onNotice,
}: {
  route: MyRouteSummary;
  units: DistanceUnit;
  onPatch: (id: string, body: Record<string, unknown>) => Promise<void>;
  onDelete: (route: MyRouteSummary) => Promise<void>;
  onNotice: (message: string | null) => void;
}) {
  const [busy, setBusy] = useState<"publish" | "delete" | null>(null);
  const [copied, setCopied] = useState(false);
  const isPublic = route.visibility === "public";
  const minutes = route.estimated_duration_s !== null ? Math.round(route.estimated_duration_s / 60) : null;

  const share = useCallback(async () => {
    const url = `${window.location.origin}/drive/${route.id}`;
    try {
      if (typeof navigator.share === "function") {
        await navigator.share({ title: route.title, url });
        return;
      }
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      onNotice(`Copy this link: ${url}`);
    }
  }, [route.id, route.title, onNotice]);

  const togglePublish = useCallback(async () => {
    setBusy("publish");
    try {
      await onPatch(route.id, { visibility: isPublic ? "unlisted" : "public" });
    } catch (error) {
      onNotice(error instanceof Error ? error.message : "Couldn't update the route.");
    } finally {
      setBusy(null);
    }
  }, [onPatch, route.id, isPublic, onNotice]);

  const remove = useCallback(async () => {
    setBusy("delete");
    try {
      await onDelete(route);
    } finally {
      setBusy(null);
    }
  }, [onDelete, route]);

  return (
    <article className="flex flex-col gap-3 rounded-2xl border border-zinc-800 bg-zinc-900/50 p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <h3 className="truncate text-base font-medium text-zinc-100">{route.title}</h3>
          <p className="text-xs text-zinc-500">
            {formatDistance(route.distance_m / 1000, units)}
            {minutes !== null && ` · ${formatMinutes(minutes)}`}
            {route.is_loop && " · loop"}
            {route.origin_label && ` · from ${route.origin_label}`}
          </p>
          {route.description && <p className="mt-1 line-clamp-2 text-sm text-zinc-400">{route.description}</p>}
        </div>
        <span
          className={cn(
            "shrink-0 rounded-full border px-2 py-0.5 text-[11px]",
            isPublic ? "border-emerald-400/50 text-emerald-300" : "border-zinc-700 text-zinc-400",
          )}
        >
          {isPublic ? "Public" : "Unlisted"}
        </span>
      </div>

      <p className="text-[11px] text-zinc-600">
        Saved {formatDate(route.created_at)}
        {route.drives > 0 && ` · driven ${route.drives} time${route.drives === 1 ? "" : "s"}`}
        {route.last_driven_at && `, last ${formatDate(route.last_driven_at)}`}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <Link href={`/drive/${route.id}`} className="flex h-9 items-center gap-1.5 rounded-full bg-amber-400 px-3.5 text-xs font-semibold text-zinc-950 hover:bg-amber-300">
          <Navigation className="size-3.5" aria-hidden="true" />
          Drive
        </Link>
        <button type="button" onClick={share} className="flex h-9 items-center gap-1.5 rounded-full border border-zinc-700 px-3 text-xs text-zinc-200 hover:border-zinc-500">
          <Link2 className="size-3.5" aria-hidden="true" />
          {copied ? "Copied" : "Share"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={togglePublish}
          className="flex h-9 items-center gap-1.5 rounded-full border border-zinc-700 px-3 text-xs text-zinc-200 hover:border-zinc-500 disabled:opacity-60"
        >
          {busy === "publish" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : isPublic ? <Repeat className="size-3.5" aria-hidden="true" /> : <Globe className="size-3.5" aria-hidden="true" />}
          {isPublic ? "Unpublish" : "Publish"}
        </button>
        <button
          type="button"
          disabled={busy !== null}
          onClick={remove}
          aria-label={`Delete ${route.title}`}
          className="ml-auto flex size-9 items-center justify-center rounded-full border border-zinc-800 text-zinc-500 hover:border-rose-500/50 hover:text-rose-300 disabled:opacity-60"
        >
          {busy === "delete" ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="size-4" aria-hidden="true" />}
        </button>
      </div>
    </article>
  );
}

function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-GB", { day: "numeric", month: "short", year: date.getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
}
