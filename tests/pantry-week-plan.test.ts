import { describe, expect, expectTypeOf, it } from "vitest";
import {
  applyAddWeekPlanMissing,
  applyAssignWeekPlanItem,
  applyPlanUseItUpWeek,
  autoAssignWeekPlan,
  buildPantryWeekPlanView,
  emptyPantryWeekPlan,
  isPantryWeekPlanChangeUsable,
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  pantryWeekPlanBackupSchema,
  pantryWeekPlanUndoSchema,
  parsePantryWeekPlan,
  serializePantryWeekPlan,
  suggestedWeekPlanDayKey,
  titleHasIngredient,
  undoPantryWeekPlanChange,
  weekPlanChangeCounts,
  weekPlanDayKeys,
  weekPlanExpiringItems,
  weekPlanRowCount,
  weekPlanStartKey,
  type PantryWeekPlanData,
} from "../lib/pantry-week-plan";
import { createPantryWeekPlanUndoRecord, pantryWeekPlanUndoStore } from "../lib/kept-action-undo";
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

function makeData(overrides: Partial<PantryWeekPlanData> = {}): PantryWeekPlanData {
  return {
    items: [makePasta()],
    shoppingExtras: emptyShoppingExtras(),
    weekPlan: emptyPantryWeekPlan(),
    ...overrides,
  };
}

