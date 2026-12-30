import { describe, expect, it } from "vitest";
import { addDays, endOfDay } from "../lib/dates";
import {
  createFocusClearUndoRecord,
  focusClearUndoStore,
  loadStoredFocusClearUndo,
  FOCUS_CLEAR_UNDO_STORAGE_KEY,
} from "../lib/focus-clear-undo";
import {
  parseFocusLog,
  restoreFocusHistory,
  serializeFocusLog,
  type FocusLogEntry,
} from "../lib/focus-log";
import {
  DELETED_ITEM_UNDO_STORAGE_KEY,
  RESTOCK_UNDO_STORAGE_KEY,
  SHOPPING_ROW_UNDO_STORAGE_KEY,
  createDeletedItemUndoRecord,
  createRestockUndoRecord,
  createShoppingRowUndoRecord,
  deletedItemUndoStore,
  restockUndoStore,
  shoppingRowUndoStore,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_TTL_MS } from "../lib/kept-undo";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
} from "../lib/pantry";
import {
  buyPantryRestock,
  clearPantryShoppingNotFound,
  completePantryRestock,
  deletePantryItem,
  gotPantryShoppingRow,
  markPantryShoppingNotFound,
  movePantryShoppingToNextWeek,
  removePantryRestock,
  undoDeletePantryItem,
  undoPantryRestock,
  undoPantryShoppingChange,
  type PantryDataState,
} from "../lib/pantry-actions";
import { buildShoppingRows, emptyShoppingState } from "../lib/shopping";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const JAN_5 = "2027-01-05";
const HOUR = 60 * 60 * 1000;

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

function shoppingAfter(data: PantryDataState, itemId: string) {
  const target = data.items.find((entry) => entry.id === itemId);
  return {
    row: data.shoppingState.rows[itemId] ?? null,
    itemQuantity: target?.quantity ?? 0,
    itemExpiresAt: target?.expiresAt ?? null,
  };
}

function makeData(overrides: Partial<PantryDataState> = {}): PantryDataState {
  return {
    items: [
      item({ id: "milk", title: "Milk", quantity: 1, unit: "L", lowStockThreshold: 1 }),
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
        id: "bread",
        title: "Bread",
        category: "Home",
        quantity: 1,
        unit: null,
        lowStockThreshold: null,
      }),
    ],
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

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

function focusEntry(index: number, finishedAt: Date): FocusLogEntry {
  return {
    id: `focus-${index}`,
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    minutes: 25,
    finishedAt: finishedAt.toISOString(),
  };
}

describe("kept Undo for focus history clear", () => {
  it("survives a reload, restores into newer sessions, and expires at 24 hours", () => {
    const entries = [
      focusEntry(2, NOW),
      focusEntry(1, new Date(NOW.getTime() - 60_000)),
    ];
    const record = createFocusClearUndoRecord(entries, NOW);
    const storage = fakeStorage();
    focusClearUndoStore.persist(storage, record);
    expect(storage.data.has(FOCUS_CLEAR_UNDO_STORAGE_KEY)).toBe(true);
    expect(FOCUS_CLEAR_UNDO_STORAGE_KEY).toBe("daystack:focus-history-undo:v1");

    // A reload reads the snapshot again from storage and still offers Undo.
    const reloaded = loadStoredFocusClearUndo(storage, new Date(NOW.getTime() + 2 * HOUR));
    expect(reloaded).not.toBeNull();
    expect(reloaded?.entries.map((entry) => entry.id)).toEqual(["focus-2", "focus-1"]);

    const newer = focusEntry(3, new Date(NOW.getTime() + 30_000));
    const restored = restoreFocusHistory([newer], reloaded!.entries);
    expect(restored.map((entry) => entry.id)).toEqual(["focus-3", "focus-2", "focus-1"]);
    // The restored log is valid serialized focus history for the reloaded app.
    expect(parseFocusLog(serializeFocusLog(restored)).map((entry) => entry.id)).toEqual([
      "focus-3",
      "focus-2",
      "focus-1",
    ]);

    const expiredStorage = fakeStorage();
    focusClearUndoStore.persist(expiredStorage, record);
    const exactExpiry = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(loadStoredFocusClearUndo(expiredStorage, new Date(exactExpiry.getTime() - 1))).not.toBeNull();
    expect(loadStoredFocusClearUndo(expiredStorage, nowPlus(exactExpiry, 1))).toBeNull();
    expect(expiredStorage.data.has(FOCUS_CLEAR_UNDO_STORAGE_KEY)).toBe(false);
  });
});

