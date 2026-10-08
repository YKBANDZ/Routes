/**
 * Tiny class-name joiner. Avoids pulling in clsx for a handful of call sites.
 * Falsy values are dropped so conditional classes read naturally:
 *   cn("chip", selected && "chip--on")
 */
export function cn(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}
