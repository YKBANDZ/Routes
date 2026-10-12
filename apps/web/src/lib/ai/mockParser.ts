/**
 * Deterministic, offline stand-in for Claude.
 *
 * Enabled with `ROUTES_AI_MOCK=true`. It does crude keyword matching so the
 * planner UI, API envelope and downstream code paths can be exercised without
 * an API key. It is intentionally simple and is NOT a fallback in production.
 */
import {
  SMART_TAGS,
  milesToKm,
  type Avoidance,
  type DriveQuery,
  type DriveVibe,
  type ParseDriveRequest,
  type RoadArchetype,
} from "@routes/shared";

/** Unique, order-preserving. */
function uniq<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

/** "a couple of hours" → "2 hours", "three hours" → "3 hours", so one numeric regex covers both. */
const WORD_NUMBERS: ReadonlyArray<[RegExp, string]> = [
  [/\b(a couple of|couple of|two)\b/g, "2"],
  [/\bthree\b/g, "3"],
  [/\bfour\b/g, "4"],
  [/\bfive\b/g, "5"],
  [/\bsix\b/g, "6"],
  [/\b(an|one)\s+(?=hour|hr)/g, "1 "],
];

function normaliseNumbers(text: string): string {
  return WORD_NUMBERS.reduce((acc, [pattern, replacement]) => acc.replace(pattern, replacement), text);
}

/** Pull the first number before "min"/"hour" style words. */
function extractMinutes(raw: string): number | null {
  const text = normaliseNumbers(raw);
  if (/\bhalf an hour\b/.test(text)) return 30;
  // Accept "1 hour", "1-hour", "1.5hrs", "90 mins", "90-minute".
  const hours = text.match(/(\d+(?:\.\d+)?)[\s-]*(?:h|hr|hrs|hour|hours)\b/);
  if (hours) return Math.round(parseFloat(hours[1]) * 60);
  const mins = text.match(/(\d+)[\s-]*(?:m|min|mins|minute|minutes)\b/);
  if (mins) return parseInt(mins[1], 10);
  if (/\bquick\b/.test(text)) return 30;
  if (/\bhalf a day\b/.test(text)) return 240;
  if (/\b(all day|long haul)\b/.test(text)) return 360;
  return null;
}

/** "50 miles" → 80.5 km; "80 km" → 80. UK default: a bare "miles" word wins. */
function extractKm(raw: string): number | null {
  const text = normaliseNumbers(raw);
  const miles = text.match(/(\d+(?:\.\d+)?)[\s-]*(?:mi|mile|miles)\b/);
  if (miles) return Math.round(milesToKm(parseFloat(miles[1])) * 10) / 10;
  const km = text.match(/(\d+(?:\.\d+)?)[\s-]*(?:km|kms|kilometre|kilometres|kilometer|kilometers)\b/);
  if (km) return parseFloat(km[1]);
  return null;
}

export function mockParseDriveRequest(req: ParseDriveRequest): DriveQuery {
  // Fold tag fragments and follow-up answers into the text so one keyword pass covers all inputs.
  const tagText = req.tags
    .map((id) => SMART_TAGS.find((t) => t.id === id)?.promptFragment ?? "")
    .join(". ");
  const answerText = req.clarifications.map((c) => c.answer).join(". ");
  const text = `${req.prompt}. ${tagText}. ${answerText}`.toLowerCase();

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
  const targetKm = extractKm(text);
  const isLoop =
    /\b(loop|round trip|back home|circuit)\b/.test(text) ||
    ((targetMinutes !== null || targetKm !== null) && !/\bto\s+[a-z]/.test(text));
  const timeOfDay: DriveQuery["time_of_day"] = /\b(sunrise|dawn)/.test(text)
    ? "sunrise"
    : /\b(night|tonight|dark)/.test(text)
      ? "night"
      : /\b(golden hour|sunset|dusk)/.test(text)
        ? "golden_hour"
        : "any";

  const sceneryPriority = /\b(scenic|view|coast|sightsee)/.test(text) ? 0.85 : /\b(hard|aggressive|attack)/.test(text) ? 0.25 : 0.5;
  // Once the driver has answered a follow-up we route with defaults rather than ask again.
  const sparse = targetMinutes === null && targetKm === null && archetypes.length === 0 && vibes.length === 0 && req.clarifications.length === 0;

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
    distance: {
      target_km: targetKm,
      min_km: targetKm !== null ? Math.max(1, Math.round(targetKm * 0.8)) : null,
      max_km: targetKm !== null ? Math.round(targetKm * 1.25) : null,
    },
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
