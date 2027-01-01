import {
  bulkCardsUndoFailureTitle,
  bulkCardsUndoStore,
  bulkCardsUndoTitle,
  bulkPantryUndoStore,
  bulkPantryUndoTitle,
  createBulkPantryUndoRecord,
  cardCompleteUndoStore,
  cardEditUndoStore,
  cardSnoozeUndoStore,
  cardSplitUndoStore,
  createBulkCardsUndoRecord,
  createCardCompleteUndoRecord,
  createCardEditUndoRecord,
  createCardSnoozeUndoRecord,
  createCardSplitUndoRecord,
  createDeletedItemUndoRecord,
  createPantryAddUndoRecord,
  createPantryMergeUndoRecord,
  pantryMergeItemCount,
  cardMergeUndoStore,
  cardMergeItemCount,
  createCardMergeUndoRecord,
  createPantryWeekPlanUndoRecord,
  pantryWeekPlanUndoStore,
  pantryWeekPlanUndoTitle,
  createShoppingOrderUndoRecord,
  shoppingOrderUndoStore,
  createItemHistoryRestoreUndoRecord,
  itemHistoryRestoreUndoStore,
  createRepeatUndoRecord,
  createRestockUndoRecord,
  createReviewBulkMoveUndoRecord,
  createShoppingExtraUndoRecord,
  createShoppingRowUndoRecord,
  deletedItemUndoStore,
  pantryAddUndoStore,
  pantryMergeUndoStore,
  repeatUndoStore,
  restockUndoStore,
  restockUndoTargetItemId,
  reviewBulkMoveUndoStore,
  reviewBulkMoveUndoTitle,
  shoppingExtraUndoStore,
  shoppingRowUndoStore,
  type BulkCardsUndoPayload,
  type BulkPantryUndoPayload,
  type ShoppingExtraUndoPayload,
  type CardCompleteUndoPayload,
  type CardEditUndoPayload,
  type CardSnoozeUndoKind,
  type CardSnoozeUndoPayload,
  type CardSplitUndoPayload,
  type DeletedItemUndoPayload,
  type KeptActionRecord,
  type PantryAddUndoPayload,
  type PantryMergeUndoPayload,
  type CardMergeUndoPayload,
  type PantryWeekPlanUndoPayload,
  type ShoppingOrderUndoPayload,
  type ItemHistoryRestoreUndoPayload,
  type PantryKeptActionId,
  type PantryKeptActionPayloadMap,
  type RepeatUndoPayload,
  type RestockUndoPayload,
  type ReviewBulkMoveUndoPayload,
  type ShoppingRowUndoPayload,
  type ShoppingRowUndoInput,
} from "./kept-action-undo";
import { deepEqual } from "./deep-equal";
import type { KeptClearUndoRecord } from "./kept-clear-undo";
import type { KeptUndoCopyMeta } from "./kept-undo";
import {
  isKeptActionPayloadUsable,
  usableBulkCloseEntries,
  usableBulkDeleteEntries,
  usableBulkPantryEntries,
  usableBulkSnoozeEntries,
  usableReviewBulkMoveEntries,
} from "./kept-action-validity";
import {
  createFocusClearUndoRecord,
  focusClearUndoStore,
} from "./focus-clear-undo";
import { undoCardMerge } from "./card-merge";
import { cookedCountForChange, undoPantryWeekPlanChange } from "./pantry-week-plan";
import { undoShoppingOrderChange } from "./shopping-order";
import { undoItemHistoryRestoreChange } from "./item-history-restore";
import { restoreFocusHistory, type FocusLogEntry } from "./focus-log";
import { removeRestockPurchase } from "./pantry";
import {
  removePantryShoppingExtra,
  restorePantryItem,
  restorePantryShoppingExtra,
  undoBulkPantryChanges,
  undoCompletePantryItem,
  undoPantryMergeChanges,
  undoDeletePantryItem,
  undoPantryRestock,
  undoPantryShoppingAdd,
  undoPantryShoppingChange,
  undoSplitPantryItem,
  type PantryDataState,
} from "./pantry-actions";
import {
  createReminderClearUndoRecord,
  reminderClearUndoStore,
} from "./reminder-clear-undo";
import {
  restoreReminderHistory,
  type ReminderHistoryEntry,
} from "./reminder-history";
import {
  createReviewClearUndoRecord,
  reviewClearUndoStore,
} from "./review-clear-undo";
import { restoreReviewMoveLog, type ReviewMoveLogEntry } from "./review-log";
import { restoreReviewDates } from "./week-review";
import type { KeptUndoStore } from "./kept-undo-store";
import {
  createShoppingTripArchiveClearUndoRecord,
  restoreShoppingTripArchive,
  shoppingTripArchiveClearUndoStore,
  type ShoppingTripArchiveEntry,
} from "./shopping-trip-archive";

import { createItemHistoryClearUndoRecord, itemHistoryClearUndoStore } from "./item-history-clear-undo";
import { normalizeItemHistory, type ItemHistoryEntry } from "./item-history";

export type KeptClearSlotId = "reviewLog" | "reminderHistory" | "focusHistory" | "shoppingTripArchive" | "itemHistoryClear";
export type KeptSlotId = PantryKeptActionId | KeptClearSlotId;
export type KeptSlotRecord = KeptActionRecord<unknown> | KeptClearUndoRecord<unknown>;

/** Live log readers and writers used when Undo restores a cleared log. */
export interface KeptUndoClearAccess {
  getReviewEntries?: () => ReviewMoveLogEntry[];
  setReviewEntries?: (next: ReviewMoveLogEntry[]) => void;
  getReminderEntries?: () => ReminderHistoryEntry[];
  setReminderEntries?: (next: ReminderHistoryEntry[]) => void;
  getFocusEntries?: () => FocusLogEntry[];
  setFocusEntries?: (next: FocusLogEntry[]) => void;
  getItemHistoryEntries?: () => ItemHistoryEntry[];
  setItemHistoryEntries?: (next: ItemHistoryEntry[]) => boolean | void;
  getTripArchiveEntries?: () => ShoppingTripArchiveEntry[];
  /** Returns false when the restored archive could not be saved. */
  setTripArchiveEntries?: (next: ShoppingTripArchiveEntry[]) => boolean | void;
}

