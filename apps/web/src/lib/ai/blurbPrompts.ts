/**
 * Prompts and contracts for the route blurb writer (C3): one short line per
 * candidate so the driver can choose between loops without reading numbers.
 *
 * Pure module (no SDK, no server-only) so the prompt builder and the mock can
 * be unit-tested. The stable system prompt is cached by the API; everything
 * per-request goes in the user message.
 */
import { z } from "zod";

import { kmToMiles, type DriveQuery, type RoadClass, type RouteCandidate } from "@routes/shared";

/** What Claude must return: one blurb per candidate id we sent. */
export const BlurbsSchema = z.object({
  blurbs: z
    .array(
      z.object({
        id: z.string().describe("The candidate id exactly as given."),
        blurb: z.string().max(160).describe("One sentence, max 140 characters, second person, no emoji."),
      }),
    )
    .describe("Exactly one entry per candidate, in the order given."),
});
export type Blurbs = z.infer<typeof BlurbsSchema>;

export const BLURB_SYSTEM_PROMPT = `You are the drive curator inside "Routes", an app for people who love driving.

The routing engine has built a few candidate routes for a driver's request and measured each one. Your job on this turn: write ONE short line per candidate that helps the driver pick, the way a knowledgeable friend would describe each option.

Rules
- One sentence per candidate, max 140 characters, second person ("you"), no emoji, no exclamation marks, no markdown.
- Lead with what makes that candidate different from the others: the direction, the roads, how twisty it is, how much town driving, whether it is a community favourite, whether it runs long or short of what was asked.
- Use the numbers to form opinions; do not recite them. "Mostly B-roads with a twisty middle section" beats "curviness 0.6, B-roads 54%".
- UK English and UK road vocabulary (B-roads, lanes, A-roads, dual carriageway, roundabouts, villages, the Downs, the Peaks).
- Be honest: if a loop spends half its time in town or runs 30 minutes over the request, say so plainly.
- Never invent place names or features that are not in the data. Road refs (A537, B2116) and the origin label may be used.
- Return exactly one blurb per candidate id, ids copied verbatim.`;

const ROAD_LABEL: Record<RoadClass, string> = {
  motorway: "motorway",
  trunk: "A-road",
  primary: "A-road",
  secondary: "B-road",
  tertiary: "lane",
  street: "street",
  service: "street",
  track: "track",
  ferry: "ferry",
  unknown: "unknown",
};

/** "A-road 60%, B-road 25%, lane 10%" from the class shares, biggest first, small ones dropped. */
export function roadMixSummary(shares: Record<RoadClass, number>): string {
  const merged = new Map<string, number>();
  for (const [cls, share] of Object.entries(shares) as Array<[RoadClass, number]>) {
    const label = ROAD_LABEL[cls];
    merged.set(label, (merged.get(label) ?? 0) + share);
  }
  const parts = [...merged.entries()]
    .filter(([label, share]) => label !== "unknown" && share >= 0.08)
    .sort((a, b) => b[1] - a[1])
    .map(([label, share]) => `${label} ${Math.round(share * 100)}%`);
  return parts.length > 0 ? parts.join(", ") : "road mix unknown";
}

/** 0 → "north", 45 → "north-east", … */
export function compassLabel(deg: number): string {
  const names = ["north", "north-east", "east", "south-east", "south", "south-west", "west", "north-west"];
  return names[Math.round((((deg % 360) + 360) % 360) / 45) % 8];
}

