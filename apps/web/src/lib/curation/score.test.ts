/**
 * Scorer tests: synthetic geometry for the primitives, recorded Mapbox routes
 * (see __fixtures__/README.md) for the end-to-end measures and ranking.
 *
 * Run: npm test  (node:test via tsx)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import type { DriveQuery, LngLat, RouteSegments } from "@routes/shared";

import { parseDirections, type DirectionsRoute, type DirectionsV5Response } from "@/lib/geo/directions-parse";

import {
  bearingChangePerKm,
  bearingDeg,
  bearingDelta,
  curvinessFit,
  curvinessIndex,
  elevationStats,
  flowFit,
  includedRuns,
  isUrbanSegment,
  measureRoute,
  roadFit,
  scoreRoute,
  signedBearingDelta,
  urbanEscape,
  urbanEscapeM,
  urbanReturn,
  urbanReturnM,
  weightsFor,
  windowedSinuosity,
} from "./score";

/* -------------------------------------------------------------------------- */
/*  Helpers                                                                    */
/* -------------------------------------------------------------------------- */

const FIXTURES = join(__dirname, "__fixtures__");

function loadRoute(name: string): DirectionsRoute {
  const data = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response;
  const route = parseDirections(data);
  assert.ok(route, `fixture ${name} should parse`);
  return route;
}

const catAndFiddle = loadRoute("cat-and-fiddle");
const m23 = loadRoute("m23-motorway");
const brightonLoop = loadRoute("brighton-urban-loop");
const ditchlingLoop = loadRoute("ditchling-rural-loop");

/** Metres per degree at ~51°N, close enough for synthetic lines. */
const M_PER_DEG_LAT = 111_320;
const M_PER_DEG_LNG = 111_320 * Math.cos((51 * Math.PI) / 180);

/** A line heading due east from (0, 51), with the given x (east) and y (north) offsets in metres. */
function lineFromMetres(points: Array<[number, number]>): LngLat[] {
  return points.map(([x, y]) => [x / M_PER_DEG_LNG, 51 + y / M_PER_DEG_LAT]);
}

/** Straight line east, `lengthM` long, one point every `stepM`. */
function straight(lengthM: number, stepM = 50): LngLat[] {
  const pts: Array<[number, number]> = [];
  for (let x = 0; x <= lengthM; x += stepM) pts.push([x, 0]);
  return lineFromMetres(pts);
}

/** Sine-wave road east: amplitude and wavelength in metres. */
function wavy(lengthM: number, amplitudeM: number, wavelengthM: number, stepM = 25): LngLat[] {
  const pts: Array<[number, number]> = [];
  for (let x = 0; x <= lengthM; x += stepM) pts.push([x, amplitudeM * Math.sin((2 * Math.PI * x) / wavelengthM)]);
  return lineFromMetres(pts);
}

function segmentsOf(spec: Array<{ m: number; urban: boolean; n?: number }>): RouteSegments {
  const s: RouteSegments = { distance_m: [], duration_s: [], speed_kmh: [], maxspeed_kmh: [], road_class: [] };
  for (const { m, urban, n = 1 } of spec) {
    for (let i = 0; i < n; i += 1) {
      s.distance_m.push(m);
      s.duration_s.push(urban ? m / 8 : m / 20);
      s.speed_kmh.push(urban ? 28 : 72);
      s.maxspeed_kmh.push(urban ? 48 : 97);
      s.road_class.push(urban ? "street" : "secondary");
    }
  }
  return s;
}

function makeQuery(overrides: Partial<DriveQuery> = {}): DriveQuery {
  return {
    intent_summary: "An hour of twisty roads.",
    route_shape: "loop",
    duration: { target_minutes: 60, min_minutes: null, max_minutes: null },
    distance: { target_km: null, min_km: null, max_km: null },
    start: { kind: "current_location", place_query: null },
    end: { kind: "same_as_start", place_query: null },
    road_archetypes: [],
    avoid: [],
    vibes: [],
    curviness: "any",
    scenery_priority: 0.5,
    traffic_tolerance: "any",
    time_of_day: "any",
    must_include: [],
    confidence: 0.9,
    clarifying_question: null,
    ...overrides,
  };
}

const sumBands = (b: { crawl: number; town: number; flowing: number; fast: number }) => b.crawl + b.town + b.flowing + b.fast;

