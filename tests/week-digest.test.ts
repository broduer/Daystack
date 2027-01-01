import { describe, expect, it } from "vitest";
import { formatShortDate, fromDateInputValue } from "../lib/dates";
import type { ReviewMoveLogEntry } from "../lib/review-log";
import { buildWeekDigest, formatWeekDigestText } from "../lib/week-digest";
import { applyCookWeekPlanDay, weekPlanDayKeys, weekPlanStartKey } from "../lib/pantry-week-plan";
import { emptyShoppingExtras } from "../lib/shopping-extras";
import { makeScenarioItem } from "./helpers/kept-undo-scenarios";

const NOW = new Date(2026, 11, 30, 9, 0, 0);
const THURSDAY_EXPIRY = "2027-01-02T23:59:59.000Z";

function at(month: number, day: number, hour = 12): string {
  return new Date(2026, month, day, hour, 0, 0).toISOString();
}

describe("Week digest", () => {
  it("summarizes overdue, due this week, loops closed, savings, and the move log", () => {
    const items = [
      makeScenarioItem(NOW, { id: "bill", title: "Electric bill", dueAt: at(11, 28, 10) }),
      makeScenarioItem(NOW, {
        id: "spinach",
        title: "Spinach",
        expiresAt: at(11, 29, 23),
        dueAt: null,
      }),
      makeScenarioItem(NOW, { id: "today", title: "Call bank", dueAt: at(11, 30, 17) }),
      makeScenarioItem(NOW, {
        id: "friday",
        title: "Pay rent",
        category: "Money",
        dueAt: new Date(2027, 0, 1, 17, 0, 0).toISOString(),
      }),
      makeScenarioItem(NOW, { id: "next", title: "Next week", dueAt: new Date(2027, 0, 5, 12, 0, 0).toISOString() }),
      makeScenarioItem(NOW, {
        id: "soup",
        title: "Tomato soup",
        status: "done",
        completedAt: at(11, 29, 18),
        expiresAt: THURSDAY_EXPIRY,
        estimatedValue: 12.5,
        quantity: 0,
      }),
      makeScenarioItem(NOW, {
        id: "renewal",
        title: "Domain renewal",
        category: "Money",
        status: "done",
        completedAt: at(11, 30, 8),
        expiresAt: null,
        amount: 40,
        quantity: 0,
      }),
      makeScenarioItem(NOW, {
        id: "old",
        title: "Old loop",
        status: "done",
        completedAt: at(11, 20, 8),
        expiresAt: null,
        quantity: 0,
      }),
    ];
    const moveLog: ReviewMoveLogEntry[] = [
      {
        id: "move-1",
        movedAt: at(11, 30, 8),
        itemId: "bill",
        itemTitle: "Electric bill",
        fromDate: "2026-12-28",
        toDate: "2026-12-30",
      },
    ];

    const digest = buildWeekDigest(items, moveLog, NOW);

    expect(digest.rangeLabel).toBe("Dec 28 – Jan 3");
    expect(digest.madeLabel).toBe("Dec 30");
    expect(digest.counts).toEqual({ overdue: 2, dueThisWeek: 2, loopsClosed: 2, moveLog: 1 });
    expect(digest.overdue.map((entry) => entry.title)).toEqual(["Electric bill", "Spinach"]);
    expect(digest.overdue[0].detail).toBe("Overdue by 2 days");
    expect(digest.overdue[1].detail).toBe("Expired yesterday");
    expect(digest.dueThisWeek.map((entry) => entry.title)).toEqual(["Call bank", "Pay rent"]);
    expect(digest.dueThisWeek[0].detail).toBe("Due today");
    expect(digest.dueThisWeek[1].detail).toBe("Due Friday");
    expect(digest.loopsClosed.map((entry) => entry.title)).toEqual([
      "Domain renewal",
      "Tomato soup",
    ]);
    expect(digest.savings).toBe(12.5);
    expect(digest.savingsLabel).toBe("$12.50");
    expect(digest.moveLog).toEqual([
      {
        id: "move-move-1",
        title: "Electric bill",
        detail: `${formatShortDate(fromDateInputValue("2026-12-28")!)} → ${formatShortDate(
          fromDateInputValue("2026-12-30")!,
        )}`,
      },
    ]);
  });

  it("includes planned days and missing ingredients with the last confirmed cooked count", () => {
    const pasta = makeScenarioItem(NOW, { id: "pasta", title: "Pasta", category: "Food", quantity: 2 });
    const dayKey = weekPlanDayKeys(NOW)[2]!;
    const digest = buildWeekDigest([pasta], [], NOW, {
      weekPlan: { version: 1, startKey: weekPlanStartKey(NOW), days: { [dayKey]: ["pasta"] }, servings: { [dayKey]: 2 } },
      lastCooked: { cooked: 2, savedAt: NOW.toISOString() },
    });
    expect(digest.weekPlan).toMatchObject({
      days: [{ id: dayKey, title: "Jan 1", detail: "Use-it-up Pasta · 2 servings" }],
      missingIngredients: ["Pasta sauce ×2"],
      cookedCount: 2,
      cookedDate: "Dec 30",
    });
    const text = formatWeekDigestText(digest);
    expect(text).toContain("Week plan (next 7 days)");
    expect(text).toContain("- Jan 1: Use-it-up Pasta · 2 servings");
    expect(text).toContain("Missing ingredients: Pasta sauce ×2");
    expect(text).toContain("Cooked action kept for Undo: 2 food rows, Dec 30");
    expect(text).toContain("Only the latest kept Undo, for up to 24 hours; not a weekly total.");
  });

  it("does not claim a cooked total when the last kept action is unavailable", () => {
    const digest = buildWeekDigest([], [], NOW, { weekPlan: { version: 1, startKey: "", days: {} } });
    expect(digest.weekPlan?.days).toEqual([]);
    expect(digest.weekPlan?.cookedCount).toBeNull();
    expect(formatWeekDigestText(digest)).toContain("Cooked count unavailable");
  });

  it("promotes a copied plan and ignores expired plan days", () => {
    const pasta = makeScenarioItem(NOW, { id: "pasta", title: "Pasta", category: "Food", quantity: 1 });
    const current = weekPlanDayKeys(NOW)[0]!;
    const old = "2026-12-23";
    const plan = { version: 1 as const, startKey: old, days: { [old]: ["pasta"] }, nextWeek: { startKey: current, days: { [current]: ["pasta"] } } };
    expect(buildWeekDigest([pasta], [], NOW, { weekPlan: plan }).weekPlan?.days).toHaveLength(1);
    expect(buildWeekDigest([pasta], [], NOW, { weekPlan: { version: 1, startKey: old, days: { [old]: ["pasta"] } } }).weekPlan?.days).toEqual([]);
  });

  it("keeps all planned food on later days when the plan started yesterday", () => {
    const items = ["one", "two", "three", "four"].map((id) => makeScenarioItem(NOW, { id, title: id, quantity: 1 }));
    const yesterday = new Date(2026, 11, 29, 9);
    const dayKey = weekPlanDayKeys(NOW)[1]!;
    const digest = buildWeekDigest(items, [], NOW, {
      weekPlan: { version: 1, startKey: weekPlanStartKey(yesterday), days: { [dayKey]: items.map((item) => item.id) } },
    });
    expect(digest.weekPlan?.days[0]?.detail).toContain("four");
  });

  it("counts recorded Cooked rows this week after Undo expires and excludes other Used rows", () => {
    const pasta = makeScenarioItem(NOW, { id: "pasta", title: "Pasta", quantity: 3 });
    const dayKey = weekPlanDayKeys(NOW)[0]!;
    const data = { items: [pasta], shoppingExtras: emptyShoppingExtras(), itemHistory: [], weekPlan: { version: 1 as const, startKey: weekPlanStartKey(NOW), days: { [dayKey]: ["pasta"] } } };
    const first = applyCookWeekPlanDay(data, dayKey, NOW, () => "cooked-1");
    if (!first.ok) throw new Error("cook failed");
    const later = new Date(NOW.getTime() + 2 * 86400000);
    const digest = buildWeekDigest(first.data.items, [], later, { weekPlan: first.data.weekPlan!, itemHistory: first.data.itemHistory });
    expect(digest.weekPlan?.cookedRowsThisWeek).toBe(1);
    expect(formatWeekDigestText(digest)).toContain("Recorded cooked food rows this week: 1");
    expect(formatWeekDigestText(digest)).toContain("Every Cooked day is counted from this version on.");
  });

  it("returns a plain empty digest without changing its inputs", () => {
    const items = [makeScenarioItem(NOW, { id: "quiet", title: "Quiet card", dueAt: null, expiresAt: null })];
    const snapshot = JSON.stringify(items);
    const digest = buildWeekDigest(items, [], NOW);
    expect(digest.counts).toEqual({ overdue: 0, dueThisWeek: 0, loopsClosed: 0, moveLog: 0 });
    expect(digest.overdue).toEqual([]);
    expect(digest.dueThisWeek).toEqual([]);
    expect(digest.loopsClosed).toEqual([]);
    expect(digest.moveLog).toEqual([]);
    expect(digest.savings).toBe(0);
    expect(digest.savingsLabel).toBe("$0");
    expect(JSON.stringify(items)).toBe(snapshot);
  });
});
