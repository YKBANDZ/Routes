"use client";

/**
 * SmartTagBar — grouped, tappable criteria chips under the planner input.
 *
 * Purely presentational: selection state is owned by useDrivePlanner. Chips
 * are rendered as real <button>s with aria-pressed so keyboard and screen
 * reader users get the same mix-and-match affordance as touch users.
 */
import { motion } from "framer-motion";
import {
  Camera,
  Clock,
  Compass,
  Gauge,
  Hourglass,
  Leaf,
  Moon,
  Mountain,
  Route,
  Sunrise,
  Timer,
  TreePine,
  Waves,
  Zap,
  type LucideIcon,
} from "lucide-react";

import { SMART_TAGS, SMART_TAG_GROUPS, type SmartTagIcon } from "@routes/shared";

import { cn } from "@/lib/utils/cn";

/** Maps the string icon names in smartTags.ts to Lucide components. */
const ICONS: Record<SmartTagIcon, LucideIcon> = {
  clock: Clock,
  timer: Timer,
  hourglass: Hourglass,
  route: Route,
  waves: Waves,
  trees: TreePine,
  gauge: Gauge,
  mountain: Mountain,
  sunrise: Sunrise,
  zap: Zap,
  leaf: Leaf,
  camera: Camera,
  moon: Moon,
  compass: Compass,
};

export interface SmartTagBarProps {
  selectedTagIds: ReadonlyArray<string>;
  onToggle: (tagId: string) => void;
  disabled?: boolean;
}

export function SmartTagBar({ selectedTagIds, onToggle, disabled = false }: SmartTagBarProps) {
  return (
    <div className="flex flex-col gap-4" aria-label="Smart tags">
      {SMART_TAG_GROUPS.map((group) => {
        const tags = SMART_TAGS.filter((t) => t.group === group.id);
        return (
          <section key={group.id} aria-labelledby={`tag-group-${group.id}`}>
            <div className="mb-2 flex items-baseline gap-2">
              <h3 id={`tag-group-${group.id}`} className="text-xs font-semibold uppercase tracking-wider text-zinc-400">
                {group.title}
              </h3>
              <span className="text-[11px] text-zinc-600">{group.hint}</span>
            </div>

            {/* Horizontal scroll on phones, wrap on wider screens. */}
            <div className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
              {tags.map((tag) => {
                const Icon = ICONS[tag.icon];
                const selected = selectedTagIds.includes(tag.id);
                return (
                  <motion.button
                    key={tag.id}
                    type="button"
                    aria-pressed={selected}
                    disabled={disabled}
                    onClick={() => onToggle(tag.id)}
                    whileTap={{ scale: 0.94 }}
                    animate={{ scale: selected ? 1.03 : 1 }}
                    transition={{ type: "spring", stiffness: 500, damping: 30 }}
                    className={cn(
                      "flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors",
                      "focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400/70",
                      "disabled:cursor-not-allowed disabled:opacity-50",
                      selected
                        ? "border-amber-400/80 bg-amber-400/15 text-amber-200"
                        : "border-zinc-700 bg-zinc-900/60 text-zinc-300 hover:border-zinc-500 hover:text-zinc-100",
                    )}
                  >
                    <Icon className="size-3.5" aria-hidden="true" />
                    <span>{tag.label}</span>
                  </motion.button>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
