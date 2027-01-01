import { describe, expect, it } from "vitest";
import {
  createFocusClearUndoRecord,
  focusClearUndoStore,
} from "../lib/focus-clear-undo";
import {
  bulkCardsUndoStore,
  bulkPantryUndoStore,
  cardCompleteUndoStore,
  cardMergeUndoStore,
  cardEditUndoStore,
  cardSnoozeUndoStore,
  cardSplitUndoStore,
  createBulkCardsUndoRecord,
  createBulkPantryUndoRecord,
  createCardCompleteUndoRecord,
  createCardMergeUndoRecord,
  createCardEditUndoRecord,
  createCardSnoozeUndoRecord,
  createCardSplitUndoRecord,
  createDeletedItemUndoRecord,
  createPantryAddUndoRecord,
  createPantryMergeUndoRecord,
  createPantryWeekPlanUndoRecord,
  createShoppingOrderUndoRecord,
  createItemHistoryRestoreUndoRecord,
  createRepeatUndoRecord,
  createRestockUndoRecord,
  createReviewBulkMoveUndoRecord,
  createShoppingExtraUndoRecord,
  createShoppingRowUndoRecord,
  deletedItemUndoStore,
  pantryAddUndoStore,
  pantryMergeUndoStore,
  pantryWeekPlanUndoStore,
  shoppingOrderUndoStore,
  itemHistoryRestoreUndoStore,
  repeatUndoStore,
  restockUndoStore,
  reviewBulkMoveUndoStore,
  shoppingExtraUndoStore,
  shoppingRowUndoStore,
  type ShoppingRowUndoKind,
} from "../lib/kept-action-undo";
import { KEPT_UNDO_SLOTS } from "../lib/kept-action-slots";
import { KEPT_UNDO_TTL_MS } from "../lib/kept-undo";
import {
  captureKeptUndoRawValues,
  clearAllStoredKeptUndos,
  formatKeptUndoMadeAt,
  formatKeptUndoTimeLeft,
  loadKeptUndoRecoveryEntries,
  removeStoredKeptUndoCopy,
  restoreKeptUndoRawValues,
} from "../lib/kept-undo-catalog";
import { KEPT_UNDO_KEYS } from "../lib/kept-undo-keys";
import { createSafetyUndoRecord, serializeSafetyUndo } from "../lib/safety-undo";
import { emptyPantryWeekPlan } from "../lib/pantry-week-plan";
import { buildPantryHistoryEntry } from "../lib/item-history";
import { emptyShoppingOrder, normalizeShoppingOrder } from "../lib/shopping-order";
import { formatShortDate, formatTime } from "../lib/dates";
import { emptyRestockState } from "../lib/pantry";
import {
  completeShoppingTrip,
  type PantryDataState,
} from "../lib/pantry-actions";
import {
  createReminderClearUndoRecord,
  persistStoredReminderClearUndo,
} from "../lib/reminder-clear-undo";
import {
  createRestoreUndoRecord,
  persistStoredRestoreUndo,
} from "../lib/restore-undo";
import {
  createReviewClearUndoRecord,
  persistStoredReviewClearUndo,
} from "../lib/review-clear-undo";
import { emptyShoppingState } from "../lib/shopping";
import {
  persistStoredShoppingTripSummary,
  type ShoppingTripSummaryRecord,
} from "../lib/shopping-trip";
import { emptyReset } from "../lib/storage";
import type { Item } from "../lib/types";
import type { LocalBackupState } from "../lib/backup-restore";

const NOW = new Date(2026, 11, 23, 9, 0, 0);
const HOUR = 60 * 60 * 1000;
const MILK_EXPIRY = new Date(2026, 11, 25, 23, 59, 59).toISOString();
const DUE_AT = new Date(2026, 11, 24, 17, 0, 0).toISOString();

function item(): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: MILK_EXPIRY,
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
  };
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

