import type { Metadata } from "next";
import { Suspense } from "react";

import { DriveScreen } from "@/components/drive/DriveScreen";

export const metadata: Metadata = {
  title: "Driving — Routes",
};

/**
 * Active drive for one candidate route. The route itself is handed over by the
 * planner through sessionStorage (see lib/drive/handoff.ts), so this shell only
 * passes the id down; the client component does the rest.
 */
export default function DrivePage({ params }: PageProps<"/drive/[routeId]">) {
  return (
    <Suspense fallback={<div className="fixed inset-0 bg-zinc-950" />}>
      <DriveRoute params={params} />
    </Suspense>
  );
}

async function DriveRoute({ params }: { params: PageProps<"/drive/[routeId]">["params"] }) {
  const { routeId } = await params;
  return <DriveScreen routeId={decodeURIComponent(routeId)} />;
}
