"use client";

import * as React from "react";
import { useKeptUndoRecord } from "@/components/use-kept-undo-record";
import { usePantryDataAccess } from "@/components/use-pantry-data-access";
import type { PantryActionOptions } from "@/components/pantry-action-types";
import {
  createCardCompleteUndoRecord,
  createCardEditUndoRecord,
  createCardSplitUndoRecord,
  createDeletedItemUndoRecord,
  createPantryAddUndoRecord,
  createRepeatUndoRecord,
  createRestockUndoRecord,
  createShoppingRowUndoRecord,
  cardCompleteUndoStore,
  cardEditUndoStore,
  cardSplitUndoStore,
  deletedItemUndoStore,
  keptActionUndoInfo,
  pantryAddUndoStore,
  repeatUndoStore,
  restockUndoStore,
  restockUndoTargetItemId,
  shoppingRowUndoStore,
  type KeptActionUndoInfo,
  type PantryKeptUndoRecorder,
} from "@/lib/kept-action-undo";
import { isKeptActionPayloadUsable } from "@/lib/kept-action-validity";
import { removeRestockPurchase } from "@/lib/pantry";
import {
  restorePantryItem,
  undoCompletePantryItem,
  undoDeletePantryItem,
  undoPantryRestock,
  undoPantryShoppingAdd,
  undoPantryShoppingChange,
  undoSplitPantryItem,
  type PantryDataState,
} from "@/lib/pantry-actions";

/**
 * Kept 24-hour Undo for Pantry and card actions: delete, restock, shopping
 * row changes, card edits, repeat changes, card complete, card split, and Add
 * to Pantry. Each slot keeps one copy; a new action replaces the older copy in
 * that slot. Stale copies are pruned on every stock or status change.
 */
