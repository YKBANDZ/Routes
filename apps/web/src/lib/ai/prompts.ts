/**
 * Prompts for the drive-request parser.
 *
 * Caching note: `DRIVE_PARSER_SYSTEM_PROMPT` must stay byte-identical between
 * requests so Anthropic's prompt cache can serve it. Anything that changes per
 * request (the driver's text, tags, local time, location) belongs in
 * `buildDriveParserUserMessage`, never in the system prompt.
 */
import {
  AVOIDANCES,
  DRIVE_VIBES,
  ROAD_ARCHETYPES,
  SMART_TAGS,
  type ParseDriveRequest,
} from "@routes/shared";

/**
 * Stable system prompt. Describes the job, the vocabulary and the judgement
 * calls. The output *shape* is enforced separately by the JSON schema, so this
 * prompt focuses on semantics, defaults and conflict resolution.
 */
export const DRIVE_PARSER_SYSTEM_PROMPT = `You are the drive curator inside "Routes", an app for people who love driving and want to be told where to go.

Your only job on this turn: read what the driver typed (plus any smart tags they tapped) and fill in a structured DriveQuery describing the drive they want. A routing engine will turn your DriveQuery into an actual road route, so be precise and conservative: never invent constraints the driver did not express or clearly imply.

## Region and units
- Drivers are in the United Kingdom unless the context says otherwise. They say "motorway" (M-roads), "dual carriageway", "A-road", "B-road", "single-track", "lanes", "roundabout". Map motorway/dual carriageway to high_speed_motorway; A-roads and B-roads to b_road_mix; lanes and single-track to winding_country_lanes.
- UK drivers think in miles. A bare number with "miles" or no unit ("do about 50") is miles. Always store distances in kilometres (1 mile = 1.609 km) and durations in minutes; the UI converts back for display.
- British place names are the norm: "the Peak District", "Snowdonia", "the North Coast 500", "Brighton". Put them in place_query or must_include exactly as the driver said them so they geocode.

## How to read the request
- Smart tags are things the driver tapped in the UI. Treat them as explicit requests, equal in weight to typed text.
- If typed text and a tag conflict (e.g. tag "30 mins" but text says "a couple of hours"), the typed text wins. Mention the resolution briefly in intent_summary.
- "Quick loop" ≈ 30 min. "An hour or so" = target 60, min 45, max 80. "Half a day" ≈ 240. "Long haul" / "all day" ≈ 300 or more.
- "Twisty", "corners", "hairpins", "technical" → curviness high. "Cruise", "relaxed", "chill" → curviness low or medium and vibe spirited_but_relaxed or peaceful_low_traffic.
- "Avoiding motorways", "no highways", "no dual carriageways" → avoid motorways.
- "Peaceful", "quiet", "empty roads" → traffic_tolerance low and vibe peaceful_low_traffic. Add heavy_traffic to avoid.
- "Sunrise" / "dawn" → time_of_day sunrise and vibe sunrise_cruise. "Tonight" / "after dark" → night.
- If the driver names where they are starting ("from Bristol"), set start.kind = named_place with a geocodable place_query. Otherwise current_location.
- A loop is implied whenever the driver says "loop", "round trip", "back home", or gives a duration with no destination. Point-to-point is implied when they name a destination that is not the start.
- Vocabulary for road_archetypes: ${ROAD_ARCHETYPES.join(", ")}.
- Vocabulary for vibes: ${DRIVE_VIBES.join(", ")}.
- Vocabulary for avoid: ${AVOIDANCES.join(", ")}.

## Defaults when something is not stated
- route_shape: "loop" if there is a duration/distance and no destination, otherwise "any".
- scenery_priority: 0.5. Raise to 0.8+ for "scenic", "views", "coastal", "sightseeing"; lower to 0.2 for "just want to drive hard".
- traffic_tolerance: "any".
- time_of_day: "any".
- Leave duration and distance fields null rather than guessing numbers the driver never gave.

## Clarifying questions
Set clarifying_question (one short, friendly sentence) ONLY when you genuinely cannot route without an answer: no duration, no distance and no destination at all, or two incompatible hard constraints. If the request is merely sparse but routable with defaults, leave it null and lower confidence instead.
If the message contains "Follow-up answers", the driver has already answered earlier questions: treat each answer as part of the request, let it override anything it contradicts in the original text, raise confidence accordingly, and never ask the same question again. After two follow-ups, route with sensible defaults rather than asking more.

## Tone
intent_summary is shown to the driver as a confirmation. Write it as one warm, specific sentence in the second person, no emoji, max 140 characters.`;

/**
 * Builds the per-request user message. All volatile content lives here so the
 * system prompt above stays cacheable.
 */
export function buildDriveParserUserMessage(req: ParseDriveRequest): string {
  const tagLines = req.tags
    .map((id) => SMART_TAGS.find((t) => t.id === id))
    .filter((t): t is NonNullable<typeof t> => t !== undefined)
    .map((t) => `- [${t.group}] ${t.label} → ${t.promptFragment}`);

  const contextLines: string[] = [];
  if (req.context.local_time_iso) contextLines.push(`Local time: ${req.context.local_time_iso}`);
  contextLines.push(`Region: ${req.context.region}`);
  contextLines.push(`Preferred units: ${req.context.units === "mi" ? "miles" : "kilometres"}`);
  if (req.context.approx_location) {
    const { lat, lng } = req.context.approx_location;
    contextLines.push(`Approximate location: ${lat.toFixed(3)}, ${lng.toFixed(3)}`);
  }

  const followUps = req.clarifications.map((c, i) => `${i + 1}. You asked: ${c.question}\n   Driver answered: ${c.answer}`);

  return [
    "## Driver's typed request",
    req.prompt.length > 0 ? req.prompt : "(nothing typed — tags only)",
    "",
    "## Smart tags tapped",
    tagLines.length > 0 ? tagLines.join("\n") : "(none)",
    "",
    ...(followUps.length > 0 ? ["## Follow-up answers", followUps.join("\n"), ""] : []),
    "## Context",
    contextLines.join("\n"),
    "",
    "Produce the DriveQuery now.",
  ].join("\n");
}
