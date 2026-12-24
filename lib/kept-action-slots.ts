import {
  bulkCardsUndoStore,
  bulkCardsUndoTitle,
  cardCompleteUndoStore,
  cardEditUndoStore,
  cardSplitUndoStore,
  createBulkCardsUndoRecord,
  createCardCompleteUndoRecord,
  createCardEditUndoRecord,
  createCardSplitUndoRecord,
  createDeletedItemUndoRecord,
  createPantryAddUndoRecord,
  createRepeatUndoRecord,
  createRestockUndoRecord,
  createShoppingRowUndoRecord,
  deletedItemUndoStore,
  pantryAddUndoStore,
  repeatUndoStore,
  restockUndoStore,
  restockUndoTargetItemId,
  shoppingRowUndoStore,
  type BulkCardsUndoPayload,
  type CardCompleteUndoPayload,
  type CardEditUndoPayload,
  type CardSplitUndoPayload,
  type DeletedItemUndoPayload,
  type KeptActionRecord,
  type PantryAddUndoPayload,
  type PantryKeptActionId,
  type PantryKeptActionPayloadMap,
  type RepeatUndoPayload,
  type RestockUndoPayload,
  type ShoppingRowUndoPayload,
  type ShoppingRowUndoInput,
} from "./kept-action-undo";
import {
  isKeptActionPayloadUsable,
  usableBulkCloseEntries,
  usableBulkSnoozeEntries,
} from "./kept-action-validity";
import { removeRestockPurchase } from "./pantry";
import {
  restorePantryItem,
  undoCompletePantryItem,
  undoDeletePantryItem,
  undoPantryRestock,
  undoPantryShoppingAdd,
  undoPantryShoppingChange,
  undoSplitPantryItem,
  type PantryDataState,
} from "./pantry-actions";
import type { KeptUndoStorage } from "./kept-undo";
import type { KeptUndoStore } from "./kept-undo-store";

/** Names kept on the hook and context from before the table-driven slots. */
export interface KeptActionLegacyNames {
  info: string;
  undo: string;
  token: string;
  clear: string;
  record: string;
}

/** One row of kept Undo wiring: storage, create, restore, prune, and Recovery text. */
export interface KeptActionSlotSpec {
  id: PantryKeptActionId;
  key: string;
  store: KeptUndoStore<KeptActionRecord<unknown>>;
  buildRecord: (
    payload: unknown,
    title: string | undefined,
    now: Date,
    data: PantryDataState,
  ) => KeptActionRecord<unknown>;
  apply: (data: PantryDataState, payload: unknown, now: Date) => PantryDataState | null;
  recovery: (record: KeptActionRecord<unknown>) => { label: string; restores: string };
  /** Shrinks a still-usable copy to the entries it can still restore. */
  pruneRecord?: (
    record: KeptActionRecord<unknown>,
    data: PantryDataState,
  ) => KeptActionRecord<unknown>;
  /** Other slots to drop right after this action saves its copy. */
  afterRecord?: (
    payload: unknown,
    getRecord: (id: PantryKeptActionId) => KeptActionRecord<unknown> | null,
    clearSlot: (id: PantryKeptActionId) => void,
  ) => void;
  legacy?: KeptActionLegacyNames;
}