export function useKeptPantryUndos(options: Omit<PantryActionOptions, "keptUndo">) {
  const { readPantryData, applyPantryData } = usePantryDataAccess(options);

  const deletedSlot = useKeptUndoRecord(deletedItemUndoStore, (record, now) => {
    const data = readPantryData();
    if (!isKeptActionPayloadUsable("deletedItem", record.payload, data, now)) return false;
    const outcome = undoDeletePantryItem(data, record.payload, now);
    if (!outcome.restored) return false;
    applyPantryData(outcome.data);
    return true;
  });

  const restockSlot = useKeptUndoRecord(restockUndoStore, (record, now) => {
    const data = readPantryData();
    const payload = record.payload;
    if (!isKeptActionPayloadUsable("restock", payload, data, now)) return false;
    if (payload.kind === "buy") {
      const nextState = removeRestockPurchase(data.restockState, payload.purchaseId);
      if (nextState === data.restockState) return false;
      applyPantryData({ ...data, restockState: nextState });
      return true;
    }
    const outcome = undoPantryRestock(data, payload.completed, now);
    if (!outcome.restored) return false;
    applyPantryData(outcome.data);
    return true;
  });

  const shoppingRowSlot = useKeptUndoRecord(shoppingRowUndoStore, (record, now) => {
    const data = readPantryData();
    const payload = record.payload;
    // Refuse Undo after a newer row change, a Pantry add, Not now, or a stock change.
    if (!isKeptActionPayloadUsable("shoppingRow", payload, data, now)) return false;
    const next = undoPantryShoppingChange(data, payload.token);
    if (next === data) return false;
    applyPantryData(next);
    return true;
  });

  const cardEditSlot = useKeptUndoRecord(cardEditUndoStore, (record) => {
    const data = readPantryData();
    const payload = record.payload;
    if (!isKeptActionPayloadUsable("cardEdit", payload, data, new Date())) return false;
    applyPantryData(
      restorePantryItem(data, payload.previous, payload.historyEntryIds, new Date()),
    );
    return true;
  });

  const repeatSlot = useKeptUndoRecord(repeatUndoStore, (record) => {
    const data = readPantryData();
    const payload = record.payload;
    if (!isKeptActionPayloadUsable("repeat", payload, data, new Date())) return false;
    applyPantryData(
      restorePantryItem(data, payload.previous, payload.historyEntryIds, new Date()),
    );
    return true;
  });

  const cardCompleteSlot = useKeptUndoRecord(cardCompleteUndoStore, (record) => {
    const data = readPantryData();
    const payload = record.payload;
    if (!isKeptActionPayloadUsable("cardComplete", payload, data, new Date())) return false;
    applyPantryData(
      undoCompletePantryItem(
        data,
        payload.completedItem.id,
        payload.spawnedItem?.id ?? null,
        payload.historyEntryId,
        payload.spawnedHistoryEntryId,
      ),
    );
    return true;
  });

  const cardSplitSlot = useKeptUndoRecord(cardSplitUndoStore, (record) => {
    const data = readPantryData();
    const payload = record.payload;
    if (!isKeptActionPayloadUsable("cardSplit", payload, data, new Date())) return false;
    applyPantryData(
      undoSplitPantryItem(
        data,
        payload.originalId,
        payload.firstStepId,
        payload.previousEffort,
        payload.historyEntryId,
      ),
    );
    return true;
  });

  const pantryAddSlot = useKeptUndoRecord(pantryAddUndoStore, (record, now) => {
    const data = readPantryData();
    const payload = record.payload;
    if (!isKeptActionPayloadUsable("pantryAdd", payload, data, now)) return false;
    const outcome = undoPantryShoppingAdd(data, payload, now);
    if (!outcome.restored) return false;
    applyPantryData(outcome.data);
    return true;
  });

  const pruneStale = React.useCallback(
    (data: PantryDataState) => {
      const now = new Date();
      const slots = [
        { id: "deletedItem" as const, record: deletedSlot.getRecord(), clear: deletedSlot.clear },
        { id: "restock" as const, record: restockSlot.getRecord(), clear: restockSlot.clear },
        { id: "shoppingRow" as const, record: shoppingRowSlot.getRecord(), clear: shoppingRowSlot.clear },
        { id: "cardEdit" as const, record: cardEditSlot.getRecord(), clear: cardEditSlot.clear },
        { id: "repeat" as const, record: repeatSlot.getRecord(), clear: repeatSlot.clear },
        { id: "cardComplete" as const, record: cardCompleteSlot.getRecord(), clear: cardCompleteSlot.clear },
        { id: "cardSplit" as const, record: cardSplitSlot.getRecord(), clear: cardSplitSlot.clear },
        { id: "pantryAdd" as const, record: pantryAddSlot.getRecord(), clear: pantryAddSlot.clear },
      ];
      for (const slot of slots) {
        if (!slot.record) continue;
        if (isKeptActionPayloadUsable(slot.id, slot.record.payload, data, now)) continue;
        slot.clear();
      }
    },
    [
      deletedSlot.getRecord,
      deletedSlot.clear,
      restockSlot.getRecord,
      restockSlot.clear,
      shoppingRowSlot.getRecord,
      shoppingRowSlot.clear,
      cardEditSlot.getRecord,
      cardEditSlot.clear,
      repeatSlot.getRecord,
      repeatSlot.clear,
      cardCompleteSlot.getRecord,
      cardCompleteSlot.clear,
      cardSplitSlot.getRecord,
      cardSplitSlot.clear,
      pantryAddSlot.getRecord,
      pantryAddSlot.clear,
    ],
  );

  const recorder = React.useMemo<PantryKeptUndoRecorder>(
    () => ({
      recordDeletedItem(payload) {
        const saved = deletedSlot.save(createDeletedItemUndoRecord(payload, new Date()));
        // Deleting an item prunes its restock purchases and removes its shopping row.
        const restock = restockSlot.getRecord();
        if (restock && restockUndoTargetItemId(restock.payload) === payload.item.id) {
          restockSlot.clear();
        }
        const shopping = shoppingRowSlot.getRecord();
        if (shopping && shopping.payload.token.itemId === payload.item.id) {
          shoppingRowSlot.clear();
        }
        return saved;
      },
      recordRestock(payload, title) {
        const saved = restockSlot.save(createRestockUndoRecord(payload, title, new Date()));
        // A restock change can change the item's stock, which invalidates a shopping row copy.
        const shopping = shoppingRowSlot.getRecord();
        if (saved && shopping && shopping.payload.token.itemId === restockUndoTargetItemId(payload)) {
          shoppingRowSlot.clear();
        }
        return saved;
      },
      recordShoppingRow(payload, title) {
        const data = readPantryData();
        const target = data.items.find((item) => item.id === payload.token.itemId);
        const after = {
          row: data.shoppingState.rows[payload.token.itemId] ?? null,
          itemQuantity: target?.quantity ?? 0,
          itemExpiresAt: target?.expiresAt ?? null,
        };
        return shoppingRowSlot.save(
          createShoppingRowUndoRecord({ ...payload, after }, title, new Date()),
        );
      },
      recordCardEdit(payload, title) {
        return cardEditSlot.save(createCardEditUndoRecord(payload, title, new Date()));
      },
      recordRepeat(payload, title) {
        return repeatSlot.save(createRepeatUndoRecord(payload, title, new Date()));
      },
      recordCardComplete(payload) {
        return cardCompleteSlot.save(createCardCompleteUndoRecord(payload, new Date()));
      },
      recordCardSplit(payload) {
        return cardSplitSlot.save(createCardSplitUndoRecord(payload, new Date()));
      },
      recordPantryAdd(payload, title) {
        return pantryAddSlot.save(createPantryAddUndoRecord(payload, title, new Date()));
      },
      pruneStale,
    }),
    [
      deletedSlot.save,
      deletedSlot.getRecord,
      restockSlot.save,
      restockSlot.getRecord,
      restockSlot.clear,
      shoppingRowSlot.save,
      shoppingRowSlot.getRecord,
      shoppingRowSlot.clear,
      cardEditSlot.save,
      repeatSlot.save,
      cardCompleteSlot.save,
      cardSplitSlot.save,
      pantryAddSlot.save,
      readPantryData,
      pruneStale,
    ],
  );

  const deletedItemUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (deletedSlot.record ? keptActionUndoInfo(deletedSlot.record) : null),
    [deletedSlot.record],
  );
  const restockUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (restockSlot.record ? keptActionUndoInfo(restockSlot.record) : null),
    [restockSlot.record],
  );
  const shoppingRowUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (shoppingRowSlot.record ? keptActionUndoInfo(shoppingRowSlot.record) : null),
    [shoppingRowSlot.record],
  );
  const cardEditUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (cardEditSlot.record ? keptActionUndoInfo(cardEditSlot.record) : null),
    [cardEditSlot.record],
  );
  const repeatUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (repeatSlot.record ? keptActionUndoInfo(repeatSlot.record) : null),
    [repeatSlot.record],
  );
  const cardCompleteUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (cardCompleteSlot.record ? keptActionUndoInfo(cardCompleteSlot.record) : null),
    [cardCompleteSlot.record],
  );
  const cardSplitUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (cardSplitSlot.record ? keptActionUndoInfo(cardSplitSlot.record) : null),
    [cardSplitSlot.record],
  );
  const pantryAddUndo = React.useMemo<KeptActionUndoInfo | null>(
    () => (pantryAddSlot.record ? keptActionUndoInfo(pantryAddSlot.record) : null),
    [pantryAddSlot.record],
  );

  const getDeletedItemUndoToken = deletedSlot.getToken;
  const getRestockUndoToken = restockSlot.getToken;
  const getShoppingRowUndoToken = shoppingRowSlot.getToken;
  const getCardEditUndoToken = cardEditSlot.getToken;
  const getRepeatUndoToken = repeatSlot.getToken;
  const getCardCompleteUndoToken = cardCompleteSlot.getToken;
  const getCardSplitUndoToken = cardSplitSlot.getToken;
  const getPantryAddUndoToken = pantryAddSlot.getToken;

  const clearKeptPantryUndos = React.useCallback(() => {
    deletedSlot.clear();
    restockSlot.clear();
    shoppingRowSlot.clear();
    cardEditSlot.clear();
    repeatSlot.clear();
    cardCompleteSlot.clear();
    cardSplitSlot.clear();
    pantryAddSlot.clear();
  }, [
    deletedSlot.clear,
    restockSlot.clear,
    shoppingRowSlot.clear,
    cardEditSlot.clear,
    repeatSlot.clear,
    cardCompleteSlot.clear,
    cardSplitSlot.clear,
    pantryAddSlot.clear,
  ]);

  return React.useMemo(
    () => ({
      recorder,
      deletedItemUndo,
      restockUndo,
      shoppingRowUndo,
      cardEditUndo,
      repeatUndo,
      cardCompleteUndo,
      cardSplitUndo,
      pantryAddUndo,
      undoKeptDeleteItem: deletedSlot.undo,
      undoKeptRestockChange: restockSlot.undo,
      undoKeptShoppingRowChange: shoppingRowSlot.undo,
      undoKeptCardEdit: cardEditSlot.undo,
      undoKeptRepeatChange: repeatSlot.undo,
      undoKeptCardComplete: cardCompleteSlot.undo,
      undoKeptCardSplit: cardSplitSlot.undo,
      undoKeptPantryAdd: pantryAddSlot.undo,
      getDeletedItemUndoToken,
      getRestockUndoToken,
      getShoppingRowUndoToken,
      getCardEditUndoToken,
      getRepeatUndoToken,
      getCardCompleteUndoToken,
      getCardSplitUndoToken,
      getPantryAddUndoToken,
      clearKeptDeleteItem: deletedSlot.clear,
      clearKeptRestockChange: restockSlot.clear,
      clearKeptShoppingRowChange: shoppingRowSlot.clear,
      clearKeptCardEdit: cardEditSlot.clear,
      clearKeptRepeatChange: repeatSlot.clear,
      clearKeptCardComplete: cardCompleteSlot.clear,
      clearKeptCardSplit: cardSplitSlot.clear,
      clearKeptPantryAdd: pantryAddSlot.clear,
      clearKeptPantryUndos,
    }),
    [
      recorder,
      deletedItemUndo,
      restockUndo,
      shoppingRowUndo,
      cardEditUndo,
      repeatUndo,
      cardCompleteUndo,
      cardSplitUndo,
      pantryAddUndo,
      deletedSlot.undo,
      restockSlot.undo,
      shoppingRowSlot.undo,
      cardEditSlot.undo,
      repeatSlot.undo,
      cardCompleteSlot.undo,
      cardSplitSlot.undo,
      pantryAddSlot.undo,
      getDeletedItemUndoToken,
      getRestockUndoToken,
      getShoppingRowUndoToken,
      getCardEditUndoToken,
      getRepeatUndoToken,
      getCardCompleteUndoToken,
      getCardSplitUndoToken,
      getPantryAddUndoToken,
      deletedSlot.clear,
      restockSlot.clear,
      shoppingRowSlot.clear,
      cardEditSlot.clear,
      repeatSlot.clear,
      cardCompleteSlot.clear,
      cardSplitSlot.clear,
      pantryAddSlot.clear,
      clearKeptPantryUndos,
    ],
  );
}
