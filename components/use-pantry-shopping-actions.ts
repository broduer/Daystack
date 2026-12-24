"use client";

import * as React from "react";
import {
  addPantryShoppingItem,
  clearPantryShoppingNotFound,
  completeShoppingTrip as applyShoppingTrip,
  dismissPantryShoppingOffer,
  gotPantryShoppingRow,
  markPantryShoppingNotFound,
  movePantryShoppingToNextWeek,
  undoPantryShoppingChange,
  undoShoppingTrip as applyUndoTrip,
} from "@/lib/pantry-actions";
import type {
  PantryAddResult,
  ShoppingTripCompleted,
  ShoppingTripEntryInput,
  ShoppingTripUndoToken,
} from "@/lib/pantry-actions";
import type { ShoppingItem } from "@/lib/pantry";
import type { ShoppingUndoToken } from "@/lib/shopping";
import { uid } from "@/lib/utils";
import type { PantryActionDeps } from "@/components/pantry-action-types";

/** Auto shopping list row marks, Pantry offers, and shopping trip actions. */
export function usePantryShoppingActions({
  readPantryData,
  applyPantryData,
  keptUndo,
}: PantryActionDeps) {
  const gotShoppingItem = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      const outcome = gotPantryShoppingRow(readPantryData(), entry, new Date());
      if (!outcome.undo) return null;
      applyPantryData(outcome.data);
      keptUndo?.record("shoppingRow", { kind: "got", token: outcome.undo }, entry.title);
      return outcome.undo;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const markShoppingNotFound = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      const outcome = markPantryShoppingNotFound(readPantryData(), entry, new Date());
      if (!outcome.undo) return null;
      applyPantryData(outcome.data);
      keptUndo?.record("shoppingRow", { kind: "not-found", token: outcome.undo }, entry.title);
      return outcome.undo;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const clearShoppingNotFound = React.useCallback(
    (entry: ShoppingItem): ShoppingUndoToken | null => {
      const outcome = clearPantryShoppingNotFound(readPantryData(), entry);
      if (!outcome.undo) return null;
      applyPantryData(outcome.data);
      keptUndo?.record("shoppingRow", { kind: "clear-not-found", token: outcome.undo }, entry.title);
      return outcome.undo;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const moveShoppingToNextWeek = React.useCallback(
    (entry: ShoppingItem): { undo: ShoppingUndoToken; until: string } | null => {
      const outcome = movePantryShoppingToNextWeek(readPantryData(), entry, new Date());
      if (!outcome.undo || !outcome.until) return null;
      applyPantryData(outcome.data);
      keptUndo?.record("shoppingRow", { kind: "move-next-week", token: outcome.undo }, entry.title);
      return { undo: outcome.undo, until: outcome.until };
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const undoShoppingChange = React.useCallback(
    (token: ShoppingUndoToken) => {
      applyPantryData(undoPantryShoppingChange(readPantryData(), token));
    },
    [applyPantryData, readPantryData],
  );

  const addShoppingItemToPantry = React.useCallback(
    (entry: ShoppingItem): PantryAddResult | null => {
      const outcome = addPantryShoppingItem(readPantryData(), entry, new Date(), uid);
      if (!outcome.result || !outcome.undo) return null;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryAdd", outcome.undo, entry.title);
      return outcome.result;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const dismissShoppingOffer = React.useCallback(
    (entry: ShoppingItem): boolean => {
      const outcome = dismissPantryShoppingOffer(readPantryData(), entry, new Date());
      if (!outcome.dismissed) return false;
      applyPantryData(outcome.data);
      return true;
    },
    [applyPantryData, readPantryData],
  );

  const completeShoppingTrip = React.useCallback(
    (entries: ShoppingTripEntryInput[]): ShoppingTripCompleted | null => {
      const outcome = applyShoppingTrip(readPantryData(), entries, new Date(), uid);
      if (!outcome) return null;
      applyPantryData(outcome.data);
      return outcome.result;
    },
    [applyPantryData, readPantryData],
  );

  const undoShoppingTrip = React.useCallback(
    (token: ShoppingTripUndoToken): boolean => {
      const outcome = applyUndoTrip(readPantryData(), token);
      if (!outcome.restored) return false;
      applyPantryData(outcome.data);
      return true;
    },
    [applyPantryData, readPantryData],
  );

  return React.useMemo(
    () => ({
      gotShoppingItem,
      markShoppingNotFound,
      clearShoppingNotFound,
      moveShoppingToNextWeek,
      undoShoppingChange,
      addShoppingItemToPantry,
      dismissShoppingOffer,
      completeShoppingTrip,
      undoShoppingTrip,
    }),
    [
      gotShoppingItem,
      markShoppingNotFound,
      clearShoppingNotFound,
      moveShoppingToNextWeek,
      undoShoppingChange,
      addShoppingItemToPantry,
      dismissShoppingOffer,
      completeShoppingTrip,
      undoShoppingTrip,
    ],
  );
}
