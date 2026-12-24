"use client";

import * as React from "react";
import { ChefHat, Clock3, RefreshCw } from "lucide-react";
import { buildMealIdeas, type MealIdea } from "@/lib/pantry";
import { formatMinutes } from "@/lib/dates";
import type { Item } from "@/lib/types";

/** Returns the meal idea at an index, wrapping around and handling an empty list. */
export function mealIdeaAt(ideas: MealIdea[], index: number): MealIdea | null {
  if (ideas.length === 0) return null;
  const safe = Number.isFinite(index) ? Math.trunc(index) : 0;
  const normalized = ((safe % ideas.length) + ideas.length) % ideas.length;
  return ideas[normalized] ?? null;
}

/** "Cook tonight" section with one simple meal idea built from food to finish. */
export function PantryMealIdeas({ items, now }: { items: Item[]; now: Date }) {
  const ideas = React.useMemo(() => buildMealIdeas(items, now), [items, now]);
  const [ideaIndex, setIdeaIndex] = React.useState(0);
  const idea = mealIdeaAt(ideas, ideaIndex);

  React.useEffect(() => {
    if (ideaIndex >= ideas.length) setIdeaIndex(0);
  }, [ideaIndex, ideas.length]);

  return (
    <section aria-labelledby="cook-title">
      <div className="mb-3.5">
        <div className="flex items-center gap-2.5">
          <h2
            id="cook-title"
            className="font-display text-[1.6rem] font-semibold leading-none tracking-[-0.02em] text-ink"
          >
            Cook tonight
          </h2>
        </div>
        <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">
          A simple idea built only from food that needs finishing.
        </p>
      </div>
      {idea ? (
        <div className="relative overflow-hidden rounded-3xl border border-accent/20 bg-accent/[0.06] p-5 shadow-card sm:p-6">
          <div
            className="pointer-events-none absolute -right-12 -top-16 h-44 w-44 rounded-full bg-accent/10 blur-3xl"
            aria-hidden="true"
          />
          <div className="relative">
            <div className="flex items-start justify-between gap-3">
              <span className="inline-flex items-center gap-2 text-[11px] font-bold uppercase tracking-[0.18em] text-accent">
                <ChefHat className="h-4 w-4" strokeWidth={1.9} />
                Meal idea
              </span>
              {ideas.length > 1 ? (
                <button
                  type="button"
                  onClick={() => setIdeaIndex((previous) => (previous + 1) % ideas.length)}
                  className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-full border border-accent/25 bg-canvas/30 px-3 text-[11px] font-bold text-accent transition hover:bg-canvas/50 active:scale-95"
                >
                  <RefreshCw className="h-3.5 w-3.5" strokeWidth={2} />
                  Another idea
                </button>
              ) : null}
            </div>
            <h3 className="mt-3 text-balance font-display text-[1.7rem] font-semibold leading-[1.08] tracking-[-0.02em] text-ink sm:text-[2rem]">
              {idea.title}
            </h3>
            <p className="mt-2.5 max-w-lg text-pretty text-sm leading-relaxed text-ink/75">
              {idea.description}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas/40 px-2.5 py-1 text-[11px] font-semibold text-ink">
                <Clock3 className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
                About {formatMinutes(idea.minutes)}
              </span>
              {idea.uses.map((name) => (
                <span
                  key={name}
                  className="inline-flex items-center gap-1.5 rounded-full border border-accent/20 bg-accent/[0.08] px-2.5 py-1 text-[11px] font-semibold text-accent"
                >
                  {name}
                </span>
              ))}
            </div>
          </div>
        </div>
      ) : (
        <div className="rounded-3xl border border-line bg-surface/60 p-5">
          <p className="text-sm font-semibold text-ink">Nothing needs rescuing tonight.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            When something is within three days of expiring, a simple meal idea will appear here.
          </p>
        </div>
      )}
    </section>
  );
}
