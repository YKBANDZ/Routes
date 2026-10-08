/**
 * Deterministic, offline stand-in for Claude.
 *
 * Enabled with `ROUTES_AI_MOCK=true`. It does crude keyword matching so the
 * planner UI, API envelope and downstream code paths can be exercised without
 * an API key. It is intentionally simple and is NOT a fallback in production.
 */
import { SMART_TAGS } from "@/components/planner/smartTags";
import {
  type Avoidance,
  type DriveQuery,
  type DriveVibe,
  type ParseDriveRequest,
  type RoadArchetype,
} from "./schemas";

/** Unique, order-preserving. */
function uniq<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

/** Pull the first number before "min"/"hour" style words. */
function extractMinutes(text: string): number | null {
  // Accept "1 hour", "1-hour", "1.5hrs", "90 mins", "90-minute".
  const hours = text.match(/(\d+(?:\.\d+)?)[\s-]*(?:h|hr|hrs|hour|hours)\b/);
  if (hours) return Math.round(parseFloat(hours[1]) * 60);
  const mins = text.match(/(\d+)[\s-]*(?:m|min|mins|minute|minutes)\b/);
  if (mins) return parseInt(mins[1], 10);
  if (/\ban hour\b/.test(text)) return 60;
  if (/\bhalf an hour\b/.test(text)) return 30;
  if (/\bquick\b/.test(text)) return 30;
  if (/\bhalf a day\b/.test(text)) return 240;
  if (/\b(all day|long haul)\b/.test(text)) return 360;
  return null;
}

export function mockParseDriveRequest(req: ParseDriveRequest): DriveQuery {
  // Fold tag fragments into the text so one keyword pass covers both inputs.
  const tagText = req.tags
    .map((id) => SMART_TAGS.find((t) => t.id === id)?.promptFragment ?? "")
    .join(". ");
  const text = `${req.prompt}. ${tagText}`.toLowerCase();

  const archetypes: RoadArchetype[] = [];
  if (/\b(coast|coastal|sea|seaside|cliff)/.test(text)) archetypes.push("scenic_coastal");
  if (/\b(country|lane|lanes|rural|twist|corner|winding)/.test(text)) archetypes.push("winding_country_lanes");
  if (/\b(forest|wood|canopy|trees)/.test(text)) archetypes.push("forest_canopy");
  if (/\b(mountain|pass|alpine|hill)/.test(text)) archetypes.push("mountain_pass");
  const avoidsMotorways = /\b(no|avoid|avoiding|without|skip|skipping)\s+(the\s+)?(motorway|motorways|highway|highways|dual carriageway)/.test(text);
  if (/\b(motorway|highway|fast|high[- ]speed)/.test(text) && !avoidsMotorways) {
    archetypes.push("high_speed_motorway");
  }
  if (/\b(b[- ]road)/.test(text)) archetypes.push("b_road_mix");

  const avoid: Avoidance[] = [];
  if (avoidsMotorways) avoid.push("motorways");
  if (/\btoll/.test(text)) avoid.push("toll_roads");
  if (/\b(peaceful|quiet|empty|low traffic|no traffic)/.test(text)) avoid.push("heavy_traffic");
  if (/\b(city|town centre|urban)/.test(text) && /\b(avoid|no)\b/.test(text)) avoid.push("city_centres");

  const vibes: DriveVibe[] = [];
  if (/\b(sunrise|dawn|early)/.test(text)) vibes.push("sunrise_cruise");
  if (/\b(aggressive|hard|spirited|attack|twist|hairpin)/.test(text)) vibes.push("aggressive_twisties");
  if (/\b(peaceful|quiet|calm|chill|relax)/.test(text)) vibes.push("peaceful_low_traffic");
  if (/\b(sight|view|scenic|see|landmark)/.test(text)) vibes.push("sightseeing");
  if (/\b(night|dark|tonight|evening)/.test(text)) vibes.push("night_drive");
  if (/\b(photo|picture|camera)/.test(text)) vibes.push("photo_stops");

  const curviness: DriveQuery["curviness"] = /\b(twist|corner|winding|hairpin|technical)/.test(text)
    ? "high"
    : /\b(cruise|relax|straight|chill)/.test(text)
      ? "low"
      : "any";

  const targetMinutes = extractMinutes(text);
  const isLoop = /\b(loop|round trip|back home|circuit)\b/.test(text) || (targetMinutes !== null && !/\bto\s+[a-z]/.test(text));
  const timeOfDay: DriveQuery["time_of_day"] = /\b(sunrise|dawn)/.test(text)
    ? "sunrise"
    : /\b(night|tonight|dark)/.test(text)
      ? "night"
      : /\b(golden hour|sunset|dusk)/.test(text)
        ? "golden_hour"
        : "any";

  const sceneryPriority = /\b(scenic|view|coast|sightsee)/.test(text) ? 0.85 : /\b(hard|aggressive|attack)/.test(text) ? 0.25 : 0.5;
  const sparse = targetMinutes === null && archetypes.length === 0 && vibes.length === 0;

  const summaryBits: string[] = [];
  summaryBits.push(targetMinutes ? `A ${targetMinutes >= 60 ? `${Math.round(targetMinutes / 60)}-hour` : `${targetMinutes}-minute`}` : "A");
  summaryBits.push(archetypes[0]?.replace(/_/g, " ") ?? "drive");
  summaryBits.push(isLoop ? "loop" : "");
  if (avoid.includes("motorways")) summaryBits.push("with no motorways");
  if (curviness === "high") summaryBits.push("and plenty of corners");

  return {
    intent_summary: `${summaryBits.filter(Boolean).join(" ")}.`.replace(/\s+/g, " ").slice(0, 140),
    route_shape: isLoop ? "loop" : "any",
    duration: {
      target_minutes: targetMinutes,
      min_minutes: targetMinutes ? Math.max(5, Math.round(targetMinutes * 0.8)) : null,
      max_minutes: targetMinutes ? Math.round(targetMinutes * 1.25) : null,
    },
    distance: { target_km: null, min_km: null, max_km: null },
    start: { kind: "current_location", place_query: null },
    end: { kind: isLoop ? "same_as_start" : "anywhere", place_query: null },
    road_archetypes: uniq(archetypes).map((type, i) => ({ type, weight: i === 0 ? 1 : 0.6 })),
    avoid: uniq(avoid),
    vibes: uniq(vibes),
    curviness,
    scenery_priority: sceneryPriority,
    traffic_tolerance: avoid.includes("heavy_traffic") ? "low" : "any",
    time_of_day: timeOfDay,
    must_include: [],
    confidence: sparse ? 0.4 : 0.8,
    clarifying_question: sparse ? "How long do you have for the drive, roughly?" : null,
  };
}
