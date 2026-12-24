"use client";

import * as React from "react";
import {
  buyPantryRestock,
  completePantryRestock,
  editPantryRestock,
  laterPantryRestock,
  removePantryRestock,
  undoPantryRestock,
  type RestockCompleted,
} from "@/lib/pantry-actions";
import type { RestockPurchase, RestockPurchaseEdit } from "@/lib/pantry";
import { uid } from "@/lib/utils";
import type { PantryActionDeps } from "@/components/pantry-action-types";

/** Restock card buys, later hides, row edits, completion, and raw Undo. */
export function usePantryRestockActions({
  readPantryData,
  applyPantryData,
  keptUndo,
}: PantryActionDeps) {
  const buyRestock = React.useCallback(
    (itemId: string, newExpiry: string, quantity?: number): RestockPurchase | null => {
      const outcome = buyPantryRestock(readPantryData(), itemId, newExpiry, quantity, new Date(), uid);
      if (!outcome.purchase) return null;
      applyPantryData(outcome.data);
      keptUndo?.record(
        "restock",
        { kind: "buy", purchaseId: outcome.purchase.id, itemId: outcome.purchase.itemId },
        outcome.purchase.title,
      );
      return outcome.purchase;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const laterRestock = React.useCallback(
    (itemId: string): string | null => {
      const outcome = laterPantryRestock(readPantryData(), itemId, new Date());
      if (!outcome.until) return null;
      applyPantryData(outcome.data);
      return outcome.until;
    },
    [applyPantryData, readPantryData],
  );

  const removeRestockPurchase = React.useCallback(
    (purchaseId: string) => {
      applyPantryData(removePantryRestock(readPantryData(), purchaseId));
    },
    [applyPantryData, readPantryData],
  );

  const editRestockPurchase = React.useCallback(
    (purchaseId: string, input: RestockPurchaseEdit): boolean => {
      const outcome = editPantryRestock(readPantryData(), purchaseId, input, new Date());
      if (!outcome.saved) return false;
      applyPantryData(outcome.data);
      return true;
    },
    [applyPantryData, readPantryData],
  );

  const completeRestockPurchase = React.useCallback(
    (purchaseId: string): RestockCompleted | null => {
      const outcome = completePantryRestock(readPantryData(), purchaseId, new Date(), uid);
      applyPantryData(outcome.data);
      if (outcome.completed) {
        keptUndo?.record(
          "restock",
          { kind: "complete", completed: outcome.completed },
          outcome.completed.title,
        );
      }
      return outcome.completed;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const undoRestockCompletion = React.useCallback(
    (completed: RestockCompleted): boolean => {
      const outcome = undoPantryRestock(readPantryData(), completed, new Date());
      if (outcome.restored) applyPantryData(outcome.data);
      return outcome.restored;
    },
    [applyPantryData, readPantryData],
  );

  return React.useMemo(
    () => ({
      buyRestock,
      laterRestock,
      removeRestockPurchase,
      editRestockPurchase,
      completeRestockPurchase,
      undoRestockCompletion,
    }),
    [
      buyRestock,
      laterRestock,
      removeRestockPurchase,
      editRestockPurchase,
      completeRestockPurchase,
      undoRestockCompletion,
    ],
  );
}
