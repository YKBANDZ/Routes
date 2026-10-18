/**
 * The signed-in user as the browser knows it (E2): one `/api/me` fetch shared
 * by every component that asks (header, planner, My drives), exposed through
 * `useSyncExternalStore` so nothing sets state synchronously in an effect.
 */
import { useCallback, useEffect, useSyncExternalStore } from "react";

import type { MeResponse, UserProfile } from "@routes/shared";

import { getSupabaseBrowser } from "@/lib/supabase/browser";

export type CurrentUserState =
  | { status: "loading"; user: null; configured: boolean }
  | { status: "anonymous"; user: null; configured: boolean }
  | { status: "signed_in"; user: UserProfile; configured: true };

const INITIAL: CurrentUserState = { status: "loading", user: null, configured: true };

let state: CurrentUserState = INITIAL;
let inflight: Promise<void> | null = null;
const listeners = new Set<() => void>();

function set(next: CurrentUserState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Fetch `/api/me` (once at a time) and publish the result. */
export function loadCurrentUser(): Promise<void> {
  if (inflight) return inflight;
  inflight = fetch("/api/me", { cache: "no-store" })
    .then((response) => response.json() as Promise<MeResponse & { auth_configured?: boolean }>)
    .then((payload) => {
      if (payload.ok && payload.user) set({ status: "signed_in", user: payload.user, configured: true });
      else set({ status: "anonymous", user: null, configured: payload.ok ? payload.auth_configured !== false : false });
    })
    .catch(() => set({ status: "anonymous", user: null, configured: false }))
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Apply a profile change locally (after PATCH /api/me) without a refetch. */
export function setCurrentUser(user: UserProfile): void {
  set({ status: "signed_in", user, configured: true });
}

export async function signOut(): Promise<void> {
  const supabase = getSupabaseBrowser();
  try {
    await supabase?.auth.signOut();
  } finally {
    set({ status: "anonymous", user: null, configured: supabase !== null });
  }
}

export function useCurrentUser(): CurrentUserState & { refresh: () => Promise<void> } {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => INITIAL);
  useEffect(() => {
    if (state.status === "loading") void loadCurrentUser();
    const supabase = getSupabaseBrowser();
    if (!supabase) return;
    // Sign-out in another tab, or a session that could not be refreshed.
    const { data } = supabase.auth.onAuthStateChange((event) => {
      if (event === "SIGNED_OUT") void loadCurrentUser();
    });
    return () => data.subscription.unsubscribe();
  }, []);
  const refresh = useCallback(() => loadCurrentUser(), []);
  return { ...snapshot, refresh };
}
