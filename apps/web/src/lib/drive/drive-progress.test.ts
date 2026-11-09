/**
 * Drive-progress tests: synthetic lines for the primitives, the recorded
 * Ditchling loop (start == end) for the loop-ambiguity cases.
 *
 * Run: npm test  (node:test via tsx)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { haversineM, type LngLat, type RouteFeature } from "@routes/shared";

import { parseDirections, type DirectionsV5Response } from "@/lib/geo/directions-parse";

import {
  MIN_BEARING_MOVE_M,
  OFF_ROUTE_RESEARCH_M,
  SEARCH_AHEAD_M,
  bearingAlong,
  buildTrack,
  locateOnRoute,
  pickHeading,
  pointAlong,
} from "@routes/shared";

const FIXTURES = join(__dirname, "..", "curation", "__fixtures__");

function loadFeature(name: string): RouteFeature {
  const data = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response;
  const route = parseDirections(data);
  assert.ok(route, `fixture ${name} should parse`);
  return {
    type: "Feature",
    geometry: route.geometry,
    properties: { id: name, title: name, distance_m: route.distance_m, duration_s: route.duration_s },
  };
}

/** Metres per degree on the haversine sphere (R = 6 371 008.8 m) at 51°N. */
const M_PER_DEG_LAT = (6_371_008.8 * Math.PI) / 180;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((51 * Math.PI) / 180);

/** Points given as metres east / north of (0, 51). */
function at(x: number, y: number): LngLat {
  return [x / M_PER_DEG_LNG, 51 + y / M_PER_DEG_LAT];
}

function feature(coords: LngLat[], distance_m: number, duration_s: number): RouteFeature {
  return { type: "Feature", geometry: { type: "LineString", coordinates: coords }, properties: { id: "t", title: "t", distance_m, duration_s } };
}

const close = (actual: number, expected: number, tol: number) => assert.ok(Math.abs(actual - expected) <= tol, `${actual} ≈ ${expected} ± ${tol}`);

/** 1 km due east, a point every 100 m; Mapbox says 1000 m / 100 s. */
const straightKm = buildTrack(feature(Array.from({ length: 11 }, (_, i) => at(i * 100, 0)), 1000, 100));

describe("buildTrack", () => {
  it("accumulates distance along the line", () => {
    assert.equal(straightKm.cumulative_m[0], 0);
    close(straightKm.cumulative_m[5], 500, 1);
    close(straightKm.length_m, 1000, 1);
  });
});

