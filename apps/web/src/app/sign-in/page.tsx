import type { Metadata } from "next";
import { Suspense } from "react";

import { SignInCard } from "@/components/auth/SignInCard";
import { SiteHeader } from "@/components/site/SiteHeader";

export const metadata: Metadata = {
  title: "Sign in — Routes",
};

/** Sign-in (E2). The card reads `?next=` and `?error=`, so it streams in behind Suspense. */
export default function SignInPage() {
  return (
    <main className="relative flex flex-1 flex-col">
      <SiteHeader />
      <div className="mx-auto flex w-full max-w-md flex-col gap-6 px-4 pb-16 pt-10 sm:pt-16">
        <Suspense fallback={<div className="h-80 animate-pulse rounded-2xl border border-zinc-800 bg-zinc-900/40" />}>
          <SignInCard />
        </Suspense>
      </div>
    </main>
  );
}
