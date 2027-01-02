"use client";

import * as React from "react";
import { formatMinutes } from "@/lib/dates";
import { buildCookFirst } from "@/lib/cook-first";
import type { Item } from "@/lib/types";

/** Simple recipes that use the food with the nearest date first. */
export function CookFirst({ items, now }: { items: Item[]; now: Date }) {
  const ideas = React.useMemo(() => buildCookFirst(items, now), [items, now]);
  if (ideas.length === 0) return null;
  return (
    <section aria-labelledby="cook-first-title">
      <h2 id="cook-first-title" className="font-display text-[1.6rem] font-semibold leading-none tracking-[-0.02em] text-ink">
        Cook what expires first
      </h2>
      <p className="mt-2 text-xs leading-relaxed text-faint sm:text-[13px]">Simple recipes for food with a date in the next week. Check that food still looks and smells right.</p>
      <ol className="mt-3.5 space-y-2.5">
        {ideas.map((idea) => (
          <li key={idea.title} className="rounded-2xl border border-line bg-surface/60 p-4">
            <div className="flex items-baseline justify-between gap-3">
              <h3 className="text-sm font-bold text-ink">{idea.title}</h3>
              <span className="shrink-0 text-[11px] font-semibold text-muted">About {formatMinutes(idea.minutes)}</span>
            </div>
            <ul aria-label={`Food for ${idea.title}`} className="mt-1.5 space-y-0.5 text-xs leading-relaxed">
              {idea.uses.map((use) => (
                <li key={use.title} className="break-words text-muted">
                  <span className="font-semibold text-ink">{use.title}</span>
                  {use.expires ? <span className="text-warn"> · {use.expires}</span> : null}
                </li>
              ))}
            </ul>
            <p className="mt-1.5 text-xs leading-relaxed text-muted">{idea.steps}</p>
            <p className={`mt-1.5 text-xs font-semibold ${idea.missing.length ? "text-warn" : "text-accent"}`}>
              {idea.missing.length ? `You still need: ${idea.missing.join(", ")}` : "You have everything"}
            </p>
          </li>
        ))}
      </ol>
    </section>
  );
}