describe("locateOnRoute", () => {
  it("snaps a fix beside the line and measures the offset", () => {
    const p = locateOnRoute(straightKm, at(250, 30));
    assert.ok(p);
    assert.equal(p.segment, 2);
    close(p.off_route_m, 30, 0.5);
    close(p.along_m, 250, 1);
    close(p.remaining_m, 750, 1);
    close(p.remaining_s, 75, 0.2);
    close(p.fraction, 0.25, 0.001);
    close(haversineM(p.snapped, at(250, 0)), 0, 0.5);
  });

  it("clamps before the start and after the end", () => {
    const before = locateOnRoute(straightKm, at(-80, 0));
    assert.ok(before);
    assert.equal(before.along_m, 0);
    close(before.off_route_m, 80, 0.5);
    const after = locateOnRoute(straightKm, at(1200, 0));
    assert.ok(after);
    assert.equal(after.remaining_m, 0);
    assert.equal(after.fraction, 1);
  });

  it("returns null for a degenerate route", () => {
    assert.equal(locateOnRoute(buildTrack(feature([at(0, 0)], 0, 0)), at(0, 0)), null);
  });

  it("scales the remainder to Mapbox's distance, not the haversine length", () => {
    const track = buildTrack(feature(Array.from({ length: 11 }, (_, i) => at(i * 100, 0)), 1100, 110));
    const p = locateOnRoute(track, at(500, 0));
    assert.ok(p);
    close(p.remaining_m, 550, 1);
    close(p.remaining_s, 55, 0.2);
  });

  it("keeps the earliest segment on a tie (loop start, not loop end)", () => {
    const loop = buildTrack(feature([at(0, 0), at(1000, 0), at(1000, 1000), at(0, 1000), at(0, 0)], 4000, 400));
    const p = locateOnRoute(loop, at(0, 0));
    assert.ok(p);
    assert.equal(p.segment, 0);
    assert.equal(p.along_m, 0);
    close(p.remaining_m, 4000, 0.01);
    // Slightly inside the square, nearer the first side than the last.
    const q = locateOnRoute(loop, at(30, 5));
    assert.ok(q);
    assert.equal(q.segment, 0);
    close(q.along_m, 30, 1);
  });

  it("follows the driver along a loop instead of jumping to the nearer far side", () => {
    // Out-and-back along the same road: the two carriageways are 20 m apart,
    // so without a windowed search a fix 12 m from the outbound line would
    // snap to the inbound one and the countdown would jump.
    const out = Array.from({ length: 21 }, (_, i) => at(i * 100, 0));
    const back = Array.from({ length: 21 }, (_, i) => at(2000 - i * 100, 20));
    const track = buildTrack(feature([...out, ...back], 4000, 400));
    let progress = locateOnRoute(track, at(100, 0));
    assert.ok(progress);
    progress = locateOnRoute(track, at(600, 12), progress);
    assert.ok(progress);
    close(progress.along_m, 600, 1);
    close(progress.off_route_m, 12, 0.5);
    // Without the previous fix it would have picked the return leg.
    const naive = locateOnRoute(track, at(600, 12));
    assert.ok(naive);
    assert.ok(naive.along_m > 3000);
  });

  it("re-searches the whole route when the windowed match is too far away", () => {
    const out = Array.from({ length: 21 }, (_, i) => at(i * 100, 0));
    const back = Array.from({ length: 21 }, (_, i) => at(2000 - i * 100, 500));
    const track = buildTrack(feature([...out, ...back], 4000, 400));
    let progress = locateOnRoute(track, at(100, 0));
    assert.ok(progress);
    // Teleport to the return leg, well beyond the search window and far
    // from anything on the outbound leg.
    const far = at(500, 500);
    assert.ok(SEARCH_AHEAD_M < 3500 && OFF_ROUTE_RESEARCH_M < 500);
    progress = locateOnRoute(track, far, progress);
    assert.ok(progress);
    assert.ok(progress.along_m > 3000);
    close(progress.off_route_m, 0, 0.5);
  });

  it("stays monotonic on the real Ditchling loop", () => {
    const track = buildTrack(loadFeature("ditchling-rural-loop"));
    assert.ok(track.length_m > 10_000);
    // Walk the route at 200 m steps with a 10 m lateral wobble; along_m must
    // never go backwards by more than the wobble allows. The loop doubles
    // back on itself near 5.4 km, where a plain nearest-segment search flips
    // onto the carriageway already driven; the backward penalty prevents it.
    let progress = locateOnRoute(track, track.coords[0]);
    assert.ok(progress);
    assert.equal(progress.segment, 0);
    let lastAlong = 0;
    for (let d = 200; d < track.length_m; d += 200) {
      const p = pointAlong(track, d);
      const wobble: LngLat = [p[0] + 10 / M_PER_DEG_LNG, p[1]];
      progress = locateOnRoute(track, wobble, progress);
      assert.ok(progress);
      assert.ok(progress.along_m >= lastAlong - 15, `along ${progress.along_m} after ${lastAlong} at ${d}`);
      close(progress.along_m, d, 15);
      assert.ok(progress.off_route_m <= 12);
      lastAlong = progress.along_m;
    }
    assert.ok(progress.fraction > 0.97);
  });
});

describe("pointAlong / bearingAlong", () => {
  it("interpolates between vertices and clamps at the ends", () => {
    close(haversineM(pointAlong(straightKm, 250), at(250, 0)), 0, 0.5);
    assert.deepEqual(pointAlong(straightKm, -5), straightKm.coords[0]);
    assert.deepEqual(pointAlong(straightKm, 5000), straightKm.coords[10]);
  });

  it("reports the direction of travel", () => {
    close(bearingAlong(straightKm, 250), 90, 0.5);
    close(bearingAlong(straightKm, 5000), 90, 0.5);
  });
});

describe("pickHeading", () => {
  const a = at(0, 0);
  const north = at(0, 50);
  it("trusts the device heading when moving", () => {
    assert.equal(pickHeading({ position: north, heading: 123, speed_mps: 10 }, a, 0), 123);
  });
  it("derives a bearing from the last two fixes when the heading is unusable", () => {
    close(pickHeading({ position: north, heading: null, speed_mps: null }, a, 45), 0, 0.5);
    close(pickHeading({ position: north, heading: 200, speed_mps: 0.3 }, a, 45), 0, 0.5);
  });
  it("keeps the previous heading when barely moved or without history", () => {
    const tiny = at(0, MIN_BEARING_MOVE_M / 2);
    assert.equal(pickHeading({ position: tiny, heading: null, speed_mps: 0 }, a, 45), 45);
    assert.equal(pickHeading({ position: north, heading: null, speed_mps: 0 }, null, 45), 45);
  });
});
