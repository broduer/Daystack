import { describe, expect, it } from "vitest";
import { buildStack, scoreItem, stackReason } from "@/lib/stack";
import { buildVault, isRenewalText } from "@/lib/vault";
import {
  buildMealIdeas,
  buildShoppingList,
  expiryInfo,
  expiredItems,
  isLowStock,
  lowStockItems,
  pantryItems,
  shoppingListText,
  stockedPantryItems,
  useSoonItems,
} from "@/lib/pantry";
import {
  agendaForDay,
  foodSavedThisWeek,
  getWeekDays,
  loopsClosedThisWeek,
  weekCounts,
} from "@/lib/week";
import { createSeedItems, SEED_IDS } from "@/lib/seed";
import { addDays, addMonths, endOfDay, startOfWeek } from "@/lib/dates";
import type { Item } from "@/lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0); // Wednesday, Dec 23, 2026

function item(overrides: Partial<Item>): Item {
  return {
    id: Math.random().toString(36).slice(2),
    title: "Test item",
    category: "Other",
    nextAction: "Do it",
    dueAt: null,
    expiresAt: null,
    amount: null,
    effortMins: 10,
    locationHint: null,
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    ...overrides,
  };
}

describe("stack scoring and grouping", () => {
  const seed = createSeedItems(NOW);

  it("places items due or expiring today or tomorrow in Do Now", () => {
    const stack = buildStack(seed, NOW);
    const nowIds = stack.now.map((entry) => entry.item.id);
    expect(nowIds).toContain(SEED_IDS.chicken);
    expect(nowIds).toContain(SEED_IDS.milk);
    expect(nowIds).not.toContain(SEED_IDS.eggs);
  });

  it("groups the seed stack and sorts each group by descending score", () => {
    const stack = buildStack(seed, NOW);
    for (const group of [stack.now, stack.today, stack.week]) {
      const scores = group.map((entry) => entry.score);
      expect(scores).toEqual([...scores].sort((a, b) => b - a));
    }
    expect(stack.today.map((entry) => entry.item.id)).toContain(SEED_IDS.electric);
    expect(stack.today.map((entry) => entry.item.id)).toContain(SEED_IDS.plants);
    expect(stack.week.map((entry) => entry.item.id)).toContain(SEED_IDS.filter);
    expect(stack.later).toHaveLength(0);
    expect(stack.now.length + stack.today.length + stack.week.length).toBe(8);
  });

  it("keeps items more than 7 days out in Later, not the Today stack", () => {
    const later = item({ id: "later", category: "Money", dueAt: endOfDay(addDays(NOW, 12)).toISOString(), amount: 40 });
    const stack = buildStack([later], NOW);
    expect(stack.now).toHaveLength(0);
    expect(stack.today).toHaveLength(0);
    expect(stack.week).toHaveLength(0);
    expect(stack.later).toHaveLength(1);
  });

  it("hides done and snoozed items until a snooze expires", () => {
    const done = item({ id: "done", status: "done" });
    const snoozed = item({
      id: "snoozed",
      status: "snoozed",
      snoozedUntil: addDays(NOW, 1).toISOString(),
      expiresAt: endOfDay(NOW).toISOString(),
    });
    const woken = item({
      id: "woken",
      status: "snoozed",
      snoozedUntil: addDays(NOW, -1).toISOString(),
      expiresAt: endOfDay(NOW).toISOString(),
    });
    const stack = buildStack([done, snoozed, woken], NOW);
    const ids = [...stack.now, ...stack.today, ...stack.week].map((entry) => entry.item.id);
    expect(ids).not.toContain("done");
    expect(ids).not.toContain("snoozed");
    expect(ids).toContain("woken");
  });

  it("scores low-effort cards higher than identical high-effort cards", () => {
    const quick = item({ id: "quick", effortMins: 2 });
    const slow = item({ id: "slow", effortMins: 60 });
    expect(scoreItem(quick, NOW)).toBeGreaterThan(scoreItem(slow, NOW));
  });

  it("adds amount at risk to the score", () => {
    const small = item({ id: "small", dueAt: endOfDay(addDays(NOW, 3)).toISOString(), amount: 5 });
    const large = item({ id: "large", dueAt: endOfDay(addDays(NOW, 3)).toISOString(), amount: 500 });
    expect(scoreItem(large, NOW)).toBeGreaterThan(scoreItem(small, NOW));
  });

  it("shows human reasons on cards", () => {
    const byId = new Map(seed.map((entry) => [entry.id, entry]));
    expect(stackReason(byId.get(SEED_IDS.milk) as Item, NOW).label).toBe("Expires tomorrow");
    expect(stackReason(byId.get(SEED_IDS.chicken) as Item, NOW).label).toBe("Expires today");
    expect(stackReason(byId.get(SEED_IDS.electric) as Item, NOW).label).toBe("Due Friday");
    expect(stackReason(byId.get(SEED_IDS.plants) as Item, NOW).label).toBe("Only 2 minutes");
    expect(stackReason(byId.get(SEED_IDS.filter) as Item, NOW).label).toBe("At Home Depot");
  });

  it("marks overdue cards as danger", () => {
    const overdue = item({ dueAt: endOfDay(addDays(NOW, -2)).toISOString() });
    const reason = stackReason(overdue, NOW);
    expect(reason.label).toMatch(/Overdue/);
    expect(reason.tone).toBe("danger");
  });
});

