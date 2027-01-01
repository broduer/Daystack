"use client";

import * as React from "react";
import { ArrowLeftRight, CalendarDays, ChefHat, Copy, Minus, Plus, ShoppingCart, Sparkles, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useToast } from "@/components/ui/toast";
import { useApp } from "@/components/app-provider";
import { useKeptActionToast } from "@/components/use-kept-action-toast";
import {
  WeekPlanDaySwapDialog,
  WeekPlanItemSwapDialog,
} from "@/components/pantry-week-plan-dialogs";
import {
  buildPantryWeekPlanView,
  missingNeedLabel,
  titleHasIngredient,
  WEEK_PLAN_MAX_SERVINGS,
} from "@/lib/pantry-week-plan";
import { expiryInfo } from "@/lib/pantry";
import type { Item } from "@/lib/types";

interface SwapTarget {
  itemId: string;
  title: string;
  dayKey: string;
  dayLabel: string;
}

function extraChangeDescription(outcome: {
  addedCount: number;
  updatedCount?: number;
  removedCount?: number;
}): string | null {
  const parts: string[] = [];
  const added = outcome.addedCount;
  const updated = outcome.updatedCount ?? 0;
  const removed = outcome.removedCount ?? 0;
  if (added > 0) {
    parts.push(`${added} ${added === 1 ? "ingredient" : "ingredients"} added to the shopping list`);
  }
  if (updated > 0) {
    parts.push(`${updated} ${updated === 1 ? "ingredient" : "ingredients"} updated on the shopping list`);
  }
  if (removed > 0) {
    parts.push(`${removed} ${removed === 1 ? "ingredient" : "ingredients"} removed from the shopping list`);
  }
  return parts.length > 0 ? `${parts.join(". ")}.` : null;
}

