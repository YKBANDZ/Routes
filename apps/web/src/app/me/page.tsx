import type { Metadata } from "next";

import { MyDrives } from "@/components/account/MyDrives";
import { SiteHeader } from "@/components/site/SiteHeader";

export const metadata: Metadata = {
  title: "My drives — Routes",
};

/** The signed-in driver's saved routes and profile (E2). Everything is fetched client-side from /api/me*. */
export default function MePage() {
  return (
    <main className="relative flex flex-1 flex-col">
      <SiteHeader />
      <div className="mx-auto flex w-full max-w-2xl flex-col gap-6 px-4 pb-16 pt-8 sm:pt-12">
        <MyDrives />
      </div>
    </main>
  );
}