/** One Pantry/card slot in the kept Undo table. */
export interface KeptActionSlotSpec {
  kind: "action";
  id: PantryKeptActionId;
  key: string;
  store: KeptUndoStore<unknown>;
  buildRecord: (
    payload: unknown,
    title: string | undefined,
    now: Date,
    data: PantryDataState,
  ) => KeptActionRecord<unknown>;
  apply: (data: PantryDataState, payload: unknown, now: Date) => PantryDataState | null;
  recovery: (record: unknown) => { label: string; restores: string };
  /** Copy wording shared by Recovery, notices, and the newest-copy command. */
  copy: (record: unknown) => KeptUndoCopyMeta;
  /** Shrinks a still-usable copy to the entries it can still restore. */
  pruneRecord?: (record: unknown, data: PantryDataState) => unknown;
  /** Other slots to drop right after this action saves its copy. */
  afterRecord?: (
    payload: unknown,
    getRecord: (id: PantryKeptActionId) => KeptActionRecord<unknown> | null,
    clearSlot: (id: PantryKeptActionId) => void,
  ) => void;
}

/** One cleared-log slot in the kept Undo table. */
export interface KeptClearSlotSpec {
  kind: "clear";
  id: KeptClearSlotId;
  key: string;
  store: KeptUndoStore<unknown>;
  buildRecord: (entries: unknown[], now: Date) => KeptClearUndoRecord<unknown>;
  apply: (access: KeptUndoClearAccess, record: unknown) => boolean;
  recovery: (record: unknown) => { label: string; restores: string };
  /** Copy wording shared by Recovery, notices, and the newest-copy command. */
  copy: (record: unknown) => KeptUndoCopyMeta;
  /** Copy wording for a count before or after a saved record exists. */
  copyForCount: (count: number) => KeptUndoCopyMeta;
}

export type KeptUndoSlotSpec = KeptActionSlotSpec | KeptClearSlotSpec;

function defineActionSlot<P>(spec: {
  id: PantryKeptActionId;
  store: KeptUndoStore<KeptActionRecord<P>>;
  buildRecord: (
    payload: P,
    title: string | undefined,
    now: Date,
    data: PantryDataState,
  ) => KeptActionRecord<P>;
  apply: (data: PantryDataState, payload: P, now: Date) => PantryDataState | null;
  recovery: (record: KeptActionRecord<P>) => { label: string; restores: string };
  copy: (record: KeptActionRecord<P>) => KeptUndoCopyMeta;
  pruneRecord?: (record: KeptActionRecord<P>, data: PantryDataState) => KeptActionRecord<P>;
  afterRecord?: (
    payload: P,
    getRecord: (id: PantryKeptActionId) => KeptActionRecord<unknown> | null,
    clearSlot: (id: PantryKeptActionId) => void,
  ) => void;
}): KeptActionSlotSpec {
  return {
    kind: "action",
    id: spec.id,
    key: spec.store.key,
    store: spec.store as unknown as KeptUndoStore<unknown>,
    buildRecord: (payload, title, now, data) =>
      spec.buildRecord(payload as P, title, now, data) as KeptActionRecord<unknown>,
    apply: (data, payload, now) => spec.apply(data, payload as P, now),
    recovery: (record) => spec.recovery(record as KeptActionRecord<P>),
    copy: (record) => spec.copy(record as KeptActionRecord<P>),
    pruneRecord: spec.pruneRecord
      ? (record, data) => spec.pruneRecord!(record as KeptActionRecord<P>, data)
      : undefined,
    afterRecord: spec.afterRecord
      ? (payload, getRecord, clearSlot) =>
          spec.afterRecord!(payload as P, getRecord, clearSlot)
      : undefined,
  };
}

function defineClearSlot<TEntry>(spec: {
  id: KeptClearSlotId;
  store: KeptUndoStore<KeptClearUndoRecord<TEntry>>;
  buildRecord: (entries: TEntry[], now: Date) => KeptClearUndoRecord<TEntry>;
  apply: (access: KeptUndoClearAccess, record: KeptClearUndoRecord<TEntry>) => boolean;
  recovery: (record: KeptClearUndoRecord<TEntry>) => { label: string; restores: string };
  copyForCount: (count: number) => KeptUndoCopyMeta;
}): KeptClearSlotSpec {
  return {
    kind: "clear",
    id: spec.id,
    key: spec.store.key,
    store: spec.store as unknown as KeptUndoStore<unknown>,
    buildRecord: (entries, now) =>
      spec.buildRecord(entries as TEntry[], now) as KeptClearUndoRecord<unknown>,
    apply: (access, record) =>
      spec.apply(access, record as KeptClearUndoRecord<TEntry>),
    recovery: (record) => spec.recovery(record as KeptClearUndoRecord<TEntry>),
    copy: (record) =>
      spec.copyForCount((record as KeptClearUndoRecord<TEntry>).entries.length),
    copyForCount: (count) => spec.copyForCount(count),
  };
}

/** Wording for a Week review move copy, shared by Recovery and single-card Undo toasts. */
export function reviewBulkMoveCopyMeta(count: number, title: string): KeptUndoCopyMeta {
  if (count === 1) {
    return {
      command: `Week review move (${title})`,
      notice: {
        message: `Week review move (${title}) is kept for Undo for 24 hours.`,
        actionLabel: "Undo move",
      },
      success: {
        title: "Move undone",
        description: "The moved card is back on its old day.",
        tone: "success",
      },
      failureTitle: "Could not undo move",
      failureChanged: "A moved card changed after the copy was made.",
    };
  }
  return {
    command: `Bulk move (${title})`,
    notice: {
      message: `Bulk change (${title}) is kept for Undo for 24 hours.`,
      actionLabel: "Undo bulk move",
    },
    success: {
      title: "Bulk change undone",
      description: "The changed cards are back as they were.",
      tone: "default",
    },
    failureTitle: "Could not undo move",
    failureChanged: "A moved card changed after the copy was made.",
  };
}

/**
 * True when every live entry that shares an id with a cleared entry still has
 * exactly the cleared content. Catches an edit that would lose its sort place
 * and be silently dropped by the merge.
 */
