import { describe, expect, it } from "vitest";
import { addDays } from "../lib/dates";
import { buildPantryHistoryEntry, recordItemHistory, type ItemHistoryEntry } from "../lib/item-history";
import { createPantryWeekPlanUndoRecord, pantryWeekPlanUndoStore } from "../lib/kept-action-undo";
import {
  applyAssignWeekPlanItem,
  applyCookWeekPlanDay,
  applyPlanUseItUpWeek,
  isPantryWeekPlanChangeUsable,
  normalizePantryWeekPlan,
  undoPantryWeekPlanChange,
  weekPlanDayKeys,
  weekPlanStartKey,
  type PantryWeekPlanData,
} from "../lib/pantry-week-plan";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { buildWeekDigest } from "../lib/week-digest";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 12);
const DAYS = weekPlanDayKeys(NOW);
const later = (minutes: number) => new Date(NOW.getTime() + minutes * 60_000);

function makeData(): PantryWeekPlanData {
  const items = ["pasta", "rice", "soup"].map((id) =>
    makeScenarioItem(NOW, { id, title: id, category: "Food", quantity: 5, expiresAt: addDays(NOW, 2).toISOString() }),
  );
  return {
    items,
    shoppingExtras: emptyShoppingExtras(),
    itemHistory: [],
    weekPlan: { version: 1, startKey: weekPlanStartKey(NOW), days: { [DAYS[0]!]: ["pasta", "rice"], [DAYS[1]!]: ["soup"] } },
  };
}

let nextId = 0;
function cook(data: PantryWeekPlanData, dayKey: string, now: Date) {
  const outcome = applyCookWeekPlanDay(data, dayKey, now, () => `id-${(nextId += 1)}`);
  if (!outcome.ok) throw new Error(outcome.error);
  return outcome;
}

function count(data: PantryWeekPlanData, now: Date, history: ItemHistoryEntry[] | undefined = data.itemHistory) {
  return buildWeekDigest(data.items, [], now, { weekPlan: data.weekPlan!, itemHistory: history }).weekPlan?.cookedRowsThisWeek;
}

describe("kept Cooked count", () => {
  it("keeps counting after item history fills up or is cleared", () => {
    let data = cook(makeData(), DAYS[0]!, NOW).data;
    data = cook(data, DAYS[1]!, later(1)).data;
    expect(count(data, later(2))).toBe(3);
    const filler = Array.from({ length: 100 }, (_, index) =>
      buildPantryHistoryEntry("added", null, data.items[0]!, later(10 + index).toISOString(), `filler-${index}`),
    );
    const full = recordItemHistory(data.itemHistory!, filler);
    expect(full.some((entry) => entry.origin === "week-plan")).toBe(false);
    expect(count(data, later(200), full)).toBe(3);
    expect(count(data, later(200), [])).toBe(3);
  });

  it("counts one action once when it is in both the log and history, even at the same time", () => {
    let data = cook(makeData(), DAYS[0]!, NOW).data;
    data = cook(data, DAYS[1]!, NOW).data;
    expect(data.weekPlan?.cookedLog).toEqual([{ at: NOW.toISOString(), rows: 3 }]);
    expect(count(data, later(1))).toBe(3);
  });

  it("keeps the count through later plan edits and still says when a plan is up to date", () => {
    let data = cook(makeData(), DAYS[0]!, NOW).data;
    const assigned = applyAssignWeekPlanItem(data, "pasta", DAYS[2]!, later(1), () => "extra-1");
    if (!assigned.ok) throw new Error(assigned.error);
    data = assigned.data;
    expect(count(data, later(2), [])).toBe(2);
    const planned = applyPlanUseItUpWeek(data, later(3), () => `plan-${(nextId += 1)}`);
    if (planned.ok) data = planned.data;
    expect(count(data, later(4), [])).toBe(2);
    expect(applyPlanUseItUpWeek(data, later(5), () => "again")).toEqual({ ok: false, error: "The week plan is already up to date." });
  });

  it("takes the count back with Undo from a saved copy and leaves earlier actions", () => {
    const first = cook(makeData(), DAYS[0]!, NOW);
    const second = cook(first.data, DAYS[1]!, later(1));
    const record = createPantryWeekPlanUndoRecord({ change: second.change }, later(1));
    const saved = pantryWeekPlanUndoStore.parse(pantryWeekPlanUndoStore.serialize(record), later(2))!;
    expect(isPantryWeekPlanChangeUsable(second.data, saved.payload.change)).toBe(true);
    const undone = undoPantryWeekPlanChange(second.data, saved.payload.change);
    expect(count(undone, later(2))).toBe(2);
    expect(count(undone, later(2), [])).toBe(2);
  });

  it("keeps rows cooked before the log existed and drops entries older than two weeks on the next cook", () => {
    const start = makeData();
    const before = cook(start, DAYS[0]!, NOW).data;
    const oldVersion = normalizePantryWeekPlan({ ...before.weekPlan!, cookedLog: [{ at: addDays(NOW, -20).toISOString(), rows: 4 }] });
    const data = cook({ ...before, weekPlan: oldVersion }, DAYS[1]!, later(1)).data;
    expect(data.weekPlan?.cookedLog?.map((entry) => entry.rows)).toEqual([1, 2]);
    expect(count(data, later(2), [])).toBe(3);
  });

  it("counts only this calendar week and ignores future times", () => {
    const data = { ...makeData(), itemHistory: [] };
    data.weekPlan = {
      ...data.weekPlan!,
      cookedLog: [
        { at: later(60).toISOString(), rows: 5 },
        { at: later(-60).toISOString(), rows: 2 },
        { at: addDays(NOW, -8).toISOString(), rows: 7 },
      ],
    };
    expect(count(data, NOW)).toBe(2);
  });

  it("drops damaged counts without losing the plan", () => {
    const plan = normalizePantryWeekPlan({ ...makeData().weekPlan!, cookedLog: [{ at: "bad", rows: 1 }, { at: NOW.toISOString(), rows: 0 }] });
    expect(Object.keys(plan.days)).toHaveLength(2);
    expect(plan.cookedLog).toBeUndefined();
    expect(Object.keys(normalizePantryWeekPlan({ ...plan, cookedLog: "nope" }).days)).toHaveLength(2);
  });
});
