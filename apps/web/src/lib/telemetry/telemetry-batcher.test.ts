/**
 * Telemetry batching tests. Run: npm test (node:test via tsx)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DriveEventSchema, DriveEventsRequestSchema, DriveStartRequestSchema, type DriveEvent, type RouteCandidate } from "@routes/shared";

import { BATCH_MAX_EVENTS, BATCH_MAX_WAIT_MS, EventBatcher, FIX_SAMPLE_MS, shouldSampleFix, summariseCandidate } from "@routes/shared";

const t0 = 1_700_000_000_000;
const fix = (t: number): DriveEvent => ({ kind: "fix", t, lng: -0.1, lat: 50.9, acc: 5, hdg: 90, spd: 20, along: 100, off: 2 });

describe("shouldSampleFix", () => {
  it("takes the first fix and then at most one per second", () => {
    assert.equal(shouldSampleFix(null, t0), true);
    assert.equal(shouldSampleFix(t0, t0 + FIX_SAMPLE_MS - 1), false);
    assert.equal(shouldSampleFix(t0, t0 + FIX_SAMPLE_MS), true);
  });
});

describe("EventBatcher", () => {
  it("is due by count or by age of the oldest event", () => {
    const b = new EventBatcher();
    assert.equal(b.due(t0), false);
    b.push(fix(t0), t0);
    assert.equal(b.due(t0 + BATCH_MAX_WAIT_MS - 1), false);
    assert.equal(b.due(t0 + BATCH_MAX_WAIT_MS), true);
    const c = new EventBatcher();
    for (let i = 0; i < BATCH_MAX_EVENTS; i += 1) c.push(fix(t0 + i), t0 + i);
    assert.equal(c.due(t0 + BATCH_MAX_EVENTS), true);
  });

  it("drains oldest first, requeues a failed batch in order, and resets the clock", () => {
    const b = new EventBatcher();
    b.push(fix(t0), t0);
    b.push({ kind: "cue", t: t0 + 1, index: 1, maneuver_type: "turn", distance_m: 300 }, t0 + 1);
    b.push(fix(t0 + 2), t0 + 2);
    const batch = b.drain(2);
    assert.deepEqual(batch.map((e) => e.t), [t0, t0 + 1]);
    assert.equal(b.size, 1);
    b.requeue(batch, t0 + 5);
    assert.deepEqual(b.drain().map((e) => e.t), [t0, t0 + 1, t0 + 2]);
    assert.equal(b.size, 0);
    assert.equal(b.due(t0 + 100_000), false, "an empty queue is never due");
  });
});

describe("contracts", () => {
  it("accepts every event kind and rejects an unknown one", () => {
    const events: DriveEvent[] = [
      fix(t0),
      { kind: "cue", t: t0, index: 3, maneuver_type: "roundabout", distance_m: 250 },
      { kind: "off_route", t: t0, off_m: 75 },
      { kind: "on_route", t: t0, away_ms: 42_000 },
      { kind: "guide_requested", t: t0, straight_m: 400 },
      { kind: "guide_received", t: t0, distance_m: 800, duration_s: 90 },
      { kind: "guide_failed", t: t0, code: "no_route" },
      { kind: "end", t: t0, outcome: "arrived", completed_fraction: 1 },
    ];
    for (const e of events) assert.ok(DriveEventSchema.safeParse(e).success, e.kind);
    assert.equal(DriveEventSchema.safeParse({ kind: "teleport", t: t0 }).success, false);
    const req = DriveEventsRequestSchema.safeParse({ client_id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", events });
    assert.ok(req.success);
    assert.equal(DriveEventsRequestSchema.safeParse({ client_id: "nope", events }).success, false);
    assert.equal(DriveEventsRequestSchema.safeParse({ client_id: "7c9e6679-7425-40de-944b-e07fc1f90ae7", events: [] }).success, false);
  });

  it("summarises a candidate into the start request's shape", () => {
    const candidate = {
      feature: { type: "Feature", geometry: { type: "LineString", coordinates: [[0, 51], [0.01, 51]] }, properties: { id: "loop-45", title: "t", distance_m: 30_000, duration_s: 3600 } },
      origin: [0, 51],
      origin_label: "Here",
      fit_score: 0.87,
      heading_deg: 45,
      score: { total: 1.2, components: {}, metrics: {} },
      source: "generated",
      community: null,
      blurb: null,
      steps: [],
    } as unknown as RouteCandidate;
    const summary = summariseCandidate(candidate);
    assert.equal(summary.id, "loop-45");
    assert.equal(summary.score_total, 1, "clamped");
    assert.equal(summary.community_id, null);
    const start = DriveStartRequestSchema.safeParse({
      id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
      client_id: "7c9e6679-7425-40de-944b-e07fc1f90ae8",
      candidate: summary,
      offered: [summary],
      chosen_index: 0,
      started_at: t0,
    });
    assert.ok(start.success);
    assert.equal(start.data.units, "mi");
    assert.equal(start.data.simulated, false);
  });
});