const SECTIONS: LocalBackupState = {
  focusHistory: [],
  savedSearches: [],
  itemHistory: [],
  reminderHistory: [],
  restockState: emptyRestockState(),
  shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
  reviewMoveLog: [],
  focusGoalMinutes: 30,
  heatmapRange: 30,
  calendarReminderMinutes: 0,
  weekPlan: emptyPantryWeekPlan(),
  shoppingOrder: emptyShoppingOrder(),
};

function makeTripSummary(): ShoppingTripSummaryRecord {
  const row = {
    key: "milk",
    title: "Milk",
    quantity: 1,
    unit: "L",
    group: "low" as const,
    reasons: ["Low stock"],
  };
  const data: PantryDataState = {
    items: [item()],
    restockState: emptyRestockState(),
    itemHistory: [],
    shoppingState: emptyShoppingState(), shoppingExtras: { extras: [] },
  };
  let next = 0;
  const outcome = completeShoppingTrip(
    data,
    [{ entry: row, newExpiry: "2027-01-05", quantity: 2 }],
    NOW,
    () => `new-${++next}`,
  );
  if (!outcome) throw new Error("trip did not complete");
  return { summary: outcome.result, completedAt: NOW.toISOString() };
}

function seedAll(storage: ReturnType<typeof fakeStorage>) {
  persistStoredReviewClearUndo(
    storage,
    createReviewClearUndoRecord(
      [
        {
          id: "move-1",
          movedAt: NOW.toISOString(),
          itemId: "cards-1",
          itemTitle: "Card 1",
          fromDate: "2026-12-20",
          toDate: "2026-12-23",
        },
      ],
      NOW,
    ),
  );
  persistStoredReminderClearUndo(
    storage,
    createReminderClearUndoRecord(
      [
        {
          id: `card-1:${DUE_AT}`,
          itemId: "card-1",
          itemTitle: "Card 1",
          dueAt: DUE_AT,
          outcome: "shown",
          snoozedTo: null,
          occurredAt: NOW.toISOString(),
        },
        {
          id: `card-2:${DUE_AT}`,
          itemId: "card-2",
          itemTitle: "Card 2",
          dueAt: DUE_AT,
          outcome: "shown",
          snoozedTo: null,
          occurredAt: NOW.toISOString(),
        },
      ],
      NOW,
    ),
  );
  focusClearUndoStore.persist(
    storage,
    createFocusClearUndoRecord(
      [
        { id: "f-1", itemId: "card-1", itemTitle: "Card 1", minutes: 25, finishedAt: NOW.toISOString() },
        { id: "f-2", itemId: "card-2", itemTitle: "Card 2", minutes: 25, finishedAt: NOW.toISOString() },
      ],
      NOW,
    ),
  );
  deletedItemUndoStore.persist(
    storage,
    createDeletedItemUndoRecord(
      { item: item(), index: 0, historyEntryId: null, restockPurchases: [] },
      NOW,
    ),
  );
  restockUndoStore.persist(
    storage,
    createRestockUndoRecord({ kind: "buy", purchaseId: "buy-milk", itemId: "milk" }, "Milk", NOW),
  );
  shoppingRowUndoStore.persist(
    storage,
    createShoppingRowUndoRecord(
      {
        kind: "got",
        token: { itemId: "milk", previous: null },
        after: {
          row: { quantity: 1, expiresAt: null, gotAt: NOW.toISOString() },
          itemQuantity: 1,
          itemExpiresAt: null,
        },
      },
      "Milk",
      NOW,
    ),
  );
  cardEditUndoStore.persist(
    storage,
    createCardEditUndoRecord(
      {
        itemId: "milk",
        previous: item(),
        after: { ...item(), title: "Oat milk" },
        historyEntryIds: [],
      },
      "Oat milk",
      NOW,
    ),
  );
  repeatUndoStore.persist(
    storage,
    createRepeatUndoRecord(
      {
        kind: "pause",
        previous: { ...item(), repeatCycle: "weekly" },
        after: {
          ...item(),
          repeatCycle: "weekly",
          repeatPaused: true,
          repeatPausedBy: "you",
        },
        historyEntryIds: [],
      },
      "Milk",
      NOW,
    ),
  );
  const completed = { ...item(), status: "done" as const, completedAt: NOW.toISOString() };
  cardCompleteUndoStore.persist(
    storage,
    createCardCompleteUndoRecord(
      {
        completedItem: completed,
        spawnedItem: null,
        historyEntryId: null,
        spawnedHistoryEntryId: null,
      },
      NOW,
    ),
  );
  bulkCardsUndoStore.persist(
    storage,
    createBulkCardsUndoRecord(
      {
        kind: "close",
        entries: [
          {
            completedItem: completed,
            spawnedItem: null,
            historyEntryId: null,
            spawnedHistoryEntryId: null,
          },
          {
            completedItem: {
              ...item(),
              id: "eggs",
              title: "Eggs",
              status: "done",
              completedAt: NOW.toISOString(),
            },
            spawnedItem: null,
            historyEntryId: null,
            spawnedHistoryEntryId: null,
          },
        ],
      },
      NOW,
    ),
  );
  cardSplitUndoStore.persist(
    storage,
    createCardSplitUndoRecord(
      {
        originalId: "milk",
        firstStepId: "first-1",
        previousEffort: 5,
        historyEntryId: null,
        originalAfter: { ...item(), effortMins: 3 },
        firstStep: {
          ...item(),
          id: "first-1",
          title: "Start: Milk",
          effortMins: 2,
          firstStepOf: "milk",
        },
      },
      NOW,
    ),
  );
  const snoozedUntil = new Date(NOW.getTime() + 12 * HOUR).toISOString();
  cardSnoozeUndoStore.persist(
    storage,
    createCardSnoozeUndoRecord(
      {
        kind: "snooze",
        itemId: "milk",
        previous: item(),
        after: { ...item(), status: "snoozed", snoozedUntil },
      },
      "Milk",
      NOW,
    ),
  );
  reviewBulkMoveUndoStore.persist(
    storage,
    createReviewBulkMoveUndoRecord(
      {
        entries: [
          {
            id: "milk",
            before: { dueAt: DUE_AT, expiresAt: null },
            after: { ...item(), dueAt: new Date(NOW.getTime() + HOUR).toISOString(), expiresAt: null },
          },
          {
            id: "eggs",
            before: { dueAt: DUE_AT, expiresAt: null },
            after: {
              ...item(),
              id: "eggs",
              title: "Eggs",
              dueAt: new Date(NOW.getTime() + HOUR).toISOString(),
              expiresAt: null,
            },
          },
        ],
      },
      NOW,
    ),
  );
  pantryAddUndoStore.persist(
    storage,
    createPantryAddUndoRecord(
      {
        itemId: "milk",
        rowBefore: null,
        rowAfter: null,
        quantityBefore: 1,
        quantityAfter: 2,
        expiresAtAfter: MILK_EXPIRY,
        historyEntryId: "hist-add",
        removedPurchases: [],
      },
      "Milk",
      NOW,
    ),
  );
  shoppingExtraUndoStore.persist(
    storage,
    createShoppingExtraUndoRecord(
      {
        kind: "remove",
        extra: {
          id: "extra-1",
          title: "Dish soap",
          quantity: 1,
          unit: null,
          createdAt: NOW.toISOString(),
        },
        index: 0,
      },
      "Dish soap",
      NOW,
    ),
  );
  bulkPantryUndoStore.persist(
    storage,
    createBulkPantryUndoRecord(
      {
        entries: [
          {
            id: "milk",
            title: "Milk",
            before: { quantity: 1, expiresAt: MILK_EXPIRY },
            after: { quantity: 2, expiresAt: MILK_EXPIRY },
          },
        ],
      },
      NOW,
    ),
  );
  pantryMergeUndoStore.persist(
    storage,
    createPantryMergeUndoRecord(
      {
        change: {
          survivorId: "milk",
          survivorBefore: item(),
          survivorAfter: { ...item(), quantity: 3 },
          removed: [{ item: { ...item(), id: "milk-2" }, index: 1 }],
          historyEntryIds: [],
          foldedHistory: [],
          removedPurchases: [],
        },
      },
      NOW,
    ),
  );
  cardMergeUndoStore.persist(
    storage,
    createCardMergeUndoRecord(
      {
        change: {
          survivorId: "milk",
          survivorBefore: item(),
          survivorAfter: { ...item(), quantity: 2 },
          removed: [{ item: { ...item(), id: "milk-2" }, index: 1 }],
          historyEntryIds: [],
          foldedHistory: [],
          removedPurchases: [],
          retargetedSteps: [],
        },
      },
      NOW,
    ),
  );
  pantryWeekPlanUndoStore.persist(
    storage,
    createPantryWeekPlanUndoRecord(
      {
        change: {
          planBefore: emptyPantryWeekPlan(),
          planAfter: {
            version: 1,
            startKey: "2026-12-23",
            days: { "2026-12-24": ["milk"] },
          },
          extrasBefore: [],
          extrasAfter: [],
          addedIngredients: [],
        },
      },
      NOW,
    ),
  );
  const orderAfter = normalizeShoppingOrder({
    version: 1,
    enabled: true,
    sections: ["dairy", "produce", "frozen", "bakery", "pantry", "drinks", "household", "other"],
    assignments: { milk: "dairy" },
  });
  shoppingOrderUndoStore.persist(
    storage,
    createShoppingOrderUndoRecord(
      { change: { before: emptyShoppingOrder(), after: orderAfter } },
      NOW,
    ),
  );
  const deletedEntry = buildPantryHistoryEntry(
    "deleted",
    item(),
    null,
    NOW.toISOString(),
    "hist-deleted-milk",
  );
  itemHistoryRestoreUndoStore.persist(
    storage,
    createItemHistoryRestoreUndoRecord(
      {
        change: {
          entryId: deletedEntry.id,
          entry: deletedEntry,
          before: null,
          after: item(),
          historyEntryId: "hist-added-milk",
        },
      },
      NOW,
    ),
  );
  storage.setItem(
    KEPT_UNDO_KEYS.safety,
    serializeSafetyUndo(
      createSafetyUndoRecord(
        "reset",
        { items: [item()], reset: emptyReset(NOW) },
        SECTIONS,
        emptyPantryWeekPlan(),
        NOW,
      ),
    ),
  );
  persistStoredRestoreUndo(
    storage,
    createRestoreUndoRecord({ items: [], reset: emptyReset(NOW) }, SECTIONS, NOW),
  );
  persistStoredShoppingTripSummary(storage, makeTripSummary());
  storage.setItem(
    KEPT_UNDO_KEYS.itemHistoryClear,
    JSON.stringify({ version: 1, clearedAt: NOW.toISOString(), entries: [{
      id: "history-clear", itemId: "milk", itemTitle: "Milk", changedAt: NOW.toISOString(),
      kind: "added", quantityAdded: 1, quantityBefore: 0, quantityAfter: 1, unit: "L", expiryBefore: null, expiryAfter: null,
    }] }),
  );
  storage.setItem(
    KEPT_UNDO_KEYS.shoppingTripArchive,
    JSON.stringify({
      version: 1,
      clearedAt: NOW.toISOString(),
      entries: [
        {
          id: "trip-1",
          completedAt: new Date(NOW.getTime() - 60 * 60 * 1000).toISOString(),
          count: 1,
          totalQuantity: 2,
          added: [{ itemId: "milk", title: "Milk", unit: "carton", quantityAdded: 2 }],
          clearedExtras: [],
        },
      ],
    }),
  );
}

