import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { haversineM, type LngLat } from "@routes/shared";

import {
  ASSUMED_SPEED_KMH,
  MIN_RADIUS_KM,
  candidateHeadings,
  correctedRadius,
  destinationPoint,
  expectedLoopKm,
  fanHalfAngleDeg,
  loopViaPoints,
  outAndBackPoint,
  radiusForLoopKm,
  targetDistanceKm,
} from "./loops";

const BRIGHTON: LngLat = [-0.1372, 50.8225];
const km = (a: LngLat, b: LngLat) => haversineM(a, b) / 1000;
const close = (actual: number, expected: number, tolerance = 0.01) =>
  assert.ok(Math.abs(actual - expected) <= tolerance * Math.max(1, Math.abs(expected)), `${actual} ≈ ${expected}`);

describe("targetDistanceKm", () => {
  it("uses distance when given, else converts minutes at the assumed speed", () => {
    const d = targetDistanceKm({ target_km: 80, min_km: null, max_km: null, target_minutes: 60, min_minutes: null, max_minutes: null });
    assert.equal(d.target, 80);
    const t = targetDistanceKm({ target_km: null, min_km: null, max_km: null, target_minutes: 60, min_minutes: null, max_minutes: null });
    assert.equal(t.target, ASSUMED_SPEED_KMH);
    close(t.min, ASSUMED_SPEED_KMH * 0.75);
    close(t.max, ASSUMED_SPEED_KMH * 1.3);
  });

  it("falls back to an hour", () => {
    const t = targetDistanceKm({ target_km: null, min_km: null, max_km: null, target_minutes: null, min_minutes: null, max_minutes: null });
    assert.equal(t.target, ASSUMED_SPEED_KMH);
  });
});

describe("radiusForLoopKm / expectedLoopKm", () => {
  it("round-trips", () => {
    for (const d of [20, 55, 120]) close(expectedLoopKm(radiusForLoopKm(d)), d);
    close(expectedLoopKm(radiusForLoopKm(80, 6), 6), 80);
  });

  it("shrinks the arc when the corridor out of town is longer", () => {
    assert.ok(radiusForLoopKm(55, 6) < radiusForLoopKm(55));
  });

  it("never goes below the minimum radius", () => {
    assert.equal(radiusForLoopKm(10, 20), MIN_RADIUS_KM);
  });
});

describe("destinationPoint", () => {
  it("lands at the requested distance and bearing", () => {
    const p = destinationPoint(BRIGHTON, 0, 10);
    close(km(BRIGHTON, p), 10);
    assert.ok(p[1] > BRIGHTON[1], "north");
    const e = destinationPoint(BRIGHTON, 90, 10);
    close(km(BRIGHTON, e), 10);
    assert.ok(e[0] > BRIGHTON[0], "east");
  });
});

describe("loopViaPoints", () => {
  it("places three points at r, 1.3r, r from the origin", () => {
    const [p1, p2, p3] = loopViaPoints(BRIGHTON, 0, 10);
    close(km(BRIGHTON, p1), 10);
    close(km(BRIGHTON, p2), 13);
    close(km(BRIGHTON, p3), 10);
    assert.ok(p1[0] < p2[0] && p2[0] < p3[0], "fan from west to east for a northerly heading");
  });

  it("with an offset, pushes every point further out and the middle point to offset + 1.3r", () => {
    const base = loopViaPoints(BRIGHTON, 0, 10);
    const pushed = loopViaPoints(BRIGHTON, 0, 10, 6);
    for (let i = 0; i < 3; i += 1) assert.ok(km(BRIGHTON, pushed[i]) > km(BRIGHTON, base[i]), `point ${i}`);
    close(km(BRIGHTON, pushed[1]), 19);
  });

  it("widens the fan as the offset grows, but never past 70°", () => {
    assert.equal(fanHalfAngleDeg(10, 0), 40);
    assert.ok(fanHalfAngleDeg(10, 5) > 40 && fanHalfAngleDeg(10, 5) < 55);
    assert.ok(fanHalfAngleDeg(10, 1000) < 70);
  });
});

describe("candidateHeadings", () => {
  it("is deterministic per origin and spans the compass", () => {
    const a = candidateHeadings(BRIGHTON, 6);
    const b = candidateHeadings(BRIGHTON, 6);
    assert.deepEqual(a, b);
    assert.equal(a.length, 6);
    assert.equal(new Set(a).size, 6);
    assert.equal(candidateHeadings(BRIGHTON, 20).length, 8);
  });
});

describe("outAndBackPoint", () => {
  it("is half the road distance away, straight-line", () => {
    close(km(BRIGHTON, outAndBackPoint(BRIGHTON, 45, 50)), 20);
  });
});

describe("correctedRadius", () => {
  it("scales proportionally in open country", () => {
    close(correctedRadius(10, 60, 80), 7.5);
    close(correctedRadius(10, 60, 40), 15);
  });

  it("leaves the radius alone when nothing was measured", () => {
    assert.equal(correctedRadius(10, 60, 0), 10);
  });

  it("only scales the open-country part when town eats a fixed share", () => {
    // 80 minutes measured, 20 of them in town; want 60. Open road must go 60 → 40 min.
    close(correctedRadius(10, 60, 80, 20), 10 * (40 / 60));
    assert.ok(correctedRadius(10, 60, 80, 20) < correctedRadius(10, 60, 80), "the B4 scaling shrank too little here");
  });

  it("stops collapsing the loop when town takes nearly the whole budget", () => {
    // 90 measured, 50 of them in town, want 60: wanted open-road time is 10 min, below a quarter of the target.
    const r = correctedRadius(10, 60, 90, 50);
    assert.ok(r >= 6 && r <= 10, `mild shrink only, got ${r}`);
  });

  it("clamps to the minimum radius and the scale range", () => {
    assert.equal(correctedRadius(2.5, 10, 100), MIN_RADIUS_KM);
    close(correctedRadius(10, 100, 10), 25);
  });
});
