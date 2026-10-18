import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import type { DriveQuery } from "@routes/shared";

import { parseDirections, type DirectionsV5Response } from "@/lib/geo/directions-parse";
import { ASSUMED_SPEED_KMH } from "@/lib/geo/loops";

import { estimatedDurationS, featureFromRow, scorableFromRow, type CommunityRouteRow } from "./community";
import { measureRoute, roadMixUnknown, scoreRoute } from "./score";

const FIXTURES = join(__dirname, "__fixtures__");

function rowFromFixture(name: string, overrides: Partial<CommunityRouteRow> = {}): CommunityRouteRow {
  const data = JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response;
  const r = data.routes[0];
  return {
    id: `00000000-0000-0000-0000-00000000000${name.length % 10}`,
    title: name,
    description: null,
    tags: [],
    distance_m: r.distance,
    estimated_duration_s: Math.round(r.duration),
    is_loop: true,
    upvote_count: 3,
    curviness_score: null,
    scenery_score: null,
    path: { type: "LineString", coordinates: r.geometry.coordinates },
    start_distance_m: 1200,
    ...overrides,
  };
}

const query: DriveQuery = {
  intent_summary: "An hour of twisty roads.",
  route_shape: "loop",
  duration: { target_minutes: 60, min_minutes: null, max_minutes: null },
  distance: { target_km: null, min_km: null, max_km: null },
  start: { kind: "current_location", place_query: null },
  end: { kind: "same_as_start", place_query: null },
  road_archetypes: [{ type: "winding_country_lanes", weight: 1 }],
  avoid: ["city_centres"],
  vibes: [],
  curviness: "high",
  scenery_priority: 0.5,
  traffic_tolerance: "any",
  time_of_day: "any",
  must_include: [],
  confidence: 0.9,
  clarifying_question: null,
};

describe("estimatedDurationS", () => {
  it("keeps a stored duration and estimates a missing one at the assumed speed", () => {
    assert.equal(estimatedDurationS({ distance_m: 45_000, estimated_duration_s: 3000 }), 3000);
    assert.equal(estimatedDurationS({ distance_m: ASSUMED_SPEED_KMH * 1000, estimated_duration_s: null }), 3600);
    assert.equal(estimatedDurationS({ distance_m: ASSUMED_SPEED_KMH * 1000, estimated_duration_s: 0 }), 3600);
  });
});

describe("scorableFromRow / featureFromRow", () => {
  const row = rowFromFixture("ditchling-rural-loop");

  it("exposes geometry, length and duration with no steps or segments", () => {
    const s = scorableFromRow(row);
    assert.equal(s.geometry.coordinates.length, row.path.coordinates.length);
    assert.equal(s.distance_m, row.distance_m);
    assert.equal(s.duration_s, row.estimated_duration_s);
    assert.deepEqual(s.steps, []);
    assert.equal(s.segments, null);
  });

  it("falls back to the geometry length when distance is missing", () => {
    const s = scorableFromRow({ ...row, distance_m: 0 });
    assert.ok(Math.abs(s.distance_m - row.distance_m) / row.distance_m < 0.02);
  });

  it("builds a map feature with a stable community id", () => {
    const f = featureFromRow(row);
    assert.equal(f.properties.id, `community-${row.id}`);
    assert.equal(f.properties.title, row.title);
    assert.equal(f.geometry.coordinates.length, row.path.coordinates.length);
  });
});

describe("scoring a community route", () => {
  it("is blind to road mix and built-up share but still measures curviness", () => {
    const stored = measureRoute(scorableFromRow(rowFromFixture("cat-and-fiddle")));
    const live = measureRoute(parseDirections(JSON.parse(readFileSync(join(FIXTURES, "cat-and-fiddle.json"), "utf8")))!);
    assert.equal(stored.annotated, false);
    assert.equal(live.annotated, true);
    assert.ok(roadMixUnknown(stored.road_class_share));
    assert.ok(stored.curviness > 0.5, `stored curviness ${stored.curviness}`);
    // Without the open-road mask the town ends count too, so it reads a little less twisty than live.
    assert.ok(Math.abs(stored.curviness - live.curviness) < 0.3);
  });

  it("scores the unknown components neutrally instead of at zero", () => {
    const stored = scoreRoute(query, measureRoute(scorableFromRow(rowFromFixture("cat-and-fiddle"))), 0.9);
    assert.equal(stored.components.roads.score, 0.5);
    assert.equal(stored.components.urban.score, 0.5);
    assert.equal(stored.components.flow.score, 0.5);
    assert.ok(stored.total > 0.5, `total ${stored.total}`);
  });

  it("still ranks a twisty stored route above a straight one", () => {
    const cat = scoreRoute(query, measureRoute(scorableFromRow(rowFromFixture("cat-and-fiddle"))), 0.9).total;
    const m23 = scoreRoute(query, measureRoute(scorableFromRow(rowFromFixture("m23-motorway"))), 0.9).total;
    assert.ok(cat > m23);
  });
});
