import { describe, expect, it } from "vitest";
import { cardEditInputFromItem } from "../lib/card-edit";
import {
  cardCompleteUndoStore,
  cardEditUndoStore,
  cardSplitUndoStore,
  createCardCompleteUndoRecord,
  createCardEditUndoRecord,
  createCardSplitUndoRecord,
  createPantryAddUndoRecord,
  createRepeatUndoRecord,
  pantryAddUndoStore,
  repeatUndoStore,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { KEPT_UNDO_TTL_MS } from "../lib/kept-undo";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
  removeRestockPurchase,
} from "../lib/pantry";
import {
  addPantryShoppingItem,
  changePantryQuickRepeatCycle,
  completePantryItem,
  gotPantryShoppingRow,
  pausePantryQuickRepeat,
  quickRepeatPantryItem,
  restorePantryItem,
  splitPantryItem,
  undoCompletePantryItem,
  undoPantryShoppingAdd,
  undoSplitPantryItem,
  updatePantryItem,
  type PantryDataState,
} from "../lib/pantry-actions";
import { emptyShoppingState } from "../lib/shopping";
import type { Item } from "../lib/types";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const HOUR = 60 * 60 * 1000;
const JAN_5 = "2027-01-05";
const EXPIRY = new Date(2026, 11, 25, 23, 59, 59).toISOString();

function item(overrides: Partial<Item> = {}): Item {
  return {
    id: "task",
    title: "Task",
    category: "Home",
    nextAction: "Do it.",
    dueAt: null,
    dueTime: null,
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
    completedAt: null,
    snoozedUntil: null,
    unit: null,
    lowStockThreshold: null,
    ...overrides,
  };
}

