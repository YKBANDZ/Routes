/**
 * Who is calling an API route (E2): the verified Supabase identity resolved
 * to its `users` row. Anonymous callers get null; nothing here throws.
 */
import "server-only";

import type { UserProfile } from "@routes/shared";

import { ensureUser } from "@/lib/db/users";
import { getAuthUser } from "@/lib/supabase/server";

/** The profile for a signed-in request, or null when anonymous (or when the database is down). */
export async function currentUser(request: Request): Promise<UserProfile | null> {
  const auth = await getAuthUser(request);
  if (!auth) return null;
  return ensureUser(auth);
}