function liveEntriesMatchCleared<T extends { id: string }>(live: T[], cleared: T[]): boolean {
  const clearedById = new Map(cleared.map((entry) => [entry.id, entry]));
  return live.every((entry) => {
    const clearedEntry = clearedById.get(entry.id);
    return clearedEntry === undefined || deepEqual(entry, clearedEntry);
  });
}

/**
 * True when every cleared entry survived the live log merge with the same
 * content, so nothing was dropped and no same-id live entry was edited.
 */
function restoredAllCleared<T extends { id: string }>(restored: T[], cleared: T[]): boolean {
  if (cleared.length === 0) return true;
  const restoredById = new Map(restored.map((entry) => [entry.id, entry]));
  return cleared.every((entry) => {
    const restoredEntry = restoredById.get(entry.id);
    return restoredEntry !== undefined && deepEqual(restoredEntry, entry);
  });
}

function restockRestores(record: KeptActionRecord<RestockUndoPayload>): string {
  if (record.payload.kind === "buy") {
    return `Restock purchase for “${record.title}” on the shopping list`;
  }
  return `Restock stock and expiry for “${record.title}”`;
}

function shoppingRowRestores(record: KeptActionRecord<ShoppingRowUndoPayload>): string {
  switch (record.payload.kind) {
    case "got":
      return `Shopping row “${record.title}” removed by Got it`;
    case "not-found":
      return `Shopping row “${record.title}” without its Not found mark`;
    case "clear-not-found":
      return `Not found mark on shopping row “${record.title}”`;
    case "move-next-week":
      return `Shopping row “${record.title}” moved to next week`;
  }
}

function repeatKindLabel(kind: RepeatUndoPayload["kind"]): string {
  switch (kind) {
    case "pause":
      return "pausing the repeat";
    case "resume":
      return "resuming the repeat";
    case "skip":
      return "skipping to the next repeat";
    case "cycle":
      return "changing the repeat cycle";
    case "pause-until":
      return "pausing the repeat until a date";
  }
}

