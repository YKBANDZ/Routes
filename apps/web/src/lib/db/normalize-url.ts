/**
 * Makes a Postgres connection string safe to parse.
 *
 * Supabase (and people) often paste passwords containing `%`, `#`, `@`, `/`
 * or `?` straight into the URL. `new URL()` and postgres.js then throw
 * "URI malformed" or misparse the host. This percent-encodes the password
 * segment when it isn't already valid, and leaves correct URLs untouched.
 *
 * Kept dependency-free so the db-apply script can mirror it.
 */
export function normalizeDatabaseUrl(raw: string): string {
  const match = raw.match(/^(postgres(?:ql)?:\/\/)([^@/]*?)(?::(.*))?@([^@]+)$/);
  if (!match) return raw;
  const [, scheme, user, password = "", rest] = match;

  let safePassword: string;
  try {
    // Valid percent-encoding round-trips; a raw password gets encoded once.
    safePassword = encodeURIComponent(decodeURIComponent(password));
  } catch {
    // decode threw ("URI malformed"): the password holds a bare `%`.
    safePassword = encodeURIComponent(password);
  }

  return `${scheme}${user}${password ? `:${safePassword}` : ""}@${rest}`;
}
