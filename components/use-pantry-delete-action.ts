"use client";

import * as React from "react";
import { deletePantryItem } from "@/lib/pantry-actions";
import { uid } from "@/lib/utils";
import type { PantryActionDeps } from "@/components/pantry-action-types";

/** Pantry card delete with a kept Undo copy of the card and its restock row. */
export function usePantryDeleteAction({
  readPantryData,
  applyPantryData,
  keptUndo,
}: PantryActionDeps) {
  const deleteItem = React.useCallback(
    (id: string): boolean => {
      const before = readPantryData();
      const target = before.items.find((item) => item.id === id);
      if (!target) return false;
      const index = before.items.findIndex((item) => item.id === id);
      const outcome = deletePantryItem(before, id, new Date(), uid);
      if (!outcome.deleted) return false;
      applyPantryData(outcome.data);
      keptUndo?.record("deletedItem", {
        item: { ...target },
        index: Math.max(0, index),
        historyEntryId: outcome.historyEntryId,
        restockPurchases: before.restockState.purchases
          .filter((purchase) => purchase.itemId === id)
          .map((purchase) => ({ ...purchase })),
      });
      return true;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  return React.useMemo(() => ({ deleteItem }), [deleteItem]);
}