/* -------------------------------------------------------------------------- */
/*  Geometry primitives                                                        */
/* -------------------------------------------------------------------------- */

describe("bearings", () => {
  it("measures compass bearings", () => {
    assert.ok(Math.abs(bearingDeg([0, 51], [0, 52]) - 0) < 0.01, "north");
    assert.ok(Math.abs(bearingDeg([0, 51], [0.01, 51]) - 90) < 0.1, "east");
    assert.ok(Math.abs(bearingDeg([0, 51], [0, 50]) - 180) < 0.01, "south");
  });

  it("takes the short way round", () => {
    assert.equal(bearingDelta(350, 10), 20);
    assert.equal(bearingDelta(10, 350), 20);
    assert.equal(bearingDelta(90, 270), 180);
    assert.equal(signedBearingDelta(350, 10), 20);
    assert.equal(signedBearingDelta(10, 350), -20);
  });
});

describe("includedRuns", () => {
  it("returns the whole line without a mask", () => {
    const line = straight(200);
    assert.deepEqual(includedRuns(line), [line]);
  });

  it("splits on excluded segments", () => {
    const line = straight(250); // 6 points, 5 segments
    const runs = includedRuns(line, [true, true, false, true, true]);
    assert.equal(runs.length, 2);
    assert.equal(runs[0].length, 3);
    assert.equal(runs[1].length, 3);
  });
});

describe("bearingChangePerKm", () => {
  it("is zero on a straight road", () => {
    assert.equal(bearingChangePerKm(straight(5000)), 0);
  });

  it("grows with the bends", () => {
    const gentle = bearingChangePerKm(wavy(5000, 20, 800));
    const twisty = bearingChangePerKm(wavy(5000, 60, 400));
    assert.ok(gentle > 20, `gentle ${gentle}`);
    assert.ok(twisty > gentle * 2, `twisty ${twisty} vs gentle ${gentle}`);
  });

  it("ignores junction turns", () => {
    // 1 km east, a 90° left, 1 km north: a T-junction, not a bend.
    const pts: Array<[number, number]> = [];
    for (let x = 0; x <= 1000; x += 50) pts.push([x, 0]);
    for (let y = 50; y <= 1000; y += 50) pts.push([1000, y]);
    assert.equal(bearingChangePerKm(lineFromMetres(pts)), 0);
  });

  it("drops roundabouts", () => {
    // 2 km straight with a 20 m radius roundabout (3/4 turn) in the middle.
    const pts: Array<[number, number]> = [];
    for (let x = 0; x <= 1000; x += 50) pts.push([x, 0]);
    const r = 20;
    for (let a = 0; a <= 270; a += 15) {
      const t = (a * Math.PI) / 180;
      pts.push([1000 + r * Math.sin(t), r - r * Math.cos(t)]);
    }
    for (let x = 1050; x <= 2000; x += 50) pts.push([x, 0]);
    const perKm = bearingChangePerKm(lineFromMetres(pts));
    assert.ok(perKm < 40, `roundabout should be dropped, got ${perKm}°/km`);
  });

  it("measures only included runs", () => {
    const line = wavy(4000, 60, 400);
    const n = line.length - 1;
    const mask = line.slice(0, n).map((_, i) => i >= n / 2);
    const whole = bearingChangePerKm(line);
    const half = bearingChangePerKm(line, mask);
    assert.ok(Math.abs(whole - half) / whole < 0.15, `per-km density should be similar: ${whole} vs ${half}`);
    const nothing = bearingChangePerKm(line, mask.map(() => false));
    assert.equal(nothing, 0);
  });
});

describe("windowedSinuosity", () => {
  it("is 1 on a straight road and higher on a wavy one", () => {
    assert.ok(Math.abs(windowedSinuosity(straight(5000)) - 1) < 1e-6);
    const wavyRatio = windowedSinuosity(wavy(5000, 80, 400));
    assert.ok(wavyRatio > 1.1, `wavy ${wavyRatio}`);
    assert.ok(wavyRatio <= 2);
  });

  it("is robust to a single U-turn", () => {
    // Out 3 km and straight back: the median window is straight.
    const pts: Array<[number, number]> = [];
    for (let x = 0; x <= 3000; x += 50) pts.push([x, 0]);
    for (let x = 2950; x >= 0; x -= 50) pts.push([x, 10]);
    assert.ok(windowedSinuosity(lineFromMetres(pts)) < 1.05);
  });
});