function nowPlus(date: Date, ms: number): Date {
  return new Date(date.getTime() + ms);
}

describe("kept Undo for a deleted Pantry item", () => {
  it("survives a reload, restores the card, history, and restock row, then expires", () => {
    const milk = item({ id: "milk", title: "Milk", quantity: 1, unit: "L", lowStockThreshold: 1 });
    const purchase = buildRestockPurchase(milk, NOW, "buy-milk", JAN_5)!;
    const before = makeData({
      items: [milk, ...makeData().items.slice(1)],
      restockState: addRestockPurchase(emptyRestockState(), purchase),
    });
    const deleted = deletePantryItem(before, "milk", NOW, makeIds());
    expect(deleted.deleted).toBe(true);
    expect(deleted.historyEntryId).not.toBeNull();
    expect(deleted.data.itemHistory[0]).toMatchObject({ kind: "deleted", itemId: "milk" });
    expect(deleted.data.restockState.purchases).toEqual([]);

    const record = createDeletedItemUndoRecord(
      {
        item: milk,
        index: 0,
        historyEntryId: deleted.historyEntryId,
        restockPurchases: before.restockState.purchases.filter((entry) => entry.itemId === "milk"),
      },
      NOW,
    );
    const storage = fakeStorage();
    deletedItemUndoStore.persist(storage, record);
    expect(storage.data.has(DELETED_ITEM_UNDO_STORAGE_KEY)).toBe(true);

    // A reload, plus a newer card added after the delete.
    const afterReload: PantryDataState = {
      ...deleted.data,
      items: [...deleted.data.items, item({ id: "eggs", title: "Eggs", quantity: 6 })],
    };
    const reloaded = deletedItemUndoStore.load(storage, new Date(NOW.getTime() + 3 * HOUR));
    expect(reloaded).not.toBeNull();
    const undone = undoDeletePantryItem(afterReload, reloaded!.payload, new Date(NOW.getTime() + 3 * HOUR));
    expect(undone.restored).toBe(true);
    expect(undone.data.items.map((entry) => entry.id)).toEqual(["milk", "pasta", "bread", "eggs"]);
    expect(undone.data.items[0]).toEqual(milk);
    expect(undone.data.itemHistory.some((entry) => entry.kind === "deleted")).toBe(false);
    expect(undone.data.restockState.purchases.map((entry) => entry.id)).toEqual(["buy-milk"]);
    // A second undo does nothing because the item is already back.
    expect(undoDeletePantryItem(undone.data, reloaded!.payload, NOW).restored).toBe(false);

    const expiredStorage = fakeStorage();
    deletedItemUndoStore.persist(expiredStorage, record);
    const after24h = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(deletedItemUndoStore.load(expiredStorage, new Date(after24h.getTime() - 1))).not.toBeNull();
    expect(deletedItemUndoStore.load(expiredStorage, after24h)).toBeNull();
    expect(expiredStorage.data.has(DELETED_ITEM_UNDO_STORAGE_KEY)).toBe(false);
  });
});

