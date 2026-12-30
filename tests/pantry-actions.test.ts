import { describe, expect, it } from "vitest";
import { addDays, endOfDay, fromDateInputValue } from "../lib/dates";
import { cardEditInputFromItem } from "../lib/card-edit";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
  hideRestockCard,
  type RestockState,
} from "../lib/pantry";
import { buildShoppingRows, emptyShoppingState, type ShoppingState } from "../lib/shopping";
import {
  addPantryShoppingItem,
  adjustPantryQuantity,
  buyPantryRestock,
  changePantryQuickRepeatCycle,
  clearPantryShoppingNotFound,
  completePantryItem,
  completePantryRestock,
  completeShoppingTrip,
  deletePantryItem,
  dismissPantryShoppingOffer,
  editPantryRestock,
  gotPantryShoppingRow,
  laterPantryRestock,
  markPantryShoppingNotFound,
  movePantryShoppingToNextWeek,
  pausePantryQuickRepeat,
  quickRepeatPantryItem,
  removePantryRestock,
  recordAddedFoodHistory,
  restorePantryItem,
  splitPantryItem,
  undoCompletePantryItem,
  undoPantryRestock,
  undoPantryShoppingChange,
  undoShoppingTrip,
  undoSplitPantryItem,
  updatePantryItem,
  type PantryDataState,
} from "../lib/pantry-actions";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const JAN_5 = "2027-01-05";
const JAN_10 = "2027-01-10";

function expiryIn(days: number): string {
  return endOfDay(addDays(NOW, days)).toISOString();
}

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: expiryIn(1),
    amount: null,
    effortMins: 5,
    locationHint: "Fridge",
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

function pantryItems(): Item[] {
  return [
    item({ id: "milk", title: "Milk", quantity: 1, unit: "L", lowStockThreshold: 1, expiresAt: expiryIn(1) }),
    item({
      id: "pasta",
      title: "Pasta",
      quantity: 0,
      unit: "box",
      lowStockThreshold: 2,
      expiresAt: null,
      locationHint: "Cupboard",
    }),
    item({
      id: "spinach",
      title: "Spinach",
      quantity: 4,
      unit: "bag",
      lowStockThreshold: 1,
      expiresAt: expiryIn(10),
    }),
    item({ id: "bread", title: "Bread", category: "Home", quantity: 1, unit: null, lowStockThreshold: null }),
  ];
}

function makeData(overrides: Partial<PantryDataState> = {}): PantryDataState {
  return {
    items: pantryItems(),
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(),
    shoppingExtras: { extras: [] },
    ...overrides,
  };
}

function makeIds() {
  let next = 0;
  return () => `new-${++next}`;
}

function shoppingRow(data: PantryDataState, key: string, now = NOW) {
  const row = buildShoppingRows(data.items, now, data.restockState, data.shoppingState).list.find(
    (entry) => entry.key === key,
  );
  if (!row) throw new Error(`missing shopping row ${key}`);
  return row;
}

