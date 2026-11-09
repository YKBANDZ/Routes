/**
 * Turn-cue tests on the recorded Ditchling loop (50 Directions steps).
 *
 * Run: npm test  (node:test via tsx)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import type { RouteFeature, RouteStep } from "@routes/shared";

import { parseDirections, type DirectionsV5Response } from "@/lib/geo/directions-parse";

import { CUE_PASSED_M, buildCues, formatCueDistance, nextCue, primaryInstruction } from "@routes/shared";
import { buildTrack, pointAlong, locateOnRoute } from "@routes/shared";

const FIXTURES = join(__dirname, "..", "curation", "__fixtures__");

function load(name: string): { feature: RouteFeature; steps: RouteStep[] } {
  const data = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response;
  const route = parseDirections(data);
  assert.ok(route);
  return {
    feature: { type: "Feature", geometry: route.geometry, properties: { id: name, title: name, distance_m: route.distance_m, duration_s: route.duration_s } },
    steps: route.steps,
  };
}

const ditchling = load("ditchling-rural-loop");
const track = buildTrack(ditchling.feature);
const cues = buildCues(track, ditchling.steps);

describe("buildCues", () => {
  it("keeps the steps in order at non-decreasing distances, ending with the arrival", () => {
    assert.ok(cues.length > 30);
    assert.equal(cues[0].step.maneuver_type, "depart");
    assert.equal(cues[0].index, 0);
    assert.equal(cues[0].along_m, 0);
    for (let i = 1; i < cues.length; i += 1) {
      assert.ok(cues[i].along_m >= cues[i - 1].along_m, `cue ${i} behind cue ${i - 1}`);
      assert.ok(cues[i].index > cues[i - 1].index);
    }
    const last = cues[cues.length - 1];
    assert.equal(last.step.maneuver_type, "arrive");
    assert.equal(last.index, ditchling.steps.length - 1);
    assert.ok(Math.abs(last.along_m - track.length_m) < 20, `arrive at ${last.along_m} of ${track.length_m}`);
  });

  it("drops the arrive/depart pairs at a loop's via-points", () => {
    // The fixture is a three-via loop: four legs, so three internal stops.
    const arrivals = ditchling.steps.filter((s) => s.maneuver_type === "arrive").length;
    const departures = ditchling.steps.filter((s) => s.maneuver_type === "depart").length;
    assert.ok(arrivals > 1 && departures > 1, "fixture should be multi-leg");
    assert.equal(cues.filter((c) => c.step.maneuver_type === "arrive").length, 1);
    assert.equal(cues.filter((c) => c.step.maneuver_type === "depart").length, 1);
    assert.equal(cues.length, ditchling.steps.length - (arrivals - 1) - (departures - 1));
  });

  it("spaces cues by the steps' own distances", () => {
    // Each step's distance_m is the road from its maneuver to the next one,
    // so a cue sits at the previous cue plus the dropped steps' lengths.
    // Mapbox measures the road; the polyline is a little shorter, so allow ~3 %.
    for (let i = 1; i < cues.length; i += 1) {
      let expected = cues[i - 1].along_m;
      for (let j = cues[i - 1].index; j < cues[i].index; j += 1) expected += ditchling.steps[j].distance_m;
      const tolerance = 20 + 0.03 * (expected - cues[i - 1].along_m);
      assert.ok(Math.abs(cues[i].along_m - expected) < tolerance, `cue ${i}: ${cues[i].along_m} vs ${expected}`);
    }
  });

  it("parses the roundabout exit number when Directions gives one", () => {
    // The recorded fixtures were trimmed of `exit`; a minimal synthetic response covers it.
    const response: DirectionsV5Response = {
      code: "Ok",
      routes: [
        {
          distance: 300,
          duration: 30,
          geometry: { type: "LineString", coordinates: [[0, 51], [0.001, 51], [0.002, 51]] },
          legs: [
            {
              steps: [
                { distance: 150, duration: 15, name: "A", maneuver: { type: "depart", instruction: "Go.", location: [0, 51] } },
                { distance: 150, duration: 15, name: "B", maneuver: { type: "roundabout", modifier: "right", exit: 2, instruction: "Take the 2nd exit.", location: [0.001, 51] } },
                { distance: 0, duration: 0, name: "B", maneuver: { type: "arrive", instruction: "Arrive.", location: [0.002, 51] } },
              ],
            },
          ],
        },
      ],
    };
    const parsed = parseDirections(response);
    assert.ok(parsed);
    assert.deepEqual(parsed.steps.map((s) => s.exit), [null, 2, null]);
  });
});

describe("nextCue", () => {
  it("starts with the first real turn once the driver has left the start", () => {
    const first = nextCue(cues, 0);
    assert.ok(first);
    assert.equal(first.cue.index, 0); // "Drive west on The Sandrock."
    const moved = nextCue(cues, CUE_PASSED_M + 1);
    assert.ok(moved);
    assert.equal(moved.cue.index, 1);
    assert.equal(moved.cue.step.modifier, "left");
    assert.ok(Math.abs(moved.distance_m - (cues[1].along_m - CUE_PASSED_M - 1)) < 1e-6);
  });

  it("holds a cue until the driver is past it, then moves on", () => {
    // Cue 2 ("Turn left onto Clayton Hill/A273") is ~3.1 km in, well clear of its neighbours.
    const turn = cues[2];
    assert.ok(turn.along_m > 2000);
    assert.equal(nextCue(cues, turn.along_m - 50)?.cue.index, 2);
    assert.equal(nextCue(cues, turn.along_m)?.distance_m, 0);
    assert.equal(nextCue(cues, turn.along_m + CUE_PASSED_M - 1)?.cue.index, 2);
    assert.equal(nextCue(cues, turn.along_m + CUE_PASSED_M + 1)?.cue.index, 3);
  });

  it("offers a 'then' cue only when the next maneuver follows closely", () => {
    // Steps 3, 4 and 5 are 519 m, 217 m and 134 m long: cue 4 is followed closely, cue 2 is not (1.8 km).
    const atStep4 = nextCue(cues, cues[4].along_m - 100);
    assert.ok(atStep4 && atStep4.then);
    assert.equal(atStep4.then.index, 5);
    const atStep2 = nextCue(cues, cues[2].along_m - 100);
    assert.ok(atStep2);
    assert.equal(atStep2.cue.index, 2);
    assert.equal(atStep2.then, null);
  });

  it("returns the arrival at the end and null once it is passed", () => {
    const arrive = cues[cues.length - 1];
    assert.equal(nextCue(cues, arrive.along_m)?.cue.step.maneuver_type, "arrive");
    assert.equal(nextCue(cues, track.length_m + CUE_PASSED_M + 25), null);
  });

  it("agrees with the progress snapper when driven along the line", () => {
    let progress = locateOnRoute(track, track.coords[0]);
    let lastIndex = 0;
    for (let d = 100; d < track.length_m; d += 100) {
      progress = locateOnRoute(track, pointAlong(track, d), progress);
      assert.ok(progress);
      const next = nextCue(cues, progress.along_m);
      assert.ok(next, `no cue at ${d}`);
      assert.ok(next.cue.index >= lastIndex, `cue went backwards at ${d}`);
      lastIndex = next.cue.index;
    }
    // The last sample is up to 100 m short of the end: the arrival or the step before it.
    assert.ok(lastIndex >= cues.length - 2, `ended on cue ${lastIndex} of ${cues.length}`);
  });
});

describe("formatCueDistance", () => {
  it("uses yards then miles for the UK", () => {
    assert.equal(formatCueDistance(5, "mi"), "now");
    assert.equal(formatCueDistance(100, "mi"), "110 yd");
    assert.equal(formatCueDistance(300, "mi"), "330 yd");
    assert.equal(formatCueDistance(500, "mi"), "0.3 mi");
    assert.equal(formatCueDistance(1609, "mi"), "1.0 mi");
    assert.equal(formatCueDistance(20_000, "mi"), "12 mi");
  });

  it("uses metres then kilometres otherwise", () => {
    assert.equal(formatCueDistance(5, "km"), "now");
    assert.equal(formatCueDistance(247, "km"), "250 m");
    assert.equal(formatCueDistance(1250, "km"), "1.3 km");
    assert.equal(formatCueDistance(20_000, "km"), "20 km");
  });
});

describe("primaryInstruction", () => {
  it("drops the 'Continue on …' tail", () => {
    assert.equal(primaryInstruction(ditchling.steps[1]), "Turn left onto High Street/B2112.");
    assert.equal(primaryInstruction({ ...ditchling.steps[1], instruction: "Turn right." }), "Turn right.");
  });
});
