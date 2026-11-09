/**
 * The signed-in driver as the app knows them (Phase 3): Supabase's session
 * plus the `users` profile from `/api/me`, published through one small store
 * so every screen reads the same answer (`useCurrentUser`, mirroring the web
 * app's lib/auth/currentUser.ts).
 *
 * Sign-in itself:
 *   - Google / Apple: Supabase's OAuth URL opened in the system auth sheet
 *     (expo-web-browser); the provider sends the sheet to `routes://auth/callback`
 *     with a PKCE code, exchanged here for a session.
 *   - Email: a magic link (`emailRedirectTo` = the same deep link) that opens
 *     the app, or the 6-digit code when the email template includes one.
 * `routes://auth/callback` must be in the Supabase project's redirect
 * allow-list (Authentication → URL Configuration).
 */
import type { Session } from "@supabase/supabase-js";
import * as Linking from "expo-linking";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useSyncExternalStore } from "react";

import type { MeResponse, UserProfile } from "@routes/shared";

import { getSupabase, type OAuthProvider } from "../supabase";
import { API_URL } from "../config";

export type CurrentUserState =
  | { status: "loading"; user: null; configured: boolean }
  | { status: "anonymous"; user: null; configured: boolean }
  | { status: "signed_in"; user: UserProfile; configured: true };

const INITIAL: CurrentUserState = { status: "loading", user: null, configured: true };

let state: CurrentUserState = INITIAL;
let inflight: Promise<void> | null = null;
let listening = false;
const listeners = new Set<() => void>();

function set(next: CurrentUserState): void {
  state = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** The deep link Supabase sends the browser (or the email link) back to. */
export function authCallbackUrl(): string {
  return Linking.createURL("auth/callback");
}

/** The current access token, refreshed by the client when needed; null when anonymous. */
export async function getAccessToken(): Promise<string | null> {
  const supabase = getSupabase();
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}

/** Fetch `/api/me` (once at a time) with the current token and publish the result. */
export function loadCurrentUser(): Promise<void> {
  if (inflight) return inflight;
  inflight = (async () => {
    const supabase = getSupabase();
    if (!supabase) {
      set({ status: "anonymous", user: null, configured: false });
      return;
    }
    const token = await getAccessToken();
    if (!token) {
      set({ status: "anonymous", user: null, configured: true });
      return;
    }
    try {
      const response = await fetch(`${API_URL}/api/me`, { headers: { Accept: "application/json", Authorization: `Bearer ${token}` } });
      const payload = (await response.json()) as MeResponse;
      if (payload.ok && payload.user) set({ status: "signed_in", user: payload.user, configured: true });
      else set({ status: "anonymous", user: null, configured: true });
    } catch {
      // The API is unreachable: keep whatever we knew, but never pretend to be signed in.
      if (state.status === "loading") set({ status: "anonymous", user: null, configured: true });
    }
  })().finally(() => {
    inflight = null;
  });
  return inflight;
}

/** Apply a profile change locally (after PATCH /api/me) without a refetch. */
export function setCurrentUser(user: UserProfile): void {
  set({ status: "signed_in", user, configured: true });
}

export async function signOut(): Promise<void> {
  const supabase = getSupabase();
  try {
    await supabase?.auth.signOut();
  } finally {
    set({ status: "anonymous", user: null, configured: supabase !== null });
  }
}

export type SignInResult = { ok: true } | { ok: false; message: string };

/** Google or Apple through the system auth sheet. Resolves once the session is set (or the sheet was dismissed). */
export async function signInWithProvider(provider: OAuthProvider): Promise<SignInResult> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, message: "Sign-in isn't configured in this build." };
  const redirectTo = authCallbackUrl();
  const { data, error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo, skipBrowserRedirect: true } });
  if (error || !data.url) return { ok: false, message: friendly(error?.message ?? "Couldn't start the sign-in.") };
  const result = await WebBrowser.openAuthSessionAsync(data.url, redirectTo);
  if (result.type !== "success") return { ok: false, message: result.type === "cancel" || result.type === "dismiss" ? "Sign-in was cancelled." : "The sign-in sheet closed before finishing." };
  return completeSignIn(result.url);
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Send the magic link. The email opens `routes://auth/callback`, which calls `completeSignIn`. */
export async function sendMagicLink(email: string): Promise<SignInResult> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, message: "Sign-in isn't configured in this build." };
  const address = email.trim();
  if (!EMAIL_PATTERN.test(address)) return { ok: false, message: "That doesn't look like an email address." };
  const { error } = await supabase.auth.signInWithOtp({ email: address, options: { emailRedirectTo: authCallbackUrl(), shouldCreateUser: true } });
  return error ? { ok: false, message: friendly(error.message) } : { ok: true };
}

