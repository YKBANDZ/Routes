/**
 * Smart tags: tappable, mix-and-match criteria shown under the planner input.
 *
 * Each tag carries a `promptFragment`, the plain-English phrase the AI parser
 * sees when the tag is selected. Keeping that phrasing here (rather than
 * special-casing tag IDs in the prompt) means adding a tag is a one-line
 * change and the LLM treats tags and typed text uniformly.
 *
 * This module is imported by web client components, the server-side prompt
 * builder and the mobile app, so it must stay free of React / browser / Node
 * imports.
 */

export type SmartTagGroup = "duration" | "road" | "vibe";

/** Names of Lucide icons; resolved to components in SmartTagBar. */
export type SmartTagIcon =
  | "clock"
  | "timer"
  | "hourglass"
  | "route"
  | "waves"
  | "trees"
  | "gauge"
  | "mountain"
  | "sunrise"
  | "zap"
  | "leaf"
  | "camera"
  | "moon"
  | "compass";

export interface SmartTag {
  /** Stable ID sent to the API. Never rename once shipped. */
  id: string;
  group: SmartTagGroup;
  /** Short chip label. */
  label: string;
  icon: SmartTagIcon;
  /** How the tag is phrased to the AI parser. */
  promptFragment: string;
}

export const SMART_TAG_GROUPS: ReadonlyArray<{ id: SmartTagGroup; title: string; hint: string }> = [
  { id: "duration", title: "How long", hint: "Pick one" },
  { id: "road", title: "Road type", hint: "Mix and match" },
  { id: "vibe", title: "Vibe", hint: "Mix and match" },
];

export const SMART_TAGS: ReadonlyArray<SmartTag> = [
  // Duration / distance -------------------------------------------------------
  { id: "dur-30", group: "duration", label: "30 mins", icon: "timer", promptFragment: "about 30 minutes of driving" },
  { id: "dur-60", group: "duration", label: "1 hour", icon: "clock", promptFragment: "about one hour of driving" },
  { id: "dur-120", group: "duration", label: "2 hours", icon: "clock", promptFragment: "about two hours of driving" },
  { id: "dur-quick-loop", group: "duration", label: "Quick loop", icon: "route", promptFragment: "a quick loop, roughly 20-40 minutes, back to where I started" },
  { id: "dur-long-haul", group: "duration", label: "Long haul", icon: "hourglass", promptFragment: "a long haul of five hours or more" },

  // Road archetype ------------------------------------------------------------
  { id: "road-country", group: "road", label: "Country lanes", icon: "route", promptFragment: "winding country lanes" },
  { id: "road-coastal", group: "road", label: "Coastal", icon: "waves", promptFragment: "scenic coastal roads with sea views" },
  { id: "road-motorway", group: "road", label: "Motorway blast", icon: "gauge", promptFragment: "high-speed motorway driving" },
  { id: "road-forest", group: "road", label: "Forest canopy", icon: "trees", promptFragment: "forest roads under a tree canopy" },
  { id: "road-mountain", group: "road", label: "Mountain pass", icon: "mountain", promptFragment: "mountain pass roads with elevation and switchbacks" },

  // Vibe / intent -------------------------------------------------------------
  { id: "vibe-sunrise", group: "vibe", label: "Sunrise cruise", icon: "sunrise", promptFragment: "a relaxed sunrise cruise, early morning" },
  { id: "vibe-twisties", group: "vibe", label: "Aggressive twisties", icon: "zap", promptFragment: "aggressive twisty roads with lots of corners, driven spiritedly" },
  { id: "vibe-peaceful", group: "vibe", label: "Peaceful", icon: "leaf", promptFragment: "peaceful, low-traffic roads; avoid busy areas" },
  { id: "vibe-sightseeing", group: "vibe", label: "Sight-seeing", icon: "camera", promptFragment: "sight-seeing with scenic viewpoints and photo stops" },
  { id: "vibe-night", group: "vibe", label: "Night drive", icon: "moon", promptFragment: "a night drive after dark" },
  { id: "vibe-explore", group: "vibe", label: "Surprise me", icon: "compass", promptFragment: "surprise me with somewhere I probably haven't driven" },
];

/** Groups whose tags are mutually exclusive (selecting one deselects the rest). */
export const SINGLE_SELECT_GROUPS: ReadonlySet<SmartTagGroup> = new Set<SmartTagGroup>(["duration"]);

export function getSmartTag(id: string): SmartTag | undefined {
  return SMART_TAGS.find((t) => t.id === id);
}