describe("pantry logic", () => {
  const seed = createSeedItems(NOW);
  const food = seed.filter((entry) => entry.category === "Food" && entry.status === "open");

  it("flags tomorrow and today expiry as red urgent states", () => {
    const milk = food.find((entry) => entry.id === SEED_IDS.milk) as Item;
    const chicken = food.find((entry) => entry.id === SEED_IDS.chicken) as Item;
    const eggs = food.find((entry) => entry.id === SEED_IDS.eggs) as Item;
    expect(expiryInfo(milk, NOW).state).toBe("urgent");
    expect(expiryInfo(milk, NOW).label).toBe("Expires tomorrow");
    expect(expiryInfo(chicken, NOW).state).toBe("urgent");
    expect(expiryInfo(eggs, NOW).state).toBe("soon");
    expect(expiryInfo(eggs, NOW).label).toBe("Expires in 3 days");
  });

  it("uses distinct states for expired, fresh, and no date", () => {
    expect(expiryInfo(item({ expiresAt: endOfDay(addDays(NOW, -1)).toISOString() }), NOW).state).toBe("expired");
    expect(expiryInfo(item({ expiresAt: endOfDay(addDays(NOW, 5)).toISOString() }), NOW).state).toBe("week");
    expect(expiryInfo(item({ expiresAt: endOfDay(addDays(NOW, 14)).toISOString() }), NOW).state).toBe("fresh");
    expect(expiryInfo(item({}), NOW).state).toBe("none");
  });

  it("flags low stock at or below the threshold", () => {
    const milk = seed.find((entry) => entry.id === SEED_IDS.milk) as Item;
    const eggs = seed.find((entry) => entry.id === SEED_IDS.eggs) as Item;
    expect(isLowStock(milk)).toBe(true);
    expect(isLowStock(eggs)).toBe(false);
    expect(isLowStock(item({ quantity: 1, lowStockThreshold: 2 }))).toBe(true);
    expect(isLowStock(item({ quantity: 0, lowStockThreshold: 1 }))).toBe(true);
  });

  it("builds a shopping list from low stock and expiring items", () => {
    const list = buildShoppingList(seed, NOW);
    const milk = list.find((entry) => entry.title === "Milk");
    const chicken = list.find((entry) => entry.title === "Chicken");
    expect(milk?.group).toBe("low");
    expect(milk?.reasons).toContain("Low stock");
    expect(milk?.reasons).toContain("Expires tomorrow");
    expect(chicken?.group).toBe("use-first");
    expect(chicken?.reasons).toContain("Expires today");
    expect(list.some((entry) => entry.title === "Eggs")).toBe(false);
    const text = shoppingListText(list);
    expect(text).toContain("Running low");
    expect(text).toContain("Milk x1 L");
    expect(text).toContain("Use first");
  });

  it("updates the shopping list when quantities change", () => {
    const restocked = seed.map((entry) =>
      entry.id === SEED_IDS.milk ? { ...entry, quantity: 3 } : entry,
    );
    const list = buildShoppingList(restocked, NOW);
    const milk = list.find((entry) => entry.title === "Milk");
    expect(milk?.group).toBe("use-first");
    expect(milk?.reasons).not.toContain("Low stock");
  });

  it("generates a meal idea from expiring items only", () => {
    const ideas = buildMealIdeas(seed, NOW);
    expect(ideas.length).toBeGreaterThan(0);
    expect(ideas[0].title).toContain("chicken");
    expect(ideas[0].uses).toContain("Chicken");
    expect(ideas[0].uses).toContain("Milk");
    expect(buildMealIdeas([], NOW)).toHaveLength(0);
  });

  it("leaves zero-quantity food out of stock counts, use soon, expired, and meal ideas", () => {
    const outOfMilk = seed.map((entry) =>
      entry.id === SEED_IDS.milk ? { ...entry, quantity: 0 } : entry,
    );
    expect(pantryItems(outOfMilk, NOW).map((entry) => entry.id)).toContain(SEED_IDS.milk);
    expect(stockedPantryItems(outOfMilk, NOW).map((entry) => entry.title)).toEqual(["Chicken", "Eggs"]);
    expect(useSoonItems(outOfMilk, NOW).map((entry) => entry.title)).toEqual(["Chicken", "Eggs"]);
    expect(lowStockItems(outOfMilk, NOW).map((entry) => entry.title)).toEqual(["Milk"]);
    for (const idea of buildMealIdeas(outOfMilk, NOW)) {
      expect(idea.uses).not.toContain("Milk");
    }

    const expiredOut = item({
      category: "Food",
      title: "Old yogurt",
      quantity: 0,
      expiresAt: endOfDay(addDays(NOW, -1)).toISOString(),
    });
    expect(expiredItems([expiredOut], NOW)).toHaveLength(0);
    expect(stockedPantryItems([expiredOut], NOW)).toHaveLength(0);

    const list = buildShoppingList(outOfMilk, NOW);
    const milk = list.find((entry) => entry.title === "Milk");
    expect(milk?.group).toBe("low");
    expect(milk?.reasons).toContain("Out of stock");
    expect(milk?.quantity).toBe(2);
  });
});

