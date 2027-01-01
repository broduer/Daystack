import { describe, expect, it } from "vitest";
import {
  applyAddWeekPlanItem,
  applyPlanUseItUpWeek,
  applyRemoveWeekPlanItem,
  applySetWeekPlanServings,
  emptyPantryWeekPlan,
  isPantryWeekPlanChangeUsable,
  suggestedWeekPlanDayKey,
  undoPantryWeekPlanChange,
  weekPlanChangeCounts,
  weekPlanDayKeys,
  weekPlanRowCount,
  weekPlanStartKey,
  type PantryWeekPlanData,
} from "../lib/pantry-week-plan";
import { createPantryWeekPlanUndoRecord } from "../lib/kept-action-undo";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);
const DAY = 24 * 60 * 60 * 1000;

function makePasta(overrides = {}) {
  return makeScenarioItem(NOW, {
    id: "pasta",
    title: "Pasta",
    locationHint: "Cupboard",
    quantity: 1,
    unit: "box",
    expiresAt: new Date(NOW.getTime() + 2 * DAY).toISOString(),
    ...overrides,
  });
}

function makeRice(overrides = {}) {
  return makeScenarioItem(NOW, {
    id: "rice",
    title: "Rice",
    locationHint: "Cupboard",
    quantity: 2,
    unit: "bag",
    expiresAt: new Date(NOW.getTime() + 20 * DAY).toISOString(),
    ...overrides,
  });
}

function makeData(overrides: Partial<PantryWeekPlanData> = {}): PantryWeekPlanData {
  return {
    items: [makePasta(), makeRice()],
    shoppingExtras: emptyShoppingExtras(),
    weekPlan: emptyPantryWeekPlan(),
    itemHistory: [],
    ...overrides,
  };
}

