import type { LocalBackupState } from "../../lib/backup-restore";
import { createItemHistoryClearUndoRecord, itemHistoryClearUndoStore } from "../../lib/item-history-clear-undo";
import { addDays, toDateInputValue } from "../../lib/dates";
import {
  FOCUS_LOG_STORAGE_KEY,
  serializeFocusLog,
  type FocusLogEntry,
} from "../../lib/focus-log";
import {
  createFocusClearUndoRecord,
  focusClearUndoStore,
} from "../../lib/focus-clear-undo";
import {
  createShoppingTripArchiveClearUndoRecord,
  shoppingTripArchiveClearUndoStore,
  type ShoppingTripArchiveEntry,
} from "../../lib/shopping-trip-archive";
import {
  bulkCardsUndoStore,
  cardCompleteUndoStore,
  cardMergeUndoStore,
  createCardMergeUndoRecord,
  cardEditUndoStore,
  cardSnoozeUndoStore,
  cardSplitUndoStore,
  bulkPantryUndoStore,
  createBulkCardsUndoRecord,
  createBulkPantryUndoRecord,
  createCardCompleteUndoRecord,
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
} from "../../lib/kept-action-undo";
import { emptyShoppingExtras } from "../../lib/shopping-extras";
import {
  buildPantryHistoryEntry,
  recordItemHistory,
} from "../../lib/item-history";
import { restorePantryItemFromHistory } from "../../lib/item-history-restore";
import {
  emptyShoppingOrder,
  normalizeShoppingOrder,
  serializeShoppingOrder,
  SHOPPING_ORDER_STORAGE_KEY,
} from "../../lib/shopping-order";
import {
  emptyPantryWeekPlan,
  PANTRY_WEEK_PLAN_STORAGE_KEY,
  serializePantryWeekPlan,
  suggestedWeekPlanDayKey,
  weekPlanStartKey,
  type PantryWeekPlan,
} from "../../lib/pantry-week-plan";
import {
  createSafetyUndoRecord,
  serializeSafetyUndo,
} from "../../lib/safety-undo";
import { KEPT_UNDO_KEYS, type KeptUndoKeyName } from "../../lib/kept-undo-keys";
import {
  addRestockPurchase,
  buildRestockPurchase,
  emptyRestockState,
  type ShoppingItem,
} from "../../lib/pantry";
import {
  completeShoppingTrip,
  type PantryDataState,
} from "../../lib/pantry-actions";
import {
  pantrySectionStorageKey,
  serializePantrySection,
  type PantryStoredSections,
} from "../../lib/pantry-store";
import {
  createReminderClearUndoRecord,
  reminderClearUndoStore,
} from "../../lib/reminder-clear-undo";
import {
  REMINDER_HISTORY_STORAGE_KEY,
  reminderOccurrenceId,
  serializeReminderHistory,
  type ReminderHistoryEntry,
} from "../../lib/reminder-history";
import {
  createRestoreUndoRecord,
  serializeRestoreUndo,
} from "../../lib/restore-undo";
import {
  createReviewClearUndoRecord,
  reviewClearUndoStore,
} from "../../lib/review-clear-undo";
import {
  REVIEW_MOVE_LOG_STORAGE_KEY,
  serializeReviewMoveLog,
  type ReviewMoveLogEntry,
} from "../../lib/review-log";
import { emptyShoppingState } from "../../lib/shopping";
import {
  serializeShoppingTripSummary,
  type ShoppingTripSummaryRecord,
} from "../../lib/shopping-trip";
import { emptyReset, serializePersisted, STORAGE_KEY } from "../../lib/storage";
import type { Item } from "../../lib/types";
import type { KeptUndoRestoreExpectation } from "./kept-undo-restore-assertions";

export type KeptUndoKind = KeptUndoKeyName;

export const ALL_KEPT_UNDO_KINDS: readonly KeptUndoKind[] = [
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
  "reviewLog",
  "reminderHistory",
  "focusHistory",
  "shoppingTripArchive",
  "itemHistoryClear",
  "cardMerge",
  "pantryWeekPlan",
  "shoppingOrder",
  "itemHistoryRestore",
  "safety",
  "restore",
  "shoppingTrip",
] as const;

