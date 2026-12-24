import type { PantryKeptUndoRecorder } from "@/lib/kept-action-undo";
import type { PantryDataState } from "@/lib/pantry-actions";
import type { PantryStoredSections } from "@/lib/pantry-store";
import type { PersistedState } from "@/lib/storage";

export interface PantryActionOptions {
  stateRef: { current: PersistedState };
  commit: (next: PersistedState) => void;
  getPantrySections: () => PantryStoredSections;
  setPantrySections: (sections: Partial<PantryStoredSections>) => void;
  /** Records kept Undo copies for delete, restock, and shopping row changes. */
  keptUndo?: PantryKeptUndoRecorder;
}

export interface PantryActionDeps extends PantryActionOptions {
  readPantryData: () => PantryDataState;
  applyPantryData: (next: PantryDataState) => void;
}
