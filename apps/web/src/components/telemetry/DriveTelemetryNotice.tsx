"use client";

/**
 * The drive-telemetry notice and the anonymous deletion action (ISSUES.md #18,
 * decided 2026-10-21). The wording lives in @routes/shared so the web app, the
 * phone app and the schema comments all say the same thing.
 *
 *  - <TelemetryDisclosure>: a "What is recorded?" <details> block holding the
 *    full notice and the retention rule, for the line under "Start drive".
 *  - <DeleteDeviceHistoryButton>: "Delete this device's drive history", which
 *    sends the browser's `client_id` to DELETE /api/drives. Only drives made
 *    without signing in carry that id alone, so this is all an anonymous
 *    visitor can (and needs to) delete.
 */
import { LoaderCircle, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useState } from "react";

import { DRIVE_TELEMETRY_NOTICE, DRIVE_TELEMETRY_RETENTION_NOTICE, type DeleteDeviceDrivesResponse } from "@routes/shared";

import { peekClientId } from "@/lib/telemetry/driveLogger";
import { cn } from "@/lib/utils/cn";

export function TelemetryDisclosure({ className }: { className?: string }) {
  return (
    <details className={cn("group text-[11px] text-zinc-500", className)}>
      <summary className="cursor-pointer select-none text-center underline-offset-2 hover:text-zinc-300 hover:underline">What is recorded?</summary>
      <div className="mx-auto mt-2 flex max-w-md flex-col gap-1.5 rounded-xl border border-zinc-800 bg-zinc-900/60 px-3 py-2.5 text-left text-xs leading-relaxed text-zinc-400">
        <p>{DRIVE_TELEMETRY_NOTICE}</p>
        <p>
          {DRIVE_TELEMETRY_RETENTION_NOTICE} Drives made on this device without signing in can be deleted from{" "}
          <Link href="/me" className="text-amber-300/90 underline-offset-2 hover:underline">
            My drives
          </Link>{" "}
          as well.
        </p>
      </div>
    </details>
  );
}

/** Delete every anonymous drive this browser made. Reports the outcome inline; `onDeleted` fires with the count. */
export function DeleteDeviceHistoryButton({ onDeleted, className }: { onDeleted?: (deleted: number) => void; className?: string }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const remove = useCallback(async () => {
    const clientId = peekClientId();
    if (!clientId) {
      setMessage("This device has no drive history yet.");
      return;
    }
    if (!window.confirm("Delete this device's drive history? The GPS logs of every drive made from this browser without signing in will be erased.")) return;
    setBusy(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/drives?client_id=${encodeURIComponent(clientId)}`, { method: "DELETE" });
      const payload = (await response.json()) as DeleteDeviceDrivesResponse;
      if (!payload.ok) {
        setMessage(payload.error.message);
        return;
      }
      setMessage(payload.deleted === 0 ? "No drive history was found for this device." : `Deleted ${payload.deleted} drive${payload.deleted === 1 ? "" : "s"} made from this device.`);
      onDeleted?.(payload.deleted);
    } catch {
      setMessage("Couldn't reach the server. Check the connection and try again.");
    } finally {
      setBusy(false);
    }
  }, [onDeleted]);

  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <button
        type="button"
        disabled={busy}
        onClick={remove}
        className="flex h-9 w-fit items-center gap-1.5 rounded-full border border-rose-500/40 px-3 text-xs text-rose-200 hover:bg-rose-500/10 disabled:opacity-60"
      >
        {busy ? <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" /> : <Trash2 className="size-3.5" aria-hidden="true" />}
        Delete this device&apos;s drive history
      </button>
      {message && (
        <p role="status" className="text-xs text-zinc-400">
          {message}
        </p>
      )}
    </div>
  );
}
