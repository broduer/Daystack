"use client";

import * as React from "react";
import { useKeptUndoRecord } from "@/components/use-kept-undo-record";
import { usePantryDataAccess } from "@/components/use-pantry-data-access";
import type { PantryActionOptions } from "@/components/pantry-action-types";
import {
  createDeletedItemUndoRecord,
  createRestockUndoRecord,
  createShoppingRowUndoRecord,
  deletedItemUndoStore,
  keptActionUndoInfo,
  restockUndoStore,
  restockUndoTargetItemId,
  shoppingRowUndoStore,
  type KeptActionUndoInfo,
  type PantryKeptUndoRecorder,
} from "@/lib/kept-action-undo";
import { removeRestockPurchase } from "@/lib/pantry";
import {
  undoDeletePantryItem,
  undoPantryRestock,
  undoPantryShoppingChange,
} from "@/lib/pantry-actions";
import { shoppingRowsEqual } from "@/lib/shopping";
import { isItemActive } from "@/lib/stack";

/**
 * Kept 24-hour Undo for a deleted Pantry item, a restock change, and a
 * shopping row change. Each slot keeps one copy; a new action replaces the
 * older copy in that slot.
 */
export function useKeptPantryUndos(options: Omit<PantryActionOptions, "keptUndo">) {
  const { readPantryData, applyPantryData } = usePantryDataAccess(options);

  const deletedSlot = useKeptUndoRecord(deletedItemUndoStore, (record, now) => {
    const outcome = undoDeletePantryItem(readPantryData(), record.payload, now);
    if (!outcome.restored) return false;
    applyPantryData(outcome.data);
    return true;
  });

  const restockSlot = useKeptUndoRecord(restockUndoStore, (record, now) => {
    const data = readPantryData();
    const payload = record.payload;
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
    const target = data.items.find((item) => item.id === payload.token.itemId);
    if (!target || target.category !== "Food" || !isItemActive(target, now)) return false;
    // Refuse Undo after a newer row change, a Pantry add, Not now, or a stock change.
    if (
      target.quantity !== payload.after.itemQuantity ||
      (target.expiresAt ?? null) !== payload.after.itemExpiresAt
    ) {
      return false;
    }
    const currentRow = data.shoppingState.rows[payload.token.itemId] ?? null;
    if (!shoppingRowsEqual(currentRow, payload.after.row)) return false;
    const next = undoPantryShoppingChange(data, payload.token);
    if (next === data) return false;
    applyPantryData(next);
    return true;
  });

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
      readPantryData,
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

  const getDeletedItemUndoToken = deletedSlot.getToken;
  const getRestockUndoToken = restockSlot.getToken;
  const getShoppingRowUndoToken = shoppingRowSlot.getToken;

  const clearKeptPantryUndos = React.useCallback(() => {
    deletedSlot.clear();
    restockSlot.clear();
    shoppingRowSlot.clear();
  }, [deletedSlot.clear, restockSlot.clear, shoppingRowSlot.clear]);

  return React.useMemo(
    () => ({
      recorder,
      deletedItemUndo,
      restockUndo,
      shoppingRowUndo,
      undoKeptDeleteItem: deletedSlot.undo,
      undoKeptRestockChange: restockSlot.undo,
      undoKeptShoppingRowChange: shoppingRowSlot.undo,
      getDeletedItemUndoToken,
      getRestockUndoToken,
      getShoppingRowUndoToken,
      clearKeptDeleteItem: deletedSlot.clear,
      clearKeptRestockChange: restockSlot.clear,
      clearKeptShoppingRowChange: shoppingRowSlot.clear,
      clearKeptPantryUndos,
    }),
    [
      recorder,
      deletedItemUndo,
      restockUndo,
      shoppingRowUndo,
      deletedSlot.undo,
      restockSlot.undo,
      shoppingRowSlot.undo,
      getDeletedItemUndoToken,
      getRestockUndoToken,
      getShoppingRowUndoToken,
      deletedSlot.clear,
      restockSlot.clear,
      shoppingRowSlot.clear,
      clearKeptPantryUndos,
    ],
  );
}
