"use client";

import * as React from "react";
import { useKeptActionSlots, type KeptActionSlotsApi } from "@/components/use-kept-action-slots";
import { usePantryDataAccess } from "@/components/use-pantry-data-access";
import type { PantryActionOptions } from "@/components/pantry-action-types";
import type {
  KeptActionUndoInfo,
  PantryKeptActionId,
  PantryKeptUndoRecorder,
} from "@/lib/kept-action-undo";
import { KEPT_ACTION_SLOTS } from "@/lib/kept-action-slots";

/** Public API kept for existing callers and tests, plus the generic slot API. */
export interface UseKeptPantryUndosResult extends KeptActionSlotsApi {
  recorder: PantryKeptUndoRecorder;
  keptActionInfo: KeptActionSlotsApi["info"];
  undoKeptAction: KeptActionSlotsApi["undo"];
  getKeptActionToken: KeptActionSlotsApi["token"];
  clearKeptAction: KeptActionSlotsApi["clear"];
  deletedItemUndo: KeptActionUndoInfo | null;
  restockUndo: KeptActionUndoInfo | null;
  shoppingRowUndo: KeptActionUndoInfo | null;
  cardEditUndo: KeptActionUndoInfo | null;
  repeatUndo: KeptActionUndoInfo | null;
  cardCompleteUndo: KeptActionUndoInfo | null;
  cardSplitUndo: KeptActionUndoInfo | null;
  pantryAddUndo: KeptActionUndoInfo | null;
  undoKeptDeleteItem: (expectedToken?: string) => boolean;
  undoKeptRestockChange: (expectedToken?: string) => boolean;
  undoKeptShoppingRowChange: (expectedToken?: string) => boolean;
  undoKeptCardEdit: (expectedToken?: string) => boolean;
  undoKeptRepeatChange: (expectedToken?: string) => boolean;
  undoKeptCardComplete: (expectedToken?: string) => boolean;
  undoKeptCardSplit: (expectedToken?: string) => boolean;
  undoKeptPantryAdd: (expectedToken?: string) => boolean;
  getDeletedItemUndoToken: () => string | null;
  getRestockUndoToken: () => string | null;
  getShoppingRowUndoToken: () => string | null;
  getCardEditUndoToken: () => string | null;
  getRepeatUndoToken: () => string | null;
  getCardCompleteUndoToken: () => string | null;
  getCardSplitUndoToken: () => string | null;
  getPantryAddUndoToken: () => string | null;
  clearKeptDeleteItem: () => void;
  clearKeptRestockChange: () => void;
  clearKeptShoppingRowChange: () => void;
  clearKeptCardEdit: () => void;
  clearKeptRepeatChange: () => void;
  clearKeptCardComplete: () => void;
  clearKeptCardSplit: () => void;
  clearKeptPantryAdd: () => void;
  clearKeptPantryUndos: () => void;
}

/**
 * Kept 24-hour Undo for Pantry and card actions. The slots, their restore
 * logic, pruning, and Recovery text all come from KEPT_ACTION_SLOTS; this hook
 * only exposes the generic slot calls and the older named aliases.
 */
export function useKeptPantryUndos(options: Omit<PantryActionOptions, "keptUndo">) {
  const { readPantryData, applyPantryData } = usePantryDataAccess(options);
  const slots = useKeptActionSlots({ readPantryData, applyPantryData });

  const recorder = React.useMemo<PantryKeptUndoRecorder>(() => {
    const base: Record<string, unknown> = {
      record: slots.record,
      pruneStale: slots.pruneStale,
    };
    for (const slot of KEPT_ACTION_SLOTS) {
      if (!slot.legacy) continue;
      base[slot.legacy.record] = (payload: unknown, title?: string) =>
        slots.record(slot.id, payload as never, title);
    }
    return base as unknown as PantryKeptUndoRecorder;
  }, [slots.record, slots.pruneStale]);

  // Older named getters, undo calls, clear calls, and info fields all derive
  // from the slot table so existing callers keep working.
  const legacy = React.useMemo(() => {
    const out: Record<string, unknown> = {};
    for (const slot of KEPT_ACTION_SLOTS) {
      const names = slot.legacy;
      if (!names) continue;
      out[names.info] = slots.info(slot.id);
      out[names.undo] = (expectedToken?: string) => slots.undo(slot.id, expectedToken);
      out[names.token] = () => slots.token(slot.id);
      out[names.clear] = () => slots.clear(slot.id);
    }
    return out;
  }, [slots.info, slots.undo, slots.token, slots.clear]);

  return React.useMemo(
    () =>
      ({
        recorder,
        keptActionInfo: slots.info,
        undoKeptAction: slots.undo,
        getKeptActionToken: slots.token,
        clearKeptAction: slots.clear,
        clearKeptPantryUndos: slots.clearAll,
        ...legacy,
      }) as unknown as UseKeptPantryUndosResult,
    [recorder, slots.info, slots.undo, slots.token, slots.clear, slots.clearAll, legacy],
  );
}

export type { PantryKeptActionId };
