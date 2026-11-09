/**
 * Saved-route mapping tests. Run: npm test (node:test via tsx)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import { SaveRouteRequestSchema, type DriveQuery, type RouteCandidate } from "@routes/shared";

import { measureRoute, scoreRoute } from "@/lib/curation/score";
import { parseDirections, type DirectionsV5Response } from "@/lib/geo/directions-parse";

import { isRouteId, saveRequestFor, savedRouteFromRow, tagsFor } from "@routes/shared";

const FIXTURES = join(__dirname, "..", "curation", "__fixtures__");

const query: DriveQuery = {
  intent_summary: "An hour of twisty lanes from Ditchling",
  route_shape: "loop",
  duration: { target_minutes: 60, min_minutes: 45, max_minutes: 80 },
  distance: { target_km: null, min_km: null, max_km: null },
  start: { kind: "named_place", place_query: "Ditchling" },
  end: { kind: "same_as_start", place_query: null },
  road_archetypes: [{ type: "winding_country_lanes", weight: 1 }],
  vibes: ["peaceful_low_traffic"],
  avoid: ["motorways"],
  must_include: [],
  curviness: "high",
  time_of_day: "any",
  scenery_priority: 0.6,
  traffic_tolerance: "low",
  confidence: 0.9,
  clarifying_question: null,
};

function candidateFromFixture(name: string): RouteCandidate {
  const route = parseDirections(JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response)!;
  const metrics = measureRoute(route);
  return {
    feature: { type: "Feature", geometry: route.geometry, properties: { id: "loop-315", title: "30 km loop from Ditchling", distance_m: route.distance_m, duration_s: route.duration_s } },
    origin: route.geometry.coordinates[0],
    origin_label: "Ditchling",
    fit_score: 0.87,
    heading_deg: 315,
    score: scoreRoute(query, metrics, 0.87),
    source: "generated",
    community: null,
    blurb: "A local favourite past Ditchling Beacon.",
    steps: route.steps,
  };
}

const ditchling = candidateFromFixture("ditchling-rural-loop");

describe("saveRequestFor", () => {
  it("produces a request the schema accepts, with the steps and the score", () => {
    const req = saveRequestFor(ditchling, query, "an hour of twisty lanes from Ditchling", "claude-opus-5-5");
    const parsed = SaveRouteRequestSchema.safeParse(req);
    assert.ok(parsed.success, parsed.success ? "" : JSON.stringify(parsed.error.issues[0]));
    assert.equal(parsed.data.steps.length, ditchling.steps.length);
    assert.equal(parsed.data.score.total, ditchling.score.total);
    assert.equal(parsed.data.query.avoid[0], "motorways");
  });

  it("derives feed tags from the query", () => {
    assert.deepEqual(tagsFor(query), ["winding_country_lanes", "peaceful_low_traffic"]);
  });
});

describe("savedRouteFromRow", () => {
  it("rebuilds a candidate the drive screen can use, cues included", () => {
    const saved = savedRouteFromRow(
      {
        id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        title: ditchling.feature.properties.title,
        description: ditchling.blurb,
        path: ditchling.feature.geometry,
        distance_m: ditchling.feature.properties.distance_m,
        estimated_duration_s: Math.round(ditchling.feature.properties.duration_s),
        ai_query: query,
        ai_score: ditchling.score,
        steps: ditchling.steps,
        visibility: "unlisted",
        author_id: "0b1e2a3c-0000-4000-8000-000000000001",
        created_at: "2026-10-14T09:00:00Z",
      },
      query,
    );
    const c = saved.candidate;
    assert.equal(c.feature.properties.id, saved.id);
    assert.equal(saved.visibility, "unlisted");
    assert.equal(saved.author_id, "0b1e2a3c-0000-4000-8000-000000000001");
    assert.equal(c.feature.geometry.coordinates.length, ditchling.feature.geometry.coordinates.length);
    assert.equal(c.steps.length, ditchling.steps.length);
    assert.equal(c.blurb, ditchling.blurb);
    assert.equal(c.score.total, ditchling.score.total);
    assert.equal(c.fit_score, ditchling.score.components.fit.score);
    assert.equal(c.source, "generated");
    assert.deepEqual(c.origin, ditchling.feature.geometry.coordinates[0]);
  });

  it("tolerates a row without score or steps", () => {
    const saved = savedRouteFromRow(
      {
        id: "7c9e6679-7425-40de-944b-e07fc1f90ae7",
        title: "t",
        description: null,
        path: { type: "LineString", coordinates: [[0, 51], [0.01, 51]] },
        distance_m: 700,
        estimated_duration_s: null,
        ai_query: null,
        ai_score: null,
        steps: "not an array",
        visibility: "unlisted",
        author_id: null,
        created_at: "2026-10-14T09:00:00Z",
      },
      null,
    );
    assert.equal(saved.candidate.steps.length, 0);
    assert.equal(saved.candidate.score.total, 0.5);
    assert.ok(saved.candidate.feature.properties.duration_s > 0, "duration estimated from length");
  });
});

describe("isRouteId", () => {
  it("tells database ids from the planner's own", () => {
    assert.equal(isRouteId("7c9e6679-7425-40de-944b-e07fc1f90ae7"), true);
    assert.equal(isRouteId("loop-315"), false);
    assert.equal(isRouteId("community-abc"), false);
  });
});
