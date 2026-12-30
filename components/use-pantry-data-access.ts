"use client";

import * as React from "react";
import type { PantryDataState } from "@/lib/pantry-actions";
import type { PantryActionOptions } from "@/components/pantry-action-types";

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
  keptUndo,
}: PantryActionOptions): PantryDataAccess {
  const readPantryData = React.useCallback(
    (): PantryDataState => ({
      items: stateRef.current.items,
      ...getPantrySections(),
    }),
    [stateRef, getPantrySections],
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
      // Every stock or status change drops kept copies that can no longer restore.
      keptUndo?.pruneStale(next);
    },
    [stateRef, commit, setPantrySections, keptUndo],
  );

  return React.useMemo(
    () => ({ readPantryData, applyPantryData }),
    [readPantryData, applyPantryData],
  );
}
