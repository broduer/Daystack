import { describe, expect, it } from "vitest";
import { addDays, endOfDay } from "../lib/dates";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
  shoppingListText,
  type ShoppingItem,
} from "../lib/pantry";
import {
  SHOPPING_NEXT_WEEK_DAYS,
  addShoppingQuantityToItem,
  buildPantryOffer,
  buildShoppingRows,
  clearShoppingNotFound,
  dismissShoppingOffer,
  emptyShoppingState,
  keepShoppingGotAfterPantryAdd,
  markShoppingGot,
  markShoppingNotFound,
  moveShoppingToNextWeek,
  parseShoppingState,
  serializeShoppingState,
  undoShoppingChange,
} from "../lib/shopping";
import type { Item } from "../lib/types";

// Wednesday, December 23, 2026 at 9:00 local time.
const NOW = new Date(2026, 11, 23, 9, 0, 0);

function expiryIn(days: number): string {
  return endOfDay(addDays(NOW, days)).toISOString();
}

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Eat it.",
    dueAt: null,
    dueTime: null,
    expiresAt: expiryIn(1),
    amount: null,
    effortMins: 5,
    locationHint: "Pantry",
    repeatCycle: "none",
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: NOW.toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
    ...overrides,
  };
}

function fixture(): Item[] {
  return [
    item({ id: "milk", title: "Milk", quantity: 1, lowStockThreshold: 1, unit: "L", expiresAt: expiryIn(1) }),
    item({
      id: "chicken",
      title: "Chicken",
      quantity: 5,
      lowStockThreshold: 1,
      unit: "kg",
      expiresAt: expiryIn(0),
    }),
    item({
      id: "pasta",
      title: "Pasta",
      quantity: 0,
      lowStockThreshold: 2,
      unit: "box",
      expiresAt: null,
    }),
    item({
      id: "spinach",
      title: "Spinach",
      quantity: 4,
      lowStockThreshold: 1,
      unit: "bag",
      expiresAt: expiryIn(10),
    }),
  ];
}

function row(entry: ShoppingItem) {
  return { key: entry.key, title: entry.title, quantity: entry.quantity, unit: entry.unit };
}

