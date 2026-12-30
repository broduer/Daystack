"use client";

import * as React from "react";
import { CalendarDays, Plus, ShoppingCart, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useApp } from "@/components/app-provider";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import {
  buildPantryWeekPlanView,
  titleHasIngredient,
} from "@/lib/pantry-week-plan";
import { expiryInfo } from "@/lib/pantry";
import type { Item } from "@/lib/types";

/** Offline use-it-up week plan with one counted Undo copy per change. */
export function PantryWeekPlanSection({ items, now }: { items: Item[]; now: Date }) {
  const {
    weekPlan,
    shoppingExtras,
    planPantryWeek,
    assignPantryWeekItem,
    addWeekPlanMissing,
  } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const view = React.useMemo(
    () => buildPantryWeekPlanView(items, weekPlan, now),
    [items, weekPlan, now],
  );
  const extraTitles = shoppingExtras.extras.map((extra) => extra.title);
  const missingOpen = view.missingIngredients.filter(
    (ingredient) => !extraTitles.some((title) => titleHasIngredient(title, ingredient)),
  );

  const handlePlan = () => {
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () => planPantryWeek());
    if (!outcome.ok) {
      toast({ title: "Could not plan the week", description: outcome.error, tone: "danger" });
      return;
    }
    const rows = outcome.assignedCount === 1 ? "row" : "rows";
    const extras = outcome.addedCount === 1 ? "ingredient" : "ingredients";
    toast({
      title: `Use-it-up week planned · ${outcome.assignedCount} ${rows}`,
      description:
        outcome.addedCount > 0
          ? `${outcome.assignedCount} expiring ${rows} assigned to days. ${outcome.addedCount} missing ${extras} added to the shopping list.`
          : `${outcome.assignedCount} expiring ${rows} assigned to days.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleAssign = (itemId: string, title: string, dayKey: string) => {
    if (!dayKey) return;
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      assignPantryWeekItem(itemId, dayKey),
    );
    if (!outcome.ok) {
      toast({ title: "Could not update the week plan", description: outcome.error, tone: "danger" });
      return;
    }
    const day = view.days.find((entry) => entry.key === dayKey);
    toast({
      title: `Planned · ${title}`,
      description: day ? `${day.weekday} ${day.dateLabel} is set for this row.` : "The day is set.",
      tone: "success",
      ...keptActions,
    });
  };

  const handleAddMissing = () => {
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      addWeekPlanMissing(),
    );
    if (!outcome.ok) {
      toast({ title: "Could not add missing ingredients", description: outcome.error, tone: "danger" });
      return;
    }
    const extras = outcome.addedCount === 1 ? "ingredient" : "ingredients";
    toast({
      title: `Missing ingredients added · ${outcome.addedCount}`,
      description: `${outcome.addedCount} missing ${extras} added to the shopping list.`,
      tone: "success",
      ...keptActions,
    });
  };

  return (
    <section aria-labelledby="week-plan-title" className="mt-8">
      <div className="mb-3.5 flex flex-wrap items-end justify-between gap-2">
        <div>
          <h2
            id="week-plan-title"
            className="font-display text-[1.6rem] font-semibold leading-none tracking-[-0.02em] text-ink"
          >
            Use-it-up week plan
          </h2>
          <p className="mt-2 max-w-xl text-xs leading-relaxed text-faint sm:text-[13px]">
            Works offline. Assign food expiring in the next 7 days to days, then add missing ingredients to your
            shopping list.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas/50 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.12em] text-muted">
          <Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
          Offline
        </span>
      </div>

      {view.expiring.length === 0 && !view.hasPlan ? (
        <div className="rounded-3xl border border-line bg-surface/60 p-5">
          <p className="text-sm font-semibold text-ink">No food expires in the next 7 days.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            When something has an expiry date within a week, it shows here so you can plan it into a day.
          </p>
        </div>
      ) : (
        <div className="rounded-3xl border border-line bg-surface/75 p-4 shadow-card sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-ink">
                {view.expiring.length} {view.expiring.length === 1 ? "row" : "rows"} expiring in the next 7 days
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                Plan week assigns each row to its expiry day and adds every missing ingredient in one step.
              </p>
            </div>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={handlePlan}
              disabled={view.expiring.length === 0}
              aria-label="Plan use-it-up week"
              className="h-11 shrink-0 px-3.5 text-xs"
            >
              <CalendarDays className="h-3.5 w-3.5" strokeWidth={2} />
              Plan week &amp; add missing
            </Button>
          </div>

          {view.expiring.length > 0 ? (
            <div className="mt-4">
              <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
                Food to use
              </h3>
              <ul aria-label="Expiring food rows" className="mt-2 space-y-2">
                {view.expiring.map((item) => {
                  const currentDay = view.days.find((day) =>
                    day.items.some((assigned) => assigned.id === item.id),
                  );
                  const info = expiryInfo(item, now);
                  return (
                    <li
                      key={item.id}
                      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-xl border border-line bg-canvas/45 px-3 py-2.5"
                    >
                      <span className="min-w-0">
                        <span className="block text-xs font-semibold text-ink">{item.title}</span>
                        <span className="mt-0.5 block text-[11px] text-muted">{info.label}</span>
                      </span>
                      <label className="flex shrink-0 items-center gap-2 text-[11px] font-semibold text-muted">
                        <span className="sr-only">Plan day for {item.title}</span>
                        <select
                          aria-label={`Plan day for ${item.title}`}
                          value={currentDay?.key ?? ""}
                          onChange={(event) => handleAssign(item.id, item.title, event.target.value)}
                          className="h-10 rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
                        >
                          <option value="">Pick a day</option>
                          {view.days.map((day) => (
                            <option key={day.key} value={day.key}>
                              {day.weekday} {day.dateLabel}
                            </option>
                          ))}
                        </select>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          ) : null}

          {view.hasPlan ? (
            <>
              <div className="mt-5">
                <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
                  Week at a glance
                </h3>
                <ul aria-label="Week plan days" className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {view.days.map((day) => (
                    <li
                      key={day.key}
                      className="rounded-xl border border-line bg-canvas/45 p-3"
                      aria-label={`${day.weekday} ${day.dateLabel}`}
                    >
                      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-accent">
                        {day.weekday} · {day.dateLabel}
                      </p>
                      {day.items.length > 0 ? (
                        <>
                          <p className="mt-1.5 text-xs font-semibold text-ink">{day.mealTitle}</p>
                          <p className="mt-1 flex flex-wrap gap-1.5">
                            {day.missing.map((ingredient) => (
                              <span
                                key={ingredient}
                                className="rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-[10px] font-semibold text-warn"
                              >
                                Needs {ingredient}
                              </span>
                            ))}
                          </p>
                        </>
                      ) : (
                        <p className="mt-1.5 text-[11px] text-faint">Nothing planned</p>
                      )}
                    </li>
                  ))}
                </ul>
              </div>

              <div className="mt-4 rounded-2xl border border-accent/20 bg-accent/[0.045] p-3.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h3 className="text-xs font-bold text-ink">Missing ingredients</h3>
                    {view.missingIngredients.length > 0 ? (
                      <p className="mt-1 flex flex-wrap gap-1.5">
                        {view.missingIngredients.map((ingredient) => (
                          <span
                            key={ingredient}
                            className="rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent"
                          >
                            {ingredient}
                            {extraTitles.some((title) => titleHasIngredient(title, ingredient))
                              ? " · added"
                              : ""}
                          </span>
                        ))}
                      </p>
                    ) : (
                      <p className="mt-1 text-[11px] leading-relaxed text-muted">
                        Nothing missing for these meals. Your pantry already has the pairings.
                      </p>
                    )}
                  </div>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleAddMissing}
                    disabled={missingOpen.length === 0}
                    aria-label="Add missing ingredients to shopping list"
                    className="h-10 shrink-0 px-3 text-xs"
                  >
                    <ShoppingCart className="h-3.5 w-3.5" strokeWidth={2} />
                    Add to shopping list
                  </Button>
                </div>
                {missingOpen.length > 0 ? (
                  <p className="mt-2 flex items-center gap-1.5 text-[11px] text-muted">
                    <Plus className="h-3 w-3" strokeWidth={2.2} />
                    {missingOpen.length} missing {missingOpen.length === 1 ? "ingredient" : "ingredients"} not on
                    the list yet.
                  </p>
                ) : null}
              </div>
            </>
          ) : null}
        </div>
      )}
    </section>
  );
}
