/**
 * DriveLogger (mobile) — transport for drive telemetry (E0) on the phone.
 *
 * Opens the session (`POST /api/drives`), queues events through the shared
 * `EventBatcher`, flushes every 15 s or 60 events, and flushes when the app
 * goes to the background. The phone has no `sendBeacon`; a drive that is
 * never ended explicitly stays open until the server sees an `end`. Everything
 * soft-fails: telemetry must never affect the drive.
 */
import AsyncStorage from "@react-native-async-storage/async-storage";
import Constants from "expo-constants";
import { AppState, Dimensions, Platform, type AppStateStatus, type NativeEventSubscription } from "react-native";

import { EventBatcher, shouldSampleFix, type DriveEvent, type DriveOutcome, type DriveStartRequest } from "@routes/shared";

import { authHeaders } from "@/lib/api";
import { API_URL } from "@/lib/config";
import { newSessionId } from "@/lib/drive/handoff";

const CLIENT_ID_KEY = "routes:client_id";
let clientId: string | null = null;

/** A random id per install, kept in AsyncStorage (the anonymous `client_id` of telemetry sessions). */
export async function loadClientId(): Promise<string> {
  if (clientId) return clientId;
  try {
    const existing = await AsyncStorage.getItem(CLIENT_ID_KEY);
    if (existing) {
      clientId = existing;
      return existing;
    }
    const fresh = newSessionId();
    await AsyncStorage.setItem(CLIENT_ID_KEY, fresh);
    clientId = fresh;
    return fresh;
  } catch {
    clientId ??= newSessionId();
    return clientId;
  }
}

/** The drive screen's view of the device, for the session row. */
export function describeDevice(): DriveStartRequest["device"] {
  const { width, height } = Dimensions.get("window");
  return {
    user_agent: `Routes mobile ${Constants.expoConfig?.version ?? "0.0.0"} (${Platform.OS} ${Platform.Version})`.slice(0, 400),
    platform: Platform.OS.slice(0, 80),
    screen_w: Math.round(width),
    screen_h: Math.round(height),
  };
}

export class DriveLogger {
  private readonly batcher = new EventBatcher();
  private lastFixT: number | null = null;
  private opened = false;
  private opening: Promise<void> | null = null;
  private ended = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private appState: NativeEventSubscription | null = null;

  constructor(
    private readonly start: DriveStartRequest,
    private readonly options: { completedFraction?: () => number | null } = {},
  ) {}

  private get endpoint(): string {
    return `${API_URL}/api/drives`;
  }

  get sessionId(): string {
    return this.start.id;
  }

  /** Open the session and start the flush timer. Safe to call once. */
  begin(): void {
    void this.open();
    this.timer = setInterval(() => this.flush(), 5000);
    this.appState = AppState.addEventListener("change", (state: AppStateStatus) => {
      // Going dark (app switch, lock) is not the end of a drive: just get the queue out.
      if (state !== "active") this.flush();
    });
  }

  /** Stop timers and listeners and send what is left. Does not end the drive (the screen may remount). */
  dispose(): void {
    if (this.timer !== null) clearInterval(this.timer);
    this.timer = null;
    this.appState?.remove();
    this.appState = null;
    this.flush();
  }

  /** A save that completed after the drive started (D4): re-send the start with the route id. */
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
    this.push({ kind: "end", t, outcome, completed_fraction: completedFraction ?? this.options.completedFraction?.() ?? null });
    this.flush();
  }

  private push(event: DriveEvent): void {
    this.batcher.push(event, Date.now());
    if (this.batcher.due(Date.now())) this.flush();
  }

  private async open(): Promise<void> {
    if (this.opened) return;
    if (this.opening) return this.opening;
    this.opening = (async () => {
      try {
        const response = await fetch(this.endpoint, { method: "POST", headers: await authHeaders(), body: JSON.stringify(this.start) });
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

  /** Send the queue; an unopened session is retried first, carrying the start payload so the server can open it. */
  private flush(): void {
    if (this.batcher.size === 0) return;
    if (!this.opened && !this.opening) {
      void this.open().then(() => {
        if (this.opened) this.flush();
      });
      return;
    }
    const batch = this.batcher.drain();
    const body = JSON.stringify({ client_id: this.start.client_id, events: batch, ...(this.opened ? {} : { start: this.start }) });
    void authHeaders()
      .then((headers) => fetch(`${this.endpoint}/${this.start.id}/events`, { method: "POST", headers, body }))
      .then((response) => {
        if (!response.ok && response.status >= 500) this.batcher.requeue(batch, Date.now());
      })
      .catch(() => this.batcher.requeue(batch, Date.now()));
  }
}
