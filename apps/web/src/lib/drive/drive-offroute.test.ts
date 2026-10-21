/**
 * Off-route state machine and rejoin-point tests.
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
  BACK_ON_ROUTE_M,
  GUIDE_AFTER_M,
  GUIDE_AFTER_MS,
  INITIAL_OFF_ROUTE,
  OFF_ROUTE_CONFIRM_MS,
  OFF_ROUTE_M,
  advanceOffRoute,
  canOfferGuide,
  rejoinFor,
} from "@routes/shared";
import { buildTrack, locateOnRoute, pointAlong } from "@routes/shared";

const FIXTURES = join(__dirname, "..", "curation", "__fixtures__");

function loadFeature(name: string): RouteFeature {
  const data = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response;
  const route = parseDirections(data);
  assert.ok(route);
  return { type: "Feature", geometry: route.geometry, properties: { id: name, title: name, distance_m: route.distance_m, duration_s: route.duration_s } };
}

const M_PER_DEG_LAT = (6_371_008.8 * Math.PI) / 180;
const M_PER_DEG_LNG = M_PER_DEG_LAT * Math.cos((51 * Math.PI) / 180);
const at = (x: number, y: number): LngLat => [x / M_PER_DEG_LNG, 51 + y / M_PER_DEG_LAT];

describe("advanceOffRoute", () => {
  const t0 = 1_000_000;

  it("stays on route under the threshold", () => {
    const s = advanceOffRoute(INITIAL_OFF_ROUTE, OFF_ROUTE_M, t0);
    assert.equal(s.status, "on");
  });

  it("drifts first, then confirms off route after the hold time", () => {
    let s = advanceOffRoute(INITIAL_OFF_ROUTE, OFF_ROUTE_M + 1, t0);
    assert.equal(s.status, "drifting");
    assert.equal(s.drifting_since, t0);
    s = advanceOffRoute(s, 200, t0 + OFF_ROUTE_CONFIRM_MS - 1);
    assert.equal(s.status, "drifting");
    s = advanceOffRoute(s, 200, t0 + OFF_ROUTE_CONFIRM_MS);
    assert.equal(s.status, "off");
    assert.equal(s.drifting_since, t0);
    assert.equal(s.off_since, t0 + OFF_ROUTE_CONFIRM_MS);
    // Further fixes keep the original timestamps.
    assert.deepEqual(advanceOffRoute(s, 500, t0 + 60_000), s);
  });

  it("forgives a drift that eases off before confirmation", () => {
    let s = advanceOffRoute(INITIAL_OFF_ROUTE, 100, t0);
    s = advanceOffRoute(s, 45, t0 + 3000); // between the thresholds
    assert.equal(s.status, "on");
    s = advanceOffRoute(s, 100, t0 + 4000);
    assert.equal(s.drifting_since, t0 + 4000, "the clock restarts");
  });

  it("holds a confirmed off-route until properly back on the line", () => {
    let s = advanceOffRoute(INITIAL_OFF_ROUTE, 100, t0);
    s = advanceOffRoute(s, 100, t0 + OFF_ROUTE_CONFIRM_MS);
    assert.equal(s.status, "off");
    s = advanceOffRoute(s, BACK_ON_ROUTE_M + 5, t0 + 20_000);
    assert.equal(s.status, "off", "between the thresholds is not back on");
    s = advanceOffRoute(s, BACK_ON_ROUTE_M, t0 + 21_000);
    assert.equal(s.status, "on");
    assert.equal(s.off_since, null);
  });
});

describe("canOfferGuide", () => {
  const t0 = 5_000_000;
  const off = { status: "off" as const, drifting_since: t0 - OFF_ROUTE_CONFIRM_MS, off_since: t0 };

  it("needs a confirmed off-route state", () => {
    assert.equal(canOfferGuide(INITIAL_OFF_ROUTE, 5000, t0), false);
    assert.equal(canOfferGuide({ status: "drifting", drifting_since: t0, off_since: null }, 5000, t0), false);
  });

  it("offers after the wait or beyond the distance, whichever first", () => {
    assert.equal(canOfferGuide(off, 100, t0 + GUIDE_AFTER_MS - 1), false);
    assert.equal(canOfferGuide(off, 100, t0 + GUIDE_AFTER_MS), true);
    assert.equal(canOfferGuide(off, GUIDE_AFTER_M, t0 + 1000), true);
  });
});

describe("rejoinFor", () => {
  it("aims at the route ahead, not the part already driven", () => {
    // A loop: start and end coincide. A driver most of the way round who
    // wanders off near the start must be sent to the end, not the start.
    const track = buildTrack(loadFeature("ditchling-rural-loop"));
    const nearEnd = pointAlong(track, track.length_m - 400);
    const last = locateOnRoute(track, nearEnd);
    assert.ok(last);
    // 200 m east of the start/end point.
    const fix: LngLat = [track.coords[0][0] + 200 / M_PER_DEG_LNG, track.coords[0][1]];
    const rejoin = rejoinFor(track, fix, last);
    assert.ok(rejoin);
    assert.ok(rejoin.target.along_m >= last.along_m - 100, `rejoin at ${rejoin.target.along_m}, last ${last.along_m}`);
    assert.ok(rejoin.straight_m < 300);
    assert.ok(Math.abs(haversineM(fix, rejoin.target.snapped) - rejoin.straight_m) < 1e-6);
  });

  it("falls back to the whole route when nothing has been driven yet", () => {
    const track = buildTrack({ type: "Feature", geometry: { type: "LineString", coordinates: [at(0, 0), at(1000, 0), at(2000, 0)] }, properties: { id: "t", title: "t", distance_m: 2000, duration_s: 100 } });
    const rejoin = rejoinFor(track, at(1500, 80), null);
    assert.ok(rejoin);
    assert.ok(Math.abs(rejoin.target.along_m - 1500) < 2);
    assert.ok(Math.abs(rejoin.straight_m - 80) < 1);
  });
});