describe("Pantry action layer: history", () => {
  it("logs Added for new Food items and skips non-food items", () => {
    const created = [
      item({ id: "yogurt", title: "Yogurt" }),
      item({ id: "soap", title: "Soap", category: "Home" }),
    ];
    const history = recordAddedFoodHistory([], created, NOW, makeIds());
    expect(history).toHaveLength(1);
    expect(history[0]).toMatchObject({
      id: "new-1",
      itemId: "yogurt",
      itemTitle: "Yogurt",
      kind: "added",
      quantityAfter: 1,
      unit: "L",
    });
  });

  it("logs Stock edited on quantity stepper changes and clears stale restock rows", () => {
    const state = makeData();
    const restockState = addRestockPurchase(
      emptyRestockState(),
      buildRestockPurchase(state.items[0], NOW, "buy-milk", JAN_5)!,
    );
    const seeded = makeData({ restockState });
    const adjusted = adjustPantryQuantity(seeded, "milk", 1, NOW, makeIds());
    expect(adjusted.items.find((entry) => entry.id === "milk")?.quantity).toBe(2);
    expect(adjusted.restockState.purchases).toEqual([]);
    expect(adjusted.itemHistory).toHaveLength(1);
    expect(adjusted.itemHistory[0]).toMatchObject({
      kind: "stock-edit",
      itemId: "milk",
      quantityBefore: 1,
      quantityAfter: 2,
    });

    // No quantity change and non-food changes add no history row.
    expect(adjustPantryQuantity(adjusted, "milk", 0, NOW, makeIds()).itemHistory).toBe(adjusted.itemHistory);
    expect(adjustPantryQuantity(adjusted, "bread", 1, NOW, makeIds()).itemHistory).toBe(adjusted.itemHistory);
  });

  it("logs Used plus a spawned Added row and Undo removes both", () => {
    const coffee = item({
      id: "coffee",
      title: "Coffee",
      repeatCycle: "daily",
      dueAt: expiryIn(1),
      expiresAt: expiryIn(2),
      quantity: 1,
    });
    const state = makeData({ items: [coffee] });
    const outcome = completePantryItem(state, "coffee", NOW, makeIds());
    expect(outcome.result).not.toBeNull();
    expect(outcome.data.itemHistory.map((entry) => entry.kind).sort()).toEqual(["added", "used"]);
    expect(outcome.data.items.find((entry) => entry.id === "coffee")?.status).toBe("done");
    expect(outcome.result?.spawnedId).toBeTruthy();

    const undone = undoCompletePantryItem(
      outcome.data,
      "coffee",
      outcome.result?.spawnedId ?? null,
      outcome.result?.historyEntryId,
      outcome.result?.spawnedHistoryEntryId,
    );
    expect(undone.items).toHaveLength(1);
    expect(undone.items[0].status).toBe("open");
    expect(undone.itemHistory).toEqual([]);
  });

  it("logs card edits and deletes, then restores stock and removes history on Undo", () => {
    const state = makeData();
    const milk = state.items[0];
    const input = { ...cardEditInputFromItem(milk), expiryDate: JAN_10 };
    const edited = updatePantryItem(state, "milk", input, NOW, makeIds());
    expect(edited.outcome?.ok).toBe(true);
    expect(edited.data.itemHistory).toHaveLength(1);
    expect(edited.data.itemHistory[0].kind).toBe("expiry-change");
    expect(edited.data.items.find((entry) => entry.id === "milk")?.expiresAt).toBe(
      fromDateInputValue(JAN_10)?.toISOString(),
    );

    const restored = restorePantryItem(
      edited.data,
      milk,
      edited.outcome && edited.outcome.ok ? edited.outcome.historyEntryIds : [],
      NOW,
    );
    expect(restored.items.find((entry) => entry.id === "milk")).toEqual(milk);
    expect(restored.itemHistory).toEqual([]);

    const invalid = updatePantryItem(
      state,
      "milk",
      { ...cardEditInputFromItem(milk), title: "" },
      NOW,
      makeIds(),
    );
    expect(invalid.outcome?.ok).toBe(false);
    expect(invalid.data).toBe(state);

    const deleted = deletePantryItem(state, "milk", NOW, makeIds());
    expect(deleted.deleted).toBe(true);
    expect(deleted.data.items.some((entry) => entry.id === "milk")).toBe(false);
    expect(deleted.data.itemHistory[0]).toMatchObject({ kind: "deleted", itemId: "milk" });
  });

  it("completes and undoes a Restock row with stock, expiry, and history", () => {
    const state = makeData();
    const purchase = buildRestockPurchase(state.items[0], NOW, "buy-milk", JAN_5)!;
    const withCard = makeData({ restockState: addRestockPurchase(emptyRestockState(), purchase) });
    const completed = completePantryRestock(withCard, "buy-milk", NOW, makeIds());
    expect(completed.completed).not.toBeNull();
    expect(completed.data.items.find((entry) => entry.id === "milk")).toMatchObject({
      quantity: 2,
      expiresAt: fromDateInputValue(JAN_5)?.toISOString(),
    });
    expect(completed.data.restockState.purchases).toEqual([]);
    expect(completed.data.itemHistory[0]).toMatchObject({
      kind: "restock",
      quantityAdded: 1,
      quantityBefore: 1,
      quantityAfter: 2,
    });

    const undone = undoPantryRestock(completed.data, completed.completed!, NOW);
    expect(undone.restored).toBe(true);
    expect(undone.data.items.find((entry) => entry.id === "milk")).toEqual(state.items[0]);
    expect(undone.data.restockState.purchases).toEqual([purchase]);
    expect(undone.data.itemHistory).toEqual([]);

    const changed = makeData({
      items: completed.data.items.map((entry) =>
        entry.id === "milk" ? { ...entry, quantity: 9 } : entry,
      ),
    });
    expect(undoPantryRestock(changed, completed.completed!, NOW).restored).toBe(false);
  });

  it("logs quick repeat expiry changes and splits a Food card with history for Undo", () => {
    const coffee = item({
      id: "coffee",
      title: "Coffee",
      repeatCycle: "weekly",
      dueAt: null,
      expiresAt: expiryIn(2),
    });
    const state = makeData({ items: [coffee] });
    const skipped = quickRepeatPantryItem(state, "coffee", "skip", NOW, makeIds());
    expect(skipped.result?.changed).toBe(true);
    expect(skipped.data.itemHistory).toHaveLength(1);
    expect(skipped.data.itemHistory[0].kind).toBe("expiry-change");
    const restored = restorePantryItem(
      skipped.data,
      coffee,
      skipped.data.itemHistory.map((entry) => entry.id),
      NOW,
    );
    expect(restored.items[0]).toEqual(coffee);
    expect(restored.itemHistory).toEqual([]);

    const cycled = changePantryQuickRepeatCycle(state, "coffee", "daily", NOW, makeIds());
    expect(cycled.result?.changed).toBe(true);
    expect(cycled.result?.historyEntryIds).toHaveLength(cycled.data.itemHistory.length);
    expect(restorePantryItem(cycled.data, coffee, cycled.result?.historyEntryIds, NOW).items[0]).toEqual(coffee);

    const bigTask = item({ id: "big", title: "Big task", effortMins: 10, quantity: 1, unit: null });
    const split = splitPantryItem(makeData({ items: [bigTask] }), "big", NOW, makeIds());
    expect(split.result).not.toBeNull();
    expect(split.data.itemHistory).toHaveLength(1);
    expect(split.data.itemHistory[0]).toMatchObject({ kind: "added", itemId: split.result!.firstStepId });
    const unsplit = undoSplitPantryItem(
      split.data,
      "big",
      split.result!.firstStepId,
      split.result!.previousEffort,
      split.result?.historyEntryId,
    );
    expect(unsplit.items).toEqual([bigTask]);
    expect(unsplit.itemHistory).toEqual([]);
  });
});

