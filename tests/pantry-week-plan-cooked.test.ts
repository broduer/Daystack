import { describe, expect, it } from "vitest";
import {
  applyCookWeekPlanDay,
  applyPlanUseItUpWeek,
  applySetWeekPlanServings,
  emptyPantryWeekPlan,
  isPantryWeekPlanChangeUsable,
  suggestedWeekPlanDayKey,
  undoPantryWeekPlanChange,
  weekPlanChangeCounts,
  weekPlanDayKeys,
  weekPlanStartKey,
  type PantryWeekPlan,
  type PantryWeekPlanData,
} from "../lib/pantry-week-plan";
import {
  createPantryWeekPlanUndoRecord,
  pantryWeekPlanUndoStore,
} from "../lib/kept-action-undo";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { buildPantryHistoryEntry } from "../lib/item-history";
import { emptyRestockState } from "../lib/pantry";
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

function makeBread(overrides = {}) {
  return makeScenarioItem(NOW, {
    id: "bread",
    title: "Bread",
    locationHint: "Cupboard",
    quantity: 3,
    unit: "loaf",
    expiresAt: new Date(NOW.getTime() + 2 * DAY).toISOString(),
    ...overrides,
  });
}

/** Builds a planned day with servings and matching plan-managed extras. */
function plannedDay(itemOverrides: { pasta?: Partial<ReturnType<typeof makePasta>>; bread?: Partial<ReturnType<typeof makeBread>> } = {}) {
  let nextId = 0;
  const base: PantryWeekPlanData = {
    items: [makePasta(itemOverrides.pasta), makeBread(itemOverrides.bread)],
    shoppingExtras: emptyShoppingExtras(),
    weekPlan: emptyPantryWeekPlan(),
    itemHistory: [],
    restockState: emptyRestockState(),
  };
  const planned = applyPlanUseItUpWeek(base, NOW, () => `extra-${++nextId}`);
  if (!planned.ok) throw new Error(`plan fixture failed: ${planned.error}`);
  const dayKey = suggestedWeekPlanDayKey(planned.data.items[0], NOW);
  const scaled = applySetWeekPlanServings(planned.data, dayKey, 2, NOW, () => `extra-${++nextId}`);
  if (!scaled.ok) throw new Error(`servings fixture failed: ${scaled.error}`);
  return { data: scaled.data, dayKey, before: scaled.data };
}

