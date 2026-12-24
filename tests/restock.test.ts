import { describe, expect, it } from "vitest";
import {
  RESTOCK_DEFAULT_EXPIRY_DAYS,
  RESTOCK_LATER_DAYS,
  RESTOCK_STATE_STORAGE_KEY,
  addRestockPurchase,
  buildRestockCards,
  buildRestockPurchase,
  buildShoppingList,
  completeRestockPurchase,
  emptyRestockState,
  hideRestockCard,
  parseRestockState,
  pruneRestockState,
  removeRestockPurchase,
  serializeRestockState,
  shoppingListText,
  suggestedRestockExpiry,
  suggestedRestockQuantity,
  updateRestockPurchase,
  type RestockState,
} from "../lib/pantry";
import { addDays, endOfDay, fromDateInputValue } from "../lib/dates";
import type { Item } from "../lib/types";

// Wednesday, December 23, 2026 at 9:00 local time.
const NOW = new Date(2026, 11, 23, 9, 0, 0);

function item(overrides: Partial<Item>): Item {
  return {
    id: Math.random().toString(36).slice(2),
    title: "Test food",
    category: "Food",
    nextAction: "Eat it.",
    dueAt: null,
    dueTime: null,
    expiresAt: null,
    amount: null,
    effortMins: 5,
    locationHint: "Pantry",
    repeatCycle: "none",
    quantity: 5,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: 1,
    ...overrides,
  };
}

function expiryIn(days: number): string {
  return endOfDay(addDays(NOW, days)).toISOString();
}

function pantryFixture(): Item[] {
  return [
    item({
      id: "milk",
      title: "Milk",
      quantity: 1,
      lowStockThreshold: 1,
      unit: "L",
      expiresAt: expiryIn(1),
    }),
    item({
      id: "chicken",
      title: "Chicken",
      quantity: 5,
      lowStockThreshold: 1,
      unit: "kg",
      expiresAt: expiryIn(0),
    }),
    item({
      id: "eggs",
      title: "Eggs",
      quantity: 12,
      lowStockThreshold: 1,
      expiresAt: expiryIn(3),
    }),
    item({
      id: "spinach",
      title: "Spinach",
      quantity: 4,
      lowStockThreshold: 1,
      expiresAt: expiryIn(10),
    }),
    item({
      id: "pasta",
      title: "Pasta",
      quantity: 0,
      lowStockThreshold: 2,
      unit: "box",
      expiresAt: null,
    }),
  ];
}