describe("Pantry action layer: shopping rows", () => {
  it("Got it, Not found, clear, and Move to next week return Undo tokens at the data layer", () => {
    const state = makeData();
    const milk = shoppingRow(state, "milk");

    const got = gotPantryShoppingRow(state, milk, NOW);
    expect(got.undo).not.toBeNull();
    expect(buildShoppingRows(got.data.items, NOW, got.data.restockState, got.data.shoppingState).list.some((entry) => entry.key === "milk")).toBe(false);
    expect(buildShoppingRows(got.data.items, NOW, got.data.restockState, got.data.shoppingState).offers.map((entry) => entry.key)).toEqual(["milk"]);
    const gotUndone = undoPantryShoppingChange(got.data, got.undo!);
    expect(buildShoppingRows(gotUndone.items, NOW, gotUndone.restockState, gotUndone.shoppingState).list.some((entry) => entry.key === "milk")).toBe(true);

    const marked = markPantryShoppingNotFound(state, milk, NOW);
    expect(shoppingRow(marked.data, "milk").notFound).toBe(true);
    expect(markPantryShoppingNotFound(marked.data, shoppingRow(marked.data, "milk"), NOW).undo).toBeNull();
    const cleared = clearPantryShoppingNotFound(marked.data, shoppingRow(marked.data, "milk"));
    expect(cleared.undo).not.toBeNull();
    expect(shoppingRow(cleared.data, "milk").notFound).toBeUndefined();
    expect(shoppingRow(undoPantryShoppingChange(cleared.data, cleared.undo!), "milk").notFound).toBe(true);

    const moved = movePantryShoppingToNextWeek(marked.data, shoppingRow(marked.data, "milk"), NOW);
    expect(moved.undo).not.toBeNull();
    expect(moved.until).toBe(addDays(NOW, 7).toISOString());
    expect(buildShoppingRows(moved.data.items, NOW, moved.data.restockState, moved.data.shoppingState).list.some((entry) => entry.key === "milk")).toBe(false);
    expect(buildShoppingRows(moved.data.items, addDays(NOW, 6), moved.data.restockState, moved.data.shoppingState).list.some((entry) => entry.key === "milk")).toBe(false);
    expect(shoppingRow(moved.data, "milk", addDays(NOW, 7)).notFound).toBeUndefined();
    expect(shoppingRow(undoPantryShoppingChange(moved.data, moved.undo!), "milk").notFound).toBe(true);

    // Restock rows are not normal shopping rows; missing items do nothing.
    const restockEntry = { key: "restock:buy-1", title: "Milk", quantity: 1, unit: "L", group: "restock" as const, reasons: ["Restock card"] };
    expect(gotPantryShoppingRow(state, restockEntry, NOW).undo).toBeNull();
    expect(markPantryShoppingNotFound(state, restockEntry, NOW).undo).toBeNull();
    expect(clearPantryShoppingNotFound(state, restockEntry).undo).toBeNull();
    expect(movePantryShoppingToNextWeek(state, restockEntry, NOW).undo).toBeNull();
    expect(gotPantryShoppingRow(state, { ...milk, key: "missing" }, NOW).undo).toBeNull();
  });

  it("adds a Got it row to Pantry once, logs stock, keeps it hidden, and handles Not now", () => {
    const state = makeData();
    const milk = shoppingRow(state, "milk");
    const got = gotPantryShoppingRow(state, milk, NOW);
    const added = addPantryShoppingItem(got.data, milk, NOW, makeIds());
    expect(added.result).not.toBeNull();
    expect(added.result).toMatchObject({
      itemId: "milk",
      quantityAdded: 1,
      quantityBefore: 1,
      quantityAfter: 2,
    });
    expect(added.data.items.find((entry) => entry.id === "milk")?.quantity).toBe(2);
    expect(added.data.itemHistory[0]).toMatchObject({ kind: "stock-edit", quantityBefore: 1, quantityAfter: 2 });
    expect(buildShoppingRows(added.data.items, NOW, added.data.restockState, added.data.shoppingState).list.some((entry) => entry.key === "milk")).toBe(false);
    expect(buildShoppingRows(added.data.items, NOW, added.data.restockState, added.data.shoppingState).offers).toEqual([]);
    expect(added.data.shoppingState.rows.milk).toMatchObject({ quantity: 2, pantryAddedAt: NOW.toISOString() });

    // A repeated Add to Pantry call with the same stale row changes nothing.
    const repeatAdd = addPantryShoppingItem(added.data, milk, NOW, makeIds());
    expect(repeatAdd.result).toBeNull();
    expect(repeatAdd.data).toBe(added.data);

    const dismissed = dismissPantryShoppingOffer(got.data, milk, NOW);
    expect(dismissed.dismissed).toBe(true);
    expect(buildShoppingRows(dismissed.data.items, NOW, dismissed.data.restockState, dismissed.data.shoppingState).offers).toEqual([]);
    expect(dismissPantryShoppingOffer(dismissed.data, milk, NOW).dismissed).toBe(false);
  });
});

