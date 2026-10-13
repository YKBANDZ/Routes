import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";

import type { DriveQuery, RouteCandidate } from "@routes/shared";

import { measureRoute, scoreRoute } from "@/lib/curation/score";
import { parseDirections, type DirectionsV5Response } from "@/lib/geo/directions-parse";

import { BLURB_SYSTEM_PROMPT, BlurbsSchema, applyBlurbs, buildBlurbUserMessage, compassLabel, mockBlurbs, roadMixSummary } from "./blurbPrompts";

const FIXTURES = join(__dirname, "..", "curation", "__fixtures__");

const query: DriveQuery = {
  intent_summary: "An hour of twisty roads from Macclesfield, avoiding town centres.",
  route_shape: "loop",
  duration: { target_minutes: 60, min_minutes: null, max_minutes: null },
  distance: { target_km: null, min_km: null, max_km: null },
  start: { kind: "named_place", place_query: "Macclesfield" },
  end: { kind: "same_as_start", place_query: null },
  road_archetypes: [{ type: "winding_country_lanes", weight: 0.8 }],
  avoid: ["city_centres"],
  vibes: ["aggressive_twisties"],
  curviness: "high",
  scenery_priority: 0.5,
  traffic_tolerance: "any",
  time_of_day: "any",
  must_include: [],
  confidence: 0.9,
  clarifying_question: null,
};

function candidateFromFixture(name: string, id: string, heading: number | null, fit: number, annotated = true): RouteCandidate {
  const route = parseDirections(JSON.parse(readFileSync(join(FIXTURES, `${name}.json`), "utf8")) as DirectionsV5Response)!;
  // A stored community route has geometry only: no segments, no steps.
  const metrics = measureRoute(annotated ? route : { ...route, segments: null, steps: [] });
  return {
    feature: { type: "Feature", geometry: route.geometry, properties: { id, title: name, distance_m: route.distance_m, duration_s: route.duration_s } },
    origin: [-2.1273, 53.2587],
    origin_label: "Macclesfield",
    fit_score: fit,
    heading_deg: heading,
    score: scoreRoute(query, metrics, fit),
    source: "generated",
    community: null,
    blurb: null,
    steps: annotated ? route.steps : [],
  };
}

const cat = candidateFromFixture("cat-and-fiddle", "loop-90", 90, 0.9);
const m23 = candidateFromFixture("m23-motorway", "loop-180", 180, 0.4);
const stored: RouteCandidate = {
  ...candidateFromFixture("ditchling-rural-loop", "community-abc", null, 0.7, false),
  source: "community",
  community: { id: "abc", title: "Ditchling Beacon and the Weald loop", description: null, tags: [], upvote_count: 4, start_distance_m: 1200 },
};

describe("helpers", () => {
  it("summarises the road mix biggest first and drops slivers", () => {
    const s = roadMixSummary({ motorway: 0.83, trunk: 0.08, primary: 0.02, secondary: 0, tertiary: 0.06, street: 0.01, service: 0, track: 0, ferry: 0, unknown: 0 });
    assert.equal(s, "motorway 83%, A-road 10%");
    assert.equal(roadMixSummary({ motorway: 0, trunk: 0, primary: 0, secondary: 0, tertiary: 0, street: 0, service: 0, track: 0, ferry: 0, unknown: 0 }), "road mix unknown");
  });

  it("labels compass headings", () => {
    assert.equal(compassLabel(0), "north");
    assert.equal(compassLabel(315), "north-west");
    assert.equal(compassLabel(-45), "north-west");
  });
});

describe("buildBlurbUserMessage", () => {
  it("includes the intent, every candidate id and the measurements in words", () => {
    const msg = buildBlurbUserMessage(query, [cat, m23, stored]);
    assert.ok(msg.includes(query.intent_summary));
    assert.ok(msg.includes("id: loop-90"));
    assert.ok(msg.includes("id: loop-180"));
    assert.ok(msg.includes("id: community-abc"));
    assert.ok(msg.includes("heads east first"));
    assert.ok(msg.includes('community route "Ditchling Beacon and the Weald loop"'));
    assert.ok(msg.includes("very twisty") || msg.includes("twisty"), "twistiness in words");
    assert.ok(msg.includes("built-up share: unknown"), "stored route has no road data");
    assert.ok(msg.includes("avoid: city centres"));
  });

  it("keeps the system prompt stable and free of per-request content", () => {
    assert.ok(!BLURB_SYSTEM_PROMPT.includes("Macclesfield"));
    assert.ok(BLURB_SYSTEM_PROMPT.length > 500);
  });
});

describe("mockBlurbs / applyBlurbs", () => {
  it("writes one valid blurb per candidate", () => {
    const blurbs = mockBlurbs([cat, m23, stored]);
    assert.equal(blurbs.blurbs.length, 3);
    assert.ok(BlurbsSchema.safeParse(blurbs).success);
    for (const b of blurbs.blurbs) assert.ok(b.blurb.length > 10 && b.blurb.length <= 140, b.blurb);
    assert.ok(blurbs.blurbs[2].blurb.includes("Community favourite"));
  });

  it("attaches blurbs by id and leaves the rest null", () => {
    const out = applyBlurbs([cat, m23], { blurbs: [{ id: "loop-180", blurb: "  Straight down the M23.  " }] });
    assert.equal(out[0].blurb, null);
    assert.equal(out[1].blurb, "Straight down the M23.");
    assert.deepEqual(applyBlurbs([cat], null).map((c) => c.blurb), [null]);
    assert.equal(applyBlurbs([cat], { blurbs: [{ id: "loop-90", blurb: "   " }] })[0].blurb, null, "blank blurbs count as none");
  });
});