describe("week plan Cooked drawdown", () => {
  it("lowers each stocked row by servings, logs Used history, clears the day, and refreshes extras", () => {
    const { data, dayKey } = plannedDay();
    expect(data.shoppingExtras.extras.map((extra) => [extra.title, extra.quantity])).toEqual([
      ["Eggs", 2],
      ["Pasta sauce", 2],
    ]);
    expect(data.weekPlan?.servings).toEqual({ [dayKey]: 2 });
    let cookId = 0;
    const outcome = applyCookWeekPlanDay(data, dayKey, NOW, () => `cook-${++cookId}`);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;

    expect(outcome.cookedCount).toBe(2);
    expect(outcome.assignedCount).toBe(0);
    expect(outcome.data.items.find((item) => item.id === "pasta")?.quantity).toBe(0);
    expect(outcome.data.items.find((item) => item.id === "bread")?.quantity).toBe(1);
    expect(outcome.data.weekPlan?.days[dayKey]).toBeUndefined();
    expect(outcome.data.weekPlan?.servings).toBeUndefined();
    expect(outcome.data.shoppingExtras.extras).toEqual([]);

    const history = outcome.data.itemHistory ?? [];
    expect(history).toHaveLength(2);
    const pastaHistory = history.find((entry) => entry.itemId === "pasta")!;
    expect(pastaHistory).toMatchObject({
      kind: "used",
      quantityBefore: 1,
      quantityAfter: 0,
      unit: "box",
      expiryBefore: data.items[0].expiresAt,
      expiryAfter: data.items[0].expiresAt,
      changedAt: NOW.toISOString(),
    });
    const breadHistory = history.find((entry) => entry.itemId === "bread")!;
    expect(breadHistory).toMatchObject({
      kind: "used",
      quantityBefore: 3,
      quantityAfter: 1,
      unit: "loaf",
    });

    expect(outcome.change.cooked).toBe(2);
    expect(outcome.change.itemsBefore).toEqual(data.items);
    expect(outcome.change.itemsAfter).toEqual(outcome.data.items);
    expect(outcome.change.historyBefore).toEqual([]);
    expect(outcome.change.historyAfter).toEqual(history);
    expect(outcome.change.removedIngredients).toEqual(["Eggs", "Pasta sauce"]);
    expect(outcome.change.addedIngredients).toEqual([]);
    expect(weekPlanChangeCounts(outcome.change)).toEqual({ rows: 0, extras: 2, cooked: 2 });

    const record = createPantryWeekPlanUndoRecord({ change: outcome.change }, NOW);
    expect(record.title).toBe("Cooked day (2 rows, 2 extras)");
    expect(isPantryWeekPlanChangeUsable(outcome.data, outcome.change)).toBe(true);

    // One Undo puts stock, history, plan, and shopping extras back together.
    const restored = undoPantryWeekPlanChange(outcome.data, outcome.change);
    expect(restored.items).toEqual(data.items);
    expect(restored.itemHistory).toEqual([]);
    expect(restored.weekPlan).toEqual(data.weekPlan);
    expect(restored.shoppingExtras).toEqual(data.shoppingExtras);
  });

  it("floors stock at zero and keeps the copied next week", () => {
    const startKey = weekPlanStartKey(NOW);
    const dayKey = weekPlanDayKeys(NOW)[1]!;
    const nextDayKey = weekPlanDayKeys(new Date(NOW.getTime() + 7 * DAY))[0]!;
    const nextWeek = {
      startKey: weekPlanStartKey(new Date(NOW.getTime() + 7 * DAY)),
      days: { [nextDayKey]: ["bread"] },
      servings: { [nextDayKey]: 3 },
    };
    const plan: PantryWeekPlan = {
      version: 1,
      startKey,
      days: { [dayKey]: ["bread"] },
      servings: { [dayKey]: 3 },
      nextWeek,
    };
    const bread = makeBread({ quantity: 1 });
    const data: PantryWeekPlanData = {
      items: [bread],
      shoppingExtras: emptyShoppingExtras(),
      weekPlan: plan,
      itemHistory: [],
    };
    const outcome = applyCookWeekPlanDay(data, dayKey, NOW, () => "cook-zero");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.data.items[0].quantity).toBe(0);
    expect(outcome.data.itemHistory?.[0]).toMatchObject({
      kind: "used",
      quantityBefore: 1,
      quantityAfter: 0,
    });
    expect(outcome.data.weekPlan?.days[dayKey]).toBeUndefined();
    expect(outcome.data.weekPlan?.servings).toBeUndefined();
    expect(outcome.data.weekPlan?.nextWeek).toEqual(nextWeek);
    expect(outcome.change.planAfter.nextWeek).toEqual(nextWeek);
    expect(outcome.change.cooked).toBe(1);
  });

  it("refuses a day outside the week, an empty day, and a day with no stocked food", () => {
    const bread = makeBread();
    const dayKey = weekPlanDayKeys(NOW)[1]!;
    const data: PantryWeekPlanData = {
      items: [bread],
      shoppingExtras: emptyShoppingExtras(),
      weekPlan: { version: 1, startKey: weekPlanStartKey(NOW), days: { [dayKey]: ["bread", "gone"] } },
      itemHistory: [],
    };
    expect(applyCookWeekPlanDay(data, "2026-12-01", NOW)).toEqual({
      ok: false,
      error: "Pick a day in the next 7 days.",
    });
    expect(
      applyCookWeekPlanDay(data, weekPlanDayKeys(NOW)[3]!, NOW),
    ).toEqual({
      ok: false,
      error: "Nothing planned on that day to cook.",
    });
    const outOfStock: PantryWeekPlanData = {
      ...data,
      items: [{ ...bread, quantity: 0 }],
    };
    expect(applyCookWeekPlanDay(outOfStock, dayKey, NOW)).toEqual({
      ok: false,
      error: "No stocked food planned on that day to cook.",
    });
  });

  it("refuses the kept copy after stock, history, or plan changes", () => {
    const { data, dayKey } = plannedDay();
    const outcome = applyCookWeekPlanDay(data, dayKey, NOW, () => "cook-check");
    if (!outcome.ok) throw new Error("cook failed");
    expect(isPantryWeekPlanChangeUsable(outcome.data, outcome.change)).toBe(true);

    const stockChanged = {
      ...outcome.data,
      items: outcome.data.items.map((item) =>
        item.id === "bread" ? { ...item, quantity: 5 } : item,
      ),
    };
    expect(isPantryWeekPlanChangeUsable(stockChanged, outcome.change)).toBe(false);

    const historyChanged = {
      ...outcome.data,
      itemHistory: (outcome.data.itemHistory ?? []).slice(1),
    };
    expect(isPantryWeekPlanChangeUsable(historyChanged, outcome.change)).toBe(false);

    const planChanged = {
      ...outcome.data,
      weekPlan: {
        ...(outcome.data.weekPlan ?? emptyPantryWeekPlan()),
        days: { [dayKey]: ["pasta"] },
      },
    };
    expect(isPantryWeekPlanChangeUsable(planChanged, outcome.change)).toBe(false);
  });

  it("keeps Cooked Undo usable after an unrelated Pantry stock or history change", () => {
    const { data, dayKey } = plannedDay();
    const outcome = applyCookWeekPlanDay(data, dayKey, NOW, () => "cook-scope");
    if (!outcome.ok) throw new Error("cook failed");
    const other = makeScenarioItem(NOW, {
      id: "rice",
      title: "Rice",
      quantity: 2,
      unit: "bag",
      expiresAt: new Date(NOW.getTime() + 20 * DAY).toISOString(),
    });
    const unrelatedHistory = buildPantryHistoryEntry(
      "stock-edit",
      { ...other, quantity: 1 },
      other,
      new Date(NOW.getTime() + 60_000).toISOString(),
      "later-history",
    );
    const changed = {
      ...outcome.data,
      items: [...outcome.data.items.map((item) => (item.id === "rice" ? { ...item, quantity: 2 } : item)), other],
      itemHistory: [...(outcome.data.itemHistory ?? []), unrelatedHistory],
    };
    expect(isPantryWeekPlanChangeUsable(changed, outcome.change)).toBe(true);
    const restored = undoPantryWeekPlanChange(changed, outcome.change);
    expect(restored.items.find((item) => item.id === "pasta")?.quantity).toBe(1);
    expect(restored.items.find((item) => item.id === "bread")?.quantity).toBe(3);
    expect(restored.items.find((item) => item.id === "rice")?.quantity).toBe(2);
    expect(restored.itemHistory).toEqual([unrelatedHistory]);
    expect(restored.weekPlan).toEqual(data.weekPlan);
    expect(restored.shoppingExtras).toEqual(data.shoppingExtras);
  });

  it("preserves later changes to existing unrelated items when undoing Cooked", () => {
    const { data, dayKey } = plannedDay();
    const rice = makeScenarioItem(NOW, {
      id: "rice",
      title: "Rice",
      quantity: 4,
      expiresAt: new Date(NOW.getTime() + 20 * DAY).toISOString(),
    });
    const outcome = applyCookWeekPlanDay({ ...data, items: [...data.items, rice] }, dayKey, NOW, () => "cook-rice");
    if (!outcome.ok) throw new Error("cook failed");
    const changed = {
      ...outcome.data,
      items: outcome.data.items.map((item) => item.id === "rice" ? { ...item, quantity: 7 } : item),
    };
    expect(isPantryWeekPlanChangeUsable(changed, outcome.change)).toBe(true);
    const restored = undoPantryWeekPlanChange(changed, outcome.change);
    expect(restored.items.find((item) => item.id === "rice")?.quantity).toBe(7);
    expect(restored.items.find((item) => item.id === "pasta")?.quantity).toBe(1);
  });

  it("keeps cooked stock and history through the kept action store round trip", () => {
    const { data, dayKey } = plannedDay();
    const outcome = applyCookWeekPlanDay(data, dayKey, NOW, () => "cook-store");
    if (!outcome.ok) throw new Error("cook failed");
    const record = createPantryWeekPlanUndoRecord({ change: outcome.change }, NOW);
    const raw = pantryWeekPlanUndoStore.serialize(record);
    const parsed = pantryWeekPlanUndoStore.parse(raw, NOW);
    expect(parsed).not.toBeNull();
    expect(parsed?.payload.change.cooked).toBe(2);
    expect(parsed?.payload.change.itemsBefore).toEqual(outcome.change.itemsBefore);
    expect(parsed?.payload.change.itemsAfter).toEqual(outcome.change.itemsAfter);
    expect(parsed?.payload.change.historyBefore).toEqual([]);
    expect(parsed?.payload.change.historyAfter).toEqual(outcome.change.historyAfter);
    expect(parsed?.title).toBe("Cooked day (2 rows, 2 extras)");
  });
});
