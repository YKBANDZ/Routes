/**
 * Where to send the browser after sign-in (E2). Only a path on this site is
 * ever used, so a crafted `next` cannot turn the callback into an open redirect.
 */
export function safeNext(next: string | null | undefined, fallback = "/"): string {
  if (!next) return fallback;
  if (!next.startsWith("/") || next.startsWith("//") || next.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\s]/.test(next)) return fallback;
  return next;
}
