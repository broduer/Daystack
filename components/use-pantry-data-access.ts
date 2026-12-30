"use client";

import * as React from "react";
import type { PantryDataState } from "@/lib/pantry-actions";
import type { PantryActionOptions } from "@/components/pantry-action-types";
import { EMPTY_PANTRY_WEEK_PLAN } from "@/lib/pantry-week-plan";
import { emptyShoppingOrder } from "@/lib/shopping-order";

export interface PantryDataAccess {
  readPantryData: () => PantryDataState;
  applyPantryData: (next: PantryDataState) => void;
}

/** Shared reader and writer for the four Pantry-related slices. */
export function usePantryDataAccess({
  stateRef,
  commit,
  getPantrySections,
  setPantrySections,
  getWeekPlan,
  setWeekPlan,
  getShoppingOrder,
  setShoppingOrder,
  keptUndo,
}: PantryActionOptions): PantryDataAccess {
  const readPantryData = React.useCallback(
    (): PantryDataState => ({
      items: stateRef.current.items,
      ...getPantrySections(),
      weekPlan: getWeekPlan?.() ?? EMPTY_PANTRY_WEEK_PLAN,
      shoppingOrder: getShoppingOrder?.() ?? emptyShoppingOrder(),
    }),
    [stateRef, getPantrySections, getWeekPlan, getShoppingOrder],
  );

  const applyPantryData = React.useCallback(
    (next: PantryDataState) => {
      const current = stateRef.current;
      if (next.items !== current.items) commit({ ...current, items: next.items });
      setPantrySections({
        restockState: next.restockState,
        itemHistory: next.itemHistory,
        shoppingState: next.shoppingState,
        shoppingExtras: next.shoppingExtras,
      });
      if (next.weekPlan && getWeekPlan && setWeekPlan && next.weekPlan !== getWeekPlan()) {
        setWeekPlan(next.weekPlan);
      }
      if (next.shoppingOrder && setShoppingOrder && next.shoppingOrder !== getShoppingOrder?.()) {
        setShoppingOrder(next.shoppingOrder);
      }
      // Every stock or status change drops kept copies that can no longer restore.
      keptUndo?.pruneStale(next);
    },
    [stateRef, commit, setPantrySections, getWeekPlan, setWeekPlan, getShoppingOrder, setShoppingOrder, keptUndo],
  );

  return React.useMemo(
    () => ({ readPantryData, applyPantryData }),
    [readPantryData, applyPantryData],
  );
}
