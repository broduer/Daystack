import { keptUndoSlot } from "./kept-action-slots";
import type { KeptUndoKeyName } from "./kept-undo-keys";
import { serializeRestoreUndo, type RestoreUndoRecord } from "./restore-undo";
import { serializeSafetyUndo, type SafetyUndoRecord } from "./safety-undo";
import {
  serializeShoppingTripSummary,
  type ShoppingTripSummaryRecord,
} from "./shopping-trip";

function hashText(text: string): string {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${text.length}:${(hash >>> 0).toString(16)}`;
}

/**
 * Stable identity for the content of one active kept Undo copy. The canonical
 * store serialization stays the same across reloads but changes when the copy
 * is replaced with different content, even at the same made time.
 */
export function keptUndoContentFingerprint(id: KeptUndoKeyName, record: unknown): string {
  if (id === "restore") return hashText(serializeRestoreUndo(record as RestoreUndoRecord));
  if (id === "safety") return hashText(serializeSafetyUndo(record as SafetyUndoRecord));
  if (id === "shoppingTrip") {
    return hashText(serializeShoppingTripSummary(record as ShoppingTripSummaryRecord));
  }
  return hashText(keptUndoSlot(id).store.serialize(record));
}