describe("vault totals", () => {
  const seed = createSeedItems(NOW);

  it("sums only open bills due in the current calendar month", () => {
    const vault = buildVault(seed, NOW);
    // Electric bill ($142, Fri Dec 25) + car registration ($89, Tue Dec 29) are both in December 2026.
    expect(vault.dueThisMonth).toBe(231);
    expect(vault.items.map((entry) => entry.id)).toEqual([SEED_IDS.electric, SEED_IDS.registration]);
    expect(vault.overdueCount).toBe(0);
  });

  it("excludes bills in other months and done bills from the monthly total", () => {
    const items = [
      item({ id: "dec", category: "Money", dueAt: endOfDay(new Date(2026, 11, 30)).toISOString(), amount: 100 }),
      item({ id: "jan", category: "Money", dueAt: endOfDay(new Date(2027, 0, 2)).toISOString(), amount: 50 }),
      item({ id: "paid", category: "Money", dueAt: endOfDay(new Date(2026, 11, 28)).toISOString(), amount: 25, status: "done", completedAt: NOW.toISOString() }),
      item({ id: "nov", category: "Money", dueAt: endOfDay(new Date(2026, 10, 28)).toISOString(), amount: 40 }),
    ];
    const vault = buildVault(items, NOW);
    // Only the open December bill counts toward "due this month"; November's overdue bill is tracked separately.
    expect(vault.dueThisMonth).toBe(100);
    expect(vault.overdueCount).toBe(1);
    expect(vault.overdueTotal).toBe(40);
    expect(vault.items.map((entry) => entry.id)).toEqual(["nov", "paid", "dec", "jan"].filter((id) => id !== "paid"));
    expect(vault.recent.map((entry) => entry.id)).toEqual(["paid"]);
  });

  it("treats renew titles as renewals in both the list and the add dialog", () => {
    expect(isRenewalText("Renew subscription")).toBe(true);
    expect(isRenewalText("Car registration")).toBe(true);
    expect(isRenewalText("Electric bill")).toBe(false);
  });

  it("handles fractional bill amounts without floating point drift", () => {
    const items = [
      item({ id: "a", category: "Money", dueAt: endOfDay(new Date(2026, 11, 10)).toISOString(), amount: 19.99 }),
      item({ id: "b", category: "Money", dueAt: endOfDay(new Date(2026, 11, 11)).toISOString(), amount: 0.1 }),
    ];
    expect(buildVault(items, NOW).dueThisMonth).toBe(20.09);
  });
});

