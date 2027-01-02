"use client";

import * as React from "react";
import { Check, Plus } from "lucide-react";
import { useApp, useOptionalApp } from "@/components/app-provider";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import { formatMinutes } from "@/lib/dates";
import { buildCookFirst, coversIngredient } from "@/lib/cook-first";
import { buildShoppingRows } from "@/lib/shopping";
import { SHOPPING_EXTRA_LIMIT } from "@/lib/shopping-extras";
import type { Item } from "@/lib/types";

/** Adds one missing ingredient, or says it is already on the list. Follows changes from other tabs. */
function MissingIngredient({ name, recipe, now }: { name: string; recipe: string; now: Date }) {
  const { items, restockState, shoppingState, shoppingExtras, addShoppingExtra } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const listed = buildShoppingRows(items, now, restockState, shoppingState, shoppingExtras).list.some((row) => coversIngredient(row.title, name));
  if (listed) {
    return (
      <p className="mt-2 inline-flex min-h-11 items-center gap-1.5 text-xs font-semibold text-accent">
        <Check className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />
        {name} {name.endsWith("s") ? "are" : "is"} on your shopping list
      </p>
    );
  }
  const add = () => {
    const { result, keptActions } = runKeptAction("shoppingExtra", () => addShoppingExtra({ title: name }));
    if (!result) {
      const full = shoppingExtras.extras.length >= SHOPPING_EXTRA_LIMIT;
      toast({ title: `Could not add ${name}`, description: full ? `Your list already has ${SHOPPING_EXTRA_LIMIT} items of your own. Remove one first.` : "Try again in a moment.", tone: "danger" });
      return;
    }
    toast({ title: `Added ${name} to your shopping list`, description: `For ${recipe}.`, tone: "success", ...keptActions });
  };
  return (
    <Button type="button" variant="secondary" size="sm" onClick={add} className="mt-2 h-11 px-3.5 text-xs">
      <Plus className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />
      Add {name} to shopping list
    </Button>
  );
}

/** Simple recipes that use the food with the nearest date first. */
export function CookFirst({ items, now }: { items: Item[]; now: Date }) {
  const canAdd = useOptionalApp() !== null;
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
            {canAdd && idea.missing.map((name) => <MissingIngredient key={name} name={name} recipe={idea.title} now={now} />)}
          </li>
        ))}
      </ol>
    </section>
  );
}