describe("shopping trip mode", () => {
  it("full trip adds every ticked row with its amount and new expiry", () => {
    const state = makeData();
    const rows = buildShoppingRows(state.items, NOW, state.restockState, state.shoppingState).list;
    const entries = rows.map((entry) => ({
      entry,
      newExpiry: entry.key === "milk" ? JAN_5 : JAN_10,
    }));
    const outcome = completeShoppingTrip(state, entries, NOW, makeIds());
    expect(outcome).not.toBeNull();
    if (!outcome) return;
    expect(outcome.result.count).toBe(2);
    expect(outcome.result.totalQuantity).toBe(4);
    expect(outcome.result.added.map((row) => [row.itemId, row.quantityBefore, row.quantityAfter])).toEqual([
      ["milk", 1, 2],
      ["pasta", 0, 3],
    ]);
    expect(outcome.data.items.find((entry) => entry.id === "milk")).toMatchObject({
      quantity: 2,
      expiresAt: fromDateInputValue(JAN_5)?.toISOString(),
    });
    expect(outcome.data.items.find((entry) => entry.id === "pasta")).toMatchObject({
      quantity: 3,
      expiresAt: fromDateInputValue(JAN_10)?.toISOString(),
    });
    // Untouched items stay the same.
    expect(outcome.data.items.find((entry) => entry.id === "spinach")).toEqual(state.items[2]);
    // History has a stock edit and an expiry change for each row.
    expect(outcome.data.itemHistory.filter((entry) => entry.kind === "stock-edit")).toHaveLength(2);
    expect(outcome.data.itemHistory.filter((entry) => entry.kind === "expiry-change")).toHaveLength(2);
    expect(outcome.data.itemHistory).toHaveLength(4);
    // Both rows are hidden, and neither shows a Pantry add offer.
    const view = buildShoppingRows(
      outcome.data.items,
      NOW,
      outcome.data.restockState,
      outcome.data.shoppingState,
    );
    expect(view.list).toEqual([]);
    expect(view.offers).toEqual([]);
    expect(outcome.data.shoppingState.rows.milk).toMatchObject({ pantryAddedAt: NOW.toISOString() });
    expect(outcome.data.shoppingState.rows.pasta).toMatchObject({ pantryAddedAt: NOW.toISOString() });
  });

  it("partly ticked trip changes only the ticked row and leaves the rest on the list", () => {
    const state = makeData();
    const milk = shoppingRow(state, "milk");
    const outcome = completeShoppingTrip(
      state,
      [{ entry: milk, newExpiry: JAN_5 }],
      NOW,
      makeIds(),
    );
    expect(outcome?.result.count).toBe(1);
    expect(outcome?.result.added.map((row) => row.itemId)).toEqual(["milk"]);
    expect(outcome?.data.items.find((entry) => entry.id === "milk")).toMatchObject({
      quantity: 2,
      expiresAt: fromDateInputValue(JAN_5)?.toISOString(),
    });
    expect(outcome?.data.items.find((entry) => entry.id === "pasta")).toEqual(state.items[1]);
    const view = buildShoppingRows(
      outcome!.data.items,
      NOW,
      outcome!.data.restockState,
      outcome!.data.shoppingState,
    );
    expect(view.list.map((entry) => entry.key)).toEqual(["pasta"]);
    expect(view.offers).toEqual([]);
    expect(outcome?.data.itemHistory.filter((entry) => entry.itemId === "milk")).toHaveLength(2);
    expect(outcome?.data.itemHistory.filter((entry) => entry.itemId === "pasta")).toHaveLength(0);
  });

  it("edited bought amounts change stock, history, the total, and Undo", () => {
    const state = makeData();
    const milk = shoppingRow(state, "milk");
    const pasta = shoppingRow(state, "pasta");
    const outcome = completeShoppingTrip(
      state,
      [
        { entry: milk, newExpiry: JAN_5, quantity: 2.5 },
        { entry: pasta, newExpiry: JAN_10, quantity: 4 },
      ],
      NOW,
      makeIds(),
    );
    expect(outcome).not.toBeNull();
    if (!outcome) return;
    expect(outcome.result.totalQuantity).toBe(6.5);
    expect(outcome.result.added.map((row) => [row.itemId, row.quantityAdded, row.quantityBefore, row.quantityAfter])).toEqual([
      ["milk", 2.5, 1, 3.5],
      ["pasta", 4, 0, 4],
    ]);
    expect(outcome.data.items.find((entry) => entry.id === "milk")?.quantity).toBe(3.5);
    expect(outcome.data.items.find((entry) => entry.id === "pasta")?.quantity).toBe(4);
    expect(
      outcome.data.itemHistory
        .filter((entry) => entry.kind === "stock-edit")
        .map((entry) => [entry.itemId, entry.quantityBefore, entry.quantityAfter])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["milk", 1, 3.5],
      ["pasta", 0, 4],
    ]);
    const undone = undoShoppingTrip(outcome.data, outcome.result.undo);
    expect(undone.restored).toBe(true);
    expect(undone.data.items.find((entry) => entry.id === "milk")?.quantity).toBe(1);
    expect(undone.data.items.find((entry) => entry.id === "pasta")?.quantity).toBe(0);
  });

  it("one Undo restores every row, stock value, expiry, history, and pre-trip mark", () => {
    const priorState: ShoppingState = {
      rows: {
        milk: { quantity: 1, expiresAt: expiryIn(1), notFoundAt: new Date(NOW.getTime() - 60_000).toISOString() },
      },
    };
    const priorRestock: RestockState = hideRestockCard(emptyRestockState(), "spinach", NOW);
    const existingHistory = recordAddedFoodHistory([], [stateItem("spinach")], NOW, () => "prior-hist-1");
    const state = makeData({
      shoppingState: priorState,
      restockState: priorRestock,
      itemHistory: existingHistory,
    });
    const rows = buildShoppingRows(state.items, NOW, state.restockState, state.shoppingState).list;
    expect(rows.map((entry) => entry.key)).toEqual(["milk", "pasta"]);
    const outcome = completeShoppingTrip(
      state,
      rows.map((entry) => ({ entry, newExpiry: entry.key === "milk" ? JAN_5 : JAN_10 })),
      NOW,
      makeIds(),
    );
    expect(outcome).not.toBeNull();
    if (!outcome) return;

    const undone = undoShoppingTrip(outcome.data, outcome.result.undo);
    expect(undone.restored).toBe(true);
    expect(undone.data.items).toEqual(state.items);
    expect(undone.data.shoppingState).toEqual(priorState);
    expect(undone.data.restockState).toEqual(priorRestock);
    expect(undone.data.itemHistory).toEqual(existingHistory);
    const restoredView = buildShoppingRows(
      undone.data.items,
      NOW,
      undone.data.restockState,
      undone.data.shoppingState,
    );
    expect(restoredView.list.map((entry) => [entry.key, entry.notFound ?? false])).toEqual([
      ["milk", true],
      ["pasta", false],
    ]);

    // A later stock change blocks Undo so newer work is not overwritten.
    const changed = makeData({
      items: outcome.data.items.map((entry) =>
        entry.id === "milk" ? { ...entry, quantity: 8 } : entry,
      ),
      shoppingState: outcome.data.shoppingState,
      itemHistory: outcome.data.itemHistory,
      restockState: outcome.data.restockState,
    });
    const refused = undoShoppingTrip(changed, outcome.result.undo);
    expect(refused.restored).toBe(false);
    expect(refused.data).toBe(changed);
  });

  it("trip Undo keeps shopping marks and restock state added after the trip", () => {
    const state = makeData();
    const milk = shoppingRow(state, "milk");
    const outcome = completeShoppingTrip(state, [{ entry: milk, newExpiry: JAN_5 }], NOW, makeIds());
    expect(outcome).not.toBeNull();
    if (!outcome) return;
    const pastaAfter = shoppingRow(outcome.data, "pasta");
    const marked = markPantryShoppingNotFound(outcome.data, pastaAfter, NOW);
    expect(marked.undo).not.toBeNull();
    const later = laterPantryRestock(marked.data, "spinach", NOW);
    expect(later.until).not.toBeNull();

    const undone = undoShoppingTrip(later.data, outcome.result.undo);
    expect(undone.restored).toBe(true);
    expect(undone.data.items.find((entry) => entry.id === "milk")).toEqual(state.items[0]);
    expect(undone.data.items.find((entry) => entry.id === "pasta")).toEqual(state.items[1]);
    expect(undone.data.itemHistory).toEqual([]);
    expect(shoppingRow(undone.data, "milk").notFound).toBeUndefined();
    expect(shoppingRow(undone.data, "pasta").notFound).toBe(true);
    expect(undone.data.restockState.hiddenUntil.spinach).toBe(later.until);
  });

  it("rejects empty, restock, duplicate, and past-expiry trips without changing data", () => {
    const state = makeData();
    const milk = shoppingRow(state, "milk");
    const makeId = makeIds();
    expect(completeShoppingTrip(state, [], NOW, makeId)).toBeNull();
    expect(
      completeShoppingTrip(
        state,
        [
          {
            entry: {
              key: "restock:buy-1",
              title: "Milk",
              quantity: 1,
              unit: "L",
              group: "restock",
              reasons: ["Restock card"],
            },
            newExpiry: JAN_5,
          },
        ],
        NOW,
        makeId,
      ),
    ).toBeNull();
    expect(
      completeShoppingTrip(
        state,
        [
          { entry: milk, newExpiry: JAN_5 },
          { entry: milk, newExpiry: JAN_10 },
        ],
        NOW,
        makeId,
      ),
    ).toBeNull();
    expect(completeShoppingTrip(state, [{ entry: milk, newExpiry: "2026-12-20" }], NOW, makeId)).toBeNull();
    expect(completeShoppingTrip(state, [{ entry: milk, newExpiry: "bad-date" }], NOW, makeId)).toBeNull();
    expect(completeShoppingTrip(state, [{ entry: milk, newExpiry: "" }], NOW, makeId)).toBeNull();
    for (const quantity of [0, -2, 1000, Number.NaN, Number.POSITIVE_INFINITY, 0.001]) {
      expect(
        completeShoppingTrip(state, [{ entry: milk, newExpiry: JAN_5, quantity }], NOW, makeId),
      ).toBeNull();
    }
  });
});

