import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { DEFAULT_DRIVE_CONTEXT, ParseDriveRequestSchema, type DriveQuery } from "@routes/shared";

import { FALLBACK_QUESTION, MAX_CLARIFICATIONS, clarifyingQuestion, needsClarification } from "@routes/shared";
import { mockParseDriveRequest } from "./mockParser";
import { buildDriveParserUserMessage } from "./prompts";

function query(overrides: Partial<DriveQuery> = {}): DriveQuery {
  return {
    intent_summary: "A drive.",
    route_shape: "any",
    duration: { target_minutes: null, min_minutes: null, max_minutes: null },
    distance: { target_km: null, min_km: null, max_km: null },
    start: { kind: "current_location", place_query: null },
    end: { kind: "anywhere", place_query: null },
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

describe("needsClarification / clarifyingQuestion", () => {
  it("asks the model's question when it set one", () => {
    const q = query({ clarifying_question: "How long do you have?", confidence: 0.8 });
    assert.equal(needsClarification(q, []), true);
    assert.equal(clarifyingQuestion(q, []), "How long do you have?");
  });

  it("asks a fallback when confidence is low and the model gave no question", () => {
    const q = query({ confidence: 0.4 });
    assert.equal(clarifyingQuestion(q, []), FALLBACK_QUESTION);
  });

  it("does not ask when the request is clear", () => {
    assert.equal(clarifyingQuestion(query({ confidence: 0.6 }), []), null);
    assert.equal(needsClarification(query({ confidence: 0.95 }), []), false);
  });

  it("never repeats an answered question and stops after the limit", () => {
    const q = query({ clarifying_question: "How long do you have?", confidence: 0.4 });
    const once = [{ question: "How long do you have?", answer: "an hour" }];
    assert.equal(clarifyingQuestion(q, once), FALLBACK_QUESTION, "falls back to the generic question");
    const twice = [...once, { question: FALLBACK_QUESTION, answer: "roads" }];
    assert.equal(twice.length, MAX_CLARIFICATIONS);
    assert.equal(needsClarification(q, twice), false);
    assert.equal(clarifyingQuestion(q, twice), null);
  });
});

describe("parse request with clarifications", () => {
  it("defaults to no clarifications and validates them", () => {
    const parsed = ParseDriveRequestSchema.parse({ prompt: "surprise me" });
    assert.deepEqual(parsed.clarifications, []);
    const withOne = ParseDriveRequestSchema.parse({ prompt: "surprise me", clarifications: [{ question: "How long?", answer: " an hour " }] });
    assert.equal(withOne.clarifications[0].answer, "an hour");
    assert.equal(ParseDriveRequestSchema.safeParse({ prompt: "x", clarifications: [{ question: "How long?", answer: "" }] }).success, false);
  });

  it("renders follow-up answers in the user message", () => {
    const msg = buildDriveParserUserMessage({
      prompt: "surprise me",
      tags: [],
      clarifications: [{ question: "How long do you have?", answer: "about an hour" }],
      context: DEFAULT_DRIVE_CONTEXT,
    });
    assert.ok(msg.includes("## Follow-up answers"));
    assert.ok(msg.includes("You asked: How long do you have?"));
    assert.ok(msg.includes("Driver answered: about an hour"));
    const without = buildDriveParserUserMessage({ prompt: "surprise me", tags: [], clarifications: [], context: DEFAULT_DRIVE_CONTEXT });
    assert.ok(!without.includes("Follow-up answers"));
  });

  it("mock parser uses the answers and stops asking", () => {
    const vague = mockParseDriveRequest({ prompt: "surprise me", tags: [], clarifications: [], context: DEFAULT_DRIVE_CONTEXT });
    assert.ok(vague.clarifying_question);
    assert.ok(vague.confidence < 0.6);
    const answered = mockParseDriveRequest({
      prompt: "surprise me",
      tags: [],
      clarifications: [{ question: vague.clarifying_question!, answer: "about an hour of twisty lanes" }],
      context: DEFAULT_DRIVE_CONTEXT,
    });
    assert.equal(answered.clarifying_question, null);
    assert.equal(answered.duration.target_minutes, 60);
    assert.equal(answered.curviness, "high");
    assert.ok(answered.confidence >= 0.6);
  });
});