export interface KeptUndoScenario {
  id: KeptUndoKind;
  /** Every localStorage entry seeded before the page or app mounts. */
  storage: Record<string, string>;
  /** Storage key that holds this kept copy. */
  copyKey: string;
  noticeMessage: string;
  noticeAction: string;
  recoveryLabel: string;
  recoveryRestores: string;
  /** Expected storage state after Undo, supplied to the shared assertion helper. */
  restoreExpectation: KeptUndoRestoreExpectation;
}

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export function makeScenarioItem(now: Date, overrides: Partial<Item> = {}): Item {
  return {
    id: "milk",
    title: "Milk",
    category: "Food",
    nextAction: "Use it.",
    dueAt: null,
    dueTime: null,
    expiresAt: new Date(now.getTime() + 5 * DAY).toISOString(),
    amount: null,
    effortMins: 5,
    locationHint: "Fridge",
    repeatCycle: "none",
    repeatPaused: false,
    repeatPausedBy: null,
    repeatPausedUntil: null,
    quantity: 1,
    status: "open",
    source: "manual",
    confidence: 1,
    createdAt: new Date(now.getTime() - DAY).toISOString(),
    completedAt: null,
    snoozedUntil: null,
    unit: "L",
    lowStockThreshold: 1,
    estimatedValue: null,
    firstStepOf: null,
    ...overrides,
  };
}

function emptySections(): PantryStoredSections {
  return {
    itemHistory: [],
    restockState: emptyRestockState(),
    shoppingState: emptyShoppingState(),
    shoppingExtras: emptyShoppingExtras(),
  };
}

export function buildKeptUndoBaseStorage(
  now: Date,
  items: Item[],
  sections: PantryStoredSections = emptySections(),
  extra: Record<string, string> = {},
): Record<string, string> {
  return {
    [STORAGE_KEY]: serializePersisted({ items, reset: emptyReset(now) }),
    [pantrySectionStorageKey("itemHistory")]: serializePantrySection(
      "itemHistory",
      sections.itemHistory,
    ),
    [pantrySectionStorageKey("restockState")]: serializePantrySection(
      "restockState",
      sections.restockState,
    ),
    [pantrySectionStorageKey("shoppingState")]: serializePantrySection(
      "shoppingState",
      sections.shoppingState,
    ),
    [pantrySectionStorageKey("shoppingExtras")]: serializePantrySection(
      "shoppingExtras",
      sections.shoppingExtras,
    ),
    [REVIEW_MOVE_LOG_STORAGE_KEY]: serializeReviewMoveLog([]),
    [REMINDER_HISTORY_STORAGE_KEY]: serializeReminderHistory([]),
    [FOCUS_LOG_STORAGE_KEY]: serializeFocusLog([]),
    ...extra,
  };
}

const EMPTY_BACKUP_SECTIONS: LocalBackupState = {
  focusHistory: [],
  savedSearches: [],
  itemHistory: [],
  reminderHistory: [],
  restockState: emptyRestockState(),
  shoppingState: emptyShoppingState(),
  shoppingExtras: emptyShoppingExtras(),
  reviewMoveLog: [],
  focusGoalMinutes: 30,
  heatmapRange: 30,
  calendarReminderMinutes: 60,
  weekPlan: emptyPantryWeekPlan(),
  shoppingOrder: emptyShoppingOrder(),
};

function reviewMove(now: Date): ReviewMoveLogEntry {
  return {
    id: "move-1",
    movedAt: new Date(now.getTime() - DAY).toISOString(),
    itemId: "card-1",
    itemTitle: "Card 1",
    fromDate: "2026-12-20",
    toDate: "2026-12-23",
  };
}

function reminderEntry(index: number, now: Date): ReminderHistoryEntry {
  const dueAt = new Date(now.getTime() + 3 * HOUR).toISOString();
  return {
    id: reminderOccurrenceId(`card-${index}`, dueAt),
    itemId: `card-${index}`,
    itemTitle: `Card ${index}`,
    dueAt,
    outcome: "shown",
    snoozedTo: null,
    occurredAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
  };
}