describe("curvinessIndex", () => {
  it("maps motorway → ~0 and twisty → ~1", () => {
    assert.ok(curvinessIndex(30, 1.0) < 0.05);
    assert.ok(curvinessIndex(400, 1.3) > 0.95);
    assert.ok(curvinessIndex(150, 1.1) > 0.3 && curvinessIndex(150, 1.1) < 0.6);
  });
});

/* -------------------------------------------------------------------------- */
/*  Built-up areas                                                             */
/* -------------------------------------------------------------------------- */

describe("built-up detection", () => {
  it("uses the posted limit first, then class, then speed", () => {
    const s: RouteSegments = {
      distance_m: [100, 100, 100, 100, 100],
      duration_s: [10, 10, 10, 10, 10],
      speed_kmh: [80, 80, 20, 80, 20],
      maxspeed_kmh: [48, 97, null, null, null],
      road_class: ["secondary", "street", "street", "motorway", "secondary"],
    };
    assert.equal(isUrbanSegment(s, 0), true, "30 mph limit is built-up even on a B-road");
    assert.equal(isUrbanSegment(s, 1), false, "60 mph limit is open road even on a 'street'");
    assert.equal(isUrbanSegment(s, 2), true, "unposted street");
    assert.equal(isUrbanSegment(s, 3), false, "unposted motorway");
    assert.equal(isUrbanSegment(s, 4), true, "unposted slow B-road");
  });

  it("finds where the route escapes town and where it re-enters", () => {
    const s = segmentsOf([
      { m: 500, urban: true, n: 3 }, // 1.5 km of town
      { m: 500, urban: false, n: 2 }, // 1 km gap: not enough to count as out
      { m: 500, urban: true, n: 1 }, // a village
      { m: 500, urban: false, n: 6 }, // 3 km of open road: out
      { m: 500, urban: true, n: 2 }, // 1 km of town at the end
    ]);
    assert.equal(urbanEscapeM(s), 3000);
    assert.equal(urbanReturnM(s), 1000);
    // Town segments take 500/8 s, open ones 500/20 s (see segmentsOf).
    const escape = urbanEscape(s);
    assert.equal(escape.distance_m, 3000);
    assert.ok(Math.abs(escape.duration_s - (4 * 62.5 + 2 * 25)) < 1e-9);
    const back = urbanReturn(s);
    assert.equal(back.distance_m, 1000);
    assert.ok(Math.abs(back.duration_s - 2 * 62.5) < 1e-9);
  });

  it("reports the whole length when the route never gets out", () => {
    const s = segmentsOf([{ m: 400, urban: true, n: 10 }]);
    assert.equal(urbanEscapeM(s), 4000);
  });

  it("reports zero from a rural start", () => {
    const s = segmentsOf([{ m: 400, urban: false, n: 10 }]);
    assert.equal(urbanEscapeM(s), 0);
    assert.equal(urbanReturnM(s), 0);
  });
});

describe("elevationStats", () => {
  it("sums climbs and descents", () => {
    assert.deepEqual(elevationStats([100, 150, 120, 200]), { gain_m: 130, loss_m: 30, range_m: 100 });
    assert.equal(elevationStats([5]), null);
  });
});

/* -------------------------------------------------------------------------- */
/*  measureRoute on real roads                                                 */
/* -------------------------------------------------------------------------- */

