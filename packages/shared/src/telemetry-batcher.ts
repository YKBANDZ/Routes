/**
 * Pure batching rules for drive telemetry, kept separate from the browser
 * transport so they can be unit-tested: when to sample a fix, when a buffer
 * is full enough to send, and how to summarise candidates for the session.
 */
import type { RouteCandidate } from "./routes";
import type { DriveCandidateSummary, DriveEvent } from "./telemetry";

/** Record at most one fix per second; real `watchPosition` can fire faster. */
export const FIX_SAMPLE_MS = 1000;
/** Send when this many events are waiting… */
export const BATCH_MAX_EVENTS = 60;
/** …or this long after the first unsent event. */
export const BATCH_MAX_WAIT_MS = 15_000;

export function shouldSampleFix(lastFixT: number | null, t: number): boolean {
  return lastFixT === null || t - lastFixT >= FIX_SAMPLE_MS;
}

/** A FIFO of unsent events with the two flush rules. */
export class EventBatcher {
  private queue: DriveEvent[] = [];
  private firstQueuedAt: number | null = null;

  push(event: DriveEvent, now: number): void {
    this.queue.push(event);
    if (this.firstQueuedAt === null) this.firstQueuedAt = now;
  }

  get size(): number {
    return this.queue.length;
  }

  /** True when a batch should go now. */
  due(now: number): boolean {
    if (this.queue.length === 0) return false;
    return this.queue.length >= BATCH_MAX_EVENTS || (this.firstQueuedAt !== null && now - this.firstQueuedAt >= BATCH_MAX_WAIT_MS);
  }

  /** Take everything queued (at most `limit`), oldest first. */
  drain(limit = 500): DriveEvent[] {
    const batch = this.queue.splice(0, limit);
    this.firstQueuedAt = this.queue.length > 0 ? this.firstQueuedAt : null;
    return batch;
  }

  /** Put a failed batch back at the front so order is preserved. */
  requeue(batch: DriveEvent[], now: number): void {
    this.queue.unshift(...batch);
    if (this.firstQueuedAt === null) this.firstQueuedAt = now;
  }
}

/** What the session keeps about each candidate the picker showed. */
export function summariseCandidate(c: RouteCandidate): DriveCandidateSummary {
  return {
    id: c.feature.properties.id,
    source: c.source,
    community_id: c.community?.id ?? null,
    distance_m: c.feature.properties.distance_m,
    duration_s: c.feature.properties.duration_s,
    score_total: clamp01(c.score.total),
    fit_score: clamp01(c.fit_score),
    heading_deg: c.heading_deg,
  };
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0));
}