function defineSlot<P>(spec: {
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
  pruneRecord?: (record: KeptActionRecord<P>, data: PantryDataState) => KeptActionRecord<P>;
  afterRecord?: (
    payload: P,
    getRecord: (id: PantryKeptActionId) => KeptActionRecord<unknown> | null,
    clearSlot: (id: PantryKeptActionId) => void,
  ) => void;
  legacy?: KeptActionLegacyNames;
}): KeptActionSlotSpec {
  return { ...spec, key: spec.store.key } as unknown as KeptActionSlotSpec;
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

function bulkCardsRecovery(payload: BulkCardsUndoPayload): { label: string; restores: string } {
  const count = payload.entries.length;
  const cards = count === 1 ? "card" : "cards";
  if (payload.kind === "close") {
    return {
      label: `Bulk close (${count} ${cards})`,
      restores: `${count} closed ${cards} and ${count === 1 ? "its repeat copy" : "their repeat copies"}`,
    };
  }
  return {
    label: `Bulk snooze (${count} ${cards})`,
    restores: `${count} snoozed ${cards}`,
  };
}

/**
 * The single table for kept Pantry/card action slots. A new undoable action
 * adds one row here and one payload type, then uses the generic recorder and
 * undo functions; no per-action hook wiring is needed.
 */
export const KEPT_ACTION_SLOTS: readonly KeptActionSlotSpec[] = [
  defineSlot<DeletedItemUndoPayload>({
    id: "deletedItem",
    store: deletedItemUndoStore,
    buildRecord: (payload, _title, now) => createDeletedItemUndoRecord(payload, now),
    apply: (data, payload, now) => {
      if (!isKeptActionPayloadUsable("deletedItem", payload, data, now)) return null;
      const outcome = undoDeletePantryItem(data, payload, now);
      return outcome.restored ? outcome.data : null;
    },
    recovery: (record) => ({
      label: "Deleted Pantry item",
      restores: `Deleted Pantry item “${record.title}” and its stock`,
    }),
    afterRecord: (payload, getRecord, clearSlot) => {
      // Deleting an item prunes its restock purchases and removes its shopping row.
      const restock = getRecord("restock");
      if (
        restock &&
        restockUndoTargetItemId((restock.payload as RestockUndoPayload)) === payload.item.id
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
    legacy: {
      info: "deletedItemUndo",
      undo: "undoKeptDeleteItem",
      token: "getDeletedItemUndoToken",
      clear: "clearKeptDeleteItem",
      record: "recordDeletedItem",
    },
  }),
  defineSlot<RestockUndoPayload>({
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
    legacy: {
      info: "restockUndo",
      undo: "undoKeptRestockChange",
      token: "getRestockUndoToken",
      clear: "clearKeptRestockChange",
      record: "recordRestock",
    },
  }),
  defineSlot<ShoppingRowUndoPayload>({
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
    legacy: {
      info: "shoppingRowUndo",
      undo: "undoKeptShoppingRowChange",
      token: "getShoppingRowUndoToken",
      clear: "clearKeptShoppingRowChange",
      record: "recordShoppingRow",
    },
  }),
  defineSlot<CardEditUndoPayload>({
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
    legacy: {
      info: "cardEditUndo",
      undo: "undoKeptCardEdit",
      token: "getCardEditUndoToken",
      clear: "clearKeptCardEdit",
      record: "recordCardEdit",
    },
  }),
  defineSlot<RepeatUndoPayload>({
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
    legacy: {
      info: "repeatUndo",
      undo: "undoKeptRepeatChange",
      token: "getRepeatUndoToken",
      clear: "clearKeptRepeatChange",
      record: "recordRepeat",
    },
  }),
  defineSlot<CardCompleteUndoPayload>({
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
    legacy: {
      info: "cardCompleteUndo",
      undo: "undoKeptCardComplete",
      token: "getCardCompleteUndoToken",
      clear: "clearKeptCardComplete",
      record: "recordCardComplete",
    },
  }),
  defineSlot<CardSplitUndoPayload>({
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
    legacy: {
      info: "cardSplitUndo",
      undo: "undoKeptCardSplit",
      token: "getCardSplitUndoToken",
      clear: "clearKeptCardSplit",
      record: "recordCardSplit",
    },
  }),
  defineSlot<PantryAddUndoPayload>({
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
    legacy: {
      info: "pantryAddUndo",
      undo: "undoKeptPantryAdd",
      token: "getPantryAddUndoToken",
      clear: "clearKeptPantryAdd",
      record: "recordPantryAdd",
    },
  }),
  defineSlot<BulkCardsUndoPayload>({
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
      const entries = usableBulkSnoozeEntries(data, payload);
      if (entries.length === 0) return null;
      const beforeById = new Map(entries.map((entry) => [entry.after.id, entry.before]));
      return {
        ...data,
        items: data.items.map((item) => beforeById.get(item.id) ?? item),
      };
    },
    recovery: (record) => bulkCardsRecovery(record.payload),
    pruneRecord: (record, data) => {
      const payload = record.payload;
      if (payload.kind === "close") {
        const entries = usableBulkCloseEntries(data, payload);
        if (entries.length === payload.entries.length) return record;
        const next: BulkCardsUndoPayload = { kind: "close", entries };
        return { ...record, title: bulkCardsUndoTitle(next), payload: next };
      }
      const entries = usableBulkSnoozeEntries(data, payload);
      if (entries.length === payload.entries.length) return record;
      const next: BulkCardsUndoPayload = { kind: "snooze", entries };
      return { ...record, title: bulkCardsUndoTitle(next), payload: next };
    },
  }),
];

const SLOTS_BY_ID = new Map(KEPT_ACTION_SLOTS.map((slot) => [slot.id, slot]));

export function keptActionSlot(id: PantryKeptActionId): KeptActionSlotSpec {
  const slot = SLOTS_BY_ID.get(id);
  if (!slot) throw new Error(`Unknown kept action slot: ${id}`);
  return slot;
}

/** Loads the active copy for one slot and removes expired or bad values. */
export function loadKeptActionSlot(
  id: PantryKeptActionId,
  storage: Pick<KeptUndoStorage, "getItem" | "removeItem"> | null,
  now: Date = new Date(),
): KeptActionRecord<unknown> | null {
  return keptActionSlot(id).store.load(storage, now);
}

export type { PantryKeptActionPayloadMap };