describe("measureRoute (recorded Mapbox routes)", () => {
  const cat = measureRoute(catAndFiddle);
  const motorway = measureRoute(m23);
  const brighton = measureRoute(brightonLoop);
  const ditchling = measureRoute(ditchlingLoop);

  it("produces finite, bounded metrics", () => {
    for (const m of [cat, motorway, brighton, ditchling]) {
      for (const [k, v] of Object.entries(m)) {
        if (typeof v === "number") assert.ok(Number.isFinite(v), `${k} finite`);
      }
      assert.ok(m.curviness >= 0 && m.curviness <= 1);
      assert.ok(m.urban_share >= 0 && m.urban_share <= 1);
      assert.ok(m.scenery >= 0 && m.scenery <= 1);
      assert.ok(Math.abs(sumBands(m.speed_bands) - 1) < 1e-6, "speed bands sum to 1");
      const classTotal = Object.values(m.road_class_share).reduce((a, b) => a + b, 0);
      assert.ok(Math.abs(classTotal - 1) < 1e-6, "road class shares sum to 1");
      assert.equal(m.elevation, null);
    }
  });

  it("ranks curviness: Cat and Fiddle > Ditchling loop > M23", () => {
    assert.ok(cat.curviness > 0.6, `Cat and Fiddle ${cat.curviness}`);
    assert.ok(motorway.curviness < 0.15, `M23 ${motorway.curviness}`);
    assert.ok(cat.curviness > ditchling.curviness && ditchling.curviness > motorway.curviness);
    assert.ok(cat.curviness > brighton.curviness, "a loop of city streets must not out-twist the Cat and Fiddle");
  });

  it("sees the road mix", () => {
    assert.ok(motorway.road_class_share.motorway > 0.7, `M23 motorway share ${motorway.road_class_share.motorway}`);
    assert.ok(cat.road_class_share.trunk > 0.8, "A537 is tagged trunk");
    assert.ok(ditchling.road_class_share.secondary + ditchling.road_class_share.tertiary > 0.4, "Weald loop is B-roads and lanes");
  });

  it("measures the built-up share and the escape distance", () => {
    assert.ok(brighton.urban_share > 0.5, `Brighton loop ${brighton.urban_share}`);
    assert.ok(ditchling.urban_share < 0.35, `Ditchling loop ${ditchling.urban_share}`);
    assert.ok(motorway.urban_share < 0.15);
    assert.ok(brighton.urban_escape_km > 3, `Brighton escape ${brighton.urban_escape_km} km`);
    assert.ok(brighton.urban_return_km > 3, `Brighton return ${brighton.urban_return_km} km`);
    assert.ok(ditchling.urban_escape_km < 1, `Ditchling escape ${ditchling.urban_escape_km} km`);
    assert.ok(brighton.urban_min > 30, "most of the Brighton hour is spent in town");
    assert.ok(brighton.urban_escape_min > 5 && brighton.urban_escape_min < brighton.urban_min, "escape minutes are part of the town minutes");
    assert.ok(brighton.urban_return_min > 5);
    assert.ok(ditchling.urban_escape_min < 2);
  });

  it("flags the city crawl in the speed bands", () => {
    assert.ok(brighton.speed_bands.crawl > 0.2);
    assert.ok(motorway.speed_bands.fast > 0.7);
    assert.ok(flowFit(brighton.speed_bands) < flowFit(ditchling.speed_bands));
  });

  it("prefers open country for scenery", () => {
    assert.ok(ditchling.scenery > brighton.scenery);
    assert.ok(cat.scenery > brighton.scenery);
  });

  it("blends elevation into scenery when provided", () => {
    const flat = measureRoute({ ...catAndFiddle, elevations_m: catAndFiddle.geometry.coordinates.map(() => 100) });
    const hilly = measureRoute({ ...catAndFiddle, elevations_m: catAndFiddle.geometry.coordinates.map((_, i) => 100 + 400 * Math.abs(Math.sin(i / 200))) });
    assert.ok(hilly.scenery > flat.scenery);
    assert.ok(hilly.elevation && hilly.elevation.range_m > 300);
  });

  it("degrades gracefully without annotations", () => {
    const bare = measureRoute({ ...catAndFiddle, segments: null });
    assert.ok(bare.curviness > 0.3, "geometry still gives curviness");
    assert.ok(Math.abs(sumBands(bare.speed_bands) - 1) < 1e-6);
    assert.equal(bare.urban_escape_km, 0);
    assert.ok(bare.road_class_share.trunk > 0.5, "road classes from steps");
  });
});

/* -------------------------------------------------------------------------- */
/*  scoreRoute                                                                 */
/* -------------------------------------------------------------------------- */

