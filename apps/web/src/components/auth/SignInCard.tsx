"use client";

/**
 * Sign in (E2): Google, Apple, or an email magic link. All three go through
 * Supabase Auth and land on /auth/callback, which sets the session cookie
 * and sends the browser on to `next`.
 *
 * The email flow also accepts a 6-digit code, for projects whose email
 * template includes {{ .Token }}; with the default template the link alone
 * signs the user in.
 */
import { CircleAlert, LoaderCircle, Mail } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useState, type FormEvent } from "react";

import { loadCurrentUser } from "@/lib/auth/currentUser";
import { safeNext } from "@/lib/auth/redirect";
import { enabledOAuthProviders, getSupabaseBrowser, type OAuthProvider } from "@/lib/supabase/browser";
import { cn } from "@/lib/utils/cn";

type Provider = OAuthProvider;

type Status = { kind: "idle" } | { kind: "busy"; what: Provider | "email" | "code" } | { kind: "sent" } | { kind: "error"; message: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function SignInCard() {
  const router = useRouter();
  const params = useSearchParams();
  const next = safeNext(params.get("next"));
  const initialError = params.get("error");
  const [status, setStatus] = useState<Status>(initialError ? { kind: "error", message: initialError } : { kind: "idle" });
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  // Providers the project has switched on; null until known (or unknowable), when both are offered.
  const [providers, setProviders] = useState<Provider[] | null>(null);
  const supabase = getSupabaseBrowser();

  useEffect(() => {
    let cancelled = false;
    void enabledOAuthProviders().then((list) => {
      if (!cancelled && list) setProviders(list);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const callbackUrl = useCallback(() => `${window.location.origin}/auth/callback?next=${encodeURIComponent(next)}`, [next]);

  const withProvider = useCallback(
    async (provider: Provider) => {
      if (!supabase) return;
      setStatus({ kind: "busy", what: provider });
      const { error } = await supabase.auth.signInWithOAuth({ provider, options: { redirectTo: callbackUrl() } });
      if (error) setStatus({ kind: "error", message: friendly(error.message) });
      // On success the browser is navigating to the provider.
    },
    [supabase, callbackUrl],
  );

  const sendLink = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!supabase) return;
      const address = email.trim();
      if (!EMAIL_PATTERN.test(address)) {
        setStatus({ kind: "error", message: "That doesn't look like an email address." });
        return;
      }
      setStatus({ kind: "busy", what: "email" });
      const { error } = await supabase.auth.signInWithOtp({ email: address, options: { emailRedirectTo: callbackUrl(), shouldCreateUser: true } });
      setStatus(error ? { kind: "error", message: friendly(error.message) } : { kind: "sent" });
    },
    [supabase, email, callbackUrl],
  );

  const verifyCode = useCallback(
    async (event: FormEvent) => {
      event.preventDefault();
      if (!supabase) return;
      const token = code.replace(/\D/g, "");
      if (token.length < 6) return;
      setStatus({ kind: "busy", what: "code" });
      const { error } = await supabase.auth.verifyOtp({ email: email.trim(), token, type: "email" });
      if (error) {
        setStatus({ kind: "error", message: friendly(error.message) });
        return;
      }
      await loadCurrentUser();
      router.push(next);
    },
    [supabase, code, email, router, next],
  );

  if (!supabase) {
    return (
      <Card>
        <p className="text-sm text-zinc-300">Sign-in isn&apos;t configured on this server yet.</p>
        <p className="text-xs text-zinc-500">Set NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY and restart.</p>
      </Card>
    );
  }

  const busy = status.kind === "busy";

  return (
    <Card>
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-semibold tracking-tight text-zinc-50">Sign in</h1>
        <p className="text-sm text-zinc-400">Keep your drives, share them, and publish the good ones.</p>
      </div>

      {(providers === null || providers.length > 0) && (
        <>
          <div className="flex flex-col gap-2">
            {(providers ?? ["google", "apple"]).map((provider) => (
              <ProviderButton
                key={provider}
                provider={provider}
                label={provider === "google" ? "Continue with Google" : "Continue with Apple"}
                busy={busy && status.what === provider}
                disabled={busy}
                onClick={withProvider}
              />
            ))}
          </div>
          <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-zinc-600">
            <span className="h-px flex-1 bg-zinc-800" />
            or email
            <span className="h-px flex-1 bg-zinc-800" />
          </div>
        </>
      )}

      {status.kind === "sent" || (status.kind === "busy" && status.what === "code") ? (
        <form onSubmit={verifyCode} className="flex flex-col gap-3">
          <div role="status" className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-sm text-emerald-100">
            Check your email. Open the link we sent to <span className="font-medium">{email.trim()}</span> on this device to sign in.
          </div>
          <label className="flex flex-col gap-1 text-xs text-zinc-500">
            If the email shows a code instead, enter it here
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]*"
              maxLength={8}
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="123456"
              className="h-11 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 text-base tracking-[0.3em] text-zinc-50 placeholder:tracking-normal placeholder:text-zinc-600 focus:border-amber-400/70 focus:outline-none"
            />
          </label>
          <button
            type="submit"
            disabled={busy || code.replace(/\D/g, "").length < 6}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-semibold text-zinc-950 hover:bg-amber-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
          >
            {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : null}
            Use code
          </button>
          <button type="button" onClick={() => setStatus({ kind: "idle" })} className="text-xs text-zinc-500 hover:text-zinc-300">
            Use a different email
          </button>
        </form>
      ) : (
        <form onSubmit={sendLink} className="flex flex-col gap-3">
          <label htmlFor="sign-in-email" className="sr-only">
            Email address
          </label>
          <input
            id="sign-in-email"
            type="email"
            autoComplete="email"
            inputMode="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@example.com"
            disabled={busy}
            className="h-11 rounded-xl border border-zinc-800 bg-zinc-900/70 px-3 text-base text-zinc-50 placeholder:text-zinc-600 focus:border-amber-400/70 focus:outline-none disabled:opacity-70"
          />
          <button
            type="submit"
            disabled={busy || !email.trim()}
            className="flex h-11 items-center justify-center gap-2 rounded-xl bg-amber-400 text-sm font-semibold text-zinc-950 hover:bg-amber-300 disabled:cursor-not-allowed disabled:bg-zinc-800 disabled:text-zinc-500"
          >
            {busy && status.what === "email" ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : <Mail className="size-4" aria-hidden="true" />}
            Email me a sign-in link
          </button>
        </form>
      )}

      {status.kind === "error" && (
        <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-sm text-rose-100">
          <CircleAlert className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <span>{status.message}</span>
        </div>
      )}

      <p className="text-[11px] leading-relaxed text-zinc-600">
        No password. Signing in links the drives you save and the drives you log to your account; you can delete them any time from My drives.
        {providers !== null && providers.length === 0 && " Google and Apple sign-in are coming soon."}
      </p>
    </Card>
  );
}

function Card({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-col gap-5 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 shadow-lg shadow-black/30">{children}</div>;
}

function ProviderButton({
  provider,
  label,
  busy,
  disabled,
  onClick,
}: {
  provider: Provider;
  label: string;
  busy: boolean;
  disabled: boolean;
  onClick: (provider: Provider) => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={() => onClick(provider)}
      className={cn(
        "flex h-11 items-center justify-center gap-2.5 rounded-xl border text-sm font-medium transition-colors disabled:opacity-70",
        provider === "apple" ? "border-zinc-200 bg-zinc-50 text-zinc-950 hover:bg-white" : "border-zinc-700 bg-zinc-900 text-zinc-100 hover:border-zinc-500",
      )}
    >
      {busy ? <LoaderCircle className="size-4 animate-spin" aria-hidden="true" /> : provider === "google" ? <GoogleMark /> : <AppleMark />}
      {label}
    </button>
  );
}

function GoogleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
      <path fill="#4285F4" d="M21.6 12.23c0-.68-.06-1.36-.18-2.02H12v3.83h5.4a4.6 4.6 0 0 1-2 3.03v2.5h3.23c1.9-1.74 2.97-4.3 2.97-7.34z" />
      <path fill="#34A853" d="M12 22c2.7 0 4.97-.9 6.63-2.43l-3.23-2.5c-.9.6-2.04.95-3.4.95-2.6 0-4.82-1.76-5.6-4.13H3.06v2.58A10 10 0 0 0 12 22z" />
      <path fill="#FBBC05" d="M6.4 13.89a6 6 0 0 1 0-3.78V7.53H3.06a10 10 0 0 0 0 8.94l3.34-2.58z" />
      <path fill="#EA4335" d="M12 5.98c1.47 0 2.78.5 3.82 1.5l2.86-2.86A9.6 9.6 0 0 0 12 2a10 10 0 0 0-8.94 5.53l3.34 2.58C7.18 7.74 9.4 5.98 12 5.98z" />
    </svg>
  );
}