describe("normal shopping rows", () => {
  it("Got it removes a normal row and Undo restores it", () => {
    const items = fixture();
    const milk = items[0];
    const before = buildShoppingRows(items, NOW, emptyRestockState(), emptyShoppingState());
    expect(before.list.some((entry) => entry.key === "milk")).toBe(true);
    expect(before.list.some((entry) => entry.key === "chicken")).toBe(true);

    const got = markShoppingGot(emptyShoppingState(), milk, NOW);
    expect(got.undo).toEqual({ itemId: "milk", previous: null });
    const after = buildShoppingRows(items, NOW, emptyRestockState(), got.state);
    expect(after.list.some((entry) => entry.key === "milk")).toBe(false);
    expect(after.list.some((entry) => entry.key === "chicken")).toBe(true);
    expect(after.list.some((entry) => entry.key === "pasta")).toBe(true);

    const restored = undoShoppingChange(got.state, got.undo!);
    expect(buildShoppingRows(items, NOW, emptyRestockState(), restored).list.map((entry) => entry.key)).toEqual(
      before.list.map((entry) => entry.key),
    );

    // Changing stock clears the Got it mark, so a still-needed row can come back.
    const raised = items.map((entry) => (entry.id === "milk" ? { ...entry, quantity: 2 } : entry));
    const changed = buildShoppingRows(raised, NOW, emptyRestockState(), got.state);
    expect(changed.list.some((entry) => entry.key === "milk")).toBe(true);
    expect(changed.state.rows.milk).toBeUndefined();
  });

  it("Not found keeps and marks a row, clears the mark, and Undo puts it back", () => {
    const items = fixture();
    const milk = items[0];
    const base = buildShoppingRows(items, NOW, emptyRestockState(), emptyShoppingState());

    const marked = markShoppingNotFound(emptyShoppingState(), milk, NOW);
    expect(marked.undo).toEqual({ itemId: "milk", previous: null });
    const view = buildShoppingRows(items, NOW, emptyRestockState(), marked.state);
    expect(view.list).toHaveLength(base.list.length);
    expect(view.list.find((entry) => entry.key === "milk")?.notFound).toBe(true);
    expect(view.list.find((entry) => entry.key === "chicken")?.notFound).toBeUndefined();
    expect(shoppingListText(view.list)).toContain(
      "- Milk x1 L (Low stock, Expires tomorrow) — Not found",
    );

    // A second Not found on the same item state changes nothing.
    expect(markShoppingNotFound(marked.state, milk, NOW).undo).toBeNull();

    const undone = undoShoppingChange(marked.state, marked.undo!);
    expect(
      buildShoppingRows(items, NOW, emptyRestockState(), undone).list.find((entry) => entry.key === "milk")
        ?.notFound,
    ).toBeUndefined();

    const cleared = clearShoppingNotFound(marked.state, milk);
    expect(cleared.undo).not.toBeNull();
    expect(
      buildShoppingRows(items, NOW, emptyRestockState(), cleared.state).list.find(
        (entry) => entry.key === "milk",
      )?.notFound,
    ).toBeUndefined();
    const reMarked = undoShoppingChange(cleared.state, cleared.undo!);
    expect(
      buildShoppingRows(items, NOW, emptyRestockState(), reMarked).list.find((entry) => entry.key === "milk")
        ?.notFound,
    ).toBe(true);
  });

  it("moves a marked row to next week, hides it until then, and Undo brings it back", () => {
    const items = fixture();
    const milk = items[0];
    const marked = markShoppingNotFound(emptyShoppingState(), milk, NOW);
    const moved = moveShoppingToNextWeek(marked.state, milk, NOW);
    expect(SHOPPING_NEXT_WEEK_DAYS).toBe(7);
    expect(moved.until).toBe(addDays(NOW, 7).toISOString());
    expect(moved.undo).toEqual({ itemId: "milk", previous: marked.state.rows.milk });

    expect(buildShoppingRows(items, NOW, emptyRestockState(), moved.state).list.some((entry) => entry.key === "milk")).toBe(
      false,
    );
    expect(
      buildShoppingRows(items, addDays(NOW, 6), emptyRestockState(), moved.state).list.some(
        (entry) => entry.key === "milk",
      ),
    ).toBe(false);

    // On the return day the row comes back fresh without the Not found mark.
    const returned = buildShoppingRows(items, addDays(NOW, 7), emptyRestockState(), moved.state);
    const returnedMilk = returned.list.find((entry) => entry.key === "milk");
    expect(returnedMilk).toBeDefined();
    expect(returnedMilk?.notFound).toBeUndefined();
    expect(returned.state.rows.milk).toBeUndefined();

    const undone = undoShoppingChange(moved.state, moved.undo!);
    expect(
      buildShoppingRows(items, NOW, emptyRestockState(), undone).list.find((entry) => entry.key === "milk")
        ?.notFound,
    ).toBe(true);
  });

  it("offers a Pantry add only when the row has a matching active Pantry item", () => {
    const items = fixture();
    const milk = items[0];
    const rows = buildShoppingRows(items, NOW, emptyRestockState(), emptyShoppingState()).list;
    const milkRow = rows.find((entry) => entry.key === "milk")!;
    const pastaRow = rows.find((entry) => entry.key === "pasta")!;

    expect(row(milkRow)).toMatchObject({ title: "Milk", quantity: 1, unit: "L" });
    expect(buildPantryOffer(milkRow, items, NOW)).toEqual({
      itemId: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      quantityBefore: 1,
      quantityAfter: 2,
    });
    expect(buildPantryOffer(pastaRow, items, NOW)).toMatchObject({
      itemId: "pasta",
      title: "Pasta",
      quantity: 3,
      unit: "box",
      quantityBefore: 0,
      quantityAfter: 3,
    });

    // Got it still leaves the offer available for the matching item.
    const got = markShoppingGot(emptyShoppingState(), milk, NOW);
    expect(got.undo).not.toBeNull();
    expect(buildPantryOffer(milkRow, items, NOW)).not.toBeNull();

    expect(buildPantryOffer(milkRow, items.filter((entry) => entry.id !== "milk"), NOW)).toBeNull();
    expect(
      buildPantryOffer(
        milkRow,
        items.map((entry) => (entry.id === "milk" ? { ...entry, status: "done" as const } : entry)),
        NOW,
      ),
    ).toBeNull();
    expect(
      buildPantryOffer(
        { key: "restock:buy-1", title: "Milk", quantity: 1, unit: "L", group: "restock", reasons: ["Restock card"] },
        items,
        NOW,
      ),
    ).toBeNull();

    expect(addShoppingQuantityToItem(milk, 1)?.quantity).toBe(2);
    expect(addShoppingQuantityToItem({ ...milk, quantity: 998 }, 5)?.quantity).toBe(999);
    expect(addShoppingQuantityToItem({ ...milk, status: "done" }, 1)).toBeNull();
    expect(addShoppingQuantityToItem(milk, 0)).toBeNull();
  });

  it("keeps a Got it row hidden after Add to Pantry and keeps offers across reload", () => {
    const items = fixture();
    const milk = items[0];
    const got = markShoppingGot(emptyShoppingState(), milk, NOW);
    const gotView = buildShoppingRows(items, NOW, emptyRestockState(), got.state);
    expect(gotView.offers.map((entry) => entry.key)).toEqual(["milk"]);
    expect(parseShoppingState(serializeShoppingState(got.state)).rows.milk?.gotAt).toBe(NOW.toISOString());

    const reloadedGot = buildShoppingRows(
      items,
      NOW,
      emptyRestockState(),
      parseShoppingState(serializeShoppingState(got.state)),
    );
    expect(reloadedGot.offers.map((entry) => entry.key)).toEqual(["milk"]);
    expect(reloadedGot.list.some((entry) => entry.key === "milk")).toBe(false);

    const after = addShoppingQuantityToItem(milk, 2)!;
    const kept = keepShoppingGotAfterPantryAdd(got.state, milk, after, NOW);
    const raised = items.map((entry) => (entry.id === "milk" ? after : entry));
    const afterAdd = buildShoppingRows(raised, NOW, emptyRestockState(), kept);
    expect(afterAdd.list.some((entry) => entry.key === "milk")).toBe(false);
    expect(afterAdd.offers).toEqual([]);
    expect(kept.rows.milk).toMatchObject({
      quantity: after.quantity,
      expiresAt: after.expiresAt,
      gotAt: NOW.toISOString(),
      pantryAddedAt: NOW.toISOString(),
    });

    const reloadedAdd = buildShoppingRows(
      raised,
      NOW,
      emptyRestockState(),
      parseShoppingState(serializeShoppingState(kept)),
    );
    expect(reloadedAdd.list.some((entry) => entry.key === "milk")).toBe(false);
    expect(reloadedAdd.offers).toEqual([]);

    // A later stock change still clears the kept mark.
    const changed = raised.map((entry) => (entry.id === "milk" ? { ...entry, quantity: 4 } : entry));
    const afterChange = buildShoppingRows(changed, NOW, emptyRestockState(), kept);
    expect(afterChange.list.some((entry) => entry.key === "milk")).toBe(true);
    expect(afterChange.state.rows.milk).toBeUndefined();

    const dismissed = dismissShoppingOffer(got.state, milk, NOW);
    const dismissedView = buildShoppingRows(
      items,
      NOW,
      emptyRestockState(),
      parseShoppingState(serializeShoppingState(dismissed)),
    );
    expect(dismissedView.offers).toEqual([]);
    expect(dismissedView.list.some((entry) => entry.key === "milk")).toBe(false);
    expect(dismissed.rows.milk?.pantryOfferDismissedAt).toBe(NOW.toISOString());
  });

  it("keeps restock rows separate and round-trips shopping marks", () => {
    const items = fixture();
    const milk = items[0];
    const restockState = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(milk, NOW, "buy-1", "2027-01-05")!,
    );
    const got = markShoppingGot(emptyShoppingState(), milk, NOW);
    const view = buildShoppingRows(items, NOW, restockState, got.state);
    expect(view.list.filter((entry) => entry.title === "Milk")).toHaveLength(1);
    expect(view.list.find((entry) => entry.title === "Milk")?.group).toBe("restock");
    expect(view.state.rows.milk).toBeUndefined();
    expect(view.offers).toEqual([]);
    expect(view.list.some((entry) => entry.key === "restock:buy-1")).toBe(true);

    const marked = markShoppingNotFound(emptyShoppingState(), milk, NOW).state;
    expect(parseShoppingState(serializeShoppingState(marked))).toEqual(marked);
    expect(parseShoppingState(null)).toEqual(emptyShoppingState());
    expect(parseShoppingState("not-json")).toEqual(emptyShoppingState());
    expect(
      parseShoppingState(JSON.stringify({ version: 1, rows: { milk: { quantity: 1, expiresAt: null } } })),
    ).toEqual(emptyShoppingState());
    expect(
      parseShoppingState(
        JSON.stringify({ version: 2, rows: { milk: { quantity: 1, expiresAt: null, notFoundAt: NOW.toISOString() } } }),
      ),
    ).toEqual(emptyShoppingState());
  });
});
