import { describe, expect, it } from "vitest";
import {
  applyAddWeekPlanMissing,
  applyAssignWeekPlanItem,
  applyCopyWeekPlanToNextWeek,
  applyPlanUseItUpWeek,
  applyReplaceWeekPlanItem,
  applySetWeekPlanServings,
  applySwapWeekPlanDays,
  buildPantryWeekPlanView,
  isPantryWeekPlanChangeUsable,
  normalizePantryWeekPlan,
  parsePantryWeekPlan,
  serializePantryWeekPlan,
  suggestedWeekPlanDayKey,
  undoPantryWeekPlanChange,
  weekPlanChangeCounts,
  weekPlanDayKeys,
  weekPlanRowCount,
  weekPlanStartKey,
  type PantryWeekPlanData,
} from "../lib/pantry-week-plan";
import { addDays, toDateInputValue } from "../lib/dates";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);
const DAYS = weekPlanDayKeys(NOW);

function food(id: string, title: string, expiresInDays: number | null, overrides = {}) {
  return makeScenarioItem(NOW, {
    id,
    title,
    locationHint: "Cupboard",
    quantity: 1,
    unit: "box",
    expiresAt: expiresInDays === null ? null : addDays(NOW, expiresInDays).toISOString(),
    ...overrides,
  });
}

function makeData(overrides: Partial<PantryWeekPlanData> = {}): PantryWeekPlanData {
  return {
    items: [food("pasta", "Pasta", 2)],
    shoppingExtras: emptyShoppingExtras(),
    weekPlan: undefined,
    ...overrides,
  };
}

function makeIds() {
  let n = 0;
  return () => `extra-${++n}`;
}

