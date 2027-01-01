"use client";

import * as React from "react";
import {
  addPantryShoppingExtra,
  addPantryShoppingItem,
  bulkEditPantryItems as applyBulkPantryEdit,
  clearPantryShoppingNotFound,
  mergePantryItems as applyPantryMerge,
  completeShoppingTrip as applyShoppingTrip,
  dismissPantryShoppingOffer,
  gotPantryShoppingRow,
  markPantryShoppingNotFound,
  movePantryShoppingToNextWeek,
  removePantryShoppingExtra,
  undoPantryShoppingChange,
  undoShoppingTrip as applyUndoTrip,
} from "@/lib/pantry-actions";
import type {
  BulkPantryEditOutcome,
  PantryAddResult,
  PantryMergeOutcome,
  ShoppingTripCompleted,
  ShoppingTripEntryInput,
  ShoppingTripUndoToken,
} from "@/lib/pantry-actions";
import type { BulkPantryEditInput } from "@/lib/pantry-bulk";
import type { PantryMergePreviewOk } from "@/lib/pantry-merge";
import type { ShoppingItem } from "@/lib/pantry";
import type { ShoppingUndoToken } from "@/lib/shopping";
import type { ManualShoppingExtra, ShoppingExtraInput } from "@/lib/shopping-extras";
import { uid } from "@/lib/utils";
import type { PantryActionDeps } from "@/components/pantry-action-types";
import {
  applyCardMerge,
  type CardMergeOutcome,
  type CardMergePreviewOk,
} from "@/lib/card-merge";
import {
  applyAddWeekPlanItem,
  applyAddWeekPlanMissing,
  applyAssignWeekPlanItem,
  applyCookWeekPlanDay,
  applyCopyWeekPlanToNextWeek,
  applyPlanUseItUpWeek,
  applyRemoveWeekPlanItem,
  applyReplaceWeekPlanItem,
  applySetWeekPlanServings,
  applySwapWeekPlanDays,
  type PantryWeekPlanOutcome,
} from "@/lib/pantry-week-plan";
import type { PantryDataState } from "@/lib/pantry-actions";
import {
  applyShoppingOrderChange,
  type ShoppingOrderChange,
  type ShoppingOrderState,
} from "@/lib/shopping-order";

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

  const addShoppingExtra = React.useCallback(
    (input: ShoppingExtraInput): { extra: ManualShoppingExtra; index: number } | null => {
      const outcome = addPantryShoppingExtra(readPantryData(), input, new Date(), uid);
      if (!outcome) return null;
      applyPantryData(outcome.data);
      keptUndo?.record(
        "shoppingExtra",
        { kind: "add", extra: outcome.extra, index: outcome.index },
        outcome.extra.title,
      );
      return { extra: outcome.extra, index: outcome.index };
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const removeShoppingExtra = React.useCallback(
    (extraId: string): { extra: ManualShoppingExtra; index: number } | null => {
      const outcome = removePantryShoppingExtra(readPantryData(), extraId);
      if (!outcome) return null;
      applyPantryData(outcome.data);
      keptUndo?.record(
        "shoppingExtra",
        { kind: "remove", extra: outcome.extra, index: outcome.index },
        outcome.extra.title,
      );
      return { extra: outcome.extra, index: outcome.index };
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const bulkEditPantryItems = React.useCallback(
    (input: BulkPantryEditInput): BulkPantryEditOutcome => {
      const outcome = applyBulkPantryEdit(readPantryData(), input, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("bulkPantry", { entries: outcome.changes });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const mergePantryItems = React.useCallback(
    (preview: PantryMergePreviewOk): PantryMergeOutcome => {
      const outcome = applyPantryMerge(readPantryData(), preview, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryMerge", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const mergeCards = React.useCallback(
    (preview: CardMergePreviewOk): CardMergeOutcome<PantryDataState> => {
      const outcome = applyCardMerge(readPantryData(), preview, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("cardMerge", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const planPantryWeek = React.useCallback((): PantryWeekPlanOutcome<PantryDataState> => {
    const outcome = applyPlanUseItUpWeek(readPantryData(), new Date(), uid);
    if (!outcome.ok) return outcome;
    applyPantryData(outcome.data);
    keptUndo?.record("pantryWeekPlan", { change: outcome.change });
    return outcome;
  }, [applyPantryData, readPantryData, keptUndo]);

  const assignPantryWeekItem = React.useCallback(
    (itemId: string, dayKey: string): PantryWeekPlanOutcome<PantryDataState> => {
      const outcome = applyAssignWeekPlanItem(readPantryData(), itemId, dayKey, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryWeekPlan", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const addPantryWeekItem = React.useCallback(
    (itemId: string, dayKey: string): PantryWeekPlanOutcome<PantryDataState> => {
      const outcome = applyAddWeekPlanItem(readPantryData(), itemId, dayKey, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryWeekPlan", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const removePantryWeekItem = React.useCallback(
    (itemId: string): PantryWeekPlanOutcome<PantryDataState> => {
      const outcome = applyRemoveWeekPlanItem(readPantryData(), itemId, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryWeekPlan", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const replacePantryWeekItem = React.useCallback(
    (itemId: string, replacementItemId: string): PantryWeekPlanOutcome<PantryDataState> => {
      const outcome = applyReplaceWeekPlanItem(readPantryData(), itemId, replacementItemId, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryWeekPlan", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const swapPantryWeekDays = React.useCallback(
    (dayA: string, dayB: string): PantryWeekPlanOutcome<PantryDataState> => {
      const outcome = applySwapWeekPlanDays(readPantryData(), dayA, dayB, new Date());
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryWeekPlan", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const setPantryWeekServings = React.useCallback(
    (dayKey: string, servings: number): PantryWeekPlanOutcome<PantryDataState> => {
      const outcome = applySetWeekPlanServings(readPantryData(), dayKey, servings, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryWeekPlan", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const copyPantryWeekToNextWeek = React.useCallback((): PantryWeekPlanOutcome<PantryDataState> => {
    const outcome = applyCopyWeekPlanToNextWeek(readPantryData(), new Date());
    if (!outcome.ok) return outcome;
    applyPantryData(outcome.data);
    keptUndo?.record("pantryWeekPlan", { change: outcome.change });
    return outcome;
  }, [applyPantryData, readPantryData, keptUndo]);

  const addWeekPlanMissing = React.useCallback((): PantryWeekPlanOutcome<PantryDataState> => {
    const outcome = applyAddWeekPlanMissing(readPantryData(), new Date(), uid);
    if (!outcome.ok) return outcome;
    applyPantryData(outcome.data);
    keptUndo?.record("pantryWeekPlan", { change: outcome.change });
    return outcome;
  }, [applyPantryData, readPantryData, keptUndo]);

  const cookPantryWeekDay = React.useCallback(
    (dayKey: string): PantryWeekPlanOutcome<PantryDataState> => {
      const outcome = applyCookWeekPlanDay(readPantryData(), dayKey, new Date(), uid);
      if (!outcome.ok) return outcome;
      applyPantryData(outcome.data);
      keptUndo?.record("pantryWeekPlan", { change: outcome.change });
      return outcome;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  const saveShoppingOrder = React.useCallback(
    (next: ShoppingOrderState): ShoppingOrderChange | null => {
      const outcome = applyShoppingOrderChange(readPantryData(), next);
      if (!outcome) return null;
      applyPantryData(outcome.data);
      keptUndo?.record("shoppingOrder", { change: outcome.change });
      return outcome.change;
    },
    [applyPantryData, readPantryData, keptUndo],
  );

  return React.useMemo(
    () => ({
      addShoppingExtra,
      removeShoppingExtra,
      bulkEditPantryItems,
      mergePantryItems,
      mergeCards,
      planPantryWeek,
      assignPantryWeekItem,
      addPantryWeekItem,
      removePantryWeekItem,
      replacePantryWeekItem,
      swapPantryWeekDays,
      setPantryWeekServings,
      copyPantryWeekToNextWeek,
      addWeekPlanMissing,
      cookPantryWeekDay,
      gotShoppingItem,
      markShoppingNotFound,
      clearShoppingNotFound,
      moveShoppingToNextWeek,
      undoShoppingChange,
      addShoppingItemToPantry,
      dismissShoppingOffer,
      completeShoppingTrip,
      undoShoppingTrip,
      saveShoppingOrder,
    }),
    [
      addShoppingExtra,
      removeShoppingExtra,
      bulkEditPantryItems,
      mergePantryItems,
      mergeCards,
      planPantryWeek,
      assignPantryWeekItem,
      addPantryWeekItem,
      removePantryWeekItem,
      replacePantryWeekItem,
      swapPantryWeekDays,
      setPantryWeekServings,
      copyPantryWeekToNextWeek,
      addWeekPlanMissing,
      cookPantryWeekDay,
      gotShoppingItem,
      markShoppingNotFound,
      clearShoppingNotFound,
      moveShoppingToNextWeek,
      undoShoppingChange,
      addShoppingItemToPantry,
      dismissShoppingOffer,
      completeShoppingTrip,
      undoShoppingTrip,
      saveShoppingOrder,
    ],
  );
}
