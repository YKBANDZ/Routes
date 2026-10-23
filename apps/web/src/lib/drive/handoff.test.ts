import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { parseStashedHandoff } from "./handoff";

const candidate = {
  feature: {
    type: "Feature",
    geometry: { type: "LineString", coordinates: [[-0.1144, 50.9216], [-0.12, 50.93]] },
    properties: { id: "loop-225", title: "11 km loop", distance_m: 11239, duration_s: 1115 },
  },
  origin: [-0.1144, 50.9216],
  origin_label: "Your location",
  fit_score: 0.4,
  heading_deg: 225,
  score: { total: 0.4, components: {}, metrics: {} },
  source: "generated",
  community: null,
  blurb: null,
  steps: [],
};

describe("parseStashedHandoff", () => {
  it("reads a pending save left by the planner (D4) and the route id once attached", () => {
    const pending = { prompt: "a quick loop", model: "claude-opus-5-5", error: "timeout" };
    const parsed = parseStashedHandoff(JSON.stringify({ candidate, avoid: [], session_id: null, query: null, offered: [], chosen_index: 0, route_id: null, pending_save: pending }));
    assert.ok(parsed);
    assert.deepEqual(parsed.pending_save, pending);
    assert.equal(parsed.route_id, null);

    const attached = parseStashedHandoff(JSON.stringify({ candidate, route_id: "b0753368-dac8-46d1-bff2-c8faa1633b92", pending_save: null }));
    assert.ok(attached);
    assert.equal(attached.route_id, "b0753368-dac8-46d1-bff2-c8faa1633b92");
    assert.equal(attached.pending_save, null);
  });

  it("ignores a malformed pending save and still accepts the pre-D3 bare candidate", () => {
    const malformed = parseStashedHandoff(JSON.stringify({ candidate, pending_save: { prompt: 1 } }));
    assert.ok(malformed);
    assert.equal(malformed.pending_save, null);

    const bare = parseStashedHandoff(JSON.stringify(candidate));
    assert.ok(bare);
    assert.equal(bare.route_id, null);
    assert.equal(bare.pending_save, null);
    assert.deepEqual(bare.candidate.steps, []);
  });

  it("returns null for junk", () => {
    assert.equal(parseStashedHandoff(null), null);
    assert.equal(parseStashedHandoff("not json"), null);
    assert.equal(parseStashedHandoff(JSON.stringify({ candidate: { feature: { type: "Feature" } } })), null);
  });
});