describe("scoreRoute", () => {
  const cat = measureRoute(catAndFiddle);
  const motorway = measureRoute(m23);
  const brighton = measureRoute(brightonLoop);
  const ditchling = measureRoute(ditchlingLoop);

  it("returns a bounded total with every component", () => {
    const s = scoreRoute(makeQuery(), ditchling, 0.8);
    assert.ok(s.total >= 0 && s.total <= 1);
    for (const key of ["fit", "curviness", "roads", "urban", "flow", "scenery"] as const) {
      assert.ok(s.components[key].score >= 0 && s.components[key].score <= 1, key);
      assert.ok(s.components[key].weight >= 0, key);
    }
    assert.equal(s.components.fit.score, 0.8);
    assert.equal(s.components.fit.weight, 2);
    assert.equal(s.metrics, ditchling);
  });

  it("twisties: Cat and Fiddle beats the Brighton loop and the M23", () => {
    const q = makeQuery({ curviness: "high", vibes: ["aggressive_twisties"] });
    const sCat = scoreRoute(q, cat, 1).total;
    const sBrighton = scoreRoute(q, brighton, 1).total;
    const sM23 = scoreRoute(q, motorway, 1).total;
    assert.ok(sCat > sBrighton, `${sCat} > ${sBrighton}`);
    assert.ok(sCat > sM23, `${sCat} > ${sM23}`);
  });

  it("motorway blast: M23 beats the Cat and Fiddle", () => {
    const q = makeQuery({ curviness: "low", road_archetypes: [{ type: "high_speed_motorway", weight: 1 }] });
    assert.ok(scoreRoute(q, motorway, 1).total > scoreRoute(q, cat, 1).total);
  });

  it("avoid city centres: the built-up loop loses to the rural one, with a heavier urban weight", () => {
    const q = makeQuery({ avoid: ["city_centres"], vibes: ["peaceful_low_traffic"], traffic_tolerance: "low" });
    const sBrighton = scoreRoute(q, brighton, 1);
    const sDitchling = scoreRoute(q, ditchling, 1);
    assert.ok(sBrighton.components.urban.weight > 2.5);
    assert.ok(sDitchling.total > sBrighton.total);
    assert.ok(sBrighton.components.urban.score < 0.5);
  });

  it("urban streets archetype flips the urban term", () => {
    const q = makeQuery({ road_archetypes: [{ type: "urban_streets", weight: 1 }] });
    assert.ok(scoreRoute(q, brighton, 1).components.urban.score > scoreRoute(q, ditchling, 1).components.urban.score);
  });

  it("fit still dominates: a badly sized twisty road loses to a well sized one", () => {
    const q = makeQuery({ curviness: "high" });
    assert.ok(scoreRoute(q, cat, 0.1).total < scoreRoute(q, ditchling, 1).total);
  });

  it("scenery weight follows scenery_priority", () => {
    assert.equal(weightsFor(makeQuery({ scenery_priority: 0 })).scenery, 0);
    assert.equal(weightsFor(makeQuery({ scenery_priority: 1 })).scenery, 1.5);
  });
});

describe("component fits", () => {
  it("curvinessFit targets the requested level", () => {
    assert.ok(curvinessFit(makeQuery({ curviness: "low" }), 0.1) > curvinessFit(makeQuery({ curviness: "low" }), 0.9));
    assert.ok(curvinessFit(makeQuery({ curviness: "high" }), 0.9) > curvinessFit(makeQuery({ curviness: "high" }), 0.1));
    assert.ok(curvinessFit(makeQuery({ curviness: "any" }), 0.9) > curvinessFit(makeQuery({ curviness: "any" }), 0.1), "enthusiasts mildly prefer bends");
    assert.ok(curvinessFit(makeQuery({ curviness: "medium", vibes: ["aggressive_twisties"] }), 0.9) > 0.8, "twisties vibe lifts medium to high");
  });

  it("roadFit weights archetypes", () => {
    const lanes = { motorway: 0, trunk: 0, primary: 0, secondary: 0.5, tertiary: 0.5, street: 0, service: 0, track: 0, ferry: 0, unknown: 0 };
    const mway = { ...lanes, secondary: 0, tertiary: 0, motorway: 1 };
    assert.ok(roadFit(makeQuery({ road_archetypes: [{ type: "winding_country_lanes", weight: 1 }] }), lanes) > 0.8);
    assert.ok(roadFit(makeQuery({ road_archetypes: [{ type: "winding_country_lanes", weight: 1 }] }), mway) < 0.1);
    assert.ok(roadFit(makeQuery(), lanes) > roadFit(makeQuery(), mway), "default taste is B-roads");
  });
});