describe("week view data", () => {
  const seed = createSeedItems(NOW);
  const days = getWeekDays(NOW);

  it("builds a Monday-to-Sunday strip with today marked", () => {
    expect(days).toHaveLength(7);
    expect(days[0].weekdayLong).toBe("Monday");
    expect(days[6].weekdayLong).toBe("Sunday");
    expect(days.map((day) => day.weekdayShort)).toEqual(["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"]);
    expect(days.filter((day) => day.isToday)).toHaveLength(1);
    expect(days[2].isToday).toBe(true);
  });

  it("places items on their due or expiry day and rolls overdue items into today", () => {
    const friday = days[4];
    const wednesday = days[2];
    const fridayItems = agendaForDay(seed, friday.date, NOW).map((entry) => entry.id);
    expect(fridayItems).toContain(SEED_IDS.electric);
    expect(agendaForDay(seed, wednesday.date, NOW).map((entry) => entry.id)).toContain(SEED_IDS.chicken);

    const overdue = item({ id: "overdue", dueAt: endOfDay(addDays(NOW, -2)).toISOString() });
    expect(agendaForDay([overdue], wednesday.date, NOW).map((entry) => entry.id)).toContain("overdue");
  });

  it("keeps still-snoozed cards out of the week agenda and day counts", () => {
    const snoozed = item({
      id: "snoozed-week",
      status: "snoozed",
      snoozedUntil: addDays(NOW, 1).toISOString(),
      dueAt: addDays(NOW, 2).toISOString(),
    });
    const friday = days[4];
    expect(agendaForDay([snoozed], friday.date, NOW)).toHaveLength(0);
    expect(weekCounts([snoozed], days, NOW)[friday.key]).toBe(0);

    const woken = { ...snoozed, id: "woken-week", snoozedUntil: addDays(NOW, -1).toISOString() };
    expect(agendaForDay([woken], friday.date, NOW).map((entry) => entry.id)).toEqual(["woken-week"]);
  });

  it("counts loops closed this week only", () => {
    const loops = loopsClosedThisWeek(seed, NOW);
    expect(loops).toHaveLength(3);
    expect(loops.map((entry) => entry.id).sort()).toEqual(
      [SEED_IDS.doneLibrary, SEED_IDS.doneRice, SEED_IDS.doneYogurt].sort(),
    );

    const lastWeek = item({
      id: "old",
      status: "done",
      completedAt: addDays(startOfWeek(NOW), -1).toISOString(),
    });
    expect(loopsClosedThisWeek([lastWeek], NOW)).toHaveLength(0);
  });

  it("estimates money saved from food completed before expiring", () => {
    // Leftover rice ($3.20) + opened yogurt ($2.40). The library errand is not food.
    expect(foodSavedThisWeek(seed, NOW)).toBe(5.6);

    const wasted = item({
      id: "wasted",
      category: "Food",
      estimatedValue: 10,
      status: "done",
      completedAt: NOW.toISOString(),
      expiresAt: addDays(NOW, -1).toISOString(),
    });
    expect(foodSavedThisWeek([wasted], NOW)).toBe(0);
  });

  it("provides count badges for the 7 day strip", () => {
    const counts = weekCounts(seed, days, NOW);
    expect(counts[days[4].key]).toBeGreaterThanOrEqual(1);
    expect(Object.keys(counts)).toHaveLength(7);
  });

  it("keeps addMonths clamped at month ends", () => {
    const jan31 = new Date(2026, 0, 31, 12, 0, 0);
    const result = addMonths(jan31, 1);
    expect(result.getMonth()).toBe(1);
    expect(result.getDate()).toBe(28);
  });
});