function fakeStorage() {
  const data = new Map<string, string>();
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

function makeData(overrides: Partial<PantryDataState> = {}): PantryDataState {
  return {
    items: [],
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

/** Persists one copy, reads it back after a reload, and checks the 24-hour end. */
function reloadAndCheckExpiry<T>(
  store: {
    persist(storage: ReturnType<typeof fakeStorage>, record: T): void;
    load(storage: ReturnType<typeof fakeStorage>, now: Date): T | null;
  },
  key: string,
  record: T,
) {
  const storage = fakeStorage();
  store.persist(storage, record);
  expect(storage.data.has(key)).toBe(true);
  const reloaded = store.load(storage, new Date(NOW.getTime() + 2 * HOUR));
  expect(reloaded).not.toBeNull();
  expect(storage.data.has(key)).toBe(true);

  const expiredAt = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
  expect(store.load(storage, new Date(expiredAt.getTime() - 1))).not.toBeNull();
  expect(store.load(storage, expiredAt)).toBeNull();
  expect(storage.data.has(key)).toBe(false);
  return reloaded as T;
}

describe("kept Undo for a card edit", () => {
  it("survives a reload, restores the card and its history, then expires after 24 hours", () => {
    const task = item();
    const updated = updatePantryItem(
      makeData({ items: [task] }),
      "task",
      { ...cardEditInputFromItem(task), title: "Edited task" },
      NOW,
      makeIds(),
    );
    expect(updated.outcome?.ok).toBe(true);
    if (!updated.outcome?.ok) return;
    const record = createCardEditUndoRecord(
      {
        itemId: "task",
        previous: updated.outcome.previous,
        after: updated.outcome.item,
        historyEntryIds: updated.outcome.historyEntryIds ?? [],
      },
      updated.outcome.item.title,
      NOW,
    );
    const reloaded = reloadAndCheckExpiry(
      cardEditUndoStore,
      KEPT_UNDO_KEYS.cardEdit,
      record,
    );
    expect(reloaded.title).toBe("Edited task");
    expect(reloaded.payload.previous.title).toBe("Task");

    const restored = restorePantryItem(
      updated.data,
      reloaded.payload.previous,
      reloaded.payload.historyEntryIds,
      NOW,
    );
    expect(restored.items.find((entry) => entry.id === "task")?.title).toBe("Task");
  });

  it("refuses a malformed edit copy", () => {
    const raw = JSON.stringify({
      version: 1,
      savedAt: NOW.toISOString(),
      title: "Task",
      payload: { itemId: "task", previous: item(), after: item({ id: "other" }), historyEntryIds: [] },
    });
    expect(cardEditUndoStore.parse(raw, NOW)).toBeNull();
  });
});

describe("kept Undo for repeat changes", () => {
  it("keeps pause, skip, cycle, and pause-until copies across reload and restores each one", () => {
    const repeating = item({ id: "repeat", title: "Repeat", repeatCycle: "weekly" });
    const state = makeData({ items: [repeating] });

    const paused = quickRepeatPantryItem(state, "repeat", "pause", NOW, makeIds());
    expect(paused.result?.changed).toBe(true);
    const pauseRecord = createRepeatUndoRecord(
      { kind: "pause", previous: repeating, after: paused.data.items[0], historyEntryIds: [] },
      repeating.title,
      NOW,
    );
    const pauseReloaded = reloadAndCheckExpiry(
      repeatUndoStore,
      KEPT_UNDO_KEYS.repeat,
      pauseRecord,
    );
    expect(pauseReloaded.payload.kind).toBe("pause");
    expect(
      restorePantryItem(paused.data, pauseReloaded.payload.previous, [], NOW).items[0],
    ).toEqual(repeating);

    const skipped = quickRepeatPantryItem(state, "repeat", "skip", NOW, makeIds());
    expect(skipped.result?.changed).toBe(true);
    const skipRecord = createRepeatUndoRecord(
      {
        kind: "skip",
        previous: repeating,
        after: skipped.data.items[0],
        historyEntryIds: skipped.historyEntryIds,
      },
      repeating.title,
      NOW,
    );
    const skipReloaded = repeatUndoStore.load(
      (() => {
        const storage = fakeStorage();
        repeatUndoStore.persist(storage, skipRecord);
        return storage;
      })(),
      new Date(NOW.getTime() + HOUR),
    );
    expect(skipReloaded?.payload.kind).toBe("skip");
    expect(
      restorePantryItem(skipped.data, skipReloaded!.payload.previous, skipReloaded!.payload.historyEntryIds, NOW)
        .items[0],
    ).toEqual(repeating);

    const cycled = changePantryQuickRepeatCycle(state, "repeat", "daily", NOW, makeIds());
    expect(cycled.result?.changed).toBe(true);
    const cycleRecord = createRepeatUndoRecord(
      {
        kind: "cycle",
        previous: repeating,
        after: cycled.data.items[0],
        historyEntryIds: cycled.result?.historyEntryIds ?? [],
      },
      repeating.title,
      NOW,
    );
    const cycleReloaded = reloadAndCheckExpiry(repeatUndoStore, KEPT_UNDO_KEYS.repeat, cycleRecord);
    expect(cycleReloaded.payload.kind).toBe("cycle");
    expect(
      restorePantryItem(cycled.data, cycleReloaded.payload.previous, cycleReloaded.payload.historyEntryIds, NOW)
        .items[0],
    ).toEqual(repeating);

    const pausedUntil = pausePantryQuickRepeat(state, "repeat", "2026-12-31", NOW);
    expect(pausedUntil.result?.changed).toBe(true);
    const pauseUntilRecord = createRepeatUndoRecord(
      { kind: "pause-until", previous: repeating, after: pausedUntil.data.items[0], historyEntryIds: [] },
      repeating.title,
      NOW,
    );
    const pauseUntilReloaded = repeatUndoStore.parse(
      repeatUndoStore.serialize(pauseUntilRecord),
      new Date(NOW.getTime() + HOUR),
    );
    expect(pauseUntilReloaded?.payload.kind).toBe("pause-until");
    expect(
      restorePantryItem(pausedUntil.data, pauseUntilReloaded!.payload.previous, [], NOW).items[0],
    ).toEqual(repeating);
  });
});

describe("kept Undo for card complete", () => {
  it("survives a reload, reopens the card, removes the spawned copy, then expires", () => {
    const repeating = item({ id: "repeat", title: "Repeat", repeatCycle: "weekly" });
    const completed = completePantryItem(makeData({ items: [repeating] }), "repeat", NOW, makeIds());
    expect(completed.result).not.toBeNull();
    const result = completed.result!;
    expect(result.spawnedId).not.toBeNull();
    const record = createCardCompleteUndoRecord(
      {
        completedItem: result.completedItem,
        spawnedItem: result.spawnedItem,
        historyEntryId: result.historyEntryId,
        spawnedHistoryEntryId: result.spawnedHistoryEntryId,
      },
      NOW,
    );
    const reloaded = reloadAndCheckExpiry(
      cardCompleteUndoStore,
      KEPT_UNDO_KEYS.cardComplete,
      record,
    );
    expect(reloaded.payload.spawnedItem?.id).toBe(result.spawnedId);

    const restored = undoCompletePantryItem(
      completed.data,
      reloaded.payload.completedItem.id,
      reloaded.payload.spawnedItem?.id ?? null,
      reloaded.payload.historyEntryId,
      reloaded.payload.spawnedHistoryEntryId,
    );
    expect(restored.items).toEqual([repeating]);
  });
});

describe("kept Undo for card split", () => {
  it("survives a reload, removes the first step, restores effort, then expires", () => {
    const task = item();
    const split = splitPantryItem(makeData({ items: [task] }), "task", NOW, makeIds());
    expect(split.result).not.toBeNull();
    const result = split.result!;
    const originalAfter = split.data.items.find((entry) => entry.id === "task")!;
    const firstStep = split.data.items.find((entry) => entry.id === result.firstStepId)!;
    const record = createCardSplitUndoRecord(
      {
        originalId: "task",
        firstStepId: result.firstStepId,
        previousEffort: result.previousEffort,
        historyEntryId: result.historyEntryId,
        originalAfter,
        firstStep,
      },
      NOW,
    );
    const reloaded = reloadAndCheckExpiry(cardSplitUndoStore, KEPT_UNDO_KEYS.cardSplit, record);
    expect(reloaded.title).toBe("Task");

    const restored = undoSplitPantryItem(
      split.data,
      reloaded.payload.originalId,
      reloaded.payload.firstStepId,
      reloaded.payload.previousEffort,
      reloaded.payload.historyEntryId,
    );
    expect(restored.items).toEqual([task]);
  });
});

describe("kept Undo for Add to Pantry", () => {
  it("survives a reload, lowers stock, restores the row and purchase, then expires", () => {
    const milk = item({
      id: "milk",
      title: "Milk",
      category: "Food",
      quantity: 0,
      unit: "L",
      lowStockThreshold: 2,
      expiresAt: EXPIRY,
    });
    const purchase = buildRestockPurchase(milk, NOW, "buy-milk", JAN_5)!;
    const base = makeData({
      items: [milk],
      restockState: addRestockPurchase(emptyRestockState(), purchase),
    });
    const row = {
      key: "milk",
      title: "Milk",
      quantity: 1,
      unit: "L",
      group: "low" as const,
      reasons: ["Low stock"],
    };
    const got = gotPantryShoppingRow(base, row, NOW);
    expect(got.undo).not.toBeNull();
    const added = addPantryShoppingItem(got.data, row, NOW, makeIds());
    expect(added.result).not.toBeNull();
    expect(added.undo).not.toBeNull();
    // The add raised stock above the purchase snapshot and dropped the restock row.
    expect(added.data.items[0].quantity).toBe(1);
    expect(added.data.restockState.purchases).toEqual([]);

    const record = createPantryAddUndoRecord(added.undo!, "Milk", NOW);
    const reloaded = reloadAndCheckExpiry(pantryAddUndoStore, KEPT_UNDO_KEYS.pantryAdd, record);
    expect(reloaded.title).toBe("Milk");

    const undone = undoPantryShoppingAdd(added.data, reloaded.payload, new Date(NOW.getTime() + HOUR));
    expect(undone.restored).toBe(true);
    expect(undone.data.items[0].quantity).toBe(0);
    expect(undone.data.itemHistory).toEqual([]);
    expect(undone.data.restockState.purchases.map((entry) => entry.id)).toEqual(["buy-milk"]);
    expect(undone.data.shoppingState.rows.milk?.pantryAddedAt).toBeUndefined();
    expect(undone.data.shoppingState.rows.milk?.gotAt).toBeTruthy();

    // A second undo refuses because stock no longer matches the add.
    expect(undoPantryShoppingAdd(undone.data, reloaded.payload, NOW).restored).toBe(false);
    expect(removeRestockPurchase(undone.data.restockState, "buy-milk").purchases).toEqual([]);
  });
});