/** Wording for a single-card snooze or wake copy, shared by Recovery and notices. */
export function cardSnoozeCopyMeta(kind: CardSnoozeUndoKind, title: string): KeptUndoCopyMeta {
  if (kind === "snooze") {
    return {
      command: `Snooze “${title}”`,
      notice: {
        message: `Snoozed “${title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo snooze",
      },
      success: {
        title: "Snooze undone",
        description: `“${title}” is back on your stack.`,
        tone: "success",
      },
      failureTitle: "Could not undo snooze",
      failureChanged: "The card changed after it was snoozed.",
    };
  }
  return {
    command: `Wake “${title}”`,
    notice: {
      message: `Waking “${title}” is kept for Undo for 24 hours.`,
      actionLabel: "Undo wake",
    },
    success: {
      title: "Wake undone",
      description: `“${title}” is back on the snoozed list.`,
      tone: "default",
    },
    failureTitle: "Could not undo wake",
    failureChanged: "The card changed after it was woken.",
  };
}

function cardSnoozeRecovery(
  record: KeptActionRecord<CardSnoozeUndoPayload>,
): { label: string; restores: string } {
  if (record.payload.kind === "snooze") {
    return {
      label: "Snoozed card",
      restores: `Card “${record.title}” and its old stack place`,
    };
  }
  return {
    label: "Woken card",
    restores: `Snoozed card “${record.title}” and its wake time`,
  };
}

function bulkCardsRecovery(payload: BulkCardsUndoPayload): { label: string; restores: string } {
  const count = payload.entries.length;
  const cards = count === 1 ? "card" : "cards";
  if (payload.kind === "close") {
    return {
      label: `Bulk close (${count} ${cards})`,
      restores: `${count} closed ${cards} and ${count === 1 ? "its repeat copy" : "their repeat copies"}`,
    };
  }
  if (payload.kind === "delete") {
    return {
      label: `Bulk delete (${count} ${cards})`,
      restores: `${count} deleted ${cards} back in ${count === 1 ? "its" : "their"} old ${count === 1 ? "place" : "places"}`,
    };
  }
  return {
    label: `Bulk snooze (${count} ${cards})`,
    restores: `${count} snoozed ${cards}`,
  };
}

/**
 * The single table for every kept Undo slot: cleared logs and Pantry/card
 * actions. A new undoable action adds one row here and one payload type. The
 * shared hook engine, storage events, timer, Recovery list, and restore
 * snapshots all follow this table.
 */
export const KEPT_UNDO_SLOTS: readonly KeptUndoSlotSpec[] = [
  defineClearSlot<ReviewMoveLogEntry>({
    id: "reviewLog",
    store: reviewClearUndoStore,
    buildRecord: createReviewClearUndoRecord,
    apply: (access, record) => {
      if (!access.getReviewEntries || !access.setReviewEntries) return false;
      const live = access.getReviewEntries();
      if (!liveEntriesMatchCleared(live, record.entries)) return false;
      const restored = restoreReviewMoveLog(live, record.entries);
      if (!restoredAllCleared(restored, record.entries)) return false;
      access.setReviewEntries(restored);
      return true;
    },
    recovery: (record) => {
      const count = record.entries.length;
      return {
        label: "Review move log clear",
        restores: `${count} cleared ${count === 1 ? "move" : "moves"} in the Week review move log`,
      };
    },
    copyForCount: (count) => {
      const moves = count === 1 ? "move" : "moves";
      return {
        command: `Clear review move log (${count} ${moves})`,
        notice: {
          message: `${count} cleared ${moves} ${count === 1 ? "is" : "are"} kept for Undo for 24 hours.`,
          actionLabel: "Undo clear",
        },
        success: {
          title: "Move log restored",
          description: "The cleared moves are back. Newer moves stay too.",
          tone: "success",
        },
        failureTitle: "Could not undo clear",
        failureChanged: "The move log changed while Undo was running.",
      };
    },
  }),
  defineClearSlot<ReminderHistoryEntry>({
    id: "reminderHistory",
    store: reminderClearUndoStore,
    buildRecord: createReminderClearUndoRecord,
    apply: (access, record) => {
      if (!access.getReminderEntries || !access.setReminderEntries) return false;
      const live = access.getReminderEntries();
      if (!liveEntriesMatchCleared(live, record.entries)) return false;
      const restored = restoreReminderHistory(live, record.entries);
      if (!restoredAllCleared(restored, record.entries)) return false;
      access.setReminderEntries(restored);
      return true;
    },
    recovery: (record) => {
      const count = record.entries.length;
      return {
        label: "Reminder history clear",
        restores: `${count} cleared ${count === 1 ? "reminder" : "reminders"} in reminder history`,
      };
    },
    copyForCount: (count) => {
      const reminders = count === 1 ? "reminder" : "reminders";
      return {
        command: `Clear reminder history (${count} ${reminders})`,
        notice: {
          message: `${count} cleared ${reminders} ${count === 1 ? "is" : "are"} kept for Undo for 24 hours.`,
          actionLabel: "Undo clear",
        },
        success: {
          title: "Reminder history restored",
          description: "The cleared reminders are back. Newer ones stay too.",
          tone: "success",
        },
        failureTitle: "Could not undo clear",
        failureChanged: "Reminder history changed while Undo was running.",
      };
    },
  }),
  defineClearSlot<FocusLogEntry>({
    id: "focusHistory",
    store: focusClearUndoStore,
    buildRecord: createFocusClearUndoRecord,
    apply: (access, record) => {
      if (!access.getFocusEntries || !access.setFocusEntries) return false;
      const live = access.getFocusEntries();
      if (!liveEntriesMatchCleared(live, record.entries)) return false;
      const restored = restoreFocusHistory(live, record.entries);
      if (!restoredAllCleared(restored, record.entries)) return false;
      access.setFocusEntries(restored);
      return true;
    },
    recovery: (record) => {
      const count = record.entries.length;
      return {
        label: "Focus history clear",
        restores: `${count} cleared focus ${count === 1 ? "session" : "sessions"}`,
      };
    },
    copyForCount: (count) => {
      const sessions = count === 1 ? "session" : "sessions";
      return {
        command: `Clear focus history (${count} ${sessions})`,
        notice: {
          message: `${count} cleared ${sessions} ${count === 1 ? "is" : "are"} kept for Undo for 24 hours.`,
          actionLabel: "Undo clear",
        },
        success: {
          title: "Focus history restored",
          description: `${count === 1 ? "1 session is" : `${count} sessions are`} back. Newer sessions stay too.`,
          tone: "success",
        },
        failureTitle: "Could not undo clear",
        failureChanged: "Focus history changed while Undo was running.",
      };
    },
  }),
  defineClearSlot<ItemHistoryEntry>({
    id: "itemHistoryClear",
    store: itemHistoryClearUndoStore,
    buildRecord: createItemHistoryClearUndoRecord,
    apply: (access, record) => {
      if (!access.getItemHistoryEntries || !access.setItemHistoryEntries) return false;
      const live = access.getItemHistoryEntries();
      if (!liveEntriesMatchCleared(live, record.entries)) return false;
      const restored = normalizeItemHistory([...live, ...record.entries]);
      if (!restoredAllCleared(restored, record.entries) || !restoredAllCleared(restored, live)) return false;
      return access.setItemHistoryEntries(restored) !== false;
    },
    recovery: (record) => ({
      label: "Pantry item history clear",
      restores: `${record.entries.length} cleared item history ${record.entries.length === 1 ? "row" : "rows"}`,
    }),
    copyForCount: (count) => ({
      command: `Clear item history (${count} ${count === 1 ? "row" : "rows"})`,
      notice: { message: `${count} cleared item history ${count === 1 ? "row is" : "rows are"} kept for Undo for 24 hours.`, actionLabel: "Undo clear" },
      success: { title: "Item history restored", description: "The cleared rows are back. Newer history stays too.", tone: "success" },
      failureTitle: "Could not undo item history clear",
      failureChanged: "Item history changed, or newer rows fill the 100 saved places.",
    }),
  }),
  defineClearSlot<ShoppingTripArchiveEntry>({
    id: "shoppingTripArchive",
    store: shoppingTripArchiveClearUndoStore,
    buildRecord: createShoppingTripArchiveClearUndoRecord,
    apply: (access, record) => {
      if (!access.getTripArchiveEntries || !access.setTripArchiveEntries) return false;
      const live = access.getTripArchiveEntries();
      if (!liveEntriesMatchCleared(live, record.entries)) return false;
      const restored = restoreShoppingTripArchive(live, record.entries);
      if (!restoredAllCleared(restored.entries, record.entries)) return false;
      return access.setTripArchiveEntries(restored.entries) !== false;
    },
    recovery: (record) => {
      const count = record.entries.length;
      return {
        label: "Shopping trip archive clear",
        restores: `${count} cleared ${count === 1 ? "trip" : "trips"} in the shopping trip archive`,
      };
    },
    copyForCount: (count) => {
      const trips = count === 1 ? "trip" : "trips";
      return {
        command: `Clear shopping trip archive (${count} ${trips})`,
        notice: {
          message: `${count} cleared ${trips} ${count === 1 ? "is" : "are"} kept for Undo for 24 hours.`,
          actionLabel: "Undo clear",
        },
        success: {
          title: "Trip archive restored",
          description: `${count === 1 ? "1 trip is" : `${count} trips are`} back. Newer trips stay too.`,
          tone: "success",
        },
        failureTitle: "Could not undo clear",
        failureChanged:
          "Shopping trip archive changed while Undo was running, or newer trips fill the five saved places.",
      };
    },
  }),
  defineActionSlot<DeletedItemUndoPayload>({
    id: "deletedItem",
    store: deletedItemUndoStore,
    buildRecord: (payload, _title, now) => createDeletedItemUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("deletedItem", payload, data, now)) return null;
      const outcome = undoDeletePantryItem(data, payload, now);
      return outcome.restored ? outcome.data : null;
    },
    recovery: (record) => {
      if (record.payload.item.category !== "Food") {
        return {
          label: "Deleted card",
          restores: `Deleted card “${record.title}”`,
        };
      }
      return {
        label: "Deleted Pantry item",
        restores: `Deleted Pantry item “${record.title}” and its stock`,
      };
    },
    copy: (record) => {
      const food = record.payload.item.category === "Food";
      return {
        command: `Delete “${record.title}”`,
        notice: {
          message: `Deleted “${record.title}” is kept for Undo for 24 hours.`,
          actionLabel: "Undo delete",
        },
        success: food
          ? {
              title: "Item restored",
              description: "The deleted item is back in Pantry.",
              tone: "success",
            }
          : {
              title: "Card restored",
              description: `“${record.title}” is back in its old place.`,
              tone: "success",
            },
        failureTitle: "Could not undo delete",
        failureChanged: food
          ? "The Pantry item is already back in Pantry."
          : "The card is already back.",
      };
    },
    afterRecord: (payload, getRecord, clearSlot) => {
      // Deleting an item prunes its restock purchases and removes its shopping row.
      const restock = getRecord("restock");
      if (
        restock &&
        restockUndoTargetItemId(restock.payload as RestockUndoPayload) === payload.item.id
      ) {
        clearSlot("restock");
      }
      const shopping = getRecord("shoppingRow");
      if (
        shopping &&
        (shopping.payload as ShoppingRowUndoPayload).token.itemId === payload.item.id
      ) {
        clearSlot("shoppingRow");
      }
    },
  }),
  defineActionSlot<RestockUndoPayload>({
    id: "restock",
    store: restockUndoStore,
    buildRecord: (payload, title, now) => createRestockUndoRecord(payload, title ?? "Pantry item", now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("restock", payload, data, now)) return null;
      if (payload.kind === "buy") {
        const nextState = removeRestockPurchase(data.restockState, payload.purchaseId);
        return nextState === data.restockState ? null : { ...data, restockState: nextState };
      }
      const outcome = undoPantryRestock(data, payload.completed, now);
      return outcome.restored ? outcome.data : null;
    },
    recovery: (record) => ({ label: "Restock change", restores: restockRestores(record) }),
    copy: (record) => ({
      command: `Restock change for “${record.title}”`,
      notice: {
        message: `Restock change for “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo change",
      },
      success: {
        title: "Restock change undone",
        description: "The restock row or stock is back as it was.",
        tone: "success",
      },
      failureTitle: "Could not undo restock",
      failureChanged: "The restock row, Pantry item, or stock changed after the copy was made.",
    }),
    afterRecord: (payload, getRecord, clearSlot) => {
      // A restock change can change stock, which invalidates a shopping row copy.
      const shopping = getRecord("shoppingRow");
      if (
        shopping &&
        (shopping.payload as ShoppingRowUndoPayload).token.itemId === restockUndoTargetItemId(payload)
      ) {
        clearSlot("shoppingRow");
      }
    },
  }),
  defineActionSlot<ShoppingRowUndoPayload>({
    id: "shoppingRow",
    store: shoppingRowUndoStore,
    buildRecord: (payload, title, now, data) => {
      const input = payload as ShoppingRowUndoInput;
      const target = data.items.find((item) => item.id === input.token.itemId);
      const after = {
        row: data.shoppingState.rows[input.token.itemId] ?? null,
        itemQuantity: target?.quantity ?? 0,
        itemExpiresAt: target?.expiresAt ?? null,
      };
      return createShoppingRowUndoRecord({ ...input, after }, title ?? "", now);
    },
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("shoppingRow", payload, data, now)) return null;
      const next = undoPantryShoppingChange(data, payload.token);
      return next === data ? null : next;
    },
    recovery: (record) => ({ label: "Shopping row change", restores: shoppingRowRestores(record) }),
    copy: (record) => ({
      command: `Shopping row change for “${record.title}”`,
      notice: {
        message: `Shopping row change for “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo change",
      },
      success: {
        title: "Shopping row restored",
        description: `“${record.title}” is back as it was.`,
        tone: "success",
      },
      failureTitle: "Could not undo shopping change",
      failureChanged: "The shopping row or Pantry item changed after the copy was made.",
    }),
  }),
  defineActionSlot<CardEditUndoPayload>({
    id: "cardEdit",
    store: cardEditUndoStore,
    buildRecord: (payload, title, now) =>
      createCardEditUndoRecord(payload, title ?? payload.after.title, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("cardEdit", payload, data, now)) return null;
      return restorePantryItem(data, payload.previous, payload.historyEntryIds, now);
    },
    recovery: (record) => ({
      label: "Card edit",
      restores: `Card details for “${record.title}” from before the edit`,
    }),
    copy: (record) => ({
      command: `Card edit to “${record.title}”`,
      notice: {
        message: `Card edit to “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo edit",
      },
      success: {
        title: "Edit undone",
        description: `“${record.title}” is back as it was.`,
        tone: "default",
      },
      failureTitle: "Could not undo edit",
      failureChanged: "The card changed after the edit.",
    }),
  }),
  defineActionSlot<RepeatUndoPayload>({
    id: "repeat",
    store: repeatUndoStore,
    buildRecord: (payload, title, now) =>
      createRepeatUndoRecord(payload, title ?? payload.after.title, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("repeat", payload, data, now)) return null;
      return restorePantryItem(data, payload.previous, payload.historyEntryIds, now);
    },
    recovery: (record) => ({
      label: "Repeat change",
      restores: `Repeat schedule for “${record.title}” from before ${repeatKindLabel(record.payload.kind)}`,
    }),
    copy: (record) => ({
      command: `Repeat change for “${record.title}”`,
      notice: {
        message: `Repeat change for “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo repeat",
      },
      success: {
        title: "Repeat change undone",
        description: `“${record.title}” is back as it was.`,
        tone: "default",
      },
      failureTitle: "Could not undo repeat change",
      failureChanged: "The card or its repeat schedule changed after the copy was made.",
    }),
  }),
  defineActionSlot<CardCompleteUndoPayload>({
    id: "cardComplete",
    store: cardCompleteUndoStore,
    buildRecord: (payload, _title, now) => createCardCompleteUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("cardComplete", payload, data, now)) return null;
      return undoCompletePantryItem(
        data,
        payload.completedItem.id,
        payload.spawnedItem?.id ?? null,
        payload.historyEntryId,
        payload.spawnedHistoryEntryId,
      );
    },
    recovery: (record) => ({
      label: "Completed card",
      restores: record.payload.spawnedItem
        ? `Completed card “${record.title}” and its repeat copy`
        : `Completed card “${record.title}”`,
    }),
    copy: (record) => ({
      command: `Complete “${record.title}”`,
      notice: {
        message: `Completed “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo complete",
      },
      success: {
        title: "Complete undone",
        description: `“${record.title}” is back on your stack.`,
        tone: "success",
      },
      failureTitle: "Could not undo complete",
      failureChanged: "The card or its repeat copy changed after the copy was made.",
    }),
  }),
  defineActionSlot<CardSplitUndoPayload>({
    id: "cardSplit",
    store: cardSplitUndoStore,
    buildRecord: (payload, _title, now) => createCardSplitUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("cardSplit", payload, data, now)) return null;
      return undoSplitPantryItem(
        data,
        payload.originalId,
        payload.firstStepId,
        payload.previousEffort,
        payload.historyEntryId,
      );
    },
    recovery: (record) => ({
      label: "Split card",
      restores: `Card “${record.title}” and its 2-minute first step`,
    }),
    copy: (record) => ({
      command: `Split “${record.title}”`,
      notice: {
        message: `Split “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo split",
      },
      success: {
        title: "Split undone",
        description: `“${record.title}” is back as it was.`,
        tone: "default",
      },
      failureTitle: "Could not undo split",
      failureChanged: "The card or its first step changed after the split.",
    }),
  }),
  defineActionSlot<CardSnoozeUndoPayload>({
    id: "cardSnooze",
    store: cardSnoozeUndoStore,
    buildRecord: (payload, title, now) =>
      createCardSnoozeUndoRecord(payload, title ?? payload.after.title, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("cardSnooze", payload, data, now)) return null;
      const current = data.items.find((item) => item.id === payload.itemId);
      if (!current) return null;
      const restored = {
        ...current,
        status: payload.previous.status,
        snoozedUntil: payload.previous.snoozedUntil,
      };
      return {
        ...data,
        items: data.items.map((item) => (item.id === payload.itemId ? restored : item)),
      };
    },
    recovery: cardSnoozeRecovery,
    copy: (record) => cardSnoozeCopyMeta(record.payload.kind, record.title),
  }),
  defineActionSlot<PantryAddUndoPayload>({
    id: "pantryAdd",
    store: pantryAddUndoStore,
    buildRecord: (payload, title, now) =>
      createPantryAddUndoRecord(payload, title ?? "Pantry item", now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("pantryAdd", payload, data, now)) return null;
      const outcome = undoPantryShoppingAdd(data, payload, now);
      return outcome.restored ? outcome.data : null;
    },
    recovery: (record) => ({
      label: "Pantry add",
      restores: `Pantry stock and shopping row for “${record.title}” from before Add to Pantry`,
    }),
    copy: (record) => ({
      command: `Add “${record.title}” to Pantry`,
      notice: {
        message: `Add to Pantry for “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo add",
      },
      success: {
        title: "Pantry add undone",
        description: `“${record.title}” stock is back to before.`,
        tone: "success",
      },
      failureTitle: "Could not undo Pantry add",
      failureChanged: "The Pantry item or shopping row changed after the copy was made.",
    }),
  }),
  defineActionSlot<BulkCardsUndoPayload>({
    id: "bulkCards",
    store: bulkCardsUndoStore,
    buildRecord: (payload, _title, now) => createBulkCardsUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("bulkCards", payload, data, now)) return null;
      if (payload.kind === "close") {
        const entries = usableBulkCloseEntries(data, payload);
        if (entries.length === 0) return null;
        let next = data;
        for (const entry of entries) {
          next = undoCompletePantryItem(
            next,
            entry.completedItem.id,
            entry.spawnedItem?.id ?? null,
            entry.historyEntryId,
            entry.spawnedHistoryEntryId,
          );
        }
        return next;
      }
      if (payload.kind === "delete") {
        const entries = usableBulkDeleteEntries(data, payload);
        if (entries.length === 0) return null;
        let next = data;
        const ordered = [...entries].sort((a, b) => a.index - b.index);
        for (const entry of ordered) {
          const outcome = undoDeletePantryItem(next, entry, now);
          if (outcome.restored) next = outcome.data;
        }
        return next;
      }
      const entries = usableBulkSnoozeEntries(data, payload);
      if (entries.length === 0) return null;
      const beforeById = new Map(entries.map((entry) => [entry.after.id, entry.before]));
      return {
        ...data,
        items: data.items.map((item) => beforeById.get(item.id) ?? item),
      };
    },
    recovery: (record) => bulkCardsRecovery(record.payload),
    copy: (record) => {
      const payload = record.payload;
      if (payload.kind === "delete") {
        return {
          command: `Bulk delete (${record.title})`,
          notice: {
            message: `Bulk delete (${record.title}) is kept for Undo for 24 hours.`,
            actionLabel: "Undo delete",
          },
          success: {
            title: "Delete undone",
            description: "The deleted cards are back as they were.",
            tone: "success",
          },
          failureTitle: "Could not undo delete",
          failureChanged: "A deleted card is already back or changed.",
        };
      }
      return {
        command: `Bulk change (${record.title})`,
        notice: {
          message: `Bulk change (${record.title}) is kept for Undo for 24 hours.`,
          actionLabel: "Undo bulk change",
        },
        success: {
          title: "Bulk change undone",
          description: "The changed cards are back as they were.",
          tone: "default",
        },
        failureTitle: bulkCardsUndoFailureTitle(payload.kind),
        failureChanged: "A card in the bulk change changed after the copy was made.",
      };
    },
    pruneRecord: (record, data) => {
      const payload = record.payload;
      if (payload.kind === "close") {
        const entries = usableBulkCloseEntries(data, payload);
        if (entries.length === payload.entries.length) return record;
        const next: BulkCardsUndoPayload = { kind: "close", entries };
        return { ...record, title: bulkCardsUndoTitle(next), payload: next };
      }
      if (payload.kind === "delete") {
        const entries = usableBulkDeleteEntries(data, payload);
        if (entries.length === payload.entries.length) return record;
        const next: BulkCardsUndoPayload = { kind: "delete", entries };
        return { ...record, title: bulkCardsUndoTitle(next), payload: next };
      }
      const entries = usableBulkSnoozeEntries(data, payload);
      if (entries.length === payload.entries.length) return record;
      const next: BulkCardsUndoPayload = { kind: "snooze", entries };
      return { ...record, title: bulkCardsUndoTitle(next), payload: next };
    },
  }),
  defineActionSlot<ReviewBulkMoveUndoPayload>({
    id: "reviewBulkMove",
    store: reviewBulkMoveUndoStore,
    buildRecord: (payload, _title, now) => createReviewBulkMoveUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("reviewBulkMove", payload, data, now)) return null;
      const entries = usableReviewBulkMoveEntries(data, payload);
      if (entries.length === 0) return null;
      const items = restoreReviewDates(
        data.items,
        entries.map((entry) => ({
          id: entry.id,
          dueAt: entry.before.dueAt,
          expiresAt: entry.before.expiresAt,
        })),
      );
      return items === data.items ? null : { ...data, items };
    },
    recovery: (record) => {
      const count = record.payload.entries.length;
      if (count === 1) {
        return { label: "Week review move", restores: "1 card back on its old day" };
      }
      return {
        label: `Bulk move (${count} cards)`,
        restores: `${count} cards back on their old days`,
      };
    },
    copy: (record) =>
      reviewBulkMoveCopyMeta(record.payload.entries.length, record.title),
    pruneRecord: (record, data) => {
      const entries = usableReviewBulkMoveEntries(data, record.payload);
      if (entries.length === record.payload.entries.length) return record;
      const next: ReviewBulkMoveUndoPayload = { entries };
      return { ...record, title: reviewBulkMoveUndoTitle(next), payload: next };
    },
  }),
  defineActionSlot<ShoppingExtraUndoPayload>({
    id: "shoppingExtra",
    store: shoppingExtraUndoStore,
    buildRecord: (payload, title, now) =>
      createShoppingExtraUndoRecord(payload, title ?? payload.extra.title, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("shoppingExtra", payload, data, now)) return null;
      if (payload.kind === "add") {
        const removed = removePantryShoppingExtra(data, payload.extra.id);
        return removed ? removed.data : null;
      }
      const restored = restorePantryShoppingExtra(data, payload.extra, payload.index);
      return restored === data ? null : restored;
    },
    recovery: (record) => ({
      label: "Shopping extra",
      restores:
        record.payload.kind === "add"
          ? `Shopping extra “${record.title}” removed from the list`
          : `Shopping extra “${record.title}” back on the shopping list`,
    }),
    copy: (record) => ({
      command: `Shopping extra “${record.title}”`,
      notice: {
        message: `Shopping extra “${record.title}” is kept for Undo for 24 hours.`,
        actionLabel: "Undo extra",
      },
      success: {
        title: "Shopping extra undone",
        description: `“${record.title}” and the shopping list are back as they were.`,
        tone: "success",
      },
      failureTitle: "Could not undo shopping extra",
      failureChanged: "The shopping extra changed after the copy was made.",
    }),
  }),
  defineActionSlot<BulkPantryUndoPayload>({
    id: "bulkPantry",
    store: bulkPantryUndoStore,
    buildRecord: (payload, _title, now) => createBulkPantryUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("bulkPantry", payload, data, now)) return null;
      const entries = usableBulkPantryEntries(data, payload, now);
      if (entries.length === 0) return null;
      const next = undoBulkPantryChanges(data, entries, now);
      return next === data ? null : next;
    },
    recovery: (record) => {
      const count = record.payload.entries.length;
      const items = count === 1 ? "item" : "items";
      return {
        label: `Bulk Pantry edit (${count} ${items})`,
        restores: `${count} Pantry ${items} stock and expiry`,
      };
    },
    copy: (record) => {
      const count = record.payload.entries.length;
      const items = count === 1 ? "item" : "items";
      return {
        command: `Bulk Pantry edit (${count} ${items})`,
        notice: {
          message: `Bulk Pantry edit (${count} ${items}) is kept for Undo for 24 hours.`,
          actionLabel: "Undo bulk edit",
        },
        success: {
          title: "Bulk Pantry edit undone",
          description: "The selected stock and expiry values are back as they were.",
          tone: "success",
        },
        failureTitle: "Could not undo bulk Pantry edit",
        failureChanged: "Pantry stock or expiry changed after the bulk edit.",
      };
    },
    pruneRecord: (record, data) => {
      const entries = usableBulkPantryEntries(data, record.payload, new Date());
      if (entries.length === record.payload.entries.length) return record;
      if (entries.length === 0) return record;
      const next: BulkPantryUndoPayload = { entries };
      return { ...record, title: bulkPantryUndoTitle(next), payload: next };
    },
    afterRecord: (payload, getRecord, clearSlot) => {
      const shopping = getRecord("shoppingRow");
      if (!shopping) return;
      const itemId = (shopping.payload as ShoppingRowUndoPayload).token.itemId;
      if (payload.entries.some((entry) => entry.id === itemId)) clearSlot("shoppingRow");
    },
  }),
  defineActionSlot<PantryMergeUndoPayload>({
    id: "pantryMerge",
    store: pantryMergeUndoStore,
    buildRecord: (payload, _title, now) => createPantryMergeUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("pantryMerge", payload, data, now)) return null;
      const next = undoPantryMergeChanges(data, payload.change, now);
      return next === data ? null : next;
    },
    recovery: (record) => {
      const count = pantryMergeItemCount(record.payload);
      return {
        label: `Pantry merge (${count} items)`,
        restores: `${count} Pantry items split back into separate rows`,
      };
    },
    copy: (record) => {
      const count = pantryMergeItemCount(record.payload);
      return {
        command: `Pantry merge (${count} items)`,
        notice: {
          message: `Pantry merge (${count} items) is kept for Undo for 24 hours.`,
          actionLabel: "Undo merge",
        },
        success: {
          title: "Pantry merge undone",
          description: "The merged Pantry items are back as separate rows.",
          tone: "success",
        },
        failureTitle: "Could not undo Pantry merge",
        failureChanged: "Pantry items changed after the merge.",
      };
    },
    afterRecord: (payload, getRecord, clearSlot) => {
      const ids = new Set([
        payload.change.survivorId,
        ...payload.change.removed.map((entry) => entry.item.id),
      ]);
      const shopping = getRecord("shoppingRow");
      if (shopping) {
        const itemId = (shopping.payload as ShoppingRowUndoPayload).token.itemId;
        if (ids.has(itemId)) clearSlot("shoppingRow");
      }
      const restock = getRecord("restock");
      if (restock) {
        const itemId = restockUndoTargetItemId(restock.payload as RestockUndoPayload);
        if (ids.has(itemId)) clearSlot("restock");
      }
    },
  }),
  defineActionSlot<CardMergeUndoPayload>({
    id: "cardMerge",
    store: cardMergeUndoStore,
    buildRecord: (payload, _title, now) => createCardMergeUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("cardMerge", payload, data, now)) return null;
      const next = undoCardMerge(data, payload.change, now);
      return next === data ? null : next;
    },
    recovery: (record) => {
      const count = cardMergeItemCount(record.payload);
      return {
        label: `Card merge (${count} cards)`,
        restores: `${count} merged cards split back with repeat and history`,
      };
    },
    copy: (record) => {
      const count = cardMergeItemCount(record.payload);
      return {
        command: `Card merge (${count} cards)`,
        notice: {
          message: `Card merge (${count} cards) is kept for Undo for 24 hours.`,
          actionLabel: "Undo merge",
        },
        success: {
          title: "Card merge undone",
          description: "The merged cards are back with their repeat and history.",
          tone: "success",
        },
        failureTitle: "Could not undo card merge",
        failureChanged: "A merged card changed after the merge.",
      };
    },
    afterRecord: (payload, getRecord, clearSlot) => {
      const ids = new Set([
        payload.change.survivorId,
        ...payload.change.removed.map((entry) => entry.item.id),
      ]);
      const shopping = getRecord("shoppingRow");
      if (shopping) {
        const itemId = (shopping.payload as ShoppingRowUndoPayload).token.itemId;
        if (ids.has(itemId)) clearSlot("shoppingRow");
      }
      const restock = getRecord("restock");
      if (restock) {
        const itemId = restockUndoTargetItemId(restock.payload as RestockUndoPayload);
        if (ids.has(itemId)) clearSlot("restock");
      }
    },
  }),
  defineActionSlot<PantryWeekPlanUndoPayload>({
    id: "pantryWeekPlan",
    store: pantryWeekPlanUndoStore,
    buildRecord: (payload, _title, now) => createPantryWeekPlanUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("pantryWeekPlan", payload, data, now)) return null;
      return undoPantryWeekPlanChange(data, payload.change);
    },
    recovery: (record) => {
      const title = pantryWeekPlanUndoTitle(record.payload);
      const cooked = cookedCountForChange(record.payload.change) > 0;
      return {
        label: "Use-it-up week plan",
        restores: cooked
          ? `${title}: stock, history, days, and shopping ingredients`
          : `${title} days, servings, and shopping ingredients`,
      };
    },
    copy: (record) => {
      const title = pantryWeekPlanUndoTitle(record.payload);
      const cooked = cookedCountForChange(record.payload.change) > 0;
      return {
        command: title,
        notice: {
          message: `${title} is kept for Undo for 24 hours.`,
          actionLabel: "Undo week plan",
        },
        success: {
          title: "Week plan undone",
          description: cooked
            ? "The week plan, stock, history, and shopping list are back as they were."
            : "The week plan and shopping list are back as they were.",
          tone: "success",
        },
        failureTitle: "Could not undo week plan",
        failureChanged: cooked
          ? "The week plan, stock, or shopping list changed after the copy was made."
          : "The week plan or shopping list changed after the copy was made.",
      };
    },
  }),
  defineActionSlot<ShoppingOrderUndoPayload>({
    id: "shoppingOrder",
    store: shoppingOrderUndoStore,
    buildRecord: (payload, _title, now) => createShoppingOrderUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("shoppingOrder", payload, data, now)) return null;
      return undoShoppingOrderChange(data, payload.change);
    },
    recovery: () => ({
      label: "Shop order",
      restores: "Shopping list section order, row order, and item sections",
    }),
    copy: () => ({
      command: "Shop order",
      notice: {
        message: "Shop order is kept for Undo for 24 hours.",
        actionLabel: "Undo shop order",
      },
      success: {
        title: "Shop order undone",
        description: "The shopping list order, row order, and sections are back as they were.",
        tone: "success",
      },
      failureTitle: "Could not undo shop order",
      failureChanged: "The shop order changed after the copy was made.",
    }),
  }),
  defineActionSlot<ItemHistoryRestoreUndoPayload>({
    id: "itemHistoryRestore",
    store: itemHistoryRestoreUndoStore,
    buildRecord: (payload, _title, now) => createItemHistoryRestoreUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("itemHistoryRestore", payload, data, now)) return null;
      return undoItemHistoryRestoreChange(data, payload.change, now);
    },
    recovery: (record) => ({
      label: "Restored Pantry item",
      restores: `Pantry item “${record.title}” with its old stock and expiry`,
    }),
    copy: (record) => ({
      command: `Restore “${record.title}” from item history`,
      notice: {
        message: `Restore “${record.title}” from item history is kept for Undo for 24 hours.`,
        actionLabel: "Undo restore",
      },
      success: {
        title: "Item restore undone",
        description: `“${record.title}” is back as it was before the restore.`,
        tone: "success",
      },
      failureTitle: "Could not undo item restore",
      failureChanged: "The restored Pantry item changed after it was restored.",
    }),
  }),
];

const SLOTS_BY_ID = new Map(KEPT_UNDO_SLOTS.map((slot) => [slot.id, slot]));

export function keptUndoSlot(id: KeptSlotId): KeptUndoSlotSpec {
  const slot = SLOTS_BY_ID.get(id);
  if (!slot) throw new Error(`Unknown kept Undo slot: ${id}`);
  return slot;
}

export type { PantryKeptActionPayloadMap };