describe("pantry restock cards", () => {
  it("turns low and expiring items into cards with a suggested amount and new expiry", () => {
    const cards = buildRestockCards(pantryFixture(), NOW, emptyRestockState());
    expect(RESTOCK_DEFAULT_EXPIRY_DAYS).toBe(7);
    expect(suggestedRestockExpiry(NOW)).toBe("2026-12-30");
    expect(cards.map((card) => card.itemId)).toEqual(["chicken", "milk", "eggs", "pasta"]);

    const milk = cards.find((card) => card.itemId === "milk");
    expect(milk).toMatchObject({
      title: "Milk",
      quantity: 1,
      unit: "L",
      suggestedQuantity: 1,
      suggestedExpiry: "2026-12-30",
      low: true,
      expiring: true,
      expiringLabel: "Expires tomorrow",
      reasons: ["Low stock", "Expires tomorrow"],
    });

    const chicken = cards.find((card) => card.itemId === "chicken");
    expect(chicken).toMatchObject({
      suggestedQuantity: 1,
      low: false,
      expiring: true,
      expiringLabel: "Expires today",
      reasons: ["Expires today"],
    });

    const eggs = cards.find((card) => card.itemId === "eggs");
    expect(eggs?.reasons).toEqual(["Expires in 3 days"]);

    const pasta = cards.find((card) => card.itemId === "pasta");
    expect(pasta).toMatchObject({
      suggestedQuantity: 3,
      reasons: ["Out of stock"],
      low: true,
      expiring: false,
    });

    // Fresh, done, snoozed, and non-food items do not get a card.
    expect(cards.some((card) => card.itemId === "spinach")).toBe(false);
    const skipped = [
      item({ id: "done-food", status: "done", quantity: 0 }),
      item({
        id: "snoozed-food",
        status: "snoozed",
        snoozedUntil: addDays(NOW, 2).toISOString(),
        quantity: 0,
      }),
      item({ id: "home", category: "Home", quantity: 0 }),
      item({ id: "fresh-low", quantity: 5, lowStockThreshold: 1, expiresAt: expiryIn(14) }),
    ];
    expect(buildRestockCards(skipped, NOW, emptyRestockState())).toEqual([]);
    expect(suggestedRestockQuantity(item({ quantity: 1, lowStockThreshold: 3 }))).toBe(3);
    expect(suggestedRestockQuantity(item({ quantity: 9, lowStockThreshold: 1 }))).toBe(1);
  });

  it("Buy adds the item to the shopping list and removes the card", () => {
    const items = pantryFixture();
    const milk = items.find((entry) => entry.id === "milk") as Item;
    let state: RestockState = emptyRestockState();
    const purchase = buildRestockPurchase(milk, NOW, "buy-1", "2027-01-05");
    expect(purchase).not.toBeNull();
    if (!purchase) return;
    expect(purchase).toMatchObject({
      id: "buy-1",
      itemId: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      newExpiry: "2027-01-05",
      stockAtPurchase: 1,
    });
    state = addRestockPurchase(state, purchase);

    // Card is gone while its item waits on the shopping list.
    const cards = buildRestockCards(items, NOW, state);
    expect(cards.some((card) => card.itemId === "milk")).toBe(false);
    expect(cards).toHaveLength(3);

    const shopping = buildShoppingList(items, NOW, state);
    const milkRows = shopping.filter((entry) => entry.title === "Milk");
    expect(milkRows).toHaveLength(1);
    expect(milkRows[0]).toMatchObject({
      title: "Milk",
      quantity: 1,
      unit: "L",
      group: "restock",
      reasons: ["Restock card", "New expiry Jan 5"],
    });
    // The rest of the automatic list still builds as before.
    expect(shopping.some((entry) => entry.title === "Chicken" && entry.group === "use-first")).toBe(true);
    expect(shopping.some((entry) => entry.title === "Pasta" && entry.group === "low")).toBe(true);
    expect(shoppingListText(shopping)).toContain("Restock");
    expect(shoppingListText(shopping)).toContain("- Milk x1 L (Restock card, New expiry Jan 5)");

    // A custom quantity is kept, and a bad expiry falls back to seven days out.
    const custom = buildRestockPurchase(milk, NOW, "buy-2", "not-a-date", 4);
    expect(custom?.quantity).toBe(4);
    expect(custom?.newExpiry).toBe("2026-12-30");
    const past = buildRestockPurchase(milk, NOW, "buy-3", "2026-12-20");
    expect(past?.newExpiry).toBe("2026-12-30");

    // Undo removes the purchase, the shopping row, and brings the card back.
    state = removeRestockPurchase(state, "buy-1");
    expect(state.purchases).toEqual([]);
    expect(buildShoppingList(items, NOW, state).some((entry) => entry.group === "restock")).toBe(false);
    expect(buildRestockCards(items, NOW, state).some((card) => card.itemId === "milk")).toBe(true);
  });

  it("clears a bought row when the item is restocked, completed, or edited away, and prunes old Later windows", () => {
    const items = pantryFixture();
    const milk = items.find((entry) => entry.id === "milk") as Item;
    const state = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(milk, NOW, "buy-1", "2027-01-05")!,
    );
    expect(pruneRestockState(state, items, NOW)).toBe(state);

    // Raising the quantity above what it was at purchase clears the Restock row
    // and lets the restock card return (Milk still expires tomorrow).
    const restocked = items.map((entry) => (entry.id === "milk" ? { ...entry, quantity: 5 } : entry));
    const pruned = pruneRestockState(state, restocked, NOW);
    expect(pruned.purchases).toEqual([]);
    expect(buildShoppingList(restocked, NOW, state).some((entry) => entry.group === "restock")).toBe(false);
    expect(buildRestockCards(restocked, NOW, state).map((card) => card.itemId)).toContain("milk");
    expect(buildShoppingList(restocked, NOW, state).some((entry) => entry.title === "Milk" && entry.group === "use-first")).toBe(true);

    // A completed item clears its purchase too.
    const doneItems = items.map((entry) =>
      entry.id === "milk" ? { ...entry, status: "done" as const, completedAt: NOW.toISOString() } : entry,
    );
    expect(pruneRestockState(state, doneItems, NOW).purchases).toEqual([]);

    // An expiring-only item bought at quantity 5 stays on the list until its
    // quantity rises above 5.
    const chicken = items.find((entry) => entry.id === "chicken") as Item;
    const chickenState = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(chicken, NOW, "buy-chicken", "2027-01-05")!,
    );
    expect(pruneRestockState(chickenState, items, NOW).purchases).toHaveLength(1);
    const moreChicken = items.map((entry) => (entry.id === "chicken" ? { ...entry, quantity: 6 } : entry));
    expect(pruneRestockState(chickenState, moreChicken, NOW).purchases).toEqual([]);

    // Later windows drop out of state once they pass.
    const later = hideRestockCard(emptyRestockState(), "milk", NOW);
    expect(pruneRestockState(later, items, addDays(NOW, 2)).hiddenUntil.milk).toBeDefined();
    const afterWindow = pruneRestockState(later, items, addDays(NOW, 3));
    expect(afterWindow.hiddenUntil.milk).toBeUndefined();
    expect(pruneRestockState(afterWindow, items, addDays(NOW, 3))).toBe(afterWindow);
  });

  it("Later hides the card for three days and then shows it again", () => {
    const items = pantryFixture();
    expect(RESTOCK_LATER_DAYS).toBe(3);
    const hidden = hideRestockCard(emptyRestockState(), "milk", NOW);
    expect(hidden.hiddenUntil.milk).toBe(addDays(NOW, 3).toISOString());
    expect(hidden.purchases).toEqual([]);

    const idsAt = (at: Date) => buildRestockCards(items, at, hidden).map((card) => card.itemId);
    expect(idsAt(NOW)).toEqual(["chicken", "eggs", "pasta"]);
    expect(idsAt(addDays(NOW, 1))).toEqual(["chicken", "eggs", "pasta"]);
    expect(idsAt(new Date(addDays(NOW, 3).getTime() - 1))).toEqual(["chicken", "eggs", "pasta"]);
    expect(idsAt(addDays(NOW, 3))).toEqual(["chicken", "milk", "eggs", "pasta"]);
    expect(idsAt(addDays(NOW, 5))).toEqual(["chicken", "milk", "eggs", "pasta"]);

    // Later alone does not add anything to the shopping list.
    const shopping = buildShoppingList(items, NOW, hidden);
    expect(shopping.some((entry) => entry.group === "restock")).toBe(false);

    // Buy after Later clears the hidden time and removes the card until Undo.
    const purchase = buildRestockPurchase(items[0], NOW, "buy-later", "2026-12-30");
    const bought = addRestockPurchase(hidden, purchase!);
    expect(bought.hiddenUntil.milk).toBeUndefined();
    expect(buildRestockCards(items, addDays(NOW, 5), bought).some((card) => card.itemId === "milk")).toBe(false);
  });

  it("round-trips the restock state and drops bad stored data", () => {
    expect(RESTOCK_STATE_STORAGE_KEY).toBe("daystack:pantry-restock:v1");
    const items = pantryFixture();
    let state = hideRestockCard(emptyRestockState(), "chicken", NOW);
    state = addRestockPurchase(state, buildRestockPurchase(items[0], NOW, "buy-1", "2027-01-05")!);
    const parsed = parseRestockState(serializeRestockState(state));
    expect(parsed).toEqual(state);

    expect(parseRestockState(null)).toEqual(emptyRestockState());
    expect(parseRestockState("not-json")).toEqual(emptyRestockState());
    expect(parseRestockState(JSON.stringify({ version: 2, hiddenUntil: {}, purchases: [] }))).toEqual(
      emptyRestockState(),
    );
    expect(
      parseRestockState(
        JSON.stringify({
          version: 1,
          hiddenUntil: { milk: "bad-date" },
          purchases: [{ ...state.purchases[0], newExpiry: "2026-02-31" }],
        }),
      ),
    ).toEqual(emptyRestockState());
    expect(fromDateInputValue("2027-01-05")).not.toBeNull();
  });

  it("applies a completed Restock row to stock and sets the new expiry", () => {
    const items = pantryFixture();
    const milk = items.find((entry) => entry.id === "milk") as Item;
    const state = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(milk, NOW, "buy-milk", "2027-01-05")!,
    );
    const outcome = completeRestockPurchase(state, "buy-milk", items, NOW);
    expect(outcome.state.purchases).toEqual([]);
    expect(outcome.completion).not.toBeNull();
    if (!outcome.completion) return;
    expect(outcome.completion.before).toEqual(milk);
    expect(outcome.completion.after).toMatchObject({
      id: "milk",
      title: "Milk",
      quantity: 2,
      unit: "L",
      expiresAt: fromDateInputValue("2027-01-05")?.toISOString(),
    });
    // The input items are not changed in place.
    expect(milk.quantity).toBe(1);
    expect(milk.expiresAt).toBe(expiryIn(1));
    // The Restock row is gone after completion and cannot be completed twice.
    expect(buildShoppingList(items, NOW, outcome.state).some((entry) => entry.group === "restock")).toBe(false);
    const again = completeRestockPurchase(outcome.state, "buy-milk", items, NOW);
    expect(again.completion).toBeNull();
    expect(again.state).toBe(outcome.state);
  });

  it("applies a partly edited Restock row and keeps its untouched field", () => {
    const items = pantryFixture();
    const milk = items.find((entry) => entry.id === "milk") as Item;
    const milkState = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(milk, NOW, "buy-milk")!,
    );
    // Default amount 1 L and default expiry 2026-12-30. Edit only the amount.
    const editedQuantity = updateRestockPurchase(milkState, "buy-milk", { quantity: 3 }, NOW);
    expect(editedQuantity.purchases[0]).toMatchObject({ quantity: 3, newExpiry: "2026-12-30" });
    expect(updateRestockPurchase(editedQuantity, "buy-milk", { quantity: 0 }, NOW)).toBe(editedQuantity);
    expect(updateRestockPurchase(editedQuantity, "buy-milk", { newExpiry: "2026-12-20" }, NOW)).toBe(
      editedQuantity,
    );
    const milkOutcome = completeRestockPurchase(editedQuantity, "buy-milk", items, NOW);
    expect(milkOutcome.completion?.after).toMatchObject({
      quantity: 4,
      expiresAt: fromDateInputValue("2026-12-30")?.toISOString(),
    });

    // Pasta starts at the suggested 3 boxes with no expiry. Edit only the expiry.
    const pasta = items.find((entry) => entry.id === "pasta") as Item;
    const pastaState = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(pasta, NOW, "buy-pasta")!,
    );
    expect(pastaState.purchases[0]).toMatchObject({ quantity: 3, newExpiry: "2026-12-30" });
    const editedExpiry = updateRestockPurchase(pastaState, "buy-pasta", { newExpiry: "2027-01-05" }, NOW);
    expect(editedExpiry.purchases[0]).toMatchObject({ quantity: 3, newExpiry: "2027-01-05" });
    const pastaOutcome = completeRestockPurchase(editedExpiry, "buy-pasta", items, NOW);
    expect(pastaOutcome.completion?.before.expiresAt).toBeNull();
    expect(pastaOutcome.completion?.after).toMatchObject({
      quantity: 3,
      expiresAt: fromDateInputValue("2027-01-05")?.toISOString(),
    });
  });

  it("drops a stale Restock row without changing stock when the item no longer exists", () => {
    const items = pantryFixture();
    const milk = items.find((entry) => entry.id === "milk") as Item;
    const state = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(milk, NOW, "buy-milk", "2027-01-05")!,
    );
    const withoutMilk = items.filter((entry) => entry.id !== "milk");
    const missing = completeRestockPurchase(state, "buy-milk", withoutMilk, NOW);
    expect(missing.completion).toBeNull();
    expect(missing.state.purchases).toEqual([]);
    expect(missing.state.hiddenUntil).toEqual(state.hiddenUntil);
    expect(withoutMilk).toEqual(items.filter((entry) => entry.id !== "milk"));
    expect(buildShoppingList(withoutMilk, NOW, missing.state).some((entry) => entry.group === "restock")).toBe(false);

    // An item raised above its purchase amount is treated as already restocked.
    const raised = items.map((entry) => (entry.id === "milk" ? { ...entry, quantity: 5 } : entry));
    const stale = completeRestockPurchase(state, "buy-milk", raised, NOW);
    expect(stale.completion).toBeNull();
    expect(stale.state.purchases).toEqual([]);
  });
});