describe("pantry week plan swaps, servings, and carry-forward", () => {
  it("swaps two planned days with their servings, refuses no-ops, and undoes in one step", () => {
    const pasta = food("pasta", "Pasta", 2);
    const bread = food("bread", "Bread", 4);
    const data = makeData({ items: [pasta, bread] });
    const planned = applyPlanUseItUpWeek(data, NOW, makeIds());
    if (!planned.ok) throw new Error("plan failed");
    const dayA = DAYS[2]!;
    const dayB = DAYS[4]!;
    expect(planned.data.weekPlan?.days[dayA]).toEqual(["pasta"]);
    expect(planned.data.weekPlan?.days[dayB]).toEqual(["bread"]);

    const servings = applySetWeekPlanServings(planned.data, dayA, 2, NOW, makeIds());
    if (!servings.ok) throw new Error("servings failed");
    const swapped = applySwapWeekPlanDays(servings.data, dayA, dayB, NOW);
    expect(swapped.ok).toBe(true);
    if (!swapped.ok) return;
    expect(swapped.data.weekPlan?.days[dayA]).toEqual(["bread"]);
    expect(swapped.data.weekPlan?.days[dayB]).toEqual(["pasta"]);
    expect(swapped.data.weekPlan?.servings).toEqual({ [dayB]: 2 });
    expect(swapped.data.shoppingExtras.extras.map((extra) => extra.title)).toEqual([
      "Pasta sauce",
      "Eggs",
    ]);
    expect(swapped.data.shoppingExtras.extras.map((extra) => extra.quantity)).toEqual([2, 1]);
    expect(swapped.data.items.map((item) => item.id)).toEqual(["pasta", "bread"]);
    expect(swapped.assignedCount).toBe(2);
    expect(swapped.addedCount).toBe(0);
    expect(isPantryWeekPlanChangeUsable(swapped.data, swapped.change)).toBe(true);
    expect(weekPlanChangeCounts(swapped.change)).toEqual({ rows: 2, extras: 0 });

    const undone = undoPantryWeekPlanChange(swapped.data, swapped.change);
    expect(undone.weekPlan).toEqual(servings.data.weekPlan);
    expect(undone.shoppingExtras).toEqual(servings.data.shoppingExtras);

    expect(applySwapWeekPlanDays(servings.data, dayA, dayA, NOW)).toEqual({
      ok: false,
      error: "Pick two different days to swap.",
    });
    expect(applySwapWeekPlanDays(servings.data, dayA, "2027-03-01", NOW)).toEqual({
      ok: false,
      error: "Pick two days in the next 7 days.",
    });
    expect(applySwapWeekPlanDays(servings.data, DAYS[0]!, DAYS[1]!, NOW)).toEqual({
      ok: false,
      error: "Both days are empty. Plan food before swapping.",
    });
  });

  it("moves a row into an empty day with its servings and scales plan-managed extras only", () => {
    const pasta = food("pasta", "Pasta", 2);
    const manual = {
      id: "manual-oil",
      title: "Olive oil",
      quantity: 1,
      unit: "bottle",
      createdAt: addDays(NOW, -1).toISOString(),
    };
    const data = makeData({ items: [pasta], shoppingExtras: { extras: [manual] } });
    const planned = applyPlanUseItUpWeek(data, NOW, makeIds());
    if (!planned.ok) throw new Error("plan failed");
    const timed = applySetWeekPlanServings(planned.data, DAYS[2]!, 3, NOW, makeIds());
    if (!timed.ok) throw new Error("servings failed");
    expect(timed.data.shoppingExtras.extras.find((extra) => extra.title === "Pasta sauce")?.quantity).toBe(3);
    expect(timed.data.shoppingExtras.extras.find((extra) => extra.id === "manual-oil")).toEqual(manual);

    const moved = applyAssignWeekPlanItem(timed.data, "pasta", DAYS[6]!, NOW, makeIds());
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.data.weekPlan?.days[DAYS[6]!]).toEqual(["pasta"]);
    expect(moved.data.weekPlan?.days[DAYS[2]!]).toBeUndefined();
    expect(moved.data.weekPlan?.servings).toEqual({ [DAYS[6]!]: 3 });
    expect(moved.data.shoppingExtras.extras.find((extra) => extra.title === "Pasta sauce")?.quantity).toBe(3);
    expect(moved.addedCount).toBe(0);
    expect(moved.updatedCount).toBe(0);
    expect(isPantryWeekPlanChangeUsable(moved.data, moved.change)).toBe(true);
    const undone = undoPantryWeekPlanChange(moved.data, moved.change);
    expect(undone.weekPlan).toEqual(timed.data.weekPlan);
    expect(undone.shoppingExtras).toEqual(timed.data.shoppingExtras);
  });

  it("scales missing ingredient needs and shopping amounts with servings, and refuses bad values", () => {
    const pasta = food("pasta", "Pasta", 2);
    const planned = applyPlanUseItUpWeek(makeData({ items: [pasta] }), NOW, makeIds());
    if (!planned.ok) throw new Error("plan failed");
    const dayKey = DAYS[2]!;
    expect(planned.data.shoppingExtras.extras[0]).toMatchObject({ title: "Pasta sauce", quantity: 1 });

    const scaled = applySetWeekPlanServings(planned.data, dayKey, 3, NOW, makeIds());
    expect(scaled.ok).toBe(true);
    if (!scaled.ok) return;
    expect(scaled.data.weekPlan?.servings).toEqual({ [dayKey]: 3 });
    expect(scaled.data.shoppingExtras.extras[0]).toMatchObject({ title: "Pasta sauce", quantity: 3 });
    expect(scaled.updatedCount).toBe(1);
    expect(scaled.addedCount).toBe(0);
    expect(scaled.change.updatedIngredients).toEqual(["Pasta sauce"]);
    expect(weekPlanChangeCounts(scaled.change)).toEqual({ rows: 1, extras: 1 });
    expect(isPantryWeekPlanChangeUsable(scaled.data, scaled.change)).toBe(true);

    const view = buildPantryWeekPlanView([pasta], scaled.data.weekPlan!, NOW);
    const day = view.days.find((entry) => entry.key === dayKey);
    expect(day?.servings).toBe(3);
    expect(day?.missing).toEqual(["Pasta sauce"]);
    expect(day?.missingNeeds).toEqual([{ title: "Pasta sauce", quantity: 3 }]);
    expect(view.missingNeeds).toEqual([{ title: "Pasta sauce", quantity: 3 }]);
    expect(view.missingIngredients).toEqual(["Pasta sauce"]);

    const lowered = applySetWeekPlanServings(scaled.data, dayKey, 1, NOW, makeIds());
    if (!lowered.ok) throw new Error("lower failed");
    expect(lowered.data.weekPlan?.servings).toBeUndefined();
    expect(lowered.data.shoppingExtras.extras[0]).toMatchObject({ title: "Pasta sauce", quantity: 1 });
    const undone = undoPantryWeekPlanChange(lowered.data, lowered.change);
    expect(undone.weekPlan).toEqual(scaled.data.weekPlan);
    expect(undone.shoppingExtras).toEqual(scaled.data.shoppingExtras);

    expect(applySetWeekPlanServings(planned.data, dayKey, 0, NOW, makeIds())).toEqual({
      ok: false,
      error: "Pick servings from 1 to 12.",
    });
    expect(applySetWeekPlanServings(planned.data, dayKey, 13, NOW, makeIds())).toEqual({
      ok: false,
      error: "Pick servings from 1 to 12.",
    });
    expect(applySetWeekPlanServings(planned.data, dayKey, 2.5, NOW, makeIds())).toEqual({
      ok: false,
      error: "Pick servings from 1 to 12.",
    });
    expect(applySetWeekPlanServings(planned.data, DAYS[0]!, 2, NOW, makeIds())).toEqual({
      ok: false,
      error: "Plan food on that day before changing servings.",
    });
    expect(applySetWeekPlanServings(planned.data, dayKey, 1, NOW, makeIds())).toEqual({
      ok: false,
      error: "That day already has 1 serving.",
    });
    expect(applySetWeekPlanServings(planned.data, "2027-03-01", 2, NOW, makeIds())).toEqual({
      ok: false,
      error: "Pick a day in the next 7 days.",
    });
  });

  it("adds missing ingredients with summed day amounts and tolerates manual extras that cover a need", () => {
    const pasta = food("pasta", "Pasta", 2);
    const bread = food("bread", "Bread", 2);
    const data = makeData({ items: [pasta, bread] });
    const planned = applyPlanUseItUpWeek(data, NOW, makeIds());
    if (!planned.ok) throw new Error("plan failed");
    const dayKey = DAYS[2]!;
    const scaled = applySetWeekPlanServings(planned.data, dayKey, 2, NOW, makeIds());
    if (!scaled.ok) throw new Error("servings failed");
    const view = buildPantryWeekPlanView([pasta, bread], scaled.data.weekPlan!, NOW);
    expect(view.missingNeeds).toEqual([
      { title: "Eggs", quantity: 2 },
      { title: "Pasta sauce", quantity: 2 },
    ]);
    expect(scaled.data.shoppingExtras.extras.map((extra) => [extra.title, extra.quantity])).toEqual([
      ["Eggs", 2],
      ["Pasta sauce", 2],
    ]);

    const manual = {
      id: "manual-eggs",
      title: "Eggs",
      quantity: 1,
      unit: null,
      createdAt: NOW.toISOString(),
    };
    const withManual = applySetWeekPlanServings(
      { ...scaled.data, shoppingExtras: { extras: [manual] } },
      dayKey,
      1,
      NOW,
      makeIds(),
    );
    if (!withManual.ok) throw new Error("manual failed");
    expect(withManual.data.shoppingExtras.extras.find((extra) => extra.id === "manual-eggs")).toEqual(manual);
    expect(withManual.data.shoppingExtras.extras.find((extra) => extra.title === "Pasta sauce")?.quantity).toBe(1);

    // With both missing ingredients already covered by hand, the add button has nothing to add.
    const onlyManual = makeData({ items: [pasta, bread], shoppingExtras: { extras: [manual] } });
    const manuallyPlanned = applyPlanUseItUpWeek(onlyManual, NOW, makeIds());
    if (!manuallyPlanned.ok) throw new Error("manual plan failed");
    expect(manuallyPlanned.data.shoppingExtras.extras.some((extra) => extra.title === "Eggs")).toBe(true);
    expect(applyAddWeekPlanMissing(manuallyPlanned.data, NOW, makeIds())).toEqual({
      ok: false,
      error: "No missing ingredients to add.",
    });
  });

  it("copies the active week and servings into next week, activates it later, and undoes once", () => {
    const pasta = food("pasta", "Pasta", 2);
    const planned = applyPlanUseItUpWeek(makeData({ items: [pasta] }), NOW, makeIds());
    if (!planned.ok) throw new Error("plan failed");
    const dayKey = DAYS[2]!;
    const scaled = applySetWeekPlanServings(planned.data, dayKey, 2, NOW, makeIds());
    if (!scaled.ok) throw new Error("servings failed");
    const extrasBefore = scaled.data.shoppingExtras;

    const copied = applyCopyWeekPlanToNextWeek(scaled.data, NOW);
    expect(copied.ok).toBe(true);
    if (!copied.ok) return;
    const nextNow = addDays(NOW, 7);
    const nextDayKeys = weekPlanDayKeys(nextNow);
    const nextStart = toDateInputValue(nextNow);
    expect(copied.assignedCount).toBe(1);
    expect(copied.addedCount).toBe(0);
    expect(copied.data.weekPlan?.startKey).toBe(weekPlanStartKey(NOW));
    expect(copied.data.weekPlan?.days[dayKey]).toEqual(["pasta"]);
    expect(copied.data.weekPlan?.servings).toEqual({ [dayKey]: 2 });
    expect(copied.data.weekPlan?.nextWeek).toEqual({
      startKey: nextStart,
      days: { [nextDayKeys[2]!]: ["pasta"] },
      servings: { [nextDayKeys[2]!]: 2 },
      addedExtras: ["extra-1"],
    });
    expect(copied.data.shoppingExtras).toEqual(extrasBefore);
    expect(weekPlanRowCount(copied.data.weekPlan!)).toBe(2);
    expect(isPantryWeekPlanChangeUsable(copied.data, copied.change)).toBe(true);

    const currentView = buildPantryWeekPlanView([pasta], copied.data.weekPlan!, NOW);
    expect(currentView.nextWeek?.startKey).toBe(nextStart);
    expect(currentView.nextWeek?.assignedCount).toBe(1);
    expect(currentView.nextWeek?.days[2]?.servings).toBe(2);
    expect(currentView.nextWeek?.days[2]?.mealTitle).toBe("Use-it-up Pasta");

    // On the first day of next week, the copied slice becomes the active plan.
    const nextView = buildPantryWeekPlanView([pasta], copied.data.weekPlan!, nextNow);
    expect(nextView.activePlan.startKey).toBe(nextStart);
    expect(nextView.hasPlan).toBe(true);
    expect(nextView.nextWeek).toBeNull();
    expect(nextView.days.find((day) => day.items.length > 0)?.items.map((item) => item.id)).toEqual([
      "pasta",
    ]);
    expect(nextView.days.find((day) => day.items.length > 0)?.servings).toBe(2);
    expect(nextView.missingNeeds).toEqual([{ title: "Pasta sauce", quantity: 2 }]);

    // Copying again from the promoted week replaces next week with the following week.
    const carriedAgain = applyCopyWeekPlanToNextWeek(copied.data, nextNow);
    expect(carriedAgain.ok).toBe(true);
    if (!carriedAgain.ok) return;
    const followingDayKeys = weekPlanDayKeys(addDays(nextNow, 7));
    expect(carriedAgain.data.weekPlan?.startKey).toBe(nextStart);
    expect(carriedAgain.data.weekPlan?.nextWeek?.startKey).toBe(toDateInputValue(addDays(nextNow, 7)));
    expect(carriedAgain.data.weekPlan?.nextWeek?.days[followingDayKeys[2]!]).toEqual(["pasta"]);
    expect(carriedAgain.data.weekPlan?.nextWeek?.servings).toEqual({ [followingDayKeys[2]!]: 2 });
    expect(carriedAgain.data.weekPlan?.nextWeek?.addedExtras).toEqual(["extra-1"]);

    expect(applyCopyWeekPlanToNextWeek(copied.data, NOW)).toEqual({
      ok: false,
      error: "Next week is already copied from this week.",
    });
    expect(applyCopyWeekPlanToNextWeek(makeData(), NOW)).toEqual({
      ok: false,
      error: "Plan some food before copying the week.",
    });

    const undone = undoPantryWeekPlanChange(copied.data, copied.change);
    expect(undone.weekPlan).toEqual(scaled.data.weekPlan);
    expect(undone.shoppingExtras).toEqual(extrasBefore);
  });

  it("keeps plan-managed extras refreshing after the copied next week becomes active", () => {
    const pasta = food("pasta", "Pasta", 2);
    const rice = food("rice", "Rice", null, { unit: "bag" });
    const planned = applyPlanUseItUpWeek(makeData({ items: [pasta, rice] }), NOW, makeIds());
    if (!planned.ok) throw new Error("plan failed");
    const dayKey = DAYS[2]!;
    const scaled = applySetWeekPlanServings(planned.data, dayKey, 2, NOW, makeIds());
    if (!scaled.ok) throw new Error("servings failed");
    const copied = applyCopyWeekPlanToNextWeek(scaled.data, NOW);
    if (!copied.ok) throw new Error("copy failed");
    const nextNow = addDays(NOW, 7);
    const nextDayKey = weekPlanDayKeys(nextNow)[2]!;

    const raised = applySetWeekPlanServings(copied.data, nextDayKey, 3, nextNow, makeIds());
    expect(raised.ok).toBe(true);
    if (!raised.ok) return;
    expect(raised.data.weekPlan?.startKey).toBe(weekPlanStartKey(nextNow));
    expect(raised.data.weekPlan?.servings).toEqual({ [nextDayKey]: 3 });
    expect(raised.data.weekPlan?.addedExtras).toEqual(["extra-1"]);
    expect(raised.data.weekPlan?.nextWeek).toBeUndefined();
    expect(raised.data.shoppingExtras.extras.map((extra) => [extra.title, extra.quantity])).toEqual([
      ["Pasta sauce", 3],
    ]);
    expect(raised.updatedCount).toBe(1);
    expect(isPantryWeekPlanChangeUsable(raised.data, raised.change)).toBe(true);
    const raisedUndone = undoPantryWeekPlanChange(raised.data, raised.change);
    expect(raisedUndone.weekPlan).toEqual(copied.data.weekPlan);
    expect(raisedUndone.shoppingExtras).toEqual(copied.data.shoppingExtras);

    const swapped = applyReplaceWeekPlanItem(copied.data, "pasta", "rice", nextNow, () => "next-swap");
    expect(swapped.ok).toBe(true);
    if (!swapped.ok) return;
    expect(swapped.data.weekPlan?.days[nextDayKey]).toEqual(["rice"]);
    expect(swapped.data.weekPlan?.addedExtras).toEqual(["next-swap"]);
    expect(swapped.data.shoppingExtras.extras.map((extra) => [extra.title, extra.quantity])).toEqual([
      ["Frozen vegetables", 2],
    ]);
    expect(swapped.addedCount).toBe(1);
    expect(swapped.removedCount).toBe(1);
    expect(swapped.change.removedIngredients).toEqual(["Pasta sauce"]);
    expect(isPantryWeekPlanChangeUsable(swapped.data, swapped.change)).toBe(true);
    const swappedUndone = undoPantryWeekPlanChange(swapped.data, swapped.change);
    expect(swappedUndone.weekPlan).toEqual(copied.data.weekPlan);
    expect(swappedUndone.shoppingExtras).toEqual(copied.data.shoppingExtras);
  });

  it("swaps a planned row for another stocked Pantry item and refreshes missing ingredients and extras", () => {
    const pasta = food("pasta", "Pasta", 2);
    const rice = food("rice", "Rice", null, { unit: "bag" });
    const planned = applyPlanUseItUpWeek(makeData({ items: [pasta, rice] }), NOW, makeIds());
    if (!planned.ok) throw new Error("plan failed");
    const dayKey = DAYS[2]!;
    expect(planned.data.shoppingExtras.extras.map((extra) => extra.title)).toEqual(["Pasta sauce"]);

    const swapped = applyReplaceWeekPlanItem(planned.data, "pasta", "rice", NOW, () => "swap-extra-1");
    expect(swapped.ok).toBe(true);
    if (!swapped.ok) return;
    expect(swapped.data.weekPlan?.days[dayKey]).toEqual(["rice"]);
    expect(swapped.data.shoppingExtras.extras.map((extra) => [extra.title, extra.quantity])).toEqual([
      ["Frozen vegetables", 1],
    ]);
    expect(swapped.addedCount).toBe(1);
    expect(swapped.removedCount).toBe(1);
    expect(swapped.change.addedIngredients).toEqual(["Frozen vegetables"]);
    expect(swapped.change.removedIngredients).toEqual(["Pasta sauce"]);
    expect(swapped.data.items.map((item) => [item.id, item.quantity])).toEqual([
      ["pasta", 1],
      ["rice", 1],
    ]);
    expect(isPantryWeekPlanChangeUsable(swapped.data, swapped.change)).toBe(true);
    expect(weekPlanChangeCounts(swapped.change)).toEqual({ rows: 1, extras: 2 });

    const view = buildPantryWeekPlanView(swapped.data.items, swapped.data.weekPlan!, NOW);
    expect(view.days.find((day) => day.key === dayKey)?.items.map((item) => item.id)).toEqual(["rice"]);
    expect(view.days.find((day) => day.key === dayKey)?.missingNeeds).toEqual([
      { title: "Frozen vegetables", quantity: 1 },
    ]);
    expect(view.expiring.map((item) => item.id)).toContain("pasta");
    expect(view.days.some((day) => day.items.some((item) => item.id === "pasta"))).toBe(false);

    const undone = undoPantryWeekPlanChange(swapped.data, swapped.change);
    expect(undone.weekPlan).toEqual(planned.data.weekPlan);
    expect(undone.shoppingExtras).toEqual(planned.data.shoppingExtras);

    expect(applyReplaceWeekPlanItem(planned.data, "pasta", "pasta", NOW, makeIds())).toEqual({
      ok: false,
      error: "Pick a different Pantry item.",
    });
    expect(applyReplaceWeekPlanItem(planned.data, "rice", "pasta", NOW, makeIds())).toEqual({
      ok: false,
      error: "Only planned food can be swapped.",
    });
    expect(
      applyReplaceWeekPlanItem(
        planned.data,
        "pasta",
        "missing",
        NOW,
        makeIds(),
      ),
    ).toEqual({ ok: false, error: "Pick a stocked Pantry food item." });

    const outOfStock = food("pasta-2", "Pasta two", 3, { quantity: 0 });
    expect(
      applyReplaceWeekPlanItem(
        { ...planned.data, items: [...planned.data.items, outOfStock] },
        "pasta",
        "pasta-2",
        NOW,
        makeIds(),
      ),
    ).toEqual({ ok: false, error: "Pick a stocked Pantry food item." });

    // A food already planned on another day is refused so no day gets the same row twice.
    const bread = food("bread", "Bread", 4);
    const twoDayPlan = applyPlanUseItUpWeek(makeData({ items: [pasta, bread] }), NOW, makeIds());
    if (!twoDayPlan.ok) throw new Error("two day plan failed");
    expect(applyReplaceWeekPlanItem(twoDayPlan.data, "pasta", "bread", NOW, makeIds())).toEqual({
      ok: false,
      error: "That food is already planned this week.",
    });
  });

  it("round-trips servings, managed extras, and the next-week copy, and ignores bad stored values", () => {
    const dayKey = DAYS[2]!;
    const plan = {
      version: 1 as const,
      startKey: weekPlanStartKey(NOW),
      days: { [dayKey]: ["pasta"] },
      servings: { [dayKey]: 2, [DAYS[0]!]: 1, [DAYS[1]!]: 99, [DAYS[3]!]: 2.5 },
      addedExtras: ["extra-1", "extra-1", "extra-2"],
      nextWeek: {
        startKey: toDateInputValue(addDays(NOW, 7)),
        days: { [dayKey]: ["pasta", "pasta"] },
        servings: { [dayKey]: 3 },
        addedExtras: ["next-1", "next-1", "next-2"],
      },
    };
    const normalized = normalizePantryWeekPlan(plan);
    expect(normalized).toEqual({
      version: 1,
      startKey: weekPlanStartKey(NOW),
      days: { [dayKey]: ["pasta"] },
      servings: { [dayKey]: 2 },
      addedExtras: ["extra-1", "extra-2"],
      nextWeek: {
        startKey: toDateInputValue(addDays(NOW, 7)),
        days: { [dayKey]: ["pasta"] },
        servings: { [dayKey]: 3 },
        addedExtras: ["next-1", "next-2"],
      },
    });
    expect(parsePantryWeekPlan(serializePantryWeekPlan(normalized))).toEqual(normalized);

    const legacy = { version: 1, startKey: weekPlanStartKey(NOW), days: { [dayKey]: ["pasta"] } };
    expect(parsePantryWeekPlan(JSON.stringify(legacy))).toEqual(legacy);

    const emptyNext = normalizePantryWeekPlan({
      ...legacy,
      nextWeek: { startKey: toDateInputValue(addDays(NOW, 7)), days: {}, servings: { [dayKey]: 2 } },
    });
    expect(emptyNext).toEqual(legacy);
    expect(suggestedWeekPlanDayKey(food("pasta", "Pasta", 2), NOW)).toBe(dayKey);
  });
});
