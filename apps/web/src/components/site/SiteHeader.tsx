"use client";

/**
 * Top bar for the planner, explore and account pages (not the drive screen,
 * which is a full-screen map): the wordmark and, on the right, Explore and
 * "Sign in" or the signed-in driver linking to My drives.
 */
import { Compass, LogIn } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";

import { useCurrentUser } from "@/lib/auth/currentUser";
import { cn } from "@/lib/utils/cn";

export function Avatar({ name, className }: { name: string; className?: string }) {
  const initial = name.trim().charAt(0).toUpperCase() || "?";
  return (
    <span
      aria-hidden="true"
      className={cn("flex size-7 shrink-0 items-center justify-center rounded-full bg-amber-400/15 text-xs font-semibold text-amber-200 ring-1 ring-amber-400/40", className)}
    >
      {initial}
    </span>
  );
}

export function SiteHeader() {
  const me = useCurrentUser();
  const pathname = usePathname();
  const next = pathname && pathname !== "/sign-in" ? pathname : "/";

  return (
    <header className="mx-auto flex w-full max-w-2xl items-center justify-between gap-3 px-4 pt-4">
      <Link href="/" className="text-xs font-semibold uppercase tracking-[0.2em] text-amber-300 hover:text-amber-200">
        Routes
      </Link>
      <nav aria-label="Site" className="flex min-h-9 items-center gap-2 text-sm">
        <Link
          href="/explore"
          className={cn(
            "flex h-9 items-center gap-1.5 rounded-full border px-3 transition-colors",
            pathname?.startsWith("/explore") ? "border-amber-400/60 text-zinc-100" : "border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-zinc-100",
          )}
        >
          <Compass className="size-4" aria-hidden="true" />
          Explore
        </Link>
        {me.status === "signed_in" && (
          <Link
            href="/me"
            className={cn(
              "flex h-9 items-center gap-2 rounded-full border px-2 pr-3 transition-colors",
              pathname === "/me" ? "border-amber-400/60 text-zinc-100" : "border-zinc-800 text-zinc-300 hover:border-zinc-600 hover:text-zinc-100",
            )}
          >
            <Avatar name={me.user.display_name} />
            <span className="max-w-[9rem] truncate">My drives</span>
          </Link>
        )}
        {me.status === "anonymous" && me.configured && pathname !== "/sign-in" && (
          <Link
            href={`/sign-in?next=${encodeURIComponent(next)}`}
            className="flex h-9 items-center gap-1.5 rounded-full border border-zinc-800 px-3 text-zinc-300 transition-colors hover:border-zinc-600 hover:text-zinc-100"
          >
            <LogIn className="size-4" aria-hidden="true" />
            Sign in
          </Link>
        )}
      </nav>
    </header>
  );
}