describe("kept Undo recovery catalog", () => {
  it("lists every active kept Undo copy with what it restores and its expiry", () => {
    const storage = fakeStorage();
    seedAll(storage);
    const now = new Date(NOW.getTime() + HOUR);
    const entries = loadKeptUndoRecoveryEntries(storage, now);

    expect(entries.map((entry) => entry.id).sort()).toEqual(
      [
        "restore",
        "reviewLog",
        "reminderHistory",
        "focusHistory",
        "shoppingTripArchive",
        "itemHistoryClear",
        "deletedItem",
        "restock",
        "shoppingRow",
        "cardEdit",
        "repeat",
        "cardComplete",
        "cardSplit",
        "cardSnooze",
        "pantryAdd",
        "bulkCards",
        "reviewBulkMove",
        "shoppingExtra",
        "bulkPantry",
        "pantryMerge",
        "cardMerge",
        "pantryWeekPlan",
        "shoppingOrder",
        "itemHistoryRestore",
        "safety",
        "shoppingTrip",
      ].sort(),
    );
    const byId = new Map(entries.map((entry) => [entry.id, entry]));
    expect(byId.get("reviewLog")?.restores).toBe("1 cleared move in the Week review move log");
    expect(byId.get("reminderHistory")?.restores).toBe("2 cleared reminders in reminder history");
    expect(byId.get("focusHistory")?.restores).toBe("2 cleared focus sessions");
    expect(byId.get("shoppingTripArchive")?.label).toBe("Shopping trip archive clear");
    expect(byId.get("shoppingTripArchive")?.restores).toBe(
      "1 cleared trip in the shopping trip archive",
    );
    expect(byId.get("deletedItem")?.restores).toBe("Deleted Pantry item “Milk” and its stock");
    expect(byId.get("restock")?.restores).toBe("Restock purchase for “Milk” on the shopping list");
    expect(byId.get("shoppingRow")?.restores).toBe("Shopping row “Milk” removed by Got it");
    expect(byId.get("cardEdit")?.restores).toBe("Card details for “Oat milk” from before the edit");
    expect(byId.get("repeat")?.restores).toBe(
      "Repeat schedule for “Milk” from before pausing the repeat",
    );
    expect(byId.get("cardComplete")?.restores).toBe("Completed card “Milk”");
    expect(byId.get("cardSplit")?.restores).toBe("Card “Milk” and its 2-minute first step");
    expect(byId.get("cardSnooze")?.restores).toBe("Card “Milk” and its old stack place");
    expect(byId.get("pantryAdd")?.restores).toBe(
      "Pantry stock and shopping row for “Milk” from before Add to Pantry",
    );
    expect(byId.get("bulkCards")?.label).toBe("Bulk close (2 cards)");
    expect(byId.get("bulkCards")?.restores).toBe("2 closed cards and their repeat copies");
    expect(byId.get("reviewBulkMove")?.label).toBe("Bulk move (2 cards)");
    expect(byId.get("reviewBulkMove")?.restores).toBe("2 cards back on their old days");
    expect(byId.get("shoppingExtra")?.restores).toBe(
      "Shopping extra “Dish soap” back on the shopping list",
    );
    expect(byId.get("bulkPantry")?.label).toBe("Bulk Pantry edit (1 item)");
    expect(byId.get("bulkPantry")?.restores).toBe("1 Pantry item stock and expiry");
    expect(byId.get("pantryMerge")?.label).toBe("Pantry merge (2 items)");
    expect(byId.get("pantryMerge")?.restores).toBe("2 Pantry items split back into separate rows");
    expect(byId.get("cardMerge")?.label).toBe("Card merge (2 cards)");
    expect(byId.get("cardMerge")?.restores).toBe(
      "2 merged cards split back with repeat and history",
    );
    expect(byId.get("pantryWeekPlan")?.label).toBe("Use-it-up week plan");
    expect(byId.get("pantryWeekPlan")?.restores).toBe(
      "Week plan (1 row) days, servings, and shopping ingredients",
    );
    expect(byId.get("shoppingOrder")?.label).toBe("Shop order");
    expect(byId.get("shoppingOrder")?.restores).toBe(
      "Shopping list section order, row order, and item sections",
    );
    expect(byId.get("itemHistoryRestore")?.label).toBe("Restored Pantry item");
    expect(byId.get("itemHistoryRestore")?.restores).toBe(
      "Pantry item “Milk” with its old stock and expiry",
    );
    expect(byId.get("safety")?.label).toBe("Safety undo");
    expect(byId.get("safety")?.restores).toContain("before the last Reset All or Load Demo");
    expect(byId.get("restore")?.restores).toContain("before the last restore");
    expect(byId.get("shoppingTrip")?.restores).toBe(
      "Rows and stock from the last completed shopping trip",
    );
    for (const entry of entries) {
      expect(entry.expiresAt).toBeGreaterThan(now.getTime());
      expect(entry.savedAt).toBe(NOW.toISOString());
      expect(entry.label.length).toBeGreaterThan(0);
      expect(entry.copy.command.length).toBeGreaterThan(0);
      expect(entry.copy.failureTitle.length).toBeGreaterThan(0);
      expect(entry.copy.failureChanged.length).toBeGreaterThan(0);
      expect(entry.copy.success.title.length).toBeGreaterThan(0);
      expect(entry.copy.success.description.length).toBeGreaterThan(0);
    }
    // Every copy, including restore and shopping-trip copies, has shared notice metadata.
    for (const slot of KEPT_UNDO_SLOTS) {
      expect(byId.get(slot.id)?.copy.notice.message.length).toBeGreaterThan(0);
      expect(byId.get(slot.id)?.copy.notice.actionLabel.length).toBeGreaterThan(0);
    }
    expect(byId.get("restore")?.copy.notice).toEqual({
      message: "Restore backup (0 cards) is kept for Undo for 24 hours.",
      actionLabel: "Undo restore",
    });
    expect(byId.get("shoppingTrip")?.copy.notice).toEqual({
      message: "Shopping trip (1 row) is kept for Undo for 24 hours.",
      actionLabel: "Undo trip",
    });
    expect(byId.get("cardEdit")?.copy.command).toBe("Card edit to “Oat milk”");
    expect(byId.get("cardEdit")?.copy.notice.message).toBe(
      "Card edit to “Oat milk” is kept for Undo for 24 hours.",
    );
    expect(byId.get("bulkCards")?.copy.failureTitle).toBe("Could not undo close");
    expect(byId.get("reviewBulkMove")?.copy.failureTitle).toBe("Could not undo move");
  });

  it("describes each shopping row change with its own restore text", () => {
    const later = new Date(NOW.getTime() + HOUR);
    const cases: Array<{
      kind: ShoppingRowUndoKind;
      row: { quantity: number; expiresAt: string | null; gotAt?: string; notFoundAt?: string; laterUntil?: string } | null;
      restores: string;
    }> = [
      {
        kind: "got",
        row: { quantity: 1, expiresAt: null, gotAt: NOW.toISOString() },
        restores: "Shopping row “Milk” removed by Got it",
      },
      {
        kind: "not-found",
        row: { quantity: 1, expiresAt: null, notFoundAt: NOW.toISOString() },
        restores: "Shopping row “Milk” without its Not found mark",
      },
      {
        kind: "clear-not-found",
        row: null,
        restores: "Not found mark on shopping row “Milk”",
      },
      {
        kind: "move-next-week",
        row: {
          quantity: 1,
          expiresAt: null,
          notFoundAt: NOW.toISOString(),
          laterUntil: new Date(NOW.getTime() + 7 * 24 * HOUR).toISOString(),
        },
        restores: "Shopping row “Milk” moved to next week",
      },
    ];
    for (const entry of cases) {
      const storage = fakeStorage();
      shoppingRowUndoStore.persist(
        storage,
        createShoppingRowUndoRecord(
          {
            kind: entry.kind,
            token: { itemId: "milk", previous: null },
            after: { row: entry.row, itemQuantity: 1, itemExpiresAt: null },
          },
          "Milk",
          NOW,
        ),
      );
      const listed = loadKeptUndoRecoveryEntries(storage, later);
      expect(listed).toHaveLength(1);
      expect(listed[0].restores).toBe(entry.restores);
    }
  });

  it("keeps the older clear-log keys and snapshots raw kept copies for restore Undo", () => {
    expect(KEPT_UNDO_KEYS.reviewLog).toBe("daystack:review-log-undo:v1");
    expect(KEPT_UNDO_KEYS.reminderHistory).toBe("daystack:reminder-history-undo:v1");
    expect(KEPT_UNDO_KEYS.restore).toBe("daystack:restore-undo:v1");
    expect(KEPT_UNDO_KEYS.shoppingTrip).toBe("daystack:shopping-trip-summary:v1");

    const storage = fakeStorage();
    seedAll(storage);
    const kept = captureKeptUndoRawValues((key) => storage.getItem(key), new Date(NOW.getTime() + HOUR));
    expect(Object.values(kept).every((raw) => typeof raw === "string" && raw.length > 0)).toBe(true);

    const written: Array<[string, string]> = [];
    restoreKeptUndoRawValues(
      (key, value) => written.push([key, value]),
      kept,
      new Date(NOW.getTime() + HOUR),
    );
    expect(written.map(([key]) => key).sort()).toEqual(
      [
        KEPT_UNDO_KEYS.reviewLog,
        KEPT_UNDO_KEYS.reminderHistory,
        KEPT_UNDO_KEYS.focusHistory,
        KEPT_UNDO_KEYS.shoppingTripArchive,
        KEPT_UNDO_KEYS.itemHistoryClear,
        KEPT_UNDO_KEYS.deletedItem,
        KEPT_UNDO_KEYS.restock,
        KEPT_UNDO_KEYS.shoppingRow,
        KEPT_UNDO_KEYS.cardEdit,
        KEPT_UNDO_KEYS.repeat,
        KEPT_UNDO_KEYS.cardComplete,
        KEPT_UNDO_KEYS.cardSplit,
        KEPT_UNDO_KEYS.cardSnooze,
        KEPT_UNDO_KEYS.pantryAdd,
        KEPT_UNDO_KEYS.bulkCards,
        KEPT_UNDO_KEYS.reviewBulkMove,
        KEPT_UNDO_KEYS.shoppingExtra,
        KEPT_UNDO_KEYS.bulkPantry,
        KEPT_UNDO_KEYS.pantryMerge,
        KEPT_UNDO_KEYS.cardMerge,
        KEPT_UNDO_KEYS.pantryWeekPlan,
        KEPT_UNDO_KEYS.shoppingOrder,
        KEPT_UNDO_KEYS.itemHistoryRestore,
        KEPT_UNDO_KEYS.shoppingTrip,
      ].sort(),
    );

    // Raw copies past 24 hours are not accepted back.
    const expiredWrites: Array<[string, string]> = [];
    restoreKeptUndoRawValues(
      (key, value) => expiredWrites.push([key, value]),
      kept,
      new Date(NOW.getTime() + KEPT_UNDO_TTL_MS),
    );
    expect(expiredWrites).toEqual([]);
  });

  it("lists newest copies first and formats when each copy was made", () => {
    const storage = fakeStorage();
    const older = new Date(NOW.getTime() - HOUR);
    const newer = new Date(NOW.getTime() + 30 * 60 * 1000);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: item(), index: 0, historyEntryId: null, restockPurchases: [] },
        older,
      ),
    );
    restockUndoStore.persist(
      storage,
      createRestockUndoRecord(
        { kind: "buy", purchaseId: "buy-milk", itemId: "milk" },
        "Milk",
        newer,
      ),
    );

    const entries = loadKeptUndoRecoveryEntries(storage, new Date(NOW.getTime() + 2 * HOUR));
    expect(entries.map((entry) => entry.id)).toEqual(["restock", "deletedItem"]);
    expect(entries[0]?.savedAt).toBe(newer.toISOString());
    expect(entries[1]?.savedAt).toBe(older.toISOString());

    expect(formatKeptUndoMadeAt(older.toISOString())).toBe(
      `Made ${formatShortDate(older)}, ${formatTime(older)}`,
    );
    expect(formatKeptUndoMadeAt("not-a-date")).toBe("Made at an unknown time");
  });

  it("formats the time left in whole minutes, rounded up", () => {
    const base = NOW.getTime();
    expect(formatKeptUndoTimeLeft(base + 24 * HOUR, base)).toBe("24h left");
    expect(formatKeptUndoTimeLeft(base + 23 * HOUR + 40 * 60_000, base)).toBe("23h 40m left");
    expect(formatKeptUndoTimeLeft(base + HOUR, base)).toBe("1h left");
    expect(formatKeptUndoTimeLeft(base + 30_000, base)).toBe("1m left");
    expect(formatKeptUndoTimeLeft(base, base)).toBe("Expired");
    expect(formatKeptUndoTimeLeft(base - 1, base)).toBe("Expired");
  });

  it("omits and removes an expired copy, and clears one chosen copy", () => {
    const storage = fakeStorage();
    persistStoredReviewClearUndo(
      storage,
      createReviewClearUndoRecord(
        [
          {
            id: "move-1",
            movedAt: NOW.toISOString(),
            itemId: "card-1",
            itemTitle: "Card 1",
            fromDate: "2026-12-20",
            toDate: "2026-12-23",
          },
        ],
        NOW,
      ),
    );
    const later = new Date(NOW.getTime() + HOUR);
    deletedItemUndoStore.persist(
      storage,
      createDeletedItemUndoRecord(
        { item: item(), index: 0, historyEntryId: null, restockPurchases: [] },
        later,
      ),
    );
    restockUndoStore.persist(
      storage,
      createRestockUndoRecord({ kind: "buy", purchaseId: "buy-milk", itemId: "milk" }, "Milk", later),
    );

    const beforeExpiry = loadKeptUndoRecoveryEntries(storage, new Date(NOW.getTime() + KEPT_UNDO_TTL_MS - 1));
    expect(beforeExpiry.some((entry) => entry.id === "reviewLog")).toBe(true);

    // At 24 hours the review copy is expired: it is hidden and removed from storage.
    const atExpiry = new Date(NOW.getTime() + KEPT_UNDO_TTL_MS);
    const activeAtExpiry = loadKeptUndoRecoveryEntries(storage, atExpiry);
    expect(activeAtExpiry.some((entry) => entry.id === "reviewLog")).toBe(false);
    expect(storage.data.has(KEPT_UNDO_KEYS.reviewLog)).toBe(false);
    expect(activeAtExpiry.map((entry) => entry.id).sort()).toEqual(["deletedItem", "restock"]);

    // A single Clear button removes only that copy.
    expect(removeStoredKeptUndoCopy(storage, "deletedItem")).toBe(true);
    expect(storage.data.has(KEPT_UNDO_KEYS.deletedItem)).toBe(false);
    expect(loadKeptUndoRecoveryEntries(storage, atExpiry).map((entry) => entry.id)).toEqual([
      "restock",
    ]);

    clearAllStoredKeptUndos(storage);
    expect(storage.data.size).toBe(0);
    expect(loadKeptUndoRecoveryEntries(storage, atExpiry)).toEqual([]);
  });
});