/** One valid active kept copy and matching live state for every slot kind. */
export function buildKeptUndoScenario(
  id: KeptUndoKind,
  now: Date = new Date(),
): KeptUndoScenario {
  const savedAt = new Date(now.getTime() - HOUR);
  const milk = makeScenarioItem(now);
  const copyKey = KEPT_UNDO_KEYS[id];

  switch (id) {
    case "deletedItem":
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, []),
          [copyKey]: deletedItemUndoStore.serialize(
            createDeletedItemUndoRecord(
              { item: milk, index: 0, historyEntryId: null, restockPurchases: [] },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Deleted “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo delete",
        recoveryLabel: "Deleted Pantry item",
        recoveryRestores: "Deleted Pantry item “Milk” and its stock",
        restoreExpectation: {
          exactItemIds: ["milk"],
          items: [{ id: "milk", title: "Milk" }],
        },
      };

    case "restock": {
      const target = makeScenarioItem(now, { quantity: 1, lowStockThreshold: 2 });
      const purchase = buildRestockPurchase(
        target,
        now,
        "buy-milk",
        toDateInputValue(addDays(now, 7)),
      );
      if (!purchase) throw new Error("restock purchase fixture failed");
      const restockState = addRestockPurchase(emptyRestockState(), purchase);
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [target], { ...emptySections(), restockState }),
          [copyKey]: restockUndoStore.serialize(
            createRestockUndoRecord(
              { kind: "buy", purchaseId: purchase.id, itemId: target.id },
              target.title,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Restock change for “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo change",
        recoveryLabel: "Restock change",
        recoveryRestores: "Restock purchase for “Milk” on the shopping list",
        restoreExpectation: { restockPurchaseCount: 0 },
      };
    }

    case "shoppingRow": {
      const target = makeScenarioItem(now, { expiresAt: null });
      const row = {
        quantity: target.quantity,
        expiresAt: null,
        gotAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [target], {
            ...emptySections(),
            shoppingState: { rows: { [target.id]: row } },
          }),
          [copyKey]: shoppingRowUndoStore.serialize(
            createShoppingRowUndoRecord(
              {
                kind: "got",
                token: { itemId: target.id, previous: null },
                after: {
                  row,
                  itemQuantity: target.quantity,
                  itemExpiresAt: target.expiresAt,
                },
              },
              target.title,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Shopping row change for “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo change",
        recoveryLabel: "Shopping row change",
        recoveryRestores: "Shopping row “Milk” removed by Got it",
        restoreExpectation: { absentShoppingRowIds: ["milk"] },
      };
    }

    case "cardEdit": {
      const after = { ...milk, title: "Oat milk" };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [after]),
          [copyKey]: cardEditUndoStore.serialize(
            createCardEditUndoRecord(
              { itemId: milk.id, previous: milk, after, historyEntryIds: [] },
              after.title,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Card edit to “Oat milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo edit",
        recoveryLabel: "Card edit",
        recoveryRestores: "Card details for “Oat milk” from before the edit",
        restoreExpectation: { items: [{ id: "milk", title: "Milk" }] },
      };
    }

    case "repeat": {
      const previous = { ...milk, repeatCycle: "weekly" as const };
      const after = {
        ...previous,
        repeatPaused: true,
        repeatPausedBy: "you",
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [after]),
          [copyKey]: repeatUndoStore.serialize(
            createRepeatUndoRecord(
              { kind: "pause", previous, after, historyEntryIds: [] },
              previous.title,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Repeat change for “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo repeat",
        recoveryLabel: "Repeat change",
        recoveryRestores: "Repeat schedule for “Milk” from before pausing the repeat",
        restoreExpectation: {
          items: [{ id: "milk", repeatPaused: false, repeatCycle: "weekly" }],
        },
      };
    }

    case "cardComplete": {
      const completed = {
        ...milk,
        status: "done" as const,
        completedAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [completed]),
          [copyKey]: cardCompleteUndoStore.serialize(
            createCardCompleteUndoRecord(
              {
                completedItem: completed,
                spawnedItem: null,
                historyEntryId: null,
                spawnedHistoryEntryId: null,
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Completed “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo complete",
        recoveryLabel: "Completed card",
        recoveryRestores: "Completed card “Milk”",
        restoreExpectation: { items: [{ id: "milk", status: "open" }] },
      };
    }

    case "cardSplit": {
      const originalAfter = { ...milk, effortMins: 3 };
      const firstStep = {
        ...milk,
        id: "first-1",
        title: "Start: Milk",
        effortMins: 2,
        firstStepOf: milk.id,
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [originalAfter, firstStep]),
          [copyKey]: cardSplitUndoStore.serialize(
            createCardSplitUndoRecord(
              {
                originalId: milk.id,
                firstStepId: firstStep.id,
                previousEffort: milk.effortMins,
                historyEntryId: null,
                originalAfter,
                firstStep,
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Split “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo split",
        recoveryLabel: "Split card",
        recoveryRestores: "Card “Milk” and its 2-minute first step",
        restoreExpectation: {
          exactItemIds: ["milk"],
          items: [{ id: "milk", effortMins: 5 }],
        },
      };
    }

    case "cardSnooze": {
      const snoozedUntil = new Date(now.getTime() + 12 * HOUR).toISOString();
      const after = { ...milk, status: "snoozed" as const, snoozedUntil };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [after]),
          [copyKey]: cardSnoozeUndoStore.serialize(
            createCardSnoozeUndoRecord(
              { kind: "snooze", itemId: milk.id, previous: milk, after },
              after.title,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Snoozed “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo snooze",
        recoveryLabel: "Snoozed card",
        recoveryRestores: "Card “Milk” and its old stack place",
        restoreExpectation: { items: [{ id: "milk", status: "open" }] },
      };
    }

    case "pantryAdd": {
      const quantityAfter = 2;
      const target = { ...milk, quantity: quantityAfter };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [target]),
          [copyKey]: pantryAddUndoStore.serialize(
            createPantryAddUndoRecord(
              {
                itemId: target.id,
                rowBefore: null,
                rowAfter: null,
                quantityBefore: 1,
                quantityAfter,
                expiresAtAfter: target.expiresAt,
                historyEntryId: "hist-add",
                removedPurchases: [],
              },
              target.title,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Add to Pantry for “Milk” is kept for Undo for 24 hours.",
        noticeAction: "Undo add",
        recoveryLabel: "Pantry add",
        recoveryRestores:
          "Pantry stock and shopping row for “Milk” from before Add to Pantry",
        restoreExpectation: { items: [{ id: "milk", quantity: 1 }] },
      };
    }

    case "bulkCards": {
      const completedAt = new Date(now.getTime() - 30 * 60 * 1000).toISOString();
      const milkDone = { ...milk, status: "done" as const, completedAt };
      const eggsDone = {
        ...milk,
        id: "eggs",
        title: "Eggs",
        unit: null,
        quantity: 6,
        status: "done" as const,
        completedAt,
      };
      const emptyEntry = {
        spawnedItem: null,
        historyEntryId: null,
        spawnedHistoryEntryId: null,
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [milkDone, eggsDone]),
          [copyKey]: bulkCardsUndoStore.serialize(
            createBulkCardsUndoRecord(
              {
                kind: "close",
                entries: [
                  { ...emptyEntry, completedItem: milkDone },
                  { ...emptyEntry, completedItem: eggsDone },
                ],
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Bulk change (2 closed cards) is kept for Undo for 24 hours.",
        noticeAction: "Undo bulk change",
        recoveryLabel: "Bulk close (2 cards)",
        recoveryRestores: "2 closed cards and their repeat copies",
        restoreExpectation: {
          items: [
            { id: "milk", status: "open" },
            { id: "eggs", status: "open" },
          ],
        },
      };
    }

    case "reviewBulkMove": {
      const oldDue = new Date(now.getTime() - 2 * DAY).toISOString();
      const movedDue = new Date(now.getTime() + HOUR).toISOString();
      const milkMoved = { ...milk, dueAt: movedDue };
      const eggsMoved = {
        ...milk,
        id: "eggs",
        title: "Eggs",
        unit: null,
        quantity: 6,
        dueAt: movedDue,
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [milkMoved, eggsMoved]),
          [copyKey]: reviewBulkMoveUndoStore.serialize(
            createReviewBulkMoveUndoRecord(
              {
                entries: [
                  {
                    id: milk.id,
                    before: { dueAt: oldDue, expiresAt: milk.expiresAt },
                    after: milkMoved,
                  },
                  {
                    id: eggsMoved.id,
                    before: { dueAt: oldDue, expiresAt: eggsMoved.expiresAt },
                    after: eggsMoved,
                  },
                ],
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Bulk change (2 moved cards) is kept for Undo for 24 hours.",
        noticeAction: "Undo bulk move",
        recoveryLabel: "Bulk move (2 cards)",
        recoveryRestores: "2 cards back on their old days",
        restoreExpectation: {
          items: [
            { id: "milk", dueAt: oldDue },
            { id: "eggs", dueAt: oldDue },
          ],
        },
      };
    }

    case "reviewLog": {
      const moves = [reviewMove(now)];
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, []),
          [copyKey]: reviewClearUndoStore.serialize(
            createReviewClearUndoRecord(moves, savedAt),
          ),
        },
        copyKey,
        noticeMessage: "1 cleared move is kept for Undo for 24 hours.",
        noticeAction: "Undo clear",
        recoveryLabel: "Review move log clear",
        recoveryRestores: "1 cleared move in the Week review move log",
        restoreExpectation: { reviewLog: moves },
      };
    }

    case "reminderHistory": {
      const reminders = [reminderEntry(1, now), reminderEntry(2, now)];
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, []),
          [copyKey]: reminderClearUndoStore.serialize(
            createReminderClearUndoRecord(reminders, savedAt),
          ),
        },
        copyKey,
        noticeMessage: "2 cleared reminders are kept for Undo for 24 hours.",
        noticeAction: "Undo clear",
        recoveryLabel: "Reminder history clear",
        recoveryRestores: "2 cleared reminders in reminder history",
        restoreExpectation: { reminders },
      };
    }

    case "focusHistory": {
      const sessions: FocusLogEntry[] = [
        {
          id: "f-1",
          itemId: "card-1",
          itemTitle: "Card 1",
          minutes: 25,
          finishedAt: new Date(now.getTime() - 2 * HOUR).toISOString(),
        },
        {
          id: "f-2",
          itemId: "card-2",
          itemTitle: "Card 2",
          minutes: 25,
          finishedAt: new Date(now.getTime() - HOUR).toISOString(),
        },
      ];
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, []),
          [copyKey]: focusClearUndoStore.serialize(
            createFocusClearUndoRecord(sessions, savedAt),
          ),
        },
        copyKey,
        noticeMessage: "2 cleared sessions are kept for Undo for 24 hours.",
        noticeAction: "Undo clear",
        recoveryLabel: "Focus history clear",
        recoveryRestores: "2 cleared focus sessions",
        restoreExpectation: { focusLog: sessions },
      };
    }

    case "itemHistoryClear": {
      const entry = buildPantryHistoryEntry("added", null, milk, savedAt.toISOString(), "history-milk");
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [milk]),
          [copyKey]: itemHistoryClearUndoStore.serialize(createItemHistoryClearUndoRecord([entry], savedAt)),
        },
        copyKey,
        noticeMessage: "1 cleared item history row is kept for Undo for 24 hours.",
        noticeAction: "Undo clear",
        recoveryLabel: "Pantry item history clear",
        recoveryRestores: "1 cleared item history row",
        restoreExpectation: { itemHistoryCount: 1 },
      };
    }

    case "shoppingTripArchive": {
      const trips: ShoppingTripArchiveEntry[] = [
        {
          id: "trip-2",
          completedAt: new Date(now.getTime() - 2 * HOUR).toISOString(),
          count: 1,
          totalQuantity: 2,
          added: [{ itemId: "pasta", title: "Pasta", unit: "box", quantityAdded: 2 }],
          clearedExtras: [],
        },
        {
          id: "trip-1",
          completedAt: new Date(now.getTime() - DAY).toISOString(),
          count: 2,
          totalQuantity: 3,
          added: [{ itemId: "milk", title: "Milk", unit: "carton", quantityAdded: 2 }],
          clearedExtras: ["Dish soap"],
        },
      ];
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, []),
          [copyKey]: shoppingTripArchiveClearUndoStore.serialize(
            createShoppingTripArchiveClearUndoRecord(trips, savedAt),
          ),
        },
        copyKey,
        noticeMessage: "2 cleared trips are kept for Undo for 24 hours.",
        noticeAction: "Undo clear",
        recoveryLabel: "Shopping trip archive clear",
        recoveryRestores: "2 cleared trips in the shopping trip archive",
        restoreExpectation: { tripArchive: trips },
      };
    }

    case "restore": {
      const restored = makeScenarioItem(now, {
        id: "restored-card",
        title: "Restored card",
        nextAction: "Back again.",
      });
      const current = makeScenarioItem(now, {
        id: "current-card",
        title: "Current card",
        nextAction: "Stay here.",
      });
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [current]),
          [copyKey]: serializeRestoreUndo(
            createRestoreUndoRecord(
              { items: [restored], reset: emptyReset(savedAt) },
              EMPTY_BACKUP_SECTIONS,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Restore backup (1 card) is kept for Undo for 24 hours.",
        noticeAction: "Undo restore",
        recoveryLabel: "Restore undo",
        recoveryRestores:
          "Cards, Sunday Reset checklist, and saved sections from before the last restore",
        restoreExpectation: {
          exactItemIds: ["restored-card"],
          items: [{ id: "restored-card", title: "Restored card", nextAction: "Back again." }],
        },
      };
    }

    case "shoppingExtra": {
      const extra = {
        id: "extra-soap",
        title: "Dish soap",
        quantity: 1,
        unit: null,
        createdAt: new Date(now.getTime() - 2 * HOUR).toISOString(),
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [], {
            ...emptySections(),
            shoppingExtras: { extras: [extra] },
          }),
          [copyKey]: shoppingExtraUndoStore.serialize(
            createShoppingExtraUndoRecord(
              { kind: "add", extra, index: 0 },
              extra.title,
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Shopping extra “Dish soap” is kept for Undo for 24 hours.",
        noticeAction: "Undo extra",
        recoveryLabel: "Shopping extra",
        recoveryRestores: "Shopping extra “Dish soap” removed from the list",
        restoreExpectation: {},
      };
    }

    case "bulkPantry": {
      const beforeExpiry = new Date(now.getTime() + 2 * DAY).toISOString();
      const afterExpiry = new Date(now.getTime() + 9 * DAY).toISOString();
      const edited = makeScenarioItem(now, {
        quantity: 4,
        expiresAt: afterExpiry,
      });
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [edited]),
          [copyKey]: bulkPantryUndoStore.serialize(
            createBulkPantryUndoRecord(
              {
                entries: [
                  {
                    id: edited.id,
                    title: edited.title,
                    before: { quantity: 1, expiresAt: beforeExpiry },
                    after: { quantity: 4, expiresAt: afterExpiry },
                  },
                ],
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Bulk Pantry edit (1 item) is kept for Undo for 24 hours.",
        noticeAction: "Undo bulk edit",
        recoveryLabel: "Bulk Pantry edit (1 item)",
        recoveryRestores: "1 Pantry item stock and expiry",
        restoreExpectation: { items: [{ id: "milk", quantity: 1 }] },
      };
    }

    case "pantryMerge": {
      const earliestExpiry = new Date(now.getTime() + 2 * DAY).toISOString();
      const laterExpiry = new Date(now.getTime() + 7 * DAY).toISOString();
      const first = makeScenarioItem(now, {
        id: "milk",
        title: "Milk",
        quantity: 1,
        unit: "L",
        expiresAt: earliestExpiry,
      });
      const duplicate = makeScenarioItem(now, {
        id: "milk-2",
        title: "Milk",
        quantity: 2,
        unit: "L",
        expiresAt: laterExpiry,
        createdAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
      });
      const merged = { ...first, quantity: 3 };
      const foldedBefore = {
        id: "history-folded",
        itemId: "milk-2",
        itemTitle: "Milk",
        changedAt: new Date(now.getTime() - 45 * 60 * 1000).toISOString(),
        kind: "added" as const,
        quantityAdded: 2,
        quantityBefore: 0,
        quantityAfter: 2,
        unit: "L",
        expiryBefore: null,
        expiryAfter: laterExpiry,
      };
      const foldedAfter = { ...foldedBefore, itemId: "milk" };
      const mergeHistory = {
        id: "history-merge",
        itemId: "milk",
        itemTitle: "Milk",
        changedAt: savedAt.toISOString(),
        kind: "stock-edit" as const,
        quantityAdded: 0,
        quantityBefore: 1,
        quantityAfter: 3,
        unit: "L",
        expiryBefore: earliestExpiry,
        expiryAfter: earliestExpiry,
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [merged], {
            ...emptySections(),
            itemHistory: [mergeHistory, foldedAfter],
          }),
          [copyKey]: pantryMergeUndoStore.serialize(
            createPantryMergeUndoRecord(
              {
                change: {
                  survivorId: "milk",
                  survivorBefore: first,
                  survivorAfter: merged,
                  removed: [{ item: duplicate, index: 1 }],
                  historyEntryIds: ["history-merge"],
                  foldedHistory: [
                    { id: "history-folded", itemId: "milk-2", itemTitle: "Milk" },
                  ],
                  removedPurchases: [],
                },
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Pantry merge (2 items) is kept for Undo for 24 hours.",
        noticeAction: "Undo merge",
        recoveryLabel: "Pantry merge (2 items)",
        recoveryRestores: "2 Pantry items split back into separate rows",
        restoreExpectation: {
          exactItemIds: ["milk", "milk-2"],
          items: [
            { id: "milk", quantity: 1 },
            { id: "milk-2", quantity: 2 },
          ],
        },
      };
    }

    case "cardMerge": {
      const first = makeScenarioItem(now, {
        id: "milk",
        title: "Milk",
        quantity: 1,
        unit: "L",
      });
      const duplicate = makeScenarioItem(now, {
        id: "milk-2",
        title: "Milk",
        quantity: 2,
        unit: "L",
        expiresAt: new Date(now.getTime() + 7 * DAY).toISOString(),
        createdAt: new Date(now.getTime() - 30 * 60 * 1000).toISOString(),
      });
      const merged = { ...first, quantity: 3 };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [merged]),
          [copyKey]: cardMergeUndoStore.serialize(
            createCardMergeUndoRecord(
              {
                change: {
                  survivorId: "milk",
                  survivorBefore: first,
                  survivorAfter: merged,
                  removed: [{ item: duplicate, index: 1 }],
                  historyEntryIds: [],
                  foldedHistory: [],
                  removedPurchases: [],
                  retargetedSteps: [],
                },
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Card merge (2 cards) is kept for Undo for 24 hours.",
        noticeAction: "Undo merge",
        recoveryLabel: "Card merge (2 cards)",
        recoveryRestores: "2 merged cards split back with repeat and history",
        restoreExpectation: {
          exactItemIds: ["milk", "milk-2"],
          items: [
            { id: "milk", quantity: 1 },
            { id: "milk-2", quantity: 2 },
          ],
        },
      };
    }

    case "pantryWeekPlan": {
      const pasta = makeScenarioItem(now, {
        id: "pasta",
        title: "Pasta",
        locationHint: "Cupboard",
        quantity: 1,
        unit: "box",
        expiresAt: new Date(now.getTime() + 2 * DAY).toISOString(),
      });
      const dayKey = suggestedWeekPlanDayKey(pasta, now);
      const planAfter: PantryWeekPlan = {
        version: 1,
        startKey: weekPlanStartKey(now),
        days: { [dayKey]: [pasta.id] },
      };
      const extra = {
        id: "extra-pasta-sauce",
        title: "Pasta sauce",
        quantity: 1,
        unit: null,
        createdAt: new Date(now.getTime() - 2 * HOUR).toISOString(),
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [pasta], {
            ...emptySections(),
            shoppingExtras: { extras: [extra] },
          }),
          [PANTRY_WEEK_PLAN_STORAGE_KEY]: serializePantryWeekPlan(planAfter),
          [copyKey]: pantryWeekPlanUndoStore.serialize(
            createPantryWeekPlanUndoRecord(
              {
                change: {
                  planBefore: emptyPantryWeekPlan(),
                  planAfter,
                  extrasBefore: [],
                  extrasAfter: [extra],
                  addedIngredients: ["Pasta sauce"],
                },
              },
              savedAt,
            ),
          ),
        },
        copyKey,
        noticeMessage: "Week plan (1 row, 1 extra) is kept for Undo for 24 hours.",
        noticeAction: "Undo week plan",
        recoveryLabel: "Use-it-up week plan",
        recoveryRestores: "Week plan (1 row, 1 extra) days, servings, and shopping ingredients",
        restoreExpectation: { shoppingExtrasCount: 0, weekPlanRowCount: 0 },
      };
    }

    case "shoppingOrder": {
      const after = normalizeShoppingOrder({
        version: 1,
        enabled: true,
        sections: ["dairy", "produce", "frozen", "bakery", "pantry", "drinks", "household", "other"],
        assignments: { milk: "dairy" },
      });
      const before = emptyShoppingOrder();
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [milk], undefined, {
            [SHOPPING_ORDER_STORAGE_KEY]: serializeShoppingOrder(after),
          }),
          [copyKey]: shoppingOrderUndoStore.serialize(
            createShoppingOrderUndoRecord({ change: { before, after } }, savedAt),
          ),
        },
        copyKey,
        noticeMessage: "Shop order is kept for Undo for 24 hours.",
        noticeAction: "Undo shop order",
        recoveryLabel: "Shop order",
        recoveryRestores: "Shopping list section order, row order, and item sections",
        restoreExpectation: {
          shoppingOrderEnabled: false,
          shoppingOrderSections: [
            "produce",
            "dairy",
            "frozen",
            "bakery",
            "pantry",
            "drinks",
            "household",
            "other",
          ],
        },
      };
    }

    case "itemHistoryRestore": {
      const yogurt = makeScenarioItem(now, {
        id: "yogurt",
        title: "Yogurt",
        quantity: 2,
        unit: "cup",
        expiresAt: new Date(now.getTime() + 2 * DAY).toISOString(),
      });
      const deletedEntry = buildPantryHistoryEntry(
        "deleted",
        yogurt,
        null,
        savedAt.toISOString(),
        "hist-yogurt-deleted",
      );
      const data: PantryDataState = {
        items: [milk],
        restockState: emptyRestockState(),
        itemHistory: recordItemHistory([], deletedEntry),
        shoppingState: emptyShoppingState(),
        shoppingExtras: emptyShoppingExtras(),
      };
      const outcome = restorePantryItemFromHistory(
        data,
        deletedEntry.id,
        savedAt,
        () => "history-restore-added",
      );
      if (!outcome.ok) throw new Error("item history restore fixture failed");
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, outcome.data.items, {
            itemHistory: outcome.data.itemHistory,
            restockState: outcome.data.restockState,
            shoppingState: emptyShoppingState(),
            shoppingExtras: emptyShoppingExtras(),
          }),
          [copyKey]: itemHistoryRestoreUndoStore.serialize(
            createItemHistoryRestoreUndoRecord({ change: outcome.change }, savedAt),
          ),
        },
        copyKey,
        noticeMessage: "Restore “Yogurt” from item history is kept for Undo for 24 hours.",
        noticeAction: "Undo restore",
        recoveryLabel: "Restored Pantry item",
        recoveryRestores: "Pantry item “Yogurt” with its old stock and expiry",
        restoreExpectation: {
          exactItemIds: ["milk"],
          items: [{ id: "milk" }],
          itemHistoryCount: 1,
        },
      };
    }

    case "safety": {
      const restored = makeScenarioItem(now, {
        id: "safety-restored",
        title: "Safety card",
        nextAction: "Back from before reset.",
      });
      const current = makeScenarioItem(now, {
        id: "current-card",
        title: "Current card",
        nextAction: "Left after reset.",
      });
      const record = createSafetyUndoRecord(
        "reset",
        { items: [restored], reset: emptyReset(savedAt) },
        EMPTY_BACKUP_SECTIONS,
        emptyPantryWeekPlan(),
        savedAt,
      );
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, [current]),
          [copyKey]: serializeSafetyUndo(record),
        },
        copyKey,
        noticeMessage: "Reset All safety copy (1 card) is kept for Undo for 24 hours.",
        noticeAction: "Undo Reset All",
        recoveryLabel: "Safety undo",
        recoveryRestores:
          "Cards, Sunday Reset checklist, and saved sections from before the last Reset All or Load Demo",
        restoreExpectation: {
          exactItemIds: ["safety-restored"],
          items: [
            {
              id: "safety-restored",
              title: "Safety card",
              nextAction: "Back from before reset.",
            },
          ],
        },
      };
    }

    case "shoppingTrip": {
      const pasta = makeScenarioItem(now, {
        id: "pasta",
        title: "Pasta",
        nextAction: "Cook it.",
        locationHint: "Cupboard",
        quantity: 0,
        unit: "box",
        lowStockThreshold: 2,
      });
      const row: ShoppingItem = {
        key: pasta.id,
        title: pasta.title,
        quantity: pasta.quantity,
        unit: pasta.unit ?? null,
        group: "low",
        reasons: ["Low stock"],
      };
      const data: PantryDataState = {
        items: [pasta],
        restockState: emptyRestockState(),
        itemHistory: [],
        shoppingState: emptyShoppingState(),
        shoppingExtras: emptyShoppingExtras(),
      };
      let nextId = 0;
      const outcome = completeShoppingTrip(
        data,
        [
          {
            entry: row,
            newExpiry: toDateInputValue(addDays(now, 7)),
            quantity: 2,
          },
        ],
        now,
        () => `trip-${++nextId}`,
      );
      if (!outcome) throw new Error("shopping trip fixture failed");
      const summary: ShoppingTripSummaryRecord = {
        summary: outcome.result,
        completedAt: savedAt.toISOString(),
      };
      return {
        id,
        storage: {
          ...buildKeptUndoBaseStorage(now, outcome.data.items, {
            itemHistory: outcome.data.itemHistory,
            restockState: outcome.data.restockState,
            shoppingState: outcome.data.shoppingState,
            shoppingExtras: outcome.data.shoppingExtras,
          }),
          [copyKey]: serializeShoppingTripSummary(summary),
        },
        copyKey,
        noticeMessage: "Shopping trip (1 row) is kept for Undo for 24 hours.",
        noticeAction: "Undo trip",
        recoveryLabel: "Shopping trip",
        recoveryRestores: "Rows and stock from the last completed shopping trip",
        restoreExpectation: { items: [{ id: "pasta", quantity: 0 }] },
      };
    }
  }
}

export function buildAllKeptUndoScenarios(now: Date = new Date()): KeptUndoScenario[] {
  return ALL_KEPT_UNDO_KINDS.map((id) => buildKeptUndoScenario(id, now));
}