describe("Pantry action layer: Restock rows and repeat pause", () => {
  it("buys, edits, removes, and hides Restock rows at the data layer", () => {
    const state = makeData();
    const bought = buyPantryRestock(state, "milk", JAN_5, undefined, NOW, () => "buy-new");
    expect(bought.purchase).toMatchObject({ id: "buy-new", itemId: "milk", newExpiry: JAN_5 });
    const list = buildShoppingRows(
      bought.data.items,
      NOW,
      bought.data.restockState,
      bought.data.shoppingState,
    ).list;
    expect(list.some((entry) => entry.key === "restock:buy-new")).toBe(true);
    expect(list.some((entry) => entry.key === "milk")).toBe(false);

    const edited = editPantryRestock(bought.data, "buy-new", { quantity: 3 }, NOW);
    expect(edited.saved).toBe(true);
    expect(edited.data.restockState.purchases[0]).toMatchObject({ quantity: 3, newExpiry: JAN_5 });
    expect(editPantryRestock(edited.data, "buy-new", { quantity: 0 }, NOW).saved).toBe(false);
    expect(editPantryRestock(edited.data, "missing", { quantity: 3 }, NOW).saved).toBe(false);

    const removed = removePantryRestock(edited.data, "buy-new");
    expect(removed.restockState.purchases).toEqual([]);
    expect(removePantryRestock(removed, "missing")).toBe(removed);

    const hidden = laterPantryRestock(state, "milk", NOW);
    expect(hidden.until).toBe(addDays(NOW, 3).toISOString());
    expect(hidden.data.restockState.hiddenUntil.milk).toBe(hidden.until);
    expect(laterPantryRestock(state, "missing", NOW).until).toBeNull();
    expect(buyPantryRestock(state, "missing", JAN_5, undefined, NOW, makeIds()).purchase).toBeNull();
  });

  it("pauses a repeating card without writing item history", () => {
    const coffee = item({
      id: "coffee",
      title: "Coffee",
      repeatCycle: "weekly",
      dueAt: null,
      expiresAt: expiryIn(2),
    });
    const state = makeData({ items: [coffee] });
    const paused = pausePantryQuickRepeat(state, "coffee", "2027-01-05", NOW);
    expect(paused.result?.changed).toBe(true);
    expect(paused.data.items[0]).toMatchObject({ repeatPaused: true, repeatPausedUntil: "2027-01-05" });
    expect(paused.data.itemHistory).toEqual([]);
    expect(restorePantryItem(paused.data, paused.result!.previous, [], NOW).items[0]).toEqual(coffee);
    expect(pausePantryQuickRepeat(state, "missing", "2027-01-05", NOW).result).toBeNull();
  });
});

function stateItem(id: string): Item {
  return pantryItems().find((entry) => entry.id === id)!;
}