function describe(c: RouteCandidate, query: DriveQuery): string {
  const m = c.score.metrics;
  const miles = kmToMiles(m.distance_km);
  const lines = [
    `id: ${c.feature.properties.id}`,
    `source: ${c.source === "community" ? `community route "${c.community?.title}" (${c.community?.upvote_count ?? 0} upvotes, starts ${Math.round((c.community?.start_distance_m ?? 0) / 1000)} km from the driver)` : `generated loop${c.heading_deg !== null ? `, heads ${compassLabel(c.heading_deg)} first` : ""}`}`,
    `length: ${miles.toFixed(0)} miles, ${Math.round(m.duration_min)} minutes`,
    `fit to request: ${Math.round(c.fit_score * 100)}% (${fitWord(c, query)})`,
    `twistiness: ${twistyWord(m.curviness)} (${Math.round(m.curviness * 100)}/100)`,
    m.annotated
      ? `built-up share: ${Math.round(m.urban_share * 100)}% of distance, about ${Math.round(m.urban_min)} min in towns and villages (${Math.round(m.urban_escape_min)} min to get out, ${Math.round(m.urban_return_min)} min back in)`
      : "built-up share: unknown (stored route, no road data)",
    `roads: ${roadMixSummary(m.road_class_share)}`,
    `scenery proxy: ${Math.round(m.scenery * 100)}/100`,
    `overall match: ${Math.round(c.score.total * 100)}%`,
  ];
  return lines.map((l) => `  ${l}`).join("\n");
}

function twistyWord(curviness: number): string {
  if (curviness >= 0.7) return "very twisty";
  if (curviness >= 0.45) return "twisty";
  if (curviness >= 0.25) return "some bends";
  return "mostly straight";
}

function fitWord(c: RouteCandidate, query: DriveQuery): string {
  const m = c.score.metrics;
  const spokeInDistance = query.distance.target_km !== null;
  const target = spokeInDistance ? query.distance.target_km! : (query.duration.target_minutes ?? 60);
  const value = spokeInDistance ? m.distance_km : m.duration_min;
  const ratio = target > 0 ? value / target : 1;
  if (ratio > 1.2) return `runs about ${Math.round((ratio - 1) * 100)}% over what was asked`;
  if (ratio < 0.8) return `about ${Math.round((1 - ratio) * 100)}% shorter than asked`;
  return "close to what was asked";
}

/** Per-request user message: the driver's intent and every candidate's measurements. */
export function buildBlurbUserMessage(query: DriveQuery, candidates: readonly RouteCandidate[]): string {
  const wants: string[] = [];
  if (query.road_archetypes.length > 0) wants.push(`roads: ${query.road_archetypes.map((r) => r.type.replace(/_/g, " ")).join(", ")}`);
  if (query.vibes.length > 0) wants.push(`vibe: ${query.vibes.map((v) => v.replace(/_/g, " ")).join(", ")}`);
  if (query.avoid.length > 0) wants.push(`avoid: ${query.avoid.map((a) => a.replace(/_/g, " ")).join(", ")}`);
  wants.push(`curviness wanted: ${query.curviness}`);
  wants.push(`scenery priority: ${query.scenery_priority}`);

  return [
    "## The driver asked for",
    query.intent_summary,
    wants.map((w) => `- ${w}`).join("\n"),
    "",
    `## Candidates (${candidates.length}), best match first`,
    candidates.map((c, i) => `${i + 1}.\n${describe(c, query)}`).join("\n"),
    "",
    "Write the blurbs now.",
  ].join("\n");
}

/** Deterministic blurbs for ROUTES_AI_MOCK=true and as the shape reference for tests. */
export function mockBlurbs(candidates: readonly RouteCandidate[]): Blurbs {
  return {
    blurbs: candidates.map((c) => {
      const m = c.score.metrics;
      const where = c.source === "community" ? `Community favourite "${c.community?.title}"` : c.heading_deg !== null ? `Heads ${compassLabel(c.heading_deg)}` : "Point to point";
      const town = m.annotated && m.urban_share > 0.4 ? ", with a fair bit of town driving" : "";
      return { id: c.feature.properties.id, blurb: `${where}: ${twistyWord(m.curviness)} ${roadMixSummary(m.road_class_share).split(",")[0]}${town}.`.slice(0, 140) };
    }),
  };
}

/** Attach blurbs by id; candidates without one keep `blurb: null`. */
export function applyBlurbs(candidates: readonly RouteCandidate[], blurbs: Blurbs | null): RouteCandidate[] {
  const byId = new Map(blurbs?.blurbs.map((b) => [b.id, b.blurb.trim()]) ?? []);
  return candidates.map((c) => ({ ...c, blurb: byId.get(c.feature.properties.id)?.slice(0, 160) || null }));
}
