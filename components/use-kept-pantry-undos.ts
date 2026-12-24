"use client";

import * as React from "react";
import { useKeptUndoSlots, type KeptUndoSlotsApi } from "@/components/use-kept-undo-slots";
import { usePantryDataAccess } from "@/components/use-pantry-data-access";
import type { PantryActionOptions } from "@/components/pantry-action-types";
import type {
  KeptActionUndoInfo,
  PantryKeptActionId,
  PantryKeptUndoRecorder,
} from "@/lib/kept-action-undo";
import { KEPT_UNDO_SLOTS } from "@/lib/kept-action-slots";

interface KeptPantryUndoApi {
  recorder: PantryKeptUndoRecorder;
  keptActionInfo: (id: PantryKeptActionId) => KeptActionUndoInfo | null;
  undoKeptAction: (id: PantryKeptActionId, expectedToken?: string) => boolean;
  getKeptActionToken: (id: PantryKeptActionId) => string | null;
  clearKeptAction: (id: PantryKeptActionId) => void;
  clearKeptPantryUndos: () => void;
}

/** Builds the Pantry/card adapter over the one kept Undo engine. */
export function useKeptPantryUndoApi(slots: KeptUndoSlotsApi): KeptPantryUndoApi {
  const recorder = React.useMemo<PantryKeptUndoRecorder>(
    () => ({ record: slots.record, pruneStale: slots.pruneStale }),
    [slots.record, slots.pruneStale],
  );

  const keptActionInfo = slots.info;
  const undoKeptAction = React.useCallback(
    (id: PantryKeptActionId, expectedToken?: string) => slots.undo(id, expectedToken),
    [slots.undo],
  );
  const getKeptActionToken = React.useCallback(
    (id: PantryKeptActionId) => slots.token(id),
    [slots.token],
  );
  const clearKeptAction = React.useCallback(
    (id: PantryKeptActionId) => slots.clear(id),
    [slots.clear],
  );
  const clearKeptPantryUndos = React.useCallback(() => {
    for (const slot of KEPT_UNDO_SLOTS) {
      if (slot.kind === "action") slots.clear(slot.id);
    }
  }, [slots.clear]);

  return React.useMemo(
    () => ({
      recorder,
      keptActionInfo,
      undoKeptAction,
      getKeptActionToken,
      clearKeptAction,
      clearKeptPantryUndos,
    }),
    [
      recorder,
      keptActionInfo,
      undoKeptAction,
      getKeptActionToken,
      clearKeptAction,
      clearKeptPantryUndos,
    ],
  );
}

/**
 * Standalone Pantry/card kept Undo wrapper. AppProvider uses one shared
 * useKeptUndoSlots call and this adapter so the whole app has one owner.
 */
export function useKeptPantryUndos(options: Omit<PantryActionOptions, "keptUndo">) {
  const access = usePantryDataAccess(options);
  const slots = useKeptUndoSlots(access);
  return useKeptPantryUndoApi(slots);
}