/** Offline use-it-up week plan with one counted Undo copy per change. */
export function PantryWeekPlanSection({ items, now }: { items: Item[]; now: Date }) {
  const {
    weekPlan,
    shoppingExtras,
    planPantryWeek,
    assignPantryWeekItem,
    addPantryWeekItem,
    removePantryWeekItem,
    replacePantryWeekItem,
    swapPantryWeekDays,
    setPantryWeekServings,
    copyPantryWeekToNextWeek,
    addWeekPlanMissing,
    cookPantryWeekDay,
  } = useApp();
  const { toast } = useToast();
  const { runKeptAction } = useKeptActionToast();
  const [swapTarget, setSwapTarget] = React.useState<SwapTarget | null>(null);
  const [daySwapTarget, setDaySwapTarget] = React.useState<string | null>(null);
  const [addItemId, setAddItemId] = React.useState("");
  const [addDayKey, setAddDayKey] = React.useState("");
  const [removeFocusTick, setRemoveFocusTick] = React.useState(0);
  const addFoodRef = React.useRef<HTMLSelectElement>(null);
  const addSectionRef = React.useRef<HTMLDivElement>(null);
  const focusAfterAddRef = React.useRef(false);
  const view = React.useMemo(
    () => buildPantryWeekPlanView(items, weekPlan, now),
    [items, weekPlan, now],
  );
  const extraTitles = shoppingExtras.extras.map((extra) => extra.title);
  const missingOpen = view.missingNeeds.filter(
    (need) => !extraTitles.some((title) => titleHasIngredient(title, need.title)),
  );
  const plannedIds = React.useMemo(
    () => new Set(view.days.flatMap((day) => day.items.map((item) => item.id))),
    [view.days],
  );
  const addCandidates = React.useMemo(
    () =>
      items
        .filter(
          (item) =>
            item.category === "Food" &&
            item.status !== "done" &&
            item.quantity > 0 &&
            !plannedIds.has(item.id),
        )
        .map((item) => ({ item, info: expiryInfo(item, now) }))
        .sort((left, right) => {
          const leftDays = left.info.days ?? Number.POSITIVE_INFINITY;
          const rightDays = right.info.days ?? Number.POSITIVE_INFINITY;
          if (leftDays !== rightDays) return leftDays - rightDays;
          return left.item.title.localeCompare(right.item.title);
        })
        .map(({ item, info }) => ({ id: item.id, title: item.title, detail: info.label })),
    [items, now, plannedIds],
  );
  const replacementCandidates = addCandidates;

  React.useEffect(() => {
    if (!focusAfterAddRef.current) return;
    focusAfterAddRef.current = false;
    (addFoodRef.current ?? addSectionRef.current)?.focus({ preventScroll: true });
  }, [addItemId, addDayKey]);

  React.useEffect(() => {
    if (removeFocusTick === 0) return;
    const target = addFoodRef.current ?? addSectionRef.current;
    target?.focus({ preventScroll: true });
  }, [removeFocusTick, view.assignedCount]);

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

  const handleAssign = (itemId: string, title: string, dayKey: string): boolean => {
    if (!dayKey) return false;
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      assignPantryWeekItem(itemId, dayKey),
    );
    if (!outcome.ok) {
      toast({ title: "Could not update the week plan", description: outcome.error, tone: "danger" });
      return false;
    }
    const day = view.days.find((entry) => entry.key === dayKey);
    const extra = extraChangeDescription(outcome);
    toast({
      title: `Planned · ${title}`,
      description: `${day ? `${day.weekday} ${day.dateLabel} is set for this row.` : "The day is set."}${extra ? ` ${extra}` : ""}`,
      tone: "success",
      ...keptActions,
    });
    return true;
  };

  const handleAddRow = () => {
    if (!addItemId || !addDayKey) return;
    const candidate = addCandidates.find((entry) => entry.id === addItemId);
    const day = view.days.find((entry) => entry.key === addDayKey);
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      addPantryWeekItem(addItemId, addDayKey),
    );
    if (!outcome.ok) {
      toast({ title: "Could not add to the plan", description: outcome.error, tone: "danger" });
      return;
    }
    focusAfterAddRef.current = true;
    setAddItemId("");
    setAddDayKey("");
    const extra = extraChangeDescription(outcome);
    toast({
      title: `Added to plan · ${candidate?.title ?? "food"}`,
      description: `${day ? `${day.weekday} ${day.dateLabel} now plans this row.` : "The day is set."}${extra ? ` ${extra}` : ""}`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleRemoveRow = (itemId: string, title: string, dayLabel: string) => {
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      removePantryWeekItem(itemId),
    );
    if (!outcome.ok) {
      toast({ title: "Could not remove from the plan", description: outcome.error, tone: "danger" });
      return;
    }
    setRemoveFocusTick((tick) => tick + 1);
    const extra = extraChangeDescription(outcome);
    toast({
      title: `Removed from plan · ${title}`,
      description: `${dayLabel} no longer plans this row.${extra ? ` ${extra}` : ""}`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleReplaceItem = (replacementItemId: string) => {
    if (!swapTarget) return;
    const target = swapTarget;
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      replacePantryWeekItem(target.itemId, replacementItemId),
    );
    if (!outcome.ok) {
      toast({ title: "Could not swap meal", description: outcome.error, tone: "danger" });
      return;
    }
    setSwapTarget(null);
    const replacement = replacementCandidates.find((candidate) => candidate.id === replacementItemId);
    const extra = extraChangeDescription(outcome);
    toast({
      title: `Meal swapped · ${target.title} → ${replacement?.title ?? "new food"}`,
      description: extra ?? `Missing ingredients and the shopping list are up to date.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleMoveRow = (dayKey: string) => {
    if (!swapTarget || !dayKey) return;
    const target = swapTarget;
    if (handleAssign(target.itemId, target.title, dayKey)) setSwapTarget(null);
  };

  const handleSwapDays = (otherDayKey: string) => {
    if (!daySwapTarget) return;
    const fromKey = daySwapTarget;
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      swapPantryWeekDays(fromKey, otherDayKey),
    );
    if (!outcome.ok) {
      toast({ title: "Could not swap days", description: outcome.error, tone: "danger" });
      return;
    }
    setDaySwapTarget(null);
    const fromDay = view.days.find((day) => day.key === fromKey);
    const otherDay = view.days.find((day) => day.key === otherDayKey);
    toast({
      title: "Days swapped",
      description:
        fromDay && otherDay
          ? `${fromDay.weekday} ${fromDay.dateLabel} and ${otherDay.weekday} ${otherDay.dateLabel} traded their meals and servings.`
          : "Both days traded their meals and servings.",
      tone: "success",
      ...keptActions,
    });
  };

  const handleServings = (dayKey: string, delta: number) => {
    const day = view.days.find((entry) => entry.key === dayKey);
    if (!day) return;
    const next = day.servings + delta;
    if (next < 1 || next > WEEK_PLAN_MAX_SERVINGS) return;
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      setPantryWeekServings(dayKey, next),
    );
    if (!outcome.ok) {
      toast({ title: "Could not change servings", description: outcome.error, tone: "danger" });
      return;
    }
    const extra = extraChangeDescription(outcome);
    const base = `Missing ingredients scale to ${next} ${next === 1 ? "serving" : "servings"}.`;
    toast({
      title: `Servings set · ${next} for ${day.weekday} ${day.dateLabel}`,
      description: extra ? `${base} ${extra}` : base,
      tone: "success",
      ...keptActions,
    });
  };

  const handleCopyNextWeek = () => {
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      copyPantryWeekToNextWeek(),
    );
    if (!outcome.ok) {
      toast({ title: "Could not copy week", description: outcome.error, tone: "danger" });
      return;
    }
    toast({
      title: "Week copied to next week",
      description:
        outcome.assignedCount === 1
          ? "1 row and its servings are copied. It starts when next week begins."
          : `${outcome.assignedCount} rows and their servings are copied. They start when next week begins.`,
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
    const extra = extraChangeDescription(outcome);
    toast({
      title: `Missing ingredients added · ${outcome.addedCount}`,
      description: extra ?? `${outcome.addedCount} missing ingredients added to the shopping list.`,
      tone: "success",
      ...keptActions,
    });
  };

  const handleCook = (dayKey: string) => {
    const day = view.days.find((entry) => entry.key === dayKey);
    if (!day) return;
    const { result: outcome, keptActions } = runKeptAction("pantryWeekPlan", () =>
      cookPantryWeekDay(dayKey),
    );
    if (!outcome.ok) {
      toast({ title: "Could not mark the day cooked", description: outcome.error, tone: "danger" });
      return;
    }
    const cooked = outcome.cookedCount ?? 0;
    const rows = cooked === 1 ? "row" : "rows";
    const servings = day.servings === 1 ? "serving" : "servings";
    const extra = extraChangeDescription(outcome);
    toast({
      title: `Cooked · ${day.weekday} ${day.dateLabel}`,
      description: `Lowered ${cooked} ${rows} by ${day.servings} ${servings}.${extra ? ` ${extra}` : ""}`,
      tone: "success",
      ...keptActions,
    });
  };

  const swapDay = swapTarget ? view.days.find((day) => day.key === swapTarget.dayKey) : null;
  const daySwapDay = daySwapTarget ? view.days.find((day) => day.key === daySwapTarget) : null;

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
            Works offline. Assign food expiring in the next 7 days to days, add or remove rows by hand, adjust
            servings, swap meals, and copy the plan to next week.
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-canvas/50 px-2.5 py-1 text-[10.5px] font-bold uppercase tracking-[0.12em] text-muted">
          <Sparkles className="h-3.5 w-3.5 text-accent" strokeWidth={2} />
          Offline
        </span>
      </div>

      {view.expiring.length === 0 && !view.hasPlan && addCandidates.length === 0 ? (
        <div className="rounded-3xl border border-line bg-surface/60 p-5">
          <p className="text-sm font-semibold text-ink">No food expires in the next 7 days.</p>
          <p className="mt-1 text-sm leading-relaxed text-muted">
            Add a stocked Food item in Pantry first, then add it to a day by hand here.
          </p>
        </div>
      ) : (
        <div className="rounded-3xl border border-line bg-surface/75 p-4 shadow-card sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-ink">
                {view.expiring.length === 0
                  ? "No food expires in the next 7 days."
                  : `${view.expiring.length} ${view.expiring.length === 1 ? "row" : "rows"} expiring in the next 7 days`}
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-muted">
                {view.expiring.length === 0
                  ? "Add any stocked Food item and a day by hand below. Missing ingredients update with the plan."
                  : "Plan week assigns each row to its expiry day and adds every missing ingredient in one step."}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {view.hasPlan ? (
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={handleCopyNextWeek}
                  aria-label="Copy this week to next week"
                  className="h-11 shrink-0 px-3.5 text-xs"
                >
                  <Copy className="h-3.5 w-3.5" strokeWidth={2} />
                  Copy to next week
                </Button>
              ) : null}
              {view.expiring.length > 0 ? (
                <Button
                  type="button"
                  variant="primary"
                  size="sm"
                  onClick={handlePlan}
                  aria-label="Plan use-it-up week"
                  className="h-11 shrink-0 px-3.5 text-xs"
                >
                  <CalendarDays className="h-3.5 w-3.5" strokeWidth={2} />
                  Plan week &amp; add missing
                </Button>
              ) : null}
            </div>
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

          <div
            ref={addSectionRef}
            tabIndex={-1}
            data-week-plan-add
            className="mt-4 rounded-2xl border border-line bg-canvas/35 p-3.5 outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
              Add a row by hand
            </h3>
            {addCandidates.length > 0 ? (
              <>
                <p className="mt-1 text-[11px] leading-relaxed text-muted">
                  Pick any stocked Pantry food and a day in the next 7 days. Missing ingredients update with the
                  plan.
                </p>
                <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row sm:items-end">
                  <label className="min-w-0 flex-1 text-[11px] font-semibold text-muted">
                    Food
                    <select
                      ref={addFoodRef}
                      aria-label="Food to add to the plan"
                      value={addItemId}
                      onChange={(event) => setAddItemId(event.target.value)}
                      className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
                    >
                      <option value="">Choose food</option>
                      {addCandidates.map((candidate) => (
                        <option key={candidate.id} value={candidate.id}>
                          {candidate.title} · {candidate.detail}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="min-w-0 flex-1 text-[11px] font-semibold text-muted">
                    Day
                    <select
                      aria-label="Day for the added food"
                      value={addDayKey}
                      onChange={(event) => setAddDayKey(event.target.value)}
                      className="mt-1 h-11 w-full rounded-xl border border-line bg-surface px-2.5 text-xs font-semibold text-ink"
                    >
                      <option value="">Choose a day</option>
                      {view.days.map((day) => (
                        <option key={day.key} value={day.key}>
                          {day.weekday} {day.dateLabel}
                        </option>
                      ))}
                    </select>
                  </label>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={handleAddRow}
                    disabled={!addItemId || !addDayKey}
                    aria-label="Add row to plan"
                    className="h-11 shrink-0 px-3.5 text-xs"
                  >
                    <Plus className="h-3.5 w-3.5" strokeWidth={2} />
                    Add row
                  </Button>
                </div>
              </>
            ) : (
              <p className="mt-1 text-[11px] leading-relaxed text-muted">
                No stocked Pantry food is free to add. Every stocked item is already planned this week.
              </p>
            )}
          </div>

          {view.hasPlan ? (
            <>
              {view.nextWeek ? (
                <div
                  data-week-plan-next
                  className="mt-5 rounded-2xl border border-accent/20 bg-accent/[0.045] p-3.5"
                >
                  <p className="text-xs font-bold text-ink">
                    Next week is copied · {view.nextWeek.rangeLabel}
                  </p>
                  <p className="mt-1 text-[11px] leading-relaxed text-muted">
                    {view.nextWeek.assignedCount} {view.nextWeek.assignedCount === 1 ? "row" : "rows"} with
                    servings start when next week begins.
                  </p>
                  <ul className="mt-2 space-y-1">
                    {view.nextWeek.days
                      .filter((day) => day.items.length > 0)
                      .map((day) => (
                        <li key={day.key} className="text-[11px] leading-relaxed text-muted">
                          <span className="font-semibold text-ink">
                            {day.weekday} {day.dateLabel}:
                          </span>{" "}
                          {day.mealTitle} · {day.servings} {day.servings === 1 ? "serving" : "servings"}
                        </li>
                      ))}
                  </ul>
                </div>
              ) : null}

              <div className="mt-5">
                <h3 className="text-[10.5px] font-bold uppercase tracking-[0.16em] text-faint">
                  Week at a glance
                </h3>
                <ul aria-label="Week plan days" className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {view.days.map((day) => (
                    <li
                      key={day.key}
                      data-week-plan-day={day.key}
                      className="rounded-xl border border-line bg-canvas/45 p-3"
                      aria-label={`${day.weekday} ${day.dateLabel}`}
                    >
                      <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-accent">
                        {day.weekday} · {day.dateLabel}
                      </p>
                      {day.items.length > 0 ? (
                        <>
                          <p className="mt-1.5 text-xs font-semibold text-ink">{day.mealTitle}</p>
                          <ul
                            aria-label={`Planned food for ${day.weekday} ${day.dateLabel}`}
                            className="mt-1.5 space-y-1"
                          >
                            {day.items.map((item) => (
                              <li
                                key={item.id}
                                data-week-plan-row={item.id}
                                className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1"
                              >
                                <span className="min-w-0 break-words text-[11px] font-semibold text-muted">
                                  {item.title}
                                </span>
                                <span className="flex shrink-0 items-center gap-1">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setSwapTarget({
                                        itemId: item.id,
                                        title: item.title,
                                        dayKey: day.key,
                                        dayLabel: `${day.weekday} ${day.dateLabel}`,
                                      })
                                    }
                                    aria-label={`Swap ${item.title} on ${day.weekday} ${day.dateLabel}`}
                                    className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-accent/25 bg-canvas/30 px-2.5 text-[11px] font-bold text-accent transition hover:bg-accent/10 active:scale-95"
                                  >
                                    <ArrowLeftRight className="h-3 w-3" strokeWidth={2} />
                                    Swap
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      handleRemoveRow(item.id, item.title, `${day.weekday} ${day.dateLabel}`)
                                    }
                                    aria-label={`Remove ${item.title} from ${day.weekday} ${day.dateLabel}`}
                                    title="Remove from plan"
                                    className="inline-flex min-h-11 shrink-0 items-center gap-1 rounded-full border border-line bg-canvas/40 px-2.5 text-[11px] font-bold text-muted transition hover:border-danger/40 hover:text-danger active:scale-95"
                                  >
                                    <Trash2 className="h-3 w-3" strokeWidth={2} />
                                    Remove
                                  </button>
                                </span>
                              </li>
                            ))}
                          </ul>
                          <div
                            data-week-plan-servings={day.servings}
                            className="mt-2 flex flex-wrap items-center gap-1.5"
                          >
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleServings(day.key, -1)}
                                disabled={day.servings <= 1}
                                aria-label={`Fewer servings for ${day.weekday} ${day.dateLabel}`}
                                title="Fewer servings"
                                className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-canvas/40 text-muted transition hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                <Minus className="h-3.5 w-3.5" strokeWidth={2.2} />
                              </button>
                              <span
                                aria-live="polite"
                                className="min-w-[4.75rem] text-center text-[11px] font-semibold text-muted"
                              >
                                {day.servings} {day.servings === 1 ? "serving" : "servings"}
                              </span>
                              <button
                                type="button"
                                onClick={() => handleServings(day.key, 1)}
                                disabled={day.servings >= WEEK_PLAN_MAX_SERVINGS}
                                aria-label={`More servings for ${day.weekday} ${day.dateLabel}`}
                                title="More servings"
                                className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-canvas/40 text-muted transition hover:text-ink disabled:cursor-not-allowed disabled:opacity-35"
                              >
                                <Plus className="h-3.5 w-3.5" strokeWidth={2.2} />
                              </button>
                            </div>
                            <div className="ml-auto flex flex-wrap items-center gap-1.5">
                              <button
                                type="button"
                                onClick={() => handleCook(day.key)}
                                aria-label={`Mark ${day.weekday} ${day.dateLabel} cooked`}
                                title="Lower stock by servings and clear this day"
                                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-accent/25 bg-accent/[0.08] px-2.5 text-[11px] font-bold text-accent transition hover:border-accent/40 hover:bg-accent/[0.14] active:scale-95"
                              >
                                <ChefHat className="h-3 w-3" strokeWidth={2} />
                                Cooked
                              </button>
                              <button
                                type="button"
                                onClick={() => setDaySwapTarget(day.key)}
                                aria-label={`Swap ${day.weekday} ${day.dateLabel} with another day`}
                                className="inline-flex min-h-11 items-center gap-1 rounded-full border border-line bg-canvas/40 px-2.5 text-[11px] font-bold text-muted transition hover:text-ink active:scale-95"
                              >
                                <ArrowLeftRight className="h-3 w-3" strokeWidth={2} />
                                Swap day
                              </button>
                            </div>
                          </div>
                          {day.missingNeeds.length > 0 ? (
                            <p className="mt-1.5 flex flex-wrap gap-1.5">
                              {day.missingNeeds.map((need) => (
                                <span
                                  key={need.title}
                                  className="rounded-full border border-warn/30 bg-warn/10 px-2 py-0.5 text-[10px] font-semibold text-warn"
                                >
                                  Needs {missingNeedLabel(need)}
                                </span>
                              ))}
                            </p>
                          ) : null}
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
                    {view.missingNeeds.length > 0 ? (
                      <p className="mt-1 flex flex-wrap gap-1.5">
                        {view.missingNeeds.map((need) => (
                          <span
                            key={need.title}
                            className="rounded-full border border-accent/25 bg-accent/10 px-2.5 py-1 text-[11px] font-semibold text-accent"
                          >
                            {missingNeedLabel(need)}
                            {extraTitles.some((title) => titleHasIngredient(title, need.title))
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

      {swapTarget && swapDay ? (
        <WeekPlanItemSwapDialog
          key={`${swapTarget.itemId}-${swapTarget.dayKey}`}
          open
          itemTitle={swapTarget.title}
          dayLabel={swapTarget.dayLabel}
          candidates={replacementCandidates}
          otherDays={view.days
            .filter((day) => day.key !== swapTarget.dayKey)
            .map((day) => ({
              key: day.key,
              label: `${day.weekday} ${day.dateLabel}`,
              planned: day.items.length > 0,
            }))}
          onClose={() => setSwapTarget(null)}
          onReplace={handleReplaceItem}
          onMove={handleMoveRow}
        />
      ) : null}
      {daySwapTarget && daySwapDay ? (
        <WeekPlanDaySwapDialog
          key={daySwapTarget}
          open
          dayLabel={`${daySwapDay.weekday} ${daySwapDay.dateLabel}`}
          otherDays={view.days
            .filter((day) => day.key !== daySwapTarget)
            .map((day) => ({
              key: day.key,
              label: `${day.weekday} ${day.dateLabel}`,
              planned: day.items.length > 0,
            }))}
          onClose={() => setDaySwapTarget(null)}
          onSwap={handleSwapDays}
        />
      ) : null}
    </section>
  );
}