describe("week plan add and remove rows by hand", () => {
  it("adds any stocked food row to a chosen day, refreshes extras, and undoes in one copy", () => {
    const data = makeData();
    const target = weekPlanDayKeys(NOW)[4]!;
    const outcome = applyAddWeekPlanItem(data, "rice", target, NOW, () => "extra-rice");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.data.weekPlan?.days[target]).toEqual(["rice"]);
    expect(outcome.data.shoppingExtras.extras.map((extra) => extra.title)).toEqual([
      "Frozen vegetables",
    ]);
    expect(outcome.addedCount).toBe(1);
    expect(outcome.removedCount).toBe(0);
    expect(weekPlanChangeCounts(outcome.change)).toEqual({ rows: 1, extras: 1 });
    expect(isPantryWeekPlanChangeUsable(outcome.data, outcome.change)).toBe(true);
    const record = createPantryWeekPlanUndoRecord({ change: outcome.change }, NOW);
    expect(record.title).toBe("Week plan (1 row, 1 extra)");

    const restored = undoPantryWeekPlanChange(outcome.data, outcome.change);
    expect(restored.weekPlan).toEqual(data.weekPlan);
    expect(restored.shoppingExtras).toEqual(data.shoppingExtras);
    expect(restored.items).toEqual(data.items);
  });

  it("adds to a day that already has a row and keeps the copied next week", () => {
    const planned = applyPlanUseItUpWeek(makeData(), NOW, () => "extra-1");
    if (!planned.ok) throw new Error("plan fixture failed");
    const startKey = weekPlanStartKey(NOW);
    const dayKey = suggestedWeekPlanDayKey(planned.data.items[0], NOW);

    // Copy the active week, then add rice to the same day by hand.
    const copied: PantryWeekPlanData = {
      ...planned.data,
      weekPlan: {
        ...(planned.data.weekPlan ?? emptyPantryWeekPlan()),
        nextWeek: {
          startKey: weekPlanStartKey(new Date(NOW.getTime() + 7 * DAY)),
          days: { [weekPlanDayKeys(new Date(NOW.getTime() + 7 * DAY))[0]!]: ["pasta"] },
        },
      },
    };
    const outcome = applyAddWeekPlanItem(copied, "rice", dayKey, NOW, () => "extra-rice");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.data.weekPlan?.startKey).toBe(startKey);
    expect(outcome.data.weekPlan?.days[dayKey]).toEqual(["pasta", "rice"]);
    expect(outcome.data.weekPlan?.nextWeek?.days).toEqual(copied.weekPlan?.nextWeek?.days);
    expect(outcome.data.shoppingExtras.extras.map((extra) => extra.title).sort()).toEqual([
      "Frozen vegetables",
      "Pasta sauce",
    ]);
    expect(weekPlanRowCount(outcome.data.weekPlan!)).toBe(3);

    const restored = undoPantryWeekPlanChange(outcome.data, outcome.change);
    expect(restored.weekPlan?.days[dayKey]).toEqual(["pasta"]);
    expect(restored.weekPlan?.nextWeek).toEqual(copied.weekPlan?.nextWeek);
  });

  it("refuses bad adds: missing food, non-stocked rows, bad day, planned rows, and a full day", () => {
    const data = makeData({
      items: [
        makePasta(),
        makeRice(),
        makeRice({ id: "rice-done", status: "done", quantity: 0 }),
        makeRice({ id: "rice-empty", quantity: 0 }),
        makeRice({ id: "bill", title: "Electric bill", category: "Money" }),
      ],
    });
    const days = weekPlanDayKeys(NOW);
    const planned = applyPlanUseItUpWeek(data, NOW, () => "extra-1");
    if (!planned.ok) throw new Error("plan fixture failed");
    const pastaDay = days.find((key) => planned.data.weekPlan?.days[key]?.includes("pasta"))!;

    expect(applyAddWeekPlanItem(data, "gone", days[0]!, NOW)).toEqual({
      ok: false,
      error: "Pick a stocked Pantry food item.",
    });
    expect(applyAddWeekPlanItem(data, "rice", "2027-02-01", NOW)).toEqual({
      ok: false,
      error: "Pick a day in the next 7 days.",
    });
    for (const badId of ["rice-done", "rice-empty", "bill"]) {
      expect(applyAddWeekPlanItem(data, badId, days[0]!, NOW)).toEqual({
        ok: false,
        error: "Pick a stocked Pantry food item.",
      });
    }
    expect(applyAddWeekPlanItem(planned.data, "pasta", pastaDay, NOW)).toEqual({
      ok: false,
      error: "This food is already planned for that day.",
    });
    const otherDay = days.find((key) => key !== pastaDay)!;
    expect(applyAddWeekPlanItem(planned.data, "pasta", otherDay, NOW)).toEqual({
      ok: false,
      error: "This food is already planned this week.",
    });

    const fullDayIds = Array.from({ length: 50 }, (_, index) => `filler-${index}`);
    const full: PantryWeekPlanData = {
      ...data,
      weekPlan: {
        version: 1,
        startKey: weekPlanStartKey(NOW),
        days: { [days[1]!]: fullDayIds },
      },
    };
    expect(applyAddWeekPlanItem(full, "rice", days[1]!, NOW)).toEqual({
      ok: false,
      error: "That day already has 50 planned rows. Pick another day.",
    });
  });

  it("removes a row, keeps its siblings, drops an empty day's servings, refreshes extras, and undoes", () => {
    const planned = applyPlanUseItUpWeek(makeData(), NOW, () => "extra-1");
    if (!planned.ok) throw new Error("plan fixture failed");
    const dayKey = suggestedWeekPlanDayKey(planned.data.items[0], NOW);
    const added = applyAddWeekPlanItem(planned.data, "rice", dayKey, NOW, () => "extra-rice");
    if (!added.ok) throw new Error("add fixture failed");
    const scaled = applySetWeekPlanServings(added.data, dayKey, 2, NOW, () => "unused");
    if (!scaled.ok) throw new Error("servings fixture failed");

    expect(scaled.data.weekPlan?.days[dayKey]).toEqual(["pasta", "rice"]);
    expect(scaled.data.weekPlan?.servings).toEqual({ [dayKey]: 2 });

    const removed = applyRemoveWeekPlanItem(scaled.data, "rice", NOW, () => "unused");
    expect(removed.ok).toBe(true);
    if (!removed.ok) return;
    expect(removed.data.weekPlan?.days[dayKey]).toEqual(["pasta"]);
    expect(removed.data.weekPlan?.servings).toEqual({ [dayKey]: 2 });
    expect(removed.data.shoppingExtras.extras.some((extra) => extra.title === "Frozen vegetables")).toBe(false);
    expect(removed.data.shoppingExtras.extras.some((extra) => extra.title === "Pasta sauce")).toBe(true);
    expect(removed.removedCount).toBe(1);
    expect(isPantryWeekPlanChangeUsable(removed.data, removed.change)).toBe(true);
    expect(undoPantryWeekPlanChange(removed.data, removed.change).weekPlan).toEqual(scaled.data.weekPlan);
    expect(undoPantryWeekPlanChange(removed.data, removed.change).shoppingExtras).toEqual(
      scaled.data.shoppingExtras,
    );

    // Removing the last row of a day clears the day and its servings.
    const lastRemoved = applyRemoveWeekPlanItem(removed.data, "pasta", NOW, () => "unused");
    expect(lastRemoved.ok).toBe(true);
    if (!lastRemoved.ok) return;
    expect(lastRemoved.data.weekPlan?.days[dayKey]).toBeUndefined();
    expect(lastRemoved.data.weekPlan?.servings).toBeUndefined();
    expect(lastRemoved.data.shoppingExtras.extras).toEqual([]);
    expect(undoPantryWeekPlanChange(lastRemoved.data, lastRemoved.change).weekPlan).toEqual(
      removed.data.weekPlan,
    );
  });

  it("refuses removing food that is not planned and reports counts for the plan", () => {
    const data = makeData();
    expect(applyRemoveWeekPlanItem(data, "rice", NOW)).toEqual({
      ok: false,
      error: "Only planned food can be removed.",
    });
    const target = weekPlanDayKeys(NOW)[2]!;
    const added = applyAddWeekPlanItem(data, "rice", target, NOW, () => "extra-rice");
    if (!added.ok) throw new Error("add failed");
    expect(weekPlanChangeCounts(added.change)).toEqual({ rows: 1, extras: 1 });
    const removed = applyRemoveWeekPlanItem(added.data, "rice", NOW);
    if (!removed.ok) throw new Error("remove failed");
    expect(weekPlanChangeCounts(removed.change)).toEqual({ rows: 0, extras: 1 });
    expect(removed.assignedCount).toBe(0);
  });
});