function AppleMark() {
  return (
    <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true" fill="currentColor">
      <path d="M16.37 12.7c-.02-2.2 1.8-3.26 1.88-3.31-1.02-1.5-2.62-1.7-3.18-1.73-1.35-.14-2.64.8-3.33.8-.69 0-1.75-.78-2.87-.76-1.48.02-2.84.86-3.6 2.18-1.54 2.67-.4 6.62 1.1 8.78.73 1.06 1.6 2.25 2.75 2.2 1.1-.04 1.52-.71 2.86-.71 1.33 0 1.71.71 2.88.69 1.19-.02 1.94-1.08 2.67-2.14.84-1.23 1.19-2.42 1.21-2.48-.03-.01-2.32-.89-2.37-3.52zM14.19 6.24c.6-.74 1.01-1.76.9-2.78-.87.04-1.93.58-2.55 1.31-.56.65-1.05 1.7-.92 2.7.97.07 1.96-.49 2.57-1.23z" />
    </svg>
  );
}

/** Supabase's error strings, in plain words. */
function friendly(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("provider is not enabled") || m.includes("unsupported provider")) return "That sign-in provider isn't switched on for this app yet. Use email for now.";
  if (m.includes("rate limit") || m.includes("too many")) return "Too many sign-in emails just now. Wait a few minutes and try again.";
  if (m.includes("expired") || m.includes("invalid") || m.includes("otp")) return "That link or code has expired or was already used. Request a new one.";
  if (m.includes("signups not allowed")) return "New accounts are closed at the moment.";
  return message;
}
