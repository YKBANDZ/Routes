import { AIDrivePlanner } from "@/components/planner/AIDrivePlanner";

/**
 * Home: the AI-native discovery dashboard.
 * Server component shell; the planner itself is a client component.
 */
export default function HomePage() {
  return (
    <main className="relative flex flex-1 flex-col">
      {/* Subtle road-at-night glow behind the planner. Pure CSS, no assets. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 -z-10 h-[420px] bg-[radial-gradient(ellipse_at_top,rgba(251,191,36,0.10),transparent_60%)]"
      />
      <AIDrivePlanner />
    </main>
  );
}