/** The 6-digit code, for projects whose email template includes {{ .Token }}. */
export async function verifyEmailCode(email: string, code: string): Promise<SignInResult> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, message: "Sign-in isn't configured in this build." };
  const token = code.replace(/\D/g, "");
  if (token.length < 6) return { ok: false, message: "Enter the 6-digit code from the email." };
  const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token, type: "email" });
  if (error) return { ok: false, message: friendly(error.message) };
  await loadCurrentUser();
  return { ok: true };
}

/**
 * Turn the URL the provider or the email sent us back to into a session:
 * `?code=` (PKCE), `#access_token=…&refresh_token=…` (implicit) or
 * `?error_description=`. Safe to call with any URL; unrelated ones are ignored.
 */
export async function completeSignIn(url: string): Promise<SignInResult> {
  const supabase = getSupabase();
  if (!supabase) return { ok: false, message: "Sign-in isn't configured in this build." };
  const params = authParams(url);
  const described = params.error_description ?? params.error;
  if (described) return { ok: false, message: friendly(described) };
  if (params.code) {
    const { error } = await supabase.auth.exchangeCodeForSession(params.code);
    if (error) return { ok: false, message: friendly(error.message) };
  } else if (params.access_token && params.refresh_token) {
    const { error } = await supabase.auth.setSession({ access_token: params.access_token, refresh_token: params.refresh_token });
    if (error) return { ok: false, message: friendly(error.message) };
  } else if (params.token_hash && params.type) {
    const { error } = await supabase.auth.verifyOtp({ token_hash: params.token_hash, type: params.type as "magiclink" });
    if (error) return { ok: false, message: friendly(error.message) };
  } else {
    return { ok: false, message: "The sign-in link is missing its code. Request a new one." };
  }
  await loadCurrentUser();
  return { ok: true };
}

/** Query and fragment parameters of an auth redirect, merged (the fragment wins). */
export function authParams(url: string): Record<string, string> {
  const out: Record<string, string> = {};
  const read = (part: string | undefined) => {
    if (!part) return;
    for (const pair of part.split("&")) {
      const [k, v = ""] = pair.split("=");
      if (k) out[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, " "));
    }
  };
  const hashAt = url.indexOf("#");
  const beforeHash = hashAt >= 0 ? url.slice(0, hashAt) : url;
  const queryAt = beforeHash.indexOf("?");
  read(queryAt >= 0 ? beforeHash.slice(queryAt + 1) : undefined);
  read(hashAt >= 0 ? url.slice(hashAt + 1) : undefined);
  return out;
}

/** Supabase's error strings, in plain words (same table as the web sign-in card). */
export function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("provider is not enabled") || m.includes("unsupported provider")) return "That sign-in provider isn't switched on for this app yet. Use email for now.";
  if (m.includes("rate limit") || m.includes("too many")) return "Too many sign-in emails just now. Wait a few minutes and try again.";
  if (m.includes("expired") || m.includes("invalid") || m.includes("otp")) return "That link or code has expired or was already used. Request a new one.";
  if (m.includes("signups not allowed")) return "New accounts are closed at the moment.";
  return message;
}

/** Subscribe once to the client's auth events so a sign-out or refresh failure reaches every screen. */
function ensureListening(): void {
  if (listening) return;
  const supabase = getSupabase();
  if (!supabase) return;
  listening = true;
  supabase.auth.onAuthStateChange((event: string, session: Session | null) => {
    if (event === "SIGNED_OUT" || (event === "TOKEN_REFRESHED" && !session)) {
      set({ status: "anonymous", user: null, configured: true });
    }
  });
}

export function useCurrentUser(): CurrentUserState & { refresh: () => Promise<void> } {
  const snapshot = useSyncExternalStore(subscribe, () => state, () => INITIAL);
  useEffect(() => {
    ensureListening();
    if (state.status === "loading") void loadCurrentUser();
  }, []);
  const refresh = useCallback(() => loadCurrentUser(), []);
  return { ...snapshot, refresh };
}
