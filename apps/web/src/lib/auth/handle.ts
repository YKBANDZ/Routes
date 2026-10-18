/**
 * Profile defaults for a first sign-in (E2), kept pure for unit tests.
 *
 * Supabase gives us an email and, for Google / Apple, a name and avatar. The
 * `users` row needs a unique handle and a display name; the user can change
 * both later. Handles are lowercase `[a-z0-9_]`, 3–24 characters.
 */

export const HANDLE_MIN = 3;
export const HANDLE_MAX = 24;
export const HANDLE_PATTERN = /^[a-z0-9_]{3,24}$/;

/** What Supabase's JWT / user object carries that the profile uses. */
export interface IdentityHints {
  email: string | null;
  name: string | null;
  avatar_url: string | null;
}

/** "Jo.Bloggs+routes@example.com" → "jo_bloggs"; falls back to "driver". */
export function handleFrom(hints: Pick<IdentityHints, "email" | "name">): string {
  const local = hints.email?.split("@")[0]?.split("+")[0] ?? "";
  const source = local.trim() || hints.name?.trim() || "driver";
  const cleaned = source
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9_]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, HANDLE_MAX);
  const padded = cleaned.length >= HANDLE_MIN ? cleaned : `${cleaned}${"driver".slice(0, HANDLE_MIN - cleaned.length)}`;
  return padded.replace(/^_|_$/g, "") || "driver";
}

/** A variant to try when `base` is taken: "jo_bloggs_2", then "jo_bloggs_3", …; later attempts add random digits. */
export function handleVariant(base: string, attempt: number): string {
  if (attempt <= 0) return base;
  const suffix = attempt <= 3 ? `_${attempt + 1}` : `_${Math.floor(1000 + Math.random() * 9000)}`;
  return `${base.slice(0, HANDLE_MAX - suffix.length)}${suffix}`;
}

/** The name shown on routes and reviews. Google / Apple names first, then the email's local part. */
export function displayNameFrom(hints: Pick<IdentityHints, "email" | "name">): string {
  const name = hints.name?.trim();
  if (name) return name.slice(0, 60);
  const local = hints.email?.split("@")[0]?.split("+")[0]?.trim();
  return (local || "Driver").slice(0, 60);
}

/** Pick the identity fields out of Supabase's `user_metadata` (shape varies by provider). */
export function identityHints(email: string | null | undefined, metadata: Record<string, unknown> | null | undefined): IdentityHints {
  const meta = metadata ?? {};
  const str = (key: string): string | null => (typeof meta[key] === "string" && (meta[key] as string).trim() ? (meta[key] as string).trim() : null);
  return {
    email: email?.trim() || null,
    name: str("full_name") ?? str("name") ?? str("preferred_username") ?? null,
    avatar_url: str("avatar_url") ?? str("picture") ?? null,
  };
}