describe("kept Undo for a restock change", () => {
  it("reloads and undoes a restock buy, then expires", () => {
    const state = makeData();
    const bought = buyPantryRestock(state, "milk", JAN_5, undefined, NOW, makeIds());
    expect(bought.purchase).not.toBeNull();
    const purchase = bought.purchase!;
    const record = createRestockUndoRecord(
      { kind: "buy", purchaseId: purchase.id, itemId: "milk" },
      purchase.title,
      NOW,
    );
    const storage = fakeStorage();
    restockUndoStore.persist(storage, record);
    expect(storage.data.has(RESTOCK_UNDO_STORAGE_KEY)).toBe(true);

    const reloaded = restockUndoStore.load(storage, new Date(NOW.getTime() + HOUR));
    expect(reloaded?.payload).toEqual({ kind: "buy", purchaseId: purchase.id, itemId: "milk" });
    expect(reloaded?.title).toBe("Milk");
    if (reloaded?.payload.kind !== "buy") throw new Error("expected a buy payload");
    const nextState = removePantryRestock(bought.data, reloaded.payload.purchaseId);
    expect(nextState.restockState.purchases).toEqual([]);

    const expiredStorage = fakeStorage();
    restockUndoStore.persist(expiredStorage, record);
    const after24h = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(restockUndoStore.load(expiredStorage, after24h)).toBeNull();
    expect(expiredStorage.data.has(RESTOCK_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("reloads and undoes a Restock row completion, then expires", () => {
    const state = makeData();
    const bought = buyPantryRestock(state, "milk", JAN_5, undefined, NOW, makeIds());
    const completed = completePantryRestock(bought.data, bought.purchase!.id, NOW, makeIds());
    expect(completed.completed).not.toBeNull();
    const completion = completed.completed!;
    expect(completed.data.items.find((entry) => entry.id === "milk")?.quantity).toBe(2);

    const record = createRestockUndoRecord({ kind: "complete", completed: completion }, completion.title, NOW);
    const storage = fakeStorage();
    restockUndoStore.persist(storage, record);
    const reloaded = restockUndoStore.load(storage, new Date(NOW.getTime() + 2 * HOUR));
    expect(reloaded).not.toBeNull();
    if (reloaded?.payload.kind !== "complete") throw new Error("expected a complete payload");
    const undone = undoPantryRestock(completed.data, reloaded.payload.completed, new Date(NOW.getTime() + 2 * HOUR));
    expect(undone.restored).toBe(true);
    expect(undone.data.items.find((entry) => entry.id === "milk")).toEqual(
      state.items.find((entry) => entry.id === "milk"),
    );
    expect(undone.data.restockState.purchases.map((entry) => entry.id)).toEqual([bought.purchase!.id]);

    const expiredStorage = fakeStorage();
    restockUndoStore.persist(expiredStorage, record);
    const after24h = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(restockUndoStore.load(expiredStorage, after24h)).toBeNull();
    expect(expiredStorage.data.has(RESTOCK_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("rejects malformed and far-future restock copies", () => {
    const state = makeData();
    const bought = buyPantryRestock(state, "milk", JAN_5, undefined, NOW, makeIds());
    const title = bought.purchase!.title;
    expect(
      restockUndoStore.parse(
        JSON.stringify({ version: 1, savedAt: NOW.toISOString(), title, payload: { kind: "buy" } }),
        NOW,
      ),
    ).toBeNull();
    const future = createRestockUndoRecord(
      { kind: "buy", purchaseId: bought.purchase!.id, itemId: "milk" },
      title,
      new Date(NOW.getTime() + 10 * 60 * 1000),
    );
    expect(restockUndoStore.parse(restockUndoStore.serialize(future), NOW)).toBeNull();
    expect(
      JSON.parse(
        restockUndoStore.serialize(
          createRestockUndoRecord({ kind: "buy", purchaseId: "p", itemId: "milk" }, title, NOW),
        ),
      ),
    ).toMatchObject({ version: 1 });
  });
});

describe("kept Undo for a shopping row change", () => {
  it("accepts every shopping row change kind with the same storage key", () => {
    for (const kind of ["got", "not-found", "clear-not-found", "move-next-week"] as const) {
      const record = createShoppingRowUndoRecord(
        {
          kind,
          token: { itemId: "milk", previous: null },
          after: { row: null, itemQuantity: 1, itemExpiresAt: expiryIn(1) },
        },
        "Milk",
        NOW,
      );
      const raw = shoppingRowUndoStore.serialize(record);
      expect(JSON.parse(raw)).toMatchObject({ version: 1, savedAt: NOW.toISOString(), title: "Milk" });
      expect(shoppingRowUndoStore.parse(raw, NOW)?.payload.kind).toBe(kind);
    }
  });

  it("reloads and undoes a row change, then expires", () => {
    const state = makeData();
    const row = buildShoppingRows(state.items, NOW, state.restockState, state.shoppingState).list.find(
      (entry) => entry.key === "milk",
    );
    if (!row) throw new Error("missing milk shopping row");
    const got = gotPantryShoppingRow(state, row, NOW);
    expect(got.undo).not.toBeNull();
    const rowGone = buildShoppingRows(got.data.items, NOW, got.data.restockState, got.data.shoppingState).list;
    expect(rowGone.some((entry) => entry.key === "milk")).toBe(false);

    const after = shoppingAfter(got.data, "milk");
    const record = createShoppingRowUndoRecord(
      { kind: "got", token: got.undo!, after },
      row.title,
      NOW,
    );
    const storage = fakeStorage();
    shoppingRowUndoStore.persist(storage, record);
    expect(storage.data.has(SHOPPING_ROW_UNDO_STORAGE_KEY)).toBe(true);

    const reloaded = shoppingRowUndoStore.load(storage, new Date(NOW.getTime() + HOUR));
    expect(reloaded?.payload).toEqual({ kind: "got", token: got.undo, after });
    const undone = undoPantryShoppingChange(got.data, reloaded!.payload.token);
    const back = buildShoppingRows(undone.items, NOW, undone.restockState, undone.shoppingState).list;
    expect(back.some((entry) => entry.key === "milk")).toBe(true);

    const expiredStorage = fakeStorage();
    shoppingRowUndoStore.persist(expiredStorage, record);
    const after24h = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    expect(shoppingRowUndoStore.load(expiredStorage, after24h)).toBeNull();
    expect(expiredStorage.data.has(SHOPPING_ROW_UNDO_STORAGE_KEY)).toBe(false);
  });

  it("reloads and undoes Not found, clear mark, and move to next week", () => {
    const state = makeData();
    const initialRow = buildShoppingRows(state.items, NOW, state.restockState, state.shoppingState).list.find(
      (entry) => entry.key === "milk",
    );
    if (!initialRow) throw new Error("missing milk shopping row");
    const later = new Date(NOW.getTime() + HOUR);

    const marked = markPantryShoppingNotFound(state, initialRow, NOW);
    if (!marked.undo) throw new Error("expected a Not found token");
    const markedRecord = createShoppingRowUndoRecord(
      { kind: "not-found", token: marked.undo, after: shoppingAfter(marked.data, "milk") },
      "Milk",
      NOW,
    );
    const markedStore = fakeStorage();
    shoppingRowUndoStore.persist(markedStore, markedRecord);
    const markedReloaded = shoppingRowUndoStore.load(markedStore, later);
    expect(markedReloaded?.payload.kind).toBe("not-found");
    const afterMarkUndo = undoPantryShoppingChange(marked.data, markedReloaded!.payload.token);
    const rowAfterMarkUndo = buildShoppingRows(
      afterMarkUndo.items,
      NOW,
      afterMarkUndo.restockState,
      afterMarkUndo.shoppingState,
    ).list.find((entry) => entry.key === "milk");
    expect(rowAfterMarkUndo?.notFound).toBeFalsy();

    const markedRow = buildShoppingRows(
      marked.data.items,
      NOW,
      marked.data.restockState,
      marked.data.shoppingState,
    ).list.find((entry) => entry.key === "milk");
    expect(markedRow?.notFound).toBe(true);
    const cleared = clearPantryShoppingNotFound(marked.data, markedRow!);
    if (!cleared.undo) throw new Error("expected a clear-mark token");
    const clearedRecord = createShoppingRowUndoRecord(
      { kind: "clear-not-found", token: cleared.undo, after: shoppingAfter(cleared.data, "milk") },
      "Milk",
      NOW,
    );
    const clearedStore = fakeStorage();
    shoppingRowUndoStore.persist(clearedStore, clearedRecord);
    const clearedReloaded = shoppingRowUndoStore.load(clearedStore, later);
    expect(clearedReloaded?.payload.kind).toBe("clear-not-found");
    expect(clearedReloaded?.payload.after.row).toBeNull();
    const afterClearUndo = undoPantryShoppingChange(cleared.data, clearedReloaded!.payload.token);
    expect(afterClearUndo.shoppingState.rows.milk?.notFoundAt).toBeTruthy();

    const moved = movePantryShoppingToNextWeek(marked.data, markedRow!, NOW);
    if (!moved.undo || !moved.until) throw new Error("expected a move token");
    const movedRecord = createShoppingRowUndoRecord(
      { kind: "move-next-week", token: moved.undo, after: shoppingAfter(moved.data, "milk") },
      "Milk",
      NOW,
    );
    const movedStore = fakeStorage();
    shoppingRowUndoStore.persist(movedStore, movedRecord);
    const movedReloaded = shoppingRowUndoStore.load(movedStore, later);
    expect(movedReloaded?.payload.kind).toBe("move-next-week");
    const afterMoveUndo = undoPantryShoppingChange(moved.data, movedReloaded!.payload.token);
    const rowAfterMoveUndo = buildShoppingRows(
      afterMoveUndo.items,
      NOW,
      afterMoveUndo.restockState,
      afterMoveUndo.shoppingState,
    ).list.find((entry) => entry.key === "milk");
    expect(rowAfterMoveUndo?.notFound).toBe(true);
    expect(afterMoveUndo.shoppingState.rows.milk?.laterUntil).toBeUndefined();

    expect(shoppingRowUndoStore.load(movedStore, new Date(NOW.getTime() + KEPT_UNDO_TTL_MS))).toBeNull();
    expect(movedStore.data.has(SHOPPING_ROW_UNDO_STORAGE_KEY)).toBe(false);
  });
});
