import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { buildSegments, maxspeedKmh, normaliseRoadClass, parseDirections, type DirectionsV5Response } from "./directions-parse";

const FIXTURES = join(__dirname, "..", "curation", "__fixtures__");
const load = (name: string) => JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response;

describe("normaliseRoadClass", () => {
  it("collapses Mapbox Streets classes", () => {
    assert.equal(normaliseRoadClass("motorway"), "motorway");
    assert.equal(normaliseRoadClass("motorway_link"), "motorway");
    assert.equal(normaliseRoadClass("primary_link"), "primary");
    assert.equal(normaliseRoadClass("street_limited"), "street");
    assert.equal(normaliseRoadClass("pedestrian"), "street");
    assert.equal(normaliseRoadClass("track"), "track");
    assert.equal(normaliseRoadClass("major_rail"), "unknown");
    assert.equal(normaliseRoadClass(undefined), "unknown");
  });
});

describe("maxspeedKmh", () => {
  it("converts units and handles unknown / none", () => {
    assert.equal(maxspeedKmh({ speed: 48, unit: "km/h" }), 48);
    assert.ok(Math.abs(maxspeedKmh({ speed: 30, unit: "mph" })! - 48.28) < 0.01);
    assert.equal(maxspeedKmh({ unknown: true }), null);
    assert.equal(maxspeedKmh({ none: true }), null);
    assert.equal(maxspeedKmh(undefined), null);
  });
});

describe("parseDirections", () => {
  it("returns null for NoRoute", () => {
    assert.equal(parseDirections({ code: "NoRoute", routes: [] }), null);
  });

  it("flattens a four-leg loop into one geometry with aligned segments", () => {
    const route = parseDirections(load("brighton-urban-loop"));
    assert.ok(route);
    assert.equal(route.geometry.type, "LineString");
    const n = route.geometry.coordinates.length;
    assert.ok(route.segments, "segments present");
    assert.equal(route.segments.distance_m.length, n - 1);
    assert.equal(route.segments.road_class.length, n - 1);
    assert.equal(route.segments.maxspeed_kmh.length, n - 1);
    const sum = route.segments.distance_m.reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - route.distance_m) / route.distance_m < 0.01, "annotation distances add up to the route length");
    assert.ok(route.segments.road_class.every((c) => c !== "unknown"), "classes filled forward across legs");
    assert.ok(route.steps.length > 30);
    assert.ok(route.steps.some((s) => s.road_ref.startsWith("A")), "UK road refs are kept");
    assert.ok(route.steps.every((s) => s.road_class !== undefined));
  });

  it("reads the motorway class and 70 mph limit on the M23", () => {
    const route = parseDirections(load("m23-motorway"));
    assert.ok(route?.segments);
    const motorway = route.segments.road_class.filter((c) => c === "motorway").length / route.segments.road_class.length;
    assert.ok(motorway > 0.4, `motorway segments ${motorway}`);
    assert.ok(route.segments.maxspeed_kmh.some((v) => v === 113), "113 km/h = 70 mph");
  });
});

describe("buildSegments", () => {
  it("returns null when annotations are missing or misaligned", () => {
    const data = load("cat-and-fiddle");
    const r = data.routes[0];
    assert.equal(buildSegments({ ...r, legs: r.legs.map((l) => ({ ...l, annotation: undefined })) }), null);
    const short = r.legs.map((l) => ({ ...l, annotation: { ...l.annotation, distance: l.annotation!.distance!.slice(1) } }));
    assert.equal(buildSegments({ ...r, legs: short }), null);
  });
});
