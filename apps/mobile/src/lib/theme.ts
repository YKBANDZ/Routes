/**
 * Dark-first theme shared by every screen. Mirrors the web palette
 * (zinc neutrals, amber accent) so the two apps feel like one product.
 */
export const colors = {
  background: "#0b0d10",
  surface: "#18181b",
  surfaceRaised: "#27272a",
  border: "#3f3f46",
  text: "#f4f4f5",
  textMuted: "#a1a1aa",
  textFaint: "#71717a",
  accent: "#fbbf24",
  accentText: "#0b0d10",
  danger: "#fb7185",
  info: "#7dd3fc",
  success: "#34d399",
} as const;

export const spacing = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 } as const;

export const radius = { sm: 8, md: 12, lg: 16, pill: 999 } as const;
