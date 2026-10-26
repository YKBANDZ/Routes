/**
 * DriveLogger — browser-side transport for drive telemetry.
 *
 * Opens the session (`POST /api/drives`), queues events through the pure
 * EventBatcher, flushes every 15 s or 60 events, and uses `sendBeacon` when
 * the page is being hidden so the last batch (and the "abandoned" end) still
 * gets out. Everything soft-fails: telemetry must never affect the drive.
 */
import type { DriveEvent, DriveOutcome, DriveStartRequest } from "@routes/shared";

import { EventBatcher, shouldSampleFix } from "@routes/shared";

const CLIENT_ID_KEY = "routes:client_id";
let memoryClientId: string | null = null;

/** A random id per browser, kept in localStorage (falls back to this page load). */
export function getClientId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_KEY);
    if (existing) return existing;
    const fresh = crypto.randomUUID();
    window.localStorage.setItem(CLIENT_ID_KEY, fresh);
    return fresh;
  } catch {
    memoryClientId ??= crypto.randomUUID();
    return memoryClientId;
  }
}

/** The browser's id if it has ever driven, without minting one (for "Delete this device's drive history"). */
export function peekClientId(): string | null {
  try {
    return window.localStorage.getItem(CLIENT_ID_KEY) ?? memoryClientId;
  } catch {
    return memoryClientId;
  }
}

export function newSessionId(): string {
  return crypto.randomUUID();
}

/** The drive page's view of the device, for the session row. */
export function describeDevice(): DriveStartRequest["device"] {
  if (typeof navigator === "undefined") return {};
  const nav = navigator as Navigator & { userAgentData?: { platform?: string } };
  return {
    user_agent: navigator.userAgent.slice(0, 400),
    platform: (nav.userAgentData?.platform ?? navigator.platform ?? "").slice(0, 80),
    screen_w: window.screen?.width ?? 0,
    screen_h: window.screen?.height ?? 0,
  };
}

export class DriveLogger {
  private readonly batcher = new EventBatcher();
  private lastFixT: number | null = null;
  private opened = false;
  private opening: Promise<void> | null = null;
  private ended = false;
  private timer: number | null = null;
  /** The screen going dark (app switch, lock) is not the end of a drive: just get the queue out. */
  private readonly onVisibility = () => {
    if (document.visibilityState === "hidden") this.flush(true);
  };
  /** The page going away (tab closed, full navigation) without an explicit end is an abandoned drive. */
  private readonly onPageHide = () => {
    this.end("abandoned", this.options.completedFraction?.() ?? null);
  };

  constructor(
    private readonly start: DriveStartRequest,
    private readonly options: { endpoint?: string; completedFraction?: () => number | null } = {},
  ) {}

  private get endpoint(): string {
    return this.options.endpoint ?? "/api/drives";
  }

  get sessionId(): string {
    return this.start.id;
  }

  /** Open the session and start the flush timer. Safe to call once. */
  begin(): void {
    void this.open();
    this.timer = window.setInterval(() => this.flush(false), 5000);
    document.addEventListener("visibilitychange", this.onVisibility);
    window.addEventListener("pagehide", this.onPageHide);
  }

  /**
   * Stop timers and listeners and send what is left. Does not end the drive:
   * React may unmount and remount the screen (strict mode), and a second
   * logger with the same session id simply carries on.
   */
  dispose(): void {
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    document.removeEventListener("visibilitychange", this.onVisibility);
    window.removeEventListener("pagehide", this.onPageHide);
    this.flush(true);
  }

  /**
   * A save that completed after the drive started (D4): re-send the start
   * with the route id. The server fills a session's missing `route_id` and
   * leaves everything else alone, so this is safe at any point in the drive.
   */
  attachRoute(routeId: string): void {
    if (this.start.route_id === routeId) return;
    this.start.route_id = routeId;
    this.opened = false;
    void this.open();
  }

  /** Queue a fix, at most one per second. */
  fix(event: Extract<DriveEvent, { kind: "fix" }>): void {
    if (this.ended || !shouldSampleFix(this.lastFixT, event.t)) return;
    this.lastFixT = event.t;
    this.push(event);
  }

  log(event: Exclude<DriveEvent, { kind: "fix" | "end" }>): void {
    if (this.ended) return;
    this.push(event);
  }

  /** Close the drive once; later calls are ignored. Flushes immediately. */
  end(outcome: DriveOutcome, completedFraction: number | null, t = Date.now()): void {
    if (this.ended) return;
    this.ended = true;
    this.push({ kind: "end", t, outcome, completed_fraction: completedFraction });
    this.flush(true);
  }

  private push(event: DriveEvent): void {
    this.batcher.push(event, Date.now());
    if (this.batcher.due(Date.now())) this.flush(false);
  }

  private async open(): Promise<void> {
    if (this.opened) return;
    if (this.opening) return this.opening;
    this.opening = (async () => {
      try {
        const response = await fetch(this.endpoint, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(this.start),
          keepalive: true,
        });
        // 503 = database unconfigured: stay silent, keep queueing (bounded by drain limits).
        this.opened = response.ok;
      } catch {
        this.opened = false;
      } finally {
        this.opening = null;
      }
    })();
    return this.opening;
  }

  /**
   * Send the queue. `urgent` uses sendBeacon (survives page hide) and does not
   * wait for the session to be open; otherwise an unopened session is retried first.
   */
  private flush(urgent: boolean): void {
    if (this.batcher.size === 0) return;
    if (!this.opened && !urgent) {
      void this.open().then(() => {
        if (this.opened) this.flush(false);
      });
      return;
    }
    const batch = this.batcher.drain();
    // Until the open request has been confirmed, carry the start payload so the
    // server can open the session itself (a beacon can overtake the open request).
    const body = JSON.stringify({ client_id: this.start.client_id, events: batch, ...(this.opened ? {} : { start: this.start }) });
    const url = `${this.endpoint}/${this.start.id}/events`;
    if (urgent && typeof navigator.sendBeacon === "function") {
      // text/plain avoids a preflight and the route parses the text as JSON.
      if (navigator.sendBeacon(url, new Blob([body], { type: "text/plain" }))) return;
    }
    void fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body, keepalive: true })
      .then((response) => {
        if (!response.ok && response.status >= 500) this.batcher.requeue(batch, Date.now());
      })
      .catch(() => this.batcher.requeue(batch, Date.now()));
  }
}
