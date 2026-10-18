import type { Metadata } from "next";

import { ExploreFeed } from "@/components/explore/ExploreFeed";
import { SiteHeader } from "@/components/site/SiteHeader";

export const metadata: Metadata = {
  title: "Explore drives — Routes",
  description: "Drives other people have planned, driven and published. Pick one and go.",
};

/** The explore feed (E3): published routes for everyone. Fetched client-side from /api/explore. */
export default function ExplorePage() {
  return (
    <main className="relative flex flex-1 flex-col">
      <SiteHeader />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pb-16 pt-8 sm:pt-12">
        <ExploreFeed />
      </div>
    </main>
  );
}