describe("pantry use-it-up week plan", () => {
  it("requires an ID maker when assigning food", () => {
    expectTypeOf<Parameters<typeof applyAssignWeekPlanItem>["length"]>().toEqualTypeOf<5>();
  });

  it("uses distinct IDs for missing extras when assigning food", () => {
    const pasta = makePasta();
    const bread = makePasta({ id: "bread", title: "Bread" });
    let nextId = 0;
    const makeId = () => `extra-${++nextId}`;
    const data = makeData({ items: [pasta, bread] });
    const first = applyAssignWeekPlanItem(data, "pasta", weekPlanDayKeys(NOW)[0]!, NOW, makeId);
    if (!first.ok) throw new Error("first assignment failed");
    const second = applyAssignWeekPlanItem(first.data, "bread", weekPlanDayKeys(NOW)[1]!, NOW, makeId);
    if (!second.ok) throw new Error("second assignment failed");
    expect(second.data.shoppingExtras.extras.map((extra) => [extra.id, extra.title])).toEqual([
      ["extra-1", "Pasta sauce"],
      ["extra-2", "Eggs"],
    ]);
    expect(undoPantryWeekPlanChange(second.data, second.change).shoppingExtras).toEqual(first.data.shoppingExtras);
  });

  it("finds stocked food expiring in the next 7 days, including overdue rows", () => {
    const overdue = makePasta({
      id: "yogurt",
      title: "Yogurt",
      expiresAt: new Date(NOW.getTime() - DAY).toISOString(),
    });
    const later = makePasta({
      id: "rice",
      title: "Rice",
      expiresAt: new Date(NOW.getTime() + 9 * DAY).toISOString(),
    });
    const noDate = makePasta({ id: "flour", title: "Flour", expiresAt: null });
    const out = makePasta({
      id: "sauce",
      title: "Sauce",
      quantity: 0,
      expiresAt: new Date(NOW.getTime() + DAY).toISOString(),
    });
    const done = makePasta({
      id: "done",
      title: "Done food",
      status: "done",
      completedAt: NOW.toISOString(),
    });
    const bill = makePasta({
      id: "bill",
      title: "Pasta bill",
      category: "Money",
      expiresAt: new Date(NOW.getTime() + DAY).toISOString(),
    });

    const expiring = weekPlanExpiringItems(
      [makePasta(), overdue, later, noDate, out, done, bill],
      NOW,
    );
    expect(expiring.map((item) => item.id)).toEqual(["yogurt", "pasta"]);
  });

  it("auto-assigns each row to its expiry day and builds the week view", () => {
    const pasta = makePasta();
    const plan = autoAssignWeekPlan([pasta], NOW);
    expect(plan.startKey).toBe(weekPlanStartKey(NOW));
    expect(plan.days[suggestedWeekPlanDayKey(pasta, NOW)]).toEqual(["pasta"]);
    expect(weekPlanRowCount(plan)).toBe(1);

    const view = buildPantryWeekPlanView([pasta], plan, NOW);
    expect(view.hasPlan).toBe(true);
    expect(view.assignedCount).toBe(1);
    expect(view.expiring.map((item) => item.id)).toEqual(["pasta"]);
    expect(view.missingIngredients).toEqual(["Pasta sauce"]);
    const day = view.days.find((entry) => entry.items.length > 0);
    expect(day?.items.map((item) => item.id)).toEqual(["pasta"]);
    expect(day?.mealTitle).toBe("Use-it-up Pasta");
    expect(day?.missing).toEqual(["Pasta sauce"]);
    expect(view.days).toHaveLength(7);
  });

  it("plans the week and adds missing ingredients as manual shopping extras", () => {
    const data = makeData();
    let nextId = 0;
    const outcome = applyPlanUseItUpWeek(data, NOW, () => `extra-${++nextId}`);
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.assignedCount).toBe(1);
    expect(outcome.addedCount).toBe(1);
    expect(outcome.data.shoppingExtras.extras.map((extra) => extra.title)).toEqual([
      "Pasta sauce",
    ]);
    expect(outcome.change.planBefore).toEqual(emptyPantryWeekPlan());
    expect(outcome.change.planAfter.days[suggestedWeekPlanDayKey(data.items[0], NOW)]).toEqual([
      "pasta",
    ]);
    expect(outcome.change.extrasBefore).toEqual([]);
    expect(outcome.change.extrasAfter.map((extra) => extra.title)).toEqual(["Pasta sauce"]);
    expect(outcome.change.addedIngredients).toEqual(["Pasta sauce"]);
    expect(isPantryWeekPlanChangeUsable(outcome.data, outcome.change)).toBe(true);
    expect(weekPlanChangeCounts(outcome.change)).toEqual({ rows: 1, extras: 1 });

    const record = createPantryWeekPlanUndoRecord({ change: outcome.change }, NOW);
    expect(record.title).toBe("Week plan (1 row, 1 extra)");
    const again = applyPlanUseItUpWeek(outcome.data, NOW, () => "unused");
    expect(again).toEqual({ ok: false, error: "The week plan is already up to date." });
    // A repeat tap does not replace the working copy with an empty change.
    expect(isPantryWeekPlanChangeUsable(outcome.data, outcome.change)).toBe(true);
    expect(weekPlanChangeCounts(outcome.change)).toEqual({ rows: 1, extras: 1 });
  });

  it("refuses to plan when no food expires in the next 7 days", () => {
    const data = makeData({ items: [makePasta({ expiresAt: null })] });
    expect(applyPlanUseItUpWeek(data, NOW, () => "unused")).toEqual({
      ok: false,
      error: "No food expires in the next 7 days.",
    });
  });

  it("reassigns one row to another day and refuses same-day or out-of-range picks", () => {
    const pasta = makePasta();
    const data = makeData({ items: [pasta] });
    const days = weekPlanDayKeys(NOW);
    const first = applyPlanUseItUpWeek(data, NOW, () => "extra-1");
    if (!first.ok) throw new Error("plan failed");
    const target = days[6]!;
    const moved = applyAssignWeekPlanItem(first.data, "pasta", target, NOW, () => "extra-2");
    expect(moved.ok).toBe(true);
    if (!moved.ok) return;
    expect(moved.data.weekPlan?.days[target]).toEqual(["pasta"]);
    expect(Object.values(moved.data.weekPlan?.days ?? {}).flat()).toEqual(["pasta"]);
    expect(moved.addedCount).toBe(0);
    expect(isPantryWeekPlanChangeUsable(moved.data, moved.change)).toBe(true);

    expect(applyAssignWeekPlanItem(moved.data, "pasta", target, NOW, () => "extra-2")).toEqual({
      ok: false,
      error: "This food is already planned for that day.",
    });
    expect(applyAssignWeekPlanItem(moved.data, "pasta", "2027-02-01", NOW, () => "extra-2")).toEqual({
      ok: false,
      error: "Pick a day in the next 7 days.",
    });
    expect(
      applyAssignWeekPlanItem(
        makeData({ items: [makePasta({ expiresAt: null })] }),
        "pasta",
        target,
        NOW,
        () => "extra-2",
      ),
    ).toEqual({
      ok: false,
      error: "Only food expiring in the next 7 days can be planned.",
    });
  });

  it("adds missing ingredients later and refuses when there is nothing to add", () => {
    const pasta = makePasta();
    const data = makeData({ items: [pasta] });
    expect(applyAddWeekPlanMissing(data, NOW, () => "unused")).toEqual({
      ok: false,
      error: "Assign food to a day first.",
    });
    const plan = autoAssignWeekPlan([pasta], NOW);
    const planned = { ...data, weekPlan: plan };
    const added = applyAddWeekPlanMissing(planned, NOW, () => "extra-1");
    expect(added.ok).toBe(true);
    if (!added.ok) return;
    expect(added.addedCount).toBe(1);
    expect(added.data.shoppingExtras.extras.map((extra) => extra.title)).toEqual([
      "Pasta sauce",
    ]);
    expect(applyAddWeekPlanMissing(added.data, NOW, () => "extra-2")).toEqual({
      ok: false,
      error: "No missing ingredients to add.",
    });
  });

  it("ignores an ingredient the pantry already has", () => {
    const pasta = makePasta();
    const sauce = makePasta({
      id: "sauce",
      title: "Pasta sauce",
      expiresAt: new Date(NOW.getTime() + 20 * DAY).toISOString(),
    });
    const data = makeData({ items: [pasta, sauce] });
    const outcome = applyPlanUseItUpWeek(data, NOW, () => "extra-1");
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.addedCount).toBe(0);
    expect(outcome.data.shoppingExtras.extras).toEqual([]);
  });

  it("refuses a day that is already full instead of reporting a false success", () => {
    const pasta = makePasta();
    const target = weekPlanDayKeys(NOW)[1]!;
    const fullDayIds = Array.from({ length: 50 }, (_, i) => `filler-${i}`);
    const data = makeData({
      items: [pasta],
      weekPlan: {
        version: 1,
        startKey: weekPlanStartKey(NOW),
        days: { [target]: fullDayIds },
      },
    });
    expect(applyAssignWeekPlanItem(data, "pasta", target, NOW, () => "extra-1")).toEqual({
      ok: false,
      error: "That day already has 50 planned rows. Pick another day.",
    });
  });

  it("undoes one change back to the prior plan and shopping extras", () => {
    const pasta = makePasta();
    const data = makeData({ items: [pasta] });
    const first = applyPlanUseItUpWeek(data, NOW, () => "extra-1");
    if (!first.ok) throw new Error("plan failed");
    const target = weekPlanDayKeys(NOW)[6]!;
    const second = applyAssignWeekPlanItem(first.data, "pasta", target, NOW, () => "extra-2");
    if (!second.ok) throw new Error("assign failed");
    expect(isPantryWeekPlanChangeUsable(first.data, second.change)).toBe(false);

    const undone = undoPantryWeekPlanChange(second.data, second.change);
    expect(undone.weekPlan).toEqual(first.data.weekPlan);
    expect(undone.shoppingExtras).toEqual(first.data.shoppingExtras);
    const undoneAll = undoPantryWeekPlanChange(undone, first.change);
    expect(undoneAll.weekPlan).toEqual(emptyPantryWeekPlan());
    expect(undoneAll.shoppingExtras).toEqual(emptyShoppingExtras());
  });

  it("keeps older Undo records and copied weeks while preserving date validation", () => {
    const plan = {
      version: 1 as const,
      startKey: weekPlanStartKey(NOW),
      days: { [weekPlanDayKeys(NOW)[0]!]: ["pasta"] },
      nextWeek: { startKey: "2027-01-06", days: { "2027-01-06": ["pasta"] }, addedExtras: ["extra-1"] },
    };
    const raw = JSON.stringify({
      version: 1,
      savedAt: NOW.toISOString(),
      title: "Week plan",
      payload: { change: { planBefore: emptyPantryWeekPlan(), planAfter: plan, extrasBefore: [], extrasAfter: [] } },
    });
    const parsed = pantryWeekPlanUndoStore.parse(raw, NOW);
    expect(parsed?.payload.change.planAfter.nextWeek).toEqual(plan.nextWeek);
    expect(parsed?.payload.change.addedIngredients).toEqual([]);
    expect(parsed?.payload.change.updatedIngredients).toEqual([]);
    expect(parsed?.payload.change.removedIngredients).toEqual([]);
    expect(pantryWeekPlanBackupSchema.safeParse(plan).success).toBe(true);
    expect(pantryWeekPlanBackupSchema.safeParse({ ...plan, startKey: "bad-date" }).success).toBe(false);
    expect(pantryWeekPlanUndoSchema.safeParse({ ...plan, startKey: "bad-date" }).success).toBe(true);
    expect(pantryWeekPlanUndoSchema.safeParse({ ...plan, startKey: "too-long-date" }).success).toBe(false);
  });

  it("round-trips the offline plan and falls back on bad storage", () => {
    const plan = autoAssignWeekPlan([makePasta()], NOW);
    const raw = serializePantryWeekPlan(plan);
    expect(parsePantryWeekPlan(raw)).toEqual(plan);
    expect(PANTRY_WEEK_PLAN_STORAGE_KEY).toBe("daystack:pantry-week-plan:v1");
    expect(parsePantryWeekPlan("not json")).toEqual(emptyPantryWeekPlan());
    expect(parsePantryWeekPlan(JSON.stringify({ version: 9 }))).toEqual(emptyPantryWeekPlan());
    expect(
      parsePantryWeekPlan(
        JSON.stringify({
          version: 1,
          startKey: "2026-12-30",
          days: { "2026-12-30": ["pasta", "pasta"] },
        }),
      ).days,
    ).toEqual({ "2026-12-30": ["pasta"] });
  });

  it("matches ingredient words for the shopping list helper", () => {
    expect(titleHasIngredient("Pasta sauce", "Pasta sauce")).toBe(true);
    expect(titleHasIngredient("Jar of pasta sauce", "pasta sauce")).toBe(true);
    expect(titleHasIngredient("Pasta", "Pasta sauce")).toBe(false);
    expect(titleHasIngredient("Eggs", "Egg")).toBe(true);
  });
});
